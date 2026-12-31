"""Authenticated HTTP Web console server + multi-node Hub API for ai-panel."""

import base64
import gzip
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import socket
import sys
import threading
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

from . import web_agents, web_memory, web_sessions
from . import ku_doc, memory, transcript, updater, uploads
from .config import resource_path
from .hub import NodeHub
from .view_reads import ViewReads
from .agent_shared import tail_signature
from .router import CommandRouter
from .tasks import TaskService
from .web_static import BRAND_SVG, APP_CSS, APP_HTML, APP_HTML_SPLIT, BOOT_JS, FEATURE_JS, FEATURE_VERSIONS, CSS_HASH, JS_HASH, LOGIN_HTML

logger = logging.getLogger("ai_panel.web")

_SESSION_COOKIE = "ai_panel_session"
_PBKDF2_ITERS = 100000
_AGENT_SCRIPT_PATH = resource_path("scripts", "ai_panel_agent.py")


def _get_latest_agent_version() -> str:
    try:
        with open(_AGENT_SCRIPT_PATH, "r", encoding="utf-8", errors="replace") as f:
            for ln in f:
                if ln.startswith("AGENT_VERSION"):
                    return ln.split("=", 1)[1].strip().strip("\"'")
    except OSError:
        pass
    return ""


def hash_password(password: str, salt: str = "") -> str:
    if not salt:
        salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        _PBKDF2_ITERS,
    )
    return "pbkdf2_sha256${}${}${}".format(_PBKDF2_ITERS, salt, dk.hex())


def verify_password(password: str, stored_hash: str) -> bool:
    if not stored_hash or not password:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 4 or parts[0] != "pbkdf2_sha256":
        return False
    try:
        iters = int(parts[1])
    except ValueError:
        return False
    salt, expected_hex = parts[2], parts[3]
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        iters,
    )
    return hmac.compare_digest(dk.hex(), expected_hex)


class _SessionManager:
    def __init__(self, ttl_sec: int = 604800, store: Any = None):
        self.ttl_sec = max(300, int(ttl_sec))
        self.store = store
        self._lock = threading.RLock()
        self._sessions: Dict[str, Tuple[str, float]] = {}
        self._fails: Dict[str, List[float]] = {}

    def create(self, username: str) -> str:
        token = secrets.token_urlsafe(32)
        exp = time.time() + self.ttl_sec
        with self._lock:
            self._prune()
            self._sessions[token] = (username, exp)
        if self.store is not None:
            self.store.save_web_session(token, username, exp)
        return token

    def validate(self, token: str) -> Optional[str]:
        if not token:
            return None
        now = time.time()
        with self._lock:
            rec = self._sessions.get(token)
            if rec:
                username, expires_at = rec
                if expires_at <= now:
                    self._sessions.pop(token, None)
                    if self.store is not None:
                        self.store.delete_web_session(token)
                    return None
                return username
        if self.store is not None:
            row = self.store.get_web_session(token)
            if row:
                with self._lock:
                    self._sessions[token] = (str(row["username"]), float(row["expires_at"]))
                return str(row["username"])
        return None

    def delete(self, token: str) -> None:
        with self._lock:
            self._sessions.pop(token, None)
        if self.store is not None:
            self.store.delete_web_session(token)

    def check_rate_limit(self, ip: str, max_fails: int = 10, window_sec: float = 300.0) -> bool:
        now = time.time()
        with self._lock:
            hist = [t for t in self._fails.get(ip, []) if (now - t) < window_sec]
            self._fails[ip] = hist
            return len(hist) < max_fails

    def record_fail(self, ip: str) -> None:
        with self._lock:
            self._fails.setdefault(ip, []).append(time.time())

    def clear_fail(self, ip: str) -> None:
        with self._lock:
            self._fails.pop(ip, None)

    def _prune(self) -> None:
        now = time.time()
        expired = [k for k, (_, exp) in self._sessions.items() if exp <= now]
        for k in expired:
            self._sessions.pop(k, None)
        if self.store is not None:
            self.store.prune_web_sessions()


