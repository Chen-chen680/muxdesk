"""tmux inspection, process tree scanning, safe text injection, and client helpers."""

import os
import subprocess
import time
import uuid
from typing import Dict, List, Optional, Tuple

_SEP = "<<<AIP>>>"


def _run(args: List[str], input_text: Optional[str] = None, timeout: float = 5.0) -> Tuple[int, str, str]:
    try:
        proc = subprocess.run(
            args,
            input=input_text,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
            errors="replace",
        )
        return proc.returncode, proc.stdout, proc.stderr
    except subprocess.TimeoutExpired:
        return 124, "", "timeout"
    except FileNotFoundError:
        return 127, "", "command not found: {}".format(args[0])


def list_panes() -> List[Dict[str, object]]:
    fmt = _SEP.join(
        [
            "#{pane_id}",
            "#{session_name}",
            "#{window_index}",
            "#{pane_index}",
            "#{pane_pid}",
            "#{pane_current_command}",
            "#{pane_current_path}",
            "#{pane_title}",
            "#{pane_dead}",
            "#{pane_activity}",
        ]
    )
    rc, out, _ = _run(["tmux", "list-panes", "-a", "-F", fmt])
    if rc != 0 or not out:
        return []
    panes: List[Dict[str, object]] = []
    for line in out.splitlines():
        parts = line.split(_SEP)
        if len(parts) < 9:
            continue
        pane_id, session, win_idx, pane_idx, pid_str, cmd, cwd, title, dead = parts[:9]
        act_str = parts[9] if len(parts) >= 10 else "0"
        try:
            win_i = int(win_idx)
        except ValueError:
            win_i = 0
        try:
            pane_i = int(pane_idx)
        except ValueError:
            pane_i = 0
        try:
            pid = int(pid_str)
        except ValueError:
            pid = 0
        try:
            act_ts = int(act_str)
        except ValueError:
            act_ts = 0
        panes.append(
            {
                "pane_id": pane_id,
                "session": session,
                "window_index": win_i,
                "pane_index": pane_i,
                "target": "{}:{}.{}".format(session, win_i, pane_i),
                "pane_pid": pid,
                "current_command": cmd,
                "cwd": cwd,
                "title": title,
                "dead": dead == "1",
                "activity": act_ts,
            }
        )
    return panes


def list_process_tree() -> Tuple[Dict[int, Tuple[str, str]], Dict[int, List[int]]]:
    """Return ({pid: (comm, args)}, {ppid: [child_pids]})."""
    rc, out, _ = _run(["ps", "-eo", "pid,ppid,comm,args"])
    procs: Dict[int, Tuple[str, str]] = {}
    children: Dict[int, List[int]] = {}
    if rc != 0 or not out:
        return procs, children
    for line in out.splitlines():
        s = line.strip()
        if not s:
            continue
        parts = s.split(None, 3)
        if len(parts) < 3:
            continue
        try:
            pid = int(parts[0])
            ppid = int(parts[1])
        except ValueError:
            continue
        comm = os.path.basename(parts[2])
        args = parts[3] if len(parts) > 3 else comm
        procs[pid] = (comm, args)
        children.setdefault(ppid, []).append(pid)
    return procs, children


def get_descendants(root_pid: int, procs: Dict[int, Tuple[str, str]], children: Dict[int, List[int]], max_depth: int = 5) -> List[Tuple[int, str, str]]:
    result: List[Tuple[int, str, str]] = []
    if root_pid <= 0:
        return result
    queue: List[Tuple[int, int]] = [(root_pid, 0)]
    seen = {root_pid}
    if root_pid in procs:
        c, a = procs[root_pid]
        result.append((root_pid, c, a))
    while queue:
        pid, depth = queue.pop(0)
        if depth >= max_depth:
            continue
        for cpid in children.get(pid, []):
            if cpid in seen:
                continue
            seen.add(cpid)
            if cpid in procs:
                c, a = procs[cpid]
                result.append((cpid, c, a))
            queue.append((cpid, depth + 1))
    return result


def capture_pane(target: str, lines: int = 120) -> Tuple[bool, str]:
    start = "-{}".format(max(10, int(lines)))
    rc, out, err = _run(["tmux", "capture-pane", "-p", "-J", "-t", target, "-S", start])
    if rc != 0:
        return False, err.strip() or "capture-pane failed"
    return True, out


def _parse_pane_meta(meta_str: str) -> Tuple[int, int, bool, bool, int]:
    width, height, hist = 0, 0, 0
    alt_on, mouse_on = False, False
    parts = meta_str.strip().split()
    if len(parts) >= 2:
        try:
            width, height = int(parts[0]), int(parts[1])
        except ValueError:
            pass
    if len(parts) >= 4:
        alt_on = parts[2] == "1"
        mouse_on = parts[3] == "1"
    if len(parts) >= 5:
        try:
            hist = int(parts[4])
        except ValueError:
            pass
    return width, height, alt_on, mouse_on, hist


