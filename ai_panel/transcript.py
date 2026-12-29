"""Full conversation transcript reader for Codex CLI and Claude Code JSONL sessions.

Solves the tmux alternate-screen 45-row viewport limit: reads the complete,
scrollable user/assistant history directly from local rollout/session files
with secret redaction and safe size caps.
"""

import collections
import glob
import json
import os
import re
import threading
from typing import Any, Dict, List, Optional, Tuple

from .sanitizer import redact_secrets, strip_ansi
from .agent_shared import supports_transcript, transcript_rows, transcript_page

_MAX_TAIL_BYTES = 16 * 1024 * 1024  # cap read for giant rollout files
_MAX_MSG_CHARS = 32000
_CACHE_LOCK = threading.Lock()
_TRANSCRIPT_CACHE: "collections.OrderedDict[Tuple[str, str, int], Tuple[Tuple[Any, ...], Dict[str, Any]]]" = collections.OrderedDict()
_TRANSCRIPT_CACHE_MAX = 64


def _file_sig(fp: str) -> Optional[Tuple[Any, ...]]:
    try:
        st = os.stat(fp)
        with open(fp, "rb") as f:
            if st.st_size > 256:
                f.seek(st.st_size - 256)
            tail = f.read(256)
        mtime_ns = int(getattr(st, "st_mtime_ns", int(st.st_mtime * 1e9)))
        return (st.st_size, mtime_ns, getattr(st, "st_ino", 0), hash(tail))
    except OSError:
        return None


def _cache_get(tool: str, fp: str, limit: int) -> Tuple[Optional[Tuple[Any, ...]], Optional[Dict[str, Any]]]:
    sig = _file_sig(fp)
    if sig is None:
        return None, None
    key = (tool, fp, limit)
    with _CACHE_LOCK:
        hit = _TRANSCRIPT_CACHE.get(key)
        if hit and hit[0] == sig:
            _TRANSCRIPT_CACHE.move_to_end(key)
            return sig, hit[1]
    return sig, None


def _cache_put(tool: str, fp: str, limit: int, sig: Optional[Tuple[Any, ...]], res: Dict[str, Any]) -> None:
    if sig is None:
        return
    key = (tool, fp, limit)
    with _CACHE_LOCK:
        _TRANSCRIPT_CACHE[key] = (sig, res)
        _TRANSCRIPT_CACHE.move_to_end(key)
        while len(_TRANSCRIPT_CACHE) > _TRANSCRIPT_CACHE_MAX:
            _TRANSCRIPT_CACHE.popitem(last=False)
_INJECTED_USER_PREFIXES = (
    "# AGENTS.md instructions",
    "<INSTRUCTIONS>",
    "<environment_context>",
    "<user_instructions>",
    "<permissions instructions>",
    "<turn_aborted>",
    "<subagent_notification>",
    "<system_message>",
    "<SYSTEM_MESSAGE>",
    "<context_summary>",
    "<CONTEXT_SUMMARY>",
    "<collaboration_mode>",
    "<skills_instructions>",
    "<codex_internal_context",
    "<task-notification>",
    "<task-notification ",
    "<system-reminder>",
    "<user-prompt-submit-hook>",
    "<local-command-caveat>",
    "<local-command-stdout>",
    "<local-command-stderr>",
    "<bash-input>",
    "<bash-stdout>",
    "<bash-stderr>",
    "<user_shell_command>",
    "<command-name>",
    "<command-message>",
    "<command-args>",
    "Base directory for this skill:",
    "This session is being continued from a previous conversation",
    "Caveat: The messages below were generated",
    "[Request interrupted by user",
    "Side conversation boundary.",
)
_INJECTED_USER_RE = re.compile(r"^<skill>\s*<name>", re.IGNORECASE)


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
    if not s:
        return True
    if any(s.startswith(p) for p in _INJECTED_USER_PREFIXES):
        return True
    return bool(_INJECTED_USER_RE.match(s))


_KU_MD_LINK_RE = re.compile(r"\[([^\[\]\n]{1,120})\]\((https?://[^\s)<>\"']+/knowledge/[^\s)<>\"']*)\)", re.IGNORECASE)
_KU_URL_RE = re.compile(r"https?://[^\s<>\"'`()]+/knowledge/[^\s<>\"'`()]*", re.IGNORECASE)
_KU_CLI_URL_RE = re.compile(r"-url\s+[\"']?(https?://[^\s\"'<>)]+/knowledge/[^\s\"'<>)]*)[\"']?", re.IGNORECASE)
_KU_CLI_DOCID_RE = re.compile(r"-doc-id\s+[\"']?([A-Za-z0-9_-]{6,64})[\"']?", re.IGNORECASE)
_KU_DOCGUID_JSON_RE = re.compile(r"\"docGuid\"\s*:\s*\"([A-Za-z0-9_-]{6,64})\"")
_KU_DOCNAME_JSON_RE = re.compile(r"\"(?:docInfo|result)\"[\s\S]{0,400}?\"(?:name|title)\"\s*:\s*\"([^\"\\\n]{1,120})\"")
_KU_CTX_RE = re.compile(r"ku[-_a-z0-9]*|query-content|query-doc-info|edit-mdsl-content|publish-doc|query-permission|get-datasheet|docGuid|/knowledge/", re.IGNORECASE)
_KU_SRC_PRIO = {"user": 1, "assistant": 2, "agent_read": 3}


