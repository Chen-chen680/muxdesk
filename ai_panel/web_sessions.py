"""Authenticated node/session lists, browser commands and incremental events."""

import json
import time
from typing import Any, Dict, List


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


def nodes(self, app, user, latest_version):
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
            "latest_agent_version": latest_version,
        },
    )
    return


def panes(self, app, user, qs):
    include_all = qs.get("include_all", ["0"])[0] in ("1", "true", "yes")
    node_filter = (qs.get("node", ["all"])[0] or "all").strip()
    cursor = app._get_state_snapshot()["sig"] if qs.get("cursor") == ["1"] else None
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
    result = {"ok": True, "panes": panes, "counts": counts}
    if cursor:
        result["cursor"] = cursor
    self._send_json(200, result, use_etag=True, cache_control="private, no-cache")
    return


def stream(self, app, since=""):
    # Lightweight Server-Sent Events (SSE) push channel (pure stdlib).
    self.send_response(200)
    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
    self.send_header("Cache-Control", "no-cache, no-store")
    self.send_header("Connection", "keep-alive")
    self.send_header("X-Accel-Buffering", "no")
    self.end_headers()
    last_sig = since
    last_ping = time.time()
    first = True
    deadline = time.time() + 1800.0  # recycle cleanly every 30 min
    try:
        while time.time() < deadline and app._server is not None:
            snap = app._get_state_snapshot()
            sig = snap["sig"]
            now = time.time()
            if first or sig != last_sig:
                if not self._current_user():
                    break
                event = app.state_event(last_sig, snap)
                payload = json.dumps(event, ensure_ascii=False, separators=(",", ":"))
                first = False
                self.wfile.write("event: state\ndata: {}\n\n".format(payload).encode("utf-8"))
                self.wfile.flush()
                last_sig = sig
                last_ping = now
            elif now - last_ping >= 15.0:
                self.wfile.write(b": ping\n\n")
                self.wfile.flush()
                last_ping = now
            with app._sse_cond:
                if app._sse_version == snap["version"]:
                    app._sse_cond.wait(timeout=3.0)
    except (BrokenPipeError, ConnectionResetError, OSError):
        pass
    self.close_connection = True
    return


def command(self, app, user):
    data = self._read_json()
    if not isinstance(data, dict):
        self._send_json(400, {"ok": False, "error": "invalid json"})
        return
    cmd = str(data.get("cmd", "")).strip().lower()
    if cmd not in _ALLOWED_WEB_COMMANDS:
        self._send_json(403, {"ok": False, "error": "command not allowed via web: {}".format(cmd)})
        return
    args = data.get("args") if isinstance(data.get("args"), dict) else {}
    node_id = str(data.get("node") or args.get("node") or "local").strip()
    if cmd == "send" and (args.get("mode") == "draft" or
                          (args.get("queue") and args.get("mode") != "when_idle")):
        self._send_json(400, {"ok": False, "error": "旧版暂存请求已拦截，请保留原文并刷新页面"})
        return
    if cmd == "send" and args.get("mode", "direct") not in ("direct", "when_idle"):
        self._send_json(400, {"ok": False, "error": "发送方式无效，请刷新页面"})
        return
    if cmd == "send" and args.get("mode") == "when_idle":
        args["queue"] = True
    if node_id and node_id != "local":
        if cmd not in _REMOTE_ALLOWED_COMMANDS:
            self._send_json(400, {"ok": False, "error": "command '{}' not supported on remote node".format(cmd)})
            return
        if cmd == "send":
            res = app.router.commands.remote_send(node_id, args, "web:" + user)
        else:
            res = app.hub.call_node(node_id, cmd, args)
    else:
        res = app.router.execute(cmd, args, source="web:{}".format(user))
    if cmd in ("send", "send_key", "approve", "cancel", "mute", "unmute", "new_session", "rename_session", "kill_session", "kill_pane"):
        target = args.get("target")
        keys = [node_id + "::" + target] if isinstance(target, str) and target.startswith("%") else None
        app.notify_state_change(keys)
    self._send_json(200 if res.get("ok") else 400, res)
    return
