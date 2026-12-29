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

from . import a2a
from . import ku_doc, memory, memory_extract, transcript, updater, uploads
from .config import PROJECT_ROOT
from .hub import NodeHub
from .router import CommandRouter
from .web_static import APP_CSS, APP_HTML, APP_HTML_SPLIT, APP_JS, CSS_HASH, JS_HASH, LOGIN_HTML

logger = logging.getLogger("ai_panel.web")

_SESSION_COOKIE = "ai_panel_session"
_PBKDF2_ITERS = 100000
_AGENT_SCRIPT_PATH = os.path.join(PROJECT_ROOT, "scripts", "ai_panel_agent.py")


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


_ALLOWED_WEB_COMMANDS = {
    "send",
    "send_key",
    "approve",
    "cancel",
    "mute",
    "unmute",
    "edit_queue",
    "drop_queue",
    "send_queue_now",
    "clear_queue_history",
    "new_session",
    "rename_session",
    "kill_session",
    "new_window",
    "split_pane",
    "kill_pane",
    "zoom_pane",
    "rename_window",
    "list_dir",
    "mkdir",
    "read_file",
    "switch_model",
    "switch_effort",
    "self_update",
}

_REMOTE_ALLOWED_COMMANDS = {
    "send",
    "send_key",
    "approve",
    "cancel",
    "new_session",
    "rename_session",
    "kill_session",
    "new_window",
    "split_pane",
    "kill_pane",
    "zoom_pane",
    "rename_window",
    "tail",
    "skills",
    "tool_info",
    "artifact",
    "git_diff",
    "transcript",
    "list_dir",
    "mkdir",
    "read_file",
    "read_image",
    "list_native_memories",
    "models",
    "cli_status",
    "switch_model",
    "switch_effort",
    "save_image",
    "self_update",
}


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
        self._sse_version = 0
        self._sse_cache: Optional[Dict[str, Any]] = None
        self._sse_changes: Dict[int, List[str]] = {}
        self.hub = NodeHub(
            store=router.store,
            on_change=self.notify_state_change,
            memories_rev_fn=(lambda: self.memory.memories_rev) if self.memory is not None else None,
        )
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
        self._js_raw = APP_JS.encode("utf-8")
        self._js_gz = gzip.compress(self._js_raw, compresslevel=6)
        self._js_etag = '"{}"'.format(JS_HASH)
        self._login_raw = LOGIN_HTML.encode("utf-8")
        self._login_gz = gzip.compress(self._login_raw, compresslevel=6)
        self._login_etag = '"{}"'.format(hashlib.sha1(self._login_raw).hexdigest()[:16])

    def notify_state_change(self, changed_keys: Optional[List[str]] = None) -> None:
        with self._sse_cond:
            self._sse_cache = None
            self._sse_version += 1
            if changed_keys:
                self._sse_changes[self._sse_version] = [str(k) for k in changed_keys[:24]]
            else:
                self._sse_changes[self._sse_version] = ["*"]
            if len(self._sse_changes) > 64:
                cutoff = self._sse_version - 64
                for vk in [k for k in self._sse_changes.keys() if k < cutoff]:
                    self._sse_changes.pop(vk, None)
            self._sse_cond.notify_all()

    def _collect_sse_changed_keys(self, since_ver: int) -> List[str]:
        with self._sse_lock:
            if since_ver < 0 or (self._sse_version - since_ver) > 48:
                return ["*"]
            out: List[str] = []
            seen: set = set()
            for v in range(since_ver + 1, self._sse_version + 1):
                ks = self._sse_changes.get(v)
                if not ks:
                    continue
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
            remote_panes = self.hub.get_remote_panes(include_all=False)
            counts = self.hub.aggregate_counts(local_res.get("counts") or {})
            parts: List[str] = []
            for lp in local_panes:
                parts.append("l:{}:{}:{}:{}".format(
                    lp.get("pane_id", ""), lp.get("status", ""),
                    lp.get("last_output_hash", ""), int(lp.get("muted", 0)),
                ))
            for rp in remote_panes:
                parts.append("r:{}:{}:{}:{}".format(
                    rp.get("remote_key", ""), rp.get("status", ""),
                    str(rp.get("last_summary", ""))[-24:], 0,
                ))
            parts.sort()
            sig = hashlib.sha1("|".join(parts).encode("utf-8", errors="replace")).hexdigest()[:16]
            snap = {"ts": now, "sig": sig, "counts": counts, "app_etag": self._app_etag}
            if self._sse_version == ver_before:
                self._sse_cache = snap
            return snap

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
                if length > max_bytes:
                    return None
                raw = self.rfile.read(length) if length > 0 else b"{}"
                try:
                    data = json.loads(raw.decode("utf-8") or "{}")
                    return data if isinstance(data, dict) else None
                except ValueError:
                    return None

            def do_GET(self) -> None:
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
                    if not self._agent_authorized():
                        self._send_json(401, {"ok": False, "error": "invalid agent token"})
                        return
                    node_id = (qs.get("node", [""])[0] or "").strip()
                    if not node_id or node_id == "local":
                        self._send_json(400, {"ok": False, "error": "invalid node"})
                        return
                    try:
                        timeout = float(qs.get("timeout", ["20"])[0])
                    except ValueError:
                        timeout = 20.0
                    agent_ver = (qs.get("ver", [""])[0] or "").strip()
                    cmd_obj = app.hub.poll_command(node_id, timeout_sec=timeout, agent_version=agent_ver)
                    self.close_connection = True
                    self._send_json(200, {"ok": True, "command": cmd_obj}, extra_headers=[("Connection", "close")])
                    return

                # Agent-to-Agent (A2A) cross-node endpoints (Bearer agent_token).
                if path.startswith("/api/a2a/"):
                    if not self._agent_authorized():
                        self._send_json(401, {"ok": False, "error": "invalid agent token"})
                        return
                    node_q = (qs.get("node", [""])[0] or "").strip()
                    target_q = (qs.get("target", [""])[0] or "").strip()
                    if path == "/api/a2a/agents":
                        include_all = qs.get("include_all", ["0"])[0] in ("1", "true", "yes")
                        res = a2a.list_agents(app.hub, app.router, node_filter=node_q or "all", include_all=include_all)
                        self._send_json(200, res)
                        return
                    if path == "/api/a2a/status":
                        res = a2a.get_agent_status(app.hub, app.router, node_q, target_q)
                        self._send_json(200 if res.get("ok") else 404, res)
                        return
                    if path == "/api/a2a/tail":
                        try:
                            lines = int(qs.get("lines", ["40"])[0])
                        except ValueError:
                            lines = 40
                        res = a2a.get_agent_tail(app.hub, app.router, node_q, target_q, lines=lines)
                        self._send_json(200 if res.get("ok") else 400, res)
                        return
                    if path == "/api/a2a/transcript":
                        try:
                            lim = int(qs.get("limit", ["20"])[0])
                        except ValueError:
                            lim = 20
                        res = a2a.get_agent_transcript(app.hub, app.router, node_q, target_q, limit=lim)
                        self._send_json(200 if res.get("ok") else 400, res)
                        return
                    self._send_json(404, {"ok": False, "error": "unknown a2a endpoint"})
                    return

                # Cross-agent memory GET endpoints (strict dual-track auth).
                if path == "/api/memories" or path.startswith("/api/memories/"):
                    if app.memory is None:
                        self._send_json(503, {"ok": False, "error": "memory service unavailable"})
                        return
                    has_auth_hdr = bool((self.headers.get("Authorization") or "").strip())
                    if has_auth_hdr:
                        if not self._agent_authorized():
                            self._send_json(401, {"ok": False, "error": "invalid agent token"})
                            return
                        is_bearer = True
                        mem_user = app.username
                    else:
                        u_cookie = self._current_user()
                        if not u_cookie:
                            self._send_json(401, {"ok": False, "error": "unauthorized"})
                            return
                        is_bearer = False
                        mem_user = u_cookie

                    if path == "/api/memories":
                        q_val = (qs.get("q", [""])[0] or "")
                        cwd_val = (qs.get("cwd", [""])[0] or "")
                        pk_val = (qs.get("project_key", [""])[0] or "")
                        node_val = (qs.get("node", qs.get("node_id", [""]))[0] or "").strip()
                        if not node_val and not is_bearer:
                            node_val = "local"
                        scope_val = (qs.get("scope", [""])[0] or "").strip().lower()
                        status_val = (qs.get("status", ["active"])[0] or "active").strip().lower()
                        mode_val = (qs.get("mode", ["auto"])[0] or "auto").strip().lower()
                        filter_val = (qs.get("filter", [""])[0] or "").strip().lower()
                        rec_hit = qs.get("record_hit", ["0"])[0] in ("1", "true", "yes")
                        try:
                            lim_val = int(qs.get("limit", ["20" if not q_val else "5"])[0])
                        except ValueError:
                            lim_val = 5
                        res = app.memory.search(
                            mem_user,
                            query=q_val,
                            cwd=cwd_val,
                            project_key=pk_val,
                            node_id=node_val,
                            scope_filter=scope_val,
                            status_filter=status_val,
                            is_bearer=is_bearer,
                            limit=lim_val,
                            record_hit=rec_hit,
                            mode=mode_val,
                            filter_tag=filter_val,
                        )
                        self._send_json(200, res)
                        return

                    if path == "/api/memories/get":
                        ids_raw = (qs.get("ids", [""])[0] or "")
                        node_val = (qs.get("node", qs.get("node_id", [""]))[0] or "").strip()
                        if not node_val and not is_bearer:
                            node_val = "local"
                        ids_list = [x.strip() for x in ids_raw.split(",") if x.strip()]
                        res = app.memory.get_by_ids(mem_user, ids_list, is_bearer=is_bearer, node_id=node_val)
                        self._send_json(200, res)
                        return

                    if path == "/api/memories/snapshot":
                        node_val = (qs.get("node_id", qs.get("node", [""]))[0] or "").strip()
                        snap = app.memory.get_snapshot(mem_user, node_val)
                        self._send_json(200, snap)
                        return

                    if path == "/api/memories/native":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
                            return
                        node_val = (qs.get("node", ["local"])[0] or "local").strip() or "local"
                        cwd_val = (qs.get("cwd", [""])[0] or "").strip()
                        if node_val != "local":
                            rem = app.hub.call_node(node_val, "list_native_memories", {"cwd": cwd_val}, timeout_sec=15.0)
                            if not rem.get("ok"):
                                err_s = str(rem.get("error") or "远端节点读取原生记忆失败")
                                if "unsupported" in err_s.lower() or "unknown" in err_s.lower():
                                    err_s = "远端节点版本较旧，请在「节点」弹窗升级至 v0.3.11"
                                self._send_json(200, {"ok": False, "error": err_s, "items": []})
                                return
                            self._send_json(200, {"ok": True, "node": node_val, "items": rem.get("items") or []})
                            return
                        self._send_json(200, {"ok": True, "node": "local", "items": memory.list_native_memories(cwd=cwd_val)})
                        return

                    if path == "/api/memories/export":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
                            return
                        fmt_v = (qs.get("format", ["json"])[0] or "json").strip().lower()
                        inc_node = qs.get("include_node", ["1"])[0] not in ("0", "false", "no")
                        fn, ctype, body_txt = app.memory.export_memories(mem_user, fmt=fmt_v, include_node=inc_node)
                        self._send_bytes(
                            200,
                            body_txt.encode("utf-8"),
                            ctype,
                            extra_headers=[("Content-Disposition", 'attachment; filename="{}"'.format(fn))],
                        )
                        return

                    if path == "/api/memories/audit":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
                            return
                        self._send_json(200, app.memory.audit(mem_user))
                        return

                    if path == "/api/memories/doctor":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
                            return
                        from .config import get_db_path as _get_db_p
                        hub_nodes = app.hub.list_nodes() if getattr(app, "hub", None) is not None else []
                        self._send_json(
                            200,
                            memory.doctor_report(
                                db_path=_get_db_p(),
                                hub_nodes=hub_nodes,
                                project_aliases=app.memory.aliases,
                            ),
                        )
                        return

                    if path == "/api/memories/sessions":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
                            return
                        pk_q = (qs.get("project_key", [""])[0] or "").strip()
                        try:
                            lim_s = int(qs.get("limit", ["50"])[0])
                        except ValueError:
                            lim_s = 50
                        rows = app.store.list_session_index(project_key=pk_q, limit=lim_s) if app.store is not None else []
                        self._send_json(200, {
                            "ok": True,
                            "engines": memory_extract.detect_available_engines(),
                            "items": rows,
                        })
                        return

                    self._send_json(404, {"ok": False, "error": "unknown memory endpoint"})
                    return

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
                        "background_color": "#111113",
                        "theme_color": "#161619",
                        "icons": [
                            {"src": "/icon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any maskable"}
                        ],
                    }
                    self._send_json(200, manifest)
                    return

                if path == "/icon.svg":
                    svg = (
                        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192">'
                        '<rect width="192" height="192" rx="40" fill="#161619"/>'
                        '<rect x="20" y="20" width="152" height="152" rx="28" fill="#f4f4f5"/>'
                        '<text x="96" y="114" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Inter,sans-serif" '
                        'font-size="68" font-weight="800" letter-spacing="-3" fill="#111113">MX</text>'
                        '</svg>'
                    ).encode("utf-8")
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

                if path == "/api/me":
                    self._send_json(200, {"ok": True, "username": user})
                    return

                if path == "/api/nodes":
                    local_res = app.router.execute("list", {}, source="web:{}".format(user))
                    local_panes = local_res.get("panes") or []
                    local_counts = local_res.get("counts") or {}
                    nodes = [
                        {
                            "node_id": "local",
                            "hostname": app.local_hostname,
                            "ip": app.local_ip,
                            "online": True,
                            "last_seen": time.time(),
                            "pane_count": len(local_panes),
                            "counts": local_counts,
                        }
                    ]
                    nodes.extend(app.hub.list_nodes())
                    host_hdr = self.headers.get("Host") or "{}:{}".format(app.local_ip, app.port)
                    hub_url = "http://{}".format(host_hdr)
                    self._send_json(
                        200,
                        {
                            "ok": True,
                            "nodes": nodes,
                            "hub_url": hub_url,
                            "agent_token": app.agent_token,
                            "latest_agent_version": _get_latest_agent_version(),
                        },
                    )
                    return

                if path == "/api/panes":
                    include_all = qs.get("include_all", ["0"])[0] in ("1", "true", "yes")
                    node_filter = (qs.get("node", ["all"])[0] or "all").strip()
                    cmd = "all_sessions" if include_all else "list"
                    local_res = app.router.execute(cmd, {}, source="web:{}".format(user))
                    panes: List[Dict[str, Any]] = []
                    for p in local_res.get("panes") or []:
                        item = dict(p)
                        item["node_id"] = "local"
                        item["remote_key"] = "local::{}".format(item.get("pane_id", ""))
                        if node_filter in ("all", "local"):
                            panes.append(item)
                    remote_panes = app.hub.get_remote_panes(include_all=include_all)
                    for rp in remote_panes:
                        if node_filter in ("all", rp.get("node_id")):
                            panes.append(rp)
                    counts = app.hub.aggregate_counts(local_res.get("counts") or {})
                    self._send_json(200, {"ok": True, "panes": panes, "counts": counts}, use_etag=True, cache_control="private, no-cache")
                    return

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
                    if node_id and node_id != "local":
                        res = app.hub.call_node(node_id, "tail", {"target": target, "lines": lines})
                    else:
                        res = app.router.execute(
                            "tail", {"target": target, "lines": lines}, source="web:{}".format(user)
                        )
                    if res.get("ok"):
                        tail_sig_src = "{}|{}|{}|{}|{}|{}".format(
                            lines,
                            res.get("pane_width", 0),
                            res.get("pane_height", 0),
                            1 if res.get("alternate_on") else 0,
                            1 if res.get("scrolled_hint") else 0,
                            res.get("text", ""),
                        )
                        tail_sig = hashlib.sha1(tail_sig_src.encode("utf-8", errors="replace")).hexdigest()[:16]
                        res = dict(res)
                        res["sig"] = tail_sig
                        if if_sig and if_sig == tail_sig:
                            self._send_json(200, {"ok": True, "unchanged": True, "sig": tail_sig})
                            return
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
                        for item in tmux_ctl.list_panes():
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
                    if node_id and node_id != "local":
                        res = app.hub.call_node(
                            node_id,
                            "transcript",
                            {"tool": tool, "target": target, "cwd": cwd, "limit": limit, "if_sig": if_sig},
                        )
                        if isinstance(res, dict) and res.get("ok") and not res.get("unchanged") and isinstance(res.get("messages"), list):
                            cleaned_msgs = [
                                m for m in res["messages"]
                                if not (isinstance(m, dict) and m.get("role") == "user" and transcript._is_injected_user_prompt(str(m.get("text") or "")))
                            ]
                            if len(cleaned_msgs) != len(res["messages"]):
                                res = dict(res)
                                res["messages"] = cleaned_msgs
                                res["message_count"] = len(cleaned_msgs)
                    else:
                        res = app.router.execute(
                            "transcript",
                            {"tool": tool, "target": target, "cwd": cwd, "limit": limit, "if_sig": if_sig},
                            source="web:{}".format(user),
                        )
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
                    # Lightweight Server-Sent Events (SSE) push channel (pure stdlib).
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-cache, no-store")
                    self.send_header("Connection", "keep-alive")
                    self.send_header("X-Accel-Buffering", "no")
                    self.end_headers()
                    last_sig = ""
                    last_ping = time.time()
                    last_ver = -1
                    deadline = time.time() + 1800.0  # recycle cleanly every 30 min
                    try:
                        while time.time() < deadline and app._server is not None:
                            snap = app._get_state_snapshot()
                            sig = snap["sig"]
                            counts = snap["counts"]
                            now = time.time()
                            if sig != last_sig:
                                chg_keys = app._collect_sse_changed_keys(last_ver) if last_ver >= 0 else ["*"]
                                last_sig = sig
                                payload = json.dumps(
                                    {"sig": sig, "counts": counts, "changed_keys": chg_keys, "app_etag": snap.get("app_etag", ""), "ts": now},
                                    ensure_ascii=False,
                                )
                                self.wfile.write("event: state\ndata: {}\n\n".format(payload).encode("utf-8"))
                                self.wfile.flush()
                                last_ping = now
                            elif now - last_ping >= 15.0:
                                self.wfile.write(b": ping\n\n")
                                self.wfile.flush()
                                last_ping = now
                            with app._sse_cond:
                                if app._sse_version == last_ver:
                                    app._sse_cond.wait(timeout=3.0)
                                last_ver = app._sse_version
                    except (BrokenPipeError, ConnectionResetError, OSError):
                        pass
                    self.close_connection = True
                    return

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
                parsed = urlparse(self.path)
                path = parsed.path
                ip = self.client_address[0]

                # Remote agent endpoints (Bearer agent_token).
                if path == "/api/agent/heartbeat":
                    if not self._agent_authorized():
                        self._send_json(401, {"ok": False, "error": "invalid agent token"})
                        return
                    data = self._read_json()
                    if not data:
                        self._send_json(400, {"ok": False, "error": "invalid json"})
                        return
                    res = app.hub.heartbeat(data, remote_ip=ip)
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                if path == "/api/agent/result":
                    if not self._agent_authorized():
                        self._send_json(401, {"ok": False, "error": "invalid agent token"})
                        return
                    data = self._read_json()
                    if not data:
                        self._send_json(400, {"ok": False, "error": "invalid json"})
                        return
                    req_id = str(data.get("req_id", ""))
                    result = data.get("result") if isinstance(data.get("result"), dict) else {"ok": False, "error": "bad result"}
                    ok = app.hub.submit_result(req_id, result)
                    self._send_json(200 if ok else 404, {"ok": ok})
                    return

                # Agent-to-Agent (A2A) cross-node POST endpoints (Bearer agent_token).
                if path.startswith("/api/a2a/"):
                    if not self._agent_authorized():
                        self._send_json(401, {"ok": False, "error": "invalid agent token"})
                        return
                    data = self._read_json()
                    if data is None:
                        self._send_json(400, {"ok": False, "error": "invalid json"})
                        return
                    node_p = str(data.get("node", "")).strip()
                    target_p = str(data.get("target", "")).strip()
                    caller_p = str(data.get("from", "")).strip()
                    if path in ("/api/a2a/send", "/api/a2a/ask"):
                        text_p = str(data.get("text", ""))
                        tag_sender = bool(data.get("tag_sender", True))
                        wait = (path == "/api/a2a/ask") or bool(data.get("wait", False))
                        if wait:
                            try:
                                timeout_sec = float(data.get("timeout_sec", 120.0))
                            except (TypeError, ValueError):
                                timeout_sec = 120.0
                            res = a2a.call_and_wait(
                                app.hub, app.router, node_p, target_p, text_p,
                                caller=caller_p, tag_sender=tag_sender, timeout_sec=timeout_sec,
                            )
                        else:
                            res = a2a.send_to_agent(
                                app.hub, app.router, node_p, target_p, text_p,
                                caller=caller_p, tag_sender=tag_sender, queue=bool(data.get("queue", False)),
                            )
                        self._send_json(200 if res.get("ok") else 400, res)
                        return
                    if path == "/api/a2a/spawn":
                        res = a2a.spawn_agent(
                            app.hub, app.router,
                            node_id=node_p or "local",
                            name=str(data.get("name", "")).strip(),
                            tool=str(data.get("tool", "claude")).strip(),
                            cwd=str(data.get("cwd", "")).strip(),
                            caller=caller_p,
                        )
                        self._send_json(200 if res.get("ok") else 400, res)
                        return
                    self._send_json(404, {"ok": False, "error": "unknown a2a endpoint"})
                    return

                # Cross-agent memory POST endpoints (strict dual-track auth).
                if path == "/api/memories" or path.startswith("/api/memories/"):
                    if app.memory is None:
                        self._send_json(503, {"ok": False, "error": "memory service unavailable"})
                        return
                    has_auth_hdr = bool((self.headers.get("Authorization") or "").strip())
                    if has_auth_hdr:
                        if not self._agent_authorized():
                            self._send_json(401, {"ok": False, "error": "invalid agent token"})
                            return
                        is_bearer = True
                        mem_user = app.username
                    else:
                        u_cookie = self._current_user()
                        if not u_cookie:
                            self._send_json(401, {"ok": False, "error": "unauthorized"})
                            return
                        if self.headers.get("X-Requested-With") != "ai-panel":
                            self._send_json(403, {"ok": False, "error": "missing X-Requested-With header"})
                            return
                        is_bearer = False
                        mem_user = u_cookie

                    data = self._read_json()
                    if not isinstance(data, dict):
                        self._send_json(400, {"ok": False, "error": "invalid json"})
                        return

                    if path == "/api/memories":
                        actor = (
                            "agent:{}:{}".format(
                                str(data.get("node_id") or "remote")[:24],
                                str(data.get("tool") or "cli")[:16],
                            )
                            if is_bearer
                            else "web:{}".format(mem_user)
                        )
                        code, res = app.memory.create(mem_user, data, is_bearer=is_bearer, actor=actor)
                        self._send_json(code, res)
                        return

                    if path == "/api/memories/update":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "agent token cannot modify memories"})
                            return
                        code, res = app.memory.update(mem_user, data, actor="web:{}".format(mem_user))
                        self._send_json(code, res)
                        return

                    if path == "/api/memories/delete":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "agent token cannot delete memories"})
                            return
                        code, res = app.memory.delete(
                            mem_user,
                            str(data.get("id") or ""),
                            hard=bool(data.get("hard", False)),
                            suppress=bool(data.get("suppress", False)),
                        )
                        self._send_json(code, res)
                        return

                    if path == "/api/memories/project_alias":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
                            return
                        raw_path = str(data.get("path") or "").strip()
                        raw_alias = str(data.get("alias") or "").strip()[:64]
                        if not raw_path:
                            self._send_json(400, {"ok": False, "error": "路径不能为空"})
                            return
                        if raw_alias:
                            app.memory.aliases[raw_path] = raw_alias
                        else:
                            app.memory.aliases.pop(raw_path, None)
                        try:
                            from .config import get_config_path as _get_cfg_p, save_config as _sv_cfg
                            cfg_p = _get_cfg_p()
                            raw_cfg: Dict[str, Any] = {}
                            if os.path.isfile(cfg_p):
                                with open(cfg_p, "r", encoding="utf-8") as f_c:
                                    loaded_c = json.load(f_c)
                                    if isinstance(loaded_c, dict):
                                        raw_cfg = loaded_c
                            mem_sec = raw_cfg.setdefault("memory", {})
                            if not isinstance(mem_sec, dict):
                                mem_sec = {}
                                raw_cfg["memory"] = mem_sec
                            mem_sec["project_aliases"] = dict(app.memory.aliases)
                            _sv_cfg(raw_cfg, cfg_p)
                        except Exception:
                            pass
                        self._send_json(200, {"ok": True, "project_aliases": dict(app.memory.aliases)})
                        return

                    if path == "/api/memories/hit":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
                            return
                        app.memory.record_hit(str(data.get("id") or ""))
                        self._send_json(200, {"ok": True})
                        return

                    if path == "/api/memories/flag_stale":
                        actor = (
                            "agent:{}:{}".format(
                                str(data.get("node_id") or "remote")[:24],
                                str(data.get("tool") or "cli")[:16],
                            )
                            if is_bearer
                            else "web:{}".format(mem_user)
                        )
                        code, res = app.memory.flag_stale(
                            mem_user,
                            str(data.get("id") or ""),
                            reason=str(data.get("reason") or ""),
                            actor=actor,
                        )
                        self._send_json(code, res)
                        return

                    if path == "/api/memories/approve_all":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
                            return
                        self._send_json(200, app.memory.approve_all_pending(mem_user, actor="web:{}".format(mem_user)))
                        return

                    if path == "/api/memories/scan_history":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
                            return
                        try:
                            days_v = int(data.get("days", 30))
                        except (TypeError, ValueError):
                            days_v = 30
                        res = memory_extract.scan_local_session_history(
                            app.store,
                            days=days_v,
                            node_id="local",
                            aliases=app.memory.aliases,
                            dry_run=bool(data.get("dry_run", False)),
                        )
                        self._send_json(200, res)
                        return

                    if path == "/api/memories/extract":
                        if is_bearer:
                            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
                            return
                        node_e = str(data.get("node") or "local").strip() or "local"
                        tool_e = str(data.get("tool") or "").strip().lower()
                        target_e = str(data.get("target") or data.get("session") or "").strip()
                        cwd_e = str(data.get("cwd") or "").strip()
                        engine_e = str(data.get("engine") or "auto").strip().lower()
                        dry_e = bool(data.get("dry_run", False))
                        if node_e != "local":
                            tr_res = app.hub.call_node(
                                node_e, "transcript",
                                {"tool": tool_e, "target": target_e, "cwd": cwd_e, "limit": 80},
                                timeout_sec=20.0,
                            )
                        else:
                            tr_res = app.router.execute(
                                "transcript",
                                {"tool": tool_e, "target": target_e, "cwd": cwd_e, "limit": 80},
                                source="web:{}".format(mem_user),
                            )
                        msgs = tr_res.get("messages") if isinstance(tr_res, dict) else []
                        if not msgs:
                            self._send_json(400, {"ok": False, "error": (tr_res or {}).get("message") or "未读取到可提炼的对话消息"})
                            return
                        code, res = memory_extract.distill_messages(
                            app.memory,
                            mem_user,
                            msgs,
                            cwd=cwd_e,
                            node_id=node_e,
                            tool=tool_e,
                            session=target_e,
                            source_file=str((tr_res or {}).get("source_file") or ""),
                            engine=engine_e,
                            dry_run=dry_e,
                        )
                        self._send_json(code, res)
                        return

                    self._send_json(404, {"ok": False, "error": "unknown memory endpoint"})
                    return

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
                        if sm in ("smart", "name", "recent", "node"):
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
                    data = self._read_json()
                    if not data:
                        self._send_json(400, {"ok": False, "error": "invalid json"})
                        return
                    cmd = str(data.get("cmd", "")).strip().lower()
                    if cmd not in _ALLOWED_WEB_COMMANDS:
                        self._send_json(403, {"ok": False, "error": "command not allowed via web: {}".format(cmd)})
                        return
                    args = data.get("args") if isinstance(data.get("args"), dict) else {}
                    node_id = str(data.get("node") or args.get("node") or "local").strip()
                    if node_id and node_id != "local":
                        if cmd not in _REMOTE_ALLOWED_COMMANDS:
                            self._send_json(400, {"ok": False, "error": "command '{}' not supported on remote node".format(cmd)})
                            return
                        res = app.hub.call_node(node_id, cmd, args)
                    else:
                        res = app.router.execute(cmd, args, source="web:{}".format(user))
                    if cmd in ("send", "send_key", "approve", "cancel", "mute", "unmute", "new_session", "rename_session", "kill_session", "kill_pane"):
                        app._invalidate_state_snapshot()
                    self._send_json(200 if res.get("ok") else 400, res)
                    return

                self._send_json(404, {"ok": False, "error": "not found"})

        class ReusableServer(ThreadingHTTPServer):
            allow_reuse_address = True
            daemon_threads = True

            def handle_error(self, request: Any, client_address: Any) -> None:
                exc = sys.exc_info()[1]
                if isinstance(exc, (BrokenPipeError, ConnectionResetError, TimeoutError, socket.timeout)):
                    logger.debug("web client %s disconnected (%s)", client_address, exc)
                    return
                super().handle_error(request, client_address)

        self._server = ReusableServer((self.host, self.port), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        logger.info("web console listening on http://%s:%d", self.host, self.port)

    def stop(self) -> None:
        if self._server:
            self._server.shutdown()
            self._server.server_close()
            self._server = None
