"""Full conversation transcript reader for Codex CLI and Claude Code JSONL sessions.

Solves the tmux alternate-screen 45-row viewport limit: reads the complete,
scrollable user/assistant history directly from local rollout/session files
with secret redaction and safe size caps.
"""

import glob
import json
import os
import re
from typing import Any, Dict, List, Optional

from .sanitizer import redact_secrets, strip_ansi

_MAX_TAIL_BYTES = 16 * 1024 * 1024  # cap read for giant rollout files
_MAX_MSG_CHARS = 32000
_INJECTED_USER_PREFIXES = (
    "# AGENTS.md instructions",
    "<INSTRUCTIONS>",
    "<environment_context>",
    "<user_instructions>",
    "<permissions instructions>",
    "<turn_aborted>",
    "<subagent_notification>",
    "<system_message>",
    "<local-command-caveat>",
    "<local-command-stdout>",
    "<local-command-stderr>",
    "<command-name>",
    "<command-message>",
    "<command-args>",
)


def _extract_shell_cmd_summary(text: str) -> Optional[str]:
    if not (text or "").lstrip().startswith("<user_shell_command>"):
        return None
    mc = re.search(r"<command>\s*(.*?)\s*</command>", text, re.DOTALL)
    me = re.search(r"Exit code:\s*(\d+)", text)
    cmd = (mc.group(1).replace("\n", " ").strip()[:60]) if mc else "shell"
    code = (" (exit {})".format(me.group(1))) if me else ""
    return "shell: " + cmd + code


def _is_injected_user_prompt(text: str) -> bool:
    s = (text or "").lstrip()
    return any(s.startswith(p) for p in _INJECTED_USER_PREFIXES)


def _find_codex_rollout(cwd: str) -> Optional[str]:
    norm_cwd = os.path.normpath(os.path.expanduser(cwd or ""))
    if not norm_cwd:
        return None
    pattern = os.path.expanduser("~/.codex/sessions/*/*/*/*.jsonl")
    files = glob.glob(pattern)
    files.sort(key=lambda p: os.path.getmtime(p), reverse=True)
    for fp in files[:60]:
        try:
            with open(fp, "r", encoding="utf-8", errors="replace") as f:
                first = f.readline()
            if not first:
                continue
            meta = json.loads(first)
            payload = meta.get("payload") if isinstance(meta.get("payload"), dict) else meta
            fcwd = os.path.normpath(str(payload.get("cwd", "")))
            if fcwd == norm_cwd:
                return fp
        except (OSError, ValueError):
            continue
    return None


def _read_jsonl_tail_lines(path: str, max_bytes: int = _MAX_TAIL_BYTES) -> List[str]:
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        if size > max_bytes:
            f.seek(size - max_bytes)
            # Discard partial first line.
            f.readline()
        raw = f.read()
    return raw.decode("utf-8", errors="replace").splitlines()


def _summarize_claude_tool_use(block: Dict[str, Any]) -> str:
    name = str(block.get("name") or "tool")
    inp = block.get("input") if isinstance(block.get("input"), dict) else {}
    for k in ("file_path", "path", "command", "pattern", "query", "url"):
        val = inp.get(k)
        if val:
            s = str(val).replace("\n", " ").strip()
            if len(s) > 72:
                s = s[:69] + "..."
            return "{}: {}".format(name, s)
    return name


