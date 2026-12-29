#!/usr/bin/env python3
"""Check or report drift in shared constant tables between Hub (`ai_panel/`) and `scripts/ai_panel_agent.py`.

Usage:
  python3 scripts/sync_agent_shared.py --check
"""

import ast
from pathlib import Path
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from ai_panel import detector, sanitizer, skills, transcript  # noqa: E402
from scripts import ai_panel_agent as agent  # noqa: E402


def _compare_list(label, hub_items, ag_items, errors):
    hs, ags = set(hub_items), set(ag_items)
    if hs != ags:
        errors.append("{}: hub_only={} agent_only={}".format(label, sorted(hs - ags), sorted(ags - hs)))


def main() -> int:
    errors = []
    root = Path(ROOT)
    shared = (root / "ai_panel/agent_shared.py").read_text(encoding="utf-8")
    target = root / "scripts/ai_panel_agent.py"
    source = target.read_text(encoding="utf-8")
    start = source.index("# BEGIN GENERATED INPUT") + len("# BEGIN GENERATED INPUT")
    end = source.index("# END GENERATED INPUT", start)
    expected = source[:start] + "\n" + shared[shared.index("def inject_input("):] + source[end:]
    # The remote script must remain runnable with no ai_panel installation.
    recall = (root / "ai_panel/memory_recall.py").read_text(encoding="utf-8")
    mcp = (root / "ai_panel/memory_mcp.py").read_text(encoding="utf-8")
    shared_memory = ("from typing import Any, Callable, Dict, List, Optional, TextIO, Tuple\n"
                     "from urllib.parse import urlparse\n\n" + recall[recall.index("VALID_SCOPES ="):]
                     + "\n\n" + mcp[mcp.index("DEFAULT_PROTOCOL_VERSION ="):])
    start = expected.index("# BEGIN GENERATED MEMORY") + len("# BEGIN GENERATED MEMORY")
    end = expected.index("# END GENERATED MEMORY", start)
    expected = expected[:start] + "\n" + shared_memory + expected[end:]
    if source != expected:
        if "--write" in sys.argv:
            target.write_text(expected, encoding="utf-8")
        else:
            errors.append("Agent shared code drift: run python3 scripts/sync_agent_shared.py --write")

    _compare_list(
        "WAITING_PATTERNS",
        [p.pattern for p in detector.WAITING_PATTERNS],
        [p.pattern for p in agent.WAITING_PATTERNS],
        errors,
    )
    _compare_list(
        "INFO_OVERLAY_PATTERNS",
        [p.pattern for p in detector.INFO_OVERLAY_PATTERNS],
        [p.pattern for p in agent.INFO_OVERLAY_PATTERNS],
        errors,
    )
    _compare_list(
        "_INJECTED_USER_PREFIXES",
        transcript._INJECTED_USER_PREFIXES,
        agent._INJECTED_PREFIXES,
        errors,
    )
    _compare_list(
        "SECRET_PATTERNS",
        [spec[0] for spec in sanitizer.SECRET_PATTERN_SPECS],
        [p.pattern for p, _ in agent.SECRET_PATTERNS],
        errors,
    )

    for tool, cmds in skills.BUILTIN_COMMANDS.items():
        hub_tbl = {c["cmd"]: (c.get("cat", ""), c.get("mode", "")) for c in cmds}
        ag_tbl = {c["cmd"]: (c.get("cat", ""), c.get("mode", "")) for c in agent.BUILTIN_CMDS.get(tool, [])}
        if hub_tbl != ag_tbl:
            diff_keys = sorted(set(hub_tbl.keys()) ^ set(ag_tbl.keys()))
            mode_diffs = sorted(k for k in (set(hub_tbl.keys()) & set(ag_tbl.keys())) if hub_tbl[k] != ag_tbl[k])
            errors.append("BUILTIN_CMDS[{}]: keys_diff={} meta_diff={}".format(tool, diff_keys, mode_diffs))

    # Sanity-parse agent file syntax as AST so CI guarantees standalone script compiles cleanly.
    ag_path = os.path.join(ROOT, "scripts", "ai_panel_agent.py")
    with open(ag_path, "r", encoding="utf-8") as f:
        ast.parse(f.read(), filename=ag_path)

    if errors:
        for e in errors:
            print("SYNC ERROR:", e, file=sys.stderr)
        return 1
    print("SHARED SYNC OK: Hub and standalone agent v{} match across patterns, prefixes, and command metadata".format(agent.AGENT_VERSION))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
