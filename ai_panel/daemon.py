"""Background monitoring daemon, lifecycle helpers, and RPC client."""

import hashlib
import logging
import os
import signal
import subprocess
import sys
import threading
import time
from typing import Any, Dict, List, Optional, Set, Tuple

from . import detector, tmux_ctl
from .config import get_db_path, get_log_path, get_pid_path, get_socket_path, load_config
from .notifier import Notifier, should_notify_transition
from .remote import HttpControlServer, UnixControlServer, send_unix_request
from .router import CommandRouter
from .delivery import CommandService
from .sanitizer import extract_summary
from .store import StateStore
from .web import WebConsoleServer

logger = logging.getLogger("ai_panel.daemon")


def _setup_logging(log_path: str) -> None:
    from logging.handlers import RotatingFileHandler

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=[RotatingFileHandler(log_path, maxBytes=2 * 1024 * 1024, backupCount=2, encoding="utf-8")],
    )


def read_pid() -> Optional[int]:
    pid_path = get_pid_path()
    if not os.path.isfile(pid_path):
        return None
    try:
        with open(pid_path, "r", encoding="utf-8") as f:
            pid = int(f.read().strip())
        return pid if pid > 0 else None
    except (OSError, ValueError):
        return None


def is_daemon_running() -> bool:
    pid = read_pid()
    if not pid:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def call_daemon(cfg: Dict[str, Any], cmd: str, args: Optional[Dict[str, Any]] = None, source: str = "cli") -> Optional[Dict[str, Any]]:
    sock = get_socket_path(cfg)
    if not os.path.exists(sock):
        return None
    try:
        return send_unix_request(sock, {"cmd": cmd, "args": args or {}, "source": source}, timeout=5.0)
    except (ConnectionRefusedError, FileNotFoundError):
        return None
    except OSError as exc:
        # A timeout after sendall does not mean the daemon did not execute it.
        return {"ok": False, "unknown": True, "error": "daemon result unknown: {}".format(exc)}