def _parse_codex_transcript(cwd: str, limit: int = 80) -> Dict[str, Any]:
    fp = _find_codex_rollout(cwd)
    if not fp:
        return {"ok": True, "available": False, "tool": "codex", "messages": [], "message": "未找到匹配的 Codex 会话记录文件"}

    messages: List[Dict[str, Any]] = []
    pending_tools: List[str] = []
    last_ts = ""
    last_model = ""
    last_tokens: Dict[str, int] = {}
    turn_ended = False
    for ln in _read_jsonl_tail_lines(fp, max_bytes=4 * 1024 * 1024):
        if not ln.strip():
            continue
        try:
            o = json.loads(ln)
        except ValueError:
            continue
        otype = o.get("type")
        p = o.get("payload") or {}
        if not isinstance(p, dict):
            continue
        if otype == "turn_context":
            m = str(p.get("model") or "").strip()
            eff = str(p.get("effort") or "").strip()
            if m:
                last_model = "{} · {}".format(m, eff) if eff else m
            continue
        if otype == "event_msg":
            et = str(p.get("type") or "")
            if et == "token_count":
                info = p.get("info") if isinstance(p.get("info"), dict) else {}
                lu = info.get("last_token_usage") if isinstance(info.get("last_token_usage"), dict) else {}
                if lu:
                    last_tokens = {
                        "input": int(lu.get("input_tokens") or 0),
                        "output": int(lu.get("output_tokens") or 0),
                        "cache": int(lu.get("cached_input_tokens") or 0),
                    }
            elif et in ("task_complete", "turn_aborted"):
                turn_ended = True
            elif et == "task_started":
                turn_ended = False
            continue
        if otype != "response_item":
            continue
        if o.get("timestamp"):
            last_ts = str(o.get("timestamp"))
        ptype = p.get("type")
        if ptype in ("custom_tool_call", "function_call"):
            tname = str(p.get("name") or "tool")
            raw_in = str(p.get("input") or p.get("arguments") or "").strip()
            # Codex goal mode sends user-visible replies via send_message_to_user_async.
            if tname in ("send_message_to_user_async", "send_message_to_user") and raw_in:
                reply_text = ""
                try:
                    parsed_args = json.loads(raw_in)
                    if isinstance(parsed_args, dict):
                        reply_text = str(parsed_args.get("message") or "").strip()
                except ValueError:
                    reply_text = ""
                if reply_text:
                    redacted = redact_secrets(reply_text)
                    truncated = len(redacted) > _MAX_MSG_CHARS
                    if truncated:
                        redacted = redacted[:_MAX_MSG_CHARS] + "\n...(内容过长已截断)"
                    msg_tools = pending_tools[-12:] if pending_tools else []
                    pending_tools = []
                    messages.append({
                        "role": "assistant",
                        "text": redacted,
                        "tools": msg_tools,
                        "ts": o.get("timestamp") or "",
                        "raw_head": reply_text[:200],
                        "truncated": truncated,
                    })
                    continue
            raw_compact = raw_in.replace("\n", " ").strip()
            hint = (": " + raw_compact[:64] + ("..." if len(raw_compact) > 64 else "")) if raw_compact else ""
            pending_tools.append(redact_secrets(tname + hint))
            turn_ended = False
            continue
        if ptype != "message":
            continue
        role = str(p.get("role", ""))
        if role not in ("user", "assistant"):
            continue
        content = p.get("content")
        parts: List[str] = []
        if isinstance(content, list):
            for c in content:
                if isinstance(c, dict) and c.get("type") in ("input_text", "output_text", "text"):
                    t = str(c.get("text", ""))
                    if t:
                        parts.append(t)
        elif isinstance(content, str):
            parts.append(content)
        text = "\n".join(parts).strip()
        if not text:
            continue
        if role == "user":
            shell_sum = _extract_shell_cmd_summary(text)
            if shell_sum:
                pending_tools.append(redact_secrets(shell_sum))
                continue
            if _is_injected_user_prompt(text):
                continue
            key = text[:200]
            if messages and messages[-1]["role"] == "user" and messages[-1]["raw_head"] == key:
                continue
            pending_tools = []

        redacted = redact_secrets(text)
        truncated = len(redacted) > _MAX_MSG_CHARS
        if truncated:
            redacted = redacted[:_MAX_MSG_CHARS] + "\n...(内容过长已截断)"
        msg_tools: List[str] = []
        if role == "assistant" and pending_tools:
            msg_tools = pending_tools[-12:]
            pending_tools = []
        messages.append({
            "role": role,
            "text": redacted,
            "tools": msg_tools,
            "ts": o.get("timestamp") or "",
            "raw_head": text[:200],
            "truncated": truncated,
        })

    for m in messages:
        m.pop("raw_head", None)
    live_activity: Optional[Dict[str, Any]] = None
    last_msg = messages[-1] if messages else None
    if pending_tools or (not turn_ended and last_msg and last_msg["role"] == "user"):
        live_activity = {
            "active": not turn_ended,
            "tool_count": len(pending_tools),
            "current_tool": pending_tools[-1] if pending_tools else "",
            "recent_tools": pending_tools[-12:],
            "started_at": (last_msg.get("ts") if last_msg and last_msg["role"] == "user" else ""),
            "last_update_at": last_ts,
        }
    messages = messages[-max(10, min(limit, 200)):]
    return {
        "ok": True,
        "available": True,
        "tool": "codex",
        "source_file": os.path.basename(fp),
        "message_count": len(messages),
        "messages": messages,
        "live_activity": live_activity,
        "meta": {
            "model": last_model,
            "tokens": last_tokens,
            "last_update_at": last_ts,
        },
    }