def capture_pane_ansi(target: str, lines: int = 120) -> Tuple[bool, str, int, int, bool, bool, int]:
    """Capture pane WITH ANSI escape sequences and exact layout (no -J joining).

    Uses a single compound tmux invocation to halve subprocess fork overhead,
    falling back gracefully if older tmux output omits the metadata prefix.
    Returns (ok, raw_or_err, width, height, alternate_on, mouse_on, history_size).
    """
    start = "-{}".format(max(10, int(lines)))
    meta_marker = "__AIP_META__"
    meta_fmt = meta_marker + "#{pane_width} #{pane_height} #{alternate_on} #{mouse_any_flag} #{history_size}"
    rc, out, err = _run(
        [
            "tmux",
            "display-message", "-p", "-t", target, meta_fmt,
            ";",
            "capture-pane", "-e", "-p", "-t", target, "-S", start,
        ]
    )
    if rc == 0 and out.startswith(meta_marker):
        nl_idx = out.find("\n")
        if nl_idx >= 0:
            meta_line = out[len(meta_marker):nl_idx]
            body = out[nl_idx + 1:]
        else:
            meta_line = out[len(meta_marker):]
            body = ""
        width, height, alt_on, mouse_on, hist = _parse_pane_meta(meta_line)
        return True, body, width, height, alt_on, mouse_on, hist
    rc, out, err = _run(["tmux", "capture-pane", "-e", "-p", "-t", target, "-S", start])
    if rc != 0:
        return False, err.strip() or "capture-pane failed", 0, 0, False, False, 0
    rc_d, dim_out, _ = _run(
        [
            "tmux",
            "display-message",
            "-p",
            "-t",
            target,
            "#{pane_width} #{pane_height} #{alternate_on} #{mouse_any_flag} #{history_size}",
        ]
    )
    width, height, alt_on, mouse_on, hist = _parse_pane_meta(dim_out) if (rc_d == 0 and dim_out.strip()) else (0, 0, False, False, 0)
    return True, out, width, height, alt_on, mouse_on, hist


def send_text_safe(target: str, text: str, enter: bool = True) -> Tuple[bool, str]:
    """Inject text via tmux load-buffer + paste-buffer -d -p (safe for CJK/multiline)."""
    buf_name = "aipanel_{}".format(uuid.uuid4().hex[:10])
    rc, _, err = _run(["tmux", "load-buffer", "-b", buf_name, "-"], input_text=text)
    if rc != 0:
        return False, "load-buffer failed: {}".format(err.strip())

    # Try bracketed paste (-p) first; fall back without -p if rejected.
    rc, _, err = _run(["tmux", "paste-buffer", "-d", "-p", "-b", buf_name, "-t", target])
    if rc != 0:
        _run(["tmux", "load-buffer", "-b", buf_name, "-"], input_text=text)
        rc, _, err = _run(["tmux", "paste-buffer", "-d", "-b", buf_name, "-t", target])
        if rc != 0:
            _run(["tmux", "delete-buffer", "-b", buf_name])
            return False, "paste-buffer failed: {}".format(err.strip())

    if enter:
        time.sleep(0.15)
        rc, _, err = _run(["tmux", "send-keys", "-t", target, "Enter"])
        if rc != 0:
            return False, "send-keys Enter failed: {}".format(err.strip())
    return True, "ok"


def send_key(target: str, key: str) -> Tuple[bool, str]:
    if key.startswith("__HEX__:"):
        hex_bytes = [b for b in key[8:].split(",") if b]
        rc, _, err = _run(["tmux", "send-keys", "-t", target, "-H"] + hex_bytes)
    else:
        rc, _, err = _run(["tmux", "send-keys", "-t", target, key])
    if rc != 0:
        return False, err.strip() or "send-keys failed"
    return True, "ok"


def switch_client(target: str) -> Tuple[bool, str]:
    rc, _, err = _run(["tmux", "switch-client", "-t", target])
    if rc != 0:
        return False, err.strip() or "switch-client failed"
    return True, "ok"


def select_pane_and_window(target: str) -> Tuple[bool, str]:
    rc1, _, err1 = _run(["tmux", "switch-client", "-t", target])
    if rc1 != 0:
        return False, err1.strip() or "switch-client failed"
    _run(["tmux", "select-window", "-t", target])
    _run(["tmux", "select-pane", "-t", target])
    return True, "ok"


