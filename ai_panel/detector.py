"""AI CLI tool recognition and hybrid state inference (hook + tmux polling)."""

import hashlib
import re
from typing import Dict, List, Optional, Tuple

from .sanitizer import clean_lines

BRAILLE_SPINNER_RE = re.compile(r"[\u2800-\u28ff]")

WAITING_PATTERNS = [
    re.compile(r"\[\s*[Yy]\s*/\s*[Nn]\s*\]"),
    re.compile(r"\(\s*[Yy]\s*/\s*[Nn]\s*\)"),
    re.compile(r"\byes\s*/\s*no\b", re.IGNORECASE),
    re.compile(r"do you want to (?:proceed|continue|run|allow|apply|create|edit|delete)", re.IGNORECASE),
    re.compile(r"\ballow once\b|\ballow always\b|\ballow\s*\?\s*", re.IGNORECASE),
    re.compile(r"approve this|approve\s*\?|waiting for (?:approval|confirmation|input|response)", re.IGNORECASE),
    re.compile(r"press enter to continue|press any key", re.IGNORECASE),
    re.compile(r"select an option|enter your choice|choose an option", re.IGNORECASE),
    re.compile(r"esc to cancel.*enter to (?:confirm|submit|select)|use arrow keys to (?:select|choose)", re.IGNORECASE),
    re.compile(r"do you trust the contents of this project|yes,\s*i trust this folder|enter confirm\b", re.IGNORECASE),
    re.compile(r"(?:是否继续|确认执行|请确认|请输入你的选择|等待审批|等待确认|按回车继续)"),
]

INFO_OVERLAY_PATTERNS = [
    re.compile(r">\s*_?\s*Session status\b", re.IGNORECASE),
    re.compile(r"←/→\s*tabs\b.*esc\s+close", re.IGNORECASE),
    re.compile(r"\bContext window:\s*\[", re.IGNORECASE),
    re.compile(r"\bWeekly limit:\s*\[", re.IGNORECASE),
]

ERROR_PATTERNS = [
    re.compile(r"\b(?:fatal error|panic:|api error|rate limit exceeded|401 unauthorized|429 too many requests)\b", re.IGNORECASE),
    re.compile(r"\bTraceback \(most recent call last\):"),
]

RUNNING_TEXT_PATTERNS = [
    re.compile(r"\b(?:thinking|working|generating|searching|reading|editing|running command|calling tool)\.{2,3}", re.IGNORECASE),
    re.compile(r"\besc to interrupt\b", re.IGNORECASE),
    re.compile(r"\bctrl\+c to interrupt\b", re.IGNORECASE),
]

CLAUDE_IDLE_TITLE_RE = re.compile(r"^[✳✦]\s*")


def detect_tool(
    current_command: str,
    title: str,
    descendants: List[Tuple[int, str, str]],
    include_plain_shells: bool = False,
) -> Optional[str]:
    """Identify which AI coding CLI runs in a tmux pane."""
    cmd_l = (current_command or "").lower()
    title_l = (title or "").lower()

    # Check descendant process tree first (catches wrapped sh -> wrapper -> claude).
    for _, comm, args in descendants:
        c = (comm or "").lower()
        a = (args or "").lower()
        if (
            c in ("claude", "claude.exe", "claude-go")
            or "claude-code/bin/claude" in a
        ):
            return "claude"
        if c == "codex" or "openai-codex-" in a or "codex-code-mode" in a:
            return "codex"
        if c == "agy" or "antigravity-cli/agy" in a:
            return "agy"
        if c in ("cursor-agent",) or "cursor-agent/versions/" in a or c == "agent":
            return "agent"

    # Fallback to pane current_command / title hints.
    if cmd_l in ("claude", "claude.exe", "claude-go") or "claude code" in title_l:
        return "claude"
    if cmd_l == "codex":
        return "codex"
    if cmd_l == "agy":
        return "agy"
    if cmd_l in ("cursor-agent", "agent"):
        return "agent"

    if include_plain_shells:
        return cmd_l or "shell"
    return None


def output_hash(raw_text: str) -> str:
    cleaned = "\n".join(clean_lines(raw_text)[-40:])
    return hashlib.sha1(cleaned.encode("utf-8", errors="replace")).hexdigest()[:16]


def _matches_any(patterns: List[re.Pattern], text: str) -> bool:
    for p in patterns:
        if p.search(text):
            return True
    return False


