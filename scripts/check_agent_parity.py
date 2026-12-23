#!/usr/bin/env python3
"""Verify parity between Hub modules (`ai_panel/`) and standalone `scripts/ai_panel_agent.py`.

Ensures `scripts/ai_panel_agent.py` stays in sync with `detector.py` (patterns &
interactive prompt parser) so Hub and remote nodes never silently drift.
"""

import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from ai_panel import detector, skills  # noqa: E402
from scripts import ai_panel_agent as agent  # noqa: E402


def main() -> int:
    errors = []

    hub_wait = {p.pattern for p in detector.WAITING_PATTERNS}
    ag_wait = {p.pattern for p in agent.WAITING_PATTERNS}
    missing_wait = sorted(hub_wait - ag_wait)
    if missing_wait:
        errors.append("Missing WAITING_PATTERNS in agent: {}".format(missing_wait))

    hub_info = {p.pattern for p in detector.INFO_OVERLAY_PATTERNS}
    ag_info = {p.pattern for p in agent.INFO_OVERLAY_PATTERNS}
    missing_info = sorted(hub_info - ag_info)
    if missing_info:
        errors.append("Missing INFO_OVERLAY_PATTERNS in agent: {}".format(missing_info))

    for tool, hub_cmds in skills.BUILTIN_COMMANDS.items():
        hub_set = {c["cmd"] for c in hub_cmds}
        ag_set = {c["cmd"] for c in agent.BUILTIN_CMDS.get(tool, [])}
        missing_cmds = sorted(hub_set - ag_set)
        if missing_cmds:
            errors.append("Missing BUILTIN_CMDS[{}] in agent: {}".format(tool, missing_cmds))

    samples = [
        "\n".join([
            "Summary line",
            "─" * 50,
            "  Ask · Question 1",
            "  Pick next step:",
            "    1. [ ] Option A",
            "    2. [✔] Option B",
            "  ❯    Submit",
            "  ↑/↓ to navigate · enter to confirm · esc to cancel",
        ]),
        "\n".join([
            "─" * 50,
            "  Select model",
            "    1. Model Alpha",
            "  ❯ 2. Model Beta",
            "  ↑/↓ to navigate · ←/→ to adjust effort · enter to confirm · esc to exit",
        ]),
        ">_ Session status\nContext window: [====    ] 40%\n←/→ tabs · esc close",
    ]
    for idx, sample in enumerate(samples):
        h = detector.parse_interactive_prompt(sample)
        a = agent.parse_interactive_prompt(sample)
        if h != a:
            errors.append("parse_interactive_prompt mismatch on sample {}: hub={} agent={}".format(idx, h, a))

    if errors:
        for e in errors:
            print("PARITY ERROR:", e, file=sys.stderr)
        return 1
    print("PARITY OK: agent v{} matches Hub detector patterns & parser".format(agent.AGENT_VERSION))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
