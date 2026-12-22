"""Zero-dependency ANSI/termios interactive TUI dashboard for ai-panel."""

import os
import select
import shutil
import sys
import termios
import time
import tty
from typing import Any, Dict, List, Tuple

from . import tmux_ctl
from .config import get_db_path, load_config
from .daemon import call_daemon, is_daemon_running
from .notifier import format_duration
from .sanitizer import pad_width, truncate_width
from .store import StateStore

_PRIORITY = {
    "waiting_input": 0,
    "error": 1,
    "running": 2,
    "done": 3,
    "idle": 4,
    "exited": 5,
}

_STATUS_COLOR = {
    "waiting_input": "\x1b[1;33m",  # bold yellow
    "error": "\x1b[1;31m",          # bold red
    "running": "\x1b[1;36m",        # bold cyan
    "done": "\x1b[1;32m",           # bold green
    "idle": "\x1b[0;37m",           # dim white
    "exited": "\x1b[2;37m",         # faint
}

_STATUS_ICON = {
    "waiting_input": "⏳WAIT",
    "error": "✗ ERR ",
    "running": "▶ RUN ",
    "done": "✓ DONE",
    "idle": "○ IDLE",
    "exited": "■ EXIT",
}

_FILTERS = ["all", "attention", "running", "claude", "codex", "agy", "agent"]


def _read_key(timeout: float = 0.5) -> str:
    fd = sys.stdin.fileno()
    r, _, _ = select.select([fd], [], [], timeout)
    if not r:
        return ""
    ch = os.read(fd, 1)
    if not ch:
        return ""
    if ch == b"\x1b":
        # Check for arrow key escape sequence.
        r2, _, _ = select.select([fd], [], [], 0.03)
        if not r2:
            return "ESC"
        seq = ch + os.read(fd, 8)
        if seq.startswith(b"\x1b[A"):
            return "UP"
        if seq.startswith(b"\x1b[B"):
            return "DOWN"
        if seq.startswith(b"\x1b[5~"):
            return "PGUP"
        if seq.startswith(b"\x1b[6~"):
            return "PGDN"
        return "ESC"
    if ch in (b"\r", b"\n"):
        return "ENTER"
    if ch == b"\x03":
        return "CTRL_C"
    return ch.decode("utf-8", errors="ignore")


def _prompt_line(label: str, cols: int) -> str:
    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    try:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)
        # Switch back to canonical cooked mode for full UTF-8/IME line editing.
        cooked = termios.tcgetattr(fd)
        cooked[3] |= termios.ECHO | termios.ICANON
        termios.tcsetattr(fd, termios.TCSADRAIN, cooked)
        sys.stdout.write("\x1b[?25h\x1b[2K\r" + truncate_width(label, max(10, cols - 4)))
        sys.stdout.flush()
        line = sys.stdin.readline()
        return line.strip()
    except (KeyboardInterrupt, EOFError):
        return ""
    finally:
        tty.setraw(fd)
        sys.stdout.write("\x1b[?25l")
        sys.stdout.flush()


