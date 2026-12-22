"""ANSI stripping, secret redaction, summary extraction, and CJK display width helpers."""

import re
import unicodedata
from typing import List, Tuple

_ANSI_RE = re.compile(
    r"\x1b(?:"
    r"\[[0-?]*[ -/]*[@-~]"       # CSI sequences
    r"|\][^\x07\x1b]*(?:\x07|\x1b\\)"  # OSC sequences
    r"|[@-Z\\-_]"                # 2-char sequences
    r")"
)
_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_SECRET_PATTERNS: List[Tuple[re.Pattern, str]] = [
    (re.compile(r"\b(sk-[A-Za-z0-9_\-]{16,})\b"), r"sk-***REDACTED***"),
    (re.compile(r"\b(ghp_[A-Za-z0-9]{20,})\b"), r"ghp_***REDACTED***"),
    (re.compile(r"\b(glpat-[A-Za-z0-9_\-]{16,})\b"), r"glpat-***REDACTED***"),
    (re.compile(r"\b(xox[bp]-[A-Za-z0-9\-]{16,})\b"), r"xox-***REDACTED***"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9\-._~+/=]{12,}", re.IGNORECASE), r"\1***REDACTED***"),
    (
        re.compile(
            r"((?:api[_\-]?key|access[_\-]?token|auth[_\-]?token|secret[_\-]?key|"
            r"app[_\-]?secret|password|passwd|cookie|token)"
            r"\s*[:=]\s*['\"]?)([^'\"\s,;]{6,})",
            re.IGNORECASE,
        ),
        r"\1***REDACTED***",
    ),
]


def strip_ansi(text: str) -> str:
    if not text:
        return ""
    cleaned = _ANSI_RE.sub("", text)
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")
    cleaned = _CTRL_RE.sub("", cleaned)
    return cleaned


def redact_secrets(text: str) -> str:
    if not text:
        return ""
    out = text
    for pattern, repl in _SECRET_PATTERNS:
        out = pattern.sub(repl, out)
    return out


def clean_lines(raw_text: str) -> List[str]:
    cleaned = redact_secrets(strip_ansi(raw_text))
    lines = [line.rstrip() for line in cleaned.split("\n")]
    return lines


def extract_summary(raw_text: str, max_lines: int = 12, max_chars: int = 1200) -> str:
    lines = [line for line in clean_lines(raw_text) if line.strip()]
    if not lines:
        return ""
    tail = lines[-max(1, max_lines):]
    summary = "\n".join(tail)
    if len(summary) > max_chars:
        summary = "...\n" + summary[-(max_chars - 4):]
    return summary


def char_width(ch: str) -> int:
    if not ch:
        return 0
    if unicodedata.combining(ch):
        return 0
    ea = unicodedata.east_asian_width(ch)
    if ea in ("W", "F"):
        return 2
    return 1


def display_width(text: str) -> int:
    plain = strip_ansi(text)
    return sum(char_width(ch) for ch in plain)


def truncate_width(text: str, max_width: int, ellipsis: str = "…") -> str:
    if max_width <= 0:
        return ""
    plain = strip_ansi(text).replace("\n", " ").replace("\t", " ")
    if display_width(plain) <= max_width:
        return plain
    ell_w = display_width(ellipsis)
    target = max(0, max_width - ell_w)
    out = []
    cur = 0
    for ch in plain:
        w = char_width(ch)
        if cur + w > target:
            break
        out.append(ch)
        cur += w
    return "".join(out) + (ellipsis if max_width >= ell_w else "")


def pad_width(text: str, width: int) -> str:
    t = truncate_width(text, width)
    gap = width - display_width(t)
    if gap > 0:
        return t + (" " * gap)
    return t
