"""Agent RPC and delegated A2A routes, authenticated independently from browser cookies."""

from . import a2a


def poll(self, app, qs):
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


def get(self, app, path, qs):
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


def heartbeat(self, app, ip, delta=False):
    if not self._agent_authorized():
        self._send_json(401, {"ok": False, "error": "invalid agent token"})
        return
    data = self._read_json()
    if not data:
        self._send_json(400, {"ok": False, "error": "invalid json"})
        return
    # Never let an incomplete delta erase an existing full node snapshot.
    if not isinstance(data, dict) or delta != ("base" in data) or (delta and not data.get("base")):
        self._send_json(400, {"ok": False, "error": "invalid heartbeat cursor"})
        return
    res = app.hub.heartbeat(data, remote_ip=ip)
    self._send_json(200 if res.get("ok") else 400, res)
    return


def result(self, app):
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


def post(self, app, path):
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