def _find_claude_jsonl(cwd: str) -> Optional[str]:
    norm_cwd = os.path.normpath(os.path.expanduser(cwd or ""))
    if not norm_cwd:
        return None
    base = os.path.expanduser("~/.claude/projects")
    if not os.path.isdir(base):
        return None
    slug = re.sub(r"[^A-Za-z0-9]", "-", norm_cwd)
    cand_dir = os.path.join(base, slug)
    if os.path.isdir(cand_dir):
        files = glob.glob(os.path.join(cand_dir, "*.jsonl"))
        if files:
            files.sort(key=lambda p: os.path.getmtime(p), reverse=True)
            return files[0]
    # Fallback: match cwd inside recent project session files.
    all_files = glob.glob(os.path.join(base, "*", "*.jsonl"))
    all_files.sort(key=lambda p: os.path.getmtime(p), reverse=True)
    for fp in all_files[:40]:
        try:
            with open(fp, "r", encoding="utf-8", errors="replace") as f:
                for _ in range(8):
                    ln = f.readline()
                    if not ln:
                        break
                    if '"cwd"' in ln:
                        obj = json.loads(ln)
                        if os.path.normpath(str(obj.get("cwd", ""))) == norm_cwd:
                            return fp
        except (OSError, ValueError):
            continue
    return None


def _parse_claude_transcript(cwd: str, limit: int = 80) -> Dict[str, Any]:
    fp = _find_claude_jsonl(cwd)
    if not fp:
        return {"ok": True, "available": False, "tool": "claude", "messages": [], "message": "未找到匹配的 Claude Code 会话记录文件"}

    messages: List[Dict[str, Any]] = []
    pending_tools: List[str] = []
    last_model = ""
    last_tokens: Dict[str, int] = {}
    last_ts = ""
    last_thinking = ""
    for ln in _read_jsonl_tail_lines(fp, max_bytes=4 * 1024 * 1024):
        if not ln.strip():
            continue
        try:
            o = json.loads(ln)
        except ValueError:
            continue
        typ = o.get("type")
        if typ not in ("user", "assistant"):
            continue
        msg = o.get("message")
        if not isinstance(msg, dict):
            continue
        if o.get("timestamp"):
            last_ts = str(o.get("timestamp"))
        if typ == "assistant":
            m_raw = str(msg.get("model") or "").strip()
            if m_raw and not m_raw.startswith("<"):
                last_model = m_raw
            usage = msg.get("usage")
            if isinstance(usage, dict):
                last_tokens = {
                    "input": int(usage.get("input_tokens") or 0),
                    "output": int(usage.get("output_tokens") or 0),
                    "cache": int(usage.get("cache_read_input_tokens") or 0),
                }
        content = msg.get("content")
        parts: List[str] = []
        tool_notes: List[str] = []
        if isinstance(content, str):
            if content.strip():
                parts.append(content.strip())
        elif isinstance(content, list):
            for b in content:
                if not isinstance(b, dict):
                    continue
                bt = b.get("type")
                if bt == "text":
                    t = str(b.get("text", "")).strip()
                    if t:
                        parts.append(t)
                elif bt == "thinking":
                    th = str(b.get("thinking") or "").strip().replace("\n", " ")
                    if th:
                        last_thinking = redact_secrets(th[:180])
                elif bt == "tool_use":
                    tool_notes.append(redact_secrets(_summarize_claude_tool_use(b)))
        text = strip_ansi("\n\n".join(parts)).strip()
        if typ == "user" and _is_injected_user_prompt(text):
            continue
        if not text and not tool_notes:
            continue
        if typ == "assistant" and not text and tool_notes:
            pending_tools.extend(tool_notes)
            continue
        if typ == "user":
            pending_tools = []
            last_thinking = ""
        redacted = redact_secrets(text)
        truncated = len(redacted) > _MAX_MSG_CHARS
        if truncated:
            redacted = redacted[:_MAX_MSG_CHARS] + "\n...(内容过长已截断)"
        attached_tools: List[str] = []
        if typ == "assistant" and (pending_tools or tool_notes):
            merged = pending_tools + tool_notes
            attached_tools = merged[-20:]
            tool_count_total = len(merged)
            pending_tools = []
        else:
            tool_count_total = 0
        messages.append({
            "role": typ,
            "text": redacted,
            "tools": attached_tools,
            "tool_count": tool_count_total or len(attached_tools),
            "ts": o.get("timestamp") or "",
            "truncated": truncated,
        })

    last_msg = messages[-1] if messages else None
    live_activity: Optional[Dict[str, Any]] = None
    if pending_tools or (last_msg and last_msg["role"] == "user"):
        live_activity = {
            "active": True,
            "tool_count": len(pending_tools),
            "current_tool": pending_tools[-1] if pending_tools else "",
            "recent_tools": pending_tools[-14:],
            "started_at": (last_msg.get("ts") if last_msg and last_msg["role"] == "user" else ""),
            "last_update_at": last_ts,
            "thinking": last_thinking,
        }
    messages = messages[-max(10, min(limit, 200)):]
    return {
        "ok": True,
        "available": True,
        "tool": "claude",
        "source_file": os.path.basename(fp),
        "message_count": len(messages),
        "messages": messages,
        "live_activity": live_activity,
        "meta": {
            "model": last_model,
            "tokens": last_tokens,
            "last_update_at": last_ts,
        },
    }


