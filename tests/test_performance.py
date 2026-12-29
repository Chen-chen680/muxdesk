"""Contracts for snapshots, batching and cached views. No real user sessions."""
import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock, patch

from ai_panel import agent_shared
from ai_panel.hub import NodeHub
from ai_panel.metrics import Metrics
from ai_panel.view_reads import ViewReads
from scripts.ai_panel_agent import RemoteAgent


class BatchTests(unittest.TestCase):
    def setUp(self):
        self.panes = [dict(pane_id="%" + str(i), instance="1:2:%d:cat" % i) for i in range(4)]
        self.single = Mock(side_effect=AssertionError("unexpected fallback"))

    @staticmethod
    def frames(args):
        frames = []
        for i, arg in enumerate(args):
            if arg == "display-message":
                pid, marker = args[i+3:i+5]
                token = marker.partition("#")[0]
                frames.append("\noutput " + pid + "\n\n" + token + pid + ":1:2:" + pid[1:] + ":cat\n")
        return "".join(frames)

    def test_batch_identity_order_and_blank_lines(self):
        def run(cmd):
            return 0, self.frames(cmd).replace("1:2:1:cat", "1:2:9:cat"), ""

        stats = {}
        res = agent_shared.capture_batches(run, self.panes, 120, self.single, join=True, stats=stats)
        self.assertEqual(stats, dict(commands=1, failures=1, splits=0))
        self.assertFalse(res["%1"][0])
        self.assertEqual(res["%3"], (True, "\noutput %3\n\n"))

    def test_focused_capture_checks_instance_even_for_one_pane(self):
        def run(cmd):
            return 0, self.frames(cmd).replace("1:2:0:cat", "1:2:9:cat"), ""

        res = agent_shared.capture_batches(run, self.panes[:1], 120, self.single)
        self.assertFalse(res["%0"][0])

    def test_incomplete_frames_and_timeout_never_replayed(self):
        for rc in (0, 124):
            stats = {}
            res = agent_shared.capture_batches(lambda cmd: (rc, self.frames(cmd)[:-5], ""),
                                               self.panes, 120, self.single, stats=stats)
            self.assertEqual(stats["commands"], 1)
            self.assertTrue(all(not ok for ok, _ in res.values()))

    def test_missing_pane_isolated(self):
        def run(cmd):
            return (1, "", "exited") if "%2" in cmd else (0, self.frames(cmd), "")

        res = agent_shared.capture_batches(run, self.panes, 45, self.single)
        self.assertEqual([p for p, (ok, _) in res.items() if not ok], ["%2"])

    def test_bounded_samples(self):
        metrics = Metrics()
        for i in range(1000):
            metrics.observe("poll", i / 1000)
        stats = metrics.snapshot()["timings"]["poll"]
        self.assertEqual((stats["count"], stats["samples"], stats["p50_ms"]), (1000, 256, 871))
        self.assertLess(stats["p95_ms"], stats["p99_ms"])

    def test_concurrent_views_shared_then_evicted(self):
        reads = ViewReads()
        entered, release, joined = threading.Event(), threading.Event(), threading.Event()
        def load():
            entered.set()
            self.assertTrue(release.wait(3))
            return "done"
        with ThreadPoolExecutor(max_workers=2) as pool:
            one = pool.submit(reads.read, "a", load)
            self.assertTrue(entered.wait(3))
            req = reads.active["a"]
            orig = req.result
            def wait(**kwargs):
                joined.set()
                return orig(**kwargs)
            with patch.object(req, "result", wait):
                two = pool.submit(reads.read, "a", self.fail)
                self.assertTrue(joined.wait(3))
                self.assertEqual(reads.read("b", lambda: "independent"), "independent")
                release.set()
                self.assertEqual(one.result(), two.result())
        self.assertEqual(reads.read("a", lambda: "new"), "new")
        with self.assertRaises(ValueError):
            reads.read("error", lambda: int("bad"))
        self.assertFalse(reads.active)


class HeartbeatTests(unittest.TestCase):
    def test_heartbeat_delta_drop_resync_and_downgrade(self):
        agent = RemoteAgent("", "", "lab")
        hub = NodeHub()
        calls = []
        def send(method, path, data, timeout):
            calls.append((path, data))
            return hub.heartbeat(json.loads(json.dumps(data)))
        first = dict(pane_id="%1", status="idle", session="a")
        second = dict(pane_id="%2", status="busy", session="b")
        agent._http = send
        agent._publish_panes([first, second])
        agent._publish_panes([first, second])
        self.assertEqual(calls[-1][1]["panes"], [])
        self.assertEqual(hub.remote_pane("lab", "%2")["session"], "b")
        old = calls[-1][1]
        agent._publish_panes([dict(first, status="done")])
        self.assertEqual(calls[-1][1]["removed"], ["%2"])
        self.assertIsNone(hub.remote_pane("lab", "%2"))
        self.assertTrue(hub.heartbeat(old)["resync"])
        self.assertEqual(hub.remote_pane("lab", "%1")["status"], "done")
        hub = NodeHub()
        agent._publish_panes([first])
        self.assertTrue(calls[-2][0].endswith("heartbeat_delta"))
        self.assertTrue(calls[-1][0].endswith("/heartbeat"))
        self.assertEqual(hub.remote_pane("lab", "%1")["status"], "idle")
        agent._http = Mock(side_effect=OSError("connection lost"))
        with self.assertRaises(OSError):
            agent._publish_panes([])
        agent._http = Mock(return_value={"ok": True})
        for _ in range(2):
            agent._publish_panes([first])
            self.assertEqual(agent._http.call_args[0][1], "/api/agent/heartbeat")

    def test_agent_tail_conditional_read_includes_terminal_attributes(self):
        agent = RemoteAgent("", "", "lab")
        dims = ["80 24 0 0 1"]
        def output(cmd):
            return 0, "hello" if "capture-pane" in cmd else dims[0], ""
        with patch("scripts.ai_panel_agent.run_cmd", output):
            args = dict(target="%1", lines=120)
            data = agent.exec_command("tail", args)
            args["if_sig"] = data["sig"]
            self.assertEqual(agent.exec_command("tail", args), dict(ok=True, sig=data["sig"], unchanged=True))
            dims[0] = "100 24 0 0 1"
            self.assertNotEqual(agent.exec_command("tail", args)["sig"], data["sig"])
