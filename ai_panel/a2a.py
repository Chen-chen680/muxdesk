"""Cross-node Agent-to-Agent (A2A) invocation helpers for ai-panel.

Allows any CLI agent (Claude Code, Codex, agy, Cursor agent) on the Hub host
or on any connected remote dev machine to discover, message, ask-and-wait,
inspect, and spawn sessions across all nodes via Bearer agent_token auth.
"""

import difflib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

from .sanitizer import clean_lines, redact_secrets


def parse_target_spec(spec: str, default_node: str = "") -> Tuple[str, str]:
    """Parse 'node::target' or plain 'target' into (node_id, target)."""
    raw = (spec or "").strip()
    if "::" in raw:
        n, t = raw.split("::", 1)
        return n.strip(), t.strip()
    return (default_node or "").strip(), raw


def list_agents(
    hub: Any,
    router: Any,
    node_filter: str = "all",
    include_all: bool = False,
) -> Dict[str, Any]:
    cmd = "all_sessions" if include_all else "list"
    local_res = router.execute(cmd, {}, source="a2a")
    agents: List[Dict[str, Any]] = []
    if node_filter in ("all", "", "local"):
        for p in local_res.get("panes") or []:
            item = dict(p)
            item["node_id"] = "local"
            item["remote_key"] = "local::{}".format(item.get("pane_id", ""))
            item["call_ref"] = "local::{}".format(item.get("session", ""))
            agents.append(item)
    for rp in hub.get_remote_panes(include_all=include_all):
        nid = str(rp.get("node_id", ""))
        if node_filter in ("all", "", nid):
            item = dict(rp)
            item["call_ref"] = "{}::{}".format(nid, item.get("session", ""))
            agents.append(item)
    return {
        "ok": True,
        "agents": agents,
        "count": len(agents),
        "counts": hub.aggregate_counts(local_res.get("counts") or {}),
    }


def resolve_agent(
    hub: Any,
    router: Any,
    node_id: str,
    target: str,
) -> Tuple[Optional[Dict[str, Any]], str]:
    """Resolve (node_id, target) to an agent pane record (accepts pane_id, session, or node::session)."""
    parsed_node, parsed_target = parse_target_spec(target, default_node=node_id)
    if not parsed_target:
        return None, "target is required"

    all_res = list_agents(hub, router, node_filter=parsed_node or "all", include_all=True)
    candidates = all_res.get("agents") or []

    # Priority 1: exact pane_id match
    for a in candidates:
        if str(a.get("pane_id", "")) == parsed_target:
            return a, ""
    # Priority 2: exact session match (prefer tracked AI panes)
    sess_matches = [a for a in candidates if str(a.get("session", "")) == parsed_target]
    if sess_matches:
        tracked = [a for a in sess_matches if a.get("tracked", True) and a.get("status") not in ("shell", "exited")]
        return (tracked[0] if tracked else sess_matches[0]), ""
    # Priority 3: exact tmux target match (session:win.pane)
    for a in candidates:
        if str(a.get("target", "")) == parsed_target:
            return a, ""

    if parsed_node and parsed_node != "local" and not hub.is_online(parsed_node):
        return None, "remote node '{}' is offline".format(parsed_node)
    where = " on node '{}'".format(parsed_node) if parsed_node else ""
    return None, "agent not found: '{}'{}".format(parsed_target, where)


def get_agent_status(hub: Any, router: Any, node_id: str, target: str) -> Dict[str, Any]:
    agent, err = resolve_agent(hub, router, node_id, target)
    if not agent:
        return {"ok": False, "error": err}
    return {"ok": True, "agent": agent}


