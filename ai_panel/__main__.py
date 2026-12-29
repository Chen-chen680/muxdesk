"""CLI entrypoint for ai-panel."""

import argparse
import json
import os
import shutil
import sys
import time
from typing import Any, Dict

from . import a2a, tmux_ctl, updater
from .config import resource_path, ensure_common_paths, get_config_path, get_db_path, load_config
from .daemon import (
    MonitorDaemon,
    call_daemon,
    is_daemon_running,
    read_pid,
    run_daemon_foreground,
    start_daemon_background,
    stop_daemon,
)
from .notifier import Notifier, format_duration
from .router import CommandRouter
from .sanitizer import pad_width
from .store import StateStore
from .tui import run_dashboard


def _exec_command(cfg: Dict[str, Any], cmd: str, args: Dict[str, Any], source: str = "cli") -> Dict[str, Any]:
    resp = call_daemon(cfg, cmd, args, source=source)
    if resp is not None:
        return resp
    # Graceful local fallback when daemon isn't running yet.
    store = StateStore(get_db_path())
    try:
        notifier = Notifier(cfg, store)
        router = CommandRouter(cfg, store, notifier)
        return router.execute(cmd, args, source=source)
    finally:
        store.close()


def _print_panes_table(panes: list) -> None:
    if not panes:
        print("No tracked AI CLI panes found. Run 'ai-panel scan' or 'ai-panel start'.")
        return
    now = time.time()
    print(
        pad_width("STATE", 14)
        + " "
        + pad_width("TOOL", 7)
        + " "
        + pad_width("SESSION", 18)
        + " "
        + pad_width("PANE", 6)
        + " "
        + pad_width("AGE", 7)
        + " "
        + pad_width("M", 2)
        + " TITLE"
    )
    print("-" * 88)
    for p in panes:
        age = format_duration(now - float(p.get("status_since") or now))
        mute = "M" if p.get("muted") else " "
        print(
            pad_width(str(p.get("status", "")), 14)
            + " "
            + pad_width(str(p.get("tool", "")), 7)
            + " "
            + pad_width(str(p.get("session", "")), 18)
            + " "
            + pad_width(str(p.get("pane_id", "")), 6)
            + " "
            + pad_width(age, 7)
            + " "
            + pad_width(mute, 2)
            + " "
            + str(p.get("title", ""))[:40]
        )


def _format_badge(counts: Dict[str, int], plain: bool = False) -> str:
    w = counts.get("waiting_input", 0)
    r = counts.get("running", 0)
    d = counts.get("done", 0)
    e = counts.get("error", 0)
    parts = []
    if plain:
        if w:
            parts.append("WAIT:{}".format(w))
        if e:
            parts.append("ERR:{}".format(e))
        if r:
            parts.append("RUN:{}".format(r))
        if d:
            parts.append("DONE:{}".format(d))
        return " ".join(parts) or "AI:0"

    if w:
        parts.append("#[fg=yellow,bold]⏳{}#[default]".format(w))
    if e:
        parts.append("#[fg=red,bold]✗{}#[default]".format(e))
    if r:
        parts.append("#[fg=cyan]▶{}#[default]".format(r))
    if d:
        parts.append("#[fg=green]✓{}#[default]".format(d))
    return " ".join(parts) if parts else "#[fg=colour244]AI:0#[default]"


