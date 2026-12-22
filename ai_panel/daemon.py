"""Background monitoring daemon, lifecycle helpers, and RPC client."""

import logging
import os
import signal
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional, Set

from . import detector, tmux_ctl
from .config import get_db_path, get_log_path, get_pid_path, get_socket_path, load_config
from .notifier import Notifier, should_notify_transition
from .remote import HttpControlServer, UnixControlServer, send_unix_request
from .router import CommandRouter
from .sanitizer import extract_summary
from .store import StateStore
from .web import WebConsoleServer

logger = logging.getLogger("ai_panel.daemon")


def _setup_logging(log_path: str) -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=[logging.FileHandler(log_path, encoding="utf-8")],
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
    except OSError:
        return None


class MonitorDaemon:
    def __init__(self, cfg: Dict[str, Any]):
        self.cfg = cfg
        self.store = StateStore(get_db_path())
        self.notifier = Notifier(cfg, self.store)
        self.router = CommandRouter(cfg, self.store, self.notifier)
        self.unix_server = UnixControlServer(get_socket_path(cfg), self.router)
        self.http_server: Optional[HttpControlServer] = None
        if cfg.get("http", {}).get("enabled"):
            self.http_server = HttpControlServer(cfg["http"], self.router)
        self.web_server: Optional[WebConsoleServer] = None
        if cfg.get("web", {}).get("enabled"):
            self.web_server = WebConsoleServer(cfg["web"], self.router)
        self._stop = False

    def request_stop(self, signum: int = 0, frame: Any = None) -> None:
        logger.info("received stop signal (%s)", signum)
        self._stop = True

    def poll_once(self) -> int:
        now = time.time()
        panes = tmux_ctl.list_panes()
        procs, children = tmux_ctl.list_process_tree()
        seen_ids: Set[str] = set()

        poll_idle_done = float(self.cfg.get("idle_done_sec", 8.0))
        stuck_timeout = float(self.cfg.get("stuck_timeout_sec", 900.0))
        summary_lines = int(self.cfg.get("summary_lines", 12))
        capture_lines = int(self.cfg.get("capture_lines", 120))
        include_shells = bool(self.cfg.get("include_plain_shells", False))

        for info in panes:
            if info.get("dead"):
                continue
            pane_id = str(info["pane_id"])
            pane_pid = int(info["pane_pid"])
            desc = tmux_ctl.get_descendants(pane_pid, procs, children)
            tool = detector.detect_tool(
                str(info["current_command"]),
                str(info["title"]),
                desc,
                include_plain_shells=include_shells,
            )
            if not tool:
                continue

            seen_ids.add(pane_id)
            prev = self.store.get_pane(pane_id)
            ok, raw_out = tmux_ctl.capture_pane(pane_id, lines=capture_lines)
            if not ok:
                raw_out = ""

            new_status, new_hash, err_hint = detector.infer_status(
                tool=tool,
                title=str(info["title"]),
                raw_output=raw_out,
                now=now,
                idle_done_sec=poll_idle_done,
                prev_record=prev,
            )
            summary = extract_summary(raw_out, max_lines=summary_lines) if raw_out else ""

            if prev is None:
                rec = {
                    "pane_id": pane_id,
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
                self.store.upsert_pane(rec)
                continue

            old_status = str(prev.get("status", "idle"))
            old_since = float(prev.get("status_since") or now)
            old_hash = str(prev.get("last_output_hash", ""))
            output_changed = bool(new_hash != old_hash)
            last_change_at = now if output_changed else float(prev.get("last_change_at") or now)

            rec = dict(prev)
            rec.update(
                {
                    "session": str(info["session"]),
                    "window_index": int(info["window_index"]),
                    "pane_index": int(info["pane_index"]),
                    "target": str(info["target"]),
                    "tool": tool,
                    "title": str(info["title"]),
                    "cwd": str(info["cwd"]),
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
                self.store.upsert_pane(rec)
                self.store.add_event(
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
                    self.notifier.notify(
                        rec,
                        event_status=new_status,
                        old_status=old_status,
                        duration_sec=(now - old_since),
                        summary=rec.get("last_summary", ""),
                    )
            else:
                # Stuck timeout check while remaining running with no output delta.
                if (
                    new_status == "running"
                    and stuck_timeout > 0
                    and (now - last_change_at) >= stuck_timeout
                    and float(rec.get("stuck_notified_at") or 0.0) <= last_change_at
                ):
                    rec["stuck_notified_at"] = now
                    self.notifier.notify(
                        rec,
                        event_status="stuck",
                        old_status="running",
                        duration_sec=(now - old_since),
                        summary=rec.get("last_summary", ""),
                    )
                self.store.upsert_pane(rec)

        # Mark vanished panes as exited.
        for existing in self.store.list_panes(include_dead=False):
            pid_key = str(existing["pane_id"])
            if pid_key.startswith("hook:"):
                continue
            if pid_key not in seen_ids:
                old_status = str(existing.get("status", "idle"))
                old_since = float(existing.get("status_since") or now)
                existing["prev_status"] = old_status
                existing["status"] = "exited"
                existing["status_since"] = now
                existing["alive"] = 0
                existing["last_seen_at"] = now
                self.store.upsert_pane(existing)
                self.store.add_event(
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
                    self.notifier.notify(
                        existing,
                        event_status="exited",
                        old_status=old_status,
                        duration_sec=(now - old_since),
                        summary=existing.get("last_summary", ""),
                    )

        self._dispatch_queue()
        return len(seen_ids)

    def _dispatch_queue(self) -> None:
        pending = self.store.list_queue(status="pending", limit=40)
        dispatched_panes: Set[str] = set()
        for item in pending:
            pane = self.store.find_pane(item["target"])
            if not pane or not pane.get("alive", 1):
                self.store.update_queue_item(int(item["id"]), "failed", "pane gone")
                continue
            pid_key = str(pane["pane_id"])
            if pid_key in dispatched_panes:
                continue
            if pane["status"] in ("idle", "done", "waiting_input") or item.get("force"):
                ok, msg = tmux_ctl.send_text_safe(pid_key, item["text"], enter=True)
                self.store.update_queue_item(
                    int(item["id"]), "sent" if ok else "failed", msg
                )
                dispatched_panes.add(pid_key)
                self.store.add_event(
                    kind="queue_sent" if ok else "queue_failed",
                    session=pane["session"],
                    pane_id=pid_key,
                    tool=pane["tool"],
                    old_status=pane["status"],
                    new_status="running" if ok else pane["status"],
                    source="queue",
                    message="auto-sent #{}: {}".format(item["id"], str(item["text"])[:120]),
                )
                if ok:
                    now = time.time()
                    pane["prev_status"] = pane["status"]
                    pane["status"] = "running"
                    pane["status_since"] = now
                    pane["last_change_at"] = now
                    self.store.upsert_pane(pane)

    def run_forever(self) -> None:
        pid_path = get_pid_path()
        with open(pid_path, "w", encoding="utf-8") as f:
            f.write(str(os.getpid()))

        signal.signal(signal.SIGTERM, self.request_stop)
        signal.signal(signal.SIGINT, self.request_stop)

        self.unix_server.start()
        if self.http_server:
            self.http_server.start()
        if self.web_server:
            self.web_server.start()

        poll_interval = max(0.5, float(self.cfg.get("poll_interval_sec", 2.0)))
        logger.info("ai-panel daemon started (pid=%d, poll=%.1fs)", os.getpid(), poll_interval)
        try:
            while not self._stop:
                t0 = time.time()
                try:
                    self.poll_once()
                except Exception as exc:
                    logger.exception("poll_once error: %s", exc)
                elapsed = time.time() - t0
                sleep_left = max(0.1, poll_interval - elapsed)
                end_at = time.time() + sleep_left
                while not self._stop and time.time() < end_at:
                    time.sleep(0.2)
        finally:
            logger.info("ai-panel daemon shutting down")
            self.unix_server.stop()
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
