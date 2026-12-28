"""Pure read-only detector & clean text extractor for CLI /btw & /side panes."""

import re
import unicodedata
from typing import Any, Dict, List

from .sanitizer import redact_secrets, strip_ansi

_BOX_EDGE_RE = re.compile(r"^[\s╭╮╰╯┌┐└┘├┤│┃]+|[\s╭╮╰╯┌┐└┘├┤│┃]+$")
_NOISE_LINE_RE = re.compile(
    r"^(?:[›❯>]\s*)?(?:press\s+(?:space|enter|esc)|esc\s+to\s+(?:interrupt|cancel|close)|"
    r"←\s*for\s+agents|\?\s*for\s+shortcuts|\^\/\s*for\s+side|goal\s+stalled|"
    r"gpt-\d|claude-|ask\s+codex|ask\s+a\s+follow-up|type\s+your\s+message|"
    r"queued\s+follow-up|working\s*\(|new\s+activity\s*·|"
    r"[›❯>]\s*$|[─━╭╮╰╯┌┐└┘├┤┬┴┼│┃\s]+$|⚠\s*\d+\s+warning)",
    re.IGNORECASE,
)


def _disp_width(s: str) -> int:
    w = 0
    for ch in s:
        if unicodedata.combining(ch):
            continue
        w += 2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1
    return w


def _clean_box_line(ln: str) -> str:
    return _BOX_EDGE_RE.sub("", ln or "").rstrip()


def _is_chrome_line(ln: str) -> bool:
    t = (ln or "").strip()
    if not t:
        return False
    if _NOISE_LINE_RE.match(t):
        return True
    if re.search(r"enter/esc\s+latest|to\s+dismiss\s*$|·\s*~/", t, re.IGNORECASE):
        return True
    if "×" in t and re.search(r"\+\s*›\s*$", t):
        return True
    return False


def _extract_codex_side(lines: List[str]) -> Dict[str, Any]:
    # Use terminal display width (CJK = 2 cols) so vertical `│` aligns across mixed CJK/ASCII lines.
    split_entries: List[Any] = []
    for ln in lines:
        idx = ln.rfind("│")
        if idx < 1:
            continue
        col = _disp_width(ln[:idx])
        if col >= 40 and idx < len(ln):
            split_entries.append((col, idx, ln))
    if len(split_entries) < 4:
        return {}
    buckets: Dict[int, int] = {}
    best_col = split_entries[0][0]
    best_cnt = 0
    for col, _, _ in split_entries:
        bk = (col // 2) * 2
        cnt = buckets.get(bk, 0) + 1
        buckets[bk] = cnt
        if cnt > best_cnt:
            best_cnt = cnt
            best_col = bk
    if best_cnt < 4:
        return {}
    right_lines: List[str] = []
    has_side_hint = False
    for col, bar, ln in split_entries:
        if abs(col - best_col) <= 2:
            right = ln[bar + 1:].rstrip()
            if re.search(r"ask\s+a\s+follow-up|enter/esc\s+latest|new\s+activity\s*·|·\s*Agent\s*$", right, re.IGNORECASE):
                has_side_hint = True
            right_lines.append(right)
    # Require either explicit side-pane footer hint or >= 8 aligned split rows to avoid false positives on tables.
    if not has_side_hint and len(right_lines) < 8:
        return {}
    cleaned = [ln for ln in right_lines if not _is_chrome_line(ln)]
    content = redact_secrets(re.sub(r"\n{3,}", "\n\n", "\n".join(cleaned)).strip())
    raw_side = redact_secrets("\n".join(right_lines[-40:]).strip())
    return {
        "side_open": True,
        "kind": "codex_side",
        "tool": "codex",
        "exit_key": "c-slash-u",
        "fallback_exit_key": "c-/",
        "exit_label": "Ctrl+/",
        "label": "Side 分栏已开启",
        "content": content,
        "raw": raw_side,
    }


def _extract_claude_btw(lines: List[str]) -> Dict[str, Any]:
    start_idx = -1
    end_idx = len(lines)
    has_dismiss = False
    for i in range(len(lines) - 1, -1, -1):
        cl = _clean_box_line(lines[i]).strip()
        if re.search(r"press\s+(?:space|enter|esc).{0,24}dismiss", cl, re.IGNORECASE):
            has_dismiss = True
            end_idx = i
            continue
        if re.match(r"^/?btw\b", cl, re.IGNORECASE) and ("·" in cl or cl.lower() == "btw"):
            start_idx = i + 1
            break
    if start_idx < 0 and not has_dismiss:
        return {}
    if start_idx < 0:
        start_idx = max(0, end_idx - 25)
    body = [_clean_box_line(ln) for ln in lines[start_idx:end_idx]]
    cleaned = [ln for ln in body if not _is_chrome_line(ln)]
    content = redact_secrets(re.sub(r"\n{3,}", "\n\n", "\n".join(cleaned)).strip())
    raw_box = redact_secrets("\n".join(lines[max(0, start_idx - 1):min(len(lines), end_idx + 1)]).strip())
    return {
        "side_open": True,
        "kind": "claude_btw",
        "tool": "claude",
        "exit_key": "esc",
        "fallback_exit_key": "space",
        "exit_label": "Esc",
        "label": "/btw 浮层已开启",
        "content": content,
        "raw": raw_box,
    }


def detect_btw_state(tool: str, raw_text: str) -> Dict[str, Any]:
    """Detect whether a CLI pane currently displays a /side or /btw overlay."""
    t = str(tool or "").strip().lower()
    txt = strip_ansi(raw_text or "").replace("\r\n", "\n").replace("\r", "\n")
    lines = txt.split("\n")
    if t == "codex":
        res = _extract_codex_side(lines)
        if res:
            return res
    elif t == "claude":
        res = _extract_claude_btw(lines)
        if res:
            return res
    else:
        res = _extract_claude_btw(lines)
        if res:
            res["tool"] = t or "agent"
            return res
    exit_key = "c-slash-u" if t == "codex" else "esc"
    exit_lbl = "Ctrl+/" if t == "codex" else "Esc"
    return {
        "side_open": False,
        "kind": "",
        "tool": t,
        "exit_key": exit_key,
        "fallback_exit_key": "c-/" if t == "codex" else ("space" if t == "claude" else "esc"),
        "exit_label": exit_lbl,
        "label": "",
        "content": "",
        "raw": "",
    }
