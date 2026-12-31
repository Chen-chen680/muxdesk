<div align="center">

# MuxDesk

**零依赖的 `tmux` 多 AI 编程 CLI 统一控制台。**

在一套清爽的桌面端 / 手机端 Web 控制台、终端看板（TUI）和跨节点 Agent-to-Agent（A2A）接口中，统一监控、阅读、操控并连接多台机器上的 **Claude Code**、**Codex CLI**、**Antigravity (`agy`)** 与 **Cursor Agent**。

![Python 3.7+](https://img.shields.io/badge/python-3.7%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/dependencies-zero%20(stdlib%20only)-22c55e?style=flat-square)
![tmux](https://img.shields.io/badge/tmux-3.x-1bb91f?style=flat-square&logo=tmux&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)

[English](README.md) · **简体中文**

[快速开始](#快速开始) · [核心亮点](#核心亮点) · [多机接入与 A2A](#多机接入与跨节点-a2a) · [桌面与手机端体验](#桌面与手机端-web-控制台) · [安全与隐私](#安全与隐私) · [路线图](#路线图)

<!-- 发布前可替换为你的演示 GIF 或截图 -->
<!-- <p><img src="docs/assets/demo.gif" alt="MuxDesk Demo" width="90%" /></p> -->

</div>

---

## 为什么做 MuxDesk？

如果你同时在多个 `tmux` 窗格里运行 AI 编程助手，大概会遇到这些痛点：

- 必须**逐个切进窗格**，才知道任务是在思考、卡在 `y/n` 审批，还是已经完成。
- 原始终端回滚日志在电脑上不易阅读，在**手机上更是几乎没法看**。
- 多台开发机上分散着不同任务，来回切 SSH 窗口效率很低。
- 不同机器、不同工具的 Agent 之间难以**直接互相调用协作**（例如本机 Codex 调用远端 Claude Code 会话审查或排查问题）。

**MuxDesk** 轻量附着在你*已有*的 `tmux` 会话之上，不侵入、不替换原生 CLI 工具。克隆代码、启动守护进程、打开浏览器即可使用——**无需 Node.js、Docker、Redis 或 `pip install`**。

---

## 核心亮点

| 能力 | 说明 |
| --- | --- |
| **零依赖纯标准库** | 仅使用 Python 3.7+ 标准库（`http.server`、`sqlite3`、`subprocess`），老旧开发机也可开箱即用。 |
| **多 CLI 统一管控** | 原生适配 **Claude Code**、**OpenAI Codex CLI**、**Antigravity (`agy`)** 与 **Cursor Agent**，支持 `sh -> wrapper -> claude` 等包装进程链识别。 |
| **阅读优先的对话视图** | 将结构化会话记录渲染为安静、无边框的 Markdown 对话流，支持语法高亮、**离线 LaTeX 数学公式**、可折叠工具调用、实时思考摘要、**8 套主题**、字体字号调节与 SQLite 跨端同步收藏。 |
| **原生 `/artifact` 与 Plans 浏览** | 跨本机与远端节点浏览、搜索并预览 `agy` 产物（含 `.metadata.json` 摘要与「待确认」角标）及 Claude Code Plans，支持一键切回终端打开原生 `/artifact`。 |
| **高效导航与防误操作** | 全局 **`Cmd/Ctrl+K` 命令面板**、**终端内查找（`Cmd/Ctrl+F`）**、**按会话草稿隔离**、URL hash 深链恢复、**会话置顶**、侧边栏提问导航、**一键交接摘要**及快捷键速查（`?`）。 |
| **实时推送与轻量传输** | 纯标准库 **SSE 实时推送**（共享快照缓存）、`gzip` 压缩（体积缩小 4×）、`ETag`/`304` 协商缓存与 **PWA** 安装支持。 |
| **手机端远程操控** | 响应式主从切换布局、`100dvh` 键盘安全区 Markdown 输入栏、返回按钮跨会话未读徽标、一键 `y`/`n`/Ctrl-C 审批与交互按键栏。 |
| **完整 CLI 能力适配** | 支持 `/model` 与 `/effort` 切换、`/status` / `/usage` / `/cost`（含周额度进度条）、Skills 与斜杠命令发现、Git Diff 预览与复制（`+N/-M`）、可视化目录选择与新建目录。 |
| **多机 Hub 统一接入** | 远端机器仅需一条 `curl` + `python3` 命令即可接入（支持一键与批量 `self_update` 升级），统一在一个网页中管理。 |
| **可视化工作流** | 在「任务 → 开发与验证模板」中为实现、测试、审查和汇总选择会话。桌面可连线，手机可勾选依赖。支持并行执行、按需传递摘要、人工核对和失败交接。[使用与验证说明](docs/A2A_WORKFLOW_PLAN.zh-CN.md) |
| **跨节点 A2A 调用** | 支持任意机器上的 Agent 或脚本通过 Bearer `agent_token` 发现、查看、发送指令、`ask`（发送并等待回复）或 `spawn` 远端新会话。 |
| **隐私与安全优先** | 默认清洗 ANSI 转义与自动脱敏常见 API Key / Token，控制 socket 权限 `0600`，Web 端使用 PBKDF2-HMAC-SHA256 密码哈希，Hook 安装默认 `--dry-run`。 |

---

## 工具支持矩阵

| 功能 | Claude Code | Codex CLI | Antigravity (`agy`) | Cursor Agent | 普通 Shell |
| --- | :---: | :---: | :---: | :---: | :---: |
| 混合状态推断（`running`/`waiting`/`done`/`error`/`idle`） | ✅ | ✅ | ✅ | ✅ | 可选 |
| 结构化 Markdown 对话视图（本机 & 远端） | ✅ | ✅ | ✅ | 终端视图 | 终端视图 |
| 实时进度、思考摘要与 Token 统计 | ✅ | ✅ | ✅ | — | — |
| 模型与思考强度 | `/model`、`/effort` | 可同时设置模型和强度 | 已列出的模型变体 | 已列出的模型变体 | — |
| 原生菜单面板与按键 | ✅ | ✅ | ✅ | ✅ | — |
| Skills 与斜杠命令发现 | ✅ | ✅ | ✅ | ✅ | — |
| Plans / 子 Agent / Artifacts 详情检查 | ✅ | ✅ | ✅ | — | — |
| 审批 / 信任提示检测与一键确认 | ✅ | ✅ | ✅ | ✅ | — |

---

在「模型」中点击当前强度可以单独切换。Codex 支持 `/model --reasoning=<档位>` 的版本还可同时选择模型和强度。Antigravity 与 Cursor Agent 按节点返回的模型 ID 展示档位，保留 Fast 等变体。旧节点未返回模型列表时，可用「原生」打开菜单或填写模型 ID。

「快捷命令」区分面板、原生菜单和发送指令。「当前交互」只读取当前窗格。原生菜单可在会话中查看，点击选项定位，再单独确认。收起面板保留 CLI 当前状态。

选中文字可复制、引用追问、收藏或存入记忆，支持旁路的会话还可单独提问。表格默认复制为制表符分隔文本，公式默认复制 LaTeX。表格和独立公式也可复制 Markdown 原文。

## 跨 Agent 记忆

在 Web 侧栏的「记忆」中维护经验，使用「待审」对照相似候选，使用「记忆体检」查看采纳、验证和复核情况。CLI 和 MCP 默认检索当前项目、当前目录、所在节点的通用经验和全局记忆。使用 `muxdesk memory search "部署" --cross-project` 可显式查找其他项目的经验。详见 [Memory V2 开发计划、使用和验收](docs/MEMORY_V2.zh-CN.md)。

## 快速开始

### 环境要求

- Linux / macOS，`tmux` 3.x
- Python **3.7+**（无需安装任何第三方包）

### 1. 克隆并启动守护进程

```bash
git clone https://github.com/Chen-chen680/muxdesk.git
cd muxdesk
chmod +x bin/ai-panel scripts/install_hooks.py

# 交互式首次初始化向导（账号、端口、环境体检、可选启动）
./bin/muxdesk init

# 或手动从模板生成 runtime/config.json
./bin/ai-panel init-config

# 环境体检（Python、tmux、SQLite、CLI 工具与磁盘空间）
./bin/muxdesk doctor

# 检查并从 GitHub 拉取更新
./bin/muxdesk update --check
./bin/muxdesk update

# 启动后台监控 daemon
./bin/ai-panel start
```

### 2. 开启 Web 控制台（推荐）

```bash
# 设置 Web 登录账号与密码（以加盐 PBKDF2-HMAC-SHA256 哈希存储）
./bin/ai-panel web-passwd admin

# 重启使配置生效
./bin/ai-panel restart
```

浏览器访问 `http://<你的主机>:8455` 即可使用（支持桌面端与手机端）。

### 3. 或直接在终端使用（TUI 与 CLI）

```bash
# 启动交互式终端看板（可配合 tmux popup 快捷键使用）
./bin/ai-panel dashboard

# 常用 CLI 命令
./bin/ai-panel list
./bin/ai-panel status
./bin/ai-panel badge --plain
./bin/ai-panel tail <session> -n 40
./bin/ai-panel send <session> "运行单元测试并总结失败原因"
./bin/ai-panel approve <session> y
./bin/ai-panel cancel <session>
./bin/ai-panel mute <session> 30m
./bin/ai-panel events -n 20
./bin/ai-panel stop
```

---

## 桌面与手机端 Web 控制台

- **三套克制主题**：石墨（深色）、纸感（浅色）、石板（冷深色），并保留 Claude / Codex / agy / agent 的专属强调色。
- **会话导航**　在「对话、终端、改动」间切换。提问目录定位历史消息，查找搜索当前视图。手机底栏保留三个主视图和工作区。
- **会话工具**　概览汇总模型、用量、工作目录与各工具的计划、子 Agent 和产物。运行动态可筛选异常，远端显示 Hub 在本次连接中观察到的最近 60 次状态变化。
- **发送队列**　输入框旁只提示当前会话的待处理消息。明确失败后可确认重试，结果未知时请先核对终端。全部会话和发送历史可在工具中查看。
- **草稿与发送**　输入框默认立即发送。勾选「暂存草稿」仅在当前浏览器保存，按节点和窗格恢复。选择「空闲时发送」会交给 Hub 排队，等待目标空闲。审批期间请用审批按钮。分屏输入框可单独选择发送方式。
- **任务与执行记录**　在「任务」里按项目创建步骤，指定本机或远端 AI 会话、前置步骤、并发上限和人工批准点。保存后需点击「启动 / 继续」。失败或回执不明确时先核对终端，再确认完成、重试或交接。详见[操作与升级说明](docs/UPGRADE-0.3.40.zh-CN.md)。
- **会话与子窗口管理**：可视化浏览/新建工作目录并启动 `claude` / `codex` / `agy` / `agent` / `bash` 会话，支持左右/上下分屏、新建子窗口、放大还原、重命名与关闭。
- **侧边栏提问记录**：可折叠展示当前会话的历史提问，点击自动切换到「对话」并平滑滚动 + 闪框高亮，手动滚动时自动同步高亮项。
- **手机端深度适配**：主从切换导航（`← 会话`）、`100dvh` 软键盘适配、底部操作栏横向滚动、安全区留白，随时随地掌握任务进度。

---

## 多机接入与跨节点 A2A

### 接入远端开发机

在 Web 控制台点击 **节点** 即可复制已填充 Hub 地址与 Token 的一键命令，也可直接在远端执行：

```bash
curl -sS http://<your-hub-host>:8455/agent/ai_panel_agent.py -o ai_panel_agent.py
nohup python3 ai_panel_agent.py \
  --hub http://<your-hub-host>:8455 \
  --token <AGENT_TOKEN> \
  --node "$(hostname -s)" > agent.log 2>&1 &
```

接入后，远端节点与本机享受**一致的**对话视图、终端查看、Skills 发现、目录浏览、新建会话能力，并支持从 Hub 网页端一键 `self_update`。

### 跨节点 Agent-to-Agent（A2A）调用

默认本机 Hub 可以读取配置或本机数据库中自动生成的令牌。指定外部 Hub 时通过 `--token` 或 `AI_PANEL_TOKEN` 提供对应令牌。`ask` 成功返回 0，等待审批返回 2，超时返回 124，错误或会话退出返回 1。

**升级至 0.3.43**　沿用 schema v5。先暂停任务，核对在途指令并备份配置和数据库，再重启 Hub，刷新已打开的页面。工作流默认开放跨节点结果传递，每次跨节点交接都需要人工批准。分阶段开放可设置 `MUXDESK_WORKFLOWS=read` 或 `run`。回退旧版前请隔离新格式任务，参见[工作流发布前检查](docs/A2A_WORKFLOW_PLAN.zh-CN.md#发布前检查)。

**升级至 0.3.42**　沿用 schema v5。先更新 Hub 并刷新页面，再逐个更新 Agent 以启用增量心跳。旧版 Agent 仍可发送完整快照。

**从 0.3.41 之前的版本升级**　请先停止旧服务并备份数据库。schema v5 增加记忆历史和复核信息。升级后刷新网页，更新远端 Agent 并重新同步记忆快照，让离线检索应用项目范围和过期规则。从 0.3.40 之前的版本升级时，请逐条核对转换为「待确认」的历史待发项。标为「结果未知」的消息不会自动重发。


Hub 本机或任意已接入节点上的 Agent / 脚本，都可以通过 Bearer `agent_token` 调用其他机器上的 Agent：

```bash
# 查看所有节点上的可达 Agent
./bin/ai-panel a2a list

# 查看指定 Agent 状态与脱敏输出
./bin/ai-panel a2a status gpu-node::reviewer
./bin/ai-panel a2a tail gpu-node::reviewer -n 40

# 发送指令（异步直接投递）
./bin/ai-panel a2a send gpu-node::reviewer "检查失败分片的日志"

# 等待目标空闲后发送。旧版远端需要先升级
./bin/ai-panel a2a send gpu-node::reviewer "检查失败分片的日志" --queue

# 发送指令并等待 Agent 回复
./bin/ai-panel a2a ask gpu-node::reviewer "用 3 条要点总结根因" --timeout 180

# 在远端节点启动新的 Agent 会话
./bin/ai-panel a2a spawn --node gpu-node --session exp_fix --tool claude --cwd /path/to/repo
```

---

## 可选：挂载 `tmux` 状态栏角标与 CLI Hook

默认仅做 `--dry-run` 预览，不会修改任何配置文件：

```bash
./scripts/install_hooks.py
```

确认无误后再加 `--apply`（修改前会自动生成带时间戳的 `.bak.*` 备份）：

```bash
./scripts/install_hooks.py --apply --tmux
./scripts/install_hooks.py --apply --claude --codex
tmux source-file ~/.tmux.conf
```

---

## 架构概览

```
                         ┌───────────────────────────┐
  桌面 / 手机 Web 控制台 ─┤                           │
  TUI 看板 / CLI 工具   ──┤     MuxDesk Hub Daemon    ├── 本机 tmux 窗格
  A2A Agent / 自动化脚本 ─┤  (Python 3.7+ stdlib +    │   (claude / codex / agy / agent)
                         │   SQLite + Unix socket)   │
                         └─────────────┬─────────────┘
                                       │ HTTP / HTTPS + Bearer Token
                       ┌───────────────┴───────────────┐
                       ▼                               ▼
             远端节点 Agent (node-a)         远端节点 Agent (node-b)
             ai_panel_agent.py               ai_panel_agent.py
             （零依赖单文件）                （零依赖单文件）
```

### 目录结构

| 路径 | 说明 |
| --- | --- |
| `ai_panel/daemon.py` | 后台轮询主循环、Hook 事件接收、边沿触发通知与队列调度 |
| `ai_panel/detector.py` | 进程树发现与状态推断（`running`/`waiting_input`/`done`/`error`/`idle`） |
| `ai_panel/transcript.py` | Claude Code、Codex CLI 与 `agy` 结构化对话解析器 |
| `ai_panel/web.py` / `web_static.py` | 带认证的 HTTP API、SSE 实时推送、gzip/ETag 缓存与零构建资源加载器 |
| `ai_panel/web_assets/` | 模块化零构建前端（`index.html`、`login.html`、`styles.css`、`js/*.js`） |
| `ai_panel/hub.py` / `a2a.py` | 多节点 Hub 注册表、请求转发与跨节点 A2A 调用 |
| `ai_panel/cli_control.py` | 跨 CLI 的 `/model`、`/effort`、`/status`、`/usage`、`/cost` 适配 |
| `ai_panel/skills.py` / `tool_inspector.py` | 斜杠命令、Skills、Plans、子 Agent 与 `/artifact` 元数据发现 |
| `ai_panel/fs_browser.py` / `git_view.py` | 安全目录浏览器（支持 `mkdir`）与只读 Git Diff 视图 |
| `ai_panel/sanitizer.py` | ANSI 清洗、CJK 宽度计算与常见密钥脱敏 |
| `ai_panel/tui.py` / `router.py` | 交互式终端看板与统一指令路由器 |
| `scripts/ai_panel_agent.py` | 独立零依赖远端节点 Agent（支持 `self_update` 与远端产物读取） |
| `scripts/check_agent_parity.py` | CI 一致性校验脚本（守护 Hub 与远端 Agent 状态识别规则同步） |
| `scripts/install_hooks.py` | 默认 `--dry-run` 的 `tmux` / Claude Code / Codex Hook 安装脚本 |
| `deploy/` | `systemd --user` 与 macOS `launchd` 服务模板 |
| `tests/test_core.py` | 单元测试（覆盖状态检测、对话解析、Hub/A2A、安全脱敏及前端 JS 完整性检查） |

### 常用快捷键

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl/Cmd + K` | 打开命令面板（在输入框选中文本时保留插入 Markdown 链接） |
| `Ctrl/Cmd + F` | 查找当前对话、终端或改动 |
| `Alt + ↑ / ↓` | 切换上一 / 下一会话 |
| `Alt + 1 ~ 6` | 对话 / 终端 / 改动 / 会话概览 / 运行动态 / 发送队列 |
| `Alt + I` | 打开待审批弹窗 |
| `?` | 打开快捷键速查弹窗 |
| `/artifact` | 打开产物 / Plans 浏览器（`agy` 与 Claude Code） |

---

## 安全与隐私

- **本地控制通道**：Unix socket（`runtime/control.sock`），权限 `0600`。
- **Web 登录认证**：加盐 `PBKDF2-HMAC-SHA256` 密码哈希、随机会话令牌、`X-Requested-With: ai-panel` CSRF 防护与 `Referrer-Policy: same-origin`。
- **节点与 A2A 认证**：独立的随机 Bearer `agent_token`，仅保存在本地 gitignore 的 `runtime/config.json`（`0600`）中。
- **默认脱敏**：终端输出、摘要、产物、日志和通知自动清洗 ANSI 与常见 API Key / Token。
- **非侵入安装**：`install_hooks.py` 必须显式传入 `--apply` 才会写入配置。

> **公网访问建议**：请将 MuxDesk 放在 HTTPS 反向代理（如 Caddy、Nginx）、Tailscale 或 SSH 端口转发之后使用，避免直接向公网暴露明文 HTTP。

---

## 开发与测试

```bash
python3 -m compileall -q ai_panel scripts tests
python3 scripts/check_agent_parity.py
python3 -m unittest discover -s tests -q
```

---

## 路线图

查看[开发与优化计划](docs/DEVELOPMENT_PLAN.zh-CN.md)，了解指令可靠性、跨节点协作和任务编排的开发顺序与验收标准。

[响应速度与协作功能](docs/PERFORMANCE_ROADMAP.zh-CN.md)记录了项目工作台、增量同步、记忆检索的进度及性能测试方法。

[前端优化计划](docs/FRONTEND_PLAN.zh-CN.md)涵盖手机端阅读稳定性、会话切换、长对话加载和首屏性能的验收标准。

- [ ] [基于 A2A 的多 Agent 可视化工作流编排（DAG / 并行协作）](docs/A2A_WORKFLOW_PLAN.zh-CN.md) · 核心功能已实现，待真机和生产灰度验收
- [x] 提供 `bin/muxdesk` CLI 命令别名（与 `bin/ai-panel` 并存）
- [x] 通用 Slack / Discord / Telegram / 自定义 Webhook 通知适配器与免打扰时段
- [x] SSE 实时推送（`/api/events_stream`）与轮询兜底
- [x] `systemd` / `launchd` / Caddy / Nginx 部署模板（`deploy/`）
- [x] Docker 镜像与 Compose 部署模板（`Dockerfile`、`docker-compose.yml`）
- [x] 跨机交互向导（`muxdesk init`）、环境体检（`muxdesk doctor`）与 GitHub 更新（`muxdesk update`）

---

## 参与贡献

欢迎提交 Issue、PR 或适配更多 AI 编程 CLI！提交前请确认：

1. 核心代码保持**零第三方依赖**（仅 Python 3.7+ 标准库）。
2. 运行 `python3 -m unittest discover -s tests -q` 并全部通过（含 `web_static.py` 前端 JS 语法与 DOM 校验）。
3. 切勿提交 `runtime/` 目录或任何密钥、个人路径与内网地址。

---

## 开源协议

本项目基于 MIT 协议开源，详见 [LICENSE](LICENSE)。

---

<div align="center">

如果 MuxDesk 帮你更轻松地驾驭 `tmux` 里的 AI Agent，欢迎点个 ⭐ 支持一下！

</div>