def _ku_trim_url(raw_url: str) -> str:
    u = str(raw_url or "").strip().rstrip(".,;!?\"'\\")
    while u.endswith(")") and u.count(")") > u.count("("):
        u = u[:-1].rstrip(".,;!?\"'\\")
    return u.strip()


def _ku_parse_key_and_meta(url: str = "", doc_id: str = "") -> Tuple[str, str, str]:
    """Return (canon_key, resolved_doc_id, kind) with zero hardcoded internal hosts."""
    did = str(doc_id or "").strip()
    u = _ku_trim_url(url)
    if u:
        if "..." in u.split("/knowledge/", 1)[0]:
            return "", "", "doc"
        if re.search(r"[?&]type=dst\b", u, re.IGNORECASE) and re.search(r"[?&]tb=", u, re.IGNORECASE):
            m_tb = re.search(r"[?&]tb=([^&#]+)", u)
            dist = m_tb.group(1).split("_", 1)[0] if m_tb else u.split("#", 1)[0].rstrip("/")
            return "dst:" + dist, "", "datasheet"
        after = u.split("/knowledge/", 1)[1].split("?", 1)[0].split("#", 1)[0].strip("/") if "/knowledge/" in u else ""
        if "/knowledge/" in u and not after:
            return "", "", "doc"
        segs = [sg for sg in after.split("/") if sg] if after else []
        if len(segs) >= 3 and re.match(r"^[A-Za-z0-9_-]{6,64}$", segs[-1]):
            did = did or segs[-1]
            return "doc:" + did, did, "doc"
        return "url:" + u.split("#", 1)[0].rstrip("/"), did, "doc"
    if did:
        return "doc:" + did, did, "doc"
    return "", "", "doc"


def _ku_upsert_ref(
    ku_map: Dict[str, Dict[str, Any]],
    order_ref: List[int],
    source: str,
    url: str = "",
    doc_id: str = "",
    title: str = "",
) -> None:
    clean_u = _ku_trim_url(url)
    key, resolved_did, kind = _ku_parse_key_and_meta(clean_u, doc_id)
    if not key:
        return
    order_ref[0] += 1
    clean_t = str(title or "").strip()[:120]
    existing = ku_map.get(key)
    if existing is None:
        ku_map[key] = {
            "url": clean_u,
            "doc_id": resolved_did,
            "title": clean_t,
            "kind": kind,
            "source": source,
            "seen_by_user": source == "user",
            "seen_by_agent": source in ("agent_read", "assistant"),
            "order": order_ref[0],
        }
        return
    existing["order"] = order_ref[0]
    if clean_u and (not existing.get("url") or (len(clean_u) > len(existing["url"]) and "?" in clean_u and "?" not in existing["url"])):
        existing["url"] = clean_u
    if resolved_did and not existing.get("doc_id"):
        existing["doc_id"] = resolved_did
    if clean_t and (not existing.get("title") or existing.get("title") == resolved_did):
        existing["title"] = clean_t
    if source == "user":
        existing["seen_by_user"] = True
    if source in ("agent_read", "assistant"):
        existing["seen_by_agent"] = True
    if _KU_SRC_PRIO.get(source, 0) > _KU_SRC_PRIO.get(existing.get("source", ""), 0):
        existing["source"] = source


def _extract_ku_refs_from_text(
    text: str,
    ku_map: Dict[str, Dict[str, Any]],
    order_ref: List[int],
    source: str,
    is_tool_ctx: bool = False,
) -> None:
    s = str(text or "")
    if not s:
        return
    if ("/knowledge/" not in s) and ("doc-id" not in s) and ("docGuid" not in s) and ("-url" not in s):
        return
    if "/knowledge/" in s:
        for m in _KU_MD_LINK_RE.finditer(s):
            _ku_upsert_ref(ku_map, order_ref, source, url=m.group(2), title=m.group(1))
        for m in _KU_URL_RE.finditer(s):
            _ku_upsert_ref(ku_map, order_ref, source, url=m.group(0))
    if is_tool_ctx and _KU_CTX_RE.search(s):
        for m in _KU_CLI_URL_RE.finditer(s):
            _ku_upsert_ref(ku_map, order_ref, "agent_read", url=m.group(1))
        dids: List[str] = []
        for m in _KU_CLI_DOCID_RE.finditer(s):
            did = m.group(1)
            dids.append(did)
            _ku_upsert_ref(ku_map, order_ref, "agent_read", doc_id=did)
        guessed_name = ""
        nm = _KU_DOCNAME_JSON_RE.search(s)
        if nm:
            guessed_name = nm.group(1).strip()
        for m in _KU_DOCGUID_JSON_RE.finditer(s):
            did = m.group(1)
            _ku_upsert_ref(ku_map, order_ref, "agent_read", doc_id=did, title=(guessed_name if not dids or did in dids else ""))


