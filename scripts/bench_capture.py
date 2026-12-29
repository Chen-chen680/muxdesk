#!/usr/bin/env python3
"""Compare real tmux snapshots on a dedicated socket. Never select a user pane."""
import argparse
import copy
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ai_panel import tmux_ctl
from ai_panel.config import DEFAULT_CONFIG
from ai_panel.daemon import MonitorDaemon


def tmux(*args):
    return subprocess.check_output(["tmux", *args], timeout=10, text=True)


def benchmark(count, rounds, interval, tmp):
    for key in ("TMUX", "TMUX_PANE", "AI_PANEL_TOKEN", "AI_PANEL_CONFIG"):
        os.environ.pop(key, None)
    os.environ.update(AI_PANEL_HOME=tmp, HOME=tmp, TMUX_TMPDIR=tmp)
    session = "bench-" + os.path.basename(tmp)
    tmux("-f", "/dev/null", "new-session", "-d", "-s", session, "cat")
    try:
        for _ in range(count - 1):
            tmux("new-window", "-d", "-t", session, "cat")
        # tmux can return before the last shell has exec'd cat. The command
        # is part of the instance checked by batch capture, so snapshot it
        # only once the benchmark processes are actually running.
        deadline = time.monotonic() + 10
        while True:
            panes = tmux_ctl.list_panes()
            assert len(panes) == count and all(p["session"] == session for p in panes)
            if all(p["current_command"] == "cat" for p in panes):
                break
            if time.monotonic() >= deadline:
                raise RuntimeError("benchmark panes did not finish starting cat")
            time.sleep(0.025)
        for i, p in enumerate(panes):
            tmux("send-keys", "-t", p["pane_id"], "-l", "capture-marker-%04d" % i)
        expected = tmux_ctl.capture_many(panes, 120, 1, {})
        for i, p in enumerate(panes):
            assert "capture-marker-%04d" % i in expected[p["pane_id"]][1]
        for size in (1, 10):
            cfg = copy.deepcopy(DEFAULT_CONFIG)
            cfg.update(include_plain_shells=True, notifiers={}, capture_batch_size=size)
            cfg["web"]["enabled"] = False
            daemon = MonitorDaemon(cfg)
            try:
                assert tmux_ctl.capture_many(panes, 120, size, {}) == expected
                for _ in range(rounds):
                    daemon.poll_once()
                    if interval:
                        time.sleep(interval)
                stats = daemon.router.metrics.snapshot()
                assert not stats["latest"]["failures"]
                assert stats["latest"]["panes"] == count
                print(json.dumps(dict(batch=size, **stats)), flush=True)
            finally:
                daemon.store.close()
    finally:
        tmux("kill-session", "-t", session)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--panes", type=int, default=50)
    cli.add_argument("--rounds", type=int, default=30)
    cli.add_argument("--interval", type=float, default=0)
    args = cli.parse_args()
    if not 1 <= args.panes <= 200 or args.rounds < 1 or args.interval < 0:
        cli.error("use 1..200 panes, positive rounds and a non-negative interval")
    with tempfile.TemporaryDirectory(prefix="mdcapture-") as tmp:
        benchmark(args.panes, args.rounds, args.interval, tmp)
