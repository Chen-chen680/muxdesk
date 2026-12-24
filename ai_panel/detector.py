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
    re.compile(r"\b(?:enter|return)\s+to\s+(?:continue|proceed|acknowledge|dismiss)\b", re.IGNORECASE),
    re.compile(r"select an option|enter your choice|choose an option", re.IGNORECASE),
    re.compile(r"select\s+model|choose\s+(?:the\s+)?(?:default\s+)?model", re.IGNORECASE),
    re.compile(r"esc to (?:cancel|exit|go back).*enter to (?:confirm|submit|select)|use arrow keys to (?:select|choose)", re.IGNORECASE),
    re.compile(r"enter to (?:confirm|submit|select).*esc to (?:cancel|exit|go back)", re.IGNORECASE),
    re.compile(r"↑\s*/\s*↓\s+to\s+(?:navigate|select|choose|move)", re.IGNORECASE),
    re.compile(r"←\s*/\s*→\s+to\s+(?:adjust|change|select|cycle)", re.IGNORECASE),
    re.compile(r"space to (?:select|toggle)|tab to switch", re.IGNORECASE),
    re.compile(r"\bask\s*[·•]\s*question\s+\d+", re.IGNORECASE),
    re.compile(r"[❯>]\s+submit\b", re.IGNORECASE),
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


