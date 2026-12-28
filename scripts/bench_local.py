#!/usr/bin/env python3
"""Lightweight zero-dependency local performance benchmark for MuxDesk."""

import gzip
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from ai_panel import detector, tmux_ctl, web_static  # noqa: E402


def main() -> int:
    html_full = web_static.APP_HTML.encode("utf-8")
    html_split = web_static.APP_HTML_SPLIT.encode("utf-8")
    css_b = web_static.APP_CSS.encode("utf-8")
    js_b = web_static.APP_JS.encode("utf-8")
    print(
        "Assets: inline_html=%dB (gz=%dB) | split_html=%dB (gz=%dB) | css=%dB (gz=%dB) | js=%dB (gz=%dB)"
        % (
            len(html_full), len(gzip.compress(html_full, 6)),
            len(html_split), len(gzip.compress(html_split, 6)),
            len(css_b), len(gzip.compress(css_b, 6)),
            len(js_b), len(gzip.compress(js_b, 6)),
        )
    )

    t0 = time.time()
    panes = tmux_ctl.list_panes()
    t1 = time.time()
    procs, children = tmux_ctl.list_process_tree()
    t2 = time.time()
    samples = []
    for info in panes:
        if info.get("dead"):
            continue
        desc = tmux_ctl.get_descendants(int(info["pane_pid"]), procs, children)
        tool = detector.detect_tool(str(info["current_command"]), str(info["title"]), desc, include_plain_shells=False)
        if not tool:
            continue
        ok, raw = tmux_ctl.capture_pane(str(info["pane_id"]), lines=120)
        samples.append((tool, str(info["title"]), raw if ok else "", str(info["pane_id"])))
    t3 = time.time()
    now = time.time()
    for tool, title, raw, _ in samples:
        detector.infer_status(tool=tool, title=title, raw_output=raw, now=now, idle_done_sec=8.0, prev_record=None)
    t4 = time.time()
    if samples:
        t5 = time.time()
        tmux_ctl.capture_pane_ansi(samples[0][3], lines=120)
        t6 = time.time()
        ansi_ms = (t6 - t5) * 1000.0
    else:
        ansi_ms = 0.0
    print(
        "Poll: list_panes=%.1fms (%d) | ps=%.1fms (%d procs) | capture=%.1fms (%d AI) | infer_status=%.1fms | capture_ansi=%.1fms"
        % ((t1 - t0) * 1000.0, len(panes), (t2 - t1) * 1000.0, len(procs), (t3 - t2) * 1000.0, len(samples), (t4 - t3) * 1000.0, ansi_ms)
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
