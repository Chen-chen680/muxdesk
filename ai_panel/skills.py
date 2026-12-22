"""Discovery of AI CLI built-in slash commands and locally installed skills."""

import os
import re
from typing import Any, Dict, List, Tuple

BUILTIN_COMMANDS: Dict[str, List[Dict[str, str]]] = {
    "claude": [
        {"cmd": "/help", "desc": "查看帮助与可用命令"},
        {"cmd": "/compact", "desc": "压缩当前对话上下文"},
        {"cmd": "/clear", "desc": "清空对话并开启新任务"},
        {"cmd": "/model", "desc": "查看或切换模型"},
        {"cmd": "/resume", "desc": "恢复历史会话"},
        {"cmd": "/cost", "desc": "查看 Token / 费用统计"},
        {"cmd": "/effort", "desc": "调整推理强度 (low/medium/high/xhigh/max)"},
        {"cmd": "/usage", "desc": "查看用量面板"},
        {"cmd": "/context", "desc": "查看上下文窗口占用"},
        {"cmd": "/diff", "desc": "查看当前未提交改动"},
        {"cmd": "/review", "desc": "代码评审"},
        {"cmd": "/plan", "desc": "进入计划模式"},
        {"cmd": "/mcp", "desc": "查看 MCP 服务状态"},
        {"cmd": "/memory", "desc": "查看或编辑记忆"},
        {"cmd": "/status", "desc": "查看会话状态"},
        {"cmd": "/exit", "desc": "退出 Claude Code"},
    ],
    "codex": [
        {"cmd": "/help", "desc": "查看可用命令"},
        {"cmd": "/model", "desc": "切换模型与推理强度"},
        {"cmd": "/compact", "desc": "压缩上下文"},
        {"cmd": "/new", "desc": "开启新对话"},
        {"cmd": "/resume", "desc": "恢复历史会话"},
        {"cmd": "/diff", "desc": "查看 git diff"},
        {"cmd": "/review", "desc": "执行代码审查"},
        {"cmd": "/status", "desc": "查看会话与用量状态"},
        {"cmd": "/usage", "desc": "查看用量统计"},
        {"cmd": "/approvals", "desc": "调整审批模式"},
        {"cmd": "/mcp", "desc": "查看 MCP 工具"},
        {"cmd": "/skills", "desc": "查看可用 Skills"},
        {"cmd": "/quit", "desc": "退出 Codex"},
    ],
    "agy": [
        {"cmd": "/help", "desc": "查看帮助"},
        {"cmd": "/goal", "desc": "长时程目标模式"},
        {"cmd": "/plan", "desc": "先做分步规划再执行"},
        {"cmd": "/grill-me", "desc": "逐项对齐设计决策"},
        {"cmd": "/compact", "desc": "压缩当前上下文"},
        {"cmd": "/schedule", "desc": "设置定时任务"},
        {"cmd": "/browser", "desc": "浏览器检索/交互"},
        {"cmd": "/teamwork", "desc": "多 Agent 协作"},
        {"cmd": "/learn", "desc": "沉淀经验为持久规则"},
        {"cmd": "/boost", "desc": "深度分析与严格验证"},
        {"cmd": "/artifact", "desc": "查看/审核产物"},
    ],
    "agent": [
        {"cmd": "/help", "desc": "查看帮助"},
        {"cmd": "/compact", "desc": "压缩上下文"},
        {"cmd": "/clear", "desc": "清空对话"},
        {"cmd": "/model", "desc": "切换模型"},
        {"cmd": "/review", "desc": "代码评审"},
        {"cmd": "/exit", "desc": "退出 agent"},
    ],
}

_FRONTMATTER_RE = re.compile(r"^---\s*\n(.*?)\n---", re.DOTALL)


