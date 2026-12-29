#!/usr/bin/env python3
"""Lightweight zero-dependency local performance benchmark for MuxDesk."""

import argparse
import gzip
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from ai_panel import detector, tmux_ctl, web_static  # noqa: E402


def replay(rounds, interval):
    """Replay the same changing tmux output, including status reads, without live sessions."""
    import copy
    import json
    import math
    import resource
    import tempfile
    from unittest.mock import patch
    from ai_panel.config import DEFAULT_CONFIG
    from ai_panel.daemon import MonitorDaemon
    from contextlib import ExitStack

    with ExitStack() as resources:
        scenarios = []
        for n in (1, 10, 50):
            tmp = resources.enter_context(tempfile.TemporaryDirectory())
            cfg = copy.deepcopy(DEFAULT_CONFIG)
            with patch.dict(os.environ, {"AI_PANEL_HOME": tmp}):
                d = MonitorDaemon(cfg)
            resources.callback(d.store.close)
            resources.enter_context(patch.object(d.notifier, "notify"))
            d._last_prune_at = time.time()
            panes = [dict(pane_id="%" + str(i), pane_pid=100+i, current_command="codex", title="",
                          cwd=tmp, session="s", target="s:0." + str(i), window_index=0, pane_index=i)
                     for i in range(n)]
            scenarios.append((d, panes, [], []))
        start = time.monotonic()
        cpu = time.process_time()
        for tick in range(rounds):
            for d, panes, elapsed, selects in scenarios:
                queries = []
                d.store._conn.set_trace_callback(lambda sql: queries.append(sql))
                with patch.object(tmux_ctl, "list_panes", return_value=panes), \
                     patch.object(tmux_ctl, "list_process_tree", return_value=({}, {})), \
                     patch.object(tmux_ctl, "capture_pane", return_value=(True, "Working... %d" % tick)):
                    before = time.perf_counter()
                    d.poll_once()
                    d.router.execute("list", {})
                    elapsed.append(1000 * (time.perf_counter() - before))
                d.store._conn.set_trace_callback(None)
                selects.append(sum("FROM mutes" in q for q in queries))
            if interval:
                time.sleep(max(0, start + (tick+1)*interval - time.monotonic()))
        print(json.dumps(dict(rounds=rounds, seconds=time.monotonic()-start, cpu_sec=time.process_time()-cpu,
                              peak_rss=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                              cases=[dict(panes=len(p), reads=len(t), mute_queries=max(q),
                                          p95_ms=round(sorted(t)[math.ceil(.95*len(t))-1], 2))
                                     for _, p, t, q in scenarios])))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--replay", action="store_true", help="Use synthetic 1/10/50 pane snapshots")
    parser.add_argument("--rounds", type=int, default=30)
    parser.add_argument("--interval", type=float, default=0)
    opts = parser.parse_args()
    if opts.replay:
        return replay(max(opts.rounds, 1), opts.interval)
    html_full = web_static.APP_HTML.encode("utf-8")
    html_split = web_static.APP_HTML_SPLIT.encode("utf-8")
    css_b = web_static.APP_CSS.encode("utf-8")
    js_b = getattr(web_static, "BOOT_JS", web_static.APP_JS).encode("utf-8")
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
