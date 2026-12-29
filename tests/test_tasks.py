import os
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from ai_panel.store import StateStore
from ai_panel.tasks import TaskService


class TaskTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = os.path.join(tmp.name, "db")
        self.store = StateStore(self.path)
        self.addCleanup(self.store.close)
        self.hub = Mock()
        self.hub.is_online.return_value = True
        self.hub.remote_pane.side_effect = lambda node, pid: dict(
            instance=node + pid, session="demo", status="idle", tool="claude", can_deliver=True)
        self.router = SimpleNamespace(store=self.store)
        self.service = TaskService(self.hub, self.router)
        self.addCleanup(self.service.stop)

    def spec(self, n, after=None, gate=False):
        key = "%" + str(n)
        return dict(node="remote", target=key, instance="remote" + key,
                    prompt="step" + str(n), after=after or [], gate=gate)

    def create(self, *steps):
        self.task = self.service.execute("alice", dict(action="create", project="MuxDesk",
                                                      title="demo", parallel=2, steps=list(steps)))

    def current(self):
        return self.store.get_task("alice", self.task["id"])

    def act(self, action, **kw):
        t = self.current()
        return self.service.execute("alice", dict(id=t["id"], revision=t["revision"], action=action, **kw))

    def wait(self, state):
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            with self.service.lock:
                t = self.current()
                if t["state"] == state and not self.service.active:
                    return t
            time.sleep(.01)
        self.fail(str(t))

    def test_handoff_note_is_private_versioned_and_does_not_resend(self):
        self.create(dict(self.spec(1), prompt="test password=private-value"))
        t = self.current()
        with self.assertRaises(ValueError):
            self.service.handoff_note("other", t["id"], t["revision"])
        self.hub.is_online.return_value = False
        self.act("start")
        self.wait("paused")
        with self.assertRaises(ValueError):
            self.service.handoff_note("alice", t["id"], t["revision"])
        data = self.current()
        note = self.service.handoff_note("alice", t["id"], data["revision"])
        self.assertNotIn("private-value", note)
        self.assertIn("离线", note)
        self.assertEqual(data, self.current())

    def test_parallel_failure_retry_and_approval(self):
        self.create(self.spec(1), self.spec(2,[1]), self.spec(3,[1]), self.spec(4,[2,3],True))
        barrier = threading.Barrier(2)
        calls = []

        def respond(hub, router, node, pid, prompt, **kw):
            calls.append(pid)
            if pid in ("%2", "%3") and calls.count(pid) == 1:
                barrier.wait(2)
                if pid == "%3":
                    return dict(ok=True, outcome="error")
            return dict(ok=True, outcome="done", reply=prompt + " done", structured_reply=True)

        with patch("ai_panel.a2a.call_and_wait", side_effect=respond):
            self.assertEqual(calls, [])
            self.act("start")
            paused = self.wait("paused")
            self.assertEqual([s["state"] for s in paused["steps"]], ["done","done","failed","pending"])
            self.assertEqual(calls[0], "%1")
            with self.assertRaises(ValueError):
                self.act("start")
            with self.assertRaises(ValueError):
                self.act("retry", step=3)
            self.act("retry", step=3, checked=True)
            self.act("start")
            self.assertEqual(self.wait("paused")["steps"][3]["state"], "approval")
            self.assertNotIn("%4", calls)
            self.act("approve", step=4)
            self.act("start")
            result = self.wait("done")
            self.assertEqual(calls[-2:], ["%3","%4"])
            self.assertEqual(len(calls), 5)
            runs = result["steps"][2]["runs"]
            self.assertEqual([r["state"] for r in runs], ["failed","done"])
            self.assertNotEqual(runs[0]["id"], runs[1]["id"])
            changed = self.act("record", step=4, summary="verified", artifact="out.md")
            self.assertEqual(changed["steps"][3]["runs"][0]["artifact"], "out.md")
            self.assertEqual(self.act("archive")["state"], "archived")

    def test_reopen_does_not_replay_run_even_when_paused(self):
        self.create(self.spec(1), self.spec(2,[1]))
        task = self.current()
        task["state"] = "paused"
        task["steps"][0].update(state="running", runs=[dict(id="abc", state="running")])
        self.store.save_task(task)
        with patch("ai_panel.a2a.call_and_wait") as send:
            other = StateStore(self.path)
            try:
                service = TaskService(self.hub, SimpleNamespace(store=other))
                service.recover()
                service.recover()
            finally:
                other.close()
            self.assertEqual(self.current()["steps"][0]["runs"][0]["state"], "unknown")
            with self.assertRaises(ValueError):
                self.act("start")
            self.act("confirm", step=1, summary="verified", artifact="report.txt")
            self.assertEqual(self.current()["steps"][0]["artifact"], "report.txt")
            send.assert_not_called()

    def test_handoff_terminal_echo_and_confirmation(self):
        self.create(self.spec(1))
        self.hub.is_online.return_value = False
        with patch("ai_panel.a2a.call_and_wait", return_value=dict(ok=True, outcome="idle", reply="echo")) as send:
            self.act("start")
            self.assertEqual(self.wait("paused")["steps"][0]["state"], "offline")
            send.assert_not_called()
            self.hub.is_online.return_value = True
            self.act("handoff", step=1, checked=True, target="%2", node="other", instance="other%2")
            self.act("start")
            step = self.wait("paused")["steps"][0]
            self.assertEqual(step["state"], "unknown")
            self.assertEqual([r["node"] for r in step["runs"]], ["remote", "other"])
            self.assertEqual(send.call_count, 1)
            self.assertEqual(self.act("confirm", step=1, summary="OK")["state"], "done")

    def test_invalid_dependencies_identity_and_ownership(self):
        for spec in [self.spec(1, [1]), self.spec(1, [0]), dict(self.spec(1), instance="old")]:
            with self.assertRaises(ValueError):
                self.create(spec)
        self.create(self.spec(1))
        for name, rev in [("bob", 1), ("alice", 0)]:
            with self.assertRaises(ValueError):
                self.service.execute(name, dict(id=self.task["id"], revision=rev, action="start"))
        self.assertEqual(self.store.list_tasks("bob"), [])
        self.hub.remote_pane.side_effect = None
        self.hub.remote_pane.return_value = dict(instance="remote%1", tool="bash", session="shell",
                                                status="idle", can_deliver=True)
        with self.assertRaises(ValueError):
            self.create(self.spec(1))