def _finalize_ku_refs(ku_map: Dict[str, Dict[str, Any]], limit: int = 24) -> List[Dict[str, Any]]:
    items = sorted(ku_map.values(), key=lambda x: int(x.get("order") or 0), reverse=True)
    out: List[Dict[str, Any]] = []
    for it in items[:limit]:
        out.append({
            "url": it.get("url") or "",
            "doc_id": it.get("doc_id") or "",
            "title": it.get("title") or "",
            "kind": it.get("kind") or "doc",
            "source": it.get("source") or "assistant",
            "seen_by_user": bool(it.get("seen_by_user")),
            "seen_by_agent": bool(it.get("seen_by_agent")),
        })
    return out


def _is_claude_non_user_entry(obj: Dict[str, Any]) -> bool:
    if obj.get("isMeta") or obj.get("isCompactSummary") or obj.get("isVisibleInTranscriptOnly") or obj.get("sourceToolUseID"):
        return True
    org = obj.get("origin")
    if isinstance(org, dict):
        okind = str(org.get("kind") or "").strip().lower()
        if okind and okind != "human":
            return True
    torg = str(obj.get("turnOrigin") or "").strip().lower()
    if torg and torg != "human":
        return True
    return False


def _extract_codex_user_text(payload: Dict[str, Any]) -> str:
    content = payload.get("content")
    meta = payload.get("internal_chat_message_metadata_passthrough")
    if isinstance(meta, dict):
        kinds = meta.get("content_item_kinds")
        cmeta = meta.get("content_item_metadata")
        if isinstance(content, list) and isinstance(cmeta, list) and len(cmeta) == len(content):
            kept: List[str] = []
            for idx, c in enumerate(content):
                if not isinstance(c, dict) or c.get("type") not in ("input_text", "output_text", "text"):
                    continue
                cm = cmeta[idx] if isinstance(cmeta[idx], dict) else {}
                prov = cm.get("provenance") if isinstance(cm.get("provenance"), dict) else {}
                ptype = str(prov.get("type") or "").strip().lower()
                kind = str(kinds[idx]).strip().lower() if (isinstance(kinds, list) and idx < len(kinds)) else ""
                if ptype and ptype != "user":
                    continue
                if kind and (not kind.startswith("user.") or kind == "user.goal"):
                    continue
                t = str(c.get("text", ""))
                if t:
                    kept.append(t)
            return "\n".join(kept).strip()
        if isinstance(cmeta, list) and cmeta:
            provs = {
                str((cm.get("provenance") or {}).get("type") or "").strip().lower()
                for cm in cmeta
                if isinstance(cm, dict)
            }
            provs.discard("")
            if provs and "user" not in provs:
                return ""
        if isinstance(kinds, list) and kinds:
            knorm = {str(k).strip().lower() for k in kinds if k}
            if knorm and not any(k.startswith("user.") and k != "user.goal" for k in knorm):
                return ""
    if isinstance(content, list):
        parts = [
            str(c.get("text", ""))
            for c in content
            if isinstance(c, dict) and c.get("type") in ("input_text", "output_text", "text") and c.get("text")
        ]
        return "\n".join(parts).strip()
    if isinstance(content, str):
        return content.strip()
    return ""


def _classify_codex_rollout(fp: str) -> Tuple[str, Dict[str, Any]]:
    """Classify a Codex rollout JSONL as 'main', 'side' (forked), or 'subagent'."""
    try:
        with open(fp, "r", encoding="utf-8", errors="replace") as f:
            first = f.readline(65536)
        if not first:
            return "main", {}
        meta = json.loads(first)
        pl = meta.get("payload") if isinstance(meta.get("payload"), dict) else meta
        if not isinstance(pl, dict):
            return "main", {}
        src = pl.get("source")
        if isinstance(src, dict) and "subagent" in src:
            return "subagent", pl
        if pl.get("forked_from_id") or pl.get("attached_thread"):
            return "side", pl
        return "main", pl
    except (OSError, ValueError):
        return "main", {}