def get_agent_tail(
    hub: Any, router: Any, node_id: str, target: str, lines: int = 40
) -> Dict[str, Any]:
    agent, err = resolve_agent(hub, router, node_id, target)
    if not agent:
        return {"ok": False, "error": err}
    nid = str(agent["node_id"])
    pid = str(agent["pane_id"])
    n_lines = max(5, min(int(lines or 40), 400))
    if nid == "local":
        res = router.execute("tail", {"target": pid, "lines": n_lines}, source="a2a")
    else:
        res = hub.call_node(nid, "tail", {"target": pid, "lines": n_lines})
    if res.get("ok"):
        res = dict(res)
        res["node_id"] = nid
        res["session"] = agent.get("session", "")
        res["tool"] = agent.get("tool", "")
        res.pop("html", None)
    return res


def get_agent_transcript(
    hub: Any, router: Any, node_id: str, target: str, limit: int = 20
) -> Dict[str, Any]:
    agent, err = resolve_agent(hub, router, node_id, target)
    if not agent:
        return {"ok": False, "error": err}
    nid = str(agent["node_id"])
    pid = str(agent["pane_id"])
    lim = max(1, min(int(limit or 20), 100))
    if nid == "local":
        res = router.execute(
            "transcript",
            {"target": pid, "tool": agent.get("tool", ""), "cwd": agent.get("cwd", ""), "limit": lim},
            source="a2a",
        )
    else:
        res = hub.call_node(
            nid,
            "transcript",
            {"target": pid, "tool": agent.get("tool", ""), "cwd": agent.get("cwd", ""), "limit": lim},
        )
    if res.get("ok"):
        res = dict(res)
        res["node_id"] = nid
        res["session"] = agent.get("session", "")
    return res


def _format_a2a_text(text: str, caller: str = "", tag_sender: bool = True) -> str:
    body = (text or "").strip()
    if caller and tag_sender:
        return "[来自 {} 的协作请求]\n{}".format(caller.strip(), body)
    return body


def send_to_agent(
    hub: Any,
    router: Any,
    node_id: str,
    target: str,
    text: str,
    caller: str = "",
    tag_sender: bool = True,
    queue: bool = False,
    expected_instance: str = "",
) -> Dict[str, Any]:
    if not (text or "").strip():
        return {"ok": False, "error": "text is required"}
    agent, err = resolve_agent(hub, router, node_id, target)
    if not agent:
        return {"ok": False, "error": err}

    nid = str(agent["node_id"])
    pid = str(agent["pane_id"])
    sess = str(agent.get("session", pid))
    tool = str(agent.get("tool", ""))
    payload_text = _format_a2a_text(text, caller=caller, tag_sender=tag_sender)
    src = "a2a:{}".format(caller.strip()[:40] if caller else "agent")

    args = {"target": pid, "text": payload_text, "force": not queue, "queue": bool(queue),
            "instance": expected_instance or agent.get("instance", ""), "require_idle": bool(expected_instance)}
    if nid == "local":
        res = router.execute("send", args, source=src)
    else:
        res = router.commands.remote_send(nid, args, src)

    router.store.add_event(
        kind="a2a_send",
        session=sess,
        pane_id=pid,
        tool=tool,
        old_status=str(agent.get("status", "")),
        new_status="running" if res.get("ok") and not res.get("queued") else str(agent.get("status", "")),
        source=src,
        message="{} -> {}::{}: {}".format(src, nid, sess, text.strip()[:120]),
    )
    out = dict(res)
    out.update({
        "node_id": nid,
        "pane_id": pid,
        "session": sess,
        "tool": tool,
        "remote_key": "{}::{}".format(nid, pid),
    })
    return out


def _extract_tail_delta(before_text: str, after_text: str) -> str:
    b_lines = [ln.rstrip() for ln in clean_lines(before_text or "") if ln.strip()]
    a_lines = [ln.rstrip() for ln in clean_lines(after_text or "") if ln.strip()]
    if not a_lines:
        return ""
    if not b_lines:
        return redact_secrets("\n".join(a_lines[-30:]))
    # Use SequenceMatcher tail diff to avoid repeating old screen lines.
    sm = difflib.SequenceMatcher(None, b_lines, a_lines)
    added: List[str] = []
    for tag, _, _, j1, j2 in sm.get_opcodes():
        if tag in ("insert", "replace"):
            added.extend(a_lines[j1:j2])
    result_lines = added[-40:]
    return redact_secrets("\n".join(result_lines))


