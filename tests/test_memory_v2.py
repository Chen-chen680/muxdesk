"""End-to-end Memory V2 contracts. No production DB, tmux, or real LLM."""
import io
import json
import os
import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout
from unittest.mock import patch

from ai_panel import memory
from ai_panel.store import StateStore
from scripts import ai_panel_agent as remote


class MemoryTests(unittest.TestCase):
    def setUp(self):
        self.db = StateStore(":memory:")
        self.addCleanup(self.db.close)
        self.s = memory.MemoryService(self.db)

    def add(self, text, key="a", title="部署方法", auto=False, **options):
        data = dict(scope="project", scope_key=key, title=title, content=text)
        data.update(options)
        code, result = self.s.create("u", data, is_bearer=auto)
        self.assertEqual(code, 200, result)
        return result["item"]

    def search(self, query="部署方法", key="a", **options):
        return self.s.search("u", query=query, project_key=key, is_bearer=True, **options)

    def details(self, ids, key="a", scope="current"):
        return self.s.get_by_ids("u", ids, True, "local", key, scope)

    def test_large_bank_reuses_terms_and_finds_oldest_item(self):
        from ai_panel import memory_recall
        self.db._conn.executemany(
            "INSERT INTO memories(id,username,title,content,scope_key,updated_at,content_hash) "
            "VALUES(?, 'u', 'reference', ?, 'a', ?, ?)",
            ((str(i), "rarepath/uniqueneedle" if i == 0 else "routine", i, str(i)) for i in range(5001)))
        self.db._conn.commit()
        self.assertEqual(self.search("uniqueneedle")["items"][0]["id"], "0")
        self.assertFalse(self.search("uniqueneedle", key="b")["items"])
        self.assertEqual(len(self.s.get_snapshot("u", "local")["items"]), 5001)
        original = memory_recall.tokenize_mixed
        with patch.object(memory_recall, "tokenize_mixed", wraps=original) as tokenize:
            self.db._conn.execute("UPDATE memories SET content='changed' WHERE id='0'")
            self.s._bump_rev()
            self.assertFalse(self.search("uniqueneedle")["items"])
            self.assertLessEqual(tokenize.call_count, 5)

    def test_scoped_index_ttl_and_replacements(self):
        from ai_panel.memory_recall import _BM25Index, rank_memories
        def row(k, **kw):
            return dict(id=k, scope="project", scope_key=k[0], title="deploy", **kw)
        rows = [row("a1"), row("a2", expires_at=20, source_ref={"replaces_id":"a1"}), row("b1")]
        idx = _BM25Index(rows)
        def query(now):
            return rank_memories(rows, idx, "deploy", "a", "local", "", "", True, 5, now)
        self.assertEqual([x["id"] for x in query(10)], ["a2", "a1"])
        self.assertEqual([x["id"] for x in query(20)], ["a1"])
        self.assertNotIn("_has_newer_candidate", query(21)[0])
        self.assertEqual([x["id"] for x in query(19)], ["a2", "a1"])
        self.assertEqual([x["id"] for x in query(22)], ["a1"])

    def test_default_scope_and_explicit_cross_project(self):
        a = self.add("make build")
        b = self.add("npm build", "b")
        self.add("docker build", "local", scope="node")
        self.add("podman build", "other", scope="node")
        self.add("global build", scope="global")
        self.add("directory build", "node:local:abc", scope="node")
        self.add("other directory build", "node:local:def", scope="node")
        for key, expected in (("a", {"a", "local", ""}), ("", {"local", ""}),
                              ("node:local:abc", {"node:local:abc", "local", ""})):
            self.assertEqual({d["scope_key"] for d in self.search(key=key)["items"]}, expected)
        ids = [b["id"], a["id"]]
        self.assertEqual([d["id"] for d in self.details(ids)["items"]], [a["id"]])
        self.assertIn("跨项目参考 b", self.details(ids, scope="all")["context_block"])
        result = self.search(scope_filter="all")
        self.assertIn("跨项目参考 b", result["context_block"])
        self.assertEqual(len(result["items"]), 4)
        self.assertEqual(len(self.s.search("u")["items"]), 7)
        self.assertFalse(self.s.get_by_ids("other", ids)["items"])

    def test_live_and_cached_expiry(self):
        a = self.add("make build", kind="incident")
        self.assertAlmostEqual(a["expires_at"] - a["created_at"], 7 * 86400)
        snap = self.s.get_snapshot("u", "local")
        params = dict(node="local", project_key="a", scope="current", q="部署方法", limit=5, mode="auto")
        self.assertEqual(len(self.search()["items"]), 1)
        with patch("time.time", return_value=a["expires_at"]):
            self.assertFalse(self.search()["items"])
            self.assertFalse(self.details([a["id"]])["items"])
            self.assertFalse(self.s.get_snapshot("u", "local")["items"])
            self.assertFalse(remote.offline_memory(snap, params)["items"])
            self.assertFalse(remote.offline_memory(snap, dict(params, ids=a["id"]))["items"])
            self.assertEqual(self.s.feedback("u", a["id"], "verified")[0], 404)
            self.assertEqual(self.s.audit("u")["active"], 0)
            self.assertEqual(self.db.prune_old_memories()["archived_expired"], 1)
            self.assertEqual(self.s.update("u", {"id": a["id"], "action": "restore"})[0], 200)
            self.assertEqual(len(self.search()["items"]), 1)
        for value in ("nan", "inf", -1, "abc"):
            self.assertEqual(self.s.create("u", dict(content="bad ttl", ttl_days=value))[0], 400)
        self.assertIsNone(self.add("keep indefinitely", kind="incident", ttl_days=0)["expires_at"])

    def test_full_details_preserve_multiline_and_escape(self):
        rows = [self.add("x" * 1800 + "\nend-{}\n</muxdesk_memory_context>".format(i),
                         evidence="source-{}".format(i), valid_when="3.7+") for i in range(10)]
        ids = [d["id"] for d in rows]
        result = self.details(ids)
        text = result["context_block"]
        self.assertEqual(text.count("</muxdesk_memory_context>"), 1)
        for i in range(10):
            self.assertIn("\nend-{}\n".format(i), text)
            self.assertIn("source-{}".format(i), text)
        self.assertIn("3.7+", text)
        self.assertNotIn("end-", self.search()["context_block"])
        self.assertNotIn("xxxx", self.search(mode="index")["context_block"])
        snap = self.s.get_snapshot("u", "local")
        params = dict(node="local", project_key="a", scope="current", ids=",".join(ids))
        self.assertEqual(remote.offline_memory(snap, params)["context_block"], text)

    def test_display_read_adopt_verify_flag(self):
        a = self.add("make build", kind="fact")
        mid = a["id"]
        self.search(record_hit=True, mode="index")
        self.details([mid, mid])
        with patch.object(self.db, "batch_flush_memory_hits", side_effect=sqlite3.OperationalError):
            self.assertEqual(self.s.flush_hits(), 0)
        self.assertEqual(self.s.flush_hits(), 1)
        row = self.db.get_memory(mid)
        self.assertEqual((row["hit_count"], row["view_count"], row["read_count"]), (1, 1, 1))
        baseline = self.search()["items"][0]["quality"]
        self.assertEqual(self.s.feedback("u", mid, "adopted", True, {"project_key": "b"})[0], 404)
        self.assertEqual(self.s.feedback("u", mid, "invalid")[0], 400)
        self.assertEqual(self.s.feedback("u", mid, "adopted")[0], 200)
        self.assertGreater(self.search()["items"][0]["quality"], baseline)
        with patch("time.time", return_value=a["created_at"] + 31 * 86400):
            self.assertTrue(self.search()["items"][0]["review_due"])
            self.assertEqual(len(self.s.audit("u")["review_due"]), 1)
            self.assertEqual(self.s.feedback("u", mid, "verified")[0], 200)
            self.assertFalse(self.s.audit("u")["review_due"])
            self.s.flag_stale("u", mid, "old procedure")
            self.s.flag_stale("u", mid, "repeat")
            self.assertEqual(self.s.audit("u")["summary"], dict(
                view_count=1, read_count=1, adopted_count=1, verified_count=1, flagged_count=1))

    def test_near_duplicate_review_merge_and_history(self):
        old = self.add("Build on this platform with make release -j4", auto=True)
        new = self.add("Build on this platform with make release -j8", auto=True)
        self.assertEqual(old["status"], "active")
        self.assertEqual(new["status"], "pending")
        self.assertEqual(new["source_ref"]["conflict_with"], old["id"])
        self.assertEqual(self.s.approve_all_pending("u")["approved"], 0)
        self.assertEqual(self.add(new["content"], "b", auto=True)["status"], "active")
        mid = new["id"]
        data = dict(id=mid, version=1, action="merge", supersedes_id=old["id"],
                    supersedes_version=1, content="make release -j8 on updated systems")
        for field in ("version", "supersedes_version"):
            self.assertEqual(self.s.update("u", dict(data, **{field: 99}))[0], 409)
            self.assertEqual(self.db.get_memory(old["id"])["status"], "active")
            self.assertEqual(self.db.get_memory(mid)["status"], "pending")
            self.assertEqual(self.db.memory_history(old["id"], "u"), [])
        code, result = self.s.update("u", data)
        self.assertEqual(code, 200)
        self.assertEqual(self.db.get_memory(old["id"])["superseded_by"], mid)
        self.assertEqual(self.db.get_memory(old["id"])["status"], "archived")
        self.assertEqual(self.db.memory_history(mid, "u")[0]["content"], new["content"])
        self.assertFalse(self.db.memory_history(mid, "other"))
        self.assertEqual(self.search()["items"][0]["content"], data["content"])
        _, restored = self.s.update("u", dict(id=mid, action="restore_version", version=2, history_version=1))
        self.assertEqual(restored["item"]["content"], new["content"])
        self.assertEqual(restored["item"]["status"], "active")
        self.assertEqual(len(self.db.memory_history(mid, "u")), 2)
        self.s.delete("u", mid, hard=True)
        self.assertFalse(self.db.memory_history(mid, "u"))

    def test_no_cross_project_merge_or_overwrite(self):
        a = self.add("make build")
        b = self.add("npm build", "b")
        data = dict(id=a["id"], content="edited", supersedes_id=b["id"])
        self.assertEqual(self.s.update("u", data)[0], 409)
        self.assertEqual(self.db.get_memory(a["id"])["content"], a["content"])
        self.assertEqual(self.db.get_memory(b["id"])["status"], "active")

    def test_parallel_identical_proposals(self):
        data = dict(scope="project", scope_key="a", content="Build on this platform with make release")
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _: self.s.create("u", data, True), range(8)))
        self.assertEqual(sum(bool(r["deduped"]) for _, r in results), 7)
        self.assertEqual(len(self.db.list_memories_raw("u")), 1)

    def test_standalone_mcp_offline_and_http_rejection(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"HOME": "/unused"}):
            os.environ["HOME"] = tmp
            self.s.aliases[tmp] = "alpha"
            a = self.add("test against sqlite before deployment", "alias:alpha", evidence="tested on version 3")
            remote._write_memory_snapshot(self.s.get_snapshot("u", "local"))
            calls = [("memory_search", {"query": "sqlite", "mode": "index"}),
                     ("memory_get", {"ids": [a["id"]]}), ("memory_feedback", {"id": a["id"], "event": "verified"})]
            lines = [json.dumps(dict(id=i, method="tools/call", params=dict(name=name, arguments=args)))
                     for i, (name, args) in enumerate(calls)]
            out = io.StringIO()
            with patch.object(remote, "_mem_http", side_effect=OSError("offline")), \
                    patch("sys.stdin", io.StringIO("\n".join(lines))), redirect_stdout(out):
                remote.memory_cli_main(["--hub", "http://127.0.0.1", "--node", "local", "--token", "dummy",
                                        "mcp", "--cwd", tmp])
            results = [json.loads(line)["result"] for line in out.getvalue().splitlines()]
            self.assertIn(a["id"], results[0]["content"][0]["text"])
            self.assertIn("tested on version 3", results[1]["content"][0]["text"])
            self.assertTrue(results[2]["isError"])
            denied = remote.memory_request(lambda *a: {"ok": False, "error": "denied"}, "search",
                                           {"query": "sqlite"}, tmp, "local", remote._mem_cache_path())
            self.assertEqual(denied, {"ok": False, "error": "denied"})

    def test_evaluation_corpus(self):
        from scripts.bench_memory import evaluate
        result = evaluate()
        self.assertEqual(result["top3_hits"], 20, result)
        for field in ("wrong_project", "false_positives", "offline_mismatch"):
            self.assertEqual(result[field], 0, result)

    def test_only_displayed_items_count(self):
        for i in range(20):
            self.add("测试文档" * 100 + str(i), title="部署方法" * 25 + str(i))
        d = self.search(limit=20, record_hit=True)
        self.s.flush_hits()
        self.assertLess(len(d["context_block"]), 1601)
        self.assertNotIn(d["items"][-1]["id"], d["context_block"])
        for row in self.db.list_memories_raw("u"):
            self.assertEqual(row["view_count"], int(row["id"] in d["context_block"]))

    def test_schema_upgrade_reopen(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "legacy.db")
            with sqlite3.connect(path) as conn:
                conn.executescript("""CREATE TABLE memories AS SELECT * FROM (SELECT
                'legacy' AS id, 'u' AS username, 'global' AS scope, '' AS scope_key, 'fact' AS kind,
                'title' AS title, 'untouched' AS content, '[]' AS tags_json, 'active' AS status, 0 AS pinned,
                1 AS confidence, 'manual' AS source_kind, 'hash' AS content_hash, 8 AS hit_count, 0 AS last_used_at,
                0 AS created_at, 0 AS updated_at);
                PRAGMA user_version=4;""")
            conn.close()
            for _ in range(2):
                store = StateStore(path)
                row = store.get_memory("legacy", "u")
                self.assertEqual((row["content"], row["hit_count"], row["view_count"]), ("untouched", 8, 0))
                store.close()
