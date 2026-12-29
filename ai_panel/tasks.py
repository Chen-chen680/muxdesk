"""Durable, operator-started workflows. Never replay a partially observed send."""

import threading
import time
import uuid

from . import a2a
from .agent_shared import CLI_PROFILES
from .sanitizer import redact_secrets

BLOCKED = {"approval", "failed", "offline", "unknown", "waiting_input"}


def _text(value, limit, label):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError("{}不能为空且最多 {} 字".format(label, limit))
    return value.strip()


class TaskService:
    """Single Hub scheduler. Persist the run before starting any external action."""

    def __init__(self, hub, router):
        self.hub, self.router, self.store = hub, router, router.store
        self.lock = threading.RLock()
        self.active = {}
        self.stop_event = threading.Event()

    def recover(self):
        with self.lock:
            for task in self.store.list_tasks():
                changed = task["state"] == "running"
                for step in task["steps"]:
                    if step["state"] == "running":
                        step["state"] = "unknown"
                        step["runs"][-1].update(state="unknown", summary="Hub 中断，请核对终端", end=time.time())
                        changed = True
                if changed:
                    task["state"] = "paused"
                    self.store.save_task(task)

    def stop(self):
        with self.lock:
            self.stop_event.set()
            self.recover()

    def _pane(self, node, target):
        if node == "local":
            return self.store.get_pane(target)
        if self.hub.is_online(node):
            return self.hub.remote_pane(node, target)
        return None

    def _bind(self, data):
        node = _text(data.get("node", "local"), 128, "节点")
        pid = _text(data.get("target"), 32, "窗格")
        pane = self._pane(node, pid)
        if (not pane or pane.get("tool") not in CLI_PROFILES
                or not pane.get("alive", True) or not pane.get("instance")
                or pane.get("status") in ("shell", "exited") or not pane.get("tracked", True)
                or (node != "local" and not pane.get("can_deliver"))):
            raise ValueError("请选择在线且已升级的受监控 AI 会话")
        if data.get("instance") != pane["instance"]:
            raise ValueError("会话已变化，请刷新")
        return dict(node=node, target=pid, instance=pane["instance"], session=pane["session"])

    def _create(self, user, data):
        specs = data.get("steps")
        limit = data.get("parallel", 1)
        if type(limit) is not int or not 1 <= limit <= 4:
            raise ValueError("并发上限应为 1 至 4")
        if not isinstance(specs, list) or not 1 <= len(specs) <= 32:
            raise ValueError("任务应包含 1 至 32 步")
        steps = []
        for i, spec in enumerate(specs, 1):
            if not isinstance(spec, dict):
                raise ValueError("步骤格式错误")
            deps = spec.get("after", [])
            if not isinstance(deps, list) or any(type(d) is not int or not 1 <= d < i for d in deps):
                raise ValueError("第 {} 步只能依赖前面步骤的编号".format(i))
            steps.append(dict(self._bind(spec), id=i, prompt=_text(spec.get("prompt"), 12000, "指令"),
                              after=sorted(set(deps)), gate=spec.get("gate") is True,
                              state="pending", runs=[]))
        task = dict(id=uuid.uuid4().hex, username=user, project=_text(data.get("project"), 160, "项目"),
                    title=_text(data.get("title"), 160, "标题"), state="draft", parallel=limit, steps=steps)
        self.store.save_task(task)
        return task

    def handoff_note(self, user, task_id, revision):
        """Generate an editable, read-only handoff from a single owned task revision."""
        task = self.store.get_task(user, task_id)
        if not task or task["revision"] != revision:
            raise ValueError("任务不存在或已更新，请刷新后重新生成")
        states = {"pending": "待执行", "approval": "待批准", "running": "进行中", "done": "已完成",
                  "waiting_input": "等待输入", "failed": "失败", "unknown": "结果未知", "offline": "离线"}
        lines = [task["project"] + " / " + task["title"], "任务版本 " + str(revision),
                 "交接信息仅供核对，执行中的步骤和结果未知的步骤请勿重复发送。"]
        for step in task["steps"]:
            state = step["state"]
            deps = ", ".join(str(i) for i in step["after"]) or "无"
            lines.extend(["", "#{}  {}  {} / {}  依赖 {}".format(
                step["id"], states.get(state, state), step["node"], step["session"], deps),
                "目标  " + redact_secrets(step["prompt"])[:300]])
            if state == "done":
                # Never turn a failed attempt or terminal echo into a verified result.
                runs = step["runs"]
                result = step.get("summary") or (runs[-1].get("summary") if runs else "")
                if result:
                    lines.append("结果  " + redact_secrets(str(result))[:750])
                if step.get("artifact"):
                    lines.append("产物  " + redact_secrets(step["artifact"])[:400])
            elif state in BLOCKED:
                lines.append("下一步  请人工核对原会话的执行状态和待办事项。")
            elif step["gate"]:
                lines.append("下一步  执行前需要批准。")
        return redact_secrets("\n".join(lines))

    def execute(self, user, data):
        with self.lock:
            if self.stop_event.is_set():
                raise ValueError("Hub 正在关闭")
            action = data.get("action")
            if action == "create":
                return self._create(user, data)
            task = self.store.get_task(user, _text(data.get("id"), 32, "任务编号"))
            if not task or data.get("revision") != task["revision"]:
                raise ValueError("任务不存在或已变化，请刷新")
            state = task["state"]
            steps = task["steps"]
            if action == "start" and state in ("draft", "paused"):
                if any(s["state"] in BLOCKED for s in steps):
                    raise ValueError("请先处理待办步骤")
                task["state"] = "running"
            elif action == "pause" and state == "running":
                task["state"] = "paused"
            elif action == "archive" and state in ("draft", "paused", "done"):
                if any(s["state"] == "running" for s in steps):
                    raise ValueError("仍有步骤在运行")
                task["state"] = "archived"
            elif action == "record" and state != "archived":
                n = data.get("step")
                if type(n) is not int or not 1 <= n <= len(steps) or steps[n-1]["state"] != "done":
                    raise ValueError("请先完成本步")
                step = steps[n-1]
                step.update(summary=_text(data.get("summary"), 4000, "结果摘要"),
                            artifact=str(data.get("artifact") or "")[:2000])
                step["runs"][-1].update(artifact=step["artifact"], note=step["summary"])
            elif state == "paused" and action in ("confirm", "retry", "approve", "handoff"):
                n = data.get("step")
                if type(n) is not int or not 1 <= n <= len(steps):
                    raise ValueError("无效的步骤编号")
                step = steps[n-1]
                if step["state"] not in BLOCKED:
                    raise ValueError("该步骤不需要处理")
                if step["state"] == "approval":
                    if action != "approve":
                        raise ValueError("需要人工批准")
                    step.update(state="pending", gate=False, approved_by=user, approved_at=time.time())
                elif action == "confirm":
                    step.update(state="done", confirmed_by=user, confirmed_at=time.time(),
                                summary=_text(data.get("summary"), 4000, "结果摘要"),
                                artifact=str(data.get("artifact") or "")[:2000])
                    step["runs"][-1].update(artifact=step["artifact"], note=step["summary"])
                    if all(s["state"] == "done" for s in steps):
                        task["state"] = "done"
                elif action in ("retry", "handoff") and data.get("checked") is True:
                    if action == "handoff":
                        step.update(self._bind(data))
                    step["state"] = "pending"
                else:
                    raise ValueError("请核对上次执行结果后再重试或交接")
            else:
                raise ValueError("当前状态不允许此操作")
            self.store.save_task(task)
            self._schedule()
            return self.store.get_task(user, task["id"])

    def _schedule(self):
        # Called under lock. Only lower-numbered dependencies are legal, so cycles are impossible.
        if self.stop_event.is_set():
            return
        for task in reversed(self.store.list_tasks(state="running")):
            steps = task["steps"]
            slots = task["parallel"] - sum(s["state"] == "running" for s in steps)
            for step in steps:
                if slots <= 0 or len(self.active) >= 4:
                    break
                if step["state"] != "pending" or any(steps[i-1]["state"] != "done" for i in step["after"]):
                    continue
                if step["gate"]:
                    step["state"], task["state"] = "approval", "paused"
                    self.store.save_task(task)
                    break
                key = (step["node"], step["target"])
                if key in self.active:
                    continue
                run = dict((k, step[k]) for k in ("node", "target", "session", "instance", "prompt"))
                run.update(id=uuid.uuid4().hex, start=time.time(), state="running")
                step["runs"].append(run)
                step["state"] = "running"
                self.store.save_task(task)
                worker = threading.Thread(target=self._run, daemon=True,
                                          args=(task["username"], task["id"], step["id"], dict(run)))
                self.active[key] = worker
                worker.start()
                slots -= 1

    def _invoke(self, run):
        pane = self._pane(run["node"], run["target"])
        if (not pane or pane.get("tool") not in CLI_PROFILES or not pane.get("alive", True)
                or pane.get("instance") != run["instance"] or pane.get("stale")):
            return "offline", "会话离线、已重建或状态过期，未发送"
        if pane["status"] not in ("idle", "done"):
            return "failed", "目标非空闲，未发送"
        result = a2a.call_and_wait(self.hub, self.router, run["node"], run["target"], run["prompt"],
                                   tag_sender=False, expected_instance=run["instance"], stop=self.stop_event)
        outcome = result.get("outcome")
        detail = result.get("reply") or result.get("error") or outcome or ""
        if result.get("unknown") or outcome in ("exited", "timeout"):
            return "unknown", detail
        if outcome == "waiting_input":
            return "waiting_input", detail
        if result.get("ok") and outcome in ("done", "idle") and result.get("reply"):
            # A terminal delta alone can just be echoed input. Never unblock a DAG on that signal.
            return ("done" if result.get("structured_reply") else "unknown"), detail
        return "failed", detail

    def _run(self, user, task_id, index, run):
        try:
            state, summary = self._invoke(run)
        except Exception as exc:
            state, summary = "unknown", str(exc)
        with self.lock:
            self.active.pop((run["node"], run["target"]), None)
            if self.stop_event.is_set():
                return
            task = self.store.get_task(user, task_id)
            step = task["steps"][index-1]
            if step["runs"][-1]["id"] == run["id"] and step["state"] == "running":
                step["runs"][-1].update(state=state, summary=str(summary)[:4000], end=time.time())
                step["state"] = state
                if state != "done":
                    task["state"] = "paused"
                elif all(s["state"] == "done" for s in task["steps"]):
                    task["state"] = "done"
                self.store.save_task(task)
            self._schedule()
