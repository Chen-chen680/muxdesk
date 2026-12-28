"""Unified structured command router and text-command parser."""

import os
import re
import shlex
import shutil
import time
from typing import Any, Dict, List, Optional, Tuple

from . import cli_control, detector, fs_browser, git_view, skills, tmux_ctl, tool_inspector, transcript
from .ansi_html import ansi_to_html
from .config import which_tool
from .notifier import Notifier, should_notify_transition
from .sanitizer import clean_lines, extract_summary, redact_secrets
from .store import StateStore

_DURATION_RE = re.compile(r"^(\d+(?:\.\d+)?)([smhd]?)$", re.IGNORECASE)
_SESSION_NAME_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,40}$")
_ALLOWED_TOOLS = {
    "": None,
    "bash": None,
    "claude": "claude",
    "ducc": "ducc",
    "codex": "codex",
    "agy": "agy",
    "agent": "agent",
}


def parse_duration(spec: Optional[str]) -> Optional[float]:
    if not spec:
        return None
    m = _DURATION_RE.match(spec.strip())
    if not m:
        return None
    val = float(m.group(1))
    unit = m.group(2).lower()
    mult = {"": 1.0, "s": 1.0, "m": 60.0, "h": 3600.0, "d": 86400.0}.get(unit, 1.0)
    return val * mult


def parse_chat_command(text: str) -> Tuple[str, Dict[str, Any]]:
    """Parse human-friendly IM command text into (cmd, args)."""
    raw = (text or "").strip()
    if not raw:
        return "help", {}
    if raw.startswith("/"):
        raw = raw[1:]
    parts = raw.split(None, 2)
    verb = parts[0].lower()

    if verb in ("list", "ls", "ps"):
        return "list", {}
    if verb in ("status", "st"):
        return "status", {"target": parts[1] if len(parts) > 1 else ""}
    if verb in ("tail", "log", "logs"):
        target = parts[1] if len(parts) > 1 else ""
        lines = 40
        if len(parts) > 2:
            try:
                lines = int(parts[2])
            except ValueError:
                lines = 40
        return "tail", {"target": target, "lines": lines}
    if verb == "send":
        if len(parts) < 3:
            return "help", {"error": "usage: send <session|pane> <text>"}
        target = parts[1]
        body = parts[2]
        force = False
        queue = False
        if body.startswith("--force "):
            force = True
            body = body[len("--force "):]
        elif body.startswith("--queue "):
            queue = True
            body = body[len("--queue "):]
        return "send", {"target": target, "text": body, "force": force, "queue": queue}
    if verb in ("approve", "yes", "y"):
        if len(parts) < 2:
            return "help", {"error": "usage: approve <session|pane> [y|n|enter]"}
        ans = parts[2].lower() if len(parts) > 2 else ("y" if verb in ("approve", "yes", "y") else "y")
        return "approve", {"target": parts[1], "decision": ans}
    if verb in ("deny", "no"):
        if len(parts) < 2:
            return "help", {"error": "usage: deny <session|pane>"}
        return "approve", {"target": parts[1], "decision": "n"}
    if verb in ("cancel", "stop", "ctrlc", "interrupt"):
        if len(parts) < 2:
            return "help", {"error": "usage: cancel <session|pane>"}
        return "cancel", {"target": parts[1]}
    if verb == "mute":
        if len(parts) < 2:
            return "help", {"error": "usage: mute <session|pane> [30m|1h]"}
        return "mute", {"target": parts[1], "duration": parts[2] if len(parts) > 2 else ""}
    if verb == "unmute":
        if len(parts) < 2:
            return "help", {"error": "usage: unmute <session|pane>"}
        return "unmute", {"target": parts[1]}
    if verb == "queue":
        return "queue", {}
    if verb == "events":
        limit = 20
        if len(parts) > 1:
            try:
                limit = int(parts[1])
            except ValueError:
                pass
        return "events", {"limit": limit}
    return "help", {}


