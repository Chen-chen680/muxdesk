"""Read-only native feature inspector for Claude Code, Codex CLI, and agy.

Never reads private keys, auth tokens, or cookies — only harmless session
metadata, subagent lists, plans, tasks, artifacts, and model names.
"""

import glob
import json
import os
import time
from typing import Any, Dict, List

from .sanitizer import redact_secrets

# Allowlisted tmux key names for interactive menus & tool-specific shortcuts.
ALLOWED_KEYS: Dict[str, str] = {
    "up": "Up",
    "down": "Down",
    "left": "Left",
    "right": "Right",
    "pgup": "PageUp",
    "pgdn": "PageDown",
    "pageup": "PageUp",
    "pagedown": "PageDown",
    "home": "Home",
    "end": "End",
    "enter": "Enter",
    "tab": "Tab",
    "btab": "BTab",          # Shift+Tab (mode cycling in Claude / Codex / agy!)
    "shift-tab": "BTab",
    "esc": "Escape",
    "escape": "Escape",
    "space": "Space",
    "bspace": "BSpace",
    "c-c": "C-c",
    "c-d": "C-d",
    "c-l": "C-l",
    "c-o": "C-o",            # Claude Code expand/collapse transcript
    "c-b": "C-b",            # Claude Code background task
    "c-r": "C-r",            # reverse search / resume
    "c-z": "C-z",
    "c-/": "C-/",            # Codex toggle /side split pane (legacy 0x1f under extended-keys off)
    "c-slash": "C-/",
    "c-slash-u": "__HEX__:1b,5b,34,37,3b,35,75",  # CSI-u Ctrl+/ (works even with tmux extended-keys off)
    "c-_": "C-_",            # fallback byte (0x1f) for Ctrl+/ in terminals
    "y": "y",
    "n": "n",
    "a": "a",
    "p": "p",
    "1": "1",
    "2": "2",
    "3": "3",
    "4": "4",
    "5": "5",
    "6": "6",
    "7": "7",
    "8": "8",
    "9": "9",
    "q": "q",
}

# Tool-specific native shortcut buttons exposed in the Web console.
TOOL_SHORTCUTS: Dict[str, List[Dict[str, str]]] = {
    "claude": [
        {"label": "Shift+Tab 模式", "key": "btab", "desc": "切换 default / acceptEdits / plan 模式"},
        {"label": "Ctrl+O 详情", "key": "c-o", "desc": "展开/收起工具调用与思考详情"},
        {"label": "Ctrl+B 后台", "key": "c-b", "desc": "将当前任务放入后台运行"},
        {"label": "Esc 中断", "key": "esc", "desc": "中断当前轮次输出"},
        {"label": "Esc×2 回退", "key": "esc2", "desc": "打开 Rewind 历史回退菜单"},
    ],
    "codex": [
        {"label": "Shift+Tab 模式", "key": "btab", "desc": "切换权限/协作模式"},
        {"label": "Ctrl+/ 侧栏", "key": "c-slash-u", "desc": "展开/收起 side 旁路分栏（CSI-u，兼容 tmux extended-keys off）"},
        {"label": "Tab 补全", "key": "tab", "desc": "命令行补全或切换焦点"},
        {"label": "Esc 取消", "key": "esc", "desc": "中断当前生成或退出子菜单"},
        {"label": "批准 y", "key": "y", "desc": "批准当前操作"},
        {"label": "总是 a", "key": "a", "desc": "本会话总是批准"},
    ],
    "agy": [
        {"label": "Shift+Tab 模式", "key": "btab", "desc": "切换执行模式 (auto / accept-edits / plan)"},
        {"label": "Tab 补全", "key": "tab", "desc": "命令补全或切换焦点"},
        {"label": "Esc 取消", "key": "esc", "desc": "取消当前操作或返回"},
        {"label": "Ctrl+C 中断", "key": "c-c", "desc": "中断运行"},
        {"label": "Ctrl+L 清屏", "key": "c-l", "desc": "刷新终端界面"},
    ],
    "agent": [
        {"label": "Shift+Tab 模式", "key": "btab", "desc": "切换模式"},
        {"label": "Esc 中断", "key": "esc", "desc": "中断当前生成"},
        {"label": "Ctrl+C", "key": "c-c", "desc": "中断运行"},
    ],
}