def infer_status(
    tool: str,
    title: str,
    raw_output: str,
    now: float,
    idle_done_sec: float,
    prev_record: Optional[Dict[str, object]],
) -> Tuple[str, str, str]:
    """Return (new_status, new_hash, error_hint)."""
    lines = [line for line in clean_lines(raw_output) if line.strip()]
    tail_text = "\n".join(lines[-12:])
    bottom_text = "\n".join(lines[-5:])
    new_hash = output_hash(raw_output)

    prev_status = str(prev_record.get("status", "")) if prev_record else ""
    prev_hash = str(prev_record.get("last_output_hash", "")) if prev_record else ""
    last_change_at = float(prev_record.get("last_change_at", 0.0)) if prev_record else 0.0
    last_hook_at = float(prev_record.get("last_hook_at", 0.0)) if prev_record else 0.0
    prev_source = str(prev_record.get("source", "")) if prev_record else ""

    output_changed = bool(prev_hash and new_hash != prev_hash)
    idle_elapsed = (now - last_change_at) if last_change_at > 0 else 0.0

    # 0. Informational overlays (e.g. Codex /status panel) are NOT approval prompts.
    if _matches_any(INFO_OVERLAY_PATTERNS, tail_text):
        return "idle", new_hash, ""

    # 1. Strong signal: waiting for user input / permission approval.
    if _matches_any(WAITING_PATTERNS, tail_text):
        return "waiting_input", new_hash, ""

    # 2. Strong signal: spinner in title or bottom lines, or explicit active markers.
    title_has_spinner = bool(BRAILLE_SPINNER_RE.search(title or ""))
    bottom_has_spinner = bool(BRAILLE_SPINNER_RE.search(bottom_text))
    if title_has_spinner or bottom_has_spinner or _matches_any(RUNNING_TEXT_PATTERNS, bottom_text):
        return "running", new_hash, ""

    # 3. Respect fresh hook event unless output clearly moved afterward.
    if prev_source == "hook" and last_hook_at > 0 and (now - last_hook_at) < 300.0:
        if prev_status in ("waiting_input", "error") and not output_changed:
            return prev_status, new_hash, str(prev_record.get("last_error", "") if prev_record else "")
        if prev_status == "done" and not output_changed:
            return "done", new_hash, ""
        if prev_status == "running" and (now - last_hook_at) < max(idle_done_sec, 10.0):
            return "running", new_hash, ""

    # 4. Output change implies active work.
    if output_changed:
        return "running", new_hash, ""

    # 5. Claude idle marker (✳ title) without spinner.
    if tool == "claude" and CLAUDE_IDLE_TITLE_RE.match((title or "").strip()):
        if prev_status == "running" and idle_elapsed >= 1.5:
            err_hint = tail_text[-200:] if _matches_any(ERROR_PATTERNS, bottom_text) else ""
            return ("error" if err_hint else "done"), new_hash, err_hint
        if prev_status in ("done", "error"):
            return prev_status, new_hash, str(prev_record.get("last_error", "") if prev_record else "")
        return "idle", new_hash, ""

    # 6. Idle timeout transition from running -> done / error.
    if prev_status == "running":
        if idle_elapsed >= idle_done_sec:
            if _matches_any(ERROR_PATTERNS, bottom_text):
                return "error", new_hash, lines[-1][:200] if lines else "error detected"
            return "done", new_hash, ""
        return "running", new_hash, ""

    if prev_status in ("done", "waiting_input", "error", "idle"):
        return prev_status, new_hash, str(prev_record.get("last_error", "") if prev_record else "")

    return "idle", new_hash, ""


def map_hook_event(tool: str, event_name: str, payload: Dict[str, object]) -> Optional[str]:
    """Map tool-specific hook event names to normalized ai-panel states."""
    ev = (event_name or "").strip().lower()
    if tool == "claude":
        if ev in ("userpromptsubmit", "pretooluse", "posttooluse", "subagentstart"):
            return "running"
        if ev in ("stop", "subagentstop"):
            return "done"
        if ev == "notification":
            msg = str(payload.get("message") or payload.get("notification_type") or "").lower()
            if any(k in msg for k in ("permission", "input", "waiting", "approval", "confirm", "idle_prompt")):
                return "waiting_input"
            return "waiting_input"
        if ev == "sessionend":
            return "exited"
        if ev == "sessionstart":
            return "idle"
    if tool == "codex":
        typ = str(payload.get("type") or ev).lower()
        if "complete" in typ or "turn-complete" in typ or "stop" in typ:
            return "done"
        if "approval" in typ or "input" in typ or "waiting" in typ:
            return "waiting_input"
        if "error" in typ or "fail" in typ:
            return "error"
        if "start" in typ or "running" in typ:
            return "running"
    if ev in ("running", "waiting_input", "idle", "done", "error", "exited"):
        return ev
    return None