class DashboardApp:
    def __init__(self, config_path: str = ""):
        self.config_path = config_path
        self.cfg = load_config(config_path)
        self.selected = 0
        self.scroll = 0
        self.filter_idx = 0
        self.status_msg = ""
        self.status_msg_until = 0.0
        self.panes: List[Dict[str, Any]] = []
        self.counts: Dict[str, int] = {}
        self.daemon_up = False
        self.last_refresh = 0.0

    def _set_msg(self, msg: str, ttl: float = 3.0) -> None:
        self.status_msg = msg
        self.status_msg_until = time.time() + ttl

    def _refresh(self) -> None:
        resp = call_daemon(self.cfg, "list", {}, source="tui")
        if resp and resp.get("ok"):
            self.daemon_up = True
            raw_panes = list(resp.get("panes") or [])
            self.counts = dict(resp.get("counts") or {})
        else:
            self.daemon_up = is_daemon_running()
            store = StateStore(get_db_path())
            try:
                raw_panes = store.list_panes(include_dead=False)
                for p in raw_panes:
                    p["muted"] = store.is_muted(p["session"], p["pane_id"])
                self.counts = store.status_counts()
            finally:
                store.close()

        flt = _FILTERS[self.filter_idx]
        if flt == "attention":
            filtered = [p for p in raw_panes if p.get("status") in ("waiting_input", "error", "done")]
        elif flt == "running":
            filtered = [p for p in raw_panes if p.get("status") == "running"]
        elif flt in ("claude", "codex", "agy", "agent"):
            filtered = [p for p in raw_panes if p.get("tool") == flt]
        else:
            filtered = raw_panes

        filtered.sort(
            key=lambda p: (
                _PRIORITY.get(str(p.get("status", "idle")), 9),
                str(p.get("session", "")),
                str(p.get("pane_id", "")),
            )
        )
        self.panes = filtered
        if self.selected >= len(self.panes):
            self.selected = max(0, len(self.panes) - 1)
        self.last_refresh = time.time()

    def _action_rpc(self, cmd: str, args: Dict[str, Any]) -> Tuple[bool, str]:
        resp = call_daemon(self.cfg, cmd, args, source="tui")
        if not resp:
            return False, "daemon not running (run: ai-panel start)"
        if resp.get("ok"):
            return True, str(resp.get("message") or "ok")
        return False, str(resp.get("error") or "failed")

    def _render(self) -> None:
        size = shutil.get_terminal_size((100, 30))
        cols, rows = max(60, size.columns), max(16, size.lines)
        now = time.time()

        out: List[str] = ["\x1b[H"]
        daemon_tag = "\x1b[32mON\x1b[0m" if self.daemon_up else "\x1b[31mOFF\x1b[0m"
        flt = _FILTERS[self.filter_idx]
        summary = "⏳{}  ▶{}  ✓{}  ✗{}  ○{}".format(
            self.counts.get("waiting_input", 0),
            self.counts.get("running", 0),
            self.counts.get("done", 0),
            self.counts.get("error", 0),
            self.counts.get("idle", 0),
        )
        header = "\x1b[1;37;44m" + pad_width(
            " ai-panel  |  {}  |  filter: {}  |  total: {}".format(summary, flt, len(self.panes)),
            max(10, cols - 12),
        ) + " daemon:" + daemon_tag + " \x1b[0m\x1b[K"
        out.append(header)

        col_hdr = "\x1b[1;37m" + (
            " "
            + pad_width("STATE", 8)
            + " "
            + pad_width("TOOL", 7)
            + " "
            + pad_width("SESSION", 18)
            + " "
            + pad_width("AGE", 7)
            + " "
            + pad_width("M", 2)
            + " "
            + pad_width("TITLE / LAST", max(10, cols - 48))
        ) + "\x1b[0m\x1b[K"
        out.append(col_hdr)
        out.append("\x1b[2m" + ("─" * cols) + "\x1b[0m\x1b[K")

        preview_height = max(5, min(10, rows // 3))
        table_height = max(4, rows - 6 - preview_height)

        if self.selected < self.scroll:
            self.scroll = self.selected
        elif self.selected >= self.scroll + table_height:
            self.scroll = self.selected - table_height + 1

        visible = self.panes[self.scroll : self.scroll + table_height]
        if not visible:
            out.append("\x1b[2m  (no matching AI CLI sessions — run 'ai-panel start' to scan)\x1b[0m\x1b[K")
            for _ in range(table_height - 1):
                out.append("\x1b[K")
        else:
            for idx_off, p in enumerate(visible):
                idx = self.scroll + idx_off
                st = str(p.get("status", "idle"))
                color = _STATUS_COLOR.get(st, "")
                icon = _STATUS_ICON.get(st, st[:6])
                age = format_duration(now - float(p.get("status_since") or now))
                mute_flag = "M" if p.get("muted") else " "
                title = (p.get("title") or "").strip() or (p.get("last_summary") or "").splitlines()[-1:] or ""
                if isinstance(title, list):
                    title = title[0] if title else ""
                is_sel = idx == self.selected
                bg = "\x1b[7m" if is_sel else ""
                marker = ">" if is_sel else " "
                line = (
                    bg
                    + marker
                    + color
                    + pad_width(icon, 8)
                    + "\x1b[0m"
                    + bg
                    + " "
                    + pad_width(str(p.get("tool", "?")), 7)
                    + " "
                    + pad_width(str(p.get("session", "?")), 18)
                    + " "
                    + pad_width(age, 7)
                    + " "
                    + pad_width(mute_flag, 2)
                    + " "
                    + pad_width(str(title), max(10, cols - 48))
                    + "\x1b[0m\x1b[K"
                )
                out.append(line)
            for _ in range(table_height - len(visible)):
                out.append("\x1b[K")

        out.append("\x1b[2m" + ("─" * cols) + "\x1b[0m\x1b[K")

        # Preview area
        if self.panes:
            sel = self.panes[self.selected]
            prev_hdr = "\x1b[1;36mPreview: {} ({}) [{}]  pane={}\x1b[0m\x1b[K".format(
                sel.get("session", "?"),
                sel.get("tool", "?"),
                sel.get("status", "?"),
                sel.get("target", "?"),
            )
            out.append(prev_hdr)
            raw_sum = str(sel.get("last_summary") or "").splitlines()
            tail_lines = raw_sum[-(preview_height - 1) :] if raw_sum else ["(no output captured yet)"]
            for ln in tail_lines:
                out.append("  " + truncate_width(ln, max(10, cols - 3)) + "\x1b[K")
            for _ in range((preview_height - 1) - len(tail_lines)):
                out.append("\x1b[K")
        else:
            for _ in range(preview_height):
                out.append("\x1b[K")

        # Footer / status bar
        help_bar = "j/k:move  Enter:jump  s:send  y/n:approve  c:Ctrl-C  m:mute  f:filter  r:refresh  q:quit"
        if self.status_msg and time.time() < self.status_msg_until:
            footer = "\x1b[1;30;43m" + pad_width(" " + self.status_msg, cols) + "\x1b[0m\x1b[K"
        else:
            footer = "\x1b[7m" + pad_width(" " + help_bar, cols) + "\x1b[0m\x1b[K"
        out.append(footer)

        sys.stdout.write("\n".join(out))
        sys.stdout.flush()

    def run(self) -> int:
        if not sys.stdin.isatty():
            print("ai-panel dashboard requires an interactive TTY.", file=sys.stderr)
            return 1
        fd = sys.stdin.fileno()
        old_settings = termios.tcgetattr(fd)
        self._refresh()
        sys.stdout.write("\x1b[?1049h\x1b[?25l\x1b[2J")
        sys.stdout.flush()
        try:
            tty.setraw(fd)
            while True:
                if time.time() - self.last_refresh >= 1.5:
                    self._refresh()
                self._render()
                key = _read_key(timeout=0.5)
                if not key:
                    continue
                if key in ("q", "ESC", "CTRL_C"):
                    return 0
                if key in ("j", "DOWN"):
                    if self.panes:
                        self.selected = min(len(self.panes) - 1, self.selected + 1)
                elif key in ("k", "UP"):
                    if self.panes:
                        self.selected = max(0, self.selected - 1)
                elif key == "PGDN":
                    if self.panes:
                        self.selected = min(len(self.panes) - 1, self.selected + 8)
                elif key == "PGUP":
                    if self.panes:
                        self.selected = max(0, self.selected - 8)
                elif key == "f":
                    self.filter_idx = (self.filter_idx + 1) % len(_FILTERS)
                    self.selected = 0
                    self.scroll = 0
                    self._refresh()
                    self._set_msg("filter -> {}".format(_FILTERS[self.filter_idx]))
                elif key == "r":
                    self._refresh()
                    self._set_msg("refreshed")
                elif key == "ENTER" and self.panes:
                    sel = self.panes[self.selected]
                    target = str(sel.get("target") or sel.get("session") or sel.get("pane_id"))
                    ok, msg = tmux_ctl.select_pane_and_window(target)
                    if ok:
                        return 0
                    self._set_msg("jump failed: {}".format(msg))
                elif key == "y" and self.panes:
                    sel = self.panes[self.selected]
                    ok, msg = self._action_rpc("approve", {"target": sel["pane_id"], "decision": "y"})
                    self._set_msg(msg)
                    self._refresh()
                elif key == "n" and self.panes:
                    sel = self.panes[self.selected]
                    ok, msg = self._action_rpc("approve", {"target": sel["pane_id"], "decision": "n"})
                    self._set_msg(msg)
                    self._refresh()
                elif key == "c" and self.panes:
                    sel = self.panes[self.selected]
                    ok, msg = self._action_rpc("cancel", {"target": sel["pane_id"]})
                    self._set_msg(msg)
                    self._refresh()
                elif key == "m" and self.panes:
                    sel = self.panes[self.selected]
                    cmd = "unmute" if sel.get("muted") else "mute"
                    ok, msg = self._action_rpc(cmd, {"target": sel["session"]})
                    self._set_msg(msg)
                    self._refresh()
                elif key == "s" and self.panes:
                    sel = self.panes[self.selected]
                    cols = max(60, shutil.get_terminal_size((100, 30)).columns)
                    sys.stdout.write("\x1b[{};1H".format(shutil.get_terminal_size((100, 30)).lines))
                    text = _prompt_line("send to {} > ".format(sel["session"]), cols)
                    if text:
                        ok, msg = self._action_rpc("send", {"target": sel["pane_id"], "text": text})
                        self._set_msg(msg)
                        self._refresh()
                    else:
                        self._set_msg("send cancelled")
        finally:
            termios.tcsetattr(fd, termios.TCSADRAIN, old_settings)
            sys.stdout.write("\x1b[?25h\x1b[?1049l")
            sys.stdout.flush()


def run_dashboard(config_path: str = "") -> int:
    app = DashboardApp(config_path=config_path)
    return app.run()