def call_and_wait(
    hub: Any,
    router: Any,
    node_id: str,
    target: str,
    text: str,
    caller: str = "",
    tag_sender: bool = True,
    timeout_sec: float = 120.0,
    poll_sec: float = 1.5,
    expected_instance: str = "",
    stop=None,
) -> Dict[str, Any]:
    """Send prompt to local/remote agent and wait until it completes the turn."""
    t0 = time.time()
    timeout_sec = max(5.0, min(float(timeout_sec or 120.0), 600.0))
    poll_sec = max(0.3, min(float(poll_sec or 1.5), 5.0))

    agent, err = resolve_agent(hub, router, node_id, target)
    if not agent:
        return {"ok": False, "error": err}

    nid = str(agent["node_id"])
    pid = str(agent["pane_id"])
    sess = str(agent.get("session", pid))
    tool = str(agent.get("tool", ""))

    instance = expected_instance or agent.get("instance")
    if instance and agent.get("instance") != instance:
        return {"ok": False, "error": "目标会话已变化"}
    # 1. Snapshot baseline before sending.
    base_assistant_sig = None
    baseline_known = False
    structured = nid == "local" or bool(agent.get("transcript_v1"))
    if structured:
        tr0 = get_agent_transcript(hub, router, nid, pid, limit=10)
        baseline_known = bool(tr0.get("ok") and tr0.get("available"))
        if baseline_known:
            amsgs = [m for m in (tr0.get("messages") or []) if m.get("role") == "assistant" and (m.get("text") or "").strip()]
            if amsgs:
                last_a = amsgs[-1]
                base_assistant_sig = (last_a.get("ts"), last_a.get("text"))
    tl0 = get_agent_tail(hub, router, nid, pid, lines=80)
    before_tail = str(tl0.get("text") or "") if tl0.get("ok") else ""

    # 2. Send prompt directly.
    if stop is not None and stop.is_set():
        return {"ok": False, "error": "Hub 正在关闭"}
    send_res = send_to_agent(
        hub, router, nid, pid, text, caller=caller, tag_sender=tag_sender, queue=False,
        expected_instance=expected_instance
    )
    if not send_res.get("ok"):
        return send_res

    deadline = t0 + timeout_sec
    saw_running = False
    last_status = "running"
    last_tail = before_tail
    stable_ticks = 0
    reply_text = ""
    timed_out = False
    waiting_approval = False
    structured_reply = False

    # 3. Poll until turn completes / waiting_input / error / timeout.
    while time.time() < deadline:
        if stop is None:
            time.sleep(poll_sec)
        elif stop.wait(poll_sec):
            return {"ok": False, "unknown": True, "error": "Hub 正在关闭"}
        elapsed = time.time() - t0
        cur_agent, _ = resolve_agent(hub, router, nid, pid)
        if not cur_agent or (instance and cur_agent.get("instance") != instance):
            last_status = "exited"
            break
        if cur_agent.get("stale"):
            continue
        last_status = str(cur_agent.get("status") or "idle")
        if last_status == "running":
            saw_running = True

        if last_status == "waiting_input":
            waiting_approval = True
            tl = get_agent_tail(hub, router, nid, pid, lines=30)
            last_tail = str(tl.get("text") or "") if tl.get("ok") else ""
            reply_text = _extract_tail_delta(before_tail, last_tail)
            break

        if last_status == "error" and elapsed >= 2.0:
            tl = get_agent_tail(hub, router, nid, pid, lines=40)
            last_tail = str(tl.get("text") or "") if tl.get("ok") else ""
            reply_text = _extract_tail_delta(before_tail, last_tail)
            break

        # Prefer a new reply in the structured transcript when available.
        if structured:
            tr = get_agent_transcript(hub, router, nid, pid, limit=10)
            if tr.get("ok") and tr.get("available"):
                amsgs = [m for m in (tr.get("messages") or []) if m.get("role") == "assistant" and (m.get("text") or "").strip()]
                act = tr.get("live_activity") or {}
                if amsgs:
                    la = amsgs[-1]
                    cur_sig = (la.get("ts"), la.get("text"))
                    if (cur_sig != base_assistant_sig and last_status in ("done", "idle")
                            and not act.get("active") and (baseline_known or saw_running)):
                        reply_text = str(la.get("text") or "")
                        structured_reply = baseline_known
                        break
                if act.get("active"):
                    continue

        # Remote / tail-based completion check.
        tl = get_agent_tail(hub, router, nid, pid, lines=80)
        cur_tail = str(tl.get("text") or "") if tl.get("ok") else last_tail
        tail_changed = tl0.get("ok") and tl.get("ok") and cur_tail != before_tail
        if cur_tail == last_tail and tail_changed:
            stable_ticks += 1
        else:
            stable_ticks = 0
        last_tail = cur_tail

        if (tail_changed and last_status in ("done", "idle")
                and (saw_running or elapsed >= 4.0 or stable_ticks >= 2)):
            delta = _extract_tail_delta(before_tail, last_tail)
            if delta.strip() and delta.strip() != text.strip():
                reply_text = delta
                break
    else:
        timed_out = True
        reply_text = _extract_tail_delta(before_tail, last_tail)

    elapsed_sec = round(time.time() - t0, 2)
    router.store.add_event(
        kind="a2a_reply",
        session=sess,
        pane_id=pid,
        tool=tool,
        old_status="running",
        new_status="timeout" if timed_out else last_status,
        source="a2a:{}".format(caller.strip()[:40] if caller else "agent"),
        message="reply in {}s ({}): {}".format(elapsed_sec, "timeout" if timed_out else last_status, reply_text[:100]),
    )
    return {
        "ok": True,
        "node_id": nid,
        "pane_id": pid,
        "session": sess,
        "tool": tool,
        "status": last_status,
        "elapsed_sec": elapsed_sec,
        "outcome": "timeout" if timed_out else last_status,
        "timed_out": timed_out,
        "waiting_approval": waiting_approval,
        "reply": redact_secrets(reply_text),
        "structured_reply": structured_reply,
    }