class MonitorDaemon:
    def __init__(self, cfg: Dict[str, Any]):
        self.cfg = cfg
        self.store = StateStore(get_db_path())
        self.notifier = Notifier(cfg, self.store)
        self.router = CommandRouter(cfg, self.store, self.notifier)
        self._wake = threading.Event()
        self._focus_lock = threading.Lock()
        self._focus = {}
        self.router.on_interaction = self.watch_pane
        self.router.commands.states.on_sent = self.watch_pane
        self.unix_server = UnixControlServer(get_socket_path(cfg), self.router)
        self.http_server: Optional[HttpControlServer] = None
        if cfg.get("http", {}).get("enabled"):
            self.http_server = HttpControlServer(cfg["http"], self.router)
        self.web_server: Optional[WebConsoleServer] = None
        if cfg.get("web", {}).get("enabled"):
            self.web_server = WebConsoleServer(cfg["web"], self.router, full_cfg=cfg)
        self._stop = False
        self._last_prune_at = 0.0
        self._last_mem_flush_at = 0.0
        self._pane_raw_cache: Dict[str, Tuple[str, str, str, str]] = {}
        self._pane_tool_cache: Dict[str, Tuple[int, str, str, Optional[str]]] = {}
        self._pane_last_cap: Dict[str, Tuple[float, int]] = {}
        self._last_ps_at = 0.0
        self._last_procs: Dict[int, Tuple[str, str]] = {}
        self._last_children: Dict[int, List[int]] = {}

    def _maybe_flush_memory_hits(self, now: float) -> None:
        if (now - self._last_mem_flush_at) < 60.0:
            return
        self._last_mem_flush_at = now
        if self.web_server is not None and getattr(self.web_server, "memory", None) is not None:
            try:
                self.web_server.memory.flush_hits()
            except Exception as exc:
                logger.warning("memory hit flush failed: %s", exc)

    def _maybe_prune_storage(self, now: float) -> None:
        if (now - self._last_prune_at) < 3600.0:
            return
        self._last_prune_at = now
        ret = self.cfg.get("retention") if isinstance(self.cfg.get("retention"), dict) else {}
        max_ev = int(ret.get("max_events", 5000))
        ev_days = int(ret.get("events_retention_days", 30))
        up_days = int(ret.get("uploads_retention_days", 14))
        try:
            pruned = self.store.prune_old_data(max_events=max_ev, events_days=ev_days)
            if pruned:
                logger.info("pruned %d old event rows", pruned)
        except Exception as exc:
            logger.warning("event prune failed: %s", exc)
        try:
            mstats = self.store.prune_old_memories(
                pending_days=int(ret.get("memory_pending_days", 14)),
                archived_days=int(ret.get("memory_archived_days", 90)),
            )
            if any(mstats.values()):
                logger.info("pruned memories: %s", mstats)
                if self.web_server is not None and getattr(self.web_server, "memory", None) is not None and mstats.get("archived_expired"):
                    self.web_server.memory._bump_rev()
        except Exception as exc:
            logger.warning("memory prune failed: %s", exc)
        if up_days > 0:
            try:
                db_dir = os.path.dirname(os.path.abspath(get_db_path()))
                up_dir = os.path.join(db_dir, "uploads")
                if os.path.isdir(up_dir):
                    cutoff = now - (float(up_days) * 86400.0)
                    removed = 0
                    for fn in os.listdir(up_dir):
                        fp = os.path.join(up_dir, fn)
                        if os.path.isfile(fp) and os.path.getmtime(fp) < cutoff:
                            os.unlink(fp)
                            removed += 1
                    if removed:
                        logger.info("pruned %d aged upload files", removed)
            except OSError as exc:
                logger.warning("upload prune failed: %s", exc)

    def watch_pane(self, pid):
        if not pid.startswith("%") or not pid[1:].isdigit():
            return
        now = time.monotonic()
        with self._focus_lock:
            new = self._focus.get(pid, 0) <= now
            if len(self._focus) < 16 or pid in self._focus:
                self._focus[pid] = now + 5
                if new:
                    self._wake.set()

    def _focused(self):
        with self._focus_lock:
            self._focus = {k: until for k, until in self._focus.items() if until > time.monotonic()}
            return set(self._focus)

    def request_stop(self, signum: int = 0, frame: Any = None) -> None:
        logger.info("received stop signal (%s)", signum)
        self._stop = True
        self._wake.set()

    def poll_once(self, focus=None) -> int:
        started = time.monotonic()
        try:
            return self._poll_once(focus)
        finally:
            self.router.metrics.observe("focused_poll" if focus else "poll", time.monotonic() - started)

    def _poll_once(self, focus) -> int:
        now = time.time()
        if focus:
            rows = (self.store.get_pane(pid) for pid in focus)
            snapshot = {p["pane_id"]: p for p in rows if p}
        else:
            snapshot = {p["pane_id"]: p for p in self.store.list_panes(include_dead=True)}
        existing_list = [p for p in snapshot.values() if p["alive"]]
        try:
            panes = tmux_ctl.list_panes()
        except tmux_ctl.PaneScanError as exc:
            logger.warning("Skipping incomplete tmux scan: %s", exc)
            stale = [dict(p, stale=1) for p in existing_list if not p["stale"]]
            if stale:
                self.store.upsert_panes_batch(stale)
                if self.web_server:
                    self.web_server.notify_state_change()
            return 0
        events = {}
        notifications = {}
        need_ps = (not self._last_procs) or ((now - self._last_ps_at) >= 15.0)
        if not need_ps:
            for info_chk in panes:
                if info_chk.get("dead") or (focus and info_chk["pane_id"] not in focus):
                    continue
                pid_c = str(info_chk["pane_id"])
                c_ent = self._pane_tool_cache.get(pid_c)
                if c_ent is None or c_ent[0] != int(info_chk["pane_pid"]) or c_ent[1] != str(info_chk["current_command"]):
                    need_ps = True
                    break
        if need_ps:
            procs, children = tmux_ctl.list_process_tree()
            # Never keep a tool classification from an older process tree,
            # even when the current scan only revisits focused panes.
            self._pane_tool_cache.clear()
            self._last_procs = procs
            self._last_children = children
            self._last_ps_at = now
        else:
            procs, children = self._last_procs, self._last_children
        existing_map = {str(r["pane_id"]): r for r in existing_list}
        seen_ids: Set[str] = set()
        dirty_panes: List[Dict[str, Any]] = []
        changed_keys: List[str] = []

        poll_idle_done = float(self.cfg.get("idle_done_sec", 8.0))
        stuck_timeout = float(self.cfg.get("stuck_timeout_sec", 900.0))
        summary_lines = int(self.cfg.get("summary_lines", 12))
        capture_lines = int(self.cfg.get("capture_lines", 120))
        include_shells = bool(self.cfg.get("include_plain_shells", False))

        due = []
        for info in panes:
            if info.get("dead"):
                continue
            pane_id = str(info["pane_id"])
            if focus and pane_id not in focus:
                continue
            pane_pid = int(info["pane_pid"])
            cur_cmd = str(info["current_command"])
            cur_title = str(info["title"])
            cur_act = int(info.get("activity") or 0)
            c_ent = self._pane_tool_cache.get(pane_id)
            if not need_ps and c_ent is not None and c_ent[0] == pane_pid and c_ent[1] == cur_cmd and c_ent[2] == cur_title:
                tool = c_ent[3]
            else:
                desc = tmux_ctl.get_descendants(pane_pid, procs, children)
                tool = detector.detect_tool(
                    cur_cmd,
                    cur_title,
                    desc,
                    include_plain_shells=include_shells,
                )
                self._pane_tool_cache[pane_id] = (pane_pid, cur_cmd, cur_title, tool)
            if not tool:
                if not procs and pane_id in existing_map:
                    # A missing process tree can hide a CLI launched by a wrapper.
                    seen_ids.add(pane_id)
                    if not existing_map[pane_id]["stale"]:
                        dirty_panes.append(dict(existing_map[pane_id], stale=1))
                        changed_keys.append("local::" + pane_id)
                continue

            seen_ids.add(pane_id)
            prev = existing_map.get(pane_id)
            # Empty activity fields are not proof of inactivity. Coarse timestamps
            # can miss output in the same second as the previous capture.
            if prev is not None and not focus:
                prev_st_chk = str(prev.get("status", "idle"))
                last_cap_t, last_cap_act = self._pane_last_cap.get(pane_id, (0.0, -1))
                is_cold = prev_st_chk in ("idle", "done")
                act_unchanged = (0 < cur_act == last_cap_act and cur_act < int(last_cap_t))
                title_same = (cur_title == str(prev.get("title", "")))
                if (is_cold and act_unchanged and title_same and not prev["stale"]
                        and all(prev.get(k) == info.get(k) for k in ("cwd", "target", "window_index", "pane_index"))
                        and prev.get("tool") == tool
                        and prev["pane_pid"] == pane_pid and prev["session"] == info["session"]
                        and prev["instance"] == info.get("instance", "") and (now - last_cap_t) < 8.0):
                    continue
            due.append((info, tool))

        stats = {}
        started = time.monotonic()
        captured = tmux_ctl.capture_many([p for p, _ in due], capture_lines,
                                         self.cfg.get("capture_batch_size", 10), stats)
        self.router.metrics.observe("capture", time.monotonic() - started, panes=len(seen_ids),
                                    captured=len(due), activity_missing=sum(not p.get("activity") for p in panes),
                                    **stats)
        for info, tool in due:
            pane_id = str(info["pane_id"])
            pane_pid = int(info["pane_pid"])
            cur_act = int(info.get("activity") or 0)
            prev = existing_map.get(pane_id)
            ok, raw_out = captured[pane_id]
            if not ok:
                if prev and not prev["stale"]:
                    dirty_panes.append(dict(prev, stale=1))
                    changed_keys.append("local::" + pane_id)
                continue
            if prev and (prev["pane_pid"] != pane_pid or prev["instance"] != info.get("instance", "")):
                prev = None
                self._pane_raw_cache.pop(pane_id, None)
            self._pane_last_cap[pane_id] = (now, cur_act)

            raw_sig = ""
            if prev is not None:
                raw_sig = hashlib.sha1(
                    "{}|{}|{}|{}|{}|{}|{}".format(
                        tool,
                        info["title"],
                        prev.get("status", ""),
                        prev.get("source", ""),
                        prev.get("last_hook_at", 0.0),
                        prev.get("last_output_hash", ""),
                        raw_out,
                    ).encode("utf-8", errors="replace")
                ).hexdigest()
            cached = self._pane_raw_cache.get(pane_id) if prev is not None else None
            need_timeout = (
                prev is not None
                and str(prev.get("status", "")) == "running"
                and (now - float(prev.get("last_change_at") or now)) >= (1.5 if tool == "claude" else poll_idle_done)
            )
            need_hook_expire = (
                prev is not None
                and str(prev.get("source", "")) == "hook"
                and float(prev.get("last_hook_at") or 0.0) > 0.0
                and (now - float(prev.get("last_hook_at") or 0.0)) >= 300.0
            )
            if cached is not None and cached[0] == raw_sig and not need_timeout and not need_hook_expire:
                new_status, new_hash, err_hint = cached[1], cached[2], cached[3]
            else:
                new_status, new_hash, err_hint = detector.infer_status(
                    tool=tool,
                    title=str(info["title"]),
                    raw_output=raw_out,
                    now=now,
                    idle_done_sec=poll_idle_done,
                    prev_record=prev,
                )
                if raw_sig:
                    self._pane_raw_cache[pane_id] = (raw_sig, new_status, new_hash, err_hint)
            if prev is None:
                summary = extract_summary(raw_out, max_lines=summary_lines) if raw_out else ""
                rec = {
                    "pane_id": pane_id,
                    "revision": snapshot.get(pane_id, {}).get("revision", -1),
                    "instance": info.get("instance", ""),
                    "session": str(info["session"]),
                    "window_index": int(info["window_index"]),
                    "pane_index": int(info["pane_index"]),
                    "target": str(info["target"]),
                    "tool": tool,
                    "status": new_status,
                    "prev_status": "",
                    "source": "poll",
                    "title": str(info["title"]),
                    "cwd": str(info["cwd"]),
                    "pane_pid": pane_pid,
                    "status_since": now,
                    "last_change_at": now,
                    "last_output_hash": new_hash,
                    "last_hook_at": 0.0,
                    "last_seen_at": now,
                    "last_summary": summary,
                    "last_error": err_hint,
                    "stuck_notified_at": 0.0,
                    "alive": 1,
                }
                dirty_panes.append(rec)
                changed_keys.append("local::{}".format(pane_id))
                continue

            old_status = str(prev.get("status", "idle"))
            old_since = float(prev.get("status_since") or now)
            old_hash = str(prev.get("last_output_hash", ""))
            output_changed = bool(new_hash != old_hash)
            last_change_at = now if output_changed else float(prev.get("last_change_at") or now)
            summary = extract_summary(raw_out, max_lines=summary_lines) if (raw_out and output_changed) else ""

            new_session = str(info["session"])
            new_win = int(info["window_index"])
            new_pidx = int(info["pane_index"])
            new_target = str(info["target"])
            new_title = str(info["title"])
            new_cwd = str(info["cwd"])
            meta_changed = (
                prev["stale"] or info.get("instance", "") != prev["instance"]
                or new_session != str(prev.get("session", ""))
                or new_win != int(prev.get("window_index", 0) or 0)
                or new_pidx != int(prev.get("pane_index", 0) or 0)
                or new_target != str(prev.get("target", ""))
                or tool != str(prev.get("tool", ""))
                or new_title != str(prev.get("title", ""))
                or new_cwd != str(prev.get("cwd", ""))
                or pane_pid != int(prev.get("pane_pid", 0) or 0)
                or bool(err_hint and err_hint != str(prev.get("last_error", "")))
            )

            rec = dict(prev)
            rec.update(
                {
                    "session": new_session,
                    "stale": 0,
                    "instance": info.get("instance", ""),
                    "window_index": new_win,
                    "pane_index": new_pidx,
                    "target": new_target,
                    "tool": tool,
                    "title": new_title,
                    "cwd": new_cwd,
                    "pane_pid": pane_pid,
                    "last_output_hash": new_hash,
                    "last_change_at": last_change_at,
                    "last_seen_at": now,
                    "alive": 1,
                }
            )
            if summary:
                rec["last_summary"] = summary
            if err_hint:
                rec["last_error"] = err_hint

            if new_status != old_status:
                rec["prev_status"] = old_status
                rec["status"] = new_status
                rec["status_since"] = now
                rec["source"] = "poll"
                rec["stuck_notified_at"] = 0.0
                dirty_panes.append(rec)
                changed_keys.append("local::{}".format(pane_id))
                events[pane_id] = dict(
                    kind="transition",
                    session=rec["session"],
                    pane_id=pane_id,
                    tool=tool,
                    old_status=old_status,
                    new_status=new_status,
                    source="poll",
                    message=rec.get("last_summary", "")[:500],
                )
                if should_notify_transition(old_status, new_status):
                    notifications[pane_id] = dict(
                        pane=rec,
                        event_status=new_status,
                        old_status=old_status,
                        duration_sec=(now - old_since),
                        summary=rec.get("last_summary", ""),
                    )
            else:
                # Stuck timeout check while remaining running with no output delta.
                stuck_updated = False
                if (
                    new_status == "running"
                    and stuck_timeout > 0
                    and (now - last_change_at) >= stuck_timeout
                    and float(rec.get("stuck_notified_at") or 0.0) <= last_change_at
                ):
                    rec["stuck_notified_at"] = now
                    stuck_updated = True
                    notifications[pane_id] = dict(
                        pane=rec,
                        event_status="stuck",
                        old_status="running",
                        duration_sec=(now - old_since),
                        summary=rec.get("last_summary", ""),
                    )
                if output_changed or meta_changed or stuck_updated:
                    dirty_panes.append(rec)
                    changed_keys.append("local::{}".format(pane_id))
                elif (now - float(prev.get("last_seen_at") or 0.0)) >= 30.0:
                    dirty_panes.append(rec)

        # Mark vanished panes as exited.
        for existing in existing_list:
            pid_key = str(existing["pane_id"])
            if focus or pid_key.startswith("hook:"):
                continue
            if pid_key not in seen_ids:
                self._pane_raw_cache.pop(pid_key, None)
                self._pane_tool_cache.pop(pid_key, None)
                self._pane_last_cap.pop(pid_key, None)
                old_status = str(existing.get("status", "idle"))
                old_since = float(existing.get("status_since") or now)
                existing["prev_status"] = old_status
                existing["status"] = "exited"
                existing["status_since"] = now
                existing["alive"] = 0
                existing["last_seen_at"] = now
                dirty_panes.append(existing)
                changed_keys.append("local::{}".format(pid_key))
                events[pid_key] = dict(
                    kind="transition",
                    session=existing["session"],
                    pane_id=pid_key,
                    tool=existing["tool"],
                    old_status=old_status,
                    new_status="exited",
                    source="poll",
                    message="pane or AI CLI exited",
                )
                if should_notify_transition(old_status, "exited"):
                    notifications[pid_key] = dict(
                        pane=existing,
                        event_status="exited",
                        old_status=old_status,
                        duration_sec=(now - old_since),
                        summary=existing.get("last_summary", ""),
                    )

        if dirty_panes:
            applied = self.store.upsert_panes_batch(dirty_panes, events)
            for key, notification in notifications.items():
                if key in applied:
                    self.notifier.notify(**notification)
            changed_keys = [k for k in changed_keys if k.split("::", 1)[1] in applied]
            if changed_keys and self.web_server:
                self.web_server.notify_state_change(changed_keys=changed_keys)

        if not focus:
            self._dispatch_queue()
            self._maybe_prune_storage(now)
        return len(seen_ids)

    def _dispatch_queue(self) -> None:
        queue = self.router.queue if hasattr(self, "router") else CommandService(self.cfg, self.store).queue
        queue.dispatch()

    def _monitor(self, poll_interval):
        next_scan = 0.0
        while not self._stop:
            self._wake.clear()
            started = time.monotonic()
            focused = self._focused()
            full = started >= next_scan
            try:
                if full:
                    next_scan = started + poll_interval
                    self.poll_once()
                    self._maybe_flush_memory_hits(time.time())
                elif focused:
                    self.poll_once(focused)
            except Exception:
                logger.exception("poll_once error")
            deadline = min(next_scan, started + .3) if focused else next_scan
            # Debounce repeated browser events and bound shutdown latency.
            while not self._stop and time.monotonic() < deadline:
                if self._wake.wait(max(0, min(.2, deadline - time.monotonic()))):
                    break
            if time.monotonic() >= deadline:
                time.sleep(.01)

    def run_forever(self) -> None:
        pid_path = get_pid_path()
        with open(pid_path, "w", encoding="utf-8") as f:
            f.write(str(os.getpid()))

        signal.signal(signal.SIGTERM, self.request_stop)
        signal.signal(signal.SIGINT, self.request_stop)

        self.store.recover_queue()
        self.router.queue.start()
        self.unix_server.start()
        if self.http_server:
            self.http_server.start()
        if self.web_server:
            self.web_server.start()

        poll_interval = max(0.5, float(self.cfg.get("poll_interval_sec", 2.0)))
        logger.info("ai-panel daemon started (pid=%d, poll=%.1fs)", os.getpid(), poll_interval)
        try:
            self._monitor(poll_interval)
        finally:
            logger.info("ai-panel daemon shutting down")
            self.unix_server.stop()
            self.router.queue.stop()
            if self.http_server:
                self.http_server.stop()
            if self.web_server:
                self.web_server.stop()
            self.store.close()
            try:
                if read_pid() == os.getpid():
                    os.unlink(pid_path)
            except OSError:
                pass


