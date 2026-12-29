"""Paging uses normalized, redacted messages on the Hub and standalone Agent."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from ai_panel import transcript
from scripts import ai_panel_agent as agent


def sample(i):
    if i % 2 == 0:
        return dict(type="USER_INPUT", content="重复提问", created_at=str(i // 4))
    return dict(type="PLANNER_RESPONSE", content=("Answer %d\n\n" % i) + ("Detailed output " * 35)
                + "\n\n" + chr(96) * 3 + "js\nconst n = %d;\n" % i + chr(96) * 3
                + "\n\n![Screenshot](./test.png)", created_at=str(i // 4))


def fixture(path):
    path.write_text("".join(json.dumps(sample(i)) + "\n" for i in range(500)), encoding="utf-8")


class TestPages(unittest.TestCase):
    def test_lru_history_bound(self):
        from collections import OrderedDict
        for mod in (transcript, agent):
            cache = OrderedDict((("codex", i, 80), {}) for i in range(3))
            for i in range(9):
                cache["codex", i, 1000] = {}
            cache.move_to_end(("codex", 0, 1000))
            mod.trim_transcript_cache(cache, 64)
            self.assertEqual(len(cache), 11)
            self.assertNotIn(("codex", 1, 1000), cache)
            self.assertIn(("codex", 1, 80), cache)

    def test_paged_transcript(self):
        for mod in (transcript, agent):
            with self.subTest(mod=mod.__name__), tempfile.TemporaryDirectory() as td:
                fp = Path(td) / "test.jsonl"
                fixture(fp)
                with patch.object(mod, "_find_agy_transcript", return_value=str(fp)):
                    full = mod._parse_agy_transcript(td, history=True)
                    old = mod._parse_agy_transcript(td)
                    self.assertEqual(len(old["messages"]), 80)
                    self.assertNotIn("mid", old["messages"][0])
                    page = mod.transcript_page(full, 24)
                    self.assertEqual(page["message_count"], 500)
                    self.assertEqual(len(page["messages"]), 24)
                    self.assertLess(len(json.dumps(page)), len(json.dumps(old)) * .6)
                    ids = [m["mid"] for m in page["messages"]]
                    self.assertEqual(len(set(ids)), 24)
                    with fp.open("a") as out:
                        out.write(json.dumps(sample(500)) + "\n")
                    new = mod._parse_agy_transcript(td, history=True)
                    self.assertTrue(mod.transcript_page(new, 24, "invalid")["cursor_expired"])
                    self.assertEqual(mod.transcript_page(new, 24, anchor=ids[0])["messages"][0]["mid"], ids[0])
                    while page["before"]:
                        page = mod.transcript_page(new, 24, page["before"])
                        ids[:0] = [m["mid"] for m in page["messages"]]
                    self.assertEqual(len(set(ids)), 500)
                    self.assertEqual(ids, [m["mid"] for m in full["messages"]])
