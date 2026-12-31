"""Exercise the whole local delivery path against a temporary database."""
import copy
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from ai_panel import a2a, tmux_ctl
from ai_panel.config import DEFAULT_CONFIG
from ai_panel.daemon import MonitorDaemon
from ai_panel.web import WebConsoleServer, hash_password
from scripts import ai_panel_agent


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.start(patch.dict(os.environ, {"AI_PANEL_HOME": tmp.name}))
        cfg = copy.deepcopy(DEFAULT_CONFIG)
        cfg["notifiers"] = {}
        self.d = MonitorDaemon(cfg)
        self.store = self.d.store
        self.addCleanup(self.store.close)
        self.cmd = self.d.router.execute
        self.pane = dict(pane_id="%1", session="one", target="one:0.0", window_index=0,
                         pane_index=0, pane_pid=101, current_command="claude", title="", cwd=tmp.name)
        self.scan = self.start(patch.object(tmux_ctl, "list_panes", return_value=[self.pane]))
        self.start(patch.object(tmux_ctl, "list_process_tree", return_value=({}, {})))
        self.capture = self.start(patch.object(tmux_ctl, "capture_pane", return_value=(True, "ready")))
        self.send = self.start(patch.object(tmux_ctl, "send_text_safe", return_value=(True, "ok")))
        self.start(patch.object(self.d.notifier, "notify"))
        self.d.poll_once()

    def start(self, p):
        self.addCleanup(p.stop)
        return p.start()

    def enqueue(self, target="%1", text="test"):
        return self.cmd("send", dict(target=target, text=text, queue=True))["queue_id"]

    def state(self, status):
        rec = self.store.get_pane("%1")
        rec["status"] = status
        self.store.upsert_pane(rec)

    def server(self):
        web = WebConsoleServer(dict(host="127.0.0.1", port=0, password_hash=hash_password("testing")),
                               self.d.router)
        web.start()
        self.addCleanup(web.stop)
        self.url = "http://127.0.0.1:%d" % web._server.server_address[1]
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self.headers = {"Cookie": "ai_panel_session=" + web.sessions.create("admin"),
                        "X-Requested-With": "ai-panel", "Content-Type": "application/json"}
        return web

    def test_heartbeat_endpoint_preserves_snapshot_on_missing_delta_cursor(self):
        web = self.server()
        web.agent_token = "test"
        web.hub.heartbeat(dict(node_id="remote", panes=[self.pane]))
        headers = {"Authorization": "Bearer test", "Content-Type": "application/json"}
        for endpoint, extra in (("heartbeat_delta", {}), ("heartbeat", {"base": "a"})):
            body = json.dumps(dict(node_id="remote", panes=[], **extra)).encode()
            req = urllib.request.Request(self.url + "/api/agent/" + endpoint, body, headers)
            with self.assertRaises(urllib.error.HTTPError) as error:
                self.opener.open(req, timeout=3)
            self.assertEqual(error.exception.code, 400)
            self.assertEqual(web.hub.remote_pane("remote", "%1")["session"], "one")

    def test_activity_scoped_to_remote_node_and_instance(self):
        web = self.server()

        def events(node):
            url = self.url + "/api/events?node=" + node + "&pane_id=%251"
            req = urllib.request.Request(url, headers=self.headers)
            with self.opener.open(req, timeout=3) as response:
                return [e["new_status"] for e in json.load(response)["events"]]

        for node, status in [("other", "error"), ("remote", "running"),
                             ("remote", "running"), ("remote", "done")]:
            web.hub.heartbeat(dict(node_id=node, panes=[dict(self.pane, status=status)]))
        self.assertEqual(events("remote"), ["done", "running"])
        self.assertEqual(events("other"), ["error"])
        self.assertEqual(events("missing"), [])
        web.hub.heartbeat(dict(node_id="remote", panes=[dict(self.pane, pane_pid=777, status="idle")]))
        self.assertEqual(events("remote"), ["idle"])
        web.hub.heartbeat(dict(node_id="remote", panes=[]))
        self.assertEqual(events("remote"), [])

    def test_concurrent_short_connections(self):
        web = self.server()
        self.assertGreaterEqual(web._server.request_queue_size, 64)
        barrier = threading.Barrier(16)

        def health(_):
            barrier.wait(timeout=10)
            with self.opener.open(self.url + "/health", timeout=5) as resp:
                resp.read()
                return resp.status

        with ThreadPoolExecutor(max_workers=16) as pool:
            self.assertEqual(list(pool.map(health, range(16))), [200] * 16)

    def test_memory_http_client_scope_history_and_feedback(self):
        from ai_panel.memory_mcp import memory_request
        web = self.server()
        cwd = self.pane["cwd"]
        web.memory.aliases[cwd] = "client"

        def client(action, **args):
            def http(method, path, data=None):
                return a2a.a2a_http_call(self.url, web.agent_token, method, path, data, timeout=4)
            return memory_request(http, action, args, cwd, "remote")

        created = client("propose", title="工具配置", content="构建工具的 sqlite 驱动需开启批处理", evidence="sqlite 3.7")
        self.assertTrue(created["ok"], created)
        item = created["item"]
        mid = item["id"]
        self.assertEqual(item["scope_key"], "alias:client")
        self.assertIn(mid, client("search", query="sqlite")["context_block"])
        self.assertIn("sqlite 3.7", client("get", ids=[mid])["context_block"])
        self.assertFalse(client("get", ids=[mid], cwd="/unrelated-example-dir")["items"])
        self.assertFalse(client("feedback", id=mid, event="adopted", cwd="/unrelated-example-dir")["ok"])
        self.assertTrue(client("feedback", id=mid, event="verified")["ok"])
        self.assertEqual(self.store.get_memory(mid)["verified_count"], 1)
        url = "/api/memories/history?id=" + mid
        self.assertFalse(a2a.a2a_http_call(self.url, web.agent_token, "GET", url)["ok"])
        body = json.dumps(dict(id=mid, title="新标题")).encode()
        req = urllib.request.Request(self.url + "/api/memories/update", data=body, headers=self.headers)
        with self.opener.open(req, timeout=4) as response:
            self.assertTrue(json.loads(response.read())["ok"])
        req = urllib.request.Request(self.url + url, headers=self.headers)
        with self.opener.open(req, timeout=4) as response:
            self.assertEqual(json.loads(response.read())["items"][0]["title"], item["title"])
        with patch.object(web.hub, "call_node", return_value=dict(ok=True, project_key="alias:client")):
            req = urllib.request.Request(self.url + "/api/memories?scope=current&node=remote&cwd=/repo&q=sqlite",
                                         headers=self.headers)
            with self.opener.open(req, timeout=4) as response:
                self.assertEqual(json.loads(response.read())["items"][0]["id"], mid)

    def test_old_web_drafts_cannot_reach_local_or_remote(self):
        web = self.server()
        with patch.object(web.hub, "call_node", return_value={"ok": True}) as rpc:
            for node in ("local", "other"):
                data = dict(node=node, cmd="send", args=dict(text="draft", target="%1", queue=True))
                req = urllib.request.Request(self.url + "/api/command", json.dumps(data).encode(), self.headers)
                with self.assertRaises(urllib.error.HTTPError) as err:
                    self.opener.open(req, timeout=3)
                self.assertEqual(err.exception.code, 400)
                err.exception.close()
            self.d.poll_once()
            self.send.assert_not_called()
            rpc.assert_not_called()
            self.assertEqual(self.store.list_queue(), [])

    def test_remote_never_forces_unsupported_queue(self):
        web = self.server()
        web.hub.heartbeat(dict(node_id="other", panes=[dict(self.pane, status="idle")]))
        with patch.object(web.hub, "call_node", return_value={"ok": True}) as rpc:
            r = a2a.send_to_agent(web.hub, web.router, "other", "%1", "queue", queue=True)
            self.assertFalse(r["ok"])
            rpc.assert_not_called()
        ag = ai_panel_agent.RemoteAgent("http://localhost", "test", "other")
        with patch.object(ai_panel_agent, "run_cmd", return_value=(0, "", "")) as run:
            self.assertFalse(ag.exec_command("send", dict(target="%1", text="text", queue=True))["ok"])
            run.assert_not_called()

    def test_manual_and_auto_compete(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            for i in range(100):
                self.state("idle")
                qid = self.enqueue()
                entered, release = threading.Event(), threading.Event()

                def hold(*args, **kwargs):
                    entered.set()
                    release.wait(2)
                    return True, "ok"

                self.send.side_effect = hold
                first = pool.submit(self.d._dispatch_queue)
                self.assertTrue(entered.wait(2))
                try:
                    self.assertFalse(self.cmd("send_queue_now", {"id": qid})["ok"])
                    self.assertFalse(self.cmd("drop_queue", {"id": qid})["ok"])
                    self.assertFalse(self.cmd("edit_queue", {"id": qid, "text": "edit"})["ok"])
                finally:
                    release.set()
                    first.result()
        self.assertEqual(self.send.call_count, 100)
        self.assertEqual(sum(e["kind"] == "queue_sent" for e in self.store.list_events(500)), 100)

    def test_fairness_and_lookup(self):
        self.scan.return_value.append(dict(self.pane, pane_id="%2", pane_pid=102, session="two"))
        self.d.poll_once()
        self.state("running")
        for i in range(40):
            self.enqueue()
        self.enqueue("%2", "ready")
        for i in range(60):
            last = self.enqueue()
        self.d._dispatch_queue()
        self.send.assert_called_once_with("%2", "ready", enter=True)
        self.assertEqual(len(self.cmd("queue", {"status": "all"})["items"]), 101)
        self.assertTrue(self.cmd("send_queue_now", {"id": last})["ok"])

    def test_pause_on_approval_and_reused_pane(self):
        self.enqueue()
        self.state("waiting_input")
        self.d._dispatch_queue()
        self.send.assert_not_called()
        self.pane["pane_pid"] += 1
        self.d.poll_once()
        self.send.assert_not_called()
        self.assertNotEqual(self.store.list_queue("")[0]["status"], "sent")

    def test_tmux_failure_then_actual_exit(self):
        self.enqueue()
        self.scan.side_effect = self.original_list
        with patch.object(tmux_ctl, "_run", return_value=(124, "", "timeout")):
            self.d.poll_once()
        self.assertTrue(self.store.get_pane("%1")["alive"])
        self.assertEqual(len(self.store.list_queue()), 1)
        self.scan.side_effect = None
        self.capture.return_value = (False, "timeout")
        self.d.poll_once()
        self.send.assert_not_called()
        self.scan.return_value = []
        self.d.poll_once()
        self.d.poll_once()
        self.assertEqual(sum(e["new_status"] == "exited" and e["kind"] == "transition"
                             for e in self.store.list_events()), 1)

    original_list = staticmethod(tmux_ctl.list_panes)

    def test_hook_wins_over_stale_snapshot(self):
        self.state("running")

        def capture(*args, **kwargs):
            self.capture.side_effect = None
            self.cmd("hook", dict(tool="claude", event="Stop", pane_id="%1"))
            return True, "stale output"

        self.capture.side_effect = capture
        self.d.poll_once()
        rec = self.store.get_pane("%1")
        self.assertEqual(rec["status"], "done")
        self.assertGreater(rec["last_hook_at"], 0)
        self.d.notifier.notify.assert_called_once()

    def test_legacy_data_restart_and_rollback(self):
        import sqlite3
        from ai_panel.store import StateStore
        path = os.path.join(os.environ["AI_PANEL_HOME"], "legacy.db")
        conn = sqlite3.connect(path)
        conn.executescript("""
            CREATE TABLE command_queue (id INTEGER PRIMARY KEY, target TEXT, text TEXT,
                force INTEGER, source TEXT, status TEXT, created_at REAL, sent_at REAL, result TEXT);
            INSERT INTO command_queue VALUES (1,'%1','draft',0,'web:a','pending',1,NULL,'');
            INSERT INTO command_queue VALUES (2,'%1','done',0,'cli','sent',2,3,'ok');
            PRAGMA user_version=3;
        """)
        conn.close()
        for _ in range(2):
            st = StateStore(path)
            try:
                st.recover_queue()
                self.assertFalse(st.queue_heads())
                self.assertEqual(st.get_queue_item(1)["status"], "review")
                self.assertEqual(st.get_queue_item(1)["text"], "draft")
                self.assertEqual(st.get_queue_item(2)["status"], "sent")
            finally:
                st.close()
        # Simulate the v3 dispatch query after rollback: it must not replay either item.
        conn = sqlite3.connect(path)
        self.assertEqual(conn.execute("SELECT * FROM command_queue WHERE status='pending'").fetchall(), [])
        conn.close()

    def test_explicit_retry_is_bound_to_one_failed_attempt(self):
        qid = self.enqueue()
        self.send.return_value = (False, "not sent")
        self.d._dispatch_queue()
        failed = self.store.get_queue_item(qid)
        self.assertEqual(failed["status"], "failed")
        retry = dict(id=qid, retry_failed_at=failed["sent_at"])
        self.assertFalse(self.cmd("send_queue_now", dict(id=qid))["ok"])
        self.assertFalse(self.cmd("send_queue_now", dict(id=qid, retry_failed_at=1))["ok"])
        self.assertEqual(self.send.call_count, 1)
        self.send.return_value = (True, "ok")
        self.assertTrue(self.cmd("send_queue_now", retry)["ok"])
        self.assertFalse(self.cmd("send_queue_now", retry)["ok"])
        self.assertEqual(self.send.call_count, 2)
        self.assertEqual(self.store.get_queue_item(qid)["status"], "sent")

    def test_uncertain_delivery_is_not_replayed_or_pruned(self):
        qid = self.enqueue()
        item = self.store.claim_queue(qid)
        self.store.recover_queue()
        self.assertFalse(self.store.finish_queue(item, "sent", "stale ack"))
        self.cmd("clear_queue_history")
        self.d._dispatch_queue()
        self.send.assert_not_called()
        self.assertEqual(self.store.get_queue_item(qid)["status"], "unknown")
        self.send.return_value = (False, "unknown: Enter timeout")
        next_id = self.enqueue()
        self.d._dispatch_queue()
        unknown = self.store.get_queue_item(next_id)
        self.assertEqual(unknown["status"], "unknown")
        self.assertFalse(self.cmd("send_queue_now", dict(id=next_id, retry_failed_at=unknown["sent_at"]))["ok"])
        self.assertEqual(self.send.call_count, 1)

    def test_remote_queue_restart_and_missing_receipt(self):
        web = self.server()
        hub = web.hub
        payload = dict(node_id="remote", capabilities=["deliver_v1"],
                       panes=[dict(self.pane, tool="claude", instance="epoch", status="running")])
        hub.heartbeat(payload)
        item = a2a.send_to_agent(hub, web.router, "remote", "%1", "queued", queue=True)
        self.assertTrue(item.get("queued"))
        with patch.object(hub, "call_node", return_value={"ok": False, "error": "timeout"}) as rpc:
            self.d._dispatch_queue()
            rpc.assert_not_called()
            payload["panes"][0]["status"] = "idle"
            hub.heartbeat(payload)
            self.d._dispatch_queue()
            self.d._dispatch_queue()
            self.assertEqual(rpc.call_count, 1)
            self.assertEqual(rpc.call_args[0][1], "deliver")
            self.assertEqual(self.store.get_queue_item(item["queue_id"])["status"], "unknown")

    def test_metrics_require_auth_and_contain_no_pane_text(self):
        self.server()
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.opener.open(self.url + "/api/metrics")
        self.assertEqual(error.exception.code, 401)
        req = urllib.request.Request(self.url + "/api/metrics", headers=self.headers)
        with self.opener.open(req) as response:
            report = json.load(response)
        self.assertEqual(report["latest"]["captured"], 1)
        self.assertNotIn("ready", json.dumps(report))

    def test_targeted_poll_skips_unrelated_panes_and_queue_dispatch(self):
        self.scan.return_value = [self.pane, dict(self.pane, pane_id="%2", pane_pid=102)]
        self.d.poll_once()
        self.capture.reset_mock()
        self.d.watch_pane("%2")
        with patch.object(self.d, "_dispatch_queue") as dispatch:
            self.d.poll_once(self.d._focused())
        dispatch.assert_not_called()
        self.assertEqual(self.capture.call_count, 1)
        self.assertEqual(self.capture.call_args[0][0], "%2")
        self.assertEqual(self.store.get_pane("%1")["alive"], 1)

    def test_delta_replay_change_delete_and_gap(self):
        web = self.server()
        base = web._get_state_snapshot()["sig"]
        web.hub.heartbeat(dict(node_id="node", panes=[dict(self.pane, status="idle")]))
        second = web._get_state_snapshot()
        event = web.state_event(base, second)
        self.assertEqual(event["delta"]["upsert"][0]["remote_key"], "node::%1")
        self.assertNotIn("delta", web.state_event("invalid", second))
        web.hub.heartbeat(dict(node_id="node", panes=[]))
        last = web._get_state_snapshot()
        self.assertEqual(web.state_event(second["sig"], last)["delta"]["removed"], ["node::%1"])
        req = urllib.request.Request(self.url + "/api/events_stream?since=" + second["sig"], headers=self.headers)
        with self.opener.open(req, timeout=4) as stream:
            event = next(json.loads(x[5:]) for x in stream if x.startswith(b"data:"))
        self.assertEqual(event["delta"]["base"], second["sig"])
        self.assertEqual(event["delta"]["removed"], ["node::%1"])

    def test_sse_stream_carries_consecutive_pane_keys(self):
        web = self.server()
        req = urllib.request.Request(self.url + "/api/events_stream", headers=self.headers)
        with self.opener.open(req, timeout=5) as stream:
            def receive():
                for line in stream:
                    if line.startswith(b"data:"):
                        return json.loads(line[5:])["changed_keys"]
            self.assertEqual(receive(), ["*"])
            for status in ("running", "done"):
                self.state(status)
                web.notify_state_change(["local::%1"])
                self.assertEqual(receive(), ["local::%1"])
            web.hub.heartbeat(dict(node_id="other", panes=[dict(self.pane, status="idle")]))
            self.assertEqual(receive(), ["other::%1"])

    def test_local_cli_uses_generated_token_only_for_local_hub(self):
        from ai_panel.__main__ import hub_credentials, main
        from types import SimpleNamespace
        from contextlib import redirect_stdout
        import io
        web = self.server()
        cfg = self.d.cfg
        cfg["web"]["port"] = web._server.server_address[1]
        with patch.dict(os.environ, {"AI_PANEL_TOKEN": "", "AI_PANEL_HUB": ""}):
            with patch("ai_panel.__main__.load_config", return_value=cfg), redirect_stdout(io.StringIO()):
                self.assertEqual(main(["a2a", "list"]), 0)
            _, tok = hub_credentials(SimpleNamespace(hub="https://example.test", token=""), cfg)
            self.assertFalse(tok)

    def test_agent_receipts_and_instance_checks(self):
        agent = ai_panel_agent.RemoteAgent("http://localhost", "test", "remote")
        agent.state["%1"] = {"status": "idle"}
        args = dict(target="%1", instance="epoch", command_id="cmd", text="hi", auto=True)
        with patch.object(ai_panel_agent, "run_cmd", return_value=(0, "epoch", "")), \
             patch.object(ai_panel_agent, "inject_input", return_value=(True, "ok")) as inject:
            self.assertTrue(agent.exec_command("deliver", args)["ok"])
            self.assertTrue(agent.exec_command("deliver", args)["ok"])
            self.assertFalse(agent.exec_command("deliver", dict(args, command_id="other", instance="different", auto=False))["ok"])
            inject.assert_called_once()

    def test_a2a_local_tail_only(self):
        web = self.server()
        pane = dict(self.pane, node_id="local", status="done", tool="agent")
        clock = iter(range(40))
        with patch.object(a2a, "resolve_agent", return_value=(pane, "")), \
             patch.object(a2a, "get_agent_transcript", return_value={"available": False}), \
             patch.object(a2a, "send_to_agent", return_value={"ok": True}), \
             patch.object(a2a, "get_agent_tail", side_effect=[{"ok": True, "text": "before"}] +
                          [{"ok": True, "text": "before\nanswer"}] * 10), patch.object(a2a, "time") as t:
            t.time.side_effect = clock
            res = a2a.call_and_wait(web.hub, web.router, "local", "%1", "hi", timeout_sec=12)
            self.assertFalse(res["timed_out"])
            self.assertEqual(res["reply"], "answer")

    def test_http_agent_poll_and_result_do_not_block_local_queue(self):
        web = self.server()
        agent = ai_panel_agent.RemoteAgent(self.url, web.agent_token, "remote")
        agent.state["%1"] = {"status": "idle"}
        hb = dict(node_id="remote", capabilities=["deliver_v1"], version=ai_panel_agent.AGENT_VERSION,
                  panes=[dict(self.pane, tool="claude", instance="epoch", status="idle")])
        agent._http("POST", "/api/agent/heartbeat", hb)
        msg = agent._http("POST", "/api/a2a/send", dict(node="remote", target="%1", text="hi", queue=True))
        self.assertTrue(msg["queued"])
        local_id = self.enqueue()
        self.d.router.queue.start()
        try:
            self.d._dispatch_queue()
            self.assertEqual(self.store.get_queue_item(local_id)["status"], "sent")
            cmd = agent._http("GET", "/api/agent/poll?node=remote&timeout=2")["command"]
            self.assertEqual(cmd["cmd"], "deliver")
            with patch.object(ai_panel_agent, "run_cmd", return_value=(0, "epoch", "")), \
                 patch.object(ai_panel_agent, "inject_input", return_value=(True, "ok")) as inject:
                agent._run_rpc(cmd)
                inject.assert_called_once()
        finally:
            self.d.router.queue.stop()
        self.assertEqual(self.store.get_queue_item(msg["queue_id"])["status"], "sent")
        self.send.assert_called_once()

    def test_queue_status_change_during_claim(self):
        qid = self.enqueue()
        claim = self.store.claim_queue

        def update(pid):
            result = claim(pid)
            self.state("waiting_input")
            return result

        with patch.object(self.store, "claim_queue", side_effect=update):
            self.d._dispatch_queue()
        self.assertEqual(self.store.get_queue_item(qid)["status"], "pending")
        self.send.assert_not_called()
        self.assertTrue(self.cmd("drop_queue", dict(id=qid))["ok"])
        self.assertIsNone(claim(qid))

    def test_hook_rebases_when_poll_commits_during_capture(self):
        self.state("running")

        def update(*args, **kwargs):
            pane = self.store.get_pane("%1")
            self.store.upsert_pane(dict(pane, title="poll metadata"))
            return True, "done"

        self.capture.side_effect = update
        self.assertTrue(self.cmd("hook", dict(tool="claude", event="Stop", pane_id="%1"))["ok"])
        self.assertEqual(self.store.get_pane("%1")["status"], "done")
        self.assertEqual(self.store.get_pane("%1")["title"], "poll metadata")
        self.d.notifier.notify.assert_called_once()

    def test_four_cli_profiles_and_stale_agent(self):
        from ai_panel import agent_shared, detector
        self.assertEqual(agent_shared.CLI_PROFILES, ai_panel_agent.CLI_PROFILES)
        native = "/home/user/.local/share/claude/versions/2.1.334"
        self.assertEqual(detector.detect_tool("2.1.334", "", [(1, "2.1.334", native)]), "claude")
        self.assertEqual(ai_panel_agent.detect_tool(1, "2.1.334", "", {1: ("2.1.334", native)}, {}), "claude")
        self.assertIsNone(detector.detect_tool("bash", "", [(1, "bash", "bash -c " + native)]))
        for cmd, tool, transcript in [("ducc","claude",True), ("codex","codex",True),
                                      ("agy","agy",True), ("cursor-agent","agent",False)]:
            self.assertEqual(detector.detect_tool(cmd, "", []), tool)
            self.assertEqual(ai_panel_agent.detect_tool(1, cmd, "", {}, {}), tool)
            self.assertEqual(ai_panel_agent.supports_transcript(tool), transcript)
        agent = ai_panel_agent.RemoteAgent("http://localhost", "test", "remote")
        with patch.object(ai_panel_agent, "list_tmux_panes", return_value=[dict(self.pane, instance="epoch")]), \
             patch.object(ai_panel_agent, "proc_tree", return_value=({}, {})), \
             patch.object(ai_panel_agent, "run_cmd", side_effect=[(0, "ready", ""), (124, "", "timeout")]):
            prev = agent.scan_panes()[0]
            stale = agent.scan_panes()[0]
            self.assertTrue(stale["stale"])
            self.assertEqual(stale["last_summary"], prev["last_summary"])
            self.assertFalse(agent.exec_command("deliver", dict(target="%1", text="hi", auto=True,
                                                               command_id="test", instance="epoch"))["ok"])

    def test_task_http_auth_and_instance_guard(self):
        web = self.server()
        data = dict(action="create", title="test", project="test",
                    steps=[dict(target="%1", node="local", instance="epoch", prompt="test")])
        req = urllib.request.Request(self.url + "/api/tasks", json.dumps(data).encode(),
                                     {"Cookie": self.headers["Cookie"]})
        with self.assertRaises(urllib.error.HTTPError) as err:
            self.opener.open(req, timeout=3)
        self.assertEqual(err.exception.code, 403)
        err.exception.close()
        self.scan.return_value = [dict(self.pane, instance="epoch")]
        self.d.poll_once()
        req = urllib.request.Request(self.url + "/api/tasks", json.dumps(data).encode(), self.headers)
        with self.opener.open(req, timeout=3) as resp:
            created = json.load(resp)["task"]
        self.assertEqual(created["state"], "draft")
        req = urllib.request.Request(self.url + "/api/tasks", headers=self.headers)
        with self.opener.open(req, timeout=3) as resp:
            self.assertEqual(json.load(resp)["tasks"][0]["id"], created["id"])
        spec = dict(action="save_draft", project="P", title="DAG",
                    nodes=[dict(data["steps"][0], key="a")])
        for action in ("validate", "save_draft"):
            req = urllib.request.Request(self.url + "/api/tasks", json.dumps(dict(spec, action=action)).encode(),
                                         self.headers)
            with self.opener.open(req, timeout=3) as resp:
                result = json.load(resp)
            if action == "validate":
                self.assertEqual(result["report"]["errors"], [])
        draft = result["task"]
        path = "/api/tasks/detail?id=" + draft["id"]
        for url, field in (("/api/tasks?view=summary", "tasks"), (path, "task"),
                           (path + "&since_revision=" + str(draft["revision"]), "unchanged")):
            with self.opener.open(urllib.request.Request(self.url + url, headers=self.headers), timeout=3) as resp:
                result = json.load(resp)
            self.assertTrue(result[field])
            if field == "tasks":
                self.assertNotIn("prompt", result[field][0]["steps"][0])
            if field == "unchanged":
                self.assertIsNone(result["task"])
        self.assertFalse(self.cmd("send", dict(target="%1", text="test", instance="reused"))["ok"])
        self.send.assert_not_called()

    def test_lazy_features_versioned_and_boot_budget(self):
        from ai_panel import web_static
        web = self.server()
        self.assertLess(len(web._js_gz), 202149 * .8)
        self.assertNotIn("function startTasks(", web_static.BOOT_JS)
        for name, version in web_static.FEATURE_VERSIONS.items():
            path = "/static/{}.js?v={}".format(name, version)
            with self.opener.open(self.url + path, timeout=3) as resp:
                self.assertEqual(resp.read(), web_static.FEATURE_JS[name])
                self.assertIn("immutable", resp.headers["Cache-Control"])

    def test_local_a2a_queue_busy_then_idle_fifo(self):
        web = self.server()
        self.state("running")
        for text in ("first", "second"):
            res = a2a.send_to_agent(web.hub, web.router, "local", "%1", text, tag_sender=False, queue=True)
            self.assertTrue(res["queued"])
        self.d._dispatch_queue()
        self.send.assert_not_called()
        for n, text in enumerate(("first", "second"), 1):
            self.state("idle")
            self.d._dispatch_queue()
            self.d._dispatch_queue()
            self.assertEqual(self.send.call_count, n)
            self.send.assert_called_with("%1", text, enter=True)

    def test_partial_input_never_retries_paste(self):
        from ai_panel.agent_shared import inject_input
        for replies in [[0, 124, 0], [0, 0, 124]]:
            calls = []

            def run(args, **kwargs):
                calls.append(args[1])
                return replies.pop(0), "", "timeout"

            ok, msg = inject_input(run, "%1", "test")
            self.assertFalse(ok)
            self.assertTrue(msg.startswith("unknown:"))
            self.assertEqual(calls.count("paste-buffer"), 1)

    def test_missing_process_tree_cannot_close_wrapped_session(self):
        self.pane["current_command"] = "bash"
        self.enqueue()
        self.d.poll_once()
        pane = self.store.get_pane("%1")
        self.assertTrue(pane["stale"])
        self.assertTrue(pane["alive"])
        self.send.assert_not_called()
