"""Configuration and runtime path management for ai-panel."""

import copy
import json
import os
from typing import Any, Dict

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

DEFAULT_CONFIG: Dict[str, Any] = {
    "poll_interval_sec": 2.0,
    "idle_done_sec": 8.0,
    "stuck_timeout_sec": 900.0,
    "notify_cooldown_sec": 60.0,
    "summary_lines": 12,
    "tail_default_lines": 40,
    "capture_lines": 120,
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
    "session_aliases": {},
}


def get_runtime_dir() -> str:
    base = os.environ.get("AI_PANEL_HOME") or os.path.join(PROJECT_ROOT, "runtime")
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