def _list_open_jsonl_for_pid(pane_pid: int, path_marker: str) -> Tuple[List[Tuple[float, int, str]], List[Tuple[str, str]]]:
    """Return (candidates[(mtime, size, path)], cmd_args[(comm, args)]) for pane descendants."""
    if pane_pid <= 0:
        return [], []
    from . import tmux_ctl
    try:
        procs, children = tmux_ctl.list_process_tree()
        desc = tmux_ctl.get_descendants(pane_pid, procs, children)
    except Exception:
        return [], []
    pids = [pane_pid] + [int(pid) for pid, _, _ in desc if int(pid) > 0]
    candidates: List[Tuple[float, int, str]] = []
    seen_targets = set()
    for pid in pids:
        fd_dir = "/proc/{}/fd".format(pid)
        if not os.path.isdir(fd_dir):
            continue
        try:
            for fd in os.listdir(fd_dir):
                try:
                    target = os.readlink(os.path.join(fd_dir, fd))
                except OSError:
                    continue
                if target in seen_targets:
                    continue
                if target.endswith(".jsonl") and path_marker in target and os.path.isfile(target):
                    seen_targets.add(target)
                    try:
                        st = os.stat(target)
                        candidates.append((float(st.st_mtime), int(st.st_size), target))
                    except OSError:
                        continue
        except OSError:
            continue
    cmd_list = [procs.get(pane_pid, ("", ""))] + [(c, a) for _, c, a in desc]
    return candidates, cmd_list


def _find_open_jsonl_for_pid(pane_pid: int, path_marker: str) -> Optional[str]:
    """Bind a pane strictly to its main open or argv-referenced JSONL transcript (Linux /proc)."""
    candidates, cmd_list = _list_open_jsonl_for_pid(pane_pid, path_marker)
    if candidates:
        is_codex = ".codex" in path_marker
        if is_codex:
            # Never hijack the main pane with a forked /side rollout or spawned subagent rollout.
            ranked: List[Tuple[int, float, int, str]] = []
            for mt, sz, target in candidates:
                kind, _ = _classify_codex_rollout(target)
                prio = 2 if kind == "main" else (1 if kind == "side" else 0)
                ranked.append((prio, mt, sz, target))
            ranked.sort(key=lambda x: (x[0], x[1], x[2]), reverse=True)
            return ranked[0][3]
        candidates.sort(key=lambda x: (x[0], x[1]), reverse=True)
        return candidates[0][2]
    # 2) Fallback: check explicit --resume / --session-id UUID in argv.
    for _, args in cmd_list:
        m = re.search(r"(?:--resume|--session-id|-r)[=\s]+([0-9a-fA-F\-]{36})", args or "")
        if not m:
            continue
        sid = m.group(1)
        if ".codex" in path_marker:
            hits = glob.glob(os.path.expanduser("~/.codex/sessions/*/*/*/*{}*.jsonl".format(sid)))
        else:
            hits = glob.glob(os.path.expanduser("~/.claude/projects/*/{}.jsonl".format(sid)))
        if hits:
            hits.sort(key=lambda p: os.path.getmtime(p), reverse=True)
            return hits[0]
    return None


def _find_codex_rollout(cwd: str, pane_pid: int = 0) -> Optional[str]:
    if pane_pid > 0:
        bound = _find_open_jsonl_for_pid(pane_pid, "/.codex/sessions/")
        if bound:
            return bound
    norm_cwd = os.path.normpath(os.path.expanduser(cwd or ""))
    if not norm_cwd:
        return None
    pattern = os.path.expanduser("~/.codex/sessions/*/*/*/*.jsonl")
    files = glob.glob(pattern)
    files.sort(key=lambda p: os.path.getmtime(p), reverse=True)
    side_fallback: Optional[str] = None
    for fp in files[:60]:
        kind, payload = _classify_codex_rollout(fp)
        if not payload:
            continue
        fcwd = os.path.normpath(str(payload.get("cwd", "")))
        if fcwd != norm_cwd:
            continue
        if kind == "main":
            return fp
        if kind == "side" and side_fallback is None:
            side_fallback = fp
    return side_fallback


_TAIL_LINES_LOCK = threading.Lock()
_TAIL_LINES_CACHE: "collections.OrderedDict[Tuple[str, int], Tuple[int, int, int, int, int, bool, List[str]]]" = collections.OrderedDict()
_TAIL_LINES_CACHE_MAX = 32


