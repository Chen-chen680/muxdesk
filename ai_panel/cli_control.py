"""Model discovery, switching, and /status + /usage inspector for Claude, Codex, and agy.

Never reads private keys, OAuth tokens, cookies, or apiKeyHelper secrets.
"""

import glob
import json
import os
import re
from typing import Any, Dict, List, Optional, Tuple

from . import transcript

_MODEL_ID_RE = re.compile(r"^[A-Za-z0-9_.\-/: ]{1,80}$")
_ALLOWED_EFFORTS = ("low", "medium", "high", "xhigh", "max", "ultra", "persistent")

QUICK_NATIVE_COMMANDS: Dict[str, List[Dict[str, str]]] = {
    "claude": [
        {"cmd": "/status", "desc": "查看会话状态"},
        {"cmd": "/usage", "desc": "查看用量"},
        {"cmd": "/cost", "desc": "查看 Token / 费用"},
        {"cmd": "/effort", "desc": "调整推理强度"},
        {"cmd": "/context", "desc": "查看上下文占用"},
        {"cmd": "/compact", "desc": "压缩上下文"},
        {"cmd": "/mcp", "desc": "查看 MCP 服务"},
        {"cmd": "/memory", "desc": "查看记忆"},
        {"cmd": "/diff", "desc": "查看改动"},
    ],
    "codex": [
        {"cmd": "/status", "desc": "查看会话与限额"},
        {"cmd": "/usage", "desc": "查看用量"},
        {"cmd": "/compact", "desc": "压缩上下文"},
        {"cmd": "/approvals", "desc": "调整审批模式"},
        {"cmd": "/mcp", "desc": "查看 MCP 工具"},
        {"cmd": "/skills", "desc": "查看 Skills"},
        {"cmd": "/diff", "desc": "查看 diff"},
    ],
    "agy": [
        {"cmd": "/status", "desc": "查看状态"},
        {"cmd": "/compact", "desc": "压缩上下文"},
        {"cmd": "/plan", "desc": "分步规划"},
        {"cmd": "/goal", "desc": "目标模式"},
        {"cmd": "/artifact", "desc": "查看产物"},
        {"cmd": "/help", "desc": "查看帮助"},
    ],
    "agent": [
        {"cmd": "/compact", "desc": "压缩上下文"},
        {"cmd": "/help", "desc": "查看帮助"},
    ],
}


def _safe_load_json(path: str) -> Any:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _read_codex_rollout_stats(cwd: str) -> Dict[str, Any]:
    fp = transcript._find_codex_rollout(cwd)
    if not fp:
        return {}
    model = ""
    effort = ""
    last_tokens: Dict[str, int] = {}
    total_tokens: Dict[str, int] = {}
    ctx_window = 0
    ctx_used = 0
    last_ts = ""
    for ln in transcript._read_jsonl_tail_lines(fp, max_bytes=2 * 1024 * 1024):
        if not ln.strip():
            continue
        try:
            o = json.loads(ln)
        except ValueError:
            continue
        ot = o.get("type")
        p = o.get("payload") if isinstance(o.get("payload"), dict) else {}
        if ot == "turn_context":
            if p.get("model"):
                model = str(p["model"]).strip()
            if p.get("effort"):
                effort = str(p["effort"]).strip()
        elif ot == "event_msg" and p.get("type") == "token_count":
            if o.get("timestamp"):
                last_ts = str(o["timestamp"])
            info = p.get("info") if isinstance(p.get("info"), dict) else {}
            if info.get("model_context_window"):
                try:
                    ctx_window = int(info["model_context_window"])
                except (TypeError, ValueError):
                    pass
            lu = info.get("last_token_usage") if isinstance(info.get("last_token_usage"), dict) else {}
            if lu:
                last_tokens = {
                    "input": int(lu.get("input_tokens") or 0),
                    "output": int(lu.get("output_tokens") or 0),
                    "cache": int(lu.get("cached_input_tokens") or 0),
                    "reasoning": int(lu.get("reasoning_output_tokens") or 0),
                    "total": int(lu.get("total_tokens") or 0),
                }
                ctx_used = last_tokens["total"] or (last_tokens["input"] + last_tokens["output"])
            tu = info.get("total_token_usage") if isinstance(info.get("total_token_usage"), dict) else {}
            if tu:
                total_tokens = {
                    "input": int(tu.get("input_tokens") or 0),
                    "output": int(tu.get("output_tokens") or 0),
                    "cache": int(tu.get("cached_input_tokens") or 0),
                    "reasoning": int(tu.get("reasoning_output_tokens") or 0),
                    "total": int(tu.get("total_tokens") or 0),
                }
    pct = round(100.0 * ctx_used / ctx_window, 1) if (ctx_window > 0 and ctx_used > 0) else 0.0
    return {
        "source_file": os.path.basename(fp),
        "model": model,
        "effort": effort,
        "last_tokens": last_tokens,
        "total_tokens": total_tokens,
        "context_window": ctx_window,
        "context_used": ctx_used,
        "context_used_pct": min(100.0, pct),
        "last_update_at": last_ts,
    }


