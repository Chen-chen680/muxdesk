"""Safe ANSI/SGR escape sequence renderer to HTML, preserving colors, bold, dim, italic, underline, inverse, and spacing."""

import html
import re
from typing import Dict, List, Optional, Tuple

from .sanitizer import redact_secrets

# Matches CSI SGR/control sequences, OSC sequences, and 2-char escapes.
_TOKEN_RE = re.compile(
    r"(\x1b\[[0-?]*[ -/]*[@-~]"
    r"|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)"
    r"|\x1b[@-Z\\-_])"
)

# Dark-theme tuned standard 16 ANSI colors (matches modern terminals like iTerm/WezTerm/VSCode).
_ANSI_16 = [
    "#1e293b",  # 0 black
    "#f87171",  # 1 red
    "#4ade80",  # 2 green
    "#facc15",  # 3 yellow
    "#60a5fa",  # 4 blue
    "#c084fc",  # 5 magenta
    "#22d3ee",  # 6 cyan
    "#cbd5e1",  # 7 white
    "#64748b",  # 8 bright black (gray)
    "#fca5a5",  # 9 bright red
    "#86efac",  # 10 bright green
    "#fde047",  # 11 bright yellow
    "#93c5fd",  # 12 bright blue
    "#d8b4fe",  # 13 bright magenta
    "#67e8f9",  # 14 bright cyan
    "#f8fafc",  # 15 bright white
]

_DEFAULT_FG = "#e2e8f0"
_DEFAULT_BG = "#0a0f18"


def _color_256(idx: int) -> str:
    if 0 <= idx < 16:
        return _ANSI_16[idx]
    if 16 <= idx <= 231:
        n = idx - 16
        r = n // 36
        g = (n % 36) // 6
        b = n % 6
        levels = (0, 95, 135, 175, 215, 255)
        return "#{:02x}{:02x}{:02x}".format(levels[r], levels[g], levels[b])
    if 232 <= idx <= 255:
        gray = 8 + (idx - 232) * 10
        return "#{:02x}{:02x}{:02x}".format(gray, gray, gray)
    return _DEFAULT_FG


class _StyleState:
    __slots__ = ("fg", "bg", "bold", "dim", "italic", "underline", "inverse", "strike")

    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self.fg: Optional[str] = None
        self.bg: Optional[str] = None
        self.bold = False
        self.dim = False
        self.italic = False
        self.underline = False
        self.inverse = False
        self.strike = False

    def is_plain(self) -> bool:
        return not (
            self.fg
            or self.bg
            or self.bold
            or self.dim
            or self.italic
            or self.underline
            or self.inverse
            or self.strike
        )

    def to_css(self) -> str:
        fg = self.fg
        bg = self.bg
        if self.inverse:
            fg, bg = (bg or _DEFAULT_BG), (fg or _DEFAULT_FG)
        parts: List[str] = []
        if fg:
            parts.append("color:" + fg)
        if bg:
            parts.append("background-color:" + bg)
        if self.bold:
            parts.append("font-weight:700")
        if self.dim:
            parts.append("opacity:0.65")
        if self.italic:
            parts.append("font-style:italic")
        decos: List[str] = []
        if self.underline:
            decos.append("underline")
        if self.strike:
            decos.append("line-through")
        if decos:
            parts.append("text-decoration:" + " ".join(decos))
        return ";".join(parts)


def _apply_sgr(state: _StyleState, params_str: str) -> None:
    if not params_str:
        state.reset()
        return
    try:
        params = [int(p) if p != "" else 0 for p in params_str.split(";")]
    except ValueError:
        return

    i = 0
    n = len(params)
    while i < n:
        code = params[i]
        if code == 0:
            state.reset()
        elif code == 1:
            state.bold = True
        elif code == 2:
            state.dim = True
        elif code == 3:
            state.italic = True
        elif code == 4:
            state.underline = True
        elif code == 7:
            state.inverse = True
        elif code == 9:
            state.strike = True
        elif code == 22:
            state.bold = False
            state.dim = False
        elif code == 23:
            state.italic = False
        elif code == 24:
            state.underline = False
        elif code == 27:
            state.inverse = False
        elif code == 29:
            state.strike = False
        elif 30 <= code <= 37:
            state.fg = _ANSI_16[code - 30]
        elif code == 39:
            state.fg = None
        elif 90 <= code <= 97:
            state.fg = _ANSI_16[code - 90 + 8]
        elif 40 <= code <= 47:
            state.bg = _ANSI_16[code - 40]
        elif code == 49:
            state.bg = None
        elif 100 <= code <= 107:
            state.bg = _ANSI_16[code - 100 + 8]
        elif code in (38, 48) and i + 1 < n:
            is_fg = code == 38
            mode = params[i + 1]
            if mode == 5 and i + 2 < n:
                col = _color_256(params[i + 2])
                if is_fg:
                    state.fg = col
                else:
                    state.bg = col
                i += 2
            elif mode == 2 and i + 4 < n:
                r = max(0, min(255, params[i + 2]))
                g = max(0, min(255, params[i + 3]))
                b = max(0, min(255, params[i + 4]))
                col = "#{:02x}{:02x}{:02x}".format(r, g, b)
                if is_fg:
                    state.fg = col
                else:
                    state.bg = col
                i += 4
        i += 1


def _trim_trailing_blank_lines(raw_text: str) -> str:
    lines = raw_text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    # Remove trailing lines that contain only whitespace or escape codes.
    ansi_strip = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
    while lines and not ansi_strip.sub("", lines[-1]).strip():
        lines.pop()
    return "\n".join(lines)


def ansi_to_html(raw_text: str, redact: bool = True) -> str:
    """Convert raw tmux capture-pane -e output into safe styled HTML preserving layout."""
    if not raw_text:
        return ""
    text = _trim_trailing_blank_lines(raw_text)
    if redact:
        # Redact line-by-line while keeping ANSI escape codes intact.
        parts = _TOKEN_RE.split(text)
        out_parts: List[str] = []
        for idx, tok in enumerate(parts):
            if not tok:
                continue
            if idx % 2 == 1:
                out_parts.append(tok)
            else:
                out_parts.append(redact_secrets(tok))
        text = "".join(out_parts)

    state = _StyleState()
    span_open = False
    out: List[str] = []

    tokens = _TOKEN_RE.split(text)
    for idx, tok in enumerate(tokens):
        if not tok:
            continue
        if idx % 2 == 1:
            # SGR sequence ends with 'm'
            if tok.startswith("\x1b[") and tok.endswith("m"):
                params_str = tok[2:-1]
                prev_css = state.to_css() if not state.is_plain() else ""
                _apply_sgr(state, params_str)
                new_css = state.to_css() if not state.is_plain() else ""
                if new_css != prev_css:
                    if span_open:
                        out.append("</span>")
                        span_open = False
                    if new_css:
                        out.append('<span style="{}">'.format(new_css))
                        span_open = True
            # Non-SGR escape codes are safely ignored.
            continue

        # Plain text segment: escape HTML and preserve every space/newline verbatim.
        safe = html.escape(tok, quote=False)
        # Remove residual non-printable control chars except \n and \t.
        safe = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", safe)
        out.append(safe)

    if span_open:
        out.append("</span>")
    return "".join(out)
