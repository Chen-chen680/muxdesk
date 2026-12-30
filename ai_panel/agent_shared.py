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


EFFORT_LEVELS = ("low", "medium", "high", "xhigh", "max", "ultra", "persistent")


# name -> (command aliases, process hints, structured conversation support)
CLI_PROFILES = {
    "claude": (("claude", "claude.exe", "claude-go", "ducc"), ("claude-code/bin/claude",), True),
    "codex": (("codex",), ("openai-codex-", "codex-code-mode"), True),
    "agy": (("agy",), ("antigravity-cli/agy",), True),
    "agent": (("cursor-agent", "agent"), ("cursor-agent/versions/",), False),
}


# Both the browser and standalone agent use these routes. A variant is a real
# model ID from the CLI, never a guessed suffix or an index into a terminal menu.
HARNESS_CONTROLS = {
    "claude": {"name": "Claude Code", "effort": "direct", "side": "/btw"},
    "codex": {"name": "Codex", "effort": "reasoning", "side": "/side"},
    "agy": {"name": "Antigravity", "effort": "model_suffix", "side": "/btw"},
    "agent": {"name": "Cursor Agent", "effort": "model_suffix", "side": ""},
}


def harness_key(tool):
    key = (tool or "").strip().lower()
    return next((name for name, spec in CLI_PROFILES.items() if key in spec[0]), key)


def valid_model_id(value):
    import re
    mid = str(value or "").strip()
    if not mid:
        return False, "请输入模型名称"
    if not re.fullmatch(r"[A-Za-z0-9_.\-/: \u4e00-\u9fff\u3000-\u303f\uff00-\uffef]{1,80}", mid):
        return False, "模型名称包含非法字符"
    return True, mid


def model_command(tool, cmd, args, catalog):
    """Resolve a single CLI command. Only variant lookups require model discovery."""
    mode = HARNESS_CONTROLS.get(harness_key(tool), {}).get("effort")
    text = "/model"
    if cmd == "switch_model":
        valid, mid = valid_model_id(args.get("model"))
        if not valid:
            return False, mid
        if mode == "reasoning" and (" " in mid or mid.startswith("-")):
            return False, "请输入有效的 Codex 模型 ID"
        text += " " + mid
        if "effort" not in args:
            return True, text
        if mode != "reasoning":
            return False, "请从列表中选择模型变体，或单独设置强度"
    elif cmd != "switch_effort":
        return False, "不支持的模型操作"
    level = str(args.get("effort") or "").strip().lower()
    if mode == "reasoning" and level in EFFORT_LEVELS:
        return True, text + " --reasoning=" + level
    if mode == "direct" and level in ("low", "medium", "high", "xhigh", "max"):
        return True, "/effort " + level
    if mode == "model_suffix" and level in ("minimal",) + EFFORT_LEVELS:
        data = catalog()
        _, variants = model_variants(data.get("current_model") or "", data.get("models") or [])
        valid, mid = valid_model_id(variants.get(level))
        if valid:
            return True, "/model " + mid
        return False, "该模型未提供此档位，请在模型面板选择可用变体"
    return False, "当前工具不支持该推理强度"


def live_codex_choice(tail):
    """The rollout describes the last turn, while a model change happens between turns."""
    import re
    for line in reversed((tail or "").splitlines()[-16:]):
        match = re.match(r"^\s*• Model changed to ([\w./:-]+) ([a-z]+)(?: for this session only)?\s*$", line)
        if match and match.group(2) in EFFORT_LEVELS:
            return match.groups()
    return None


_cursor_models = (0, [])


def cursor_models(run):
    """Cursor prints one slug - label per line, surrounded by a header and usage tips."""
    import re
    global _cursor_models
    until, cached = _cursor_models
    if time.monotonic() < until:
        return cached
    rc, output, _ = run(["cursor-agent", "--list-models"], timeout=6)
    if rc == 127:
        rc, output, _ = run(["agent", "--list-models"], timeout=6)
    parsed = []
    if not rc:
        for line in output.splitlines():
            match = re.fullmatch(r"([a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,79}) - (.{1,160})", line.strip())
            if match:
                parsed.append(match.groups())
    _cursor_models = (time.monotonic() + (300 if parsed else 15), parsed)
    return parsed


def model_variants(current, models):
    """Only offer levels found in the same family, preserving flags such as -fast."""
    import re
    def split(mid):
        match = re.fullmatch(r"(.+)-(minimal|low|medium|high|xhigh|max|ultra)(-fast)?", mid.lower())
        if not match:
            return mid.lower(), ""
        return match.group(1) + (match.group(3) or ""), match.group(2)
    family, level = split(current)
    variants = {}
    for model in models:
        base, effort = split(model["id"])
        if effort and base == family:
            variants[effort] = model["id"]
    return level, {key: variants[key] for key in ("minimal",) + EFFORT_LEVELS if key in variants}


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