def _safe_read_json(path: str) -> Any:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _inspect_claude(cwd: str = "") -> Dict[str, Any]:
    home = os.path.expanduser("~")
    sessions: List[Dict[str, Any]] = []
    for p in sorted(glob.glob(os.path.join(home, ".claude", "sessions", "*.json")), key=os.path.getmtime, reverse=True)[:10]:
        d = _safe_read_json(p)
        if not isinstance(d, dict):
            continue
        sessions.append({
            "name": str(d.get("name") or d.get("sessionId") or "")[:60],
            "session_id": str(d.get("sessionId") or ""),
            "status": str(d.get("status") or ""),
            "cwd": str(d.get("cwd") or ""),
            "version": str(d.get("version") or ""),
            "updated_at": d.get("updatedAt") or 0,
        })

    subagents: List[Dict[str, Any]] = []
    meta_files = glob.glob(os.path.join(home, ".claude", "projects", "*", "*", "subagents", "agent-*.meta.json"))
    meta_files.sort(key=lambda x: os.path.getmtime(x), reverse=True)
    for mp in meta_files[:15]:
        m = _safe_read_json(mp)
        label = str(m.get("agentType") or m.get("name") or "") if isinstance(m, dict) else ""
        agent_id = os.path.basename(mp).replace(".meta.json", "")
        subagents.append({
            "id": agent_id,
            "type": label or "subagent",
            "project": os.path.basename(os.path.dirname(os.path.dirname(os.path.dirname(mp))))[-40:],
            "mtime": os.path.getmtime(mp),
        })

    plans: List[Dict[str, Any]] = []
    for pp in sorted(glob.glob(os.path.join(home, ".claude", "plans", "*.md")), key=os.path.getmtime, reverse=True)[:10]:
        try:
            with open(pp, "r", encoding="utf-8", errors="replace") as f:
                preview = redact_secrets(f.read(240)).replace("\n", " ")
        except OSError:
            preview = ""
        plans.append({"name": os.path.basename(pp), "preview": preview, "mtime": os.path.getmtime(pp)})

    return {
        "tool": "claude",
        "shortcuts": TOOL_SHORTCUTS["claude"],
        "sessions": sessions,
        "subagents": subagents,
        "plans": plans,
        "extra_launch_hints": [
            {"label": "恢复上次对话", "cmd": "claude --continue"},
            {"label": "计划模式启动", "cmd": "claude --permission-mode plan"},
            {"label": "独立 Worktree", "cmd": "claude --worktree"},
            {"label": "后台会话", "cmd": "claude --bg"},
            {"label": "多 Agent 评审", "cmd": "claude ultrareview"},
        ],
    }


def _inspect_codex(cwd: str = "") -> Dict[str, Any]:
    home = os.path.expanduser("~")
    models: List[str] = []
    mc = _safe_read_json(os.path.join(home, ".codex", "models_cache.json"))
    if isinstance(mc, dict):
        raw_models = mc.get("models") or []
        if isinstance(raw_models, list):
            for item in raw_models[:12]:
                if isinstance(item, dict) and item.get("slug"):
                    models.append(str(item["slug"]))
                elif isinstance(item, str):
                    models.append(item)

    recent_prompts: List[Dict[str, Any]] = []
    hist_path = os.path.join(home, ".codex", "history.jsonl")
    if os.path.isfile(hist_path):
        try:
            with open(hist_path, "r", encoding="utf-8", errors="replace") as f:
                lines = f.readlines()[-15:]
            for ln in reversed(lines):
                try:
                    obj = json.loads(ln)
                except ValueError:
                    continue
                txt = redact_secrets(str(obj.get("text") or obj.get("prompt") or "")).strip()
                if txt:
                    recent_prompts.append({
                        "text": txt[:140],
                        "ts": obj.get("ts") or 0,
                        "session_id": str(obj.get("session_id") or "")[:16],
                    })
        except OSError:
            pass

    return {
        "tool": "codex",
        "shortcuts": TOOL_SHORTCUTS["codex"],
        "models": models,
        "recent_prompts": recent_prompts[:10],
        "extra_launch_hints": [
            {"label": "恢复最近会话", "cmd": "codex resume --last"},
            {"label": "分叉当前会话", "cmd": "codex fork --last"},
            {"label": "非交互 Code Review", "cmd": "codex review"},
            {"label": "Agent 中心", "cmd": "codex agents"},
            {"label": "独立 Worktree", "cmd": "codex --worktree"},
        ],
    }


def _read_artifact_meta(md_path: str) -> Dict[str, Any]:
    """Read companion <name>.md.metadata.json safely (non-secret UI hints only)."""
    meta = _safe_read_json(md_path + ".metadata.json")
    if not isinstance(meta, dict):
        return {}
    return {
        "summary": str(meta.get("summary") or "")[:360],
        "user_facing": bool(meta.get("userFacing", False)),
        "request_feedback": bool(meta.get("requestFeedback", False)),
        "updated_at": str(meta.get("updatedAt") or "")[:40],
    }


def _match_agy_conv_id(cwd: str = "", pane_pid: int = 0) -> str:
    if not cwd and not pane_pid:
        return ""
    try:
        from . import transcript
        fp = transcript._find_agy_transcript(cwd, pane_pid=pane_pid)
        if not fp:
            return ""
        # Layout: ~/.gemini/antigravity-cli/brain/<conv_id>/.system_generated/logs/transcript.jsonl
        norm = os.path.normpath(fp)
        parts = norm.split(os.sep)
        if "brain" in parts:
            idx = len(parts) - 1 - parts[::-1].index("brain")
            if idx + 1 < len(parts):
                return parts[idx + 1]
    except Exception:
        return ""
    return ""


