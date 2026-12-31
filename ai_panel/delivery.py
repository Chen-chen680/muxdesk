"""Shared input delivery and durable queue rules for Web, CLI, daemon and A2A."""

import threading
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from . import tmux_ctl
from .store import pane_instance


class PaneStateService:
    def __init__(self, store):
        self.store = store
        self.on_sent = None

    def commit_hook(self, pane, status, tool, now, summary, name):
        # Capture happens outside the transaction. Rebase a late Hook on a newer
        # poll only for the same instance and never over a newer Hook.
        for _ in range(3):
            old, since = pane["status"], pane["status_since"]
            rec = dict(pane, tool=tool or pane["tool"], source="hook", last_hook_at=now,
                       last_seen_at=now, alive=int(status != "exited"))
            if summary:
                rec["last_summary"] = summary
            if status != old:
                rec.update(prev_status=old, status=status, status_since=now,
                           last_change_at=now, stuck_notified_at=0.0)
            event = dict(kind="hook", session=rec["session"], pane_id=rec["pane_id"], tool=rec["tool"],
                         old_status=old, new_status=status, source="hook:" + name, message=summary[:500] or name)
            if self.store.upsert_pane(rec, event):
                return rec, old, since
            current = self.store.get_pane(pane["pane_id"])
            if (not current or pane_instance(current) != pane_instance(pane) or not current["alive"]
                    or current["last_hook_at"] >= now):
                break
            pane = current
        return None

    def mark_sent(self, pane, event=None):
        now = time.time()
        rec = dict(pane, prev_status=pane["status"], status="running", status_since=now,
                   last_change_at=now, stuck_notified_at=0.0)
        if not self.store.upsert_pane(rec, event) and event:
            # A newer Hook or poll won. Preserve its status and still audit the action.
            self.store.add_event(**event)
        if self.on_sent:
            self.on_sent(pane["pane_id"])


class CommandService:
    def __init__(self, cfg, store):
        self.cfg, self.store = cfg, store
        self.locks = defaultdict(threading.RLock)
        self.hub = None
        self.states = PaneStateService(store)
        self.queue = QueueService(self)

    def check(self, pane):
        policy = self.cfg.get("safety") or {}
        if not policy.get("allow_free_text_send", True) or pane["session"] in policy.get("blocked_sessions", []):
            return "session is blocked by safety policy"
        if not pane.get("alive", True):
            return "pane gone"
        if pane.get("stale"):
            return "窗格状态过期，请等待重新采集"
        if pane["status"] == "waiting_input":
            return "当前正在等待输入，请使用审批或终端按键"
        return ""

    def direct(self, observed, text, enter, source, require_idle=False):
        pid = observed["pane_id"]
        with self.locks[("local", pid)]:
            pane = self.store.get_pane(pid)
            if not pane or pane_instance(pane) != pane_instance(observed):
                return {"ok": False, "error": "目标窗格已变化，请刷新"}
            error = self.check(pane)
            if error:
                return {"ok": False, "error": error}
            if require_idle and pane["status"] not in ("idle", "done"):
                return {"ok": False, "error": "目标忙碌"}
            ok, msg = self._send(pane, text, enter)
            event = dict(kind="command", session=pane["session"], pane_id=pid, tool=pane["tool"],
                         old_status=pane["status"], new_status="running" if ok else pane["status"],
                         source=source, message="send({}): {}".format("ok" if ok else msg, text[:120]))
            if not ok:
                self.store.add_event(**event)
                return {"ok": False, "error": msg, "unknown": msg.startswith("unknown:")}
            self.states.mark_sent(pane, event)
            return {"ok": True, "queued": False, "session": pane["session"], "target": pane["target"],
                    "message": "sent to {}".format(pane["target"])}

    @staticmethod
    def _send(pane, text, enter):
        if pane.get("instance") and not tmux_ctl.verify_instance(pane):
            return False, "目标窗格已变化或不可用"
        return tmux_ctl.send_text_safe(pane["pane_id"], text, enter=enter)

    def remote_send(self, node, args, source):
        pid, text = args.get("target"), args.get("text")
        pane = self.hub.remote_pane(node, pid)
        if not pane or not isinstance(text, str) or not text.strip():
            return {"ok": False, "error": "未找到远端窗格或内容为空"}
        policy = self.cfg.get("safety") or {}
        if not policy.get("allow_free_text_send", True) or pane["session"] in policy.get("blocked_sessions", []):
            return {"ok": False, "error": "session is blocked by safety policy"}
        if args.get("instance") and pane.get("instance") != args["instance"]:
            return {"ok": False, "error": "目标会话已变化，请刷新"}
        if args.get("queue"):
            if not pane["can_deliver"] or not pane.get("instance"):
                return {"ok": False, "error": "远端 Agent 暂不支持排队，请升级后重试"}
            qid = self.store.enqueue_command(pid, text, source=source, node=node,
                                             instance=pane_instance(pane), enter=args.get("enter", True))
            return {"ok": True, "queued": True, "queue_id": qid, "message": "已排队 #{}".format(qid)}
        with self.locks[(node, pid)]:
            current = self.hub.remote_pane(node, pid)
            if not current or pane_instance(pane) != pane_instance(current):
                return {"ok": False, "error": "目标会话已变化，请刷新"}
            error = self.check(current)
            if error:
                return {"ok": False, "error": error}
            if args.get("require_idle") and (not current["can_deliver"] or current["status"] not in ("idle", "done")):
                return {"ok": False, "error": "目标忙碌或 Agent 需升级"}
            result = self.hub.call_node(node, "send", dict(args, instance=current.get("instance", "")))
            if not result.get("ok") and not result.get("not_sent"):
                return dict(result, unknown=True)
            return result