def _parse_frontmatter(path: str) -> Tuple[str, str]:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            head = f.read(2048)
    except OSError:
        return "", ""
    m = _FRONTMATTER_RE.match(head)
    if not m:
        return "", ""
    block = m.group(1)
    name = ""
    desc_lines: List[str] = []
    in_desc = False
    for line in block.splitlines():
        if line.startswith("name:"):
            name = line.split(":", 1)[1].strip().strip("\"'")
            in_desc = False
        elif line.startswith("description:"):
            val = line.split(":", 1)[1].strip().strip("\"'")
            if val in ("|", ">", "|-", ">-"):
                desc_lines = []
            elif val:
                desc_lines = [val]
            in_desc = True
        elif in_desc and (line.startswith(" ") or line.startswith("\t")):
            desc_lines.append(line.strip())
        else:
            in_desc = False
    desc = " ".join(desc_lines).strip()
    if len(desc) > 120:
        desc = desc[:117] + "..."
    return name, desc


def _scan_skill_dir(root_dir: str, prefix: str, source: str) -> List[Dict[str, str]]:
    items: List[Dict[str, str]] = []
    if not root_dir or not os.path.isdir(root_dir):
        return items
    try:
        entries = sorted(os.listdir(root_dir))
    except OSError:
        return items
    for entry in entries:
        full = os.path.join(root_dir, entry)
        if not os.path.isdir(full):
            continue
        skill_md = os.path.join(full, "SKILL.md")
        if not os.path.isfile(skill_md):
            continue
        fm_name, fm_desc = _parse_frontmatter(skill_md)
        skill_name = fm_name or entry
        items.append(
            {
                "name": entry,
                "display": skill_name,
                "invoke": "{}{}".format(prefix, entry),
                "desc": fm_desc or "(无描述)",
                "source": source,
            }
        )
    return items


def _scan_command_md_dir(root_dir: str, source: str) -> List[Dict[str, str]]:
    items: List[Dict[str, str]] = []
    if not root_dir or not os.path.isdir(root_dir):
        return items
    try:
        entries = sorted(os.listdir(root_dir))
    except OSError:
        return items
    for entry in entries:
        if not entry.endswith(".md"):
            continue
        name = entry[:-3]
        path = os.path.join(root_dir, entry)
        _, fm_desc = _parse_frontmatter(path)
        items.append(
            {
                "cmd": "/{}".format(name),
                "desc": fm_desc or "自定义命令 ({})".format(source),
                "source": source,
            }
        )
    return items


def discover_tools_and_skills(tool: str = "", cwd: str = "") -> Dict[str, Any]:
    """Return built-in commands and installed skills for one or all AI CLIs."""
    home = os.path.expanduser("~")
    t = (tool or "").strip().lower()
    targets = [t] if t in BUILTIN_COMMANDS else list(BUILTIN_COMMANDS.keys())

    result: Dict[str, Any] = {}
    for name in targets:
        commands = list(BUILTIN_COMMANDS.get(name, []))
        skills: List[Dict[str, str]] = []
        if name == "claude":
            skills.extend(_scan_skill_dir(os.path.join(home, ".claude", "skills"), "/", "global"))
            commands.extend(_scan_command_md_dir(os.path.join(home, ".claude", "commands"), "global"))
            if cwd:
                skills.extend(_scan_skill_dir(os.path.join(cwd, ".claude", "skills"), "/", "project"))
                commands.extend(_scan_command_md_dir(os.path.join(cwd, ".claude", "commands"), "project"))
        elif name == "codex":
            skills.extend(_scan_skill_dir(os.path.join(home, ".codex", "skills"), "$", "global"))
            if cwd:
                skills.extend(_scan_skill_dir(os.path.join(cwd, ".codex", "skills"), "$", "project"))
        elif name == "agy":
            skills.extend(_scan_skill_dir(os.path.join(home, ".gemini", "config", "skills"), "/", "global"))
            if cwd:
                skills.extend(_scan_skill_dir(os.path.join(cwd, ".gemini", "skills"), "/", "project"))
        elif name == "agent":
            skills.extend(_scan_skill_dir(os.path.join(home, ".cursor", "skills"), "/", "global"))
            if cwd:
                skills.extend(_scan_skill_dir(os.path.join(cwd, ".cursor", "skills"), "/", "project"))

        result[name] = {
            "commands": commands,
            "skills": skills,
            "skill_count": len(skills),
        }

    if t and t in result:
        return {"ok": True, "tool": t, "data": result[t]}
    return {"ok": True, "tools": result}