def _inspect_agy(cwd: str = "", pane_pid: int = 0) -> Dict[str, Any]:
    home = os.path.expanduser("~")
    brain_root = os.path.join(home, ".gemini", "antigravity-cli", "brain")
    current_conv_id = _match_agy_conv_id(cwd=cwd, pane_pid=pane_pid)
    conversations: List[Dict[str, Any]] = []
    if os.path.isdir(brain_root):
        try:
            dirs = [
                os.path.join(brain_root, d)
                for d in os.listdir(brain_root)
                if os.path.isdir(os.path.join(brain_root, d))
            ]
        except OSError:
            dirs = []
        dirs.sort(
            key=lambda p: (1 if os.path.basename(p) == current_conv_id else 0, os.path.getmtime(p)),
            reverse=True,
        )
        for dp in dirs[:16]:
            conv_id = os.path.basename(dp)
            md_paths = glob.glob(os.path.join(dp, "*.md"))
            try:
                md_paths.sort(key=lambda x: os.path.getmtime(x), reverse=True)
            except OSError:
                md_paths.sort()
            mds: List[str] = []
            details: List[Dict[str, Any]] = []
            for mp in md_paths[:16]:
                bn = os.path.basename(mp)
                mds.append(bn)
                try:
                    st = os.stat(mp)
                    mtime, size = float(st.st_mtime), int(st.st_size)
                except OSError:
                    mtime, size = 0.0, 0
                meta = _read_artifact_meta(mp)
                details.append({
                    "name": bn,
                    "size": size,
                    "mtime": mtime,
                    "summary": meta.get("summary", ""),
                    "user_facing": meta.get("user_facing", False),
                    "request_feedback": meta.get("request_feedback", False),
                    "updated_at": meta.get("updated_at", ""),
                })
            try:
                dir_mtime = os.path.getmtime(dp)
            except OSError:
                dir_mtime = 0.0
            conversations.append({
                "id": conv_id,
                "short_id": conv_id[:8],
                "current": bool(current_conv_id and conv_id == current_conv_id),
                "artifacts": mds,
                "artifacts_detail": details,
                "mtime": dir_mtime,
            })

    return {
        "tool": "agy",
        "current_conv_id": current_conv_id,
        "shortcuts": TOOL_SHORTCUTS["agy"],
        "conversations": conversations,
        "extra_launch_hints": [
            {"label": "继续上次会话", "cmd": "agy --continue"},
            {"label": "Plan 模式启动", "cmd": "agy --mode plan"},
            {"label": "Auto 模式启动", "cmd": "agy --mode auto"},
            {"label": "查看对话空间占用", "cmd": "agy conversations list"},
            {"label": "精简历史对话", "cmd": "agy conversations compact --dry-run"},
        ],
    }


def inspect_tool_features(tool: str = "", cwd: str = "", pane_pid: int = 0) -> Dict[str, Any]:
    t = (tool or "").strip().lower()
    if t == "claude":
        return {"ok": True, "tool": "claude", "data": _inspect_claude(cwd), "ts": time.time()}
    if t == "codex":
        return {"ok": True, "tool": "codex", "data": _inspect_codex(cwd), "ts": time.time()}
    if t == "agy":
        return {"ok": True, "tool": "agy", "data": _inspect_agy(cwd=cwd, pane_pid=pane_pid), "ts": time.time()}
    return {
        "ok": True,
        "tool": t or "generic",
        "data": {
            "tool": t or "generic",
            "shortcuts": TOOL_SHORTCUTS.get(t, TOOL_SHORTCUTS["agent"]),
        },
        "ts": time.time(),
    }


def read_artifact_md(kind: str, name: str, conv_id: str = "") -> Dict[str, Any]:
    """Safely read a Claude plan or agy brain Markdown artifact (strict allowlisted roots)."""
    home = os.path.expanduser("~")
    k = (kind or "").strip().lower()
    fname = (name or "").strip()
    if not fname or "/" in fname or "\\" in fname or ".." in fname or not fname.endswith(".md"):
        return {"ok": False, "error": "invalid artifact filename"}

    if k == "claude_plan":
        root = os.path.realpath(os.path.join(home, ".claude", "plans"))
        target = os.path.realpath(os.path.join(root, fname))
    elif k == "agy_artifact":
        cid = (conv_id or "").strip()
        if not cid or "/" in cid or "\\" in cid or ".." in cid:
            return {"ok": False, "error": "invalid conversation id"}
        root = os.path.realpath(os.path.join(home, ".gemini", "antigravity-cli", "brain", cid))
        target = os.path.realpath(os.path.join(root, fname))
    else:
        return {"ok": False, "error": "unsupported artifact kind: {}".format(k)}

    if not target.startswith(root + os.sep) or not os.path.isfile(target):
        return {"ok": False, "error": "artifact not found"}

    try:
        with open(target, "r", encoding="utf-8", errors="replace") as f:
            content = f.read(65536)
        size = int(os.path.getsize(target))
        mtime = float(os.path.getmtime(target))
    except OSError as exc:
        return {"ok": False, "error": str(exc)}

    meta = _read_artifact_meta(target) if k == "agy_artifact" else {}
    return {
        "ok": True,
        "kind": k,
        "name": fname,
        "conv_id": conv_id,
        "size": size,
        "mtime": mtime,
        "meta": meta,
        "content": redact_secrets(content),
        "truncated": size > 65536,
    }