def hub_credentials(args, cfg):
    web = cfg.get("web") or {}
    default = "http://127.0.0.1:{}".format(int(web.get("port", 8455)))
    url = (args.hub or os.getenv("AI_PANEL_HUB") or default).rstrip("/")
    token = (args.token or os.getenv("AI_PANEL_TOKEN") or "").strip()
    if not token and url == default:
        token = str(web.get("agent_token") or "").strip()
        if not token and os.path.isfile(get_db_path()):
            store = StateStore(get_db_path())
            try:
                token = store.get_meta("agent_token", "").strip()
            finally:
                store.close()
    return url, token


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        prog="ai-panel",
        description="Zero-dependency tmux AI CLI monitor & remote controller",
    )
    parser.add_argument("--config", default="", help="Path to config.json")
    sub = parser.add_subparsers(dest="command")

    sub.add_parser("start", help="Start background monitoring daemon")
    sub.add_parser("ensure", help="Ensure daemon is running (idempotent watchdog for cron)")
    sub.add_parser("stop", help="Stop background monitoring daemon")
    sub.add_parser("restart", help="Restart background monitoring daemon")
    sub.add_parser("status", help="Show daemon status and pane counts")
    sub.add_parser("scan", help="Run a single tmux discovery scan now")
    sub.add_parser("init-config", help="Create runtime/config.json from config.example.json")
    sub.add_parser("init", help="Interactive first-run setup wizard (config, Web password, doctor, optional hooks)")

    p_doc = sub.add_parser("doctor", help="Diagnose local environment portability & dependencies")
    p_doc.add_argument("--json", action="store_true")

    p_upd = sub.add_parser("update", help="Check or pull updates from GitHub (git or release tarball)")
    p_upd.add_argument("--check", action="store_true", help="Only check latest release without modifying files")
    p_upd.add_argument("--no-restart", action="store_true", help="Do not auto-restart running daemon after update")
    p_upd.add_argument("--repo", default="", help="Override GitHub repo (owner/name)")
    p_upd.add_argument("--branch", default="", help="Override git branch (default: main)")
    p_upd.add_argument("--json", action="store_true")

    p_dash = sub.add_parser("dashboard", aliases=["tui"], help="Open interactive ANSI TUI dashboard")
    p_dash.add_argument("--noop", action="store_true", help=argparse.SUPPRESS)

    p_badge = sub.add_parser("badge", help="Print compact tmux status-line badge")
    p_badge.add_argument("--plain", action="store_true")

    p_ls = sub.add_parser("list", aliases=["ls"], help="List tracked AI CLI panes")
    p_ls.add_argument("--all", action="store_true", help="Include exited panes")
    p_ls.add_argument("--json", action="store_true")

    p_tail = sub.add_parser("tail", help="Show cleaned/redacted tail output for a pane")
    p_tail.add_argument("target")
    p_tail.add_argument("-n", "--lines", type=int, default=40)

    p_send = sub.add_parser("send", help="Safely inject a prompt into a tmux pane")
    p_send.add_argument("target")
    p_send.add_argument("text")
    p_send.add_argument("--force", action="store_true", help="Send even if pane is busy")
    p_send.add_argument("--queue", action="store_true", help="Enqueue until pane is ready")
    p_send.add_argument("--no-enter", action="store_true")

    p_app = sub.add_parser("approve", help="Send approval/confirmation key (y|n|enter|1|2|3)")
    p_app.add_argument("target")
    p_app.add_argument("decision", nargs="?", default="y")

    p_can = sub.add_parser("cancel", help="Send Ctrl-C to a pane")
    p_can.add_argument("target")

    p_mute = sub.add_parser("mute", help="Mute notifications for a session/pane")
    p_mute.add_argument("target")
    p_mute.add_argument("duration", nargs="?", default="", help="Optional duration, e.g. 30m, 1h")

    p_unmute = sub.add_parser("unmute", help="Unmute notifications for a session/pane")
    p_unmute.add_argument("target")

    sub.add_parser("queue", help="List pending queued commands")

    p_ev = sub.add_parser("events", help="Show recent events")
    p_ev.add_argument("-n", "--limit", type=int, default=20)
    p_ev.add_argument("--json", action="store_true")

    p_wp = sub.add_parser("web-passwd", help="Configure Web console username/password (PBKDF2-HMAC-SHA256)")
    p_wp.add_argument("username", help="Login username")
    p_wp.add_argument("password", nargs="?", default="", help="Login password (omit to prompt securely)")
    p_wp.add_argument("--port", type=int, default=8455)
    p_wp.add_argument("--host", default="0.0.0.0")
    p_wp.add_argument("--disable", action="store_true", help="Disable Web console")

    p_hook = sub.add_parser("hook", help="Ingest a hook event from Claude/Codex/agy/agent")
    p_hook.add_argument("--tool", required=True)
    p_hook.add_argument("--event", required=True)
    p_hook.add_argument("--pane", default="")
    p_hook.add_argument("--session", default="")
    p_hook.add_argument("--payload", default="", help="Optional JSON string (otherwise reads stdin)")

    p_a2a = sub.add_parser("a2a", help="Cross-node Agent-to-Agent (A2A) calls across local & remote machines")
    p_a2a.add_argument("--hub", default="", help="Hub URL (default: env AI_PANEL_HUB or local web port)")
    p_a2a.add_argument("--token", default="", help="Bearer agent_token (default: env or local Hub credentials)")
    a2a_sub = p_a2a.add_subparsers(dest="a2a_cmd")

    pa_ls = a2a_sub.add_parser("list", aliases=["ls"], help="List all reachable agents across nodes")
    pa_ls.add_argument("--node", default="all")
    pa_ls.add_argument("--all", action="store_true", help="Include plain shells")
    pa_ls.add_argument("--json", action="store_true")

    pa_st = a2a_sub.add_parser("status", help="Inspect one agent (node::session or session)")
    pa_st.add_argument("target")
    pa_st.add_argument("--node", default="")
    pa_st.add_argument("--json", action="store_true")

    pa_tl = a2a_sub.add_parser("tail", help="Read redacted tail output from any node's agent")
    pa_tl.add_argument("target")
    pa_tl.add_argument("--node", default="")
    pa_tl.add_argument("-n", "--lines", type=int, default=40)
    pa_tl.add_argument("--json", action="store_true")

    pa_sn = a2a_sub.add_parser("send", help="Send a prompt directly to another agent (fire-and-forget)")
    pa_sn.add_argument("target", help="node::session, node::%%pane, or session")
    pa_sn.add_argument("text")
    pa_sn.add_argument("--node", default="")
    pa_sn.add_argument("--from", dest="caller", default="", help="Caller label, e.g. local::codex")
    pa_sn.add_argument("--raw", action="store_true", help="Do not prepend caller attribution")
    pa_sn.add_argument("--queue", action="store_true", help="Queue instead of direct send")
    pa_sn.add_argument("--json", action="store_true")

    pa_ak = a2a_sub.add_parser("ask", help="Send prompt to another agent and wait for its reply")
    pa_ak.add_argument("target", help="node::session, node::%%pane, or session")
    pa_ak.add_argument("text")
    pa_ak.add_argument("--node", default="")
    pa_ak.add_argument("--from", dest="caller", default="", help="Caller label, e.g. local::codex")
    pa_ak.add_argument("--raw", action="store_true", help="Do not prepend caller attribution")
    pa_ak.add_argument("--timeout", type=float, default=120.0)
    pa_ak.add_argument("--json", action="store_true")

    pa_sp = a2a_sub.add_parser("spawn", help="Start a new AI CLI session on local or remote node")
    pa_sp.add_argument("node")
    pa_sp.add_argument("name")
    pa_sp.add_argument("--tool", default="claude")
    pa_sp.add_argument("--cwd", default="")
    pa_sp.add_argument("--from", dest="caller", default="")
    pa_sp.add_argument("--json", action="store_true")

    p_mem = sub.add_parser("memory", help="Search, list, propose, or export cross-agent long-term memories")
    p_mem.add_argument("--hub", default="", help="Hub URL (default: env AI_PANEL_HUB or local web port)")
    p_mem.add_argument("--token", default="", help="Bearer agent_token (default: env, config, or state.db)")
    mem_sub = p_mem.add_subparsers(dest="mem_cmd")

    pm_ls = mem_sub.add_parser("list", aliases=["ls"], help="List active memories")
    pm_ls.add_argument("--cwd", default="")
    pm_ls.add_argument("--node", default="local")
    pm_ls.add_argument("--scope", default="")
    pm_ls.add_argument("--limit", type=int, default=20)
    pm_ls.add_argument("--json", action="store_true")

    pm_sr = mem_sub.add_parser("search", help="Search active memories for prompt context")
    pm_sr.add_argument("query")
    pm_sr.add_argument("--cwd", default="")
    pm_sr.add_argument("--project", dest="project_key", default="")
    pm_sr.add_argument("--node", default="local")
    pm_sr.add_argument("--limit", type=int, default=5)
    pm_sr.add_argument("--prompt", action="store_true", help="Print isolated <muxdesk_memory_context> block")
    pm_sr.add_argument("--json", action="store_true")

    pm_ad = mem_sub.add_parser("add", help="Save a durable memory (auto-activates by default when require_approval=false)")
    pm_ad.add_argument("--title", default="")
    pm_ad.add_argument("--content", required=True)
    pm_ad.add_argument("--scope", default="project", choices=("global", "project", "node"))
    pm_ad.add_argument("--scope-key", dest="scope_key", default="")
    pm_ad.add_argument("--kind", default="gotcha", choices=("preference", "fact", "decision", "gotcha", "procedure"))
    pm_ad.add_argument("--tags", default="")
    pm_ad.add_argument("--cwd", default="")
    pm_ad.add_argument("--node", default="local")
    pm_ad.add_argument("--tool", default="cli")
    pm_ad.add_argument("--json", action="store_true")

    pm_ex = mem_sub.add_parser("export", help="Export memories directly from local state.db")
    pm_ex.add_argument("--format", dest="fmt", default="md", choices=("md", "json"))
    pm_ex.add_argument("--no-node", action="store_true", help="Exclude node-specific memories")

    pm_mcp = mem_sub.add_parser("mcp", help="Run zero-dep line-delimited JSON-RPC 2.0 MCP server on stdio")
    pm_mcp.add_argument("--cwd", default="")
    pm_mcp.add_argument("--node", default="local")

    pm_sc = mem_sub.add_parser("scan-history", help="Scan local CLI transcripts into L0 session_index (no LLM calls)")
    pm_sc.add_argument("--days", type=int, default=30)
    pm_sc.add_argument("--dry-run", action="store_true")
    pm_sc.add_argument("--json", action="store_true")

    pm_xt = mem_sub.add_parser("extract", help="On-demand distill memory candidates from a transcript")
    pm_xt.add_argument("--tool", default="claude", choices=("claude", "codex", "agy"))
    pm_xt.add_argument("--cwd", default="")
    pm_xt.add_argument("--engine", default="auto", choices=("auto", "claude", "codex", "agy"))
    pm_xt.add_argument("--dry-run", action="store_true")
    pm_xt.add_argument("--json", action="store_true")

    pm_doc = mem_sub.add_parser("doctor", help="Check CLI thin guides, snapshot/DB health, and project aliases")
    pm_doc.add_argument("--json", action="store_true")

    pm_aud = mem_sub.add_parser("audit", help="Audit local state.db for stale, quarantined, duplicate, or cold memories")
    pm_aud.add_argument("--json", action="store_true")

    p_d = sub.add_parser("_daemon", help=argparse.SUPPRESS)
    p_d.add_argument("--config", dest="d_config", default="")

    args = parser.parse_args(argv)
    ensure_common_paths()
    cmd = args.command or "dashboard"
    cfg_path = getattr(args, "d_config", "") or args.config
    cfg = load_config(cfg_path)

    if cmd == "init":
        import getpass
        import stat
        from .web import hash_password

        dst = cfg_path or get_config_path()
        print("MuxDesk v{} 首次配置向导".format(updater.get_local_version()))
        user_cfg: Dict[str, Any] = {}
        if os.path.isfile(dst):
            with open(dst, "r", encoding="utf-8") as f:
                user_cfg = json.load(f)
        else:
            src = resource_path("config.example.json")
            if os.path.isfile(src):
                with open(src, "r", encoding="utf-8") as f:
                    user_cfg = json.load(f)
        web_cfg = user_cfg.setdefault("web", {})
        cur_u = str(web_cfg.get("username") or "admin")
        in_u = input("Web 登录用户名 [{}]: ".format(cur_u)).strip() or cur_u
        in_p = input("Web 监听端口 [{}]: ".format(int(web_cfg.get("port") or 8455))).strip()
        port = int(in_p) if in_p.isdigit() else int(web_cfg.get("port") or 8455)
        in_h = input("Web 监听地址 [{}]: ".format(str(web_cfg.get("host") or "0.0.0.0"))).strip() or str(web_cfg.get("host") or "0.0.0.0")
        pw = ""
        if not web_cfg.get("password_hash") or input("是否重设登录密码？[y/N]: ").strip().lower() == "y":
            pw = getpass.getpass("设置登录密码（至少 6 位）: ")
            if len(pw) < 6:
                print("Error: password must be at least 6 characters", file=sys.stderr)
                return 1
            web_cfg["password_hash"] = hash_password(pw)
        web_cfg["enabled"] = True
        web_cfg["username"] = in_u
        web_cfg["port"] = port
        web_cfg["host"] = in_h
        web_cfg.setdefault("session_ttl_sec", 604800)
        os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
        with open(dst, "w", encoding="utf-8") as f:
            json.dump(user_cfg, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.chmod(dst, stat.S_IRUSR | stat.S_IWUSR)
        print("已保存配置: {}".format(dst))
        rep = updater.run_doctor(load_config(dst))
        for c in rep.get("checks") or []:
            print("  [{}] {:8s} {}".format("OK  " if c["ok"] else "WARN", c["name"], c["detail"]))
        if input("是否立即启动守护进程？[Y/n]: ").strip().lower() not in ("n", "no"):
            res = start_daemon_background(dst)
            print(json.dumps(res, ensure_ascii=False))
        return 0
    if cmd == "doctor":
        rep = updater.run_doctor(cfg)
        if args.json:
            print(json.dumps(rep, ensure_ascii=False, indent=2))
        else:
            print("MuxDesk v{} doctor ({})".format(rep.get("version"), rep.get("platform")))
            for c in rep.get("checks") or []:
                mark = "OK  " if c["ok"] else "WARN"
                print("  [{}] {:8s} {}".format(mark, c["name"], c["detail"]))
                if c.get("hint"):
                    print("         -> {}".format(c["hint"]))
        return 0 if rep.get("ok") else 1
    if cmd == "update":
        if args.check:
            res = updater.check_update(cfg, repo=args.repo, branch=args.branch, force=True)
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            else:
                print("Current: v{} | Mode: {} | Repo: {}".format(res["current_version"], res["mode"], res["repo"]))
                if res.get("online_checked"):
                    print("Latest:  v{} | Update available: {}".format(res.get("latest_version") or "-", res.get("has_update")))
                    if res.get("release_url"):
                        print("Release: {}".format(res["release_url"]))
                else:
                    print("Check error: {}".format(res.get("error")))
            return 0
        res = updater.apply_update(cfg, repo=args.repo, branch=args.branch, restart=not args.no_restart)
        if args.json:
            print(json.dumps(res, ensure_ascii=False, indent=2))
        else:
            print(res.get("message") if res.get("ok") else "Error: {}".format(res.get("error")))
        return 0 if res.get("ok") else 1

    if cmd == "_daemon":
        run_daemon_foreground(cfg_path)
        return 0
    if cmd == "start":
        res = start_daemon_background(cfg_path)
        print(json.dumps(res, ensure_ascii=False))
        return 0 if res.get("ok") else 1
    if cmd == "ensure":
        if is_daemon_running() and (call_daemon(cfg, "ping", {}) or {}).get("ok"):
            print(json.dumps({"ok": True, "action": "noop", "pid": read_pid()}, ensure_ascii=False))
            return 0
        stop_daemon()
        res = start_daemon_background(cfg_path)
        res["action"] = "started"
        print(json.dumps(res, ensure_ascii=False))
        return 0 if res.get("ok") else 1
    if cmd == "stop":
        res = stop_daemon()
        print(json.dumps(res, ensure_ascii=False))
        return 0 if res.get("ok") else 1
    if cmd == "restart":
        stop_daemon()
        res = start_daemon_background(cfg_path)
        print(json.dumps(res, ensure_ascii=False))
        return 0 if res.get("ok") else 1
    if cmd == "init-config":
        dst = cfg_path or get_config_path()
        src = resource_path("config.example.json")
        if os.path.exists(dst):
            print("Config already exists: {}".format(dst))
            return 0
        os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
        shutil.copyfile(src, dst)
        os.chmod(dst, 0o600)
        print("Created config: {}".format(dst))
        return 0
    if cmd == "scan":
        d = MonitorDaemon(cfg)
        try:
            count = d.poll_once()
        finally:
            d.store.close()
        print("Scanned {} AI CLI pane(s).".format(count))
        return 0
    if cmd in ("dashboard", "tui"):
        return run_dashboard(cfg_path)
    if cmd == "badge":
        res = _exec_command(cfg, "status", {})
        print(_format_badge(res.get("counts") or {}, plain=args.plain))
        return 0
    if cmd == "web-passwd":
        import getpass
        import stat
        from .web import hash_password

        dst = cfg_path or get_config_path()
        user_cfg: Dict[str, Any] = {}
        if os.path.isfile(dst):
            with open(dst, "r", encoding="utf-8") as f:
                user_cfg = json.load(f)
        else:
            src = resource_path("config.example.json")
            if os.path.isfile(src):
                with open(src, "r", encoding="utf-8") as f:
                    user_cfg = json.load(f)

        pw = args.password
        if not pw and not args.disable:
            pw = getpass.getpass("New password for '{}': ".format(args.username))
            pw2 = getpass.getpass("Confirm password: ")
            if pw != pw2:
                print("Error: passwords do not match", file=sys.stderr)
                return 1
        if not args.disable and len(pw) < 6:
            print("Error: password must be at least 6 characters", file=sys.stderr)
            return 1

        web_cfg = user_cfg.setdefault("web", {})
        web_cfg["enabled"] = not args.disable
        web_cfg["host"] = args.host
        web_cfg["port"] = int(args.port)
        web_cfg["username"] = args.username
        if not args.disable:
            web_cfg["password_hash"] = hash_password(pw)
        web_cfg.setdefault("session_ttl_sec", 604800)

        with open(dst, "w", encoding="utf-8") as f:
            json.dump(user_cfg, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.chmod(dst, stat.S_IRUSR | stat.S_IWUSR)
        print(
            json.dumps(
                {
                    "ok": True,
                    "config_path": dst,
                    "web_enabled": web_cfg["enabled"],
                    "host": web_cfg["host"],
                    "port": web_cfg["port"],
                    "username": web_cfg["username"],
                },
                ensure_ascii=False,
            )
        )
        return 0
    if cmd == "status":
        running = is_daemon_running()
        res = _exec_command(cfg, "status", {})
        web_cfg = cfg.get("web") or {}
        out = {
            "daemon_running": running,
            "pid": read_pid() if running else None,
            "web": {
                "enabled": bool(web_cfg.get("enabled")),
                "host": web_cfg.get("host"),
                "port": web_cfg.get("port"),
                "username": web_cfg.get("username"),
            },
            "counts": res.get("counts") or {},
            "pending_queue": res.get("pending_queue", 0),
            "mutes": res.get("mutes") or [],
            "config_path": get_config_path(),
        }
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 0
    if cmd in ("list", "ls"):
        res = _exec_command(cfg, "list", {"include_dead": args.all})
        if args.json:
            print(json.dumps(res, ensure_ascii=False, indent=2))
        else:
            _print_panes_table(res.get("panes") or [])
        return 0
    if cmd == "tail":
        res = _exec_command(cfg, "tail", {"target": args.target, "lines": args.lines})
        if not res.get("ok"):
            print("Error: {}".format(res.get("error")), file=sys.stderr)
            return 1
        print(res.get("text", ""))
        return 0
    if cmd == "send":
        res = _exec_command(
            cfg,
            "send",
            {
                "target": args.target,
                "text": args.text,
                "force": args.force,
                "queue": args.queue,
                "enter": not args.no_enter,
            },
        )
        print(res.get("message") if res.get("ok") else "Error: {}".format(res.get("error")))
        return 0 if res.get("ok") else 1
    if cmd == "approve":
        res = _exec_command(cfg, "approve", {"target": args.target, "decision": args.decision})
        print(res.get("message") if res.get("ok") else "Error: {}".format(res.get("error")))
        return 0 if res.get("ok") else 1
    if cmd == "cancel":
        res = _exec_command(cfg, "cancel", {"target": args.target})
        print(res.get("message") if res.get("ok") else "Error: {}".format(res.get("error")))
        return 0 if res.get("ok") else 1
    if cmd == "mute":
        res = _exec_command(cfg, "mute", {"target": args.target, "duration": args.duration})
        print(res.get("message") if res.get("ok") else "Error: {}".format(res.get("error")))
        return 0 if res.get("ok") else 1
    if cmd == "unmute":
        res = _exec_command(cfg, "unmute", {"target": args.target})
        print(res.get("message") if res.get("ok") else "Error: {}".format(res.get("error")))
        return 0 if res.get("ok") else 1
    if cmd == "queue":
        res = _exec_command(cfg, "queue", {})
        print(json.dumps(res.get("items") or [], ensure_ascii=False, indent=2))
        return 0
    if cmd == "events":
        res = _exec_command(cfg, "events", {"limit": args.limit})
        if args.json:
            print(json.dumps(res.get("events") or [], ensure_ascii=False, indent=2))
        else:
            for ev in res.get("events") or []:
                ts_str = time.strftime("%H:%M:%S", time.localtime(float(ev.get("ts") or 0)))
                print(
                    "{} [{}] {} ({}) {}->{}  {}".format(
                        ts_str,
                        ev.get("kind", ""),
                        ev.get("session", ""),
                        ev.get("tool", ""),
                        ev.get("old_status", ""),
                        ev.get("new_status", ""),
                        str(ev.get("message", "")).replace("\n", " ")[:70],
                    )
                )
        return 0
    if cmd == "hook":
        raw_payload = args.payload
        if not raw_payload and not sys.stdin.isatty():
            try:
                raw_payload = sys.stdin.read()
            except OSError:
                raw_payload = ""
        payload: Dict[str, Any] = {}
        if raw_payload.strip():
            try:
                parsed = json.loads(raw_payload)
                if isinstance(parsed, dict):
                    payload = parsed
            except ValueError:
                payload = {"message": raw_payload[:500]}
        pane_id = args.pane or os.environ.get("TMUX_PANE", "")
        session = args.session or tmux_ctl.current_client_session()
        _exec_command(
            cfg,
            "hook",
            {
                "tool": args.tool,
                "event": args.event,
                "pane_id": pane_id,
                "session": session,
                "payload": payload,
            },
            source="hook",
        )
        return 0

    if cmd == "a2a":
        import urllib.parse

        hub_url, token = hub_credentials(args, cfg)
        if not token:
            print("Error: missing agent token (pass --token or set AI_PANEL_TOKEN)", file=sys.stderr)
            return 1
        ac = args.a2a_cmd or "list"
        if ac in ("list", "ls"):
            qs = urllib.parse.urlencode({"node": getattr(args, "node", "all"), "include_all": "1" if getattr(args, "all", False) else "0"})
            res = a2a.a2a_http_call(hub_url, token, "GET", "/api/a2a/agents?" + qs, timeout=15.0)
            if not res.get("ok"):
                print("Error: {}".format(res.get("error")), file=sys.stderr)
                return 1
            if getattr(args, "json", False):
                print(json.dumps(res, ensure_ascii=False, indent=2))
                return 0
            print(pad_width("CALL_REF", 28) + " " + pad_width("TOOL", 8) + " " + pad_width("STATUS", 13) + " " + pad_width("PANE", 6) + " CWD")
            print("-" * 88)
            for ag in res.get("agents") or []:
                print(
                    pad_width(str(ag.get("call_ref", "")), 28) + " "
                    + pad_width(str(ag.get("tool", "")), 8) + " "
                    + pad_width(str(ag.get("status", "")), 13) + " "
                    + pad_width(str(ag.get("pane_id", "")), 6) + " "
                    + str(ag.get("cwd", ""))[:40]
                )
            return 0
        if ac == "status":
            node_v, targ_v = a2a.parse_target_spec(args.target, default_node=args.node)
            qs = urllib.parse.urlencode({"node": node_v, "target": targ_v})
            res = a2a.a2a_http_call(hub_url, token, "GET", "/api/a2a/status?" + qs, timeout=15.0)
            print(json.dumps(res, ensure_ascii=False, indent=2))
            return 0 if res.get("ok") else 1
        if ac == "tail":
            node_v, targ_v = a2a.parse_target_spec(args.target, default_node=args.node)
            qs = urllib.parse.urlencode({"node": node_v, "target": targ_v, "lines": str(args.lines)})
            res = a2a.a2a_http_call(hub_url, token, "GET", "/api/a2a/tail?" + qs, timeout=20.0)
            if not res.get("ok"):
                print("Error: {}".format(res.get("error")), file=sys.stderr)
                return 1
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            else:
                print(res.get("text", ""))
            return 0
        if ac == "send":
            node_v, targ_v = a2a.parse_target_spec(args.target, default_node=args.node)
            res = a2a.a2a_http_call(
                hub_url, token, "POST", "/api/a2a/send",
                {"node": node_v, "target": targ_v, "text": args.text, "from": args.caller, "tag_sender": not args.raw, "queue": args.queue},
                timeout=25.0,
            )
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            elif res.get("queued"):
                print("Queued #{}".format(res["queue_id"]))
            elif res.get("ok"):
                print("Sent to {}::{} ({})".format(res.get("node_id"), res.get("session"), res.get("tool")))
            else:
                print("Error: {}".format(res.get("error")), file=sys.stderr)
            return 0 if res.get("ok") else 1
        if ac == "ask":
            node_v, targ_v = a2a.parse_target_spec(args.target, default_node=args.node)
            res = a2a.a2a_http_call(
                hub_url, token, "POST", "/api/a2a/ask",
                {"node": node_v, "target": targ_v, "text": args.text, "from": args.caller, "tag_sender": not args.raw, "timeout_sec": args.timeout},
                timeout=max(30.0, float(args.timeout) + 15.0),
            )
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            elif res.get("ok"):
                print(res.get("reply", ""))
            else:
                print("Error: {}".format(res.get("error")), file=sys.stderr)
            if res.get("timed_out"):
                return 124
            if res.get("waiting_approval"):
                return 2
            return 0 if res.get("ok") and res.get("status") not in ("error", "exited") else 1
        if ac == "spawn":
            res = a2a.a2a_http_call(
                hub_url, token, "POST", "/api/a2a/spawn",
                {"node": args.node, "name": args.name, "tool": args.tool, "cwd": args.cwd, "from": args.caller},
                timeout=25.0,
            )
            print(json.dumps(res, ensure_ascii=False, indent=2))
            return 0 if res.get("ok") else 1
        p_a2a.print_help()
        return 1

    if cmd == "memory":
        import urllib.parse
        from . import memory as _mem_mod
        from .config import get_db_path
        from .store import StateStore

        mc = args.mem_cmd or "list"
        if mc == "doctor":
            mem_cfg = cfg.get("memory") if isinstance(cfg.get("memory"), dict) else {}
            rep = _mem_mod.doctor_report(
                db_path=get_db_path(),
                project_aliases=mem_cfg.get("project_aliases") if isinstance(mem_cfg.get("project_aliases"), dict) else {},
                min_version=updater.get_local_version(),
            )
            if args.json:
                print(json.dumps(rep, ensure_ascii=False, indent=2))
            else:
                print("MuxDesk Memory Doctor (min_version=v{})".format(rep["min_version"]))
                for g in rep["guides"]:
                    print("  [{}] {} ({}) - {}".format(g["status"], g["tool"], g["path"], g["note"]))
                print("  DB: exists={} size={}B".format(rep["db"]["exists"], rep["db"]["size_bytes"]))
                print("  Snapshot: exists={} age={}s".format(rep["snapshot"]["exists"], rep["snapshot"]["age_sec"]))
                print("  Project aliases: {}".format(len(rep["project_aliases"])))
            return 0

        if mc == "audit":
            db_p = get_db_path()
            if not os.path.isfile(db_p):
                print("Error: state.db not found at {}".format(db_p), file=sys.stderr)
                return 1
            st_obj = StateStore(db_p)
            try:
                ms = _mem_mod.MemoryService(st_obj)
                u_name = str((cfg.get("web") or {}).get("username") or "admin").strip() or "admin"
                rep = ms.audit(u_name)
            finally:
                st_obj.close()
            if args.json:
                print(json.dumps(rep, ensure_ascii=False, indent=2))
            else:
                print("Audit: high_hit_risk={} stale={} quarantined={} duplicates={} cold={} unmatched_projects={}".format(
                    len(rep.get("high_hit_stale_risk") or []), len(rep["stale"]), len(rep["quarantined"]), len(rep["duplicates"]), len(rep["cold"]), len(rep["unmatched_projects"])
                ))
            return 0

        if mc == "export":
            db_p = get_db_path()
            if not os.path.isfile(db_p):
                print("Error: state.db not found at {}".format(db_p), file=sys.stderr)
                return 1
            st_obj = StateStore(db_p)
            try:
                ms = _mem_mod.MemoryService(st_obj)
                u_name = str((cfg.get("web") or {}).get("username") or "admin").strip() or "admin"
                _, _, body = ms.export_memories(u_name, fmt=args.fmt, include_node=not args.no_node)
                print(body)
            finally:
                st_obj.close()
            return 0

        if mc == "scan-history":
            from . import memory_extract as _mx
            db_p = get_db_path()
            st_obj = StateStore(db_p)
            try:
                mem_cfg = cfg.get("memory") if isinstance(cfg.get("memory"), dict) else {}
                res = _mx.scan_local_session_history(
                    st_obj, days=args.days, node_id="local",
                    aliases=mem_cfg.get("project_aliases") if isinstance(mem_cfg.get("project_aliases"), dict) else {},
                    dry_run=args.dry_run,
                )
            finally:
                st_obj.close()
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            else:
                print("Scanned {} transcripts ({} indexed, dry_run={}).".format(res["scanned"], res["indexed"], res["dry_run"]))
            return 0

        if mc == "extract":
            from . import memory_extract as _mx, transcript as _tr
            cwd_v = args.cwd or os.getcwd()
            tr_res = _tr.read_transcript(args.tool, cwd_v, limit=80)
            msgs = tr_res.get("messages") or []
            if not msgs:
                print("Error: {}".format(tr_res.get("message") or "no transcript messages found"), file=sys.stderr)
                return 1
            st_obj = StateStore(get_db_path())
            try:
                ms = _mem_mod.MemoryService(st_obj)
                u_name = str((cfg.get("web") or {}).get("username") or "admin").strip() or "admin"
                code, res = _mx.distill_messages(
                    ms, u_name, msgs, cwd=cwd_v, node_id="local", tool=args.tool,
                    source_file=str(tr_res.get("source_file") or ""),
                    engine=args.engine, dry_run=args.dry_run,
                )
            finally:
                st_obj.close()
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            elif res.get("ok"):
                if args.dry_run:
                    print("Dry-run ({}): {} candidates from {} msgs.".format(res.get("engine"), len(res.get("candidates") or []), res.get("kept_msgs")))
                else:
                    print("Extracted ({}): {} created into pending, {} deduped.".format(res.get("engine"), len(res.get("created") or []), res.get("deduped")))
            else:
                print("Error: {}".format(res.get("error")), file=sys.stderr)
            return 0 if code == 200 else 1

        hub_url, token = hub_credentials(args, cfg)
        if not token:
            print("Error: missing agent token (pass --token, set AI_PANEL_TOKEN, or start Hub once)", file=sys.stderr)
            return 1

        if mc in ("list", "ls"):
            qs = urllib.parse.urlencode({
                "cwd": args.cwd or os.getcwd(),
                "node": args.node,
                "scope": args.scope,
                "limit": str(args.limit),
            })
            res = a2a.a2a_http_call(hub_url, token, "GET", "/api/memories?" + qs, timeout=15.0)
            if not res.get("ok"):
                print("Error: {}".format(res.get("error")), file=sys.stderr)
                return 1
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
                return 0
            for it in res.get("items") or []:
                print("[{}|{}] {} — {}".format(it.get("kind"), it.get("scope"), it.get("title"), str(it.get("content", ""))[:100].replace("\n", " ")))
            return 0

        if mc == "search":
            cwd_v = args.cwd or os.getcwd()
            pk_v = args.project_key
            if not pk_v and cwd_v:
                pk_cand, matched = _mem_mod.normalize_project_key(cwd=cwd_v, node_id=args.node, run_git=True)
                if matched:
                    pk_v = pk_cand
            qs = urllib.parse.urlencode({
                "q": args.query,
                "cwd": cwd_v,
                "project_key": pk_v,
                "node": args.node,
                "limit": str(args.limit),
                "record_hit": "1",
            })
            res = a2a.a2a_http_call(hub_url, token, "GET", "/api/memories?" + qs, timeout=15.0)
            if not res.get("ok"):
                print("Error: {}".format(res.get("error")), file=sys.stderr)
                return 1
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
                return 0
            if args.prompt:
                print(res.get("context_block") or "")
                return 0
            if not res.get("project_matched"):
                print("# project=unmatched (searching global+node only)", file=sys.stderr)
            for it in res.get("items") or []:
                print("({:.2f}) [{}|{}] {}: {}".format(
                    float(it.get("score") or 0.0), it.get("kind"), it.get("scope"), it.get("title"), str(it.get("content", "")).replace("\n", " ")[:140]
                ))
            return 0

        if mc == "add":
            cwd_v = args.cwd or os.getcwd()
            sk_v = args.scope_key
            if args.scope == "project" and not sk_v and cwd_v:
                pk_cand, _ = _mem_mod.normalize_project_key(cwd=cwd_v, node_id=args.node, run_git=True)
                sk_v = pk_cand
            payload = {
                "title": args.title,
                "content": args.content,
                "scope": args.scope,
                "scope_key": sk_v,
                "kind": args.kind,
                "tags": args.tags,
                "cwd": cwd_v,
                "node_id": args.node,
                "tool": args.tool,
                "run_git": False,
            }
            res = a2a.a2a_http_call(hub_url, token, "POST", "/api/memories", payload, timeout=15.0)
            if args.json:
                print(json.dumps(res, ensure_ascii=False, indent=2))
            elif res.get("ok"):
                if res.get("suppressed"):
                    print("Skipped (marked do-not-reingest).")
                elif res.get("deduped"):
                    print("Deduped (already exists).")
                elif (res.get("item") or {}).get("status") == "active":
                    print("Saved and activated memory (id={}).".format((res.get("item") or {}).get("id", "")))
                else:
                    print("Submitted memory candidate (pending review).")
            else:
                print("Error: {}".format(res.get("error")), file=sys.stderr)
            return 0 if res.get("ok") else 1

        if mc == "mcp":
            from . import memory_mcp as _mmcp
            default_cwd = args.cwd or os.getcwd()

            def _mcp_search(a_obj):
                cv = str(a_obj.get("cwd") or default_cwd)
                pk_v, m_f = _mem_mod.normalize_project_key(cwd=cv, node_id=args.node, run_git=True)
                qs = urllib.parse.urlencode({
                    "q": str(a_obj.get("query") or ""),
                    "project_key": pk_v if m_f else "",
                    "node": args.node,
                    "limit": str(max(1, min(int(a_obj.get("limit") or 5), 10))),
                    "mode": str(a_obj.get("mode") or "auto"),
                    "record_hit": "1",
                })
                return a2a.a2a_http_call(hub_url, token, "GET", "/api/memories?" + qs, timeout=15.0)

            def _mcp_get(a_obj):
                raw_ids = a_obj.get("ids") if isinstance(a_obj.get("ids"), list) else []
                qs = urllib.parse.urlencode({"ids": ",".join(str(x).strip() for x in raw_ids if str(x).strip()), "node": args.node})
                return a2a.a2a_http_call(hub_url, token, "GET", "/api/memories/get?" + qs, timeout=15.0)

            def _mcp_flag_stale(a_obj):
                return a2a.a2a_http_call(
                    hub_url, token, "POST", "/api/memories/flag_stale",
                    {"id": str(a_obj.get("id") or ""), "reason": str(a_obj.get("reason") or ""), "node_id": args.node, "tool": "mcp"},
                    timeout=15.0,
                )

            def _mcp_propose(a_obj):
                cv = str(a_obj.get("cwd") or default_cwd)
                pk_v, m_f = _mem_mod.normalize_project_key(cwd=cv, node_id=args.node, run_git=True)
                sc_in = str(a_obj.get("scope") or "project")
                sc = sc_in if (sc_in != "project" or m_f) else "node"
                sk = "" if sc == "global" else (pk_v if pk_v else args.node)
                return a2a.a2a_http_call(
                    hub_url, token, "POST", "/api/memories",
                    {
                        "title": str(a_obj.get("title") or ""),
                        "content": str(a_obj.get("content") or ""),
                        "scope": sc, "scope_key": sk,
                        "kind": str(a_obj.get("kind") or "gotcha"),
                        "tags": str(a_obj.get("tags") or ""),
                        "cwd": cv,
                        "evidence": str(a_obj.get("evidence") or ""),
                        "valid_when": str(a_obj.get("valid_when") or ""),
                        "replaces_id": str(a_obj.get("replaces_id") or ""),
                        "node_id": args.node, "tool": "mcp", "run_git": False,
                    },
                    timeout=15.0,
                )

            return _mmcp.serve_mcp_stdio(
                _mcp_search, _mcp_propose,
                version=updater.get_local_version(),
                get_fn=_mcp_get,
                flag_stale_fn=_mcp_flag_stale,
            )

        p_mem.print_help()
        return 1

    parser.print_help()
    return 1


if __name__ == "__main__":
    sys.exit(main())