class WebConsoleServer:
    def __init__(self, web_cfg: Dict[str, Any], router: CommandRouter, full_cfg: Optional[Dict[str, Any]] = None):
        self.host = str(web_cfg.get("host", "0.0.0.0"))
        self.port = int(web_cfg.get("port", 8455))
        self.username = str(web_cfg.get("username", "admin")).strip() or "admin"
        self.password_hash = str(web_cfg.get("password_hash", "")).strip()
        # Explicit config / env always wins; otherwise persist generated token in state.db app_meta
        # (never write runtime/config.json, which may be mounted read-only).
        explicit_tok = str(web_cfg.get("agent_token") or os.environ.get("AI_PANEL_TOKEN") or "").strip()
        if explicit_tok:
            self.agent_token = explicit_tok
        elif router.store is not None and hasattr(router.store, "get_meta"):
            stored_tok = router.store.get_meta("agent_token", "").strip()
            if not stored_tok:
                stored_tok = secrets.token_urlsafe(24)
                router.store.set_meta("agent_token", stored_tok)
            self.agent_token = stored_tok
        else:
            self.agent_token = secrets.token_urlsafe(24)
        self.sessions = _SessionManager(int(web_cfg.get("session_ttl_sec", 604800)), store=router.store)
        self.router = router
        self.views = ViewReads()
        self.store = router.store
        mem_cfg = (full_cfg or {}).get("memory") if isinstance((full_cfg or {}).get("memory"), dict) else {}
        mem_aliases = mem_cfg.get("project_aliases") if isinstance(mem_cfg.get("project_aliases"), dict) else {}
        mem_req_app = bool(mem_cfg.get("require_approval", False))
        mem_glob_req = bool(mem_cfg.get("global_require_approval", True))
        mem_q_thr = int(mem_cfg.get("stale_quarantine_threshold", 2) or 2)
        mem_q_cd = float(mem_cfg.get("stale_cooldown_sec", 60.0) if mem_cfg.get("stale_cooldown_sec") is not None else 60.0)
        self.full_cfg = full_cfg
        self.memory = (
            memory.MemoryService(
                router.store,
                aliases=mem_aliases,
                require_approval=mem_req_app,
                global_require_approval=mem_glob_req,
                stale_quarantine_threshold=mem_q_thr,
                stale_cooldown_sec=mem_q_cd,
            )
            if router.store is not None
            else None
        )
        # Shared SSE snapshot cache + condition variable so state changes push immediately.
        self._sse_lock = threading.Lock()
        self._sse_cond = threading.Condition(self._sse_lock)
        self.review_lock = threading.Lock()
        self.reviewed = {}
        self._sse_version = 0
        self._recent_signatures = {}
        router.on_hook = self.notify_state_change
        self._sse_cache: Optional[Dict[str, Any]] = None
        self._sse_changes: Dict[int, List[str]] = {}
        self.hub = NodeHub(
            store=router.store,
            on_panes_changed=self.notify_state_change,
            memories_rev_fn=(lambda: self.memory.memories_rev) if self.memory is not None else None,
        )
        router.commands.hub = self.hub
        self.tasks = TaskService(self.hub, router)
        db_p = getattr(router.store, "db_path", "") if router.store is not None else ""
        if db_p and os.path.isabs(db_p):
            self.uploads_dir = os.path.join(os.path.dirname(db_p), "uploads")
        else:
            self.uploads_dir = uploads.default_uploads_dir()
        self.local_hostname = socket.gethostname()
        try:
            self.local_ip = socket.gethostbyname(self.local_hostname)
        except OSError:
            self.local_ip = "127.0.0.1"
        self._server: Optional[ThreadingHTTPServer] = None
        self._thread: Optional[threading.Thread] = None
        # Precomputed compressed split assets + ETags for fast desktop/mobile loads.
        self._app_raw = APP_HTML_SPLIT.encode("utf-8")
        self._app_gz = gzip.compress(self._app_raw, compresslevel=6)
        self._app_etag = '"{}"'.format(hashlib.sha1(self._app_raw).hexdigest()[:16])
        self._css_raw = APP_CSS.encode("utf-8")
        self._css_gz = gzip.compress(self._css_raw, compresslevel=6)
        self._css_etag = '"{}"'.format(CSS_HASH)
        self._feature_gz = {k: gzip.compress(v, compresslevel=6) for k, v in FEATURE_JS.items()}
        self._js_raw = BOOT_JS.encode("utf-8")
        self._js_gz = gzip.compress(self._js_raw, compresslevel=6)
        self._js_etag = '"{}"'.format(JS_HASH)
        self._login_raw = LOGIN_HTML.encode("utf-8")
        self._login_gz = gzip.compress(self._login_raw, compresslevel=6)
        self._login_etag = '"{}"'.format(hashlib.sha1(self._login_raw).hexdigest()[:16])

    def read_view(self, user, node, kind, args):
        if kind not in ("tail", "transcript"):
            raise ValueError("not a read-only pane view")
        pid = args["target"]
        local = node == "local"
        if local and self.router.on_interaction:
            self.router.on_interaction(pid)
        pane = (self.store.get_pane(pid) if local else self.hub.remote_pane(node, pid)) or {}
        key = (user, node, pane.get("instance"), kind, tuple(sorted(args.items())))

        def load():
            if local:
                return self.router.execute(kind, args, source="web:" + user)
            return self.hub.call_node(node, kind, args)

        return self.views.read(key, load)

    def notify_state_change(self, changed_keys: Optional[List[str]] = None) -> None:
        with self._sse_cond:
            self._sse_cache = None
            self._sse_version += 1
            if changed_keys and len(changed_keys) <= 24:
                self._sse_changes[self._sse_version] = [str(k) for k in changed_keys[:24]]
            else:
                self._sse_changes[self._sse_version] = ["*"]
            if len(self._sse_changes) > 64:
                cutoff = self._sse_version - 64
                for vk in [k for k in self._sse_changes.keys() if k < cutoff]:
                    self._sse_changes.pop(vk, None)
            self._sse_cond.notify_all()

    def _collect_sse_changed_keys(self, since_ver: int, through=None) -> List[str]:
        with self._sse_lock:
            through = self._sse_version if through is None else through
            if since_ver < 0 or self._sse_version - since_ver > 48 or through <= since_ver:
                return ["*"]
            out: List[str] = []
            seen: set = set()
            for v in range(since_ver + 1, through + 1):
                ks = self._sse_changes.get(v)
                if not ks:
                    return ["*"]
                if "*" in ks:
                    return ["*"]
                for k in ks:
                    if k not in seen:
                        seen.add(k)
                        out.append(k)
                        if len(out) >= 24:
                            return ["*"]
            return out

    def _invalidate_state_snapshot(self) -> None:
        self.notify_state_change()

    def _get_state_snapshot(self, force: bool = False) -> Dict[str, Any]:
        now = time.time()
        with self._sse_lock:
            if not force and self._sse_cache is not None and (now - self._sse_cache["ts"]) < 0.65:
                return self._sse_cache
            ver_before = self._sse_version
            local_res = self.router.execute("list", {}, source="sse")
            local_panes = local_res.get("panes") or []
            remote_panes = self.hub.get_remote_panes(include_all=True)
            counts = self.hub.aggregate_counts(local_res.get("counts") or {})
            rows = {}
            for pane in local_panes:
                pid = pane["pane_id"]
                if pid.startswith("%"):
                    key = "local::" + pid
                    rows[key] = dict(pane, node_id="local", remote_key=key, tracked=True)
            rows.update((p["remote_key"], p) for p in remote_panes)
            # Store fingerprints, never a history of terminal text. A heartbeat
            # timestamp or persistence-only revision does not require a redraw.
            signatures = {}
            for key, row in rows.items():
                fields = {k: v for k, v in row.items() if k not in ("revision", "last_seen_at")}
                signatures[key] = hashlib.sha1(json.dumps(fields, sort_keys=True, ensure_ascii=False)
                                                .encode("utf-8")).hexdigest()[:16]
            sig = hashlib.sha1(json.dumps([signatures, counts], sort_keys=True).encode()).hexdigest()[:16]
            snap = {"version": ver_before, "ts": now, "sig": sig, "counts": counts, "app_etag": self._app_etag,
                    "rows": rows, "signatures": signatures}
            self._recent_signatures[sig] = signatures
            if len(self._recent_signatures) > 32:
                del self._recent_signatures[next(iter(self._recent_signatures))]
            if self._sse_version == ver_before:
                self._sse_cache = snap
            return snap

    def state_event(self, base, snap):
        event = {k: snap[k] for k in ("sig", "counts", "app_etag", "ts", "version")}
        event["changed_keys"] = ["*"]
        with self._sse_lock:
            previous = self._recent_signatures.get(base)
        if previous is None:
            return event
        current = snap["signatures"]
        changed = sorted(k for k in previous.keys() | current.keys() if previous.get(k) != current.get(k))
        if len(changed) > 24:
            return event
        event["changed_keys"] = changed
        patch = dict(base=base, upsert=[snap["rows"][k] for k in changed if k in current],
                     removed=[k for k in changed if k not in current])
        if len(json.dumps(patch, ensure_ascii=False).encode("utf-8")) <= 65536:
            event["delta"] = patch
        return event

    def start(self) -> None:
        if not self.password_hash:
            raise ValueError(
                "web.password_hash is empty; run './bin/ai-panel web-passwd <user> <password>' first"
            )

        app = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"
            timeout = 15

            def log_message(self, fmt: str, *a: Any) -> None:
                logger.debug("web %s: " + fmt, self.client_address[0], *a)

            def handle_one_request(self) -> None:
                try:
                    super().handle_one_request()
                except (BrokenPipeError, ConnectionResetError, TimeoutError, socket.timeout):
                    self.close_connection = True

            def _send_bytes(
                self,
                code: int,
                body: bytes,
                content_type: str,
                extra_headers: Optional[List[Tuple[str, str]]] = None,
                etag: str = "",
                gz_body: Optional[bytes] = None,
                cache_control: str = "no-store",
            ) -> None:
                if etag and code == 200:
                    inm = (self.headers.get("If-None-Match") or "").strip()
                    if inm and (inm == etag or inm == "*"):
                        self.send_response(304)
                        self.send_header("ETag", etag)
                        self.send_header("Cache-Control", cache_control)
                        self.send_header("X-Content-Type-Options", "nosniff")
                        self.send_header("Referrer-Policy", "same-origin")
                        self.end_headers()
                        return
                accept_enc = (self.headers.get("Accept-Encoding") or "").lower()
                use_gz = False
                payload = body
                if "gzip" in accept_enc and code == 200 and len(body) >= 1024:
                    if gz_body is not None:
                        payload = gz_body
                        use_gz = True
                    elif not content_type.startswith("text/event-stream"):
                        payload = gzip.compress(body, compresslevel=1)
                        use_gz = True
                self.send_response(code)
                if self.command == "POST" and not self._body_consumed:
                    # An early auth rejection leaves a body on the socket. It must
                    # never become the request line for a subsequent request.
                    self.send_header("Connection", "close")
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(payload)))
                if use_gz:
                    self.send_header("Content-Encoding", "gzip")
                    self.send_header("Vary", "Accept-Encoding")
                if etag:
                    self.send_header("ETag", etag)
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("X-Frame-Options", "DENY")
                self.send_header("Referrer-Policy", "same-origin")
                self.send_header("Cache-Control", cache_control)
                for k, v in (extra_headers or []):
                    self.send_header(k, v)
                try:
                    self.end_headers()
                    self.wfile.write(payload)
                except (BrokenPipeError, ConnectionResetError, OSError):
                    self.close_connection = True

            def _send_json(
                self,
                code: int,
                obj: Dict[str, Any],
                extra_headers: Optional[List[Tuple[str, str]]] = None,
                use_etag: bool = False,
                cache_control: str = "no-store",
            ) -> None:
                body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
                etag = '"{}"'.format(hashlib.sha1(body).hexdigest()[:16]) if (use_etag and code == 200) else ""
                self._send_bytes(
                    code,
                    body,
                    "application/json; charset=utf-8",
                    extra_headers=extra_headers,
                    etag=etag,
                    cache_control=cache_control,
                )

            def _send_html(
                self,
                code: int,
                raw_body: bytes,
                gz_body: Optional[bytes] = None,
                etag: str = "",
                cache_control: str = "no-cache",
            ) -> None:
                self._send_bytes(
                    code, raw_body, "text/html; charset=utf-8",
                    etag=etag, gz_body=gz_body, cache_control=cache_control,
                )

            def _get_cookie_token(self) -> str:
                raw = self.headers.get("Cookie", "")
                if not raw:
                    return ""
                c = SimpleCookie()
                try:
                    c.load(raw)
                except Exception:
                    return ""
                morsel = c.get(_SESSION_COOKIE)
                return morsel.value if morsel else ""

            def _current_user(self) -> Optional[str]:
                return app.sessions.validate(self._get_cookie_token())

            def _agent_authorized(self) -> bool:
                if not app.agent_token:
                    return False
                hdr = self.headers.get("Authorization", "")
                tok = hdr[7:].strip() if hdr.lower().startswith("bearer ") else hdr.strip()
                if not tok:
                    return False
                return hmac.compare_digest(tok, app.agent_token)

            def _read_json(self, max_bytes: int = 4 * 1024 * 1024) -> Optional[Dict[str, Any]]:
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                except ValueError:
                    return None
                if not 0 <= length <= max_bytes:
                    return None
                raw = self.rfile.read(length) if length > 0 else b"{}"
                self._body_consumed = not length or len(raw) == length
                try:
                    data = json.loads(raw.decode("utf-8") or "{}")
                    return data if isinstance(data, dict) else None
                except ValueError:
                    return None

            def do_GET(self) -> None:
                path = urlparse(self.path).path
                measured = {"/api/panes", "/api/tail", "/api/transcript", "/api/memories", "/api/queue"}
                if path not in measured:
                    return self._get()
                started = time.monotonic()
                try:
                    return self._get()
                finally:
                    app.router.metrics.observe(path, time.monotonic() - started)

            def _get(self) -> None:
                parsed = urlparse(self.path)
                path = parsed.path
                qs = parse_qs(parsed.query)

                if path == "/health":
                    self._send_json(200, {"ok": True, "service": "ai-panel-web"})
                    return

                # Public standalone agent script download (contains no secrets).
                if path == "/agent/ai_panel_agent.py":
                    if not os.path.isfile(_AGENT_SCRIPT_PATH):
                        self._send_json(404, {"ok": False, "error": "agent script not found"})
                        return
                    with open(_AGENT_SCRIPT_PATH, "rb") as f:
                        content = f.read()
                    self._send_bytes(200, content, "text/x-python; charset=utf-8")
                    return

                # Remote agent long-poll endpoint (Bearer agent_token).
                if path == "/api/agent/poll":
                    return web_agents.poll(self, app, qs)

                # Agent-to-Agent (A2A) cross-node endpoints (Bearer agent_token).
                if path.startswith("/api/a2a/"):
                    return web_agents.get(self, app, path, qs)

                # Cross-agent memory GET endpoints (strict dual-track auth).
                if path == "/api/memories" or path.startswith("/api/memories/"):
                    return web_memory.get(self, app, path, qs)

                if path == "/static/styles.css":
                    self._send_bytes(
                        200,
                        app._css_raw,
                        "text/css; charset=utf-8",
                        etag=app._css_etag,
                        gz_body=app._css_gz,
                        cache_control="public, max-age=31536000, immutable",
                    )
                    return

                if path.startswith("/static/") and path.endswith(".js") and path[8:-3] in FEATURE_JS:
                    feature = path[8:-3]
                    version = FEATURE_VERSIONS[feature]
                    if qs.get("v") != [version]:
                        self._send_json(404, {"ok": False, "error": "refresh required"})
                        return
                    self._send_bytes(200, FEATURE_JS[feature], "application/javascript; charset=utf-8",
                                     gz_body=app._feature_gz[feature], etag='"' + version + '"',
                                     cache_control="public, max-age=31536000, immutable")
                    return

                if path == "/static/app.js":
                    self._send_bytes(
                        200,
                        app._js_raw,
                        "application/javascript; charset=utf-8",
                        etag=app._js_etag,
                        gz_body=app._js_gz,
                        cache_control="public, max-age=31536000, immutable",
                    )
                    return

                if path == "/manifest.json":
                    manifest = {
                        "name": "MuxDesk",
                        "short_name": "MuxDesk",
                        "description": "Zero-dependency tmux mission control for AI coding CLIs",
                        "start_url": "/",
                        "display": "standalone",
                        "background_color": "#11151f",
                        "theme_color": "#171b26",
                        "icons": [
                            {"src": "/icon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any maskable"}
                        ],
                    }
                    self._send_json(200, manifest)
                    return

                if path == "/icon.svg":
                    svg = BRAND_SVG.encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "image/svg+xml; charset=utf-8")
                    self.send_header("Content-Length", str(len(svg)))
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.end_headers()
                    self.wfile.write(svg)
                    return

                if path == "/login":
                    if self._current_user():
                        self.send_response(302)
                        self.send_header("Location", "/")
                        self.end_headers()
                        return
                    self._send_html(200, app._login_raw, gz_body=app._login_gz, etag=app._login_etag)
                    return

                user = self._current_user()
                if path == "/" or path == "/index.html":
                    if not user:
                        self.send_response(302)
                        self.send_header("Location", "/login")
                        self.end_headers()
                        return
                    self._send_html(200, app._app_raw, gz_body=app._app_gz, etag=app._app_etag)
                    return

                if not user:
                    self._send_json(401, {"ok": False, "error": "unauthorized"})
                    return

                if path == "/api/tasks/handoff":
                    try:
                        note = app.tasks.handoff_note(user, qs.get("id", [""])[0],
                                                     int(qs.get("revision", ["0"])[0]))
                    except ValueError:
                        self._send_json(409, {"ok": False, "error": "任务不可用或已变化，请刷新"})
                        return
                    self._send_json(200, {"ok": True, "note": note})
                    return

                if path == "/api/metrics":
                    self._send_json(200, dict(ok=True, **app.router.metrics.snapshot()), cache_control="no-store")
                    return

                if path == "/api/tasks/detail":
                    try:
                        task = app.tasks.detail(user, qs.get("id", [""])[0], qs.get("since_revision", [None])[0])
                    except ValueError as exc:
                        self._send_json(404, {"ok": False, "error": str(exc)})
                        return
                    self._send_json(200, {"ok": True, "task": task, "unchanged": task is None,
                                          "mode": app.tasks.mode})
                    return

                if path == "/api/tasks":
                    items = (app.tasks.list_summaries(user) if qs.get("view") == ["summary"]
                             else app.router.store.list_tasks(username=user))
                    self._send_json(200, {"ok": True, "tasks": items, "mode": app.tasks.mode})
                    return

                if path == "/api/me":
                    self._send_json(200, {"ok": True, "username": user})
                    return

                if path == "/api/nodes":
                    return web_sessions.nodes(self, app, user, _get_latest_agent_version())

                if path == "/api/panes":
                    return web_sessions.panes(self, app, user, qs)

                if path == "/api/btw_state":
                    from . import btw_state as _btw_state
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    tool_q = (qs.get("tool", [""])[0] or "").strip().lower()
                    if node_id and node_id != "local":
                        tail_res = app.hub.call_node(node_id, "tail", {"target": target, "lines": 80})
                    else:
                        tail_res = app.router.execute("tail", {"target": target, "lines": 80}, source="web:{}".format(user))
                    if not tail_res.get("ok"):
                        self._send_json(400, {"ok": False, "error": tail_res.get("error") or "capture failed"})
                        return
                    bs = _btw_state.detect_btw_state(tool_q, str(tail_res.get("text") or ""))
                    bs["ok"] = True
                    self._send_json(200, bs)
                    return

                if path == "/api/tail":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    target = qs.get("target", [""])[0]
                    if_sig = (qs.get("if_sig", [""])[0] or "").strip()
                    try:
                        lines = int(qs.get("lines", ["120"])[0])
                    except ValueError:
                        lines = 120
                    lines = max(5, min(lines, 500))
                    res = app.read_view(user, node_id, "tail", dict(target=target, lines=lines, if_sig=if_sig))
                    if res.get("ok") and not res.get("unchanged"):
                        sig = res.get("sig") or tail_signature(lines, res)
                        res = dict(res, sig=sig)
                        if if_sig and if_sig == sig:
                            res = dict(ok=True, unchanged=True, sig=sig)
                    self._send_json(200 if res.get("ok") else 400, res, use_etag=bool(res.get("ok")), cache_control="private, no-cache")
                    return

                if path == "/api/skills":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    tool = (qs.get("tool", [""])[0] or "").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    cwd = (qs.get("cwd", [""])[0] or "").strip()
                    if node_id and node_id != "local":
                        res = app.hub.call_node(node_id, "skills", {"tool": tool, "cwd": cwd})
                    else:
                        res = app.router.execute(
                            "skills", {"tool": tool, "target": target, "cwd": cwd}, source="web:{}".format(user)
                        )
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                if path == "/api/tool_info":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    tool = (qs.get("tool", [""])[0] or "").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    cwd = (qs.get("cwd", [""])[0] or "").strip()
                    if node_id and node_id != "local":
                        res = app.hub.call_node(node_id, "tool_info", {"tool": tool, "target": target, "cwd": cwd})
                    else:
                        res = app.router.execute(
                            "tool_info", {"tool": tool, "target": target, "cwd": cwd}, source="web:{}".format(user)
                        )
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                if path == "/api/git_diff":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    cwd = (qs.get("cwd", [""])[0] or "").strip()
                    file_path = (qs.get("file", [""])[0] or "").strip()
                    mode_val = (qs.get("mode", ["work"])[0] or "work").strip()
                    commit_val = (qs.get("commit", [""])[0] or "").strip()
                    if node_id and node_id != "local":
                        res = app.hub.call_node(node_id, "git_diff", {"cwd": cwd, "file": file_path, "mode": mode_val, "commit": commit_val})
                    else:
                        res = app.router.execute(
                            "git_diff",
                            {"target": target, "cwd": cwd, "file": file_path, "mode": mode_val, "commit": commit_val},
                            source="web:{}".format(user),
                        )
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                if path == "/api/artifact":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    kind = (qs.get("kind", [""])[0] or "").strip()
                    name = (qs.get("name", [""])[0] or "").strip()
                    conv_id = (qs.get("conv_id", [""])[0] or "").strip()
                    if node_id and node_id != "local":
                        res = app.hub.call_node(node_id, "artifact", {"kind": kind, "name": name, "conv_id": conv_id})
                    else:
                        res = app.router.execute(
                            "artifact", {"kind": kind, "name": name, "conv_id": conv_id}, source="web:{}".format(user)
                        )
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                if path == "/api/read_file":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    cwd = (qs.get("cwd", [""])[0] or "").strip()
                    fpath = (qs.get("path", [""])[0] or "").strip()
                    if node_id and node_id != "local":
                        res = app.hub.call_node(node_id, "read_file", {"target": target, "cwd": cwd, "path": fpath})
                    else:
                        res = app.router.execute(
                            "read_file", {"target": target, "cwd": cwd, "path": fpath}, source="web:{}".format(user)
                        )
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                if path == "/api/image":
                    import base64 as _b64
                    from . import fs_browser as _fsb
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    cwd = (qs.get("cwd", [""])[0] or "").strip()
                    fpath = (qs.get("path", [""])[0] or "").strip()
                    download = qs.get("download", ["0"])[0] in ("1", "true", "yes")
                    if node_id and node_id != "local":
                        res = app.hub.call_node(node_id, "read_image", {"target": target, "cwd": cwd, "path": fpath})
                        if not res.get("ok"):
                            self._send_json(404, {"ok": False, "error": res.get("error") or "image not found"})
                            return
                        try:
                            raw_img = _b64.b64decode(str(res.get("data_b64") or ""), validate=True)
                        except Exception:
                            self._send_json(502, {"ok": False, "error": "invalid remote image payload"})
                            return
                        sniffed = uploads.sniff_image_type(raw_img)
                        if not sniffed:
                            self._send_json(415, {"ok": False, "error": "invalid image content"})
                            return
                        _, mime = sniffed
                        fname = os.path.basename(str(res.get("name") or "image"))
                    else:
                        if target and not cwd:
                            lp = app.router._resolve_pane(target)
                            if lp:
                                cwd = str(lp.get("cwd") or "")
                        raw_img, mime, fname, _, err = _fsb.read_workspace_image(path=fpath, cwd=cwd)
                        if err or raw_img is None:
                            self._send_json(404, {"ok": False, "error": err or "image not found"})
                            return
                    safe_fn = re.sub(r'["\\\r\n]', "_", fname or "image")
                    disp = "attachment" if download else "inline"
                    self._send_bytes(
                        200,
                        raw_img,
                        mime,
                        extra_headers=[("Content-Disposition", '{}; filename="{}"'.format(disp, safe_fn))],
                        cache_control="private, max-age=300",
                    )
                    return

                if path == "/api/side_threads":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    tool_q = (qs.get("tool", [""])[0] or "").strip().lower()
                    cwd = (qs.get("cwd", [""])[0] or "").strip()
                    thread_id = (qs.get("thread_id", [""])[0] or "").strip()
                    if node_id and node_id != "local":
                        self._send_json(200, {"ok": True, "native": False, "tool": tool_q, "threads": [], "messages": [], "message": "远端节点暂用终端侧栏检测"})
                        return
                    if tool_q != "codex":
                        self._send_json(200, {"ok": True, "native": False, "tool": tool_q, "threads": [], "messages": []})
                        return
                    pane_row = app.router.store.get_pane(target) if target else None
                    pane_pid = int(pane_row.get("pane_pid") or 0) if pane_row else 0
                    if pane_pid <= 0 and target:
                        from . import tmux_ctl
                        try:
                            live_panes = tmux_ctl.list_panes()
                        except tmux_ctl.PaneScanError:
                            live_panes = []
                        for item in live_panes:
                            if str(item.get("pane_id")) == target:
                                pane_pid = int(item.get("pane_pid") or 0)
                                break
                    res = transcript.list_codex_side_threads(pane_pid=pane_pid, cwd=cwd, thread_id=thread_id, limit=80)
                    self._send_json(200, res)
                    return

                if path == "/api/ku_doc":
                    action = (qs.get("action", ["status"])[0] or "status").strip().lower()
                    refresh = (qs.get("refresh", ["0"])[0] or "0").strip() in ("1", "true", "yes")
                    probe = (qs.get("probe", ["0"])[0] or "0").strip() in ("1", "true", "yes")
                    if action == "status":
                        res = ku_doc.get_status(app.router.cfg, probe=probe, refresh=refresh)
                        self._send_json(200, res)
                    elif action == "recent":
                        res = ku_doc.list_recent(app.router.cfg, limit=12, refresh=refresh)
                        self._send_json(200 if res.get("ok") else 400, res)
                    elif action == "search":
                        q = (qs.get("q", [""])[0] or "").strip()
                        res = ku_doc.search_docs(q, app.router.cfg, limit=12)
                        self._send_json(200 if res.get("ok") else 400, res)
                    elif action == "read":
                        u = (qs.get("url", [""])[0] or "").strip()
                        did = (qs.get("doc_id", [""])[0] or "").strip()
                        res = ku_doc.read_doc(url=u, doc_id=did, cfg=app.router.cfg)
                        self._send_json(200 if res.get("ok") else 400, res)
                    elif action == "meta":
                        u = (qs.get("url", [""])[0] or "").strip()
                        did = (qs.get("doc_id", [""])[0] or "").strip()
                        res = ku_doc.resolve_doc_meta(url=u, doc_id=did, cfg=app.router.cfg)
                        self._send_json(200 if res.get("ok") else 400, res)
                    elif action == "perm":
                        did = (qs.get("doc_id", [""])[0] or "").strip()
                        res = ku_doc.check_permission(did, cfg=app.router.cfg)
                        self._send_json(200 if res.get("ok") else 400, res)
                    else:
                        self._send_json(400, {"ok": False, "error": "unsupported ku_doc action"})
                    return

                if path == "/api/transcript":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    tool = (qs.get("tool", [""])[0] or "").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    cwd = (qs.get("cwd", [""])[0] or "").strip()
                    if_sig = (qs.get("if_sig", [""])[0] or "").strip()
                    try:
                        limit = int(qs.get("limit", ["80"])[0])
                    except ValueError:
                        limit = 80
                    args = dict(tool=tool, target=target, cwd=cwd, limit=limit, if_sig=if_sig)
                    if qs.get("paged") == ["1"]:
                        # Older Agents ignore the new options and still receive their usual 80 rows.
                        args.update(page_size=max(1, min(80, limit)), limit=80,
                                    before=qs.get("before", [""])[0][:64],
                                    anchor=qs.get("anchor", [""])[0][:64])
                        if args["before"] or args["anchor"]:
                            args["if_sig"] = ""
                    res = app.read_view(user, node_id, "transcript", args)
                    if node_id != "local":
                        if isinstance(res, dict) and res.get("ok") and not res.get("unchanged") and isinstance(res.get("messages"), list):
                            cleaned_msgs = [
                                m for m in res["messages"]
                                if not (isinstance(m, dict) and m.get("role") == "user" and transcript._is_injected_user_prompt(str(m.get("text") or "")))
                            ]
                            if len(cleaned_msgs) != len(res["messages"]):
                                res = dict(res)
                                res["messages"] = cleaned_msgs
                                res["message_count"] = len(cleaned_msgs)
                    self._send_json(200 if res.get("ok") else 400, res, use_etag=bool(res.get("ok")), cache_control="private, no-cache")
                    return

                if path == "/api/search":
                    q = (qs.get("q", [""])[0] or "").strip()
                    if len(q) < 2:
                        self._send_json(200, {"ok": True, "query": q, "hits": []})
                        return
                    local_panes = (app.router.execute("list", {}, source="web:{}".format(user)).get("panes") or [])
                    for lp in local_panes:
                        lp.setdefault("node_id", "local")
                        lp.setdefault("remote_key", "local::{}".format(lp.get("pane_id", "")))
                    hits = transcript.search_transcripts(local_panes, q, limit=24)
                    # Also match remote pane titles/summaries/sessions in memory.
                    ql = q.lower()
                    for rp in app.hub.get_remote_panes(include_all=False):
                        blob = "{} {} {}".format(rp.get("session", ""), rp.get("title", ""), rp.get("last_summary", ""))
                        pos = blob.lower().find(ql)
                        if pos >= 0 and len(hits) < 30:
                            s = blob[max(0, pos - 30):min(len(blob), pos + len(q) + 70)].replace("\n", " ").strip()
                            hits.append({
                                "remote_key": rp.get("remote_key", ""),
                                "node_id": rp.get("node_id", ""),
                                "pane_id": rp.get("pane_id", ""),
                                "session": rp.get("session", ""),
                                "tool": rp.get("tool", ""),
                                "role": "summary",
                                "ts": "",
                                "snippet": s,
                                "msg_offset": -1,
                            })
                    self._send_json(200, {"ok": True, "query": q, "hits": hits})
                    return

                if path == "/api/stats":
                    try:
                        days = int(qs.get("days", ["7"])[0])
                    except ValueError:
                        days = 7
                    st = app.store.get_stats_summary(days=days) if app.store is not None else {"days": days, "daily": [], "by_tool": [], "total_events": 0}
                    local_res = app.router.execute("list", {}, source="web:{}".format(user))
                    counts = app.hub.aggregate_counts(local_res.get("counts") or {})
                    self._send_json(200, {"ok": True, "stats": st, "counts": counts})
                    return

                if path == "/api/events":
                    try:
                        limit = int(qs.get("limit", ["60"])[0])
                    except ValueError:
                        limit = 60
                    pane_id = qs.get("pane_id", [""])[0]
                    node_id = qs.get("node", ["local"])[0]
                    if node_id != "local":
                        events = app.hub.remote_events(node_id, pane_id, limit)
                        self._send_json(200, {"ok": True, "events": events})
                        return
                    res = app.router.execute(
                        "events", {"limit": limit, "pane_id": pane_id}, source="web:{}".format(user)
                    )
                    self._send_json(200, res)
                    return

                if path == "/api/queue":
                    status = (qs.get("status", ["all"])[0] or "all").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    res = app.router.execute("queue", {"status": status, "target": target}, source="web:{}".format(user))
                    self._send_json(200, res)
                    return

                if path == "/api/list_dir":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    dir_path = (qs.get("path", [""])[0] or "").strip()
                    show_hidden = qs.get("show_hidden", ["0"])[0] in ("1", "true", "yes")
                    if node_id and node_id != "local":
                        res = app.hub.call_node(
                            node_id, "list_dir", {"path": dir_path, "show_hidden": show_hidden}
                        )
                    else:
                        res = app.router.execute(
                            "list_dir",
                            {"path": dir_path, "show_hidden": show_hidden},
                            source="web:{}".format(user),
                        )
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                if path == "/api/models":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    tool = (qs.get("tool", [""])[0] or "").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    cwd = (qs.get("cwd", [""])[0] or "").strip()
                    if node_id and node_id != "local":
                        res = app.hub.call_node(node_id, "models", {"tool": tool, "target": target, "cwd": cwd})
                    else:
                        res = app.router.execute(
                            "models", {"tool": tool, "target": target, "cwd": cwd}, source="web:{}".format(user)
                        )
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                if path == "/api/prefs":
                    prefs = app.store.get_user_prefs(user) if app.store is not None else {}
                    self._send_json(200, {"ok": True, "prefs": prefs})
                    return

                if path == "/api/bookmarks":
                    items = app.store.list_bookmarks(user) if app.store is not None else []
                    self._send_json(200, {"ok": True, "bookmarks": items})
                    return

                if path.startswith("/api/uploads/"):
                    img_name = path[len("/api/uploads/"):].strip()
                    raw_img, mime, err = uploads.read_uploaded_image(img_name, app.uploads_dir)
                    if err or raw_img is None:
                        self._send_json(404, {"ok": False, "error": err or "image not found"})
                        return
                    self._send_bytes(
                        200,
                        raw_img,
                        mime,
                        extra_headers=[("Content-Disposition", 'inline; filename="{}"'.format(img_name))],
                        cache_control="private, max-age=86400",
                    )
                    return

                if path == "/api/events_stream":
                    return web_sessions.stream(self, app, qs.get("since", [""])[0])

                if path == "/api/update":
                    force = qs.get("force", ["0"])[0] in ("1", "true", "yes")
                    res = updater.check_update(app.router.cfg, force=force)
                    self._send_json(200, res)
                    return

                if path == "/api/cli_status":
                    node_id = (qs.get("node", ["local"])[0] or "local").strip()
                    tool = (qs.get("tool", [""])[0] or "").strip()
                    target = (qs.get("target", [""])[0] or "").strip()
                    cwd = (qs.get("cwd", [""])[0] or "").strip()
                    if node_id and node_id != "local":
                        res = app.hub.call_node(node_id, "cli_status", {"tool": tool, "target": target, "cwd": cwd})
                    else:
                        res = app.router.execute(
                            "cli_status", {"tool": tool, "target": target, "cwd": cwd}, source="web:{}".format(user)
                        )
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                self._send_json(404, {"ok": False, "error": "not found"})

            def do_POST(self) -> None:
                self._body_consumed = False
                parsed = urlparse(self.path)
                path = parsed.path
                ip = self.client_address[0]

                # Remote agent endpoints (Bearer agent_token).
                if path in ("/api/agent/heartbeat", "/api/agent/heartbeat_delta"):
                    return web_agents.heartbeat(self, app, ip, delta=path.endswith("_delta"))

                if path == "/api/agent/result":
                    return web_agents.result(self, app)

                # Agent-to-Agent (A2A) cross-node POST endpoints (Bearer agent_token).
                if path.startswith("/api/a2a/"):
                    return web_agents.post(self, app, path)

                # Cross-agent memory POST endpoints (strict dual-track auth).
                if path == "/api/memories" or path.startswith("/api/memories/"):
                    return web_memory.post(self, app, path)

                if path == "/api/auth/login":
                    if not app.sessions.check_rate_limit(ip):
                        self._send_json(429, {"ok": False, "error": "登录失败次数过多，请 5 分钟后再试"})
                        return
                    data = self._read_json()
                    if not data:
                        self._send_json(400, {"ok": False, "error": "invalid json"})
                        return
                    u = str(data.get("username", "")).strip()
                    p = str(data.get("password", ""))
                    user_ok = hmac.compare_digest(u, app.username)
                    pass_ok = verify_password(p, app.password_hash)
                    if not (user_ok and pass_ok):
                        app.sessions.record_fail(ip)
                        logger.warning("web login failed for user=%s ip=%s", u[:40], ip)
                        self._send_json(401, {"ok": False, "error": "账号或密码错误"})
                        return
                    app.sessions.clear_fail(ip)
                    token = app.sessions.create(u)
                    cookie = "{}={}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}".format(
                        _SESSION_COOKIE, token, app.sessions.ttl_sec
                    )
                    logger.info("web login ok for user=%s ip=%s", u, ip)
                    self._send_json(
                        200,
                        {"ok": True, "username": u},
                        extra_headers=[("Set-Cookie", cookie)],
                    )
                    return

                if path == "/api/auth/logout":
                    tok = self._get_cookie_token()
                    if tok:
                        app.sessions.delete(tok)
                    cookie = "{}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0".format(_SESSION_COOKIE)
                    self._send_json(200, {"ok": True}, extra_headers=[("Set-Cookie", cookie)])
                    return

                user = self._current_user()
                if not user:
                    self._send_json(401, {"ok": False, "error": "unauthorized"})
                    return

                if self.headers.get("X-Requested-With") != "ai-panel":
                    self._send_json(403, {"ok": False, "error": "missing X-Requested-With header"})
                    return

                if path == "/api/tasks":
                    data = self._read_json()
                    try:
                        if not isinstance(data, dict):
                            raise ValueError("invalid json")
                        task = app.tasks.execute(user, data)
                    except ValueError as exc:
                        self._send_json(400, {"ok": False, "error": str(exc)})
                        return
                    field = "report" if data.get("action") in ("validate", "preflight") else "task"
                    self._send_json(200, {"ok": True, field: task})
                    return

                if path == "/api/ku_doc":
                    data = self._read_json()
                    if not isinstance(data, dict):
                        self._send_json(400, {"ok": False, "error": "invalid json"})
                        return
                    action = str(data.get("action") or "edit").strip().lower()
                    if action != "edit":
                        self._send_json(400, {"ok": False, "error": "unsupported ku_doc POST action"})
                        return
                    res = ku_doc.edit_doc(
                        url=str(data.get("url") or ""),
                        doc_id=str(data.get("doc_id") or ""),
                        mode=str(data.get("mode") or "append"),
                        markdown=str(data.get("markdown") or ""),
                        publish=bool(data.get("publish", True)),
                        expected_version=data.get("expected_version"),
                        cfg=app.router.cfg,
                    )
                    code = 200 if res.get("ok") else (409 if res.get("conflict") else 400)
                    self._send_json(code, res)
                    return

                if path == "/api/prefs":
                    data = self._read_json()
                    if not isinstance(data, dict):
                        self._send_json(400, {"ok": False, "error": "invalid json"})
                        return
                    allowed_keys = ("theme", "font_fam", "font_size", "md_bar", "prompts_open", "pinned_keys", "sort_mode", "prompt_templates")
                    clean = {k: data[k] for k in allowed_keys if k in data}
                    if data.get("density") in ("compact", "normal", "roomy"):
                        clean["density"] = data["density"]
                    if isinstance(data.get("pane_settings"), dict):
                        clean["pane_settings"] = web_sessions.pane_preferences(data["pane_settings"])
                    if "prompt_templates" in clean:
                        raw_pt = clean["prompt_templates"]
                        if isinstance(raw_pt, list):
                            norm_pt: List[Dict[str, str]] = []
                            for it in raw_pt[:30]:
                                if not isinstance(it, dict):
                                    continue
                                nm = str(it.get("name") or "").strip()[:40]
                                tx = str(it.get("text") or "").strip()[:4000]
                                tid = str(it.get("id") or "").strip()[:40] or "tpl_{}".format(len(norm_pt) + 1)
                                if nm and tx:
                                    norm_pt.append({"id": tid, "name": nm, "text": tx})
                            clean["prompt_templates"] = norm_pt
                        else:
                            del clean["prompt_templates"]
                    if "sort_mode" in clean:
                        sm = str(clean["sort_mode"] or "").strip()
                        if sm in ("smart", "name", "recent", "node", "project", "custom"):
                            clean["sort_mode"] = sm
                        else:
                            del clean["sort_mode"]
                    if "pinned_keys" in clean:
                        raw_pk = clean["pinned_keys"]
                        if isinstance(raw_pk, list):
                            seen = set()
                            norm_pk: List[str] = []
                            for item in raw_pk[:200]:
                                s = str(item or "").strip()[:120]
                                if s and s not in seen:
                                    seen.add(s)
                                    norm_pk.append(s)
                                    if len(norm_pk) >= 50:
                                        break
                            clean["pinned_keys"] = norm_pk
                        else:
                            del clean["pinned_keys"]
                    prefs = app.store.set_user_prefs(user, clean) if app.store is not None else clean
                    self._send_json(200, {"ok": True, "prefs": prefs})
                    return

                if path == "/api/update":
                    data = self._read_json() or {}
                    restart = bool(data.get("restart", True)) if isinstance(data, dict) else True
                    branch = str(data.get("branch", "") or "").strip() if isinstance(data, dict) else ""
                    res = updater.apply_update(app.router.cfg, branch=branch, restart=restart)
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                if path == "/api/nodes/delete":
                    data = self._read_json()
                    if not isinstance(data, dict):
                        self._send_json(400, {"ok": False, "error": "invalid json"})
                        return
                    nid = str(data.get("node_id") or data.get("node") or "").strip()
                    res = app.hub.delete_node(nid)
                    if res.get("ok"):
                        app._invalidate_state_snapshot()
                        res["message"] = "已删除节点 {}".format(nid)
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                if path == "/api/upload_image":
                    data = self._read_json(max_bytes=12 * 1024 * 1024)
                    if not isinstance(data, dict):
                        self._send_json(400, {"ok": False, "error": "invalid json or image too large (max 8MB)"})
                        return
                    raw_img, ext, mime, err = uploads.decode_image_payload(
                        data_url=str(data.get("data_url") or ""),
                        data_b64=str(data.get("data_b64") or ""),
                    )
                    if err or raw_img is None:
                        self._send_json(400, {"ok": False, "error": err or "invalid image"})
                        return
                    local_rec = uploads.save_image_bytes(raw_img, uploads_dir=app.uploads_dir)
                    if not local_rec.get("ok"):
                        self._send_json(400, local_rec)
                        return
                    node_id = str(data.get("node") or "local").strip() or "local"
                    if node_id != "local":
                        rem = app.hub.call_node(
                            node_id,
                            "save_image",
                            {
                                "name": local_rec["name"],
                                "ext": ext,
                                "data_b64": base64.b64encode(raw_img).decode("ascii"),
                            },
                            timeout_sec=25.0,
                        )
                        if not rem.get("ok"):
                            rem_err = str(rem.get("error") or "远端节点保存图片失败")
                            if "unknown command" in rem_err.lower() or "not supported" in rem_err.lower():
                                rem_err = "远端节点版本较旧，请在「节点」弹窗升级至 v0.3.2 后再粘贴图片"
                            self._send_json(400, {"ok": False, "error": rem_err})
                            return
                        self._send_json(200, {
                            "ok": True,
                            "node": node_id,
                            "name": local_rec["name"],
                            "path": rem.get("path") or local_rec["path"],
                            "url": local_rec["url"],
                            "mime": mime,
                            "size": len(raw_img),
                        })
                        return
                    local_rec["node"] = "local"
                    self._send_json(200, local_rec)
                    return

                if path == "/api/bookmarks":
                    data = self._read_json()
                    if not isinstance(data, dict):
                        self._send_json(400, {"ok": False, "error": "invalid json"})
                        return
                    action = str(data.get("action") or "add").strip().lower()
                    if app.store is None:
                        self._send_json(500, {"ok": False, "error": "store unavailable"})
                        return
                    if action == "clear":
                        app.store.clear_bookmarks(user)
                    elif action == "delete":
                        app.store.delete_bookmark(user, bid=str(data.get("id") or ""), sig=str(data.get("sig") or ""))
                    elif action == "sync":
                        items = data.get("bookmarks") if isinstance(data.get("bookmarks"), list) else []
                        for it in items[:200]:
                            if isinstance(it, dict) and str(it.get("text") or "").strip():
                                app.store.upsert_bookmark(user, it)
                    else:
                        item = data.get("bookmark") if isinstance(data.get("bookmark"), dict) else data
                        if not str(item.get("text") or "").strip():
                            self._send_json(400, {"ok": False, "error": "text is required"})
                            return
                        rec = app.store.upsert_bookmark(user, item)
                        self._send_json(200, {"ok": True, "bookmark": rec, "bookmarks": app.store.list_bookmarks(user)})
                        return
                    self._send_json(200, {"ok": True, "bookmarks": app.store.list_bookmarks(user)})
                    return

                if path == "/api/command":
                    return web_sessions.command(self, app, user)

                self._send_json(404, {"ok": False, "error": "not found"})

        class ReusableServer(ThreadingHTTPServer):
            # Absorb bursts of fresh connections from simultaneous page loads.
            request_queue_size = max(64, ThreadingHTTPServer.request_queue_size)
            allow_reuse_address = True
            daemon_threads = True

            def handle_error(self, request: Any, client_address: Any) -> None:
                exc = sys.exc_info()[1]
                if isinstance(exc, (BrokenPipeError, ConnectionResetError, TimeoutError, socket.timeout)):
                    logger.debug("web client %s disconnected (%s)", client_address, exc)
                    return
                super().handle_error(request, client_address)

        self._server = ReusableServer((self.host, self.port), Handler)
        if self.tasks.stop_event.is_set():
            self.tasks = TaskService(self.hub, self.router)
        self.tasks.recover()
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        logger.info("web console listening on http://%s:%d", self.host, self.port)

    def stop(self) -> None:
        if self._server:
            self.tasks.stop()
            self._server.shutdown()
            self._server.server_close()
            self._server = None
