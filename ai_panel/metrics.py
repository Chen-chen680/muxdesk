"""Small in-process metrics with bounded retention. Labels are fixed by callers."""
import collections
import math
import threading
import time


class Metrics:
    def __init__(self):
        self.lock = threading.Lock()
        self.started = time.monotonic()
        self.samples = collections.defaultdict(lambda: collections.deque(maxlen=256))
        self.totals = collections.Counter()
        self.latest = {}

    def observe(self, label, seconds, **gauges):
        with self.lock:
            self.samples[label].append(seconds * 1000)
            self.totals[label] += 1
            self.latest.update(gauges)

    def snapshot(self):
        with self.lock:
            samples = {k: list(v) for k, v in self.samples.items()}
            latest, totals = dict(self.latest), dict(self.totals)
        stats = {}
        for key, values in samples.items():
            values.sort()
            stats[key] = {"count": totals[key], "samples": len(values)}
            for pc in (50, 95, 99):
                stats[key]["p%d_ms" % pc] = round(values[math.ceil(pc * len(values) / 100) - 1], 2)
        return dict(uptime_sec=int(time.monotonic() - self.started), timings=stats, latest=latest)
