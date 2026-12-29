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
