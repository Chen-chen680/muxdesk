"""Multi-node Hub coordinator for remote dev machines connecting to the central Web console."""

import collections
import re
import threading
import time
import uuid
from typing import Any, Deque, Dict, List, Optional, Tuple

from .ansi_html import ansi_to_html


def _parse_semver(ver: str) -> Tuple[int, ...]:
    nums = [int(x) for x in re.findall(r"\d+", str(ver or ""))[:4]]
    return tuple(nums) if nums else (0,)


class _PendingRPC:
    __slots__ = ("req_id", "cmd", "args", "event", "result")

    def __init__(self, req_id: str, cmd: str, args: Dict[str, Any]):
        self.req_id = req_id
        self.cmd = cmd
        self.args = args
        self.event = threading.Event()
        self.result: Optional[Dict[str, Any]] = None


class NodeHub:
    """In-memory coordinator for remote ai_panel_agent.py instances using outbound long-poll."""

    def __init__(
        self,
        offline_after_sec: float = 20.0,
        store: Any = None,
        on_change: Any = None,
        memories_rev_fn: Any = None,
        on_panes_changed: Any = None,
    ):
        self.offline_after_sec = offline_after_sec
        self.store = store
        self._on_change = on_change
        self._on_panes_changed = on_panes_changed
        self._memories_rev_fn = memories_rev_fn
        self._lock = threading.RLock()
        self._nodes: Dict[str, Dict[str, Any]] = {}
        self._activity = {}  # node -> current pane instance -> bounded status transitions
        self._node_persist_meta: Dict[str, Any] = {}
        self._best_agent_ver: Dict[str, Tuple[Tuple[int, ...], str, float]] = {}
        self._dup_agent_vers: Dict[str, Dict[str, float]] = {}
        self._queues: Dict[str, Deque[_PendingRPC]] = {}
        self._conds: Dict[str, threading.Condition] = {}
        self._inflight: Dict[str, _PendingRPC] = {}
        if self.store is not None:
            for meta in self.store.list_nodes_meta():
                nid = str(meta.get("node_id", ""))
                if nid and nid != "local":
                    self._nodes[nid] = {
                        "node_id": nid,
                        "hostname": str(meta.get("hostname", "")),
                        "ip": str(meta.get("ip", "")),
                        "remote_ip": str(meta.get("remote_ip", "")),
                        "version": str(meta.get("version", "")),
                        "panes": [],
                        "counts": dict(meta.get("counts") or {}),
                        "last_seen": float(meta.get("last_seen", 0.0)),
                        "skills_summary": {},
                    }

    def _get_cond(self, node_id: str) -> threading.Condition:
        with self._lock:
            cond = self._conds.get(node_id)
            if cond is None:
                cond = threading.Condition(self._lock)
                self._conds[node_id] = cond
            return cond

    def heartbeat(self, payload: Dict[str, Any], remote_ip: str = "") -> Dict[str, Any]:
        node_id = str(payload.get("node_id", "")).strip()
        if not node_id or node_id == "local":
            return {"ok": False, "error": "invalid node_id (must be non-empty and not 'local')"}
        now = time.time()
        panes = payload.get("panes") if isinstance(payload.get("panes"), list) else []
        changed_for_sse = False
        should_persist = False
        cursor = uuid.uuid4().hex
        in_ver = str(payload.get("version", "")).strip()
        in_ver_t = _parse_semver(in_ver)
        with self._lock:
            best = self._best_agent_ver.get(node_id)
            if best is not None and (now - best[2]) < 35.0:
                if in_ver_t < best[0]:
                    # Ignore stale duplicate agent on the same node_id so it cannot flap node state or trigger SSE storms.
                    if in_ver:
                        dups = self._dup_agent_vers.setdefault(node_id, {})
                        dups[in_ver] = now
                    return {"ok": True, "node_id": node_id, "server_ts": now, "superseded": True, "active_version": best[1]}
                if in_ver_t > best[0] and best[1]:
                    dups = self._dup_agent_vers.setdefault(node_id, {})
                    dups[best[1]] = best[2]
            prev_node = self._nodes.get(node_id)
            if "base" in payload:
                removed = payload.get("removed", [])
                if (not prev_node or not payload["base"] or prev_node.get("cursor") != payload["base"]
                        or prev_node.get("version") != in_ver or not isinstance(removed, list)
                        or not isinstance(payload.get("panes"), list)):
                    return {"ok": True, "resync": True}
                merged = {p["pane_id"]: p for p in prev_node["panes"]}
                for key in removed:
                    if not isinstance(key, str):
                        return {"ok": False, "error": "invalid removal"}
                    merged.pop(key, None)
                for pane in panes:
                    if not isinstance(pane, dict) or not isinstance(pane.get("pane_id"), str):
                        return {"ok": False, "error": "invalid pane"}
                    merged[pane["pane_id"]] = pane
                panes = list(merged.values())
            norm_panes = []
            counts = {}
            for p in panes:
                if not isinstance(p, dict) or not isinstance(p.get("pane_id"), str):
                    continue
                item = dict(p, node_id=node_id, remote_key=node_id + "::" + p["pane_id"])
                st = str(item.get("status", "idle"))
                if item.get("tracked", True) and st not in ("shell", "exited"):
                    counts[st] = counts.get(st, 0) + 1
                norm_panes.append(item)
            if in_ver:
                self._best_agent_ver[node_id] = (in_ver_t, in_ver, now)
            prev_sig = self._node_persist_meta.get(node_id)
            node_rec = {
                "node_id": node_id,
                "hostname": str(payload.get("hostname", "")),
                "ip": str(payload.get("ip", "") or remote_ip),
                "remote_ip": remote_ip,
                "version": in_ver,
                "capabilities": payload.get("capabilities") or [],
                "panes": norm_panes,
                "cursor": cursor,
                "counts": counts,
                "last_seen": now,
                "skills_summary": payload.get("skills_summary") or {},
            }
            # Heartbeats already carry the status. Keep a short, content-free
            # history without sending RPCs or writing output to the local log.
            previous = self._activity.get(node_id, {})
            activity = {}
            for pane in norm_panes:
                pid = pane["pane_id"]
                identity = (pane.get("instance"), pane.get("pane_pid"), pane.get("session"))
                owner, rows = previous.get(pid, (None, None))
                if owner != identity:
                    rows = collections.deque(maxlen=60)
                status = str(pane.get("status", "idle"))
                if not rows or rows[0]["new_status"] != status:
                    rows.appendleft(dict(kind="transition", ts=now, source=node_id, pane_id=pid,
                                         session=pane.get("session"), new_status=status))
                activity[pid] = (identity, rows)
            self._activity[node_id] = activity
            self._nodes[node_id] = node_rec
            self._queues.setdefault(node_id, collections.deque())
            self._get_cond(node_id)
            meta_key = (node_rec["hostname"], node_rec["ip"], node_rec["remote_ip"], node_rec["version"], tuple(sorted(counts.items())))
            if prev_sig is None or prev_sig[0] != meta_key or (now - prev_sig[1]) >= 30.0:
                self._node_persist_meta[node_id] = (meta_key, now)
                should_persist = True
            def signatures(node):
                return {p["remote_key"]: (p.get("status"), p.get("last_output_hash"), p.get("last_summary"),
                                          p.get("stale"), p.get("instance"), p.get("session"),
                                          p.get("title"), p.get("target"), p.get("cwd"), p.get("tracked"), p.get("tool"))
                        for p in (node or {}).get("panes", [])}
            old, new = signatures(prev_node), signatures(node_rec)
            changed_keys = sorted(k for k in old.keys() | new.keys() if old.get(k) != new.get(k))
            changed_for_sse = not prev_node or bool(changed_keys) or prev_node.get("counts") != counts
        if self.store is not None and should_persist:
            self.store.upsert_node(node_rec)
        if changed_for_sse and self._on_panes_changed is not None:
            self._on_panes_changed(changed_keys)
        if changed_for_sse and self._on_change is not None:
            try:
                self._on_change()
            except Exception:
                pass
        resp: Dict[str, Any] = {"ok": True, "node_id": node_id, "server_ts": now}
        if "heartbeat_delta_v1" in node_rec["capabilities"]:
            resp["cursor"] = cursor
        if self._memories_rev_fn is not None:
            try:
                resp["memories_rev"] = str(self._memories_rev_fn() or "")
            except Exception:
                pass
        return resp

    def poll_command(self, node_id: str, timeout_sec: float = 20.0, agent_version: str = "") -> Optional[Dict[str, Any]]:
        timeout_sec = max(1.0, min(float(timeout_sec), 30.0))
        deadline = time.time() + timeout_sec
        in_ver_t = _parse_semver(agent_version) if agent_version else None
        cond = self._get_cond(node_id)
        with cond:
            best = self._best_agent_ver.get(node_id)
            if in_ver_t is not None and best is not None and (time.time() - best[2]) < 35.0 and in_ver_t < best[0]:
                # Stale duplicate process: do not steal RPCs from the newer agent (sleep briefly to avoid hot spin).
                cond.wait(timeout=min(timeout_sec, 5.0))
                return None
            # Refresh last_seen on active long-poll.
            if node_id in self._nodes:
                self._nodes[node_id]["last_seen"] = time.time()
            q = self._queues.setdefault(node_id, collections.deque())
            while not q:
                remain = deadline - time.time()
                if remain <= 0:
                    return None
                cond.wait(timeout=remain)
            rpc = q.popleft()
            self._inflight[rpc.req_id] = rpc
            return {"req_id": rpc.req_id, "cmd": rpc.cmd, "args": rpc.args}

    def submit_result(self, req_id: str, result: Dict[str, Any]) -> bool:
        with self._lock:
            rpc = self._inflight.pop(req_id, None)
            if not rpc:
                return False
            # If agent returned raw_ansi for tail, render safe HTML centrally on Hub.
            if isinstance(result, dict) and result.get("raw_ansi") and not result.get("html"):
                result = dict(result)
                result["html"] = ansi_to_html(str(result.pop("raw_ansi")), redact=True)
            rpc.result = result
            rpc.event.set()
            return True

    def remote_events(self, node_id, pane_id, limit):
        with self._lock:
            entry = self._activity.get(node_id, {}).get(pane_id)
            return [dict(row) for row in entry[1]][:max(1, limit)] if entry else []

    def remote_pane(self, node_id, target):
        with self._lock:
            node = self._nodes.get(node_id) or {}
            for pane in node.get("panes", []):
                if pane.get("pane_id") == target:
                    return dict(pane, can_deliver="deliver_v1" in node.get("capabilities", []))
        return None

    def is_online(self, node_id: str) -> bool:
        with self._lock:
            n = self._nodes.get(node_id)
            if not n:
                return False
            return (time.time() - float(n.get("last_seen", 0.0))) < self.offline_after_sec

    def call_node(
        self, node_id: str, cmd: str, args: Optional[Dict[str, Any]] = None, timeout_sec: float = 12.0
    ) -> Dict[str, Any]:
        if not self.is_online(node_id):
            return {"ok": False, "error": "remote node '{}' is offline".format(node_id)}
        req_id = uuid.uuid4().hex
        rpc = _PendingRPC(req_id, cmd, args or {})
        cond = self._get_cond(node_id)
        with cond:
            self._queues.setdefault(node_id, collections.deque()).append(rpc)
            cond.notify()

        finished = rpc.event.wait(timeout=timeout_sec)
        if not finished:
            with self._lock:
                self._inflight.pop(req_id, None)
                q = self._queues.get(node_id)
                if q:
                    try:
                        q.remove(rpc)
                    except ValueError:
                        pass
            return {"ok": False, "error": "remote node '{}' timed out on '{}'".format(node_id, cmd)}
        return rpc.result or {"ok": False, "error": "empty remote result"}

    def delete_node(self, node_id: str) -> Dict[str, Any]:
        nid = str(node_id or "").strip()
        if not nid or nid == "local":
            return {"ok": False, "error": "不能删除 local 或空节点"}
        existed = False
        with self._lock:
            if nid in self._nodes:
                self._nodes.pop(nid, None)
                self._activity.pop(nid, None)
                existed = True
            self._node_persist_meta.pop(nid, None)
            self._best_agent_ver.pop(nid, None)
            self._dup_agent_vers.pop(nid, None)
            q = self._queues.pop(nid, None)
            if q:
                while q:
                    rpc = q.popleft()
                    rpc.result = {"ok": False, "error": "node '{}' deleted".format(nid)}
                    rpc.event.set()
            cond = self._conds.pop(nid, None)
            if cond is not None:
                cond.notify_all()
        db_deleted = False
        if self.store is not None and hasattr(self.store, "delete_node"):
            db_deleted = bool(self.store.delete_node(nid))
        deleted = existed or db_deleted
        if not deleted:
            return {"ok": False, "error": "节点不存在: {}".format(nid)}
        return {"ok": True, "deleted": True, "node_id": nid}

    def list_nodes(self) -> List[Dict[str, Any]]:
        now = time.time()
        out: List[Dict[str, Any]] = []
        with self._lock:
            for nid, info in sorted(self._nodes.items()):
                online = (now - float(info.get("last_seen", 0.0))) < self.offline_after_sec
                dups_map = self._dup_agent_vers.get(nid) or {}
                dup_vers = sorted(v for v, ts in dups_map.items() if (now - ts) < 60.0 and v != info.get("version", ""))
                out.append(
                    {
                        "node_id": nid,
                        "hostname": info.get("hostname", ""),
                        "ip": info.get("ip", ""),
                        "version": info.get("version", ""),
                        "duplicate_versions": dup_vers,
                        "online": online,
                        "last_seen": info.get("last_seen", 0.0),
                        "pane_count": len(info.get("panes") or []),
                        "counts": dict(info.get("counts") or {}),
                        "skills_summary": dict(info.get("skills_summary") or {}),
                    }
                )
        return out

    def get_remote_panes(self, include_all: bool = False) -> List[Dict[str, Any]]:
        now = time.time()
        out: List[Dict[str, Any]] = []
        with self._lock:
            for nid, info in sorted(self._nodes.items()):
                online = (now - float(info.get("last_seen", 0.0))) < self.offline_after_sec
                if not online:
                    continue
                for p in info.get("panes") or []:
                    if not include_all and not p.get("tracked", True):
                        continue
                    out.append(dict(p, can_deliver="deliver_v1" in info.get("capabilities", [])))
        return out

    def aggregate_counts(self, local_counts: Dict[str, int]) -> Dict[str, int]:
        merged = dict(local_counts)
        now = time.time()
        with self._lock:
            for info in self._nodes.values():
                if (now - float(info.get("last_seen", 0.0))) >= self.offline_after_sec:
                    continue
                for k, v in (info.get("counts") or {}).items():
                    merged[k] = merged.get(k, 0) + int(v)
        return merged
