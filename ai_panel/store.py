"""SQLite persistence layer for pane states, events, mutes, cooldowns, and command queue."""

import json
import sqlite3
import threading
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, username TEXT NOT NULL, updated REAL NOT NULL,
    state TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(username, updated);

CREATE TABLE IF NOT EXISTS panes (
    pane_id TEXT PRIMARY KEY,
    session TEXT NOT NULL,
    window_index INTEGER NOT NULL DEFAULT 1,
    pane_index INTEGER NOT NULL DEFAULT 1,
    target TEXT NOT NULL,
    tool TEXT NOT NULL,
    status TEXT NOT NULL,
    prev_status TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'poll',
    title TEXT NOT NULL DEFAULT '',
    cwd TEXT NOT NULL DEFAULT '',
    pane_pid INTEGER NOT NULL DEFAULT 0,
    status_since REAL NOT NULL DEFAULT 0,
    last_change_at REAL NOT NULL DEFAULT 0,
    last_output_hash TEXT NOT NULL DEFAULT '',
    last_hook_at REAL NOT NULL DEFAULT 0,
    last_seen_at REAL NOT NULL DEFAULT 0,
    last_summary TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT '',
    stuck_notified_at REAL NOT NULL DEFAULT 0,
    alive INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    kind TEXT NOT NULL,
    session TEXT NOT NULL DEFAULT '',
    pane_id TEXT NOT NULL DEFAULT '',
    tool TEXT NOT NULL DEFAULT '',
    old_status TEXT NOT NULL DEFAULT '',
    new_status TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    meta_json TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts DESC);
CREATE INDEX IF NOT EXISTS idx_events_pane ON events(pane_id, ts DESC);