def _read_jsonl_tail_lines(path: str, max_bytes: int = _MAX_TAIL_BYTES) -> List[str]:
    """Read tail lines incrementally when file only grew (append-only JSONL optimization)."""
    st = os.stat(path)
    size = st.st_size
    ino = getattr(st, "st_ino", 0)
    mtime_ns = int(getattr(st, "st_mtime_ns", int(st.st_mtime * 1e9)))
    with open(path, "rb") as f:
        if size > 256:
            f.seek(size - 256)
        tail_h = hash(f.read(256))
    key = (path, max_bytes)
    with _TAIL_LINES_LOCK:
        prev = _TAIL_LINES_CACHE.get(key)
    if prev is not None:
        p_ino, p_size, p_mtime_ns, p_tail_h, p_head_sz, p_ended_nl, p_lines = prev
        if p_ino == ino and size == p_size and p_mtime_ns == mtime_ns and p_tail_h == tail_h:
            return p_lines
        delta = size - p_size
        if p_ino == ino and 0 < delta <= (1024 * 1024) and p_lines is not None and p_head_sz <= 0 and size <= max_bytes:
            with open(path, "rb") as f:
                f.seek(p_size)
                raw = f.read()
            if raw:
                chunk_txt = raw.decode("utf-8", errors="replace")
                ended_nl = raw.endswith(b"\n")
                new_lines = chunk_txt.splitlines()
                merged = list(p_lines)
                if not p_ended_nl and merged and new_lines:
                    merged[-1] = merged[-1] + new_lines[0]
                    merged.extend(new_lines[1:])
                else:
                    merged.extend(new_lines)
                with _TAIL_LINES_LOCK:
                    _TAIL_LINES_CACHE[key] = (ino, size, mtime_ns, tail_h, 0, ended_nl, merged)
                    _TAIL_LINES_CACHE.move_to_end(key)
                return merged
    start_off = max(0, size - max_bytes) if size > max_bytes else 0
    with open(path, "rb") as f:
        if start_off > 0:
            f.seek(start_off)
            # Discard partial first line.
            f.readline()
        raw = f.read()
    ended_nl = raw.endswith(b"\n") if raw else True
    lines = raw.decode("utf-8", errors="replace").splitlines()
    with _TAIL_LINES_LOCK:
        _TAIL_LINES_CACHE[key] = (ino, size, mtime_ns, tail_h, start_off, ended_nl, lines)
        _TAIL_LINES_CACHE.move_to_end(key)
        while len(_TAIL_LINES_CACHE) > _TAIL_LINES_CACHE_MAX:
            _TAIL_LINES_CACHE.popitem(last=False)
    return lines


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


def _sig_token(sig: Optional[Tuple[Any, ...]], source_file: str) -> str:
    import hashlib
    raw = "{}|{}".format(source_file, sig)
    return hashlib.sha1(raw.encode("utf-8", errors="replace")).hexdigest()[:16]


def _parse_codex_transcript(cwd: str, limit: int = 80, pane_pid: int = 0, if_sig: str = "", history: bool = False) -> Dict[str, Any]:
    fp = _find_codex_rollout(cwd, pane_pid=pane_pid) if pane_pid else _find_codex_rollout(cwd)
    if not fp:
        return {"ok": True, "available": False, "tool": "codex", "messages": [], "message": "未找到匹配的 Codex 会话记录文件"}
    cap = 1000 if history else max(10, min(limit, 200))
    sig, cached = _cache_get("codex", fp, cap)
    tok = _sig_token(sig, os.path.basename(fp)) if sig else ""
    if if_sig and tok and if_sig == tok:
        return {"ok": True, "available": True, "tool": "codex", "unchanged": True, "sig": tok}
    if cached is not None:
        return cached

    messages: List[Dict[str, Any]] = []
    pending_tools: List[str] = []
    ku_map: Dict[str, Dict[str, Any]] = {}
    ku_ord = [0]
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
        if ptype in ("function_call_output", "custom_tool_call_output"):
            raw_out = p.get("output")
            out_txt = raw_out if isinstance(raw_out, str) else json.dumps(raw_out, ensure_ascii=False)
            _extract_ku_refs_from_text(out_txt[:32000], ku_map, ku_ord, "agent_read", is_tool_ctx=True)
            continue
        if ptype in ("custom_tool_call", "function_call"):
            tname = str(p.get("name") or "tool")
            raw_in = str(p.get("input") or p.get("arguments") or "").strip()
            _extract_ku_refs_from_text(raw_in[:16000], ku_map, ku_ord, "agent_read", is_tool_ctx=True)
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
            text = _extract_codex_user_text(p)
            if not text or _is_injected_user_prompt(text):
                continue
            key = text[:200]
            if messages and messages[-1]["role"] == "user" and messages[-1]["raw_head"] == key:
                continue
            pending_tools = []
            _extract_ku_refs_from_text(text, ku_map, ku_ord, "user", is_tool_ctx=False)
        else:
            _extract_ku_refs_from_text(text, ku_map, ku_ord, "assistant", is_tool_ctx=False)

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
    messages = transcript_rows(messages, os.path.basename(fp)) if history else messages[-cap:]
    res = {
        "ok": True,
        "available": True,
        "tool": "codex",
        "source_file": os.path.basename(fp),
        "sig": tok,
        "message_count": len(messages),
        "messages": messages,
        "ku_refs": _finalize_ku_refs(ku_map),
        "live_activity": live_activity,
        "meta": {
            "model": last_model,
            "tokens": last_tokens,
            "last_update_at": last_ts,
        },
    }
    _cache_put("codex", fp, cap, sig, res)
    return res


