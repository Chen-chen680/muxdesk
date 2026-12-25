#!/usr/bin/env python3
"""Verify parity between Hub modules (`ai_panel/`) and standalone `scripts/ai_panel_agent.py`.

Ensures `scripts/ai_panel_agent.py` stays in sync with `detector.py` (patterns &
interactive prompt parser) so Hub and remote nodes never silently drift.
"""

import os
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from ai_panel import detector, fs_browser, sanitizer, skills, transcript  # noqa: E402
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
        "\n".join([
            "Output line",
            "─" * 50,
            "  We're changing auto mode billing behavior.",
            "  Enter to continue · Esc to cancel",
        ]),
        "\n".join([
            "● Working...",
            "─" * 50,
            "  Which approach do you prefer?",
            "  ❯ 1. Option Alpha",
            "       Fast and clean",
            "    2. Option Beta",
            "       More thorough",
            "─" * 50,
            "    Chat about this",
            "  ↑/↓ to navigate · enter to select · esc to cancel",
        ]),
        "\n".join([
            "btw · What file handles routing?",
            "ai_panel/router.py handles all command routing.",
            "Press Space, Enter, or Esc to dismiss",
        ]),
    ]
    for idx, sample in enumerate(samples):
        h = detector.parse_interactive_prompt(sample)
        a = agent.parse_interactive_prompt(sample)
        if h != a:
            errors.append("parse_interactive_prompt mismatch on sample {}: hub={} agent={}".format(idx, h, a))

    with tempfile.TemporaryDirectory() as td:
        ag = agent.RemoteAgent("http://127.0.0.1:0", "tok", "n1")
        samples_f = {
            "a.csv": "name,score\nalpha,10\nbeta,20\n",
            "b.tsv": "k\tv\nx\t1\ny\t2\n",
            "c.json": '{"items":[{"id":1,"v":"ok"},{"id":2,"v":"hi"}],"token":"sk-1234567890abcdefgh"}',
            "d.jsonl": '{"id":1,"n":3}\n{"id":2,"n":4}\n',
            "e.html": "<html><body><h1>Hello</h1></body></html>",
            "f.svg": '<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>',
            "g.py": "def f():\n    return 1\n",
            "Makefile": "all:\n\t@echo ok\n",
        }
        for fname, body in samples_f.items():
            fp = os.path.join(td, fname)
            with open(fp, "w", encoding="utf-8") as f:
                f.write(body)
            hr = fs_browser.read_workspace_file("./" + fname, cwd=td)
            ar = ag.exec_command("read_file", {"path": "./" + fname, "cwd": td})
            if hr.get("file_type") != ar.get("file_type") or hr.get("lang") != ar.get("lang") or hr.get("table") != ar.get("table") or hr.get("json_meta") != ar.get("json_meta"):
                errors.append("read_file parity mismatch for {}: hub_type={}/{} agent_type={}/{}".format(fname, hr.get("file_type"), hr.get("lang"), ar.get("file_type"), ar.get("lang")))

    hub_inj = set(transcript._INJECTED_USER_PREFIXES)
    ag_inj = set(agent._INJECTED_PREFIXES)
    if hub_inj != ag_inj:
        errors.append("Injected user prefix mismatch: hub_only={} agent_only={}".format(sorted(hub_inj - ag_inj), sorted(ag_inj - hub_inj)))

    hub_sec = {spec[0] for spec in sanitizer.SECRET_PATTERN_SPECS}
    ag_sec = {p.pattern for p, _ in agent.SECRET_PATTERNS}
    if hub_sec != ag_sec:
        errors.append("SECRET_PATTERNS mismatch: hub_only={} agent_only={}".format(sorted(hub_sec - ag_sec), sorted(ag_sec - hub_sec)))

    pk_sample = "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----"
    if not sanitizer.contains_private_key(pk_sample) or not agent.contains_private_key(pk_sample):
        errors.append("contains_private_key parity failed on PEM sample")

    if errors:
        for e in errors:
            print("PARITY ERROR:", e, file=sys.stderr)
        return 1
    print("PARITY OK: agent v{} matches Hub detector patterns & parser".format(agent.AGENT_VERSION))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
