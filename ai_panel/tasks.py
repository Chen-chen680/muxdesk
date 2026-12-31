"""Durable, operator-started workflows. Never replay a partially observed send."""

import os
import threading
import time
import uuid

from . import a2a, workflows
from .agent_shared import CLI_PROFILES
from .sanitizer import redact_secrets
from .workflows import text as _text

BLOCKED = {"approval", "failed", "offline", "unknown", "waiting_input", "review", "input_blocked"}


class TaskService:
    """Single Hub scheduler. Persist the run before starting any external action."""

    def __init__(self, hub, router):
        self.hub, self.router, self.store = hub, router, router.store
        self.lock = threading.RLock()
        self.active = {}
        self.writers = set()
        self.summaries = {}
        self.mode = os.environ.get("MUXDESK_WORKFLOWS", "full")
        if self.mode not in ("full", "run", "read"):
            self.mode = "read"
        self.stop_event = threading.Event()

    def recover(self):
        with self.lock:
            for task in self.store.list_tasks():
                changed = task["state"] == "running"
                for step in task["steps"]:
                    if step["state"] == "running":
                        step["state"] = "unknown"
                        self._observe("unknown", time.time() - step["runs"][-1].get("start", time.time()))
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

    def _bind(self, data, metadata=False):
        node = _text(data.get("node", "local"), 128, "节点")
        pid = _text(data.get("target"), 32, "窗格")
        if node == "all" or "::" in pid:
            raise ValueError("请选择单个会话")
        pane = self._pane(node, pid)
        if (not pane or pane.get("tool") not in CLI_PROFILES
                or pane.get("stale") or not pane.get("alive", True) or not pane.get("instance")
                or pane.get("status") in ("shell", "exited") or not pane.get("tracked", True)
                or (node != "local" and not pane.get("can_deliver"))):
            raise ValueError("请选择在线且已升级的受监控 AI 会话")
        if data.get("instance") != pane["instance"]:
            raise ValueError("会话已变化，请刷新")
        binding = dict(node=node, target=pid, instance=pane["instance"], session=pane["session"])
        return (binding, pane) if metadata else binding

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
                  "waiting_input": "等待输入", "review": "待核对", "input_blocked": "缺少输入", "failed": "失败", "unknown": "结果未知", "offline": "离线"}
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

    def _inspect(self, task):
        """Read-only preflight. Bind display metadata from live panes, not the browser."""
        errors, warnings, transfers = [], [], []
        steps = task["steps"]
        paths = workflows.ancestors(steps)
        if task["disconnected"]:
            warnings.append("存在互不连通的分组，启动时会一起调度")
        for step in steps:
            if step["state"] != "pending":
                continue
            label = step["label"]
            if not step["prompt"]:
                errors.append(label + " 尚未填写指令")
            try:
                binding, pane = self._bind(step, metadata=True)
            except ValueError as exc:
                errors.append(label + " · " + (str(exc) if step["target"] else "请选择会话"))
                continue
            step.update(binding, cwd=pane.get("cwd") or "", tool=pane["tool"])
            if pane["status"] not in ("idle", "done"):
                warnings.append(label + " 的会话正忙，派发时仍忙将暂停")
            if step["node"] != "local" and not pane.get("transcript_v1"):
                warnings.append(label + " 可能只有终端回显，需人工核对")
            if step["writes"] and not step["cwd"]:
                errors.append(label + " 无法核实写入目录")
            for link in step["inputs"]:
                src = steps[link["step"]-1]
                cross = step["node"] != src["node"]
                transfers.append(dict(source=src["key"], destination=step["key"],
                                      share=link["share"], cross_node=cross))
                if cross and self.mode != "full":
                    errors.append(label + " 的跨节点传递未启用")
        for i, step in enumerate(steps):
            if step["state"] not in ("pending", "running") or task["parallel"] == 1:
                continue
            for other in steps[:i]:
                if (other["id"] in paths[step["id"]] or other["state"] not in ("pending", "running")
                        or not step["target"] or not other["target"]):
                    continue
                pair = other["label"] + " 与 " + step["label"]
                if (step["node"], step["target"]) == (other["node"], other["target"]):
                    warnings.append(pair + " 使用同一会话，将串行执行")
                elif workflows.workspace(step) and workflows.workspace(step) == workflows.workspace(other):
                    errors.append(pair + " 并行写入同一目录，请添加依赖或使用独立目录")
        approvals = sorted({s["key"] for s in steps if s["gate"] and s["state"] == "pending"} |
                           {link["destination"] for link in transfers if link["cross_node"]})
        return dict(errors=errors, warnings=warnings, transfers=transfers, approvals=approvals,
                    layers=workflows.layers(steps),
                    mapping={s["key"]: s["id"] for s in steps})

    def _owned(self, user, data):
        task = self.store.get_task(user, _text(data.get("id"), 32, "任务编号"))
        if not task or type(data.get("revision")) is not int or data["revision"] != task["revision"]:
            raise ValueError("任务不存在或已变化，请刷新")
        return task

    def _draft(self, user, data):
        previous = self._owned(user, data) if "id" in data else None
        if previous and (previous["state"] != "draft" or not previous.get("workflow")):
            raise ValueError("已启动或旧版任务请复制为新草稿")
        task = workflows.compile_graph(data)
        report = self._inspect(task)
        if data["action"] == "validate":
            return report
        task.update(username=user, id=previous["id"] if previous else uuid.uuid4().hex,
                    revision=previous["revision"] if previous else 0)
        self.store.save_task(task)
        return task

    def list_summaries(self, user):
        # Running tasks keep their attempt history on the server. A list refresh
        # only has to deserialize the tasks whose revision has changed.
        with self.lock:
            rows = []
            for task_id, revision in self.store.task_versions(user):
                cache_key = (user, task_id)
                row = self.summaries.get(cache_key)
                if not row or row["revision"] != revision:
                    task = self.store.get_task(user, task_id)
                    row = {k: task[k] for k in ("id", "revision", "updated", "state", "project", "title", "parallel")}
                    row["workflow"] = task.get("workflow", 0)
                    row["steps"] = [dict(id=s["id"], state=s["state"], label=s.get("label", ""),
                                         attempt=s["runs"][-1]["id"] if s["runs"] else "")
                                    for s in task["steps"]]
                    if len(self.summaries) >= 512:
                        self.summaries.pop(next(iter(self.summaries)))
                    self.summaries[cache_key] = row
                rows.append(row)
            return rows

    def detail(self, user, task_id, since=None):
        with self.lock:
            task = self.store.get_task(user, task_id)
            if not task:
                raise ValueError("任务不存在")
            if str(task["revision"]) == since:
                return None
            for s in task["steps"]:
                if s["state"] != "pending":
                    continue
                waiting = [i for i in s["after"] if task["steps"][i-1]["state"] != "done"]
                if waiting:
                    s["reason"] = "等待步骤 " + "、".join(map(str, waiting))
                elif task["state"] != "running":
                    s["reason"] = "等待启动或继续"
                elif (s["node"], s["target"]) in self.active:
                    s["reason"] = "同一会话正在执行其他步骤"
                elif workflows.workspace(s) in self.writers:
                    s["reason"] = "工作目录正在写入"
                else:
                    s["reason"] = "等待空闲槽位"
            return task

    @staticmethod
    def _step(task, data):
        n = data.get("step")
        if type(n) is not int or not 1 <= n <= len(task["steps"]):
            raise ValueError("无效的步骤编号")
        step = task["steps"][n-1]
        if task.get("workflow") and step["runs"] and data.get("attempt") != step["runs"][-1]["id"]:
            raise ValueError("执行记录已变化，请重新核对")
        return step

    def _record(self, task, step, data):
        summary = _text(data.get("summary"), 4000, "结果摘要")
        artifact = _text(data.get("artifact") or "", 2000, "产物位置", True)
        step.update(summary=summary, artifact=artifact, result_version=step.get("result_version", 1) + 1)
        step["runs"][-1].update(artifact=artifact, note=summary)
        for child in task["steps"]:
            if not any(link["step"] == step["id"] for link in child.get("inputs", [])):
                continue
            if child["state"] not in ("pending", "approval", "input_blocked"):
                continue
            for field in ("approved_input", "approved_by", "approved_at"):
                child.pop(field, None)
            if child["state"] in ("approval", "input_blocked"):
                child.update(state="pending")
                child.pop("preview", None)
                child.pop("reason", None)

    def _resolve(self, user, task, data):
        action = data["action"]
        step = self._step(task, data)
        state = step["state"]
        if (task.get("workflow") and state in ("pending", "approval")
                and action == "handoff" and data.get("checked") is True):
            step.update(self._bind(data), state="pending")
            for field in ("preview", "approved_input", "approved_by", "approved_at", "ready_at", "cwd", "tool"):
                step.pop(field, None)
        elif state == "approval":
            if action != "approve":
                raise ValueError("需要人工批准")
            if task.get("workflow"):
                prepared = workflows.prepare(task["steps"], step)
                if prepared != step.get("preview"):
                    raise ValueError("输入已变化，请重新预览")
                step["approved_input"] = step.pop("preview")
            else:
                step["gate"] = False
            step.update(state="pending", approved_by=user, approved_at=time.time())
        elif state == "review" and action == "reject_result":
            step.update(state="failed")
            step["runs"][-1].update(rejected_by=user, rejected_at=time.time(),
                                    rejection=_text(data.get("reason"), 1000, "未通过原因"))
        elif state in BLOCKED - {"input_blocked"} and action == "confirm":
            self._record(task, step, data)
            step.update(state="done", confirmed_by=user, confirmed_at=time.time())
            if all(s["state"] == "done" for s in task["steps"]):
                task["state"] = "done"
        elif (state in ("unknown", "failed", "offline", "waiting_input")
              and action in ("retry", "handoff") and data.get("checked") is True):
            if action == "handoff":
                step.update(self._bind(data))
            step.pop("approved_input", None)
            step.pop("ready_at", None)
            step.update(state="pending")
        else:
            raise ValueError("请核对当前步骤及上次执行结果")

    def execute(self, user, data):
        with self.lock:
            if self.stop_event.is_set():
                raise ValueError("Hub 正在关闭")
            action = data.get("action")
            if action == "create":
                return self._create(user, data)
            if not isinstance(action, str):
                raise ValueError("无效的操作")
            if action in ("validate", "save_draft"):
                if self.mode == "read" and action == "save_draft":
                    raise ValueError("工作流处于只读模式")
                return self._draft(user, data)
            task = self._owned(user, data)
            state = task["state"]
            steps = task["steps"]
            if action == "preflight" and task.get("workflow"):
                return self._inspect(task)
            if task.get("workflow") and self.mode == "read" and action != "pause":
                raise ValueError("工作流处于只读模式")
            if action == "start" and state in ("draft", "paused"):
                if any(s["state"] in BLOCKED for s in steps):
                    raise ValueError("请先处理待办步骤")
                if task.get("workflow"):
                    errors = self._inspect(task)["errors"]
                    if errors:
                        raise ValueError(" · ".join(errors))
                    task.setdefault("started", time.time())
                task["state"] = "running"
            elif action == "pause" and state == "running":
                task["state"] = "paused"
            elif action == "archive" and state in ("draft", "paused", "done"):
                if any(s["state"] == "running" for s in steps):
                    raise ValueError("仍有步骤在运行")
                task["state"] = "archived"
            elif action == "record" and state != "archived":
                step = self._step(task, data)
                if step["state"] != "done":
                    raise ValueError("请先完成本步")
                self._record(task, step, data)
            elif state == "paused" and action in ("confirm", "retry", "approve", "handoff", "reject_result"):
                self._resolve(user, task, data)
            else:
                raise ValueError("当前状态不允许此操作")
            self.store.save_task(task)
            self._schedule()
            return self.detail(user, task["id"])

    def _observe(self, label, elapsed):
        if hasattr(self.router, "metrics"):
            self.router.metrics.observe("workflow_" + label, max(0, elapsed))

    def _schedule(self):
        # All callers hold the scheduler lock. One reservation per window,
        # and at most one declared writer for a given host and directory.
        if self.stop_event.is_set():
            return
        for task in reversed(self.store.list_tasks(state="running")):
            steps = task["steps"]
            slots = task["parallel"] - sum(s["state"] == "running" for s in steps)
            for step in steps:
                if step["state"] != "pending" or any(steps[i-1]["state"] != "done" for i in step["after"]):
                    continue
                key = (step["node"], step["target"])
                directory = workflows.workspace(step)
                if slots <= 0 or len(self.active) >= 4 or key in self.active or directory in self.writers:
                    if not step.get("ready_at"):
                        reason = "pane" if key in self.active else "directory" if directory in self.writers else "slot"
                        self._observe("blocked_" + reason, 0)
                        step["ready_at"] = time.time()
                        self.store.save_task(task)
                    continue
                try:
                    run = workflows.prepare(steps, step)
                except ValueError as exc:
                    self._observe("input_blocked", 0)
                    step.update(state="input_blocked", reason=str(exc))
                    task["state"] = "paused"
                    self.store.save_task(task)
                    break
                if (step["gate"] or run["cross_node"]) and step.get("approved_input") != run:
                    self._observe("approval", 0)
                    step.update(state="approval", preview=run)
                    task["state"] = "paused"
                    self.store.save_task(task)
                    break
                if step.pop("approved_input", None):
                    run.update(approved_by=step["approved_by"], approved_at=step["approved_at"])
                now = time.time()
                self._observe("ready", now - step.pop("ready_at", now))
                if len(step["after"]) > 1:
                    ends = [steps[i-1]["runs"][-1].get("end", now) for i in step["after"]]
                    self._observe("join", now - min(ends))
                if step["runs"]:
                    self._observe("retry", 0)
                run.update(id=uuid.uuid4().hex, start=now, state="running", cwd=step.get("cwd"))
                step["runs"].append(run)
                step["state"] = "running"
                self.store.save_task(task)
                worker = threading.Thread(target=self._run, daemon=True,
                                          args=(task["username"], task["id"], step["id"], dict(run)))
                self.active[key] = worker
                if directory:
                    self.writers.add(directory)
                worker.start()
                slots -= 1

    def _invoke(self, run):
        pane = self._pane(run["node"], run["target"])
        if (not pane or pane.get("tool") not in CLI_PROFILES or not pane.get("alive", True)
                or not pane.get("tracked", True) or (run["node"] != "local" and not pane.get("can_deliver"))
                or (run.get("tool") and run["tool"] != pane["tool"])
                or pane.get("instance") != run["instance"] or pane.get("stale")):
            return "offline", "会话离线、已重建或状态过期，未发送"
        if run.get("cwd") and run["cwd"] != pane.get("cwd"):
            return "offline", "工作目录已变化，请核对会话"
        if pane["status"] not in ("idle", "done"):
            return "failed", "目标非空闲，未发送"
        result = a2a.call_and_wait(self.hub, self.router, run["node"], run["target"], run["prompt"],
                                   tag_sender=False, expected_instance=run["instance"], stop=self.stop_event,
                                   timeout_sec=run["timeout"])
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
            self.writers.discard(workflows.workspace(step))
            if step["runs"][-1]["id"] == run["id"] and step["state"] == "running":
                now = time.time()
                output = redact_secrets(str(summary))
                step["runs"][-1].update(state=state, summary=output[:4000], end=now,
                                        truncated=len(output) > 4000)
                if state == "done" and step.get("review"):
                    state = "review"
                self._observe(state, now - run["start"])
                step["state"] = state
                if state != "done":
                    task["state"] = "paused"
                elif all(s["state"] == "done" for s in task["steps"]):
                    task["state"] = "done"
                self.store.save_task(task)
            self._schedule()