def _parse_codex_side_file(fp: str, cap: int = 80) -> Tuple[List[Dict[str, Any]], str, str, Dict[str, int]]:
    messages: List[Dict[str, Any]] = []
    pending_tools: List[str] = []
    ku_map: Dict[str, Dict[str, Any]] = {}
    ku_ord = [0]
    last_model = ""
    last_ts = ""
    last_tokens: Dict[str, int] = {}
    for ln in _read_jsonl_tail_lines(fp, max_bytes=2 * 1024 * 1024):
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
        if otype == "event_msg" and str(p.get("type") or "") == "token_count":
            info = p.get("info") if isinstance(p.get("info"), dict) else {}
            lu = info.get("last_token_usage") if isinstance(info.get("last_token_usage"), dict) else {}
            if lu:
                last_tokens = {
                    "input": int(lu.get("input_tokens") or 0),
                    "output": int(lu.get("output_tokens") or 0),
                    "cache": int(lu.get("cached_input_tokens") or 0),
                }
            continue
        if otype != "response_item":
            continue
        if o.get("timestamp"):
            last_ts = str(o.get("timestamp"))
        ptype = p.get("type")
        if ptype in ("function_call_output", "custom_tool_call_output"):
            raw_out = p.get("output")
            out_txt = raw_out if isinstance(raw_out, str) else json.dumps(raw_out, ensure_ascii=False)
            _extract_ku_refs_from_text(out_txt[:32000], ku_map, ku_ord, "agent_read", is_tool_ctx=True)
            continue
        if ptype in ("custom_tool_call", "function_call"):
            tname = str(p.get("name") or "tool")
            raw_in = str(p.get("input") or p.get("arguments") or "").strip()
            _extract_ku_refs_from_text(raw_in[:16000], ku_map, ku_ord, "agent_read", is_tool_ctx=True)
            raw_compact = raw_in.replace("\n", " ").strip()
            hint = (": " + raw_compact[:64] + ("..." if len(raw_compact) > 64 else "")) if raw_compact else ""
            pending_tools.append(redact_secrets(tname + hint))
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
            text = _extract_codex_user_text(p)
            if not text or _is_injected_user_prompt(text):
                continue
            pending_tools = []
        redacted = redact_secrets(text)
        truncated = len(redacted) > _MAX_MSG_CHARS
        if truncated:
            redacted = redacted[:_MAX_MSG_CHARS] + "\n...(内容过长已截断)"
        msg_tools = pending_tools[-8:] if (role == "assistant" and pending_tools) else []
        if role == "assistant":
            pending_tools = []
        messages.append({
            "role": role,
            "text": redacted,
            "tools": msg_tools,
            "ts": o.get("timestamp") or "",
            "truncated": truncated,
        })
    return messages[-max(10, min(cap, 200)):], last_model, last_ts, last_tokens


def list_codex_side_threads(pane_pid: int = 0, cwd: str = "", thread_id: str = "", limit: int = 80) -> Dict[str, Any]:
    """List all open forked Codex /side rollout JSONLs for a pane and return active messages."""
    candidates, _ = _list_open_jsonl_for_pid(pane_pid, "/.codex/sessions/")
    side_rows: List[Tuple[float, int, str, Dict[str, Any]]] = []
    main_id = ""
    for mt, sz, fp in candidates:
        kind, pl = _classify_codex_rollout(fp)
        if kind == "main" and not main_id:
            main_id = str(pl.get("id") or "")
        elif kind == "side":
            side_rows.append((mt, sz, fp, pl))
    side_rows.sort(key=lambda x: (x[0], x[1]), reverse=True)
    threads: List[Dict[str, Any]] = []
    fp_by_id: Dict[str, str] = {}
    for mt, sz, fp, pl in side_rows:
        tid = str(pl.get("id") or os.path.basename(fp))
        fp_by_id[tid] = fp
        title = str(pl.get("thread_name") or "").strip()
        if not title:
            msgs_preview, _, _, _ = _parse_codex_side_file(fp, cap=12)
            first_u = next((m.get("text", "") for m in msgs_preview if m.get("role") == "user" and m.get("text")), "")
            first_u = re.sub(r"\s+", " ", first_u).strip()
            title = (first_u[:28] + "…") if len(first_u) > 28 else (first_u or tid[:8])
        threads.append({
            "id": tid,
            "title": title,
            "parent_id": str(pl.get("forked_from_id") or ""),
            "updated_at": mt,
            "size": sz,
            "source_file": os.path.basename(fp),
        })
    active_id = str(thread_id or "").strip()
    if active_id not in fp_by_id and threads:
        active_id = threads[0]["id"]
    messages: List[Dict[str, Any]] = []
    model = ""
    last_ts = ""
    last_tokens: Dict[str, int] = {}
    if active_id and active_id in fp_by_id:
        messages, model, last_ts, last_tokens = _parse_codex_side_file(fp_by_id[active_id], cap=limit)
    return {
        "ok": True,
        "native": True,
        "tool": "codex",
        "main_id": main_id,
        "threads": threads,
        "active_id": active_id,
        "messages": messages,
        "meta": {"model": model, "last_update_at": last_ts, "tokens": last_tokens},
    }


