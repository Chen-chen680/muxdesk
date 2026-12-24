"""Model discovery, switching, and /status + /usage inspector for Claude, Codex, and agy.

Never reads private keys, OAuth tokens, cookies, or apiKeyHelper secrets.
"""

import glob
import json
import os
import re
import shutil
import subprocess
import time
from typing import Any, Dict, List, Optional, Tuple

from . import transcript

_AGY_MODELS_CACHE: Dict[str, Any] = {"ts": 0.0, "models": []}


def _list_agy_official_models(ttl_sec: float = 300.0) -> List[Dict[str, str]]:
    """Run `agy models` with short in-memory caching (read-only, zero secrets)."""
    now = time.time()
    if _AGY_MODELS_CACHE["models"] and (now - float(_AGY_MODELS_CACHE["ts"])) < ttl_sec:
        return list(_AGY_MODELS_CACHE["models"])
    parsed: List[Dict[str, str]] = []
    try:
        proc = subprocess.run(
            ["agy", "models"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            universal_newlines=True,
            timeout=10.0,
        )
        if proc.returncode == 0 and proc.stdout:
            for ln in proc.stdout.splitlines():
                st = ln.strip()
                if not st or st.lower().startswith("fetching ") or "\t" not in st:
                    continue
                mid, label = st.split("\t", 1)
                mid, label = mid.strip(), label.strip()
                if mid and re.match(r"^[A-Za-z0-9_.\-]+$", mid):
                    parsed.append({"id": mid, "label": label or mid})
    except (OSError, subprocess.SubprocessError):
        pass
    if parsed:
        _AGY_MODELS_CACHE["ts"] = now
        _AGY_MODELS_CACHE["models"] = parsed
    return list(_AGY_MODELS_CACHE["models"])

_MODEL_ID_RE = re.compile(r"^[A-Za-z0-9_.\-/: \u4e00-\u9fff\u3000-\u303f\uff00-\uffef]{1,80}$")
_ALLOWED_EFFORTS = ("low", "medium", "high", "xhigh", "max", "ultra", "persistent")

QUICK_NATIVE_COMMANDS: Dict[str, List[Dict[str, str]]] = {
    "claude": [
        {"cmd": "/status", "desc": "查看会话状态"},
        {"cmd": "/usage", "desc": "查看用量"},
        {"cmd": "/cost", "desc": "查看 Token / 费用"},
        {"cmd": "/context", "desc": "查看上下文占用"},
        {"cmd": "/effort", "desc": "调整推理强度"},
        {"cmd": "/compact", "desc": "压缩上下文"},
        {"cmd": "/permissions", "desc": "权限与白名单"},
        {"cmd": "/mcp", "desc": "查看 MCP 服务"},
        {"cmd": "/hooks", "desc": "查看 Hooks"},
        {"cmd": "/memory", "desc": "查看记忆"},
        {"cmd": "/agents", "desc": "子 Agent 管理"},
        {"cmd": "/tasks", "desc": "后台任务"},
        {"cmd": "/rewind", "desc": "回退检查点"},
        {"cmd": "/doctor", "desc": "健康诊断"},
        {"cmd": "/diff", "desc": "查看改动"},
    ],
    "codex": [
        {"cmd": "/status", "desc": "查看会话与限额"},
        {"cmd": "/usage", "desc": "查看用量"},
        {"cmd": "/compact", "desc": "压缩上下文"},
        {"cmd": "/approvals", "desc": "调整审批模式"},
        {"cmd": "/permissions", "desc": "沙箱与权限"},
        {"cmd": "/mcp", "desc": "查看 MCP 工具"},
        {"cmd": "/skills", "desc": "查看 Skills"},
        {"cmd": "/agents", "desc": "Agent 会话中心"},
        {"cmd": "/resume", "desc": "恢复历史会话"},
        {"cmd": "/fork", "desc": "分叉会话"},
        {"cmd": "/review", "desc": "代码审查"},
        {"cmd": "/doctor", "desc": "健康诊断"},
        {"cmd": "/diff", "desc": "查看 diff"},
    ],
    "agy": [
        {"cmd": "/status", "desc": "查看状态"},
        {"cmd": "/context", "desc": "上下文与压缩阈值"},
        {"cmd": "/quota", "desc": "终端查看实时额度"},
        {"cmd": "/credits", "desc": "积分状态"},
        {"cmd": "/artifact", "desc": "浏览产物"},
        {"cmd": "/config", "desc": "设置菜单"},
        {"cmd": "/permissions", "desc": "权限规则"},
        {"cmd": "/mcp", "desc": "MCP 服务"},
        {"cmd": "/hooks", "desc": "Hooks"},
        {"cmd": "/tasks", "desc": "后台任务"},
        {"cmd": "/rewind", "desc": "回退编辑"},
        {"cmd": "/worktrees", "desc": "Git worktrees"},
        {"cmd": "/compact", "desc": "压缩上下文"},
        {"cmd": "/diff", "desc": "查看改动"},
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


def _build_codex_quotas(rate_limits: Any) -> List[Dict[str, Any]]:
    if not isinstance(rate_limits, dict):
        return []
    out: List[Dict[str, Any]] = []
    plan = str(rate_limits.get("plan_type") or "").strip()
    for slot in ("primary", "secondary"):
        b = rate_limits.get(slot)
        if not isinstance(b, dict) or b.get("used_percent") is None:
            continue
        try:
            used_pct = round(float(b["used_percent"]), 1)
        except (TypeError, ValueError):
            continue
        win_min = int(b.get("window_minutes") or 0)
        if win_min >= 9000:
            label = "周额度"
        elif win_min == 300:
            label = "5h 额度"
        elif win_min >= 1440:
            label = "{}d 额度".format(max(1, win_min // 1440))
        elif win_min > 0:
            label = "{}m 额度".format(win_min)
        else:
            label = "额度" if slot == "primary" else "备用额度"
        resets_at = int(b.get("resets_at") or 0)
        out.append({
            "label": label,
            "used_pct": max(0.0, min(100.0, used_pct)),
            "remain_pct": max(0.0, round(100.0 - used_pct, 1)),
            "window_minutes": win_min,
            "resets_at": resets_at,
            "plan_type": plan,
            "detail": "",
        })
    return out


def _find_latest_codex_rate_limits() -> Any:
    home = os.path.expanduser("~")
    fps = sorted(
        glob.glob(os.path.join(home, ".codex", "sessions", "*", "*", "*", "*.jsonl")),
        key=os.path.getmtime,
        reverse=True,
    )[:6]
    for fp in fps:
        for ln in reversed(transcript._read_jsonl_tail_lines(fp, max_bytes=512 * 1024)):
            if '"rate_limits"' not in ln:
                continue
            try:
                o = json.loads(ln)
            except ValueError:
                continue
            rl = (o.get("payload") or {}).get("rate_limits") if isinstance(o.get("payload"), dict) else None
            if isinstance(rl, dict) and (isinstance(rl.get("primary"), dict) or isinstance(rl.get("secondary"), dict)):
                return rl
    return None


def parse_live_pane_quota(raw_output: str) -> Dict[str, Any]:
    """Extract quota & live context bars from CLI footer lines (never extracts usernames/secrets)."""
    out: Dict[str, Any] = {"quotas": [], "context_used_pct": 0.0, "context_detail": ""}
    if not raw_output:
        return out
    from .sanitizer import strip_ansi
    text = strip_ansi(raw_output)
    # Pattern 1: "额度：¥2464.3/4000 ... 61.6%" or "Quota: $12.3/100 12.3%"
    m_q = re.search(
        r"(?:额度|quota|budget)\s*[:：]\s*([¥$€]?\s*[\d.,]+)\s*/\s*([¥$€]?\s*[\d.,]+)(?:[^|\n]{0,40}?(\d+(?:\.\d+)?)\s*%)?",
        text,
        re.IGNORECASE,
    )
    if m_q:
        used_s, total_s, pct_s = m_q.group(1).replace(" ", ""), m_q.group(2).replace(" ", ""), m_q.group(3)
        pct = 0.0
        if pct_s:
            try:
                pct = float(pct_s)
            except ValueError:
                pct = 0.0
        else:
            try:
                u = float(re.sub(r"[^0-9.]", "", used_s))
                tot = float(re.sub(r"[^0-9.]", "", total_s))
                if tot > 0:
                    pct = round(100.0 * u / tot, 1)
            except ValueError:
                pass
        out["quotas"].append({
            "label": "当前额度",
            "used_pct": max(0.0, min(100.0, round(pct, 1))),
            "remain_pct": max(0.0, round(100.0 - pct, 1)),
            "window_minutes": 0,
            "resets_at": 0,
            "plan_type": "",
            "detail": "{} / {}".format(used_s, total_s),
        })
    # Pattern 2: "Weekly limit: [...] 42%" / "周额度 ... 42%"
    for m_w in re.finditer(r"(weekly\s+limit|周额度|5h\s+limit|5\s*小时额度)[^|\n]{0,40}?(\d+(?:\.\d+)?)\s*%", text, re.IGNORECASE):
        raw_lbl = m_w.group(1).lower()
        lbl = "周额度" if ("week" in raw_lbl or "周" in raw_lbl) else "5h 额度"
        try:
            pct = float(m_w.group(2))
        except ValueError:
            continue
        if not any(q["label"] == lbl for q in out["quotas"]):
            out["quotas"].append({
                "label": lbl,
                "used_pct": max(0.0, min(100.0, round(pct, 1))),
                "remain_pct": max(0.0, round(100.0 - pct, 1)),
                "window_minutes": 10080 if lbl == "周额度" else 300,
                "resets_at": 0,
                "plan_type": "",
                "detail": "",
            })
    # Context bar: "上下文：286.9k/200k↓ 100.0%"
    m_c = re.search(
        r"(?:上下文|context)\s*[:：]\s*([\d.]+[kKmM]?)\s*/\s*([\d.]+[kKmM]?)[^|\n]{0,16}?(\d+(?:\.\d+)?)\s*%",
        text,
        re.IGNORECASE,
    )
    if m_c:
        try:
            out["context_used_pct"] = min(100.0, round(float(m_c.group(3)), 1))
            out["context_detail"] = "{} / {}".format(m_c.group(1), m_c.group(2))
        except ValueError:
            pass
    return out


def _read_codex_rollout_stats(cwd: str) -> Dict[str, Any]:
    fp = transcript._find_codex_rollout(cwd)
    if not fp:
        return {"quotas": _build_codex_quotas(_find_latest_codex_rate_limits())}
    model = ""
    effort = ""
    last_tokens: Dict[str, int] = {}
    total_tokens: Dict[str, int] = {}
    ctx_window = 0
    ctx_used = 0
    last_ts = ""
    rate_limits: Any = None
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
            if isinstance(p.get("rate_limits"), dict):
                rate_limits = p["rate_limits"]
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
    if not rate_limits:
        rate_limits = _find_latest_codex_rate_limits()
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
        "quotas": _build_codex_quotas(rate_limits),
    }


def _is_real_model_name(m: Any) -> bool:
    s = str(m or "").strip()
    return bool(s and not s.startswith("<") and s.lower() not in ("unknown", "none", "null"))


def parse_live_pane_model(raw_output: str) -> str:
    """Extract live model name from CLI footer line (e.g. '模型：Opus 5.5 (5.0x)')."""
    if not raw_output:
        return ""
    from .sanitizer import strip_ansi
    text = strip_ansi(raw_output)
    m = re.search(r"(?:模型|model)\s*[:：]\s*([^|\n(（]{1,64})", text, re.IGNORECASE)
    if m:
        cand = m.group(1).strip()
        if _is_real_model_name(cand):
            return cand
    return ""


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
        if _is_real_model_name(msg.get("model")):
            model = str(msg["model"]).strip()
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


_AGY_WEEKLY_CACHE: Dict[str, Any] = {"ts": 0.0, "data": None}


def _read_agy_weekly_tokens(ttl_sec: float = 60.0) -> Optional[Dict[str, Any]]:
    """Aggregate rolling 7-day local Token usage across agy transcripts (zero secrets/OAuth)."""
    now = time.time()
    if _AGY_WEEKLY_CACHE["data"] is not None and (now - float(_AGY_WEEKLY_CACHE["ts"])) < ttl_sec:
        return _AGY_WEEKLY_CACHE["data"]
    import calendar
    cutoff = now - 7 * 86400
    brain_root = os.path.expanduser("~/.gemini/antigravity-cli/brain")
    if not os.path.isdir(brain_root):
        return None
    tot_in = tot_out = tot_cache = turns = sessions = 0
    by_model: Dict[str, int] = {}
    fps = glob.glob(os.path.join(brain_root, "*", ".system_generated", "logs", "transcript.jsonl"))
    for fp in fps:
        try:
            if os.path.getmtime(fp) < cutoff:
                continue
        except OSError:
            continue
        sess_hit = False
        for ln in transcript._read_jsonl_tail_lines(fp, max_bytes=4 * 1024 * 1024):
            if '"PLANNER_RESPONSE"' not in ln:
                continue
            try:
                o = json.loads(ln)
            except ValueError:
                continue
            raw_ts = str(o.get("created_at") or "").strip()
            if raw_ts:
                mts = re.match(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})", raw_ts)
                if mts:
                    ts = float(calendar.timegm(tuple(int(x) for x in mts.groups()) + (0, 0, 0)))
                    if ts < cutoff:
                        continue
            ui = int(o.get("input_tokens") or 0)
            uo = int(o.get("output_tokens") or 0)
            uc = int(o.get("cache_read_tokens") or 0)
            if not (ui or uo or uc):
                continue
            sess_hit = True
            turns += 1
            tot_in += ui
            tot_out += uo
            tot_cache += uc
            m_name = str(o.get("model") or "unknown").strip()
            if _is_real_model_name(m_name):
                by_model[m_name] = by_model.get(m_name, 0) + ui + uo
        if sess_hit:
            sessions += 1
    top_models = [
        {"model": k, "tokens": v}
        for k, v in sorted(by_model.items(), key=lambda x: x[1], reverse=True)[:5]
    ]
    data: Dict[str, Any] = {
        "days": 7,
        "input": tot_in,
        "output": tot_out,
        "cache": tot_cache,
        "total": tot_in + tot_out,
        "turns": turns,
        "sessions": sessions,
        "by_model": top_models,
    }
    _AGY_WEEKLY_CACHE["ts"] = now
    _AGY_WEEKLY_CACHE["data"] = data
    return data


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


def get_models_catalog(tool: str, cwd: str = "", pane_pid: int = 0, pane_tail: str = "") -> Dict[str, Any]:
    home = os.path.expanduser("~")
    t = (tool or "").strip().lower()
    models: List[Dict[str, Any]] = []
    seen = set()
    current_model = ""
    current_effort = ""

    def add_model(mid: str, label: str = "", desc: str = "", efforts: Optional[List[str]] = None) -> None:
        m_id = (mid or "").strip()
        if not _is_real_model_name(m_id) or m_id.lower() in seen:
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
    elif t in ("claude", "ducc"):
        t = "claude"
        stats = _read_claude_stats(cwd)
        current_model = stats.get("model", "")
        # Collect ONLY non-secret model keys from ~/.claude/settings*.json, active --settings argv,
        # and active CLI wrapper session settings files (never reads apiKeyHelper/tokens/secrets).
        settings_candidates: List[Tuple[str, str]] = []
        seen_paths = set()

        def _push_cfg(fp_c: str, tag: str) -> None:
            if not fp_c or not os.path.isfile(fp_c):
                return
            rp_c = os.path.realpath(fp_c)
            if rp_c in seen_paths:
                return
            seen_paths.add(rp_c)
            settings_candidates.append((rp_c, tag))

        # 1. Active process --settings <path> (highest fidelity for wrapped sessions)
        if pane_pid and pane_pid > 0:
            try:
                from . import tmux_ctl
                procs_m, children_m = tmux_ctl.list_process_tree()
                for _dpid, _dcomm, dargs in tmux_ctl.get_descendants(pane_pid, procs_m, children_m):
                    ms = re.search(r"--settings(?:=|\s+)([^\s'\"]+|'[^']+'|\"[^\"]+\")", dargs or "")
                    if ms:
                        sp = ms.group(1).strip("'\"")
                        _push_cfg(os.path.expanduser(sp), "当前会话配置")
            except Exception:
                pass
        # 2. Wrapper binary sibling .settings.session.*.json (discovers full wrapper model catalog portably)
        for wrapper_cmd in ("ducc", "claude"):
            wp = shutil.which(wrapper_cmd)
            if wp:
                wroot = os.path.dirname(os.path.dirname(os.path.realpath(wp)))
                sess_cfgs = sorted(
                    glob.glob(os.path.join(wroot, ".settings.session.*.json"))
                    + glob.glob(os.path.join(wroot, "settings*.json")),
                    key=lambda fp: os.path.getmtime(fp) if os.path.exists(fp) else 0.0,
                    reverse=True,
                )[:8]
                for scfp in sess_cfgs:
                    _push_cfg(scfp, "包装器会话模型")
        # 3. Standard ~/.claude/settings.json
        _push_cfg(os.path.join(home, ".claude", "settings.json"), "默认配置模型")

        for cfg_fp, cfg_tag in settings_candidates:
            cs = _safe_load_json(cfg_fp)
            if not isinstance(cs, dict):
                continue
            if not current_model and cs.get("model"):
                current_model = str(cs["model"])
            if cs.get("model"):
                add_model(str(cs["model"]), str(cs["model"]), cfg_tag)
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
        if not current_model and pane_tail:
            current_model = parse_live_pane_model(pane_tail)
        if current_model:
            add_model(current_model, current_model, "当前会话模型")
        # Scan recent project JSONL files for any previously used real models.
        for fp in sorted(glob.glob(os.path.join(home, ".claude", "projects", "*", "*.jsonl")), key=os.path.getmtime, reverse=True)[:8]:
            for ln in transcript._read_jsonl_tail_lines(fp, max_bytes=128 * 1024):
                if '"model"' not in ln:
                    continue
                try:
                    o = json.loads(ln)
                except ValueError:
                    continue
                m_val = (o.get("message") or {}).get("model") if isinstance(o.get("message"), dict) else ""
                if _is_real_model_name(m_val):
                    add_model(str(m_val), str(m_val), "近期使用模型")
    elif t == "agy":
        stats = _read_agy_stats(cwd, pane_pid=pane_pid)
        current_model = stats.get("model", "")
        # Load official full catalog from `agy models` (exposes all low/medium/high/xhigh variants!).
        official = _list_agy_official_models()
        for om in official:
            add_model(om["id"], om["label"], "agy 官方模型")
        if current_model:
            add_model(current_model, current_model, "当前会话模型")
        if not official:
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
        eff_order = {"low": 0, "medium": 1, "high": 2, "xhigh": 3, "max": 4}
        found_eff.sort(key=lambda x: eff_order.get(x, 9))
        available_efforts = found_eff if found_eff else ["low", "medium", "high", "xhigh"]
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
    pane_tail: str = "",
) -> Dict[str, Any]:
    t = (tool or "").strip().lower()
    if t == "codex":
        stats = _read_codex_rollout_stats(cwd)
    elif t == "claude":
        stats = _read_claude_stats(cwd)
    elif t == "agy":
        stats = _read_agy_stats(cwd, pane_pid=pane_pid)
        weekly_stats = _read_agy_weekly_tokens()
    else:
        stats = {}
        weekly_stats = None
    if t != "agy":
        weekly_stats = None
    quotas: List[Dict[str, Any]] = list(stats.get("quotas") or [])
    ctx_pct = float(stats.get("context_used_pct") or 0.0)
    ctx_detail = ""
    live_q = parse_live_pane_quota(pane_tail)
    for lq in live_q.get("quotas") or []:
        if not any(q["label"] == lq["label"] for q in quotas):
            quotas.append(lq)
    if ctx_pct <= 0 and live_q.get("context_used_pct"):
        ctx_pct = float(live_q["context_used_pct"])
        ctx_detail = str(live_q.get("context_detail") or "")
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
        "context_used_pct": ctx_pct,
        "context_detail": ctx_detail,
        "quotas": quotas,
        "weekly_stats": weekly_stats,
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
