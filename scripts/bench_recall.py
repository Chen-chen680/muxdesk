#!/usr/bin/env python3
"""Measure warm project / cross-project recall on 5,000 synthetic memories."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ai_panel.memory_recall import _BM25Index, rank_memories
from scripts.bench_memory import CASES


def benchmark(count=5000, rounds=40):
    now = 1750000000
    docs = []
    for i in range(count):
        title, body, _ = CASES[i % len(CASES)]
        docs.append(dict(id=str(i), title=title, content=body + " rev" + str(i),
                         tags=["build"], scope="project", scope_key="test" + str(i // len(CASES) % 10),
                         status="active", kind="procedure", created_at=now, updated_at=now))
    start = time.perf_counter()
    idx = _BM25Index(docs)
    print(json.dumps(dict(documents=count, build_ms=round((time.perf_counter() - start) * 1000, 2))))
    for cross in (False, True):
        timings, matches = [], []
        for i in range(rounds + 1):
            question = CASES[i % len(CASES)][2][i // len(CASES) % 2]
            start = time.perf_counter()
            rows = rank_memories(docs, idx, question, "test0", "local", "all" if cross else "",
                                 "", True, 8, now)
            elapsed = (time.perf_counter() - start) * 1000
            assert rows and (cross or all(r["scope_key"] == "test0" for r in rows))
            if i:
                timings.append(elapsed)
                matches.append([r["id"] for r in rows])
        timings.sort()
        print(json.dumps(dict(scope="all" if cross else "current", rounds=rounds,
                              p50_ms=round(timings[math.ceil(.50 * rounds) - 1], 2),
                              p95_ms=round(timings[math.ceil(.95 * rounds) - 1], 2),
                              result_digest=hashlib.sha256(json.dumps(matches).encode()).hexdigest()[:16])))


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--documents", type=int, default=5000)
    cli.add_argument("--rounds", type=int, default=40)
    args = cli.parse_args()
    if args.documents < len(CASES) or args.rounds < 1:
        cli.error("provide at least 10 documents and one timed round")
    benchmark(args.documents, args.rounds)
