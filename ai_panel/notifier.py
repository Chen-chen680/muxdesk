"""Notification engine with edge triggering, mute/cooldown, and pluggable transports."""

import json
import logging
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional

from . import tmux_ctl
from .config import get_notify_log_path
from .sanitizer import redact_secrets
from .store import StateStore

logger = logging.getLogger("ai_panel.notifier")

STATUS_LABELS = {
    "running": "▶ 运行中",
    "waiting_input": "⏳ 等待输入/审批",
    "done": "✓ 已完成",
    "error": "✗ 异常",
    "exited": "■ 已退出",
    "idle": "○ 空闲",
    "stuck": "⚠ 可能卡住",
}


def format_duration(seconds: float) -> str:
    sec = max(0, int(seconds))
    if sec < 60:
        return "{}s".format(sec)
    if sec < 3600:
        return "{}m{}s".format(sec // 60, sec % 60)
    return "{}h{}m".format(sec // 3600, (sec % 3600) // 60)


def should_notify_transition(old_status: str, new_status: str) -> bool:
    if new_status == old_status:
        return False
    if new_status == "waiting_input":
        return True
    if new_status == "error":
        return True
    if new_status == "done" and old_status in ("running", "waiting_input"):
        return True
    if new_status == "exited" and old_status in ("running", "waiting_input", "error"):
        return True
    return False


def is_quiet_hours(cfg: Dict[str, Any], event_status: str = "", now_ts: Optional[float] = None) -> bool:
    qh = cfg.get("quiet_hours") if isinstance(cfg.get("quiet_hours"), dict) else {}
    if not qh.get("enabled"):
        return False
    if qh.get("allow_errors", True) and event_status in ("error", "stuck"):
        return False
    try:
        sh, sm = [int(x) for x in str(qh.get("start", "23:00")).split(":", 1)]
        eh, em = [int(x) for x in str(qh.get("end", "08:00")).split(":", 1)]
    except (ValueError, TypeError):
        return False
    lt = time.localtime(now_ts if now_ts is not None else time.time())
    cur = lt.tm_hour * 60 + lt.tm_min
    start_m = sh * 60 + sm
    end_m = eh * 60 + em
    if start_m == end_m:
        return False
    if start_m < end_m:
        return start_m <= cur < end_m
    return cur >= start_m or cur < end_m


def build_webhook_payload(
    webhook_cfg: Dict[str, Any],
    text: str,
    pane: Optional[Dict[str, Any]] = None,
    event_status: str = "",
    old_status: str = "",
    duration_sec: float = 0.0,
) -> Dict[str, Any]:
    fmt = str(webhook_cfg.get("format", "text")).strip().lower()
    if fmt == "blocks":
        body: List[Dict[str, Any]] = [{"type": "TEXT", "content": text}]
        at_users = webhook_cfg.get("at_users") or []
        if at_users:
            body.append({"type": "AT", "atuserids": [str(u) for u in at_users]})
        return {"message": {"body": body}}
    if fmt == "slack":
        return {"text": text, "mrkdwn": True}
    if fmt == "discord":
        return {"content": text[:1990]}
    if fmt == "telegram":
        return {
            "chat_id": str(webhook_cfg.get("chat_id", "")),
            "text": text[:4000],
            "disable_web_page_preview": True,
        }
    if fmt == "json":
        p = pane or {}
        return {
            "event": event_status,
            "old_status": old_status,
            "session": p.get("session", ""),
            "pane_id": p.get("pane_id", ""),
            "target": p.get("target", ""),
            "tool": p.get("tool", ""),
            "duration_sec": int(duration_sec),
            "text": text,
            "ts": time.time(),
        }
    return {"text": text}


def build_notification_text(
    pane: Dict[str, Any],
    event_status: str,
    old_status: str,
    duration_sec: float,
    summary: str,
) -> str:
    label = STATUS_LABELS.get(event_status, event_status)
    header = "[ai-panel] {} | {} ({})".format(
        label, pane.get("session", "?"), pane.get("tool", "?")
    )
    meta = "pane={}  state={} -> {}  duration={}".format(
        pane.get("target") or pane.get("pane_id", "?"),
        old_status or "-",
        event_status,
        format_duration(duration_sec),
    )
    parts = [header, meta]
    title = (pane.get("title") or "").strip()
    if title:
        parts.append("title: {}".format(redact_secrets(title)[:120]))
    if summary:
        parts.append("--- 最近输出 ---")
        parts.append(redact_secrets(summary))
    return "\n".join(parts)


class Notifier:
    def __init__(self, cfg: Dict[str, Any], store: StateStore):
        self.cfg = cfg
        self.store = store

    def notify(
        self,
        pane: Dict[str, Any],
        event_status: str,
        old_status: str,
        duration_sec: float,
        summary: str = "",
        force: bool = False,
    ) -> bool:
        session = str(pane.get("session", ""))
        pane_id = str(pane.get("pane_id", ""))
        if not force and self.store.is_muted(session, pane_id):
            logger.debug("suppressed muted notification for %s (%s)", session, pane_id)
            return False
        if not force and is_quiet_hours(self.cfg, event_status=event_status):
            logger.debug("suppressed quiet-hours notification for %s %s", session, event_status)
            return False

        cooldown = float(self.cfg.get("notify_cooldown_sec", 60.0))
        if not force:
            allowed = self.store.check_and_mark_notify(
                "{}:{}".format(pane_id or session, event_status),
                event_status,
                cooldown,
            )
            if not allowed:
                logger.debug("suppressed cooldown notification for %s %s", session, event_status)
                return False

        text = build_notification_text(pane, event_status, old_status, duration_sec, summary)
        self.store.add_event(
            kind="notify",
            session=session,
            pane_id=pane_id,
            tool=str(pane.get("tool", "")),
            old_status=old_status,
            new_status=event_status,
            source="notifier",
            message=text[:1500],
        )

        notifiers_cfg = self.cfg.get("notifiers") or {}

        log_cfg = notifiers_cfg.get("log_file") or {}
        if log_cfg.get("enabled", True):
            self._send_log(pane, event_status, old_status, duration_sec, text)

        tmux_cfg = notifiers_cfg.get("tmux_message") or {}
        if tmux_cfg.get("enabled", True):
            short = "[ai-panel] {} {} ({}) {}".format(
                STATUS_LABELS.get(event_status, event_status),
                session,
                pane.get("tool", "?"),
                format_duration(duration_sec),
            )
            tmux_ctl.display_message(
                short,
                display_ms=int(tmux_cfg.get("display_ms", 4000)),
                bell=bool(tmux_cfg.get("bell", False)),
            )

        webhook_cfg = notifiers_cfg.get("webhook") or {}
        if webhook_cfg.get("enabled") and webhook_cfg.get("url"):
            t = threading.Thread(
                target=self._send_webhook,
                args=(dict(webhook_cfg), text, dict(pane), event_status, old_status, duration_sec),
                daemon=True,
            )
            t.start()

        return True

    def _send_log(
        self,
        pane: Dict[str, Any],
        event_status: str,
        old_status: str,
        duration_sec: float,
        text: str,
    ) -> None:
        rec = {
            "ts": time.time(),
            "session": pane.get("session", ""),
            "pane_id": pane.get("pane_id", ""),
            "target": pane.get("target", ""),
            "tool": pane.get("tool", ""),
            "old_status": old_status,
            "new_status": event_status,
            "duration_sec": int(duration_sec),
            "text": text,
        }
        try:
            with open(get_notify_log_path(), "a", encoding="utf-8") as f:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
        except OSError as exc:
            logger.warning("failed writing notifications.jsonl: %s", exc)

    def _send_webhook(
        self,
        webhook_cfg: Dict[str, Any],
        text: str,
        pane: Optional[Dict[str, Any]] = None,
        event_status: str = "",
        old_status: str = "",
        duration_sec: float = 0.0,
    ) -> None:
        url = str(webhook_cfg.get("url", "")).strip()
        if not url:
            return
        payload = build_webhook_payload(
            webhook_cfg, text, pane=pane, event_status=event_status, old_status=old_status, duration_sec=duration_sec
        )
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            headers={"Content-Type": "application/json; charset=utf-8"},
            method="POST",
        )
        timeout = float(webhook_cfg.get("timeout_sec", 15.0))
        use_proxy = bool(webhook_cfg.get("use_proxy", False))
        opener = (
            urllib.request.build_opener()
            if use_proxy
            else urllib.request.build_opener(urllib.request.ProxyHandler({}))
        )
        try:
            with opener.open(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
            try:
                parsed = json.loads(raw) if raw else {}
                if isinstance(parsed, dict) and parsed.get("errcode", 0) != 0:
                    logger.warning("webhook returned error: %s", raw[:300])
                else:
                    logger.info("webhook sent ok")
            except ValueError:
                logger.info("webhook sent (non-json response): %s", raw[:120])
        except (urllib.error.URLError, OSError) as exc:
            logger.warning("webhook failed: %s", exc)