def _dedupe_repeated_text(parts: List[str]) -> str:
    """Collapse Claude Code's duplicated title/description wrap lines cleanly."""
    cleaned = [re.sub(r"\s+", " ", p).strip() for p in parts if p and p.strip()]
    if not cleaned:
        return ""
    joined = " ".join(cleaned)
    n = len(cleaned)
    # Exact half split of lines (common when TUI prints wrapped title + identical wrapped desc).
    if n >= 2 and n % 2 == 0 and cleaned[: n // 2] == cleaned[n // 2 :]:
        return " ".join(cleaned[: n // 2])
    # Exact string repetition ("foo bar foo bar").
    words = joined.split()
    if len(words) >= 4 and len(words) % 2 == 0:
        half = len(words) // 2
        if words[:half] == words[half:]:
            return " ".join(words[:half])
    return joined


def parse_interactive_prompt(raw_output: str) -> Optional[Dict[str, object]]:
    """Parse an active interactive option menu (Ask · Question / numbered choices / trust prompt)."""
    if not raw_output:
        return None
    lines = clean_lines(raw_output)
    # Work on bottom portion after the last long horizontal divider if present.
    non_empty = [ln.rstrip() for ln in lines if ln.strip()]
    if not non_empty:
        return None
    tail_str = "\n".join(non_empty[-36:])
    if _matches_any(INFO_OVERLAY_PATTERNS, tail_str):
        return None

    # Only inspect the block after the last divider line (if within last 45 lines).
    window = lines[-45:]
    block = window
    for i in range(len(window) - 1, -1, -1):
        st = window[i].strip()
        if len(st) >= 20 and all(ch in "─━═-" for ch in st):
            block = window[i + 1 :]
            break
    if not block:
        return None

    block_text = "\n".join(block)
    has_hint = bool(
        re.search(
            r"↑\s*/\s*↓\s+to\s+(?:navigate|select|choose|move)|←\s*/\s*→\s+to\s+(?:adjust|change|select|cycle)|(?:enter|return) to (?:confirm|submit|select|continue|proceed|acknowledge|dismiss)|esc to (?:cancel|exit|go back)|space to (?:select|toggle)|ask\s*[·•]\s*question\s+\d+|select\s+model|choose\s+(?:the\s+)?(?:default\s+)?model",
            block_text,
            re.IGNORECASE,
        )
    )
    if not has_hint and not re.search(r"do you trust the contents of this project|do you want to (?:proceed|continue|run|allow)", block_text, re.IGNORECASE):
        return None

    title = ""
    question = ""
    hint = ""
    options: List[Dict[str, object]] = []
    has_submit = False
    has_lr = bool(re.search(r"←\s*/\s*→|left/right", block_text, re.IGNORECASE))
    multi = False
    cursor_idx = -1

    opt_re = re.compile(r"^\s*(?P<cur>[❯>›])?\s*(?P<num>\d+)\.\s*(?:(?P<chk>\[[\s✔✓xX]\])\s*)?(?P<text>.+)$")
    submit_re = re.compile(r"^\s*(?P<cur>[❯>›])?\s*(?:Submit|Confirm|提交|确认)\s*$", re.IGNORECASE)
    trust_re = re.compile(r"^\s*(?P<cur>[❯>›])?\s*(?P<text>(?:Yes,.*|No,.*))$", re.IGNORECASE)
    hint_re = re.compile(r"↑\s*/\s*↓|←\s*/\s*→|(?:enter|return) to (?:confirm|submit|select|continue|proceed|acknowledge|dismiss)|esc to (?:cancel|exit|go back)|space to (?:select|toggle)|enter confirm", re.IGNORECASE)
    title_re = re.compile(r"^\s*((?:Ask\s*[·•]\s*Question\s+\d+|Select\s+model|Choose\s+(?:the\s+)?(?:default\s+)?model).*?)\s*$", re.IGNORECASE)

    cur_opt_parts: List[str] = []

    def _flush_opt() -> None:
        nonlocal cur_opt_parts
        if options and cur_opt_parts:
            options[-1]["label"] = _dedupe_repeated_text(cur_opt_parts)[:240]
        cur_opt_parts = []

    for ln in block:
        st = ln.strip()
        if not st:
            continue
        if hint_re.search(st):
            _flush_opt()
            hint = st[:160]
            continue
        mt = title_re.match(st)
        if mt and not options:
            title = mt.group(1).strip()
            continue
        ms = submit_re.match(ln)
        if ms and options:
            _flush_opt()
            has_submit = True
            if ms.group("cur"):
                cursor_idx = len(options)
            continue
        mo = opt_re.match(ln)
        if mo:
            _flush_opt()
            chk = mo.group("chk") or ""
            is_checked = bool(chk and any(c in chk for c in ("✔", "✓", "x", "X")))
            if chk:
                multi = True
            is_cur = bool(mo.group("cur"))
            if is_cur:
                cursor_idx = len(options)
            options.append({
                "num": int(mo.group("num")),
                "label": "",
                "checked": is_checked,
                "selected": is_cur,
            })
            cur_opt_parts = [mo.group("text").strip()]
            continue
        if options and not has_submit and (ln.startswith("      ") or ln.startswith("\t") or re.match(r"^\s{3,}", ln)):
            cur_opt_parts.append(st)
            continue
        if not options and not question:
            question = st[:200]
            continue
        if not options and question and st != title:
            question = (question + " " + st)[:240]

    _flush_opt()

    # Fallback for unnumbered Yes/No trust prompts (e.g. "❯ Yes, I trust this folder").
    if not options:
        for ln in block:
            mt = trust_re.match(ln)
            if mt:
                is_cur = bool(mt.group("cur"))
                if is_cur:
                    cursor_idx = len(options)
                options.append({
                    "num": len(options) + 1,
                    "label": mt.group("text").strip()[:180],
                    "checked": False,
                    "selected": is_cur,
                })

    if not options:
        if hint and re.search(r"\b(?:enter|return)\s+to\s+(?:continue|proceed|confirm|acknowledge|dismiss)\b", hint, re.IGNORECASE) and not re.search(r"esc to interrupt", block_text, re.IGNORECASE):
            msg_lines = [ln.strip() for ln in block if ln.strip() and not hint_re.search(ln.strip())]
            ack_q = " ".join(msg_lines)[:640]
            ack_opts: List[Dict[str, object]] = [
                {"num": 1, "label": "继续 (Enter)", "key": "enter", "checked": False, "selected": True}
            ]
            if re.search(r"\besc\s+to\s+(?:cancel|exit|dismiss|go back)\b", hint, re.IGNORECASE):
                ack_opts.append(
                    {"num": 2, "label": "取消 (Esc)", "key": "esc", "checked": False, "selected": False}
                )
            return {
                "kind": "ack",
                "title": "等待确认继续",
                "question": ack_q,
                "multi": False,
                "has_submit": False,
                "has_lr": False,
                "cursor_idx": -1,
                "options": ack_opts,
                "hint": hint,
            }
        return None
    if not multi and ("多选" in question or "multiple" in question.lower()):
        multi = True

    return {
        "kind": "model_picker" if ("model" in title.lower()) else ("ask_question" if (title or has_submit or multi) else "choice"),
        "title": title or "等待选择",
        "question": question,
        "multi": multi,
        "has_submit": has_submit,
        "has_lr": has_lr,
        "cursor_idx": cursor_idx,
        "options": options,
        "hint": hint,
    }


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
    tail_text = "\n".join(lines[-28:])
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