def _read_claude_stats(cwd: str) -> Dict[str, Any]:
    fp = transcript._find_claude_jsonl(cwd)
    if not fp:
        return {}
    model = ""
    last_tokens: Dict[str, int] = {}
    tot_in = tot_out = tot_cache = 0
    last_ts = ""
    for ln in transcript._read_jsonl_tail_lines(fp, max_bytes=2 * 1024 * 1024):
        if '"usage"' not in ln and '"model"' not in ln:
            continue
        try:
            o = json.loads(ln)
        except ValueError:
            continue
        if o.get("type") != "assistant":
            continue
        msg = o.get("message") if isinstance(o.get("message"), dict) else {}
        if msg.get("model"):
            model = str(msg["model"])
        if o.get("timestamp"):
            last_ts = str(o["timestamp"])
        usage = msg.get("usage") if isinstance(msg.get("usage"), dict) else {}
        if usage:
            ui = int(usage.get("input_tokens") or 0)
            uo = int(usage.get("output_tokens") or 0)
            uc = int(usage.get("cache_read_input_tokens") or 0)
            last_tokens = {"input": ui, "output": uo, "cache": uc, "total": ui + uo}
            tot_in += ui
            tot_out += uo
            tot_cache += uc
    return {
        "source_file": os.path.basename(fp),
        "model": model,
        "effort": "",
        "last_tokens": last_tokens,
        "total_tokens": {"input": tot_in, "output": tot_out, "cache": tot_cache, "total": tot_in + tot_out},
        "context_window": 0,
        "context_used": 0,
        "context_used_pct": 0.0,
        "last_update_at": last_ts,
    }


def _read_agy_stats(cwd: str, pane_pid: int = 0) -> Dict[str, Any]:
    fp = transcript._find_agy_transcript(cwd, pane_pid=pane_pid)
    if not fp:
        return {}
    model = ""
    last_tokens: Dict[str, int] = {}
    tot_in = tot_out = tot_cache = 0
    last_ts = ""
    for ln in transcript._read_jsonl_tail_lines(fp, max_bytes=2 * 1024 * 1024):
        if '"PLANNER_RESPONSE"' not in ln:
            continue
        try:
            o = json.loads(ln)
        except ValueError:
            continue
        if o.get("model"):
            model = str(o["model"])
        if o.get("created_at"):
            last_ts = str(o["created_at"])
        ui = int(o.get("input_tokens") or 0)
        uo = int(o.get("output_tokens") or 0)
        uc = int(o.get("cache_read_tokens") or 0)
        if ui or uo or uc:
            last_tokens = {"input": ui, "output": uo, "cache": uc, "total": ui + uo}
            tot_in += ui
            tot_out += uo
            tot_cache += uc
    conv_id = fp.split("/brain/")[1].split("/")[0] if "/brain/" in fp else os.path.basename(fp)
    return {
        "source_file": conv_id[:8] + "/transcript",
        "model": model,
        "effort": "",
        "last_tokens": last_tokens,
        "total_tokens": {"input": tot_in, "output": tot_out, "cache": tot_cache, "total": tot_in + tot_out},
        "context_window": 0,
        "context_used": 0,
        "context_used_pct": 0.0,
        "last_update_at": last_ts,
    }


