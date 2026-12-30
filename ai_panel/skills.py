"""Discovery of AI CLI built-in slash commands and locally installed skills."""

import os
import re
from typing import Any, Dict, List, Tuple

from .agent_shared import harness_key

BUILTIN_COMMANDS: Dict[str, List[Dict[str, str]]] = {
    "claude": [
        # Web-native views & quick controls
        {"cmd": "/model", "desc": "查看或切换模型与推理强度", "cat": "view", "mode": "web", "usage": "[model]"},
        {"cmd": "/effort", "desc": "调整推理强度 (low/medium/high/xhigh/max)", "cat": "view", "mode": "web", "usage": "<level>"},
        {"cmd": "/status", "desc": "查看会话状态与额度概览", "cat": "view", "mode": "web"},
        {"cmd": "/usage", "desc": "查看用量面板与额度进度", "cat": "view", "mode": "web"},
        {"cmd": "/cost", "desc": "查看 Token / 费用统计", "cat": "view", "mode": "web"},
        {"cmd": "/context", "desc": "查看上下文窗口占用明细", "cat": "view", "mode": "web"},
        {"cmd": "/diff", "desc": "查看当前未提交 Git 改动", "cat": "view", "mode": "web"},
        {"cmd": "/artifact", "desc": "浏览 Plans 产物文档", "cat": "view", "mode": "web"},
        {"cmd": "/skills", "desc": "浏览已安装 Skills 与斜杠命令", "cat": "view", "mode": "web"},
        {"cmd": "/export", "desc": "导出当前会话交接摘要 Markdown", "cat": "view", "mode": "web"},
        {"cmd": "/copy", "desc": "复制最新一条助手回复", "cat": "view", "mode": "web"},
        {"cmd": "/help", "desc": "查看全部命令与帮助", "cat": "view", "mode": "web"},
        # Workflows & session commands (sent directly to CLI)
        {"cmd": "/compact", "desc": "压缩当前对话上下文", "cat": "session", "mode": "send", "usage": "[focus]"},
        {"cmd": "/clear", "desc": "清空对话并开启新任务", "cat": "session", "mode": "send"},
        {"cmd": "/plan", "desc": "进入计划模式", "cat": "workflow", "mode": "send", "usage": "[task]"},
        {"cmd": "/review", "desc": "执行代码评审", "cat": "workflow", "mode": "send"},
        {"cmd": "/init", "desc": "初始化项目 CLAUDE.md 指南", "cat": "workflow", "mode": "send"},
        {"cmd": "/btw", "desc": "发起临时旁路提问（不污染主上下文）", "cat": "workflow", "mode": "send", "usage": "<question>"},
        {"cmd": "/exit", "desc": "退出 Claude Code", "cat": "session", "mode": "send"},
        # Interactive TUI overlays (switch to Terminal tab)
        {"cmd": "/config", "desc": "打开配置菜单", "cat": "overlay", "mode": "term"},
        {"cmd": "/permissions", "desc": "管理工具执行权限与白名单", "cat": "overlay", "mode": "term"},
        {"cmd": "/mcp", "desc": "查看与管理 MCP 服务", "cat": "overlay", "mode": "term"},
        {"cmd": "/hooks", "desc": "查看与管理 Hooks 配置", "cat": "overlay", "mode": "term"},
        {"cmd": "/memory", "desc": "查看或编辑持久记忆", "cat": "overlay", "mode": "term"},
        {"cmd": "/resume", "desc": "恢复历史会话选择器", "cat": "overlay", "mode": "term"},
        {"cmd": "/rewind", "desc": "回退对话或代码检查点", "cat": "overlay", "mode": "term"},
        {"cmd": "/fork", "desc": "分叉当前会话为新分支", "cat": "overlay", "mode": "term"},
        {"cmd": "/rename", "desc": "重命名当前对话", "cat": "overlay", "mode": "term", "usage": "[title]"},
        {"cmd": "/agents", "desc": "管理子 Agent / 后台会话", "cat": "overlay", "mode": "term"},
        {"cmd": "/tasks", "desc": "查看后台任务状态", "cat": "overlay", "mode": "term"},
        {"cmd": "/plugin", "desc": "管理插件与扩展", "cat": "overlay", "mode": "term"},
        {"cmd": "/add-dir", "desc": "添加额外可访问目录", "cat": "overlay", "mode": "term", "usage": "<dir>"},
        {"cmd": "/doctor", "desc": "诊断安装与配置健康状态", "cat": "overlay", "mode": "term"},
        {"cmd": "/theme", "desc": "切换终端配色主题", "cat": "overlay", "mode": "term"},
        {"cmd": "/vim", "desc": "切换 Vim 输入键位模式", "cat": "overlay", "mode": "term"},
        {"cmd": "/output-style", "desc": "切换输出风格", "cat": "overlay", "mode": "term"},
        {"cmd": "/sandbox", "desc": "查看或调整沙箱策略", "cat": "overlay", "mode": "term"},
        {"cmd": "/release-notes", "desc": "查看版本更新说明", "cat": "overlay", "mode": "term"},
        {"cmd": "/bug", "desc": "提交问题反馈", "cat": "overlay", "mode": "term"},
    ],
    "codex": [
        # Web-native views & quick controls
        {"cmd": "/model", "desc": "切换模型与推理强度", "cat": "view", "mode": "web", "usage": "[model]"},
        {"cmd": "/effort", "desc": "在面板直接调整推理强度", "cat": "view", "mode": "web", "usage": "<level>"},
        {"cmd": "/status", "desc": "查看会话状态、周额度与上下文", "cat": "view", "mode": "web"},
        {"cmd": "/usage", "desc": "查看用量与限额进度", "cat": "view", "mode": "web"},
        {"cmd": "/diff", "desc": "查看 git diff（含未跟踪文件）", "cat": "view", "mode": "web"},
        {"cmd": "/skills", "desc": "浏览可用 Skills 与命令", "cat": "view", "mode": "web"},
        {"cmd": "/export", "desc": "导出当前会话交接摘要 Markdown", "cat": "view", "mode": "web"},
        {"cmd": "/copy", "desc": "复制最新一条助手回复", "cat": "view", "mode": "web"},
        {"cmd": "/help", "desc": "查看全部命令与帮助", "cat": "view", "mode": "web"},
        # Workflows & session commands
        {"cmd": "/compact", "desc": "压缩上下文以释放窗口空间", "cat": "session", "mode": "send", "usage": "[focus]"},
        {"cmd": "/new", "desc": "开启新对话", "cat": "session", "mode": "send"},
        {"cmd": "/review", "desc": "审查当前工作区改动", "cat": "workflow", "mode": "send"},
        {"cmd": "/goal", "desc": "设置或推进持续目标任务", "cat": "workflow", "mode": "send", "usage": "[task]"},
        {"cmd": "/btw", "desc": "发起旁路追问（不打断主线）", "cat": "workflow", "mode": "send", "usage": "<question>"},
        {"cmd": "/side", "desc": "打开侧边线程快速提问", "cat": "workflow", "mode": "send", "usage": "<question>"},
        {"cmd": "/init", "desc": "生成项目 AGENTS.md 指南", "cat": "workflow", "mode": "send"},
        {"cmd": "/quit", "desc": "退出 Codex", "cat": "session", "mode": "send"},
        # Interactive TUI overlays
        {"cmd": "/approvals", "desc": "调整自动审批策略", "cat": "overlay", "mode": "term"},
        {"cmd": "/permissions", "desc": "动态切换沙箱与权限等级", "cat": "overlay", "mode": "term"},
        {"cmd": "/mcp", "desc": "查看与管理 MCP 工具", "cat": "overlay", "mode": "term"},
        {"cmd": "/resume", "desc": "恢复历史交互会话", "cat": "overlay", "mode": "term"},
        {"cmd": "/fork", "desc": "分叉当前会话", "cat": "overlay", "mode": "term"},
        {"cmd": "/rename", "desc": "重命名当前线程", "cat": "overlay", "mode": "term", "usage": "[title]"},
        {"cmd": "/agents", "desc": "浏览与切换多 Agent 会话", "cat": "overlay", "mode": "term"},
        {"cmd": "/plugin", "desc": "管理 Codex 插件", "cat": "overlay", "mode": "term"},
        {"cmd": "/add-dir", "desc": "添加可写工作目录", "cat": "overlay", "mode": "term", "usage": "<dir>"},
        {"cmd": "/config", "desc": "查看或编辑配置", "cat": "overlay", "mode": "term"},
        {"cmd": "/sandbox", "desc": "查看或切换沙箱策略", "cat": "overlay", "mode": "term"},
        {"cmd": "/memory", "desc": "查看持久记忆", "cat": "overlay", "mode": "term"},
        {"cmd": "/doctor", "desc": "诊断本地安装与运行健康", "cat": "overlay", "mode": "term"},
        {"cmd": "/debug", "desc": "打开调试信息面板", "cat": "overlay", "mode": "term"},
        {"cmd": "/theme", "desc": "切换终端主题", "cat": "overlay", "mode": "term"},
        {"cmd": "/feedback", "desc": "提交反馈", "cat": "overlay", "mode": "term"},
    ],
    "agy": [
        # Web-native views & quick controls
        {"cmd": "/model", "desc": "查看或切换官方模型与思考强度", "cat": "view", "mode": "web", "usage": "[model]"},
        {"cmd": "/effort", "desc": "调整思考强度 (low/medium/high/xhigh/max)", "cat": "view", "mode": "web", "usage": "<level>"},
        {"cmd": "/status", "desc": "查看状态与近 7 天 Token 用量", "cat": "view", "mode": "web"},
        {"cmd": "/usage", "desc": "查看用量面板与模型分布", "cat": "view", "mode": "web"},
        {"cmd": "/context", "desc": "查看上下文窗口与自动压缩阈值", "cat": "view", "mode": "web"},
        {"cmd": "/quota", "desc": "查看额度信息（终端可看实时百分比）", "cat": "view", "mode": "web"},
        {"cmd": "/credits", "desc": "查看积分与用量状态", "cat": "view", "mode": "web"},
        {"cmd": "/diff", "desc": "查看当前未提交 Git 改动", "cat": "view", "mode": "web"},
        {"cmd": "/artifact", "desc": "浏览/预览计划与 Walkthrough 产物", "cat": "view", "mode": "web"},
        {"cmd": "/skills", "desc": "浏览已安装 Skills 与斜杠命令", "cat": "view", "mode": "web"},
        {"cmd": "/export", "desc": "导出当前会话交接摘要 Markdown", "cat": "view", "mode": "web"},
        {"cmd": "/copy", "desc": "复制最新一条助手回复", "cat": "view", "mode": "web"},
        {"cmd": "/help", "desc": "查看全部命令与帮助", "cat": "view", "mode": "web"},
        # Workflows & session commands
        {"cmd": "/plan", "desc": "先做分步规划再执行", "cat": "workflow", "mode": "send", "usage": "[task]"},
        {"cmd": "/goal", "desc": "长时程目标模式", "cat": "workflow", "mode": "send", "usage": "[task]"},
        {"cmd": "/grill-me", "desc": "逐项对齐设计决策", "cat": "workflow", "mode": "send", "usage": "[topic]"},
        {"cmd": "/boost", "desc": "深度分析与严格验证", "cat": "workflow", "mode": "send", "usage": "[task]"},
        {"cmd": "/teamwork", "desc": "多 Agent 协作模式", "cat": "workflow", "mode": "send", "usage": "[task]"},
        {"cmd": "/swarm", "desc": "启动并行 Swarm 协作组", "cat": "workflow", "mode": "send", "usage": "[task]"},
        {"cmd": "/browser", "desc": "浏览器检索/交互", "cat": "workflow", "mode": "send", "usage": "[task]"},
        {"cmd": "/schedule", "desc": "设置定时任务或单次提醒", "cat": "workflow", "mode": "send", "usage": "[task]"},
        {"cmd": "/learn", "desc": "沉淀经验为持久规则", "cat": "workflow", "mode": "send"},
        {"cmd": "/btw", "desc": "发起旁路提问（不污染主会话）", "cat": "workflow", "mode": "send", "usage": "<question>"},
        {"cmd": "/compact", "desc": "压缩当前上下文", "cat": "session", "mode": "send", "usage": "[focus]"},
        {"cmd": "/clear", "desc": "清空对话开启新任务", "cat": "session", "mode": "send"},
        {"cmd": "/exit", "desc": "退出 agy", "cat": "session", "mode": "send"},
        # Interactive TUI overlays
        {"cmd": "/config", "desc": "打开分级设置菜单", "cat": "overlay", "mode": "term"},
        {"cmd": "/permissions", "desc": "管理工具权限与自动允许规则", "cat": "overlay", "mode": "term"},
        {"cmd": "/mcp", "desc": "管理 MCP 服务", "cat": "overlay", "mode": "term"},
        {"cmd": "/hooks", "desc": "查看与管理 Hooks", "cat": "overlay", "mode": "term"},
        {"cmd": "/plugin", "desc": "安装与管理插件", "cat": "overlay", "mode": "term"},
        {"cmd": "/agents", "desc": "查看可用 Agent 列表", "cat": "overlay", "mode": "term"},
        {"cmd": "/tasks", "desc": "查看后台任务与定时器", "cat": "overlay", "mode": "term"},
        {"cmd": "/resume", "desc": "搜索并恢复历史对话", "cat": "overlay", "mode": "term"},
        {"cmd": "/rewind", "desc": "回退到历史提问重新编辑", "cat": "overlay", "mode": "term"},
        {"cmd": "/fork", "desc": "分叉当前对话", "cat": "overlay", "mode": "term"},
        {"cmd": "/rename", "desc": "重命名当前对话（空对话也可用）", "cat": "overlay", "mode": "term", "usage": "[title]"},
        {"cmd": "/title", "desc": "设置或查看对话标题", "cat": "overlay", "mode": "term", "usage": "[title]"},
        {"cmd": "/projects", "desc": "浏览与切换项目", "cat": "overlay", "mode": "term"},
        {"cmd": "/worktrees", "desc": "查看 Git worktrees", "cat": "overlay", "mode": "term"},
        {"cmd": "/add-dir", "desc": "向工作区添加目录", "cat": "overlay", "mode": "term", "usage": "<dir>"},
        {"cmd": "/keybindings", "desc": "查看与配置快捷键", "cat": "overlay", "mode": "term"},
        {"cmd": "/voice", "desc": "语音输入设置", "cat": "overlay", "mode": "term"},
        {"cmd": "/thinking", "desc": "切换思考强度/展示设置", "cat": "overlay", "mode": "term"},
        {"cmd": "/cache", "desc": "查看或管理缓存", "cat": "overlay", "mode": "term"},
        {"cmd": "/codesearch", "desc": "交互式代码搜索", "cat": "overlay", "mode": "term"},
        {"cmd": "/remote-control", "desc": "管理远程控制守护进程", "cat": "overlay", "mode": "term"},
        {"cmd": "/changelog", "desc": "查看 CLI 更新日志", "cat": "overlay", "mode": "term"},
        {"cmd": "/logout", "desc": "退出登录", "cat": "overlay", "mode": "term"},
    ],
    "agent": [
        {"cmd": "/help", "desc": "查看帮助与可用命令", "cat": "view", "mode": "web"},
        {"cmd": "/model", "desc": "切换模型", "cat": "view", "mode": "web"},
        {"cmd": "/effort", "desc": "查看当前可用的模型强度变体", "cat": "view", "mode": "web"},
        {"cmd": "/status", "desc": "会话状态与模型信息", "cat": "view", "mode": "web"},
        {"cmd": "/skills", "desc": "查看全局与项目 Skills", "cat": "view", "mode": "web"},
        {"cmd": "/copy", "desc": "复制最新终端输出", "cat": "view", "mode": "web"},
        {"cmd": "/mcp", "desc": "查看 MCP 服务器", "cat": "overlay", "mode": "term"},
        {"cmd": "/diff", "desc": "查看当前 Git 改动", "cat": "view", "mode": "web"},
        {"cmd": "/export", "desc": "导出交接摘要 Markdown", "cat": "view", "mode": "web"},
        {"cmd": "/btw", "desc": "补充旁路说明/提问（不打断主任务）", "cat": "workflow", "mode": "send", "usage": "<question>"},
        {"cmd": "/compact", "desc": "压缩上下文", "cat": "session", "mode": "send"},
        {"cmd": "/clear", "desc": "清空对话", "cat": "session", "mode": "send"},
        {"cmd": "/review", "desc": "代码评审", "cat": "workflow", "mode": "send"},
        {"cmd": "/exit", "desc": "退出 agent", "cat": "session", "mode": "send"},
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
    t = harness_key(tool)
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
