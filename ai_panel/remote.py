"""Inbound control transports: UNIX socket, optional loopback HTTP, and generic chat bot adapter skeleton."""

import hashlib
import hmac
import json
import logging
import os
import socket
import socketserver
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, Optional

from .router import CommandRouter, parse_chat_command

logger = logging.getLogger("ai_panel.remote")


class _UnixRequestHandler(socketserver.StreamRequestHandler):
    def handle(self) -> None:
        raw = self.rfile.readline(1024 * 1024)
        if not raw:
            return
        try:
            req = json.loads(raw.decode("utf-8"))
            cmd = str(req.get("cmd", ""))
            args = req.get("args") if isinstance(req.get("args"), dict) else {}
            source = str(req.get("source", "unix"))
            resp = self.server.router.execute(cmd, args, source=source)  # type: ignore[attr-defined]
        except Exception as exc:
            resp = {"ok": False, "error": str(exc)}
        self.wfile.write((json.dumps(resp, ensure_ascii=False) + "\n").encode("utf-8"))


class _ThreadedUnixServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, server_address: str, router: CommandRouter):
        self.router = router
        super().__init__(server_address, _UnixRequestHandler)


class UnixControlServer:
    def __init__(self, socket_path: str, router: CommandRouter):
        self.socket_path = socket_path
        self.router = router
        self._server: Optional[_ThreadedUnixServer] = None
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        if os.path.exists(self.socket_path):
            try:
                os.unlink(self.socket_path)
            except OSError:
                pass
        self._server = _ThreadedUnixServer(self.socket_path, self.router)
        try:
            os.chmod(self.socket_path, 0o600)
        except OSError:
            pass
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        logger.info("unix control socket listening on %s", self.socket_path)

    def stop(self) -> None:
        if self._server:
            self._server.shutdown()
            self._server.server_close()
            self._server = None
        if os.path.exists(self.socket_path):
            try:
                os.unlink(self.socket_path)
            except OSError:
                pass


def send_unix_request(socket_path: str, payload: Dict[str, Any], timeout: float = 5.0) -> Dict[str, Any]:
    sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    sock.settimeout(timeout)
    try:
        sock.connect(socket_path)
        sock.sendall((json.dumps(payload, ensure_ascii=False) + "\n").encode("utf-8"))
        chunks = []
        while True:
            data = sock.recv(65536)
            if not data:
                break
            chunks.append(data)
            if b"\n" in data:
                break
        line = b"".join(chunks).split(b"\n", 1)[0]
        if not line:
            return {"ok": False, "error": "empty response from daemon"}
        return json.loads(line.decode("utf-8"))
    finally:
        sock.close()


class HttpControlServer:
    """Optional local HTTP JSON API for scripts or reverse-proxied IM webhooks."""

    def __init__(self, http_cfg: Dict[str, Any], router: CommandRouter):
        self.host = str(http_cfg.get("host", "127.0.0.1"))
        self.port = int(http_cfg.get("port", 18765))
        self.auth_token = str(http_cfg.get("auth_token", "")).strip()
        self.router = router
        self._server: Optional[ThreadingHTTPServer] = None
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        if self.host not in ("127.0.0.1", "localhost", "::1") and not self.auth_token:
            raise ValueError("HTTP auth_token is required when binding beyond localhost")

        router = self.router
        auth_token = self.auth_token

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, fmt: str, *a: Any) -> None:
                logger.debug("http: " + fmt, *a)

            def _send_json(self, code: int, obj: Dict[str, Any]) -> None:
                body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def _authorized(self) -> bool:
                if not auth_token:
                    return True
                header = self.headers.get("Authorization", "")
                provided = header[7:].strip() if header.lower().startswith("bearer ") else header.strip()
                if not provided:
                    provided = self.headers.get("X-AI-Panel-Token", "").strip()
                return hmac.compare_digest(provided, auth_token)

            def do_GET(self) -> None:
                if self.path == "/health":
                    self._send_json(200, {"ok": True, "service": "ai-panel"})
                    return
                if not self._authorized():
                    self._send_json(401, {"ok": False, "error": "unauthorized"})
                    return
                if self.path.startswith("/api/panes"):
                    self._send_json(200, router.execute("list", {}, source="http"))
                    return
                self._send_json(404, {"ok": False, "error": "not found"})

            def do_POST(self) -> None:
                if not self._authorized():
                    self._send_json(401, {"ok": False, "error": "unauthorized"})
                    return
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                except ValueError:
                    length = 0
                raw = self.rfile.read(min(length, 1024 * 1024)) if length > 0 else b"{}"
                try:
                    data = json.loads(raw.decode("utf-8") or "{}")
                except ValueError:
                    self._send_json(400, {"ok": False, "error": "invalid json"})
                    return
                if self.path == "/api/command":
                    cmd = str(data.get("cmd", ""))
                    args = data.get("args") if isinstance(data.get("args"), dict) else {}
                    if not cmd and data.get("text"):
                        cmd, args = parse_chat_command(str(data["text"]))
                    res = router.execute(cmd, args, source="http")
                    self._send_json(200 if res.get("ok") else 400, res)
                    return
                if self.path == "/api/hook":
                    res = router.execute("hook", data, source="http-hook")
                    self._send_json(200 if res.get("ok") else 400, res)
                    return
                self._send_json(404, {"ok": False, "error": "not found"})

        self._server = ThreadingHTTPServer((self.host, self.port), Handler)
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        logger.info("http control api listening on %s:%d", self.host, self.port)

    def stop(self) -> None:
        if self._server:
            self._server.shutdown()
            self._server.server_close()
            self._server = None