def get_models_catalog(tool: str, cwd: str = "", pane_pid: int = 0) -> Dict[str, Any]:
    home = os.path.expanduser("~")
    t = (tool or "").strip().lower()
    models: List[Dict[str, Any]] = []
    seen = set()
    current_model = ""
    current_effort = ""

    def add_model(mid: str, label: str = "", desc: str = "", efforts: Optional[List[str]] = None) -> None:
        m_id = (mid or "").strip()
        if not m_id or m_id.lower() in seen:
            return
        seen.add(m_id.lower())
        models.append({
            "id": m_id,
            "label": (label or m_id).strip(),
            "desc": (desc or "").strip()[:100],
            "efforts": list(efforts or []),
        })

    if t == "codex":
        stats = _read_codex_rollout_stats(cwd)
        current_model = stats.get("model", "")
        current_effort = stats.get("effort", "")
        mc = _safe_load_json(os.path.join(home, ".codex", "models_cache.json"))
        if isinstance(mc, dict) and isinstance(mc.get("models"), list):
            for item in mc["models"]:
                if isinstance(item, dict) and item.get("slug"):
                    effs = [
                        str(e.get("effort")) if isinstance(e, dict) and e.get("effort") else str(e)
                        for e in (item.get("supported_reasoning_levels") or [])
                    ]
                    add_model(
                        str(item["slug"]),
                        str(item.get("display_name") or item["slug"]),
                        str(item.get("description") or ""),
                        effs,
                    )
        if current_model:
            add_model(current_model, current_model, "当前会话模型")
    elif t == "claude":
        stats = _read_claude_stats(cwd)
        current_model = stats.get("model", "")
        # Read ONLY non-secret model keys from ~/.claude/settings.json.
        cs = _safe_load_json(os.path.join(home, ".claude", "settings.json"))
        if isinstance(cs, dict):
            if not current_model and cs.get("model"):
                current_model = str(cs["model"])
            if cs.get("model"):
                add_model(str(cs["model"]), str(cs["model"]), "默认配置模型")
            mp = cs.get("modelPicker")
            if isinstance(mp, dict) and isinstance(mp.get("options"), list):
                for opt in mp["options"]:
                    if isinstance(opt, dict) and opt.get("model"):
                        add_model(
                            str(opt["model"]),
                            str(opt.get("label") or opt["model"]),
                            str(opt.get("description") or ""),
                        )
            env = cs.get("env")
            if isinstance(env, dict):
                for k, v in env.items():
                    if "MODEL" in str(k).upper() and isinstance(v, str) and v.strip():
                        add_model(v.strip(), v.strip(), "环境变量 " + str(k))
        for alias, desc in (("sonnet", "Claude 别名"), ("opus", "Claude 别名"), ("haiku", "Claude 别名")):
            add_model(alias, alias, desc)
        if current_model:
            add_model(current_model, current_model, "当前会话模型")
    elif t == "agy":
        stats = _read_agy_stats(cwd, pane_pid=pane_pid)
        current_model = stats.get("model", "")
        if current_model:
            add_model(current_model, current_model, "当前会话模型")
        brain_root = os.path.join(home, ".gemini", "antigravity-cli", "brain")
        if os.path.isdir(brain_root):
            fps = sorted(
                glob.glob(os.path.join(brain_root, "*", ".system_generated", "logs", "transcript.jsonl")),
                key=os.path.getmtime,
                reverse=True,
            )[:15]
            for fp in fps:
                try:
                    for ln in transcript._read_jsonl_tail_lines(fp, max_bytes=256 * 1024):
                        if '"model"' not in ln:
                            continue
                        try:
                            o = json.loads(ln)
                        except ValueError:
                            continue
                        if o.get("model"):
                            add_model(str(o["model"]), str(o["model"]), "近期使用模型")
                except OSError:
                    continue

    # Compute available reasoning effort levels for the active tool / model.
    available_efforts: List[str] = []
    effort_mode = "interactive"  # 'direct' | 'model_suffix' | 'interactive'
    if t == "claude":
        available_efforts = ["low", "medium", "high", "xhigh", "max"]
        effort_mode = "direct"
    elif t == "codex":
        for m in models:
            if current_model and m["id"].lower() == current_model.lower() and m.get("efforts"):
                available_efforts = list(m["efforts"])
                break
        if not available_efforts:
            available_efforts = ["low", "medium", "high", "xhigh", "max", "ultra"]
        effort_mode = "interactive"
    elif t == "agy":
        # Derive efforts available as model ID variants sharing the same base prefix.
        base_prefix = re.sub(r"-(?:low|medium|high|xhigh|max)$", "", current_model, flags=re.IGNORECASE)
        found_eff: List[str] = []
        if base_prefix:
            for m in models:
                mm = re.match(r"^" + re.escape(base_prefix) + r"-(low|medium|high|xhigh|max)$", m["id"], re.IGNORECASE)
                if mm:
                    lv = mm.group(1).lower()
                    if lv not in found_eff:
                        found_eff.append(lv)
        if not current_effort and current_model:
            ms = re.search(r"-(low|medium|high|xhigh|max)$", current_model, re.IGNORECASE)
            if ms:
                current_effort = ms.group(1).lower()
        available_efforts = found_eff if found_eff else ["low", "medium", "high"]
        effort_mode = "model_suffix"

    return {
        "ok": True,
        "tool": t,
        "current_model": current_model,
        "current_effort": current_effort,
        "available_efforts": available_efforts,
        "effort_mode": effort_mode,
        "models": models,
        "note": "点击模型向会话发送 /model <模型名>；Claude 支持直发 /effort <档位>，Codex 通过原生 /model 菜单切换推理强度。",
    }