def _find_claude_jsonl(cwd: str, pane_pid: int = 0) -> Optional[str]:
    if pane_pid > 0:
        bound = _find_open_jsonl_for_pid(pane_pid, "/.claude/projects/")
        if bound:
            return bound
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


def _parse_claude_transcript(cwd: str, limit: int = 80, pane_pid: int = 0, if_sig: str = "", history: bool = False) -> Dict[str, Any]:
    fp = _find_claude_jsonl(cwd, pane_pid=pane_pid) if pane_pid else _find_claude_jsonl(cwd)
    if not fp:
        return {"ok": True, "available": False, "tool": "claude", "messages": [], "message": "未找到匹配的 Claude Code 会话记录文件"}
    cap = 1000 if history else max(10, min(limit, 200))
    sig, cached = _cache_get("claude", fp, cap)
    tok = _sig_token(sig, os.path.basename(fp)) if sig else ""
    if if_sig and tok and if_sig == tok:
        return {"ok": True, "available": True, "tool": "claude", "unchanged": True, "sig": tok}
    if cached is not None:
        return cached

    messages: List[Dict[str, Any]] = []
    pending_tools: List[str] = []
    ku_map: Dict[str, Dict[str, Any]] = {}
    ku_ord = [0]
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
        if o.get("isSidechain"):
            continue
        if typ == "user":
            raw_msg = o.get("message")
            raw_cnt = raw_msg.get("content") if isinstance(raw_msg, dict) else None
            if isinstance(raw_cnt, list):
                for _b in raw_cnt:
                    if isinstance(_b, dict) and _b.get("type") == "tool_result":
                        _rc = _b.get("content")
                        _rt = _rc if isinstance(_rc, str) else json.dumps(_rc, ensure_ascii=False)
                        _extract_ku_refs_from_text(_rt[:32000], ku_map, ku_ord, "agent_read", is_tool_ctx=True)
            if _is_claude_non_user_entry(o):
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
                    try:
                        _extract_ku_refs_from_text(json.dumps(b.get("input") or {}, ensure_ascii=False)[:16000], ku_map, ku_ord, "agent_read", is_tool_ctx=True)
                    except (TypeError, ValueError):
                        pass
                    tool_notes.append(redact_secrets(_summarize_claude_tool_use(b)))
        text = strip_ansi("\n\n".join(parts)).strip()
        if typ == "user" and _is_injected_user_prompt(text):
            continue
        if text:
            _extract_ku_refs_from_text(text, ku_map, ku_ord, "user" if typ == "user" else "assistant", is_tool_ctx=False)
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
    messages = transcript_rows(messages, os.path.basename(fp)) if history else messages[-cap:]
    res = {
        "ok": True,
        "available": True,
        "tool": "claude",
        "source_file": os.path.basename(fp),
        "sig": tok,
        "message_count": len(messages),
        "messages": messages,
        "ku_refs": _finalize_ku_refs(ku_map),
        "live_activity": live_activity,
        "meta": {
            "model": last_model,
            "tokens": last_tokens,
            "last_update_at": last_ts,
        },
    }
    _cache_put("claude", fp, cap, sig, res)
    return res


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
    # Strip trailing metadata/system blocks if tags aren't exact.
    cleaned = re.sub(r"<ADDITIONAL_METADATA>.*?</ADDITIONAL_METADATA>", "", raw or "", flags=re.DOTALL)
    cleaned = re.sub(r"<USER_SETTINGS_CHANGE>.*?</USER_SETTINGS_CHANGE>", "", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r"<SYSTEM_MESSAGE>.*?</SYSTEM_MESSAGE>", "", cleaned, flags=re.DOTALL)
    cleaned = re.sub(r"<CONTEXT_SUMMARY>.*?</CONTEXT_SUMMARY>", "", cleaned, flags=re.DOTALL)
    return cleaned.strip()


