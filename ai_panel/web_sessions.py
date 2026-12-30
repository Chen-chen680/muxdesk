"""Authenticated node/session lists, browser commands and incremental events."""

import json
import re
import time
from typing import Any, Dict, List

from .agent_shared import model_command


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


def pane_preferences(raw):
    """Only sync labels and opaque reading cursors, never draft or message text."""
    result = {}
    limits = {"alias": 60, "note": 240, "tags": 80, "group": 40}
    for key, item in list(raw.items())[:300]:
        if not isinstance(key, str) or "::" not in key or len(key) > 180 or not isinstance(item, dict):
            continue
        inst = item.get("instance")
        if not isinstance(inst, str) or not inst or len(inst) > 256:
            continue
        patch = {"instance": inst, "updated": int(time.time() * 1000)}
        for field, size in limits.items():
            if isinstance(item.get(field), str):
                patch[field] = item[field].strip()[:size]
        if isinstance(item.get("archived"), bool):
            patch["archived"] = item["archived"]
        for field in ("read", "mid"):
            value = item.get(field)
            if isinstance(value, str) and re.fullmatch(r"[a-fA-F0-9-]{0,64}", value):
                patch[field] = value
        result[key] = patch
    return result


def approve_current(app, user, node, args):
    """Recheck the displayed terminal and claim the prompt once across browser tabs."""
    from .agent_shared import tail_signature
    target = args.get("target")
    snapshot = args.get("approval")
    invalid = {"ok": False, "not_sent": True, "error": "请求已变化、已处理或已过期，请刷新后重新核对"}
    if (not isinstance(target, str) or not re.fullmatch(r"%[0-9]+", target)
            or not isinstance(snapshot, dict) or args.get("decision") not in ("y", "n", "1", "2", "3", "enter")):
        return invalid

    def current():
        if node == "local":
            pane = app.store.get_pane(target)
        else:
            pane = app.hub.remote_pane(node, target) if app.hub.is_online(node) else None
        return (pane and pane.get("status") == "waiting_input" and not pane.get("stale")
                and pane.get("instance") and pane.get("last_output_hash")
                and all(pane.get(f) == snapshot.get(f) for f in ("instance", "last_output_hash", "status_since")))

    def execute(cmd, payload):
        if node == "local":
            return app.router.execute(cmd, payload, source="web:" + user)
        return app.hub.call_node(node, cmd, payload)

    if not current():
        return invalid
    context = execute("tail", {"target": target, "lines": 24})
    if not context.get("ok") or (context.get("sig") or tail_signature(24, context)) != snapshot.get("sig"):
        return invalid
    key = (node, target, snapshot["instance"], snapshot["last_output_hash"], snapshot.get("status_since"))
    with app.review_lock:
        if key in app.reviewed or not current():
            return invalid
        if len(app.reviewed) >= 2048:
            app.reviewed.pop(next(iter(app.reviewed)))
        app.reviewed[key] = True
    # A failed transport can mean the key already arrived. Never auto-retry.
    result = execute("approve", {"target": target, "decision": args["decision"],
                                 "instance": snapshot["instance"], "review_sig": snapshot["sig"]})
    if not result.get("ok") and result.get("not_sent"):
        with app.review_lock:
            app.reviewed.pop(key, None)
    return result


def _remote_model_command(app, node, cmd, args, user):
    pane = app.hub.remote_pane(node, args.get("target"))
    if not pane or (args.get("instance") and pane.get("instance") != args["instance"]):
        return {"ok": False, "error": "目标会话已变化，请刷新", "not_sent": True}
    # Use the checked delivery path, including with older agents whose effort
    # handler only opens a picker. Never infer the model list from the Hub host.
    tool = pane.get("tool", "")
    valid, text = model_command(tool, cmd, args, lambda: app.hub.call_node(node, "models", {
        "tool": tool, "target": pane["pane_id"], "cwd": pane.get("cwd", ""),
    }))
    if not valid:
        return {"ok": False, "error": text, "not_sent": True}
    result = app.router.commands.remote_send(node, {
        "target": pane["pane_id"], "instance": pane.get("instance"), "text": text, "enter": True,
    }, "web:" + user)
    if result.get("ok"):
        return dict(result, cmd=text, open_terminal=False, message="已发送: " + text)
    return result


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
    if cmd == "approve":
        res = approve_current(app, user, node_id, args)
    elif node_id and node_id != "local":
        if cmd not in _REMOTE_ALLOWED_COMMANDS:
            self._send_json(400, {"ok": False, "error": "command '{}' not supported on remote node".format(cmd)})
            return
        if cmd == "send":
            res = app.router.commands.remote_send(node_id, args, "web:" + user)
        elif cmd in ("switch_model", "switch_effort"):
            res = _remote_model_command(app, node_id, cmd, args, user)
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