def _get_proc_start_ts(pid: int) -> float:
    """Best-effort process start unix timestamp on Linux via /proc/<pid> stat."""
    if pid <= 0:
        return 0.0
    try:
        return float(os.path.getctime("/proc/{}".format(pid)))
    except OSError:
        return 0.0


def _first_transcript_ts(fp: str) -> float:
    """Parse created_at timestamp from the first JSONL line, or file ctime."""
    import calendar
    try:
        with open(fp, "r", encoding="utf-8", errors="replace") as f:
            first = f.readline()
        if first:
            obj = json.loads(first)
            raw = str(obj.get("created_at") or "").strip()
            if raw:
                m = re.match(r"^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})", raw)
                if m:
                    tup = tuple(int(x) for x in m.groups()) + (0, 0, 0)
                    return float(calendar.timegm(tup))
    except (OSError, ValueError):
        pass
    try:
        return float(os.path.getctime(fp))
    except OSError:
        return 0.0


def _find_agy_transcript(cwd: str, pane_pid: int = 0) -> Optional[str]:
    brain_root = os.path.expanduser("~/.gemini/antigravity-cli/brain")
    if not os.path.isdir(brain_root):
        return None

    # Priority 1: extract --conversation=<uuid> from pane_pid or its descendants.
    proc_start = 0.0
    if pane_pid > 0:
        from . import tmux_ctl
        proc_start = _get_proc_start_ts(pane_pid)
        procs, children = tmux_ctl.list_process_tree()
        check_list = [procs.get(pane_pid, ("", ""))] + [
            (comm, args) for _, comm, args in tmux_ctl.get_descendants(pane_pid, procs, children)
        ]
        for _, args in check_list:
            m = re.search(r"(?:--conversation[=\s]+|--resume[=\s]+|-r\s+)([0-9a-fA-F\-]{36})", args or "")
            if m:
                cid = m.group(1)
                for fname in ("transcript.jsonl", "transcript_full.jsonl"):
                    cand = os.path.join(brain_root, cid, ".system_generated", "logs", fname)
                    if os.path.isfile(cand):
                        return cand

    # Priority 2: strict workspace match inside the ACTUAL start of the transcript
    # (never tail-read, because transcripts >2MB drop the opening lines!), and NEVER
    # match a transcript created before a fresh unbound agy process started!
    norm_cwd = os.path.normpath(os.path.expanduser(cwd or ""))
    if not norm_cwd:
        return None
    cwd_pat = re.compile(re.escape(norm_cwd) + r'(?=[/\\"\s,\n\r]|$)')
    candidates = glob.glob(os.path.join(brain_root, "*", ".system_generated", "logs", "transcript.jsonl"))
    candidates.sort(key=lambda p: os.path.getmtime(p), reverse=True)
    for fp in candidates[:30]:
        if proc_start > 0:
            t_start = _first_transcript_ts(fp)
            if t_start > 0 and t_start < (proc_start - 10.0):
                continue
        try:
            head_lines: List[str] = []
            with open(fp, "r", encoding="utf-8", errors="replace") as f:
                for _ in range(150):
                    ln = f.readline()
                    if not ln:
                        break
                    head_lines.append(ln)
            joined = "\n".join(head_lines)
            if cwd_pat.search(joined):
                return fp
        except OSError:
            continue
    return None


