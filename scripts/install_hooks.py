#!/usr/bin/env python3
"""Optional, idempotent, backup-first hook & tmux installer for ai-panel.

Default mode is --dry-run (prints exact changes without modifying any files).
Pass --apply to write changes after creating a timestamped backup.
"""

import argparse
import json
import os
import shutil
import sys
import time
from typing import Any, Dict, List

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AI_PANEL_BIN = os.path.join(PROJECT_ROOT, "bin", "ai-panel")
TMUX_START = "# >>> ai-panel >>>"
TMUX_END = "# <<< ai-panel <<<"


def _backup(path: str) -> str:
    ts = time.strftime("%Y%m%d_%H%M%S")
    dst = "{}.bak.{}".format(path, ts)
    shutil.copy2(path, dst)
    return dst


def build_tmux_snippet() -> str:
    return (
        "\n{start}\n"
        "# Status-line summary badge (refresh every 5s)\n"
        "set -g status-interval 5\n"
        "set -ga status-right ' #({bin} badge) '\n"
        "# Popup dashboard: Prefix + a\n"
        "bind-key a display-popup -E -w 90% -h 80% '{bin} dashboard'\n"
        "{end}\n"
    ).format(start=TMUX_START, end=TMUX_END, bin=AI_PANEL_BIN)


def install_tmux(path: str, apply: bool) -> str:
    existing = ""
    if os.path.isfile(path):
        with open(path, "r", encoding="utf-8") as f:
            existing = f.read()
    if TMUX_START in existing and TMUX_END in existing:
        return "[tmux] already installed in {}".format(path)
    snippet = build_tmux_snippet()
    if not apply:
        return "[tmux DRY-RUN] would append to {}:\n{}".format(path, snippet)
    if os.path.isfile(path):
        bak = _backup(path)
    else:
        bak = "(new file)"
    with open(path, "a", encoding="utf-8") as f:
        f.write(snippet)
    return "[tmux APPLIED] updated {} (backup: {}); run: tmux source-file {}".format(path, bak, path)


def merge_claude_hooks(data: Dict[str, Any]) -> Dict[str, Any]:
    out = json.loads(json.dumps(data))
    hooks = out.setdefault("hooks", {})
    events = ["UserPromptSubmit", "Stop", "Notification"]
    for ev in events:
        cmd_str = "{} hook --tool claude --event {}".format(AI_PANEL_BIN, ev)
        entries: List[Dict[str, Any]] = hooks.setdefault(ev, [])
        already = False
        for entry in entries:
            for h in entry.get("hooks", []):
                if AI_PANEL_BIN in str(h.get("command", "")) and "--event {}".format(ev) in str(h.get("command", "")):
                    already = True
                    break
        if not already:
            entries.append(
                {
                    "matcher": "",
                    "hooks": [
                        {
                            "type": "command",
                            "command": cmd_str,
                            "timeout": 5,
                        }
                    ],
                }
            )
    return out


def install_claude(path: str, apply: bool) -> str:
    data: Dict[str, Any] = {}
    if os.path.isfile(path):
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    merged = merge_claude_hooks(data)
    if merged == data:
        return "[claude] hooks already present in {}".format(path)
    if not apply:
        preview = {k: merged["hooks"][k] for k in ("UserPromptSubmit", "Stop", "Notification")}
        return "[claude DRY-RUN] would merge into {} (preserving existing hooks like SessionStart):\n{}".format(
            path, json.dumps(preview, ensure_ascii=False, indent=2)
        )
    bak = _backup(path) if os.path.isfile(path) else "(new file)"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(merged, f, ensure_ascii=False, indent=2)
        f.write("\n")
    return "[claude APPLIED] updated {} (backup: {})".format(path, bak)


def install_codex(path: str, apply: bool) -> str:
    existing = ""
    if os.path.isfile(path):
        with open(path, "r", encoding="utf-8") as f:
            existing = f.read()
    line = 'notify = ["{}", "hook", "--tool", "codex", "--event", "Stop"]'.format(AI_PANEL_BIN)
    if line in existing:
        return "[codex] notify hook already present in {}".format(path)
    for raw_ln in existing.splitlines():
        if raw_ln.strip().startswith("notify") and "=" in raw_ln:
            return (
                "[codex SKIP] {} already defines a custom 'notify' line; please merge manually:\n  {}"
            ).format(path, line)
    if not apply:
        return "[codex DRY-RUN] would insert top-level notify into {}:\n  {}".format(path, line)
    bak = _backup(path) if os.path.isfile(path) else "(new file)"
    # Insert notify before the first [section] header so it stays top-level in TOML.
    lines = existing.splitlines(keepends=True)
    insert_idx = len(lines)
    for i, ln in enumerate(lines):
        if ln.lstrip().startswith("["):
            insert_idx = i
            break
    new_lines = lines[:insert_idx] + [line + "\n"] + lines[insert_idx:]
    with open(path, "w", encoding="utf-8") as f:
        f.writelines(new_lines)
    return "[codex APPLIED] updated {} (backup: {})".format(path, bak)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Safe incremental installer for ai-panel hooks & tmux integration")
    parser.add_argument("--apply", action="store_true", help="Write changes (default is dry-run)")
    parser.add_argument("--tmux", action="store_true", help="Configure ~/.tmux.conf badge & popup hotkey")
    parser.add_argument("--claude", action="store_true", help="Merge hooks into ~/.claude/settings.json")
    parser.add_argument("--codex", action="store_true", help="Add notify hook into ~/.codex/config.toml")
    parser.add_argument("--all", action="store_true", help="Select tmux + claude + codex")
    parser.add_argument("--tmux-conf", default=os.path.expanduser("~/.tmux.conf"))
    parser.add_argument("--claude-settings", default=os.path.expanduser("~/.claude/settings.json"))
    parser.add_argument("--codex-config", default=os.path.expanduser("~/.codex/config.toml"))
    args = parser.parse_args(argv)

    do_tmux = args.all or args.tmux
    do_claude = args.all or args.claude
    do_codex = args.all or args.codex
    if not (do_tmux or do_claude or do_codex):
        do_tmux = do_claude = do_codex = True

    if do_tmux:
        print(install_tmux(args.tmux_conf, apply=args.apply))
    if do_claude:
        print(install_claude(args.claude_settings, apply=args.apply))
    if do_codex:
        print(install_codex(args.codex_config, apply=args.apply))
    if not args.apply:
        print("\n(Dry-run only. Re-run with --apply to write changes with automatic backups.)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
