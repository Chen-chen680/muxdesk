"""Zero-dependency line-delimited JSON-RPC 2.0 stdio MCP server for MuxDesk Memory.

Protocol invariants:
- Strictly newline-delimited JSON-RPC 2.0 on stdin/stdout (NO Content-Length headers).
- Zero logs/warnings/banners written to stdout; diagnostics go strictly to stderr.
- Exposes bounded, schema-validated tools:
  1) ``memory_search``: read-only recall wrapped in ``<muxdesk_memory_context role="reference_only">``.
  2) ``memory_get``: fetch full bodies for IDs returned by ``memory_search(mode="index")``.
  3) ``memory_propose``: saves reusable cross-session memories (auto-activates by default when Hub ``require_approval=False``).
  4) ``memory_flag_stale``: marks an outdated/conflicting memory without deleting it.
"""

import json
import sys
from typing import Any, Callable, Dict, List, Optional, TextIO

DEFAULT_PROTOCOL_VERSION = "2024-11-05"

MCP_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "memory_search",
        "description": (
            "Search MuxDesk cross-agent long-term memories (gotchas, node quirks, preferences, decisions) "
            "across projects and machines. Uses strict relevance filtering to avoid noisy context. "
            "Use mode='index' for cheap 1-line summaries, then call memory_get(ids) for full details."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Specific search keywords or problem summary"},
                "cwd": {"type": "string", "description": "Optional working directory for project scope matching"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 10, "default": 5},
                "mode": {"type": "string", "enum": ["auto", "index"], "default": "auto"},
            },
            "required": ["query"],
        },
    },
    {
        "name": "memory_get",
        "description": "Fetch full details of specific MuxDesk memory IDs returned by memory_search(mode='index').",
        "inputSchema": {
            "type": "object",
            "properties": {
                "ids": {"type": "array", "items": {"type": "string"}, "description": "Up to 10 memory IDs"},
            },
            "required": ["ids"],
        },
    },
    {
        "name": "memory_propose",
        "description": (
            "Save a durable, reusable cross-session memory into MuxDesk so Claude Code, Codex, and agy stay "
            "continuous across tasks and new projects (auto-activates by default — submit only verified gotchas, "
            "environment quirks, or key decisions; NEVER store secrets, raw logs, PIDs, or temporary branch status)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "content": {"type": "string", "description": "Concise, secret-free lesson or constraint (<= 2000 chars)"},
                "title": {"type": "string", "description": "Short summary title (<= 120 chars)"},
                "scope": {"type": "string", "enum": ["global", "project", "node"], "default": "project"},
                "kind": {
                    "type": "string",
                    "enum": ["gotcha", "preference", "decision", "fact", "procedure"],
                    "default": "gotcha",
                },
                "tags": {"type": "string", "description": "Optional comma-separated bilingual keywords"},
                "cwd": {"type": "string", "description": "Optional working directory for project normalization and readable label"},
                "evidence": {"type": "string", "description": "Brief factual proof (command output, error snippet, or file/line anchor) verifying this lesson"},
                "valid_when": {"type": "string", "description": "Precondition or version boundary where this lesson applies (e.g. 'SQLite 3.6.20' or 'GLIBC < 2.28')"},
                "replaces_id": {"type": "string", "description": "Optional old memory ID this new lesson supersedes (non-destructive hint for human 1-click replacement)"},
            },
            "required": ["content"],
        },
    },
    {
        "name": "memory_flag_stale",
        "description": "Flag a recalled memory as outdated or conflicting with live code/commands (does not delete it).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {"type": "string", "description": "Memory ID to flag"},
                "reason": {"type": "string", "description": "Brief factual discrepancy observed"},
            },
            "required": ["id"],
        },
    },
]


def _jrpc_ok(req_id: Any, result: Dict[str, Any]) -> Dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def _jrpc_err(req_id: Any, code: int, message: str) -> Dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": int(code), "message": str(message)}}