def _parse_agy_transcript(cwd: str, pane_pid: int = 0, limit: int = 80, if_sig: str = "", history: bool = False) -> Dict[str, Any]:
    fp = _find_agy_transcript(cwd, pane_pid=pane_pid)
    if not fp:
        return {
            "ok": True,
            "available": False,
            "tool": "agy",
            "messages": [],
            "message": "未找到匹配的 agy 会话记录文件（请切到「终端」视图查看）",
        }
    cap = 1000 if history else max(10, min(limit, 200))
    sig, cached = _cache_get("agy", fp, cap)
    tok = _sig_token(sig, fp) if sig else ""
    if if_sig and tok and if_sig == tok:
        return {"ok": True, "available": True, "tool": "agy", "unchanged": True, "sig": tok}
    if cached is not None:
        return cached

    messages: List[Dict[str, Any]] = []
    pending_tools: List[str] = []
    ku_map: Dict[str, Dict[str, Any]] = {}
    ku_ord = [0]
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
            src = str(o.get("source") or "").strip().upper()
            if src and src != "USER_EXPLICIT":
                continue
            txt = _clean_agy_user_content(str(o.get("content") or ""))
            if not txt or _is_injected_user_prompt(txt):
                continue
            pending_tools = []
            _extract_ku_refs_from_text(txt, ku_map, ku_ord, "user", is_tool_ctx=False)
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
                        if targs:
                            try:
                                _t_raw = targs if isinstance(targs, str) else json.dumps(targs, ensure_ascii=False)
                                _extract_ku_refs_from_text(_t_raw[:16000], ku_map, ku_ord, "agent_read", is_tool_ctx=True)
                            except (TypeError, ValueError):
                                pass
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
            _extract_ku_refs_from_text(content, ku_map, ku_ord, "assistant", is_tool_ctx=False)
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
        else:
            raw_step = o.get("output") or o.get("result") or o.get("content")
            if raw_step:
                _st = raw_step if isinstance(raw_step, str) else json.dumps(raw_step, ensure_ascii=False)
                _extract_ku_refs_from_text(_st[:24000], ku_map, ku_ord, "agent_read", is_tool_ctx=True)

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
    messages = transcript_rows(messages, os.path.basename(fp)) if history else messages[-cap:]
    res = {
        "ok": True,
        "available": True,
        "tool": "agy",
        "source_file": conv_id[:8] + "/transcript",
        "sig": tok,
        "message_count": len(messages),
        "messages": messages,
        "ku_refs": _finalize_ku_refs(ku_map),
        "live_activity": live_activity,
        "meta": {
            "model": last_model,
            "tokens": last_tokens,
            "last_update_at": last_step_ts,
        },
    }
    _cache_put("agy", fp, cap, sig, res)
    return res


def read_transcript(tool: str, cwd: str, limit: int = 80, pane_pid: int = 0, if_sig: str = "", history: bool = False) -> Dict[str, Any]:
    t = (tool or "").strip().lower()
    if t == "codex":
        return _parse_codex_transcript(cwd, limit=limit, pane_pid=pane_pid, if_sig=if_sig, history=history)
    if t == "claude":
        return _parse_claude_transcript(cwd, limit=limit, pane_pid=pane_pid, if_sig=if_sig, history=history)
    if t == "agy":
        return _parse_agy_transcript(cwd, pane_pid=pane_pid, limit=limit, if_sig=if_sig, history=history)
    return {
        "ok": True,
        "available": False,
        "tool": t,
        "messages": [],
        "message": "该工具暂无结构化对话记录，请直接在「终端」视图中查看（可调大行数至 500）。",
    }


def search_transcripts(panes: List[Dict[str, Any]], query: str, limit: int = 24) -> List[Dict[str, Any]]:
    """Search active/recent session transcripts for a keyword (reuses stat cache)."""
    q = (query or "").strip().lower()
    if len(q) < 2:
        return []
    hits: List[Dict[str, Any]] = []
    for p in panes[:40]:
        tool = str(p.get("tool") or "").lower()
        if not supports_transcript(tool):
            continue
        cwd = str(p.get("cwd") or "")
        pid = int(p.get("pane_pid") or 0)
        res = read_transcript(tool, cwd, limit=60, pane_pid=pid)
        if not res.get("available"):
            continue
        for idx, m in enumerate(reversed(res.get("messages") or [])):
            txt = str(m.get("text") or "")
            pos = txt.lower().find(q)
            if pos >= 0:
                start = max(0, pos - 40)
                end = min(len(txt), pos + len(q) + 80)
                snip = txt[start:end].replace("\n", " ").strip()
                if start > 0:
                    snip = "…" + snip
                if end < len(txt):
                    snip = snip + "…"
                hits.append({
                    "remote_key": p.get("remote_key") or ("local::{}".format(p.get("pane_id", ""))),
                    "node_id": p.get("node_id") or "local",
                    "pane_id": p.get("pane_id") or "",
                    "session": p.get("session") or "",
                    "tool": tool,
                    "role": m.get("role") or "assistant",
                    "ts": m.get("ts") or "",
                    "snippet": redact_secrets(snip),
                    "msg_offset": idx,
                })
                if len(hits) >= limit:
                    return hits
                break  # top hit per session keeps results diverse
    return hits