def display_message(message: str, display_ms: int = 4000, bell: bool = False) -> bool:
    rc, _, _ = _run(
        ["tmux", "display-message", "-d", str(max(1000, int(display_ms))), message]
    )
    if bell:
        try:
            with open("/dev/tty", "w", encoding="utf-8") as tty:
                tty.write("\a")
                tty.flush()
        except OSError:
            pass
    return rc == 0


def current_client_session() -> str:
    rc, out, _ = _run(["tmux", "display-message", "-p", "#{session_name}"])
    return out.strip() if rc == 0 else ""


def create_session(session_name: str, cwd: str = "", command_argv: Optional[List[str]] = None) -> Tuple[bool, str]:
    """Create a detached tmux session with validated name and optional startup command."""
    args = ["tmux", "new-session", "-d", "-s", session_name]
    if cwd:
        args.extend(["-c", cwd])
    if command_argv:
        args.extend(command_argv)
    rc, _, err = _run(args)
    if rc != 0:
        return False, err.strip() or "new-session failed"
    return True, "created session '{}'".format(session_name)


def rename_session(old_name: str, new_name: str) -> Tuple[bool, str]:
    rc, _, err = _run(["tmux", "rename-session", "-t", old_name, new_name])
    if rc != 0:
        return False, err.strip() or "rename-session failed"
    return True, "renamed '{}' -> '{}'".format(old_name, new_name)


def kill_session(session_name: str) -> Tuple[bool, str]:
    rc, _, err = _run(["tmux", "kill-session", "-t", session_name])
    if rc != 0:
        return False, err.strip() or "kill-session failed"
    return True, "killed session '{}'".format(session_name)


def new_window(
    session_name: str, window_name: str = "", cwd: str = "", command_argv: Optional[List[str]] = None
) -> Tuple[bool, str, str]:
    """Create a new tmux window (tab) inside an existing session. Returns (ok, msg, pane_id)."""
    args = ["tmux", "new-window", "-d", "-P", "-F", "#{pane_id}", "-t", session_name]
    if window_name:
        args.extend(["-n", window_name])
    if cwd:
        args.extend(["-c", cwd])
    if command_argv:
        args.extend(command_argv)
    rc, out, err = _run(args)
    if rc != 0:
        return False, err.strip() or "new-window failed", ""
    pane_id = out.strip()
    return True, "created window in '{}' ({})".format(session_name, pane_id), pane_id


def split_pane(
    target_pane: str, direction: str = "h", cwd: str = "", command_argv: Optional[List[str]] = None
) -> Tuple[bool, str, str]:
    """Split an existing pane horizontally (-h side-by-side) or vertically (-v top-bottom)."""
    flag = "-h" if direction == "h" else "-v"
    args = ["tmux", "split-window", flag, "-d", "-P", "-F", "#{pane_id}", "-t", target_pane]
    if cwd:
        args.extend(["-c", cwd])
    if command_argv:
        args.extend(command_argv)
    rc, out, err = _run(args)
    if rc != 0:
        return False, err.strip() or "split-window failed", ""
    pane_id = out.strip()
    return True, "split pane '{}' -> {}".format(target_pane, pane_id), pane_id


def kill_pane(target_pane: str) -> Tuple[bool, str]:
    rc, _, err = _run(["tmux", "kill-pane", "-t", target_pane])
    if rc != 0:
        return False, err.strip() or "kill-pane failed"
    return True, "closed pane '{}'".format(target_pane)


def zoom_pane(target_pane: str) -> Tuple[bool, str]:
    rc, _, err = _run(["tmux", "resize-pane", "-Z", "-t", target_pane])
    if rc != 0:
        return False, err.strip() or "resize-pane failed"
    return True, "toggled zoom on '{}'".format(target_pane)


def rename_window(target: str, new_name: str) -> Tuple[bool, str]:
    rc, _, err = _run(["tmux", "rename-window", "-t", target, new_name])
    if rc != 0:
        return False, err.strip() or "rename-window failed"
    return True, "renamed window -> '{}'".format(new_name)


def list_windows() -> List[Dict[str, object]]:
    fmt = _SEP.join(["#{session_name}", "#{window_index}", "#{window_name}", "#{window_panes}", "#{window_active}"])
    rc, out, _ = _run(["tmux", "list-windows", "-a", "-F", fmt])
    if rc != 0 or not out:
        return []
    items: List[Dict[str, object]] = []
    for line in out.splitlines():
        parts = line.split(_SEP)
        if len(parts) < 5:
            continue
        try:
            wi, wp = int(parts[1]), int(parts[3])
        except ValueError:
            wi, wp = 0, 1
        items.append({
            "session": parts[0],
            "window_index": wi,
            "window_name": parts[2],
            "window_panes": wp,
            "active": parts[4] == "1",
        })
    return items
