"""Zero-dependency line-delimited JSON-RPC 2.0 stdio MCP server for MuxDesk Memory.

Protocol invariants:
- Strictly newline-delimited JSON-RPC 2.0 on stdin/stdout (NO Content-Length headers).
- Zero logs/warnings/banners written to stdout; diagnostics go strictly to stderr.
- Exposes bounded, schema-validated tools:
  1) ``memory_search``: read-only recall wrapped in ``<muxdesk_memory_context role="reference_only">``.
  2) ``memory_get``: fetch full bodies for IDs returned by ``memory_search(mode="index")``.
  3) ``memory_propose``: saves reusable cross-session memories (auto-activates by default when Hub ``require_approval=False``).
  4) ``memory_flag_stale``: marks an outdated/conflicting memory without deleting it.
  5) memory_feedback: record explicit adoption or verification.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.parse
from typing import Any, Callable, Dict, List, Optional, TextIO

from .memory_recall import (
    _BM25Index, format_context_block, memory_details, normalize_project_key,
    rank_memories, resolve_snapshot_alias,
)

DEFAULT_PROTOCOL_VERSION = "2024-11-05"

MCP_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "memory_search",
        "description": (
            "Search MuxDesk cross-agent long-term memories (gotchas, node quirks, preferences, decisions) "
            "in this project, directory, node and global scope. Set cross_project=true only for external examples. "
            "Use mode='index' for cheap 1-line summaries, then call memory_get(ids) for full details."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "cross_project": {"type": "boolean", "default": False},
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
                "cwd": {"type": "string", "description": "Use the same cwd as the search"},
                "cross_project": {"type": "boolean", "default": False},
                "ids": {"type": "array", "minItems": 1, "maxItems": 10, "items": {"type": "string"}, "description": "Up to 10 memory IDs"},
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
                    "enum": ["gotcha", "preference", "decision", "fact", "procedure", "incident"],
                    "default": "gotcha",
                },
                "ttl_days": {"type": "number", "minimum": 0, "description": "Hard expiry in days, 0 means no expiry. Incident default 7."},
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
        "name": "memory_feedback",
        "description": "Report adopted when a memory was actually used, verified only after confirming with a live check. Never report a mere search hit.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {"type": "string"}, "event": {"type": "string", "enum": ["adopted", "verified"]},
                "cwd": {"type": "string"}, "cross_project": {"type": "boolean", "default": False},
            },
            "required": ["id", "event"],
        },
    },
    {
        "name": "memory_flag_stale",
        "description": "Flag a recalled memory as outdated or conflicting with live code/commands (does not delete it).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "id": {"type": "string", "description": "Memory ID to flag"},
                "cwd": {"type": "string"}, "cross_project": {"type": "boolean", "default": False},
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
    version: str = "0.3.41",
    get_fn: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
    flag_stale_fn: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
    feedback_fn: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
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
            if not 1 <= len(ids) <= 10 or get_fn is None:
                return _jrpc_ok(req_id, {"content": [{"type": "text", "text": "Error: 1-10 IDs required"}], "isError": True})
            try:
                res = get_fn(args)
            except Exception as exc:
                return _jrpc_ok(req_id, {"content": [{"type": "text", "text": "Error: {}".format(exc)}], "isError": True})
            txt = str(res.get("context_block") or res.get("error") or "").strip() or "No matching memories found."
            return _jrpc_ok(req_id, {"content": [{"type": "text", "text": txt}], "isError": not bool(res.get("ok", True))})

        if name == "memory_feedback":
            if not args.get("id") or args.get("event") not in ("adopted", "verified") or not feedback_fn:
                return _jrpc_err(req_id, -32602, "id and valid event required")
            try:
                res = feedback_fn(args)
            except Exception as exc:
                res = {"error": str(exc)}
            txt = "Feedback recorded." if res.get("ok") else "Error: " + str(res.get("error") or "failed")
            return _jrpc_ok(req_id, {"content": [{"type": "text", "text": txt}], "isError": not res.get("ok")})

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
    version: str = "0.3.41",
    get_fn: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
    flag_stale_fn: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
    feedback_fn: Optional[Callable[[Dict[str, Any]], Dict[str, Any]]] = None,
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
            resp = handle_mcp_request(msg, search_fn, propose_fn, version=version, get_fn=get_fn, flag_stale_fn=flag_stale_fn, feedback_fn=feedback_fn)
        if resp is not None:
            out.write(json.dumps(resp, ensure_ascii=False) + "\n")
            out.flush()
    return 0

def offline_memory(snapshot, params):
    """Return read-only search or detail results for the requested node."""
    nid = params["node"]
    if snapshot.get("node_id") != nid:
        return {"ok": True, "items": [], "context_block": "", "offline": True}
    pk = resolve_snapshot_alias(snapshot, params.get("cwd")) or params["project_key"]
    docs = snapshot.get("items") or []
    now = time.time()
    if "ids" in params:
        items = memory_details(docs, params["ids"].split(","), pk, nid, params["scope"] == "all", now)
        mode = "full"
    else:
        items = rank_memories(docs, _BM25Index(docs), params["q"], pk, nid, params["scope"],
                              "", True, params["limit"], now)
        mode = params["mode"]
    return {"ok": True, "offline": True, "project_matched": bool(pk and not pk.startswith("node:")), "items": items,
            "context_block": format_context_block(items, mode=mode)}


def memory_request(http, action, args, default_cwd, node, snapshot_path=None):
    """Shared CLI/MCP request construction for the installed and standalone clients."""
    cwd = os.path.realpath(args.get("cwd") or default_cwd)
    pk, _ = normalize_project_key(cwd, node)
    params = {"cwd": cwd, "node": node, "project_key": (args.get("project_key") or pk)[:180],
              "scope": "all" if args.get("cross_project") is True else "current"}
    if action in ("search", "get"):
        path = "/api/memories"
        if action == "search":
            params.update(q=str(args.get("query") or "").strip(), limit=max(1, min(50, int(args.get("limit") or 5))),
                          mode="index" if args.get("mode") == "index" else "auto", record_hit="1")
            if not params["q"]:
                return {"ok": False, "error": "query is required"}
        else:
            path += "/get"
            params["ids"] = ",".join(str(x).strip() for x in args["ids"][:10] if str(x).strip())
        try:
            return http("GET", path + "?" + urllib.parse.urlencode(params))
        except urllib.error.HTTPError:
            raise
        except OSError:
            if not snapshot_path or not os.path.isfile(snapshot_path):
                raise
            with open(snapshot_path, encoding="utf-8") as f:
                return offline_memory(json.load(f), params)

    if action == "propose":
        scope = args.get("scope") or "project"
        data = {k: args[k] for k in ("content", "title", "kind", "tags", "evidence", "valid_when",
                                      "replaces_id", "ttl_days") if k in args}
        data.update(scope=scope, scope_key=pk if scope == "project" else "", node_id=node,
                    cwd=cwd, tool="mcp", run_git=False)
        return http("POST", "/api/memories", data)
    data = dict(params, id=args["id"], node_id=node, tool="mcp")
    if action == "feedback":
        data["event"] = args["event"]
    else:
        data["reason"] = args.get("reason", "")
    return http("POST", "/api/memories/" + action, data)


def serve_memory_client(http, cwd, node, version, snapshot_path=None):
    def callback(action):
        def call(args):
            if action == "search":
                args = dict(args, limit=min(int(args.get("limit") or 5), 10))
            return memory_request(http, action, args, cwd, node, snapshot_path)
        return call

    return serve_mcp_stdio(callback("search"), callback("propose"), version=version,
                           get_fn=callback("get"), flag_stale_fn=callback("flag_stale"),
                           feedback_fn=callback("feedback"))