def _clean_agy_user_content(raw: str) -> str:
    m = re.search(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", raw or "", re.DOTALL)
    if m:
        return m.group(1).strip()
    # Strip trailing metadata blocks if tags aren't exact.
    cleaned = re.sub(r"<ADDITIONAL_METADATA>.*?</ADDITIONAL_METADATA>", "", raw or "", flags=re.DOTALL)
    cleaned = re.sub(r"<USER_SETTINGS_CHANGE>.*?</USER_SETTINGS_CHANGE>", "", cleaned, flags=re.DOTALL)
    return cleaned.strip()


def _parse_agy_transcript(cwd: str, pane_pid: int = 0, limit: int = 80) -> Dict[str, Any]:
    fp = _find_agy_transcript(cwd, pane_pid=pane_pid)
    if not fp:
        return {
            "ok": True,
            "available": False,
            "tool": "agy",
            "messages": [],
            "message": "未找到匹配的 agy 会话记录文件（请切到「终端」视图查看）",
        }

    messages: List[Dict[str, Any]] = []
    pending_tools: List[str] = []
    last_model = ""
    last_tokens: Dict[str, int] = {}
    last_step_ts = ""
    for ln in _read_jsonl_tail_lines(fp, max_bytes=4 * 1024 * 1024):
        if not ln.strip():
            continue
        try:
            o = json.loads(ln)
        except ValueError:
            continue
        typ = o.get("type")
        if typ == "USER_INPUT":
            txt = _clean_agy_user_content(str(o.get("content") or ""))
            if not txt:
                continue
            pending_tools = []
            last_step_ts = str(o.get("created_at") or "")
            redacted = redact_secrets(txt)
            truncated = len(redacted) > _MAX_MSG_CHARS
            if truncated:
                redacted = redacted[:_MAX_MSG_CHARS] + "\n...(内容过长已截断)"
            messages.append({
                "role": "user",
                "text": redacted,
                "tools": [],
                "ts": last_step_ts,
                "truncated": truncated,
            })
        elif typ == "PLANNER_RESPONSE":
            if o.get("model"):
                last_model = str(o.get("model"))
            if o.get("input_tokens") or o.get("output_tokens"):
                last_tokens = {
                    "input": int(o.get("input_tokens") or 0),
                    "output": int(o.get("output_tokens") or 0),
                    "cache": int(o.get("cache_read_tokens") or 0),
                }
            if o.get("created_at"):
                last_step_ts = str(o.get("created_at"))
            tcs = o.get("tool_calls") or []
            if isinstance(tcs, list):
                for tc in tcs:
                    if isinstance(tc, dict):
                        tname = str(tc.get("name") or tc.get("tool_name") or "tool")
                        targs = tc.get("args") or tc.get("arguments") or {}
                        hint = ""
                        if isinstance(targs, dict):
                            for k in ("toolSummary", "Path", "CommandLine", "query"):
                                if targs.get(k):
                                    s = str(targs[k]).replace("\n", " ").strip()
                                    hint = ": " + (s[:64] + "..." if len(s) > 64 else s)
                                    break
                        pending_tools.append(redact_secrets(tname + hint))
            content = str(o.get("content") or "").strip()
            if not content:
                continue
            redacted = redact_secrets(content)
            truncated = len(redacted) > _MAX_MSG_CHARS
            if truncated:
                redacted = redacted[:_MAX_MSG_CHARS] + "\n...(内容过长已截断)"
            messages.append({
                "role": "assistant",
                "text": redacted,
                "tools": pending_tools[-16:],
                "ts": last_step_ts,
                "truncated": truncated,
            })
            pending_tools = []

    last_msg = messages[-1] if messages else None
    live_activity: Optional[Dict[str, Any]] = None
    if pending_tools or (last_msg and last_msg["role"] == "user"):
        live_activity = {
            "active": True,
            "tool_count": len(pending_tools),
            "current_tool": pending_tools[-1] if pending_tools else "",
            "recent_tools": pending_tools[-14:],
            "started_at": (last_msg.get("ts") if last_msg and last_msg["role"] == "user" else ""),
            "last_update_at": last_step_ts,
            "last_model": last_model,
            "last_tokens": last_tokens,
        }

    conv_id = fp.split("/brain/")[1].split("/")[0] if "/brain/" in fp else os.path.basename(fp)
    messages = messages[-max(10, min(limit, 200)):]
    return {
        "ok": True,
        "available": True,
        "tool": "agy",
        "source_file": conv_id[:8] + "/transcript",
        "message_count": len(messages),
        "messages": messages,
        "live_activity": live_activity,
        "meta": {
            "model": last_model,
            "tokens": last_tokens,
            "last_update_at": last_step_ts,
        },
    }


def read_transcript(tool: str, cwd: str, limit: int = 80, pane_pid: int = 0) -> Dict[str, Any]:
    t = (tool or "").strip().lower()
    if t == "codex":
        return _parse_codex_transcript(cwd, limit=limit)
    if t == "claude":
        return _parse_claude_transcript(cwd, limit=limit)
    if t == "agy":
        return _parse_agy_transcript(cwd, pane_pid=pane_pid, limit=limit)
    return {
        "ok": True,
        "available": False,
        "tool": t,
        "messages": [],
        "message": "该工具暂无结构化对话记录，请直接在「终端」视图中查看（可调大行数至 500）。",
    }