class BotOpenAPIAdapter:
    """Adapter skeleton for bidirectional chat bot webhook/OpenAPI integration.

    Configure `bot_openapi` in runtime/config.json once AppKey/AppSecret and
    callback URL are provisioned. Incoming messages are parsed via
    `parse_chat_command` and routed through the exact same `CommandRouter`.
    """

    def __init__(self, cfg: Dict[str, Any], router: CommandRouter):
        self.cfg = cfg
        self.router = router
        self.app_key = str(cfg.get("app_key", ""))
        self.app_secret = str(cfg.get("app_secret", ""))
        self.verify_token = str(cfg.get("verify_token", ""))
        self.allowed_senders = set(str(s) for s in (cfg.get("allowed_senders") or []))
        self.reply_url = str(cfg.get("reply_url", "")).strip()

    def verify_signature(self, timestamp: str, nonce: str, signature: str, body: bytes) -> bool:
        if not self.verify_token:
            return False
        raw = "{}{}{}".format(timestamp, nonce, body.decode("utf-8", errors="ignore")).encode("utf-8")
        expected = hmac.new(self.verify_token.encode("utf-8"), raw, hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, signature or "")

    def handle_incoming_payload(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        sender = str(payload.get("sender") or payload.get("fromUserId") or "")
        if self.allowed_senders and sender not in self.allowed_senders:
            return {"ok": False, "error": "sender not in allowed_senders"}
        text = str(payload.get("text") or payload.get("content") or "").strip()
        cmd, args = parse_chat_command(text)
        result = self.router.execute(cmd, args, source="bot:{}".format(sender or "unknown"))
        if self.reply_url:
            self.send_reply(sender, payload.get("groupId", ""), self.format_reply(result))
        return result

    def format_reply(self, result: Dict[str, Any]) -> str:
        if not result.get("ok"):
            return "✗ {}".format(result.get("error") or "command failed")
        if "panes" in result:
            lines = ["当前 AI 会话 ({}):".format(len(result["panes"]))]
            for p in result["panes"]:
                mute = " [muted]" if p.get("muted") else ""
                lines.append("- {} | {} | {}{}".format(p["session"], p["tool"], p["status"], mute))
            return "\n".join(lines)
        if "text" in result:
            return "[{} | {} | {}]\n{}".format(
                result.get("session", "?"),
                result.get("tool", "?"),
                result.get("status", "?"),
                result["text"],
            )
        return "✓ {}".format(result.get("message") or json.dumps(result, ensure_ascii=False))

    def send_reply(self, user_id: str, group_id: str, text: str) -> bool:
        if not self.reply_url:
            return False
        payload = {
            "userId": user_id,
            "groupId": group_id,
            "message": {"body": [{"type": "TEXT", "content": text}]},
        }
        req = urllib.request.Request(
            self.reply_url,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=5.0) as resp:
                resp.read()
            return True
        except (urllib.error.URLError, OSError) as exc:
            logger.warning("bot reply failed: %s", exc)
            return False
