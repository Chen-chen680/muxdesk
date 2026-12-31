"""Deterministic DAG and delivery tests. All sends are intercepted."""
import os
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from ai_panel import workflows
from ai_panel.store import StateStore
from ai_panel.tasks import TaskService


def node(key, **kw):
    pid = "%" + key
    return dict(dict(key=key, label=key.upper(), node="r", target=pid, instance="r"+pid,
                     prompt="run "+key), **kw)


def edge(src, dst, share="summary"):
    return {"from": src, "to": dst, "share": share}


def graph(nodes=None, edges=None):
    return dict(project="project", title="workflow", parallel=2, action="save_draft",
                nodes=nodes if nodes is not None else [node(k) for k in "dcba"],
                edges=edges if edges is not None else [edge(a, b) for a, b in ("ab", "ac", "bd", "cd")])


def reply(text):
    return dict(ok=True, outcome="done", reply=text, structured_reply=True)


class GraphTests(unittest.TestCase):
    def test_layout_and_order_are_not_dependencies(self):
        for order in ("dcba", "cadb", "abcd"):
            compiled = workflows.compile_graph(graph([node(k, x=i, y=50) for i, k in enumerate(order)]))
            steps = compiled["steps"]
            self.assertEqual([s["after"] for s in steps], [[], [1], [1], [2, 3]])
            self.assertEqual(workflows.layers(steps), [["a"], ["b", "c"], ["d"]])
            self.assertFalse(compiled["disconnected"])

    def test_invalid_and_disconnected_graphs(self):
        for n in (1, 32):
            self.assertEqual(workflows.compile_graph(graph([node(str(i)) for i in range(n)], []))
                             ["disconnected"], n > 1)
        for invalid in [graph([], []), graph([node(str(i)) for i in range(33)], []),
                        graph([node("a"), node("a")], []), graph(edges=[edge("a", "a")]),
                        graph(edges=[edge("a", "b")]*2), graph(edges=[edge("x", "b")]),
                        graph(edges=[edge("a", "b", "raw")]), graph([node("a", timeout=601)], []),
                        graph([node("a", writes=1)], []), dict(graph(), parallel=5)]:
            with self.assertRaises(ValueError):
                workflows.compile_graph(invalid)
        with self.assertRaisesRegex(ValueError, "A → B → C → A"):
            workflows.compile_graph(graph(edges=[edge(a, b) for a, b in ("ca", "bc", "ab")]))


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = StateStore(os.path.join(tmp.name, "tasks.db"))
        self.addCleanup(self.store.close)
        self.hub = Mock()
        self.hub.remote_pane.side_effect = lambda host, pid: dict(
            status="idle", tool="codex", instance=host+pid, session=host+pid, cwd="/project",
            can_deliver=True, transcript_v1=True)
        self.service = TaskService(self.hub, SimpleNamespace(store=self.store))
        self.service.mode = "full"
        self.addCleanup(self.service.stop)
        api = patch("ai_panel.a2a.call_and_wait", return_value=reply("done"))
        self.send = api.start()
        self.addCleanup(api.stop)

    def save(self, spec):
        self.task = self.service.execute("me", spec)
        return self.task

    def current(self):
        return self.store.get_task("me", self.task["id"])

    def act(self, action, step=None, **extra):
        t = self.current()
        runs = t["steps"][step-1]["runs"] if step else []
        data = dict(id=t["id"], revision=t["revision"], action=action, step=step,
                    attempt=runs[-1]["id"] if runs else None)
        return self.service.execute("me", dict(data, **extra))

    def wait(self, state="paused"):
        for _ in range(300):
            with self.service.lock:
                t = self.current()
                if t["state"] == state and not self.service.active:
                    return t["steps"]
            time.sleep(.01)
        self.fail(str(t))

    def test_preflight_draft_ownership_and_snapshot(self):
        spec = graph([node("a", target="", instance="")], [])
        report = self.service.execute("me", dict(spec, action="validate"))
        self.assertTrue(report["errors"])
        self.assertEqual(self.store.list_tasks(), [])
        draft = self.save(spec)
        self.assertNotIn("prompt", self.service.list_summaries("me")[0]["steps"][0])
        self.assertEqual(self.service.list_summaries("other"), [])
        self.assertIsNone(self.service.detail("me", draft["id"], "1"))
        with self.assertRaises(ValueError):
            self.service.detail("other", draft["id"])
        with self.assertRaises(ValueError):
            self.act("start")
        changed = dict(graph(), id=draft["id"], revision=1)
        with self.assertRaises(ValueError):
            self.service.execute("other", changed)
        self.save(changed)
        with self.assertRaises(ValueError):
            self.save(changed)
        self.send.assert_not_called()
        self.act("start")
        self.wait("done")
        with self.assertRaises(ValueError):
            self.save(dict(changed, revision=self.current()["revision"]))

    def test_diamond_review_failure_and_retry(self):
        barrier = threading.Barrier(2)
        seen = []

        def invoke(hub, router, host, pid, prompt, **kw):
            seen.append(pid)
            if pid in ("%b", "%c") and seen.count(pid) == 1:
                barrier.wait(2)
            if pid == "%c" and seen.count(pid) == 1:
                return dict(ok=False, outcome="error", error="failed attempt")
            return reply("answer "+pid)
        self.send.side_effect = invoke
        self.save(graph([node("a"), node("b", review=True), node("c"), node("d", gate=True)]))
        self.act("start")
        self.assertEqual([s["state"] for s in self.wait()], ["done", "review", "failed", "pending"])
        with self.assertRaises(ValueError):
            self.act("confirm", 2, summary="test", attempt="stale")
        self.act("confirm", 2, summary="test password=secret-value")
        self.act("retry", 3, checked=True)
        self.act("start")
        step = self.wait()[3]
        self.assertEqual(step["state"], "approval")
        self.assertNotIn("secret-value", step["preview"]["prompt"])
        self.assertNotIn("%d", seen)
        self.act("approve", 4)
        self.act("record", 2, summary="verified tests")
        self.act("start")
        self.assertEqual(self.wait()[3]["state"], "approval")
        self.act("approve", 4)
        self.act("start")
        steps = self.wait("done")
        self.assertEqual(len(seen), 5)
        self.assertEqual(seen[-2:], ["%c", "%d"])
        run = steps[3]["runs"][0]
        self.assertIn("verified tests", run["prompt"])
        self.assertIn("answer %c", run["prompt"])
        self.assertNotIn("failed attempt", run["prompt"])
        self.assertNotIn("answer %a", run["prompt"])
        self.assertEqual(run["sources"][1]["run"], steps[2]["runs"][1]["id"])
        self.act("record", 2, summary="later")
        self.assertEqual(run, self.current()["steps"][3]["runs"][0])

    def test_cross_node_approval_and_missing_required_artifact(self):
        spec = graph([node("a"), node("b", node="s", instance="s%b")], [edge("a","b","artifact")])
        self.save(spec)
        self.act("start")
        self.assertEqual(self.wait()[1]["state"], "input_blocked")
        self.act("record", 1, summary="result", artifact="report.txt")
        self.act("start")
        self.assertTrue(self.wait()[1]["preview"]["cross_node"])
        self.act("approve", 2)
        self.assertEqual(self.send.call_count, 1)
        self.act("start")
        self.assertIn("report.txt", self.wait("done")[1]["runs"][0]["prompt"])
        self.service.mode = "run"
        self.assertTrue(self.service.execute("me", dict(spec, action="validate"))["errors"])
        self.service.mode = "read"
        with self.assertRaises(ValueError):
            self.save(spec)

    def test_unknown_rejection_and_handoff(self):
        self.send.side_effect = [dict(ok=True, outcome="idle", reply="tail echo"),
                                 reply("tests failed"), reply("tests passed")]
        self.save(graph([node("a", review=True, timeout=57)], []))
        self.act("start")
        self.assertEqual(self.wait()[0]["state"], "unknown")
        self.assertEqual(self.send.call_args[1]["timeout_sec"], 57)
        with self.assertRaises(ValueError):
            self.act("retry", 1)
        self.act("handoff", 1, node="s", target="%b", instance="s%b", checked=True)
        self.act("start")
        self.assertEqual(self.wait()[0]["state"], "review")
        self.act("reject_result", 1, reason="test failures")
        self.act("retry", 1, checked=True)
        self.act("start")
        self.assertEqual(self.wait()[0]["state"], "review")
        self.assertEqual(self.act("confirm", 1, summary="passed")["state"], "done")

    def test_no_sharing_and_input_budget(self):
        self.send.return_value = reply("private upstream")
        self.save(graph([node("a"), node("b")], [edge("a", "b", "none")]))
        self.act("start")
        self.assertEqual(self.wait("done")[1]["runs"][0]["prompt"], "run b")
        self.save(graph([node("a"), node("b", prompt="B"*11995)], [edge("a", "b")]))
        self.act("start")
        self.assertEqual(self.wait()[1]["state"], "input_blocked")

    def test_conflicting_writes_and_same_target_serialization(self):
        self.save(graph([node("a", writes=True), node("b", writes=True)], []))
        with self.assertRaisesRegex(ValueError, "同一目录"):
            self.act("start")
        self.send.assert_not_called()
        self.save(graph([node("a"), node("b", target="%a", instance="r%a")], []))
        self.act("start")
        a, b = self.wait("done")
        self.assertGreaterEqual(b["runs"][0]["start"], a["runs"][0]["end"])

    def test_global_limit_pause_and_recovery_no_resend(self):
        release, full = threading.Event(), threading.Event()

        def block(*args, **kwargs):
            if self.send.call_count == 4:
                full.set()
            release.wait(5)
            return reply("finished")

        self.send.side_effect = block
        try:
            first = self.save(dict(graph([node(k) for k in "abcd"], []), parallel=4))
            self.act("start")
            self.assertTrue(full.wait(3))
            self.save(graph([node("e")], []))
            self.act("start")
            self.assertIn("槽位", self.service.detail("me", self.task["id"])["steps"][0]["reason"])
            self.act("pause")
            self.assertEqual(self.send.call_count, 4)
            workers = list(self.service.active.values())
            self.service.stop()
        finally:
            release.set()
        for worker in workers:
            worker.join(3)
        restored = TaskService(self.hub, SimpleNamespace(store=self.store))
        self.addCleanup(restored.stop)
        restored.recover()
        interrupted = restored.detail("me", first["id"])
        self.assertEqual([s["state"] for s in interrupted["steps"]], ["unknown"] * 4)
        self.assertEqual(self.send.call_count, 4)
        self.assertEqual(self.current()["steps"][0]["state"], "pending")

    def test_rebind_invalidates_permission_and_rechecks_live_target(self):
        self.save(graph([node("a", gate=True)], []))
        self.act("start")
        self.act("approve", 1)
        with self.assertRaises(ValueError):
            self.act("handoff", 1, checked=True, node="all", target="%b", instance="all%b")
        self.act("handoff", 1, checked=True, node="s", target="%b", instance="s%b")
        self.act("start")
        self.assertEqual(self.wait()[0]["preview"]["node"], "s")
        self.act("approve", 1)
        self.hub.remote_pane.side_effect = lambda host, pid: dict(
            status="idle", tool="codex", instance=host+pid, session=host+pid, cwd="/changed",
            can_deliver=True, transcript_v1=True)
        self.act("start")
        self.assertEqual(self.wait()[0]["state"], "approval")
        self.send.assert_not_called()
        self.act("approve", 1)
        self.act("start")
        self.wait("done")
        self.assertEqual(self.send.call_count, 1)

    def test_four_tools_mixed_capabilities_and_read_only(self):
        for tool in ("claude", "codex", "agy", "agent"):
            self.hub.remote_pane.side_effect = lambda host, pid: dict(
                status="idle", tool=tool, instance=host+pid, session=host+pid, cwd="/fixture",
                can_deliver=True, transcript_v1=False)
            spec = graph([node("a")], [])
            self.save(spec)
            self.assertTrue(self.act("preflight")["warnings"])
            self.service.mode = "read"
            with self.assertRaises(ValueError):
                self.act("start")
            self.service.mode = "run"
            self.send.return_value = dict(ok=True, outcome="idle", reply="unverified echo")
            self.act("start")
            self.assertEqual(self.wait()[0]["state"], "unknown")
            self.act("confirm", 1, summary="checked receipt")
            self.assertEqual(self.current()["state"], "done")
        self.assertEqual(self.send.call_count, 4)