def run_daemon_foreground(config_path: str = "") -> None:
    from .config import ensure_common_paths

    ensure_common_paths()
    cfg = load_config(config_path)
    _setup_logging(get_log_path())
    daemon = MonitorDaemon(cfg)
    daemon.run_forever()


def start_daemon_background(config_path: str = "") -> Dict[str, Any]:
    if is_daemon_running():
        return {"ok": True, "already_running": True, "pid": read_pid()}
    project_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    cmd: List[str] = [sys.executable, "-m", "ai_panel", "_daemon"]
    if config_path:
        cmd.extend(["--config", config_path])
    log_f = open(get_log_path(), "a", encoding="utf-8")
    proc = subprocess.Popen(
        cmd,
        cwd=project_root,
        stdout=log_f,
        stderr=log_f,
        stdin=subprocess.DEVNULL,
        start_new_session=True,
    )
    # Wait briefly for socket to appear.
    cfg = load_config(config_path)
    sock = get_socket_path(cfg)
    deadline = time.time() + 4.0
    while time.time() < deadline:
        if os.path.exists(sock) and proc.poll() is None:
            return {"ok": True, "pid": proc.pid, "socket": sock}
        time.sleep(0.1)
    if proc.poll() is not None:
        return {"ok": False, "error": "daemon exited early (check {})".format(get_log_path())}
    return {"ok": True, "pid": proc.pid, "socket": sock}


def stop_daemon() -> Dict[str, Any]:
    pid = read_pid()
    if not pid:
        return {"ok": True, "stopped": False, "message": "daemon not running"}
    try:
        os.kill(pid, signal.SIGTERM)
    except OSError:
        try:
            os.unlink(get_pid_path())
        except OSError:
            pass
        return {"ok": True, "stopped": False, "message": "stale pid cleaned"}
    deadline = time.time() + 5.0
    while time.time() < deadline:
        try:
            os.kill(pid, 0)
        except OSError:
            return {"ok": True, "stopped": True, "pid": pid}
        time.sleep(0.1)
    try:
        os.kill(pid, signal.SIGKILL)
    except OSError:
        pass
    return {"ok": True, "stopped": True, "pid": pid, "forced": True}