class CommandRouter:
    def __init__(self, cfg: Dict[str, Any], store: StateStore, notifier: Notifier):
        self.cfg = cfg
        self.store = store
        self.notifier = notifier

    def _resolve_alias(self, target: str) -> str:
        aliases = self.cfg.get("session_aliases") or {}
        return str(aliases.get(target, target))

    def _resolve_pane(self, target: str) -> Optional[Dict[str, Any]]:
        t = self._resolve_alias((target or "").strip())
        if not t:
            return None
        return self.store.find_pane(t)

    def _is_blocked(self, session: str) -> bool:
        blocked = self.cfg.get("safety", {}).get("blocked_sessions") or []
        return session in blocked

    def execute(self, cmd: str, args: Optional[Dict[str, Any]] = None, source: str = "cli") -> Dict[str, Any]:
        args = args or {}
        c = (cmd or "").strip().lower()
        handlers = {
            "help": self._cmd_help,
            "list": self._cmd_list,
            "status": self._cmd_status,
            "tail": self._cmd_tail,
            "send": self._cmd_send,
            "approve": self._cmd_approve,
            "cancel": self._cmd_cancel,
            "mute": self._cmd_mute,
            "unmute": self._cmd_unmute,
            "queue": self._cmd_queue,
            "edit_queue": self._cmd_edit_queue,
            "drop_queue": self._cmd_drop_queue,
            "send_queue_now": self._cmd_send_queue_now,
            "clear_queue_history": self._cmd_clear_queue_history,
            "events": self._cmd_events,
            "hook": self._cmd_hook,
            "all_sessions": self._cmd_all_sessions,
            "new_session": self._cmd_new_session,
            "rename_session": self._cmd_rename_session,
            "kill_session": self._cmd_kill_session,
            "new_window": self._cmd_new_window,
            "split_pane": self._cmd_split_pane,
            "kill_pane": self._cmd_kill_pane,
            "zoom_pane": self._cmd_zoom_pane,
            "rename_window": self._cmd_rename_window,
            "send_key": self._cmd_send_key,
            "tool_info": self._cmd_tool_info,
            "git_diff": self._cmd_git_diff,
            "artifact": self._cmd_artifact,
            "transcript": self._cmd_transcript,
            "skills": self._cmd_skills,
            "list_dir": self._cmd_list_dir,
            "mkdir": self._cmd_mkdir,
            "read_file": self._cmd_read_file,
            "models": self._cmd_models,
            "cli_status": self._cmd_cli_status,
            "switch_model": self._cmd_switch_model,
            "switch_effort": self._cmd_switch_effort,
            "ping": lambda a, s: {"ok": True, "pong": True, "ts": time.time()},
        }
        fn = handlers.get(c)
        if not fn:
            return {"ok": False, "error": "unknown command: {}".format(c)}
        return fn(args, source)

    def _cmd_help(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        return {
            "ok": not bool(args.get("error")),
            "error": args.get("error", ""),
            "help": (
                "Commands: list | status [target] | tail <target> [lines] | "
                "send <target> [--force|--queue] <text> | approve <target> [y|n|enter] | "
                "cancel <target> | mute <target> [30m|1h] | unmute <target> | queue | events [n]"
            ),
        }

    def _cmd_list(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        include_dead = bool(args.get("include_dead", False))
        panes = self.store.list_panes(include_dead=include_dead)
        for p in panes:
            p["muted"] = self.store.is_muted(p["session"], p["pane_id"])
        return {"ok": True, "panes": panes, "counts": self.store.status_counts()}

    def _cmd_status(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        if not target:
            return {
                "ok": True,
                "counts": self.store.status_counts(),
                "mutes": self.store.list_mutes(),
                "pending_queue": len(self.store.list_queue("pending")),
            }
        pane = self._resolve_pane(target)
        if not pane:
            return {"ok": False, "error": "pane not found: {}".format(target)}
        pane["muted"] = self.store.is_muted(pane["session"], pane["pane_id"])
        return {"ok": True, "pane": pane}

    def _cmd_tail(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        lines = int(args.get("lines") or self.cfg.get("tail_default_lines", 40))
        lines = max(5, min(lines, 500))
        pane = self._resolve_pane(target)
        tmux_target = pane["pane_id"] if pane else self._resolve_alias(target)
        ok_ansi, raw_ansi, width, height, alt_on, mouse_on, hist_size = tmux_ctl.capture_pane_ansi(
            tmux_target, lines=max(lines, 60)
        )
        if not ok_ansi:
            return {"ok": False, "error": raw_ansi}
        # Trim to requested line count preserving blank internal lines for layout.
        ansi_lines = raw_ansi.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        # Drop trailing empty lines first, then slice tail.
        while ansi_lines and not clean_lines(ansi_lines[-1])[0].strip():
            ansi_lines.pop()
        sliced_ansi = "\n".join(ansi_lines[-lines:])
        html_out = ansi_to_html(sliced_ansi, redact=True)
        plain_lines = clean_lines(sliced_ansi)
        scrolled_hint = ("back to bottom" in "\n".join(plain_lines[-8:]).lower())
        return {
            "ok": True,
            "target": pane["target"] if pane else tmux_target,
            "session": pane["session"] if pane else tmux_target,
            "tool": pane["tool"] if pane else "unknown",
            "status": pane["status"] if pane else "unknown",
            "pane_width": width,
            "pane_height": height,
            "alternate_on": alt_on,
            "mouse_on": mouse_on,
            "history_size": hist_size,
            "scrolled_hint": scrolled_hint,
            "lines": plain_lines,
            "text": "\n".join(plain_lines),
            "html": html_out,
        }

    def _cmd_send(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        safety = self.cfg.get("safety") or {}
        if not safety.get("allow_free_text_send", True):
            return {"ok": False, "error": "free-text send disabled by safety policy"}

        target = str(args.get("target", "")).strip()
        text = str(args.get("text", ""))
        force = bool(args.get("force", False))
        queue = bool(args.get("queue", False))
        enter = bool(args.get("enter", True))

        if not target or not text:
            return {"ok": False, "error": "target and text are required"}

        pane = self._resolve_pane(target)
        if not pane:
            return {"ok": False, "error": "pane not found: {}".format(target)}
        if self._is_blocked(pane["session"]):
            return {"ok": False, "error": "session is blocked by safety policy: {}".format(pane["session"])}
        if not pane.get("alive", 1):
            return {"ok": False, "error": "pane is no longer alive: {}".format(pane["target"])}

        require_ready = bool(safety.get("require_idle_or_waiting_for_send", False))
        cur_status = pane["status"]
        ready = cur_status in ("idle", "done", "waiting_input")

        if queue or (require_ready and not ready and not force):
            qid = self.store.enqueue_command(pane["pane_id"], text, force=force, source=source)
            self.store.add_event(
                kind="queue",
                session=pane["session"],
                pane_id=pane["pane_id"],
                tool=pane["tool"],
                old_status=cur_status,
                new_status=cur_status,
                source=source,
                message="queued #{}: {}".format(qid, text[:120]),
            )
            return {
                "ok": True,
                "queued": True,
                "queue_id": qid,
                "target": pane["target"],
                "status": cur_status,
                "message": "pane is {} (not ready); queued as #{} (use --force to send immediately)".format(
                    cur_status, qid
                ),
            }

        ok, msg = tmux_ctl.send_text_safe(pane["pane_id"], text, enter=enter)
        self.store.add_event(
            kind="command",
            session=pane["session"],
            pane_id=pane["pane_id"],
            tool=pane["tool"],
            old_status=cur_status,
            new_status="running" if ok else cur_status,
            source=source,
            message="send({}): {}".format("ok" if ok else msg, text[:120]),
        )
        if not ok:
            return {"ok": False, "error": msg}

        now = time.time()
        pane["prev_status"] = cur_status
        pane["status"] = "running"
        pane["status_since"] = now
        pane["last_change_at"] = now
        pane["stuck_notified_at"] = 0.0
        self.store.upsert_pane(pane)
        return {
            "ok": True,
            "queued": False,
            "target": pane["target"],
            "session": pane["session"],
            "message": "sent to {}".format(pane["target"]),
        }

    def _cmd_approve(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        decision = str(args.get("decision", "y")).strip().lower()
        key_map = {
            "y": "y",
            "yes": "y",
            "allow": "y",
            "n": "n",
            "no": "n",
            "deny": "n",
            "enter": "Enter",
            "cr": "Enter",
            "1": "1",
            "2": "2",
            "3": "3",
        }
        key = key_map.get(decision)
        if not key:
            return {"ok": False, "error": "invalid decision '{}' (expected y|n|enter|1|2|3)".format(decision)}
        pane = self._resolve_pane(target)
        if not pane:
            return {"ok": False, "error": "pane not found: {}".format(target)}
        if self._is_blocked(pane["session"]):
            return {"ok": False, "error": "session is blocked: {}".format(pane["session"])}

        ok, msg = tmux_ctl.send_key(pane["pane_id"], key)
        if ok and key in ("y", "n", "1", "2", "3") and args.get("enter", True):
            time.sleep(0.08)
            tmux_ctl.send_key(pane["pane_id"], "Enter")
        self.store.add_event(
            kind="command",
            session=pane["session"],
            pane_id=pane["pane_id"],
            tool=pane["tool"],
            old_status=pane["status"],
            new_status=pane["status"],
            source=source,
            message="approve({}): {}".format(key, "ok" if ok else msg),
        )
        if not ok:
            return {"ok": False, "error": msg}
        return {"ok": True, "target": pane["target"], "key": key, "message": "sent '{}' to {}".format(key, pane["target"])}

    def _cmd_cancel(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        pane = self._resolve_pane(target)
        if not pane:
            return {"ok": False, "error": "pane not found: {}".format(target)}
        if self._is_blocked(pane["session"]):
            return {"ok": False, "error": "session is blocked: {}".format(pane["session"])}
        ok, msg = tmux_ctl.send_key(pane["pane_id"], "C-c")
        self.store.add_event(
            kind="command",
            session=pane["session"],
            pane_id=pane["pane_id"],
            tool=pane["tool"],
            old_status=pane["status"],
            new_status=pane["status"],
            source=source,
            message="cancel(C-c): {}".format("ok" if ok else msg),
        )
        if not ok:
            return {"ok": False, "error": msg}
        return {"ok": True, "target": pane["target"], "message": "sent Ctrl-C to {}".format(pane["target"])}

    def _cmd_mute(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = self._resolve_alias(str(args.get("target", "")).strip())
        if not target:
            return {"ok": False, "error": "target required"}
        duration = parse_duration(str(args.get("duration", "")))
        pane = self.store.find_pane(target)
        key = pane["session"] if pane else target
        self.store.set_mute(key, duration_sec=duration, reason="by {}".format(source))
        msg = "muted {}".format(key) + (" for {}s".format(int(duration)) if duration else " indefinitely")
        return {"ok": True, "target": key, "duration_sec": duration, "message": msg}

    def _cmd_unmute(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = self._resolve_alias(str(args.get("target", "")).strip())
        if not target:
            return {"ok": False, "error": "target required"}
        pane = self.store.find_pane(target)
        removed = self.store.clear_mute(target)
        if pane:
            removed = self.store.clear_mute(pane["session"]) or self.store.clear_mute(pane["pane_id"]) or removed
        return {"ok": True, "removed": removed, "target": target, "message": "unmuted {}".format(target)}

    def _cmd_queue(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        status = str(args.get("status", "pending"))
        if status == "all":
            status = ""
        target = str(args.get("target", "")).strip()
        items = self.store.list_queue(status=status, limit=60)
        if target:
            pane = self._resolve_pane(target)
            match_keys = {target}
            if pane:
                match_keys.add(pane["pane_id"])
                match_keys.add(pane["session"])
            items = [it for it in items if str(it.get("target", "")) in match_keys]
        # Attach readable session name for each item.
        for it in items:
            p = self.store.find_pane(str(it.get("target", "")))
            it["session"] = p["session"] if p else str(it.get("target", ""))
            it["tool"] = p["tool"] if p else ""
            it["pane_status"] = p["status"] if p else "unknown"
        return {"ok": True, "items": items}

    def _cmd_events(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        limit = max(1, min(int(args.get("limit", 30)), 200))
        pane_id = str(args.get("pane_id", ""))
        return {"ok": True, "events": self.store.list_events(limit=limit, pane_id=pane_id)}

    def _cmd_hook(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        tool = str(args.get("tool", "claude")).strip().lower()
        if tool == "ducc":
            tool = "claude"
        event_name = str(args.get("event", "")).strip()
        payload = args.get("payload") if isinstance(args.get("payload"), dict) else {}
        pane_id = str(args.get("pane_id", "")).strip()
        session = str(args.get("session", "")).strip()
        now = time.time()

        new_status = detector.map_hook_event(tool, event_name, payload)
        if not new_status:
            return {"ok": True, "ignored": True, "event": event_name}

        pane = self.store.get_pane(pane_id) if pane_id else None
        if not pane and session:
            pane = self.store.find_pane(session)

        if not pane:
            pid_key = pane_id or "hook:{}:{}".format(tool, session or "unknown")
            pane = {
                "pane_id": pid_key,
                "session": session or pid_key,
                "window_index": 0,
                "pane_index": 0,
                "target": session or pid_key,
                "tool": tool,
                "status": "idle",
                "prev_status": "",
                "source": "hook",
                "title": "",
                "cwd": str(payload.get("cwd", "")),
                "pane_pid": 0,
                "status_since": now,
                "last_change_at": now,
                "last_output_hash": "",
                "last_hook_at": now,
                "last_seen_at": now,
                "last_summary": "",
                "last_error": "",
                "stuck_notified_at": 0.0,
                "alive": 0 if new_status == "exited" else 1,
            }

        old_status = str(pane.get("status", "idle"))
        old_since = float(pane.get("status_since") or now)
        pane["tool"] = tool or pane["tool"]
        pane["source"] = "hook"
        pane["last_hook_at"] = now
        pane["last_seen_at"] = now
        pane["alive"] = 0 if new_status == "exited" else 1

        summary = ""
        if pane_id and new_status in ("done", "waiting_input", "error"):
            ok, raw = tmux_ctl.capture_pane(pane_id, lines=int(self.cfg.get("capture_lines", 120)))
            if ok:
                summary = extract_summary(raw, max_lines=int(self.cfg.get("summary_lines", 12)))
        if not summary:
            msg_hint = str(payload.get("message") or payload.get("last-assistant-message") or "").strip()
            if msg_hint:
                summary = extract_summary(msg_hint, max_lines=int(self.cfg.get("summary_lines", 12)))

        if summary:
            pane["last_summary"] = summary

        if new_status != old_status:
            pane["prev_status"] = old_status
            pane["status"] = new_status
            pane["status_since"] = now
            pane["last_change_at"] = now
            pane["stuck_notified_at"] = 0.0

        self.store.upsert_pane(pane)
        self.store.add_event(
            kind="hook",
            session=pane["session"],
            pane_id=pane["pane_id"],
            tool=pane["tool"],
            old_status=old_status,
            new_status=new_status,
            source="hook:{}".format(event_name),
            message=summary[:500] if summary else event_name,
        )

        if should_notify_transition(old_status, new_status):
            self.notifier.notify(
                pane,
                event_status=new_status,
                old_status=old_status,
                duration_sec=(now - old_since),
                summary=pane.get("last_summary", ""),
            )
        return {"ok": True, "pane_id": pane["pane_id"], "status": new_status, "old_status": old_status}

    def _cmd_edit_queue(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        try:
            qid = int(args.get("id", 0))
        except (TypeError, ValueError):
            return {"ok": False, "error": "invalid queue id"}
        new_text = str(args.get("text", "")).strip()
        if qid <= 0:
            return {"ok": False, "error": "queue id required"}
        if not new_text:
            return {"ok": False, "error": "消息内容不能为空"}
        updated = self.store.update_queue_text(qid, new_text)
        if not updated:
            return {"ok": False, "error": "消息不存在或已发送，无法修改: #{}".format(qid)}
        self.store.add_event(
            kind="queue_edit",
            session="",
            pane_id="",
            tool="",
            old_status="pending",
            new_status="pending",
            source=source,
            message="edited #{}: {}".format(qid, new_text[:120]),
        )
        return {"ok": True, "id": qid, "text": new_text, "message": "已更新待发送消息 #{}".format(qid)}

    def _cmd_drop_queue(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        try:
            qid = int(args.get("id", 0))
        except (TypeError, ValueError):
            return {"ok": False, "error": "invalid queue id"}
        if qid <= 0:
            return {"ok": False, "error": "queue id required"}
        self.store.update_queue_item(qid, "cancelled", "cancelled by {}".format(source))
        return {"ok": True, "id": qid, "message": "cancelled queue #{}".format(qid)}

    def _cmd_send_queue_now(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        try:
            qid = int(args.get("id", 0))
        except (TypeError, ValueError):
            return {"ok": False, "error": "invalid queue id"}
        pending = self.store.list_queue(status="pending", limit=100)
        item = next((it for it in pending if int(it["id"]) == qid), None)
        if not item:
            return {"ok": False, "error": "queue item not found or already processed: #{}".format(qid)}
        pane = self._resolve_pane(str(item["target"]))
        if not pane or not pane.get("alive", 1):
            self.store.update_queue_item(qid, "failed", "pane gone")
            return {"ok": False, "error": "target pane no longer alive"}
        if self._is_blocked(pane["session"]):
            return {"ok": False, "error": "session is blocked by safety policy: {}".format(pane["session"])}
        old_status = str(pane["status"])
        ok, msg = tmux_ctl.send_text_safe(pane["pane_id"], str(item["text"]), enter=True)
        self.store.update_queue_item(qid, "sent" if ok else "failed", msg)
        if ok:
            now = time.time()
            pane["prev_status"] = old_status
            pane["status"] = "running"
            pane["status_since"] = now
            pane["last_change_at"] = now
            self.store.upsert_pane(pane)
        self.store.add_event(
            kind="queue_sent" if ok else "queue_failed",
            session=pane["session"],
            pane_id=pane["pane_id"],
            tool=pane["tool"],
            old_status=old_status,
            new_status="running" if ok else old_status,
            source=source,
            message="force-sent #{}: {}".format(qid, str(item["text"])[:120]),
        )
        return {"ok": ok, "id": qid, "message": "已立即插队发送 #{}".format(qid) if ok else "", "error": "" if ok else msg}

    def _cmd_clear_queue_history(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        with self.store._lock:
            self.store._conn.execute("DELETE FROM command_queue WHERE status != 'pending'")
            self.store._conn.commit()
        return {"ok": True, "message": "已清空历史队列记录"}

    def _cmd_all_sessions(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        tracked = {p["pane_id"]: p for p in self.store.list_panes(include_dead=False)}
        raw_panes = tmux_ctl.list_panes()
        sessions: List[Dict[str, Any]] = []
        for rp in raw_panes:
            pid = str(rp["pane_id"])
            t = tracked.get(pid)
            sess_name = str(rp["session"])
            if t:
                item = dict(t)
                item["tracked"] = True
                item["muted"] = self.store.is_muted(sess_name, pid)
            else:
                item = {
                    "pane_id": pid,
                    "session": sess_name,
                    "window_index": rp["window_index"],
                    "pane_index": rp["pane_index"],
                    "target": rp["target"],
                    "tool": str(rp["current_command"] or "bash"),
                    "status": "shell",
                    "prev_status": "",
                    "source": "tmux",
                    "title": str(rp["title"] or ""),
                    "cwd": str(rp["cwd"] or ""),
                    "status_since": 0.0,
                    "last_change_at": 0.0,
                    "last_summary": "",
                    "tracked": False,
                    "muted": self.store.is_muted(sess_name, pid),
                    "alive": 1,
                }
            sessions.append(item)
        return {"ok": True, "panes": sessions, "counts": self.store.status_counts()}

    def _cmd_new_session(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        name = str(args.get("name", "")).strip()
        if not _SESSION_NAME_RE.match(name):
            return {"ok": False, "error": "invalid session name (use 1-40 chars: A-Z a-z 0-9 _ . -)"}
        cwd = str(args.get("cwd", "")).strip()
        if not cwd:
            cwd = str(self.cfg.get("web", {}).get("default_cwd", "")).strip() or os.path.expanduser("~")
        cwd = os.path.expanduser(cwd)
        if not os.path.isdir(cwd):
            return {"ok": False, "error": "working directory does not exist: {}".format(cwd)}
        tool = str(args.get("tool", "bash")).strip().lower()
        ok_t, cmd_argv, err_t = self._resolve_tool_argv(tool)
        if not ok_t:
            return {"ok": False, "error": err_t}

        ok, msg = tmux_ctl.create_session(name, cwd=cwd, command_argv=cmd_argv)
        if not ok:
            return {"ok": False, "error": msg}
        self.store.add_event(
            kind="session",
            session=name,
            tool=tool,
            old_status="",
            new_status="created",
            source=source,
            message="created session {} ({}) in {}".format(name, tool, cwd),
        )
        return {"ok": True, "session": name, "tool": tool, "cwd": cwd, "message": msg}

    def _cmd_rename_session(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        old_name = str(args.get("old_name") or args.get("target") or "").strip()
        new_name = str(args.get("new_name", "")).strip()
        if not old_name or not _SESSION_NAME_RE.match(new_name):
            return {"ok": False, "error": "valid old_name and new_name (1-40 chars: A-Z a-z 0-9 _ . -) required"}
        if self._is_blocked(old_name):
            return {"ok": False, "error": "session is blocked by safety policy: {}".format(old_name)}
        ok, msg = tmux_ctl.rename_session(old_name, new_name)
        if not ok:
            return {"ok": False, "error": msg}
        self.store.add_event(
            kind="session",
            session=new_name,
            old_status=old_name,
            new_status="renamed",
            source=source,
            message=msg,
        )
        return {"ok": True, "old_name": old_name, "new_name": new_name, "message": msg}

    def _cmd_kill_session(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        name = str(args.get("session") or args.get("target") or "").strip()
        if not name:
            return {"ok": False, "error": "session name required"}
        if self._is_blocked(name):
            return {"ok": False, "error": "session is blocked by safety policy: {}".format(name)}
        ok, msg = tmux_ctl.kill_session(name)
        if not ok:
            return {"ok": False, "error": msg}
        now = time.time()
        for p in self.store.list_panes(include_dead=False):
            if p["session"] == name:
                p["prev_status"] = p["status"]
                p["status"] = "exited"
                p["status_since"] = now
                p["alive"] = 0
                self.store.upsert_pane(p)
        self.store.add_event(
            kind="session",
            session=name,
            old_status="alive",
            new_status="killed",
            source=source,
            message=msg,
        )
        return {"ok": True, "session": name, "message": msg}

    def _cmd_skills(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        tool = str(args.get("tool", "")).strip().lower()
        target = str(args.get("target", "")).strip()
        cwd = str(args.get("cwd", "")).strip()
        if target and (not cwd or not tool):
            pane = self._resolve_pane(target)
            if pane:
                if not cwd:
                    cwd = str(pane.get("cwd", ""))
                if not tool:
                    tool = str(pane.get("tool", ""))
        return skills.discover_tools_and_skills(tool=tool, cwd=cwd)

    def _resolve_tool_argv(self, tool: str) -> Tuple[bool, Optional[List[str]], str]:
        t = (tool or "bash").strip().lower()
        if t not in _ALLOWED_TOOLS:
            return False, None, "unsupported tool '{}' (use bash/claude/codex/agy/agent)".format(t)
        binary_name = _ALLOWED_TOOLS[t]
        if not binary_name:
            return True, None, ""
        overrides = self.cfg.get("tool_launch_commands") if isinstance(self.cfg.get("tool_launch_commands"), dict) else {}
        raw_ov = overrides.get(t)
        if raw_ov:
            if isinstance(raw_ov, list):
                parts = [str(x).strip() for x in raw_ov if str(x).strip()]
            elif isinstance(raw_ov, str):
                try:
                    parts = shlex.split(raw_ov.strip())
                except ValueError as exc:
                    return False, None, "invalid tool_launch_commands for '{}': {}".format(t, exc)
            else:
                return False, None, "invalid tool_launch_commands type for '{}'".format(t)
            if parts:
                resolved = which_tool(parts[0])
                if not resolved:
                    return False, None, "command not found in PATH: {}".format(parts[0])
                return True, [resolved] + parts[1:], ""
        resolved = which_tool(binary_name)
        if not resolved:
            return False, None, "command not found in PATH: {}".format(binary_name)
        return True, [resolved], ""

    def _cmd_new_window(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        session = str(args.get("session") or args.get("target") or "").strip()
        if not session:
            return {"ok": False, "error": "session name required"}
        if self._is_blocked(session):
            return {"ok": False, "error": "session is blocked: {}".format(session)}
        win_name = str(args.get("window_name", "")).strip()
        if win_name and not _SESSION_NAME_RE.match(win_name):
            return {"ok": False, "error": "invalid window name"}
        cwd = os.path.expanduser(str(args.get("cwd", "")).strip())
        if cwd and not os.path.isdir(cwd):
            return {"ok": False, "error": "working directory does not exist: {}".format(cwd)}
        ok_t, argv, err_t = self._resolve_tool_argv(str(args.get("tool", "bash")))
        if not ok_t:
            return {"ok": False, "error": err_t}
        ok, msg, pane_id = tmux_ctl.new_window(session, window_name=win_name, cwd=cwd, command_argv=argv)
        if not ok:
            return {"ok": False, "error": msg}
        self.store.add_event(
            kind="window", session=session, pane_id=pane_id,
            tool=str(args.get("tool", "bash")), new_status="new_window", source=source, message=msg,
        )
        return {"ok": True, "pane_id": pane_id, "session": session, "message": msg}

    def _cmd_split_pane(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        if not target:
            return {"ok": False, "error": "target pane required"}
        pane = self._resolve_pane(target)
        tmux_target = pane["pane_id"] if pane else target
        session = pane["session"] if pane else target
        if self._is_blocked(session):
            return {"ok": False, "error": "session is blocked: {}".format(session)}
        direction = "v" if str(args.get("direction", "h")).lower() == "v" else "h"
        cwd = os.path.expanduser(str(args.get("cwd", "")).strip())
        if not cwd and pane:
            cwd = str(pane.get("cwd", ""))
        if cwd and not os.path.isdir(cwd):
            cwd = ""
        ok_t, argv, err_t = self._resolve_tool_argv(str(args.get("tool", "bash")))
        if not ok_t:
            return {"ok": False, "error": err_t}
        ok, msg, new_pane_id = tmux_ctl.split_pane(tmux_target, direction=direction, cwd=cwd, command_argv=argv)
        if not ok:
            return {"ok": False, "error": msg}
        self.store.add_event(
            kind="window", session=session, pane_id=new_pane_id,
            tool=str(args.get("tool", "bash")), new_status="split_{}".format(direction), source=source, message=msg,
        )
        return {"ok": True, "pane_id": new_pane_id, "session": session, "direction": direction, "message": msg}

    def _cmd_kill_pane(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        if not target:
            return {"ok": False, "error": "target pane required"}
        pane = self._resolve_pane(target)
        tmux_target = pane["pane_id"] if pane else target
        session = pane["session"] if pane else ""
        if session and self._is_blocked(session):
            return {"ok": False, "error": "session is blocked: {}".format(session)}
        ok, msg = tmux_ctl.kill_pane(tmux_target)
        if not ok:
            return {"ok": False, "error": msg}
        if pane:
            pane["prev_status"] = pane["status"]
            pane["status"] = "exited"
            pane["alive"] = 0
            self.store.upsert_pane(pane)
        return {"ok": True, "target": tmux_target, "message": msg}

    def _cmd_zoom_pane(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        if not target:
            return {"ok": False, "error": "target pane required"}
        ok, msg = tmux_ctl.zoom_pane(target)
        return {"ok": ok, "target": target, "message": msg if ok else "", "error": "" if ok else msg}

    def _cmd_rename_window(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        new_name = str(args.get("new_name", "")).strip()
        if not target or not _SESSION_NAME_RE.match(new_name):
            return {"ok": False, "error": "valid target and window name required"}
        ok, msg = tmux_ctl.rename_window(target, new_name)
        return {"ok": ok, "message": msg if ok else "", "error": "" if ok else msg}

    def _cmd_send_key(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        key_req = str(args.get("key", "")).strip().lower()
        if not target or not key_req:
            return {"ok": False, "error": "target and key are required"}
        pane = self._resolve_pane(target)
        tmux_target = pane["pane_id"] if pane else target
        if pane and self._is_blocked(pane["session"]):
            return {"ok": False, "error": "session is blocked: {}".format(pane["session"])}

        if key_req == "esc2":
            ok1, msg1 = tmux_ctl.send_key(tmux_target, "Escape")
            time.sleep(0.1)
            ok2, msg2 = tmux_ctl.send_key(tmux_target, "Escape")
            ok, msg = (ok1 and ok2), (msg2 if not ok2 else msg1)
        else:
            tmux_key = tool_inspector.ALLOWED_KEYS.get(key_req)
            if not tmux_key:
                return {"ok": False, "error": "unsupported key '{}'".format(key_req)}
            ok, msg = tmux_ctl.send_key(tmux_target, tmux_key)
        self.store.add_event(
            kind="key", session=pane["session"] if pane else "", pane_id=tmux_target,
            tool=pane["tool"] if pane else "", new_status=key_req, source=source,
            message="key({}) {}".format(key_req, "ok" if ok else msg),
        )
        return {"ok": ok, "target": tmux_target, "key": key_req, "message": "sent key '{}'".format(key_req) if ok else "", "error": "" if ok else msg}

    def _cmd_tool_info(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        tool = str(args.get("tool", "")).strip().lower()
        target = str(args.get("target", "")).strip()
        cwd = str(args.get("cwd", "")).strip()
        pane_pid = 0
        if target:
            pane = self._resolve_pane(target)
            if pane:
                tool = tool or str(pane.get("tool", ""))
                cwd = cwd or str(pane.get("cwd", ""))
                pane_pid = int(pane.get("pane_pid") or 0)
        return tool_inspector.inspect_tool_features(tool=tool, cwd=cwd, pane_pid=pane_pid)

    def _cmd_git_diff(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        cwd = str(args.get("cwd", "")).strip()
        file_path = str(args.get("file", "")).strip()
        mode = str(args.get("mode", "work")).strip()
        commit = str(args.get("commit", "")).strip()
        if target and not cwd:
            pane = self._resolve_pane(target)
            if pane:
                cwd = str(pane.get("cwd", ""))
        return git_view.inspect_git_diff(cwd=cwd, file_path=file_path, mode=mode, commit=commit)

    def _cmd_artifact(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        kind = str(args.get("kind", "")).strip()
        name = str(args.get("name", "")).strip()
        conv_id = str(args.get("conv_id", "")).strip()
        return tool_inspector.read_artifact_md(kind=kind, name=name, conv_id=conv_id)

    def _extract_live_pane_status(self, pane: Dict[str, Any]) -> Dict[str, Any]:
        """Extract authentic live CLI status line & compact recent output from tmux."""
        status = str(pane.get("status") or "idle")
        out: Dict[str, Any] = {
            "pane_status": status,
            "status_line": "",
            "live_preview": [],
        }
        if not pane.get("alive", 1):
            return out
        ok, raw = tmux_ctl.capture_pane(str(pane["pane_id"]), lines=42)
        if not ok or not raw:
            return out
        from . import btw_state as _btw_state
        out["btw_state"] = _btw_state.detect_btw_state(str(pane.get("tool") or ""), raw)
        ip = detector.parse_interactive_prompt(raw)
        if ip:
            out["interactive_prompt"] = ip
            out["pane_status"] = "waiting_input"
            if not out["status_line"]:
                out["status_line"] = str(ip.get("title") or "等待选择")
        lines = [ln.rstrip() for ln in clean_lines(raw)]
        skip_re = re.compile(
            r"^(?:[─━═\-]{4,}|>\s*$|›\s*$|›\s*Ask Codex|esc to cancel|\?\s*for shortcuts|←\s*for agents|└\s*Tip:|Tip:|⏵|bypass permissions)",
            re.IGNORECASE,
        )
        useful: List[str] = []
        for ln in lines:
            st = ln.strip()
            if not st or skip_re.match(st):
                continue
            useful.append(st)
        # Prefer explicit spinner / working / waiting / goal line near bottom.
        status_re = re.compile(
            r"([\u2800-\u28ff✽✦✶·]\s*\S+|thinking|pondering|working|generating|running command|searching|reading|editing|waiting|pursuing goal|esc to interrupt|ctrl\+c to interrupt)",
            re.IGNORECASE,
        )
        for st in reversed(useful[-8:]):
            if re.search(r"·\s*~/", st):
                continue
            if status_re.search(st):
                out["status_line"] = redact_secrets(st)[:140]
                break
        if status in ("running", "waiting_input") and useful:
            # Exclude bare path footer line (e.g. "~/projects/...").
            filtered = [
                u for u in useful[-6:]
                if not re.search(r"·\s*~/", u) and u != out["status_line"]
            ]
            out["live_preview"] = [redact_secrets(u)[:160] for u in filtered[-3:]]
        return out

    def _cmd_transcript(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        tool = str(args.get("tool", "")).strip().lower()
        target = str(args.get("target", "")).strip()
        cwd = str(args.get("cwd", "")).strip()
        limit = int(args.get("limit") or 80)
        if_sig = str(args.get("if_sig", "") or "").strip()
        pane_pid = 0
        pane = None
        if target:
            pane = self._resolve_pane(target)
            if pane:
                tool = tool or str(pane.get("tool", ""))
                cwd = cwd or str(pane.get("cwd", ""))
                pane_pid = int(pane.get("pane_pid") or 0)
        res = transcript.read_transcript(tool=tool, cwd=cwd, limit=limit, pane_pid=pane_pid, if_sig=if_sig)
        if pane and isinstance(res, dict) and not res.get("unchanged"):
            res["live_status"] = self._extract_live_pane_status(pane)
        return res

    def _cmd_list_dir(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        path = str(args.get("path", "")).strip()
        show_hidden = bool(args.get("show_hidden", False))
        default_cwd = str(self.cfg.get("web", {}).get("default_cwd", "")).strip()
        return fs_browser.list_dir(path=path, default_cwd=default_cwd, show_hidden=show_hidden)

    def _cmd_mkdir(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        parent = str(args.get("parent", "") or args.get("path", "")).strip()
        name = str(args.get("name", "")).strip()
        res = fs_browser.make_dir(parent_path=parent, name=name)
        if res.get("ok"):
            self.store.add_event(
                kind="fs",
                session="",
                pane_id="",
                tool="",
                old_status="",
                new_status="mkdir",
                source=source,
                message="mkdir {}".format(res.get("path", "")),
            )
        return res

    def _cmd_read_file(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        cwd = str(args.get("cwd", "")).strip()
        path = str(args.get("path", "")).strip()
        if target and not cwd:
            pane = self._resolve_pane(target)
            if pane:
                cwd = str(pane.get("cwd", ""))
        return fs_browser.read_workspace_file(path=path, cwd=cwd)

    def _cmd_models(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        tool = str(args.get("tool", "")).strip().lower()
        target = str(args.get("target", "")).strip()
        cwd = str(args.get("cwd", "")).strip()
        pane_pid = 0
        pane_tail = ""
        if target:
            pane = self._resolve_pane(target)
            if pane:
                tool = tool or str(pane.get("tool", ""))
                cwd = cwd or str(pane.get("cwd", ""))
                pane_pid = int(pane.get("pane_pid") or 0)
                ok_t, raw_t = tmux_ctl.capture_pane(str(pane["pane_id"]), lines=10)
                if ok_t and raw_t:
                    pane_tail = raw_t
        return cli_control.get_models_catalog(tool=tool, cwd=cwd, pane_pid=pane_pid, pane_tail=pane_tail)

    def _cmd_cli_status(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        tool = str(args.get("tool", "")).strip().lower()
        target = str(args.get("target", "")).strip()
        cwd = str(args.get("cwd", "")).strip()
        pane_pid = 0
        pane_status = ""
        session = ""
        status_since = 0.0
        pane_tail = ""
        if target:
            pane = self._resolve_pane(target)
            if pane:
                tool = tool or str(pane.get("tool", ""))
                cwd = cwd or str(pane.get("cwd", ""))
                pane_pid = int(pane.get("pane_pid") or 0)
                pane_status = str(pane.get("status") or "")
                session = str(pane.get("session") or "")
                status_since = float(pane.get("status_since") or 0.0)
                ok_t, raw_t = tmux_ctl.capture_pane(str(pane["pane_id"]), lines=16)
                if ok_t and raw_t:
                    pane_tail = raw_t
        return cli_control.get_cli_status(
            tool=tool, cwd=cwd, pane_pid=pane_pid,
            pane_status=pane_status, session=session, status_since=status_since,
            pane_tail=pane_tail,
        )

    def _cmd_switch_model(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        model_raw = str(args.get("model", "")).strip()
        ok_m, model_id = cli_control.validate_model_id(model_raw)
        if not ok_m:
            return {"ok": False, "error": model_id}
        pane = self._resolve_pane(target)
        if not pane:
            return {"ok": False, "error": "pane not found: {}".format(target)}
        if self._is_blocked(pane["session"]):
            return {"ok": False, "error": "session is blocked: {}".format(pane["session"])}
        cmd_text = "/model {}".format(model_id)
        ok, msg = tmux_ctl.send_text_safe(pane["pane_id"], cmd_text, enter=True)
        self.store.add_event(
            kind="model",
            session=pane["session"],
            pane_id=pane["pane_id"],
            tool=pane["tool"],
            old_status=pane["status"],
            new_status=pane["status"],
            source=source,
            message="switch_model({}) -> {}".format(model_id, "ok" if ok else msg),
        )
        return {"ok": ok, "model": model_id, "cmd": cmd_text, "message": "已发送: {}".format(cmd_text) if ok else "", "error": "" if ok else msg}

    def _cmd_switch_effort(self, args: Dict[str, Any], source: str) -> Dict[str, Any]:
        target = str(args.get("target", "")).strip()
        eff_raw = str(args.get("effort", "")).strip().lower()
        ok_e, eff = cli_control.validate_effort(eff_raw)
        if not ok_e:
            return {"ok": False, "error": eff}
        pane = self._resolve_pane(target)
        if not pane:
            return {"ok": False, "error": "pane not found: {}".format(target)}
        if self._is_blocked(pane["session"]):
            return {"ok": False, "error": "session is blocked: {}".format(pane["session"])}

        tool = str(pane.get("tool") or "").strip().lower()
        open_terminal = False
        if tool == "claude":
            cmd_text = "/effort {}".format(eff)
            hint_msg = "已发送: {}".format(cmd_text)
        elif tool == "agy":
            cat = cli_control.get_models_catalog("agy", cwd=str(pane.get("cwd") or ""), pane_pid=int(pane.get("pane_pid") or 0))
            cur_m = str(cat.get("current_model") or "")
            base_m = re.sub(r"-(?:low|medium|high|xhigh|max)$", "", cur_m, flags=re.IGNORECASE)
            cand_m = "{}-{}".format(base_m, eff) if base_m else ""
            known_ids = {str(m.get("id") or "").lower(): str(m.get("id") or "") for m in (cat.get("models") or [])}
            if cand_m and cand_m.lower() in known_ids:
                cmd_text = "/model {}".format(known_ids[cand_m.lower()])
                hint_msg = "已切换 agy 模型/强度: {}".format(cmd_text)
            else:
                cmd_text = "/model"
                open_terminal = True
                hint_msg = "已打开 agy /model 菜单，请选择 {} 档位变体".format(eff)
        else:
            # Codex stores effort selection inside the interactive /model picker (step 2).
            cmd_text = "/model"
            open_terminal = True
            hint_msg = "已打开 {} 原生 /model 菜单，选中模型回车后选择 {}".format(tool or "CLI", eff)

        ok, msg = tmux_ctl.send_text_safe(pane["pane_id"], cmd_text, enter=True)
        self.store.add_event(
            kind="effort",
            session=pane["session"],
            pane_id=pane["pane_id"],
            tool=pane["tool"],
            old_status=pane["status"],
            new_status=pane["status"],
            source=source,
            message="switch_effort({}) via '{}' -> {}".format(eff, cmd_text, "ok" if ok else msg),
        )
        return {
            "ok": ok,
            "effort": eff,
            "cmd": cmd_text,
            "open_terminal": open_terminal,
            "message": hint_msg if ok else "",
            "error": "" if ok else msg,
        }
