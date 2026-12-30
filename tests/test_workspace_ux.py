"""Review state and user preferences, without sending keys to a live pane."""
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from ai_panel.router import CommandRouter
from scripts import ai_panel_agent

from ai_panel.store import StateStore
from ai_panel.web_sessions import approve_current, pane_preferences
from ai_panel.agent_shared import tail_signature


class TestWorkspace(unittest.TestCase):
    def test_merge_preferences_by_instance(self):
        with tempfile.TemporaryDirectory() as d:
            store = StateStore(str(Path(d) / 'test.db'))
            try:
                def save(key, **data):
                    cleaned = pane_preferences({key: data})
                    return store.set_user_prefs("viewer", {"pane_settings": cleaned})["pane_settings"]

                save("local::%3", instance="a", alias="dev", note="X"*300, group="api", draft="secret")
                save("remote::%3", instance="b", archived=True)
                prefs = save("local::%3", instance="a", mid="ad-1", read="ff", lastMsgSig="content")
                self.assertEqual(prefs["local::%3"]["group"], "api")
                self.assertTrue(prefs["remote::%3"]["archived"])
                self.assertEqual(len(prefs["local::%3"]["note"]), 240)
                self.assertNotIn("draft", prefs["local::%3"])
                self.assertNotIn("lastMsgSig", prefs["local::%3"])
                self.assertNotIn("alias", save("local::%3", instance="new", read="ff")["local::%3"])
                self.assertFalse(store.get_user_prefs("another"))
            finally:
                store.close()

    def setUp(self):
        self.pane = dict(status="waiting_input", instance="one", last_output_hash="ef", status_since=17)
        self.app = SimpleNamespace(store=Mock(), router=Mock(), hub=Mock(), review_lock=threading.Lock(), reviewed={})
        self.app.store.get_pane.return_value = self.pane
        self.app.hub.remote_pane.return_value = self.pane
        self.app.hub.is_online.return_value = True
        self.snapshot = dict(self.pane, sig=tail_signature(24, {"text": "allow?"}))
        self.context = "allow?"
        self.keys = []

        def execute(cmd, args, source=None):
            if cmd == "tail":
                return {"ok": True, "text": self.context}
            self.keys.append(args)
            return {"ok": True}
        self.app.router.execute.side_effect = execute
        self.app.hub.call_node.side_effect = lambda node, cmd, args: execute(cmd, args)

    def approve(self, node="local"):
        return approve_current(self.app, "viewer", node,
                               dict(target="%1", decision="y", approval=self.snapshot))["ok"]

    def test_concurrent_review_once(self):
        for node in ("local", "remote"):
            with ThreadPoolExecutor(4) as workers:
                self.assertEqual(sum(workers.map(self.approve, [node]*8)), 1)
        self.assertEqual(self.keys, [dict(target="%1", decision="y", instance="one", review_sig=self.snapshot["sig"])]*2)

    def test_stale_review_rejected(self):
        for field, value in (("instance", "new"), ("last_output_hash", "bb"), ("status", "running"),
                             ("status_since", 23), ("stale", True)):
            original = self.pane.get(field)
            self.pane[field] = value
            self.assertFalse(self.approve())
            self.pane[field] = original
        self.app.hub.is_online.return_value = False
        self.assertFalse(self.approve("remote"))
        self.context = "different command"
        self.assertFalse(self.approve())
        self.assertFalse(self.keys)

    def test_recheck_at_local_execution(self):
        router = CommandRouter({}, Mock(), Mock())
        pane = dict(self.pane, pane_id="%1", session="fixture", tool="codex")
        args = dict(target="%1", decision="y", instance="one", review_sig=self.snapshot["sig"])
        with patch.object(router, "_resolve_pane", return_value=pane), \
                patch("ai_panel.router.tmux_ctl.verify_instance", return_value=True), \
                patch.object(router, "_cmd_tail", return_value={"ok": True, "text": "changed"}), \
                patch("ai_panel.router.tmux_ctl.send_key") as send:
            self.assertTrue(router.execute("approve", args)["not_sent"])
            pane["instance"] = "replacement"
            self.assertTrue(router.execute("approve", args)["not_sent"])
            send.assert_not_called()

    def test_recheck_at_remote_execution(self):
        agent = ai_panel_agent.RemoteAgent("http://localhost", "test", "remote")
        args = dict(target="%1", decision="y", instance="one", review_sig=self.snapshot["sig"])
        with patch.object(ai_panel_agent, "run_cmd") as run:
            run.side_effect = [(0, "replacement", ""), (0, "one", ""), (0, "changed", ""), (0, "80 24 0 0 1", "")]
            self.assertTrue(agent._execute("approve", args)["not_sent"])
            self.assertTrue(agent._execute("approve", args)["not_sent"])
            self.assertFalse(any("send-keys" in call[0][0] for call in run.call_args_list))