class QueueService:
    def __init__(self, commands):
        self.commands = commands
        self.store = commands.store
        self.pool = None
        self.workers = {}
        self.last_remote = 0

    def start(self):
        self.pool = ThreadPoolExecutor(max_workers=4)

    def stop(self):
        if self.pool:
            self.pool.shutdown(wait=True)
            self.pool = None
            self.workers.clear()

    def dispatch(self):
        for key, future in list(self.workers.items()):
            if future.done():
                del self.workers[key]
                future.result()
        remote = []
        for item in self.store.queue_heads():
            if self.pool and item["node"] != "local":
                remote.append(item)
            else:
                self.deliver(item, auto=True)
        # Rotate across targets even if earlier nodes stay offline or busy.
        for item in sorted(remote, key=lambda row: row["id"] <= self.last_remote):
            if len(self.workers) >= 4:
                break
            key = (item["node"], item["target"])
            hub = self.commands.hub
            if key in self.workers or not hub or not hub.is_online(key[0]):
                continue
            pane = hub.remote_pane(*key)
            if pane and pane_instance(pane) == item["instance"] and (
                    pane.get("stale") or pane.get("status") not in ("idle", "done")):
                continue
            self.last_remote = item["id"]
            self.workers[key] = self.pool.submit(self.deliver, item, True)

    def deliver(self, candidate, auto=False, retry_failed_at=None):
        retry = retry_failed_at is not None
        if retry and (auto or not isinstance(retry_failed_at, (int, float)) or not retry_failed_at):
            return {"ok": False, "error": "无效的重试记录"}
        if not candidate or candidate["status"] != ("failed" if retry else "pending"):
            return {"ok": False, "error": "消息不存在或已被处理"}
        if retry and candidate["sent_at"] != retry_failed_at:
            return {"ok": False, "error": "消息不存在或已被处理"}
        node, pid, qid = candidate["node"], candidate["target"], candidate["id"]
        lock = self.commands.locks[(node, pid)]
        if not lock.acquire(blocking=False):
            return {"ok": False, "error": "该窗格正在投递"}
        try:
            if node == "local":
                pane = self.store.get_pane(pid)
            else:
                if not self.commands.hub or not self.commands.hub.is_online(node):
                    return {"ok": False, "error": "节点离线"}
                pane = self.commands.hub.remote_pane(node, pid)
            terminal = ""
            if not pane or not pane.get("alive", True):
                terminal, msg = "failed", "pane gone"
            elif node != "local" and not pane["can_deliver"]:
                return {"ok": False, "error": "远端 Agent 不支持排队"}
            elif candidate["instance"] != pane_instance(pane):
                terminal, msg = "review", "目标会话已变化，请核对"
            else:
                error = self.commands.check(pane)
                if error or (auto and pane["status"] not in ("idle", "done")):
                    return {"ok": False, "error": error or "目标忙碌"}
            item = self.store.claim_queue(qid, retry_failed_at) if retry else self.store.claim_queue(qid)
            if not item:
                return {"ok": False, "error": "消息已被领取或取消"}
            if terminal:
                self.store.finish_queue(item, terminal, msg)
                return {"ok": False, "error": msg}
            try:
                if node == "local":
                    current = self.store.get_pane(pid)
                    if not current or pane_instance(current) != item["instance"]:
                        self.store.finish_queue(item, "review", "目标会话已变化，请核对")
                        return {"ok": False, "error": "目标会话已变化"}
                    error = self.commands.check(current)
                    if error or (auto and current["status"] not in ("idle", "done")):
                        self.store.finish_queue(item, "pending", error or "目标忙碌")
                        return {"ok": False, "error": error or "目标忙碌"}
                    pane = current
                    ok, msg = self.commands._send(pane, item["text"], bool(item["enter_key"]))
                    unknown = msg.startswith("unknown:")
                else:
                    result = self.commands.hub.call_node(node, "deliver", {
                        "target": pid, "text": item["text"], "instance": pane["instance"],
                        "enter": bool(item["enter_key"]), "command_id": item["claim"], "auto": auto})
                    ok = bool(result.get("ok"))
                    msg = result.get("error") or result.get("message", "")
                    if not ok and result.get("not_sent") and result.get("busy"):
                        self.store.finish_queue(item, "pending", msg)
                        return {"ok": False, "error": msg}
                    unknown = not ok and not result.get("not_sent")
            except Exception as exc:
                ok, unknown, msg = False, True, str(exc)
            status = "sent" if ok else "unknown" if unknown else "failed"
            event = dict(kind="queue_" + status, session=pane["session"], pane_id=pid,
                         tool=pane["tool"], old_status=pane["status"],
                         new_status="running" if ok else pane["status"], source="queue",
                         message="{} #{}: {}".format(status, qid, item["text"][:120]))
            if ok and node == "local":
                self.commands.states.mark_sent(pane)
            self.store.finish_queue(item, status, msg, event)
            return {"ok": ok, "id": qid, "status": status, "error": "" if ok else msg,
                    "message": "已发送 #{}".format(qid) if ok else ""}
        finally:
            lock.release()
