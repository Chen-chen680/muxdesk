"""Portable CLI metadata and input logic embedded verbatim in the standalone Agent."""

import time
import uuid


def inject_input(run, target, text, enter=True):
    buf_name = "aipanel_{}".format(uuid.uuid4().hex[:10])
    rc, _, err = run(["tmux", "load-buffer", "-b", buf_name, "-"], input_text=text)
    if rc != 0:
        return False, "load-buffer failed: {}".format(err.strip())

    # Try bracketed paste (-p) first; fall back without -p if rejected.
    rc, _, err = run(["tmux", "paste-buffer", "-d", "-p", "-b", buf_name, "-t", target])
    if rc != 0 and rc != 124 and any(hint in err.lower() for hint in ("unknown flag", "invalid option", "usage:")):
        rc, _, err = run(["tmux", "paste-buffer", "-d", "-b", buf_name, "-t", target])
    if rc != 0:
        run(["tmux", "delete-buffer", "-b", buf_name])
        return False, ("unknown: " if rc == 124 else "") + "paste-buffer failed: {}".format(err.strip())

    if enter:
        time.sleep(0.15)
        rc, _, err = run(["tmux", "send-keys", "-t", target, "Enter"])
        if rc != 0:
            return False, "unknown: send-keys Enter failed: {}".format(err.strip())
    return True, "ok"

# name -> (command aliases, process hints, structured conversation support)
CLI_PROFILES = {
    "claude": (("claude", "claude.exe", "claude-go", "ducc"), ("claude-code/bin/claude",), True),
    "codex": (("codex",), ("openai-codex-", "codex-code-mode"), True),
    "agy": (("agy",), ("antigravity-cli/agy",), True),
    "agent": (("cursor-agent", "agent"), ("cursor-agent/versions/",), False),
}


def identify_cli(command, title, processes):
    for comm, args in processes:
        cmd, line = (comm or "").lower(), (args or "").lower()
        # Native Claude launches a version-named executable. Match argv[0]
        # only, so a command merely mentioning the installation is not a CLI.
        executable = line.split(None, 1)[0] if line.strip() else ""
        if "/claude/versions/" in executable and executable.rsplit("/", 1)[-1].startswith(cmd) and cmd[:1].isdigit():
            return "claude"
        for name, (aliases, hints, _) in CLI_PROFILES.items():
            if cmd in aliases or any(hint in line for hint in hints):
                return name
    for name, (aliases, _, _) in CLI_PROFILES.items():
        if (command or "").lower() in aliases or (name == "claude" and "claude code" in (title or "").lower()):
            return name
    return None


def supports_transcript(tool):
    return tool in CLI_PROFILES and CLI_PROFILES[tool][2]


def capture_batches(run, panes, lines, single, join=False, batch_size=10, stats=None):
    """Frame each capture with a fresh nonce and verify the scanned instance.

    Only use multi-command tmux on native pane handles. If a pane exits and
    cancels the command chain, isolate the fault by splitting that batch.
    Never assign an incomplete stream to a pane or amplify a timeout.
    """
    results = {}
    size = min(max(int(batch_size), 1), 32)
    counters = stats if stats is not None else {}
    counters.update(commands=0, failures=0, splits=0)
    native = []

    def collect(group):
        token = "muxdesk_" + uuid.uuid4().hex + "_"
        cmd = ["tmux"]
        for p in group:
            pid = p["pane_id"]
            if len(cmd) > 1:
                cmd.append(";")
            cmd.extend(["capture-pane", "-p"])
            if join:
                cmd.append("-J")
            cmd.extend(["-t", pid, "-S", "-" + str(max(10, int(lines))),
                        ";", "display-message", "-p", "-t", pid,
                        token + "#{pane_id}:#{pid}:#{session_created}:#{pane_pid}:#{pane_current_command}"])
        counters["commands"] += 1
        rc, output, _ = run(cmd)
        if rc:
            if rc != 124 and len(group) > 1:
                counters["splits"] += 1
                mid = len(group) // 2
                collect(group[:mid])
                collect(group[mid:])
            return
        frames = output.split(token)
        if len(frames) != len(group) + 1:
            return
        raw = frames[0]
        verified = {}
        for pane, frame in zip(group, frames[1:]):
            header, newline, rest = frame.partition("\n")
            pid = pane["pane_id"]
            if not newline or not header.startswith(pid + ":"):
                return
            if header == pid + ":" + pane["instance"]:
                verified[pid] = (True, raw)
            raw = rest
        if not raw:
            results.update(verified)

    for pane in panes:
        pid = pane["pane_id"]
        if (size > 1 and pid.startswith("%") and pid[1:].isdigit()
                and str(pane.get("instance") or "").count(":") >= 3):
            native.append(pane)
        else:
            counters["commands"] += 1
            results[pid] = single(pid, lines)
    for start in range(0, len(native), size):
        collect(native[start:start + size])
    for pane in panes:
        ok, _ = results.setdefault(pane["pane_id"], (False, "incomplete capture or changed pane"))
        counters["failures"] += int(not ok)
    return results


def tail_signature(lines, result):
    import hashlib
    fields = ("pane_width", "pane_height", "alternate_on", "mouse_on", "history_size",
              "scrolled_hint", "text", "raw_ansi", "html")
    state = [int(lines)] + [result.get(k) for k in fields]
    return hashlib.sha1(repr(state).encode("utf-8", errors="replace")).hexdigest()[:16]


def trim_transcript_cache(cache, max_entries):
    """Bound the larger history snapshots independently of short legacy reads."""
    history_keys = [key for key in cache if key[2] > 200]
    for key in history_keys[:-8]:
        del cache[key]
    while len(cache) > max_entries:
        cache.popitem(last=False)


def transcript_rows(messages, source):
    """Identify normalized rows before slicing pages. Timestamps may repeat."""
    import hashlib
    counts = {}
    for row in messages:
        identity = (source, row.get("role"), row.get("ts") or row.get("text", ""))
        token = hashlib.blake2s(repr(identity).encode("utf-8", "replace"), digest_size=12).hexdigest()
        counts[token] = counts.get(token, 0) + 1
        row["mid"] = token + "-" + str(counts[token])
    return messages[-1000:]


def transcript_page(data, size, before="", anchor=""):
    """Page backwards relative to a message, even if new answers arrived."""
    if not data.get("available") or data.get("unchanged") or not data.get("ok"):
        return data
    rows = data.get("messages") or []
    size = min(80, max(1, int(size)))
    end = len(rows)
    if before:
        end = next((i for i, m in enumerate(rows) if m["mid"] == before), -1)
        if end < 0:
            return dict(ok=False, cursor_expired=True, error="历史记录已变化，请刷新会话")
    start = max(0, end - size)
    if anchor and not before:
        # A return to an older unread message or saved paragraph can include
        # intervening rows. Normal first loads remain limited to one page.
        start = next((i for i in range(start) if rows[i]["mid"] == anchor), start)
    return dict(data, messages=rows[start:end], message_count=len(rows), paged=True,
                before=rows[start]["mid"] if start and start < end else "")
