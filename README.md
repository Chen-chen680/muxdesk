<div align="center">

# MuxDesk

**Your zero-dependency mission control for AI coding CLIs in `tmux`.**

Monitor, read, steer, and connect **Claude Code**, **Codex CLI**, **Antigravity (`agy`)**, and **Cursor Agent** across local & remote dev machines — from one calm desktop/mobile Web console, TUI dashboard, and cross-node Agent-to-Agent (A2A) API.

![Python 3.7+](https://img.shields.io/badge/python-3.7%2B-3776AB?style=flat-square&logo=python&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/dependencies-zero%20(stdlib%20only)-22c55e?style=flat-square)
![tmux](https://img.shields.io/badge/tmux-3.x-1bb91f?style=flat-square&logo=tmux&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)

**English** · [简体中文](README.zh-CN.md)

[Quick Start](#quick-start) · [Highlights](#highlights) · [Multi-Node & A2A](#multi-node--agent-to-agent-a2a) · [Mobile Experience](#desktop--mobile-web-console) · [Security](#security--privacy) · [Roadmap](#roadmap)

<!-- Replace with your own demo GIF / screenshots before launch -->
<!-- <p><img src="docs/assets/demo.gif" alt="MuxDesk Demo" width="90%" /></p> -->

</div>

---

## Why MuxDesk?

If you run multiple AI coding agents inside `tmux` panes, you know the pain:

- You have to **attach to every pane** just to know whether an agent is still thinking, stuck waiting for a `y/n` approval, or already finished.
- Raw terminal scrollback is hard to read on laptops — and **painful on phones**.
- Running agents across **multiple remote dev boxes** scatters your workflow across SSH windows.
- Your agents can't easily **talk to each other** across machines (e.g., local Codex asking a remote Claude Code session to review or run a task).

**MuxDesk** sits lightly on top of your *existing* `tmux` sessions without wrapping or replacing your CLI tools. Clone it, start the daemon, and open your browser — **no Node.js, no Docker, no Redis, no `pip install`**.

---

## Highlights

| Capability | What you get |
| --- | --- |
| **Zero-dependency core** | Pure Python 3.7+ standard library (`http.server`, `sqlite3`, `subprocess`). Works on legacy dev servers out of the box. |
| **Multi-CLI unified control** | First-class support for **Claude Code**, **OpenAI Codex CLI**, **Antigravity (`agy`)**, and **Cursor Agent** — including wrapper chains like `sh -> wrapper -> claude`. |
| **Reading-first chat view** | Turns structured agent transcripts into a calm, borderless Markdown stream with syntax highlighting, **offline LaTeX math**, collapsible tool traces, live thinking preview, **8 curated themes**, custom fonts, and reply bookmarking synced via SQLite. |
| **Native `/artifact` & Plans browser** | Browse and preview `agy` brain artifacts (with `.metadata.json` summaries & review badges) and Claude Code Plans from Web UI across local & remote nodes, with one-click fallback to terminal `/artifact`. |
| **Power-user navigation** | Global **`Cmd/Ctrl+K` Command Palette**, inline **terminal find (`Cmd/Ctrl+F`)**, **per-session draft isolation**, URL hash deep-links, **pinned sessions**, sidebar prompt outline, **one-click Handoff Summary**, and keyboard shortcuts (`?`). |
| **Realtime & lightweight transport** | Pure-stdlib **SSE push** (`/api/events_stream`) backed by a shared snapshot cache, `gzip` compression (4× smaller payloads), `ETag`/`304`, and **PWA** install support. |
| **Mobile-ready remote control** | Master-detail responsive layout, `100dvh` safe-area composer, auto-sizing Markdown input, unread attention badge on back button, one-tap `y`/`n`/Ctrl-C approval, and interactive keypad. |
| **Full CLI parity** | Switch `/model` and `/effort`, inspect `/status` / `/usage` / `/cost` (including weekly quota bars), browse discovered Skills & slash commands, inspect/copy Git diffs (`+N/-M`), and navigate/create working directories visually. |
| **Multi-machine Hub** | Join any remote machine with one `curl` + `python3` agent command (`self_update` & bulk upgrade supported) and manage every node from a single Web UI. |
| **Visual workflows** | Build a DAG from existing sessions, run tests and review in parallel, then approve the final handoff. Use the canvas on desktop or select dependencies in the mobile list. [Usage and verification in Chinese](docs/A2A_WORKFLOW_PLAN.zh-CN.md) |
| **Cross-node A2A API & CLI** | Let any agent discover, inspect, message, `ask` (send & wait for reply), or `spawn` sessions on local or remote nodes. |
| **Privacy & safety first** | ANSI stripping, automatic secret/token redaction, `0600` Unix control socket, PBKDF2-HMAC-SHA256 Web auth, and optional `--dry-run` hook installation. |

---

## Supported Tools & Comparison

| Feature | Claude Code | Codex CLI | Antigravity (`agy`) | Cursor Agent | Plain Shell |
| --- | :---: | :---: | :---: | :---: | :---: |
| Hybrid status detection (`running`/`waiting`/`done`/`error`/`idle`) | ✅ | ✅ | ✅ | ✅ | Optional |
| Structured Markdown chat view (local & remote) | ✅ | ✅ | ✅ | Terminal | Terminal |
| Live progress, thinking summary & token telemetry | ✅ | ✅ | ✅ | — | — |
| Model and reasoning effort | `/model` and `/effort` | Combined picker | Listed variants | Listed variants | — |
| In-page native menus and keys | ✅ | ✅ | ✅ | ✅ | — |
| Skills & slash command discovery | ✅ | ✅ | ✅ | ✅ | — |
| Artifacts / Plans / Sub-agents inspector | ✅ | ✅ | ✅ | — | — |
| Approval / trust-prompt detection & 1-tap confirm | ✅ | ✅ | ✅ | ✅ | — |

The picker can change both model and effort on Codex versions that support `/model --reasoning=<level>`. Antigravity and Cursor use exact model IDs from the node, preserving variants such as Fast. If an older node returns no models, enter the ID or open the native menu.

Open the current interaction to inspect a pane without sending a command. Selecting a native option moves the cursor. Confirm separately to apply it. Closing the panel leaves the CLI state intact.

Select text to copy, quote, bookmark, save to memory, or ask a side question where supported. Table copy uses tab-separated text. Formula copy uses LaTeX. Tables and display equations also offer the original Markdown.

---

## Cross-agent memory

Search the current project and directory, node-wide notes and global guidance with `muxdesk memory search "build"`. Add `--cross-project` for labelled examples from other projects. The Web memory panel lets you compare similar proposals, restore earlier content and review usage. See the [Memory V2 guide and verification plan (Chinese)](docs/MEMORY_V2.zh-CN.md).

## Quick Start

### Requirements

- Linux / macOS with `tmux` 3.x
- Python **3.7+** (no third-party packages required)

### 1. Clone & start the daemon

```bash
git clone https://github.com/Chen-chen680/muxdesk.git
cd muxdesk
chmod +x bin/ai-panel scripts/install_hooks.py

# Interactive first-time setup wizard (auth, port, doctor check, optional start)
./bin/muxdesk init

# Or initialize runtime/config.json manually
./bin/ai-panel init-config

# Diagnose environment (Python, tmux, SQLite, tools, disk)
./bin/muxdesk doctor

# Check or apply updates from GitHub Releases/tags
./bin/muxdesk update --check
./bin/muxdesk update

# Start background monitoring daemon
./bin/ai-panel start
```

### 2. Enable the Web Console (recommended)

```bash
# Set login username & password (stored as PBKDF2-HMAC-SHA256 hash)
./bin/ai-panel web-passwd admin

# Restart to apply
./bin/ai-panel restart
```

Open `http://<your-host>:8455` in your desktop or mobile browser.

### 3. Or stay in the terminal (TUI & CLI)

```bash
# Interactive TUI dashboard (great with a tmux popup keybinding)
./bin/ai-panel dashboard

# Everyday CLI commands
./bin/ai-panel list
./bin/ai-panel status
./bin/ai-panel badge --plain
./bin/ai-panel tail <session> -n 40
./bin/ai-panel send <session> "Run the unit tests and summarize failures"
./bin/ai-panel approve <session> y
./bin/ai-panel cancel <session>
./bin/ai-panel mute <session> 30m
./bin/ai-panel events -n 20
./bin/ai-panel stop
```

---

## Desktop & Mobile Web Console

- **Three calm themes**: Graphite (dark), Paper (light), and Slate (cool dark), with per-CLI authentic accent colors.
- **Session navigation**. Switch between Chat, Terminal and Diff. Use the prompt outline to revisit earlier questions or search the current view. Mobile keeps these views and Workspace in the bottom bar.
- **Session tools**. The overview shows model, usage, directory and harness-specific plans, sub-agents and artifacts. Filter activity by errors. Remote activity includes up to 60 status changes observed by the Hub during the current connection.
- **Send queue**. The composer shows outstanding items for the current session. Confirm a retry after a definite failure. Check the terminal first for unknown outcomes. Open Queue for all sessions and delivery history.
- **Direct send + optional local staging**: Press `Enter` to send straight to the agent (`Shift+Enter` for newline, `↑`/`↓` to recall unsent/sent history with IME safety). Toggle **Stage** if you want to hold and edit messages locally before sending.
- **Sub-window & session management**: Spawn new `claude` / `codex` / `agy` / `agent` / `bash` sessions with a visual directory picker (`mkdir` included), split panes horizontally/vertically, zoom, rename, or close.
- **Sidebar Prompt Outline**: Collapsible list of previous user prompts for the active session — click any item to smoothly scroll and flash-highlight that exact turn, with automatic scroll-position tracking.
- **Mobile optimized**: Clean master-detail navigation (`← Sessions`), `100dvh` keyboard-safe layout, scrollable action bar, and `env(safe-area-inset-bottom)` spacing.

---

## Multi-Node & Agent-to-Agent (A2A)

### Connect a remote dev machine

Open **Nodes** in the Web Console to copy the exact command pre-filled with your Hub URL and Bearer token, or run directly on the remote host:

```bash
curl -sS http://<your-hub-host>:8455/agent/ai_panel_agent.py -o ai_panel_agent.py
nohup python3 ai_panel_agent.py \
  --hub http://<your-hub-host>:8455 \
  --token <AGENT_TOKEN> \
  --node "$(hostname -s)" > agent.log 2>&1 &
```

Once connected, remote machines enjoy the **same** Chat transcript view, terminal tail, skills discovery, directory browsing, session spawning, and one-click `self_update` from the Hub.

### Drafts, delivery and tasks

Choose **Save draft** for browser-only storage per node and pane. **Send when idle** adds the prompt to the Hub queue. Delivery pauses for approval prompts. Old remote agents need an upgrade for queued delivery.

The **Tasks** panel stores project steps and run history. Select the target, earlier step numbers, optional approval gates and a concurrency limit of 1–4. Save, then explicitly start the workflow. Review interrupted runs in the terminal before confirming, handing off or retrying. Dependencies control order. Use shared artifact paths when a later session needs earlier results.

**Upgrading to 0.3.43** keeps schema v5. Pause tasks, check in-flight commands and back up the database and configuration before restarting the Hub. Reload open browser tabs. Cross-node result sharing requires explicit approval. Set `MUXDESK_WORKFLOWS=read` for read-only workflows or `run` to block cross-node result sharing. Isolate workflow records before reverting to an older Hub.

**Upgrading to 0.3.42** — The database stays at schema v5. Update the Hub first, reload the Web UI, then update Agents to enable incremental heartbeats. Older Agents continue to send full snapshots.

**Upgrading from before 0.3.41** — Stop the old Hub and back up its SQLite database before opening it. Schema v5 adds memory history and review metadata. Upgrade Agents and refresh their memory snapshots to apply scope and expiry rules offline. When upgrading from versions before 0.3.40, schema v4 moves legacy pending rows to `review`. Interrupted sends become `unknown`. Neither state replays automatically. Refresh open browsers and reconcile these rows before reissuing a prompt. Quarantine pending rows before downgrading. See the [upgrade notes in Chinese](docs/UPGRADE-0.3.40.zh-CN.md).

### Cross-node Agent-to-Agent (A2A) calls

The default local Hub can use its generated token from SQLite. Supply `--token` or `AI_PANEL_TOKEN` for an external Hub. The `ask` exit codes are 0 for success, 2 for approval required, 124 for timeout and 1 for error or exit.


Any CLI agent (or script) on the Hub or a connected node can talk to agents on *any* other machine using Bearer `agent_token` auth:

```bash
# Discover all reachable agents across nodes
./bin/ai-panel a2a list

# Inspect status & recent redacted output
./bin/ai-panel a2a status gpu-node::reviewer
./bin/ai-panel a2a tail gpu-node::reviewer -n 40

# Send a prompt (fire-and-forget)
./bin/ai-panel a2a send gpu-node::reviewer "Check the failed shard logs"

# Queue until the target is idle
./bin/ai-panel a2a send gpu-node::reviewer "Check the failed shard logs" --queue

# Send a prompt and wait for the agent's reply
./bin/ai-panel a2a ask gpu-node::reviewer "Summarize the root cause in 3 bullets" --timeout 180

# Spawn a new agent session on a remote node
./bin/ai-panel a2a spawn --node gpu-node --session exp_fix --tool claude --cwd /path/to/repo
```

---

## Optional: `tmux` Status Bar & CLI Hooks

Preview changes safely first (default is `--dry-run` — modifies nothing):

```bash
./scripts/install_hooks.py
```

When satisfied, apply incrementally (creates timestamped `.bak.*` backups automatically):

```bash
./scripts/install_hooks.py --apply --tmux
./scripts/install_hooks.py --apply --claude --codex
tmux source-file ~/.tmux.conf
```

---

## Architecture

```
                         ┌───────────────────────────┐
  Desktop / Mobile Web ──┤                           │
  TUI Dashboard / CLI  ──┤     MuxDesk Hub Daemon    ├── Local tmux panes
  A2A Agents & Scripts ──┤  (Python 3.7+ stdlib +    │   (claude / codex / agy / agent)
                         │   SQLite + Unix socket)   │
                         └─────────────┬─────────────┘
                                       │ HTTPS / HTTP + Bearer token
                       ┌───────────────┴───────────────┐
                       ▼                               ▼
             Remote Agent (node-a)           Remote Agent (node-b)
             ai_panel_agent.py               ai_panel_agent.py
             (zero-dep single file)          (zero-dep single file)
```

### Repository Layout

| Path | Description |
| --- | --- |
| `ai_panel/daemon.py` | Background polling loop, hook ingestion, edge-triggered notifications & queue dispatcher |
| `ai_panel/detector.py` | Process-tree discovery & heuristic state inference (`running`/`waiting_input`/`done`/`error`/`idle`) |
| `ai_panel/transcript.py` | Structured transcript parsers for Claude Code, Codex CLI, and `agy` |
| `ai_panel/web.py` / `web_static.py` | Authenticated HTTP API, SSE push, gzip/ETag caching & zero-build asset loader |
| `ai_panel/web_assets/` | Modular zero-build frontend (`index.html`, `login.html`, `styles.css`, `js/*.js`) |
| `ai_panel/hub.py` / `a2a.py` | Multi-node Hub registry, proxy routing, and cross-node A2A orchestration |
| `ai_panel/cli_control.py` | `/model`, `/effort`, `/status`, `/usage`, and `/cost` integration across CLIs |
| `ai_panel/skills.py` / `tool_inspector.py` | Slash command, Skill, plan, sub-agent, and `/artifact` metadata discovery |
| `ai_panel/fs_browser.py` / `git_view.py` | Safe directory browser (`mkdir`) and read-only Git diff viewer |
| `ai_panel/sanitizer.py` | ANSI stripping, CJK width calculation, and secret/token redaction |
| `ai_panel/tui.py` / `router.py` | Interactive terminal dashboard and unified command router |
| `scripts/ai_panel_agent.py` | Standalone zero-dependency remote node agent (supports `self_update` & artifacts) |
| `scripts/check_agent_parity.py` | CI parity guard between Hub detector patterns/parser and standalone agent |
| `scripts/install_hooks.py` | Safe `--dry-run`-first installer for `tmux`, Claude Code, and Codex hooks |
| `deploy/` | `systemd --user` and macOS `launchd` service templates |
| `tests/test_core.py` | Unit tests covering state detection, transcripts, Hub/A2A, security, and frontend JS integrity |

### Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + K` | Open Command Palette (or insert Markdown link when text is selected in composer) |
| `Ctrl/Cmd + F` | Find in Chat, Terminal or Diff |
| `Alt + ↑ / ↓` | Previous / next session |
| `Alt + 1 ~ 6` | Chat / Terminal / Diff / Overview / Activity / Queue |
| `Alt + I` | Open Approval Inbox |
| `?` | Open Keyboard Shortcuts sheet |
| `/artifact` | Open native Artifacts / Plans browser (`agy` & Claude Code) |

---

## Security & Privacy

- **Local control socket**: `runtime/control.sock` with `0600` permissions.
- **Web authentication**: Salted `PBKDF2-HMAC-SHA256` password hashing, opaque expiring sessions, `X-Requested-With: ai-panel` CSRF guard, and `Referrer-Policy: same-origin`.
- **Node & A2A auth**: Separate random Bearer `agent_token` stored in `runtime/config.json` (`0600`, gitignored).
- **Redaction by default**: Terminal tails, summaries, logs, artifacts, and notifications scrub ANSI codes and common API keys/tokens automatically.
- **Read-only by default on hooks**: `install_hooks.py` previews diffs unless `--apply` is explicitly passed.

> **Network note**: For internet-facing access, place MuxDesk behind HTTPS (e.g., Caddy, Nginx, Tailscale, or SSH port forwarding) rather than exposing plain HTTP directly.

---

## Development & Tests

```bash
python3 -m compileall -q ai_panel scripts tests
python3 scripts/check_agent_parity.py
python3 -m unittest discover -s tests -q
```

---

## Roadmap

The [development plan (in Chinese)](docs/DEVELOPMENT_PLAN.zh-CN.md) outlines milestones and acceptance tests for command delivery, multi-node coordination, and task orchestration.

See the [performance and collaboration roadmap (in Chinese)](docs/PERFORMANCE_ROADMAP.zh-CN.md) for the workspace, incremental updates, memory search and reproducible benchmarks.

- [ ] Multi-agent visual workflow orchestration (DAG / parallel hand-offs built on A2A) · [Core implementation ready, device and rollout checks pending](docs/A2A_WORKFLOW_PLAN.zh-CN.md)
- [x] Optional CLI binary alias (`bin/muxdesk`) alongside `bin/ai-panel`
- [x] Generic Slack / Discord / Telegram / Webhook notification adapters + quiet hours
- [x] SSE real-time push (`/api/events_stream`) with graceful polling fallback
- [x] `systemd` / `launchd` / Caddy / Nginx deployment templates (`deploy/`)
- [x] Docker image & Compose template (`Dockerfile`, `docker-compose.yml`)
- [x] Cross-machine setup wizard (`muxdesk init`), diagnostics (`muxdesk doctor`), & GitHub updater (`muxdesk update`)

---

## Contributing

Issues, PRs, and support for additional AI coding CLIs are very welcome! Before opening a PR:

1. Keep the core **zero-dependency** (Python 3.7+ stdlib only).
2. Run `python3 -m unittest discover -s tests -q` (includes JS syntax & DOM checks for `web_static.py`).
3. Never commit `runtime/` or secrets.

---

## License

MIT License — see [LICENSE](LICENSE) (recommended before publishing).

---

<div align="center">

If MuxDesk helps you tame your `tmux` AI agents, consider giving it a ⭐ on GitHub!

</div>