def handle_mcp_request(
    msg: Dict[str, Any],
    search_fn: Callable[[Dict[str, Any]], Dict[str, Any]],
    propose_fn: Callable[[Dict[str, Any]], Dict[str, Any]],
    version: str = "0.3.33",
    get_fn: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
    flag_stale_fn: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
) -> Optional[Dict[str, Any]]:
    """Handle one parsed JSON-RPC 2.0 request dict; return None for notifications."""
    if not isinstance(msg, dict):
        return _jrpc_err(None, -32600, "Invalid Request")
    method = str(msg.get("method") or "")
    has_id = "id" in msg
    req_id = msg.get("id")
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}

    # Notifications never receive a response.
    if not has_id or method.startswith("notifications/"):
        return None

    if method == "initialize":
        proto = str(params.get("protocolVersion") or DEFAULT_PROTOCOL_VERSION)
        return _jrpc_ok(
            req_id,
            {
                "protocolVersion": proto,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "muxdesk-memory", "version": version},
            },
        )

    if method == "ping":
        return _jrpc_ok(req_id, {})

    if method == "tools/list":
        return _jrpc_ok(req_id, {"tools": MCP_TOOLS})

    if method == "tools/call":
        name = str(params.get("name") or "")
        args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        if name == "memory_search":
            query = str(args.get("query") or "").strip()
            if not query:
                return _jrpc_ok(
                    req_id,
                    {"content": [{"type": "text", "text": "Error: query is required"}], "isError": True},
                )
            try:
                res = search_fn(args)
            except Exception as exc:
                return _jrpc_ok(
                    req_id,
                    {"content": [{"type": "text", "text": "Error: {}".format(exc)}], "isError": True},
                )
            if not res.get("ok"):
                return _jrpc_ok(
                    req_id,
                    {"content": [{"type": "text", "text": "Error: {}".format(res.get("error") or "search failed")}], "isError": True},
                )
            text = str(res.get("context_block") or "").strip()
            if not text:
                text = "No matching active memories found."
            return _jrpc_ok(req_id, {"content": [{"type": "text", "text": text}], "isError": False})

        if name == "memory_propose":
            content = str(args.get("content") or "").strip()
            if not content:
                return _jrpc_ok(
                    req_id,
                    {"content": [{"type": "text", "text": "Error: content is required"}], "isError": True},
                )
            try:
                res = propose_fn(args)
            except Exception as exc:
                return _jrpc_ok(
                    req_id,
                    {"content": [{"type": "text", "text": "Error: {}".format(exc)}], "isError": True},
                )
            if not res.get("ok"):
                return _jrpc_ok(
                    req_id,
                    {"content": [{"type": "text", "text": "Error: {}".format(res.get("error") or "propose failed")}], "isError": True},
                )
            if res.get("suppressed"):
                msg_out = "Skipped: this conclusion was marked do-not-reingest by the user."
            elif res.get("deduped"):
                msg_out = "Deduped: identical memory already exists."
            elif (res.get("item") or {}).get("status") == "active":
                msg_out = "Saved and activated memory (id={}).".format((res.get("item") or {}).get("id", ""))
            else:
                msg_out = "Submitted memory candidate into pending review queue."
            return _jrpc_ok(req_id, {"content": [{"type": "text", "text": msg_out}], "isError": False})

        if name == "memory_get":
            ids = args.get("ids") if isinstance(args.get("ids"), list) else []
            if not ids or get_fn is None:
                return _jrpc_ok(req_id, {"content": [{"type": "text", "text": "Error: ids list required"}], "isError": True})
            try:
                res = get_fn(args)
            except Exception as exc:
                return _jrpc_ok(req_id, {"content": [{"type": "text", "text": "Error: {}".format(exc)}], "isError": True})
            txt = str(res.get("context_block") or "").strip() or "No matching memories found."
            return _jrpc_ok(req_id, {"content": [{"type": "text", "text": txt}], "isError": not bool(res.get("ok", True))})

        if name == "memory_flag_stale":
            mid = str(args.get("id") or "").strip()
            if not mid or flag_stale_fn is None:
                return _jrpc_ok(req_id, {"content": [{"type": "text", "text": "Error: id required"}], "isError": True})
            try:
                res = flag_stale_fn(args)
            except Exception as exc:
                return _jrpc_ok(req_id, {"content": [{"type": "text", "text": "Error: {}".format(exc)}], "isError": True})
            ok_f = bool(res.get("ok"))
            if not ok_f:
                f_msg = "Error: " + str(res.get("error") or "failed")
            elif res.get("throttled"):
                f_msg = "Memory {} was already flagged recently by the same actor (cooldown active).".format(mid)
            elif res.get("quarantined"):
                f_msg = "Flagged memory {} as stale and auto-archived it (quarantine threshold reached).".format(mid)
            else:
                f_msg = "Flagged memory {} as stale/conflicting (demoted in recall).".format(mid)
            return _jrpc_ok(req_id, {"content": [{"type": "text", "text": f_msg}], "isError": not ok_f})

        return _jrpc_err(req_id, -32602, "Unknown tool: {}".format(name))

    return _jrpc_err(req_id, -32601, "Method not found: {}".format(method))


def serve_mcp_stdio(
    search_fn: Callable[[Dict[str, Any]], Dict[str, Any]],
    propose_fn: Callable[[Dict[str, Any]], Dict[str, Any]],
    in_stream: Optional[TextIO] = None,
    out_stream: Optional[TextIO] = None,
    version: str = "0.3.33",
    get_fn: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
    flag_stale_fn: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
) -> int:
    """Run line-delimited JSON-RPC 2.0 MCP loop until EOF."""
    inp = in_stream if in_stream is not None else sys.stdin
    out = out_stream if out_stream is not None else sys.stdout
    for raw_line in inp:
        line = (raw_line or "").strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            resp = _jrpc_err(None, -32700, "Parse error")
        else:
            resp = handle_mcp_request(msg, search_fn, propose_fn, version=version, get_fn=get_fn, flag_stale_fn=flag_stale_fn)
        if resp is not None:
            out.write(json.dumps(resp, ensure_ascii=False) + "\n")
            out.flush()
    return 0