CREATE TABLE IF NOT EXISTS mutes (
    target_key TEXT PRIMARY KEY,
    until_ts REAL,
    reason TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS notify_state (
    key TEXT PRIMARY KEY,
    last_sent_at REAL NOT NULL DEFAULT 0,
    last_status TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS command_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target TEXT NOT NULL,
    text TEXT NOT NULL,
    force INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'cli',
    status TEXT NOT NULL DEFAULT 'pending',
    created_at REAL NOT NULL,
    sent_at REAL,
    result TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_queue_status ON command_queue(status, created_at ASC);

CREATE TABLE IF NOT EXISTS web_sessions (
    token TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    expires_at REAL NOT NULL,
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS nodes (
    node_id TEXT PRIMARY KEY,
    hostname TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    remote_ip TEXT NOT NULL DEFAULT '',
    version TEXT NOT NULL DEFAULT '',
    last_seen REAL NOT NULL DEFAULT 0,
    counts_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS user_prefs (
    username TEXT PRIMARY KEY,
    prefs_json TEXT NOT NULL DEFAULT '{}',
    updated_at REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bookmarks (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL DEFAULT '',
    sig TEXT NOT NULL DEFAULT '',
    remote_key TEXT NOT NULL DEFAULT '',
    node_id TEXT NOT NULL DEFAULT '',
    session TEXT NOT NULL DEFAULT '',
    tool TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'assistant',
    snippet INTEGER NOT NULL DEFAULT 0,
    text TEXT NOT NULL DEFAULT '',
    ts TEXT NOT NULL DEFAULT '',
    saved_at REAL NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_bookmarks_user ON bookmarks(username, saved_at DESC);

CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL DEFAULT '',
    scope TEXT NOT NULL DEFAULT 'project',
    scope_key TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL DEFAULT 'gotcha',
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    tags_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'active',
    pinned INTEGER NOT NULL DEFAULT 0,
    confidence REAL NOT NULL DEFAULT 1.0,
    source_kind TEXT NOT NULL DEFAULT 'manual',
    source_ref_json TEXT NOT NULL DEFAULT '{}',
    content_hash TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    updated_by TEXT NOT NULL DEFAULT '',
    superseded_by TEXT NOT NULL DEFAULT '',
    hit_count INTEGER NOT NULL DEFAULT 0,
    last_used_at REAL NOT NULL DEFAULT 0,
    last_verified_at REAL NOT NULL DEFAULT 0,
    created_at REAL NOT NULL DEFAULT 0,
    updated_at REAL NOT NULL DEFAULT 0,
    expires_at REAL
);

CREATE INDEX IF NOT EXISTS idx_mem_scope_status ON memories(username, scope, scope_key, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_mem_hash ON memories(content_hash);

CREATE TABLE IF NOT EXISTS memory_history (
    memory_id TEXT NOT NULL,
    username TEXT NOT NULL,
    version INTEGER NOT NULL,
    record_json TEXT NOT NULL,
    PRIMARY KEY(memory_id, username, version)
);

CREATE TRIGGER IF NOT EXISTS delete_memory_history AFTER DELETE ON memories
BEGIN
    DELETE FROM memory_history WHERE memory_id = OLD.id AND username = OLD.username;
END;

CREATE TABLE IF NOT EXISTS session_index (
    id TEXT PRIMARY KEY,
    node_id TEXT NOT NULL,
    tool TEXT NOT NULL,
    session TEXT NOT NULL DEFAULT '',
    cwd TEXT NOT NULL DEFAULT '',
    project_key TEXT NOT NULL DEFAULT '',
    source_file TEXT NOT NULL DEFAULT '',
    topic TEXT NOT NULL DEFAULT '',
    msg_count INTEGER NOT NULL DEFAULT 0,
    file_mtime REAL NOT NULL DEFAULT 0,
    indexed_at REAL NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_sidx_proj ON session_index(project_key, file_mtime DESC);
CREATE INDEX IF NOT EXISTS idx_sidx_mtime ON session_index(file_mtime DESC);
"""

SCHEMA_VERSION = 5


def pane_instance(pane):
    return json.dumps([pane.get(k) for k in ("session", "pane_pid", "tool", "instance")])


class StateStore:
    def __init__(self, db_path: str):
        self.db_path = db_path
        self._lock = threading.RLock()
        self._on_close_callbacks: List[Any] = []
        self._conn = sqlite3.connect(db_path, check_same_thread=False, timeout=10.0)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA busy_timeout=10000;")
            self._conn.execute("PRAGMA cache_size=-8000;")
            try:
                self._conn.execute("PRAGMA journal_mode=WAL;")
            except sqlite3.OperationalError:
                pass
            self._conn.execute("PRAGMA synchronous=NORMAL;")
            self._conn.executescript(SCHEMA_SQL)
            self._conn.execute("BEGIN IMMEDIATE")
            self._migrate_schema()
            self._conn.commit()

    def register_close_callback(self, fn: Any) -> None:
        with self._lock:
            if fn not in self._on_close_callbacks:
                self._on_close_callbacks.append(fn)

    def _table_columns(self, table: str) -> List[str]:
        rows = self._conn.execute("PRAGMA table_info({})".format(table)).fetchall()
        return [str(r["name"]) for r in rows]

    def _migrate_schema(self) -> None:
        row = self._conn.execute("PRAGMA user_version").fetchone()
        cur_ver = int(row[0]) if row else 0
        # Ensure columns exist idempotently even if user_version lagged behind.
        mem_cols = set(self._table_columns("memories"))
        if mem_cols:
            additions = [
                ("version", "INTEGER NOT NULL DEFAULT 1"),
                ("updated_by", "TEXT NOT NULL DEFAULT ''"),
                ("superseded_by", "TEXT NOT NULL DEFAULT ''"),
                ("last_verified_at", "REAL NOT NULL DEFAULT 0"),
                ("source_ref_json", "TEXT NOT NULL DEFAULT '{}'"),
                ("expires_at", "REAL"),
                ("view_count", "INTEGER NOT NULL DEFAULT 0"),
                ("read_count", "INTEGER NOT NULL DEFAULT 0"),
                ("adopted_count", "INTEGER NOT NULL DEFAULT 0"),
                ("verified_count", "INTEGER NOT NULL DEFAULT 0"),
                ("flagged_count", "INTEGER NOT NULL DEFAULT 0"),
            ]
            for col_name, col_def in additions:
                if col_name not in mem_cols:
                    self._conn.execute(
                        "ALTER TABLE memories ADD COLUMN {} {}".format(col_name, col_def)
                    )
        additions = {
            "panes": {"revision": "INTEGER NOT NULL DEFAULT 0", "instance": "TEXT NOT NULL DEFAULT ''",
                      "stale": "INTEGER NOT NULL DEFAULT 0"},
            "command_queue": {"instance": "TEXT NOT NULL DEFAULT ''", "claim": "TEXT NOT NULL DEFAULT ''",
                              "node": "TEXT NOT NULL DEFAULT 'local'", "enter_key": "INTEGER NOT NULL DEFAULT 1"},
        }
        for table, fields in additions.items():
            existing = self._table_columns(table)
            for name, decl in fields.items():
                if name not in existing:
                    self._conn.execute("ALTER TABLE {} ADD COLUMN {} {}".format(table, name, decl))
        if cur_ver < 4:
            # v3 stored both browser drafts and scheduled sends as pending.
            self._conn.execute("UPDATE command_queue SET status='review', result='升级前的消息，请核对后手动提交' "
                               "WHERE status='pending'")
        self._conn.execute("CREATE INDEX IF NOT EXISTS idx_queue_target ON command_queue(status,node,target,id)")
        if cur_ver < SCHEMA_VERSION:
            self._conn.execute("PRAGMA user_version={}".format(int(SCHEMA_VERSION)))

    def close(self) -> None:
        with self._lock:
            callbacks = list(self._on_close_callbacks)
        for cb in callbacks:
            try:
                cb()
            except Exception:
                pass
        with self._lock:
            self._conn.close()

    def get_pane(self, pane_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM panes WHERE pane_id = ?", (pane_id,)
            ).fetchone()
            return dict(row) if row else None

    def find_pane(self, target: str) -> Optional[Dict[str, Any]]:
        target = (target or "").strip()
        if not target:
            return None
        with self._lock:
            for sql, param in (
                ("SELECT * FROM panes WHERE pane_id = ? LIMIT 1", target),
                ("SELECT * FROM panes WHERE target = ? LIMIT 1", target),
                (
                    "SELECT * FROM panes WHERE session = ? ORDER BY alive DESC, last_seen_at DESC LIMIT 1",
                    target,
                ),
            ):
                row = self._conn.execute(sql, (param,)).fetchone()
                if row:
                    return dict(row)
            return None

    def list_panes(self, include_dead: bool = False) -> List[Dict[str, Any]]:
        with self._lock:
            if include_dead:
                rows = self._conn.execute(
                    "SELECT * FROM panes ORDER BY alive DESC, session ASC, window_index ASC, pane_index ASC"
                ).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM panes WHERE alive = 1 ORDER BY session ASC, window_index ASC, pane_index ASC"
                ).fetchall()
            return [dict(r) for r in rows]

    _PANE_COLS = (
        "pane_id", "session", "window_index", "pane_index", "target", "tool", "status",
        "prev_status", "source", "title", "cwd", "pane_pid", "status_since", "last_change_at",
        "last_output_hash", "last_hook_at", "last_seen_at", "last_summary", "last_error",
        "stuck_notified_at", "alive", "instance", "stale",
    )

    def upsert_pane(self, rec: Dict[str, Any], event=None) -> bool:
        return bool(self.upsert_panes_batch([rec], {rec["pane_id"]: event} if event else {}))

    def upsert_panes_batch(self, records, events=None):
        """Atomically accept only current snapshots, including their associated events."""
        cols = self._PANE_COLS
        applied = set()
        with self._lock, self._conn:
            for rec in records:
                key = rec["pane_id"]
                version = rec.get("revision")
                if version is None:
                    # Unversioned seed/import or a newly discovered pane.
                    current = self.get_pane(key)
                    version = current["revision"] if current else -1
                row = dict({"instance": "", "stale": 0}, **rec)
                if version == -1:
                    cur = self._conn.execute(
                        "INSERT OR IGNORE INTO panes ({}) VALUES ({})".format(
                            ",".join(cols), ",".join("?" for _ in cols)), [row[c] for c in cols])
                else:
                    cur = self._conn.execute(
                        "UPDATE panes SET {},revision=revision+1 WHERE pane_id=? AND revision=?".format(
                            ",".join(c + "=?" for c in cols[1:])),
                        [row[c] for c in cols[1:]] + [key, version])
                if cur.rowcount:
                    applied.add(key)
                    if events and events.get(key):
                        self._insert_event(**events[key])
        return applied

    def add_event(self, *args, **kwargs) -> int:
        with self._lock, self._conn:
            return self._insert_event(*args, **kwargs)

    def _insert_event(
        self,
        kind: str,
        session: str = "",
        pane_id: str = "",
        tool: str = "",
        old_status: str = "",
        new_status: str = "",
        source: str = "",
        message: str = "",
        meta: Optional[Dict[str, Any]] = None,
        ts: Optional[float] = None,
    ) -> int:
        event_ts = time.time() if ts is None else ts
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO events (ts, kind, session, pane_id, tool, old_status, new_status, source, message, meta_json) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    event_ts,
                    kind,
                    session,
                    pane_id,
                    tool,
                    old_status,
                    new_status,
                    source,
                    message,
                    json.dumps(meta or {}, ensure_ascii=False),
                ),
            )
            return int(cur.lastrowid)

    def list_events(self, limit: int = 30, pane_id: str = "") -> List[Dict[str, Any]]:
        with self._lock:
            if pane_id:
                rows = self._conn.execute(
                    "SELECT * FROM events WHERE pane_id = ? ORDER BY ts DESC, id DESC LIMIT ?",
                    (pane_id, limit),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM events ORDER BY ts DESC, id DESC LIMIT ?", (limit,)
                ).fetchall()
            return [dict(r) for r in rows]

    def prune_old_data(self, max_events: int = 5000, events_days: int = 30) -> int:
        """Delete aged or overflowing events safely (SQLite 3.6.20 compatible)."""
        deleted = 0
        now = time.time()
        with self._lock:
            if events_days > 0:
                cutoff = now - (float(events_days) * 86400.0)
                cur = self._conn.execute("DELETE FROM events WHERE ts < ?", (cutoff,))
                deleted += max(0, cur.rowcount or 0)
            if max_events > 0:
                row = self._conn.execute(
                    "SELECT id FROM events ORDER BY id DESC LIMIT 1 OFFSET ?",
                    (int(max_events),),
                ).fetchone()
                if row:
                    cur2 = self._conn.execute("DELETE FROM events WHERE id <= ?", (int(row["id"]),))
                    deleted += max(0, cur2.rowcount or 0)
            # Also drop long-expired web sessions.
            self._conn.execute("DELETE FROM web_sessions WHERE expires_at <= ?", (now,))
            if deleted > 0:
                self._conn.commit()
            else:
                self._conn.commit()
        return deleted

    def get_stats_summary(self, days: int = 7) -> Dict[str, Any]:
        """Compute daily activity, status transitions, and errors by tool."""
        span = max(1, min(int(days or 7), 30))
        now = time.time()
        cutoff = now - (span * 86400.0)
        by_day: Dict[str, Dict[str, int]] = {}
        for i in range(span - 1, -1, -1):
            day_k = time.strftime("%m-%d", time.localtime(now - i * 86400.0))
            by_day[day_k] = {"done": 0, "error": 0, "waiting_input": 0, "total": 0}
        by_tool: Dict[str, Dict[str, int]] = {}
        with self._lock:
            rows = self._conn.execute(
                "SELECT ts, kind, tool, new_status FROM events WHERE ts >= ? ORDER BY ts ASC",
                (cutoff,),
            ).fetchall()
        for r in rows:
            ts = float(r["ts"] or 0.0)
            day_k = time.strftime("%m-%d", time.localtime(ts))
            tool = str(r["tool"] or "unknown").lower()
            st = str(r["new_status"] or "").lower()
            kind = str(r["kind"] or "")
            if day_k in by_day:
                by_day[day_k]["total"] += 1
                if kind == "transition" and st in ("done", "error", "waiting_input"):
                    by_day[day_k][st] += 1
            if tool not in by_tool:
                by_tool[tool] = {"events": 0, "done": 0, "error": 0, "waiting_input": 0}
            by_tool[tool]["events"] += 1
            if kind == "transition" and st in ("done", "error", "waiting_input"):
                by_tool[tool][st] += 1
        return {
            "days": span,
            "daily": [{"day": k, **v} for k, v in by_day.items()],
            "by_tool": [{"tool": k, **v} for k, v in sorted(by_tool.items(), key=lambda x: -x[1]["events"])],
            "total_events": len(rows),
        }

    def set_mute(
        self, target_key: str, duration_sec: Optional[float] = None, reason: str = ""
    ) -> None:
        now = time.time()
        until_ts = (now + duration_sec) if (duration_sec and duration_sec > 0) else None
        with self._lock:
            self._conn.execute(
                "INSERT OR REPLACE INTO mutes (target_key, until_ts, reason, created_at) VALUES (?, ?, ?, ?)",
                (target_key, until_ts, reason, now),
            )
            self._conn.commit()

    def clear_mute(self, target_key: str) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "DELETE FROM mutes WHERE target_key = ?", (target_key,)
            )
            self._conn.commit()
            return cur.rowcount > 0

    def active_mutes(self):
        with self._lock:
            return {row[0] for row in self._conn.execute(
                "SELECT target_key FROM mutes WHERE until_ts IS NULL OR until_ts > ?", (time.time(),))}

    def is_muted(self, session: str, pane_id: str = "") -> bool:
        now = time.time()
        keys = [k for k in (session, pane_id) if k]
        if not keys:
            return False
        with self._lock:
            placeholders = ",".join("?" for _ in keys)
            rows = self._conn.execute(
                "SELECT target_key, until_ts FROM mutes WHERE target_key IN ({})".format(
                    placeholders
                ),
                keys,
            ).fetchall()
            for r in rows:
                until_ts = r["until_ts"]
                if until_ts is None or until_ts > now:
                    return True
                # Clean expired mute lazily.
                self._conn.execute(
                    "DELETE FROM mutes WHERE target_key = ?", (r["target_key"],)
                )
            self._conn.commit()
            return False

    def list_mutes(self) -> List[Dict[str, Any]]:
        now = time.time()
        with self._lock:
            rows = self._conn.execute("SELECT * FROM mutes ORDER BY target_key").fetchall()
            out = []
            for r in rows:
                if r["until_ts"] is not None and r["until_ts"] <= now:
                    self._conn.execute(
                        "DELETE FROM mutes WHERE target_key = ?", (r["target_key"],)
                    )
                    continue
                out.append(dict(r))
            self._conn.commit()
            return out

    def check_and_mark_notify(
        self, key: str, status: str, cooldown_sec: float, now: Optional[float] = None
    ) -> bool:
        """Return True if notification is allowed, and mark it sent."""
        ts = time.time() if now is None else now
        with self._lock:
            row = self._conn.execute(
                "SELECT last_sent_at, last_status FROM notify_state WHERE key = ?", (key,)
            ).fetchone()
            if row and row["last_status"] == status and (ts - row["last_sent_at"]) < cooldown_sec:
                return False
            self._conn.execute(
                "INSERT OR REPLACE INTO notify_state (key, last_sent_at, last_status) VALUES (?, ?, ?)",
                (key, ts, status),
            )
            self._conn.commit()
            return True

    def enqueue_command(self, target, text, force=False, source="cli", instance=None, node="local", enter=True):
        with self._lock, self._conn:
            if instance is None:
                instance = pane_instance(self.get_pane(target) or {})
            cur = self._conn.execute(
                "INSERT INTO command_queue (target,text,force,source,status,created_at,instance,node,enter_key) "
                "VALUES (?,?,?,?,'pending',?,?,?,?)",
                (target, text, int(force), source, time.time(), instance, node, int(enter)))
            return int(cur.lastrowid)

    def list_queue(self, status="pending", limit=50, target="", node=""):
        where, params = [], []
        for field, value in (("status", status), ("target", target), ("node", node)):
            if value:
                where.append(field + "=?")
                params.append(value)
        order = "id" if status else "CASE WHEN status IN ('sent','failed','cancelled') THEN 1 ELSE 0 END,id DESC"
        sql = "SELECT * FROM command_queue" + (" WHERE " + " AND ".join(where) if where else "")
        if not status and limit:
            # Keep every actionable row visible, bound only terminal history.
            sql += (" AND " if where else " WHERE ") + (
                "(status NOT IN ('sent','failed','cancelled') OR id IN "
                "(SELECT id FROM command_queue WHERE status IN ('sent','failed','cancelled')" +
                (" AND " + " AND ".join(where) if where else "") + " ORDER BY id DESC LIMIT ?))")
            params = params + params + [limit]
            limit = 0
        if limit:
            params.append(limit)
        with self._lock:
            return [dict(row) for row in self._conn.execute(
                sql + " ORDER BY " + order + (" LIMIT ?" if limit else ""), params)]

    def queue_heads(self):
        with self._lock:
            return [dict(r) for r in self._conn.execute(
                "SELECT * FROM command_queue WHERE id IN (SELECT MIN(id) FROM command_queue "
                "WHERE status='pending' GROUP BY node,target) ORDER BY id")]

    def get_queue_item(self, qid):
        with self._lock:
            row = self._conn.execute("SELECT * FROM command_queue WHERE id=?", (qid,)).fetchone()
            return dict(row) if row else None

    def claim_queue(self, qid, retry_failed_at=None):
        token = uuid.uuid4().hex
        # Compare the exact failed attempt, including its completion time. A
        # stale button must not claim a later failure, or an unknown receipt.
        expected = "pending" if retry_failed_at is None else "failed"
        with self._lock, self._conn:
            cur = self._conn.execute(
                "UPDATE command_queue SET status='dispatching', claim=? WHERE id=? AND status=? "
                "AND (? IS NULL OR sent_at=?) "
                "AND NOT EXISTS (SELECT 1 FROM command_queue busy WHERE busy.status='dispatching' "
                "AND busy.node=command_queue.node AND busy.target=command_queue.target)",
                (token, qid, expected, retry_failed_at, retry_failed_at))
            return self.get_queue_item(qid) if cur.rowcount else None

    def finish_queue(self, item, status, result, event=None):
        with self._lock, self._conn:
            cur = self._conn.execute(
                "UPDATE command_queue SET status=?,result=?,sent_at=?,claim='' "
                "WHERE id=? AND claim=? AND status='dispatching'",
                (status, result, None if status == "pending" else time.time(), item["id"], item["claim"]))
            if cur.rowcount and event:
                self._insert_event(**event)
            return bool(cur.rowcount)

    def cancel_queue(self, qid):
        with self._lock, self._conn:
            return bool(self._conn.execute(
                "UPDATE command_queue SET status='cancelled' WHERE id=? AND status IN ('pending','review','unknown','failed')",
                (qid,)).rowcount)

    def recover_queue(self):
        # Only the owning daemon calls this on startup. CLI readers must not recover live claims.
        with self._lock, self._conn:
            self._conn.execute("UPDATE command_queue SET status='unknown',claim='',result='进程中断，请核对终端' "
                               "WHERE status='dispatching'")

    def clear_queue_history(self):
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM command_queue WHERE status IN ('sent','failed','cancelled')")

    def update_queue_text(self, item_id: int, text: str) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "UPDATE command_queue SET text = ? WHERE id = ? AND status = 'pending'",
                (text, item_id),
            )
            self._conn.commit()
            return cur.rowcount > 0

    def status_counts(self) -> Dict[str, int]:
        counts: Dict[str, int] = {}
        with self._lock:
            rows = self._conn.execute(
                "SELECT status, COUNT(*) AS cnt FROM panes WHERE alive = 1 GROUP BY status"
            ).fetchall()
            for r in rows:
                counts[r["status"]] = int(r["cnt"])
        return counts

    # --- Persistent Web login sessions ---
    def save_web_session(self, token: str, username: str, expires_at: float) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT OR REPLACE INTO web_sessions (token, username, expires_at, created_at) VALUES (?, ?, ?, ?)",
                (token, username, expires_at, time.time()),
            )
            self._conn.commit()

    def get_web_session(self, token: str) -> Optional[Dict[str, Any]]:
        now = time.time()
        with self._lock:
            row = self._conn.execute(
                "SELECT token, username, expires_at FROM web_sessions WHERE token = ?", (token,)
            ).fetchone()
            if not row:
                return None
            if float(row["expires_at"]) <= now:
                self._conn.execute("DELETE FROM web_sessions WHERE token = ?", (token,))
                self._conn.commit()
                return None
            return dict(row)

    def delete_web_session(self, token: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM web_sessions WHERE token = ?", (token,))
            self._conn.commit()

    def prune_web_sessions(self) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM web_sessions WHERE expires_at <= ?", (time.time(),))
            self._conn.commit()

    # --- Persistent remote node registry ---
    def upsert_node(self, rec: Dict[str, Any]) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT OR REPLACE INTO nodes (node_id, hostname, ip, remote_ip, version, last_seen, counts_json) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    str(rec.get("node_id", "")),
                    str(rec.get("hostname", "")),
                    str(rec.get("ip", "")),
                    str(rec.get("remote_ip", "")),
                    str(rec.get("version", "")),
                    float(rec.get("last_seen", 0.0)),
                    json.dumps(rec.get("counts") or {}, ensure_ascii=False),
                ),
            )
            self._conn.commit()

    def delete_node(self, node_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM nodes WHERE node_id = ?", (node_id,))
            self._conn.commit()
            return cur.rowcount > 0

    def list_nodes_meta(self) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM nodes ORDER BY node_id ASC").fetchall()
            out = []
            for r in rows:
                d = dict(r)
                try:
                    d["counts"] = json.loads(d.pop("counts_json", "{}") or "{}")
                except ValueError:
                    d["counts"] = {}
                out.append(d)
            return out

    # --- Persistent user UI preferences (synced across desktop & mobile) ---
    def get_user_prefs(self, username: str) -> Dict[str, Any]:
        with self._lock:
            row = self._conn.execute(
                "SELECT prefs_json FROM user_prefs WHERE username = ?", (username,)
            ).fetchone()
            if not row:
                return {}
            try:
                data = json.loads(row["prefs_json"] or "{}")
                return data if isinstance(data, dict) else {}
            except ValueError:
                return {}

    def set_user_prefs(self, username: str, prefs: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            merged = self.get_user_prefs(username)
            for k, v in (prefs or {}).items():
                if k == "pane_settings" and isinstance(v, dict):
                    # Apply per-pane patches atomically. Reading on a second device
                    # must never erase a label or archive decision.
                    current = merged.get(k) or {}
                    for key, patch in v.items():
                        prev = current.pop(key, {})
                        if prev.get("instance") != patch["instance"]:
                            prev = {}
                        current[key] = dict(prev, **patch)
                    merged[k] = dict(list(current.items())[-300:])
                elif isinstance(k, str) and len(k) <= 40:
                    merged[k] = v
            self._conn.execute(
                "INSERT OR REPLACE INTO user_prefs (username, prefs_json, updated_at) VALUES (?, ?, ?)",
                (username, json.dumps(merged, ensure_ascii=False), time.time()),
            )
            self._conn.commit()
        return merged

    # --- Persistent reply bookmarks / favorites ---
    def list_bookmarks(self, username: str, limit: int = 200) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM bookmarks WHERE username = ? ORDER BY saved_at DESC LIMIT ?",
                (username, max(1, min(int(limit), 500))),
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["snippet"] = bool(d.get("snippet", 0))
                out.append(d)
            return out

    def upsert_bookmark(self, username: str, item: Dict[str, Any]) -> Dict[str, Any]:
        bid = str(item.get("id") or "")[:64]
        sig = str(item.get("sig") or "")[:300]
        if not bid:
            bid = "{}_{}".format(int(time.time() * 1000), abs(hash(sig)) % 100000)
        rec = {
            "id": bid,
            "username": username,
            "sig": sig,
            "remote_key": str(item.get("remote_key") or "")[:120],
            "node_id": str(item.get("node_id") or "")[:80],
            "session": str(item.get("session") or "")[:80],
            "tool": str(item.get("tool") or "")[:32],
            "role": str(item.get("role") or "assistant")[:24],
            "snippet": 1 if item.get("snippet") else 0,
            "text": str(item.get("text") or "")[:16000],
            "ts": str(item.get("ts") or "")[:40],
            "saved_at": float(item.get("saved_at") or time.time() * 1000.0),
        }
        with self._lock:
            if sig:
                self._conn.execute("DELETE FROM bookmarks WHERE username = ? AND sig = ? AND id != ?", (username, sig, bid))
            self._conn.execute(
                "INSERT OR REPLACE INTO bookmarks "
                "(id, username, sig, remote_key, node_id, session, tool, role, snippet, text, ts, saved_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    rec["id"], rec["username"], rec["sig"], rec["remote_key"],
                    rec["node_id"], rec["session"], rec["tool"], rec["role"],
                    rec["snippet"], rec["text"], rec["ts"], rec["saved_at"],
                ),
            )
            self._conn.commit()
        rec["snippet"] = bool(rec["snippet"])
        return rec

    def delete_bookmark(self, username: str, bid: str = "", sig: str = "") -> None:
        with self._lock:
            if bid:
                self._conn.execute("DELETE FROM bookmarks WHERE username = ? AND id = ?", (username, bid))
            elif sig:
                self._conn.execute("DELETE FROM bookmarks WHERE username = ? AND sig = ?", (username, sig))
            self._conn.commit()

    def clear_bookmarks(self, username: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM bookmarks WHERE username = ?", (username,))
            self._conn.commit()

    # --- Internal app metadata (never exposed to browser) ---
    def task_versions(self, username):
        with self._lock:
            return [(r[0], r[1]) for r in self._conn.execute(
                "SELECT id, revision FROM tasks WHERE username=? ORDER BY updated DESC", (username,))]

    def list_tasks(self, username=None, state=None):
        where, params = [], []
        if username is not None:
            where.append("username=?")
            params.append(username)
        if state:
            where.append("state=?")
            params.append(state)
        sql = "SELECT data FROM tasks" + (" WHERE " + " AND ".join(where) if where else "")
        with self._lock:
            return [json.loads(r[0]) for r in self._conn.execute(sql + " ORDER BY updated DESC", params)]

    def get_task(self, username, task_id):
        with self._lock:
            row = self._conn.execute("SELECT data FROM tasks WHERE id=? AND username=?",
                                     (task_id, username)).fetchone()
            return json.loads(row[0]) if row else None

    def save_task(self, task):
        old = task.get("revision", 0)
        new = dict(task, revision=old + 1, updated=time.time())
        params = (new["updated"], new["state"], new["revision"], json.dumps(new, ensure_ascii=False),
                  new["id"], new["username"])
        with self._lock, self._conn:
            if old:
                cur = self._conn.execute("UPDATE tasks SET updated=?,state=?,revision=?,data=? "
                                         "WHERE id=? AND username=? AND revision=?", params + (old,))
                if not cur.rowcount:
                    raise ValueError("任务已变化，请刷新后重试")
            else:
                self._conn.execute("INSERT INTO tasks(updated,state,revision,data,id,username) VALUES(?,?,?,?,?,?)",
                                   params)
        task.update(new)

    def get_meta(self, key: str, default: str = "") -> str:
        with self._lock:
            row = self._conn.execute(
                "SELECT value FROM app_meta WHERE key = ?", (str(key),)
            ).fetchone()
            return str(row["value"]) if row else default

    def set_meta(self, key: str, value: str) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT OR REPLACE INTO app_meta (key, value, updated_at) VALUES (?, ?, ?)",
                (str(key), str(value), time.time()),
            )
            self._conn.commit()

    # --- Cross-agent long-term memory persistence (no INSERT OR REPLACE) ---
    def _row_to_memory(self, row: Any) -> Dict[str, Any]:
        d = dict(row)
        d["pinned"] = bool(d.get("pinned", 0))
        try:
            tags = json.loads(d.pop("tags_json", "[]") or "[]")
            d["tags"] = tags if isinstance(tags, list) else []
        except ValueError:
            d["tags"] = []
        try:
            sref = json.loads(d.pop("source_ref_json", "{}") or "{}")
            d["source_ref"] = sref if isinstance(sref, dict) else {}
        except ValueError:
            d["source_ref"] = {}
        return d

    def get_memory(self, mem_id: str, username: str = "") -> Optional[Dict[str, Any]]:
        with self._lock:
            if username:
                row = self._conn.execute(
                    "SELECT * FROM memories WHERE id = ? AND username = ?",
                    (mem_id, username),
                ).fetchone()
            else:
                row = self._conn.execute(
                    "SELECT * FROM memories WHERE id = ?", (mem_id,)
                ).fetchone()
            return self._row_to_memory(row) if row else None

    def memory_index_rows(self, username, include_pending=False):
        """Internal snapshot for recall/export, independent of Web paging limits."""
        statuses = ("active", "pending") if include_pending else ("active",)
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM memories WHERE username = ? AND status IN ({}) "
                "ORDER BY pinned DESC, updated_at DESC, id".format(",".join("?" for _ in statuses)),
                (username,) + statuses,
            ).fetchall()
        # JSON parsing must not block the delivery queue's SQLite lock.
        return [self._row_to_memory(row) for row in rows]

    def list_memories_raw(
        self,
        username: str,
        statuses: Optional[List[str]] = None,
        limit: int = 2000,
    ) -> List[Dict[str, Any]]:
        with self._lock:
            if statuses:
                ph = ",".join("?" for _ in statuses)
                params: List[Any] = [username] + list(statuses) + [max(1, min(int(limit), 5000))]
                rows = self._conn.execute(
                    "SELECT * FROM memories WHERE username = ? AND status IN ({}) "
                    "ORDER BY pinned DESC, updated_at DESC LIMIT ?".format(ph),
                    params,
                ).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM memories WHERE username = ? "
                    "ORDER BY pinned DESC, updated_at DESC LIMIT ?",
                    (username, max(1, min(int(limit), 5000))),
                ).fetchall()
            return [self._row_to_memory(r) for r in rows]

    def memory_feedback(self, mem_id, username, version, event, now):
        """Record feedback without invalidating an open editor's content version."""
        if event not in ("verified", "adopted"):
            return False
        fields = "adopted_count=adopted_count+1"
        values = []
        if event == "verified":
            fields = "verified_count=verified_count+1, last_verified_at=?"
            values.append(now)
        with self._lock, self._conn:
            result = self._conn.execute(
                "UPDATE memories SET " + fields + " WHERE id=? AND username=? AND version=? "
                "AND status='active' AND (expires_at IS NULL OR expires_at>?)",
                values + [mem_id, username, version, now])
            return result.rowcount == 1

    def memory_candidates(self, username, scope, key):
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM memories WHERE username=? AND scope=? AND scope_key=? "
                "AND status IN ('active','pending') ORDER BY updated_at DESC LIMIT 500",
                (username, scope, key))
            return [self._row_to_memory(row) for row in rows]

    def count_pending_memories(
        self, username: str, scope: str = "", scope_key: str = ""
    ) -> Tuple[int, int]:
        """Return (scope_pending_count, global_pending_count)."""
        with self._lock:
            now = time.time()
            g_row = self._conn.execute(
                "SELECT COUNT(*) AS cnt FROM memories WHERE username = ? AND status = 'pending' "
                "AND (expires_at IS NULL OR expires_at > ?)", (username, now),
            ).fetchone()
            g_cnt = int(g_row["cnt"]) if g_row else 0
            s_cnt = g_cnt
            if scope:
                s_row = self._conn.execute(
                    "SELECT COUNT(*) AS cnt FROM memories "
                    "WHERE username = ? AND status = 'pending' AND scope = ? AND scope_key = ? "
                    "AND (expires_at IS NULL OR expires_at > ?)", (username, scope, scope_key, now),
                ).fetchone()
                s_cnt = int(s_row["cnt"]) if s_row else 0
            return s_cnt, g_cnt

    def find_memory_by_hash(
        self, username: str, content_hash: str, statuses: Optional[List[str]] = None
    ) -> Optional[Dict[str, Any]]:
        st_list = statuses or ["active", "pending"]
        ph = ",".join("?" for _ in st_list)
        params: List[Any] = [username, content_hash] + list(st_list)
        with self._lock:
            expiry = ""
            if "archived" not in st_list:
                expiry = " AND (expires_at IS NULL OR expires_at > ?)"
                params.append(time.time())
            row = self._conn.execute(
                "SELECT * FROM memories WHERE username = ? AND content_hash = ? "
                "AND status IN ({}){} LIMIT 1".format(ph, expiry),
                params,
            ).fetchone()
            return self._row_to_memory(row) if row else None

    def memory_history(self, mem_id, username, version=None):
        with self._lock:
            sql = "SELECT record_json FROM memory_history WHERE memory_id=? AND username=?"
            args = [mem_id, username]
            if version is not None:
                sql += " AND version=?"
                args.append(version)
            rows = self._conn.execute(sql + " ORDER BY version DESC LIMIT 30", args)
            return [json.loads(row[0]) for row in rows]

    def _save_memory_version(self, mem_id, username, version):
        item = self.get_memory(mem_id, username)
        if not item or item["version"] != version:
            return False
        self._conn.execute(
            "INSERT INTO memory_history(memory_id, username, version, record_json) VALUES(?,?,?,?)",
            (mem_id, username, version, json.dumps(item, ensure_ascii=False)))
        return True

    def _supersede(self, old, new_id, actor, now):
        if not self._save_memory_version(old["id"], old["username"], old["version"]):
            return False
        cur = self._conn.execute(
            "UPDATE memories SET status='archived', superseded_by=?, updated_by=?, updated_at=?, "
            "version=version+1 WHERE id=? AND username=? AND version=? AND status IN ('active','pending')",
            (new_id, actor, now, old["id"], old["username"], old["version"]))
        return cur.rowcount == 1

    def insert_memory(self, rec: Dict[str, Any], supersede=None) -> Optional[Dict[str, Any]]:
        with self._lock, self._conn:
            if supersede:
                self._conn.execute("BEGIN IMMEDIATE")
                if not self._supersede(supersede, rec["id"], rec["updated_by"], rec["updated_at"]):
                    self._conn.rollback()
                    return None
            self._conn.execute(
                "INSERT INTO memories ("
                "id, username, scope, scope_key, kind, title, content, tags_json, "
                "status, pinned, confidence, source_kind, source_ref_json, content_hash, "
                "version, updated_by, superseded_by, hit_count, last_used_at, "
                "last_verified_at, created_at, updated_at, expires_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    rec["id"],
                    rec["username"],
                    rec["scope"],
                    rec["scope_key"],
                    rec["kind"],
                    rec["title"],
                    rec["content"],
                    json.dumps(rec.get("tags") or [], ensure_ascii=False),
                    rec["status"],
                    1 if rec.get("pinned") else 0,
                    float(rec.get("confidence", 1.0)),
                    rec.get("source_kind", "manual"),
                    json.dumps(rec.get("source_ref") or {}, ensure_ascii=False),
                    rec.get("content_hash", ""),
                    int(rec.get("version", 1)),
                    rec.get("updated_by", ""),
                    rec.get("superseded_by", ""),
                    int(rec.get("hit_count", 0)),
                    float(rec.get("last_used_at", 0.0)),
                    float(rec.get("last_verified_at", 0.0)),
                    float(rec.get("created_at", 0.0)),
                    float(rec.get("updated_at", 0.0)),
                    rec.get("expires_at"),
                ),
            )
            return self.get_memory(rec["id"], rec["username"]) or rec

    def update_memory_cas(
        self, mem_id: str, username: str, expected_version: int, fields: Dict[str, Any], supersede=None, event=""
    ) -> Optional[Dict[str, Any]]:
        """Optimistic-lock conditional UPDATE. Returns None if version mismatched."""
        allowed = {
            "scope", "scope_key", "kind", "title", "content", "tags_json",
            "status", "pinned", "confidence", "source_ref_json", "content_hash", "updated_by",
            "superseded_by", "last_verified_at", "updated_at", "expires_at",
        }
        sets: List[str] = []
        vals: List[Any] = []
        for k, v in fields.items():
            if k in allowed:
                sets.append("{} = ?".format(k))
                vals.append(v)
        if event in ("verified", "flagged"):
            sets.append("{0}_count = {0}_count + 1".format(event))
        sets.append("version = version + 1")
        sql = "UPDATE memories SET {} WHERE id = ? AND username = ? AND version = ?".format(
            ", ".join(sets)
        )
        vals.extend([mem_id, username, int(expected_version)])
        with self._lock, self._conn:
            self._conn.execute("BEGIN IMMEDIATE")
            if supersede and not self._supersede(supersede, mem_id, fields["updated_by"], fields["updated_at"]):
                self._conn.rollback()
                return None
            if not event and not self._save_memory_version(
                    mem_id, username, expected_version):
                self._conn.rollback()
                return None
            cur = self._conn.execute(sql, vals)
            if (cur.rowcount or 0) != 1:
                self._conn.rollback()
                return None
            return self.get_memory(mem_id, username)

    def delete_memory(self, mem_id: str, username: str) -> bool:
        with self._lock:
            cur = self._conn.execute(
                "DELETE FROM memories WHERE id = ? AND username = ?",
                (mem_id, username),
            )
            self._conn.commit()
            return (cur.rowcount or 0) > 0

    def batch_flush_memory_hits(self, deltas: Dict[str, Dict[str, Any]]) -> int:
        """Apply buffered (count, last_used_at) deltas in a single SQLite transaction."""
        if not deltas:
            return 0
        rows = [
            (v["count"], v["count"], v.get("read", 0), float(v["ts"]), float(v["ts"]), mid)
            for mid, v in deltas.items()
            if v.get("count") or v.get("read")
        ]
        if not rows:
            return 0
        with self._lock, self._conn:
            self._conn.executemany(
                "UPDATE memories SET hit_count = hit_count + ?, view_count=view_count+?, read_count=read_count+?, "
                "last_used_at = CASE WHEN last_used_at < ? THEN ? ELSE last_used_at END "
                "WHERE id = ?",
                rows,
            )
            self._conn.commit()
        return len(rows)

    def prune_old_memories(self, pending_days: int = 14, archived_days: int = 90) -> Dict[str, int]:
        """Archive stale pending items and delete expired/long-archived records."""
        now = time.time()
        stats = {"archived_pending": 0, "archived_expired": 0, "purged_archived": 0}
        with self._lock:
            if pending_days > 0:
                p_cut = now - (float(pending_days) * 86400.0)
                c1 = self._conn.execute(
                    "UPDATE memories SET status = 'archived', version=version+1, updated_at = ? "
                    "WHERE status = 'pending' AND updated_at < ?",
                    (now, p_cut),
                )
                stats["archived_pending"] = max(0, c1.rowcount or 0)
            c2 = self._conn.execute(
                "UPDATE memories SET status = 'archived', version=version+1, updated_at = ? "
                "WHERE status IN ('active','pending') AND expires_at IS NOT NULL AND expires_at <= ?",
                (now, now),
            )
            stats["archived_expired"] = max(0, c2.rowcount or 0)
            if archived_days > 0:
                a_cut = now - (float(archived_days) * 86400.0)
                c3 = self._conn.execute(
                    "DELETE FROM memories WHERE status = 'archived' AND updated_at < ?",
                    (a_cut,),
                )
                stats["purged_archived"] = max(0, c3.rowcount or 0)
            self._conn.commit()
        return stats

    # --- L0 session metadata index (never stores full raw transcripts) ---
    def upsert_session_index_batch(self, records: List[Dict[str, Any]]) -> int:
        if not records:
            return 0
        rows = [
            (
                str(r["id"])[:160],
                str(r.get("node_id") or "local")[:64],
                str(r.get("tool") or "")[:24],
                str(r.get("session") or "")[:80],
                str(r.get("cwd") or "")[:400],
                str(r.get("project_key") or "")[:180],
                str(r.get("source_file") or "")[:500],
                str(r.get("topic") or "")[:160],
                int(r.get("msg_count") or 0),
                float(r.get("file_mtime") or 0.0),
                float(r.get("indexed_at") or time.time()),
            )
            for r in records
        ]
        with self._lock:
            self._conn.executemany(
                "INSERT OR REPLACE INTO session_index "
                "(id, node_id, tool, session, cwd, project_key, source_file, topic, msg_count, file_mtime, indexed_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                rows,
            )
            self._conn.commit()
        return len(rows)

    def list_session_index(self, project_key: str = "", limit: int = 50) -> List[Dict[str, Any]]:
        lim = max(1, min(int(limit or 50), 200))
        with self._lock:
            if project_key:
                rows = self._conn.execute(
                    "SELECT * FROM session_index WHERE project_key = ? ORDER BY file_mtime DESC LIMIT ?",
                    (project_key, lim),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    "SELECT * FROM session_index ORDER BY file_mtime DESC LIMIT ?",
                    (lim,),
                ).fetchall()
            return [dict(r) for r in rows]
