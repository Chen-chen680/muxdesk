"""Configuration and runtime path management for ai-panel."""

import copy
import glob
import json
import os
import shutil
from typing import Any, Dict, List, Optional

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def common_bin_dirs() -> List[str]:
    """Return common user/system bin dirs omitted by cron/systemd/non-login shells."""
    home = os.path.expanduser("~")
    dirs = [
        os.path.join(home, ".local", "bin"),
        os.path.join(home, ".npm-global", "bin"),
        os.path.join(home, ".cargo", "bin"),
        os.path.join(home, ".bun", "bin"),
        "/opt/homebrew/bin",
        "/usr/local/bin",
    ]
    nvm_bins = sorted(glob.glob(os.path.join(home, ".nvm", "versions", "node", "*", "bin")), reverse=True)
    dirs.extend(nvm_bins[:2])
    return dirs


def ensure_common_paths() -> None:
    """Append common tool bin dirs to PATH if they exist and are missing."""
    cur = os.environ.get("PATH", "")
    parts = [p for p in cur.split(os.pathsep) if p]
    seen = set(parts)
    changed = False
    for d in common_bin_dirs():
        if d not in seen and os.path.isdir(d):
            parts.append(d)
            seen.add(d)
            changed = True
    if changed:
        os.environ["PATH"] = os.pathsep.join(parts)


def which_tool(name: str) -> Optional[str]:
    """Resolve an executable across current PATH and common user/system bin dirs."""
    raw = os.path.expanduser((name or "").strip())
    if not raw:
        return None
    found = shutil.which(raw)
    if found:
        return found
    extra = os.pathsep.join([d for d in common_bin_dirs() if os.path.isdir(d)])
    if extra:
        cur = os.environ.get("PATH", "")
        search_path = (cur + os.pathsep + extra) if cur else extra
        return shutil.which(raw, path=search_path)
    return None

DEFAULT_CONFIG: Dict[str, Any] = {
    "poll_interval_sec": 2.0,
    "idle_done_sec": 8.0,
    "stuck_timeout_sec": 900.0,
    "notify_cooldown_sec": 60.0,
    "summary_lines": 12,
    "tail_default_lines": 40,
    "capture_lines": 120,
    "capture_batch_size": 10,
    "include_plain_shells": False,
    "socket_path": "",
    "http": {
        "enabled": False,
        "host": "127.0.0.1",
        "port": 18765,
        "auth_token": "",
    },
    "web": {
        "enabled": False,
        "host": "0.0.0.0",
        "port": 8455,
        "username": "admin",
        "password_hash": "",
        "agent_token": "",
        "session_ttl_sec": 604800,
        "default_cwd": "",
    },
    "notifiers": {
        "tmux_message": {
            "enabled": True,
            "bell": False,
            "display_ms": 4000,
        },
        "webhook": {
            "enabled": False,
            "url": "",
            "format": "text",
            "at_users": [],
            "timeout_sec": 15.0,
            "use_proxy": False,
        },
        "log_file": {
            "enabled": True,
        },
    },
    "bot_openapi": {
        "enabled": False,
        "app_key": "",
        "app_secret": "",
        "verify_token": "",
        "callback_host": "127.0.0.1",
        "callback_port": 18766,
        "allowed_senders": [],
        "reply_url": "",
    },
    "safety": {
        "allow_free_text_send": True,
        "require_idle_or_waiting_for_send": False,
        "blocked_sessions": [],
    },
    "tool_launch_commands": {},
    "retention": {
        "max_events": 5000,
        "events_retention_days": 30,
        "uploads_retention_days": 14,
    },
    "quiet_hours": {
        "enabled": False,
        "start": "23:00",
        "end": "08:00",
        "allow_errors": True,
    },
    "update": {
        "repo": "Chen-chen680/muxdesk",
        "branch": "main",
    },
    "memory": {
        "require_approval": False,
        "global_require_approval": True,
        "stale_quarantine_threshold": 2,
        "stale_cooldown_sec": 60,
        "project_aliases": {},
    },
    "session_aliases": {},
}


def resource_path(*parts):
    packaged = os.path.join(os.path.dirname(__file__), "resources", *parts)
    return packaged if os.path.isfile(packaged) else os.path.join(PROJECT_ROOT, *parts)


def get_runtime_dir() -> str:
    installed = os.path.isfile(os.path.join(os.path.dirname(__file__), "resources", "config.example.json"))
    default = os.path.expanduser("~/.muxdesk") if installed else os.path.join(PROJECT_ROOT, "runtime")
    base = os.environ.get("AI_PANEL_HOME") or default
    os.makedirs(base, exist_ok=True)
    return base


def get_config_path() -> str:
    env_path = os.environ.get("AI_PANEL_CONFIG")
    if env_path:
        return env_path
    return os.path.join(get_runtime_dir(), "config.json")


def get_db_path() -> str:
    return os.path.join(get_runtime_dir(), "state.db")


def get_pid_path() -> str:
    return os.path.join(get_runtime_dir(), "daemon.pid")


def get_log_path() -> str:
    return os.path.join(get_runtime_dir(), "daemon.log")


def get_notify_log_path() -> str:
    return os.path.join(get_runtime_dir(), "notifications.jsonl")


def get_socket_path(cfg: Dict[str, Any]) -> str:
    custom = (cfg.get("socket_path") or "").strip()
    if custom:
        return custom
    return os.path.join(get_runtime_dir(), "control.sock")


def _deep_merge(base: Dict[str, Any], override: Dict[str, Any]) -> Dict[str, Any]:
    out = copy.deepcopy(base)
    for k, v in override.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def load_config(path: str = "") -> Dict[str, Any]:
    cfg_path = path or get_config_path()
    cfg = copy.deepcopy(DEFAULT_CONFIG)
    if os.path.isfile(cfg_path):
        with open(cfg_path, "r", encoding="utf-8") as f:
            user_cfg = json.load(f)
        if isinstance(user_cfg, dict):
            cfg = _deep_merge(cfg, user_cfg)

    env_webhook = os.environ.get("AI_PANEL_WEBHOOK_URL")
    if env_webhook:
        cfg["notifiers"]["webhook"]["url"] = env_webhook
        cfg["notifiers"]["webhook"]["enabled"] = True

    env_token = os.environ.get("AI_PANEL_HTTP_TOKEN")
    if env_token:
        cfg["http"]["auth_token"] = env_token

    return cfg


def save_config(cfg: Dict[str, Any], path: str = "") -> str:
    """Atomically persist config dict with 0600 permissions."""
    cfg_path = path or get_config_path()
    os.makedirs(os.path.dirname(cfg_path) or ".", exist_ok=True)
    tmp_path = cfg_path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
    try:
        os.chmod(tmp_path, 0o600)
    except OSError:
        pass
    os.replace(tmp_path, cfg_path)
    return cfg_path