def get_cli_status(
    tool: str,
    cwd: str = "",
    pane_pid: int = 0,
    pane_status: str = "",
    session: str = "",
    status_since: float = 0.0,
) -> Dict[str, Any]:
    t = (tool or "").strip().lower()
    if t == "codex":
        stats = _read_codex_rollout_stats(cwd)
    elif t == "claude":
        stats = _read_claude_stats(cwd)
    elif t == "agy":
        stats = _read_agy_stats(cwd, pane_pid=pane_pid)
    else:
        stats = {}
    return {
        "ok": True,
        "tool": t,
        "session": session,
        "pane_status": pane_status,
        "status_since": status_since,
        "cwd": cwd,
        "model": stats.get("model", ""),
        "effort": stats.get("effort", ""),
        "last_tokens": stats.get("last_tokens") or {},
        "total_tokens": stats.get("total_tokens") or {},
        "context_window": int(stats.get("context_window") or 0),
        "context_used": int(stats.get("context_used") or 0),
        "context_used_pct": float(stats.get("context_used_pct") or 0.0),
        "source_file": stats.get("source_file", ""),
        "last_update_at": stats.get("last_update_at", ""),
        "quick_commands": list(QUICK_NATIVE_COMMANDS.get(t, QUICK_NATIVE_COMMANDS["agent"])),
    }


def validate_model_id(model_id: str) -> Tuple[bool, str]:
    mid = (model_id or "").strip()
    if not mid:
        return False, "请输入模型名称"
    if not _MODEL_ID_RE.match(mid):
        return False, "模型名称包含非法字符"
    return True, mid


def validate_effort(effort: str) -> Tuple[bool, str]:
    eff = (effort or "").strip().lower()
    if eff not in _ALLOWED_EFFORTS:
        return False, "不支持的 effort 档位: {}（可选: {}）".format(eff, ", ".join(_ALLOWED_EFFORTS))
    return True, eff
