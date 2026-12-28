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

SECRET_PATTERN_SPECS: List[Tuple[str, int, str]] = [
    (
        r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----",
        0,
        "[***PRIVATE KEY REDACTED***]",
    ),
    (r"\b(sk-[A-Za-z0-9_\-]{16,})\b", 0, r"sk-***REDACTED***"),
    (r"\b(gh[pousr]_[A-Za-z0-9]{20,})\b", 0, r"gh_***REDACTED***"),
    (r"\b(github_pat_[A-Za-z0-9_]{22,})\b", 0, r"github_pat_***REDACTED***"),
    (r"\b(glpat-[A-Za-z0-9_\-]{16,})\b", 0, r"glpat-***REDACTED***"),
    (r"\b(xox[bp]-[A-Za-z0-9\-]{16,})\b", 0, r"xox-***REDACTED***"),
    (r"\b((?:AKIA|ASIA)[0-9A-Z]{16})\b", 0, r"AKIA***REDACTED***"),
    (r"\b(eyJ[A-Za-z0-9_\-]{10,}\.eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,})\b", 0, r"jwt.***REDACTED***"),
    (r"((?:https?|ssh|git|postgres(?:ql)?|mysql|redis|mongodb)://)([^:@/\s]+:[^@/\s]+)@", re.IGNORECASE, r"\1***REDACTED***@"),
    (r"(Bearer\s+)[A-Za-z0-9\-._~+/=]{12,}", re.IGNORECASE, r"\1***REDACTED***"),
    (r"(Basic\s+)[A-Za-z0-9+/=]{12,}", re.IGNORECASE, r"\1***REDACTED***"),
    (
        r"((?:api[_\-]?key|access[_\-]?token|auth[_\-]?token|secret[_\-]?key|"
        r"app[_\-]?secret|password|passwd|cookie|token)"
        r"\s*[:=]\s*['\"]?)([^'\"\s,;]{6,})",
        re.IGNORECASE,
        r"\1***REDACTED***",
    ),
]

_SECRET_PATTERNS: List[Tuple[re.Pattern, str]] = [
    (re.compile(pat, flags), repl) for pat, flags, repl in SECRET_PATTERN_SPECS
]

_PRIVATE_KEY_RE = re.compile(
    r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|PuTTY-User-Key-File-", re.IGNORECASE
)
_SECRET_HINT_RE = re.compile(
    r"PRIVATE KEY|sk-|gh[pousr]_|github_pat_|glpat-|xox[bp]-|AKIA|ASIA|eyJ|://|bearer\s|basic\s|key|token|secret|password|passwd|cookie",
    re.IGNORECASE,
)


def contains_private_key(text: str) -> bool:
    if not text:
        return False
    tu = text.upper()
    if "PRIVATE KEY" not in tu and "PUTTY-USER-KEY-FILE-" not in tu:
        return False
    return bool(_PRIVATE_KEY_RE.search(text))


def strip_ansi(text: str) -> str:
    if not text:
        return ""
    cleaned = _ANSI_RE.sub("", text) if "\x1b" in text else text
    if "\r" in cleaned:
        cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")
    cleaned = _CTRL_RE.sub("", cleaned)
    return cleaned


def redact_secrets(text: str) -> str:
    if not text or not _SECRET_HINT_RE.search(text):
        return text or ""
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