def spawn_agent(
    hub: Any,
    router: Any,
    node_id: str,
    name: str,
    tool: str = "claude",
    cwd: str = "",
    caller: str = "",
) -> Dict[str, Any]:
    nid = (node_id or "local").strip() or "local"
    args = {"name": name, "tool": tool, "cwd": cwd}
    src = "a2a:{}".format(caller.strip()[:40] if caller else "agent")
    if nid == "local":
        res = router.execute("new_session", args, source=src)
    else:
        res = hub.call_node(nid, "new_session", args)
    out = dict(res)
    out["node_id"] = nid
    return out


def a2a_http_call(
    hub_url: str,
    token: str,
    method: str,
    path: str,
    payload: Optional[Dict[str, Any]] = None,
    timeout: float = 135.0,
) -> Dict[str, Any]:
    """Zero-dependency HTTP client for A2A CLI calls (always bypasses proxy)."""
    url = hub_url.rstrip("/") + path
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    headers = {"Authorization": "Bearer " + token}
    if data is not None:
        headers["Content-Type"] = "application/json; charset=utf-8"
    req = urllib.request.Request(url, data=data, headers=headers, method=method.upper())
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            return json.loads(raw)
        except ValueError:
            return {"ok": False, "error": "HTTP {}: {}".format(exc.code, raw[:200])}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
