"""Zero-dependency line-delimited JSON-RPC 2.0 stdio MCP server for MuxDesk Memory.

Protocol invariants:
- Strictly newline-delimited JSON-RPC 2.0 on stdin/stdout (NO Content-Length headers).
- Zero logs/warnings/banners written to stdout; diagnostics go strictly to stderr.
- Exposes only two bounded, schema-validated tools:
  1) ``memory_search``: read-only recall wrapped in ``<muxdesk_memory_context role="reference_only">``.
  2) ``memory_propose``: always submits ``status="pending"`` candidates (never writes active directly).
"""

import json
import sys
from typing import Any, Callable, Dict, List, Optional, TextIO

DEFAULT_PROTOCOL_VERSION = "2024-11-05"

MCP_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "memory_search",
        "description": (
            "Search MuxDesk long-term cross-agent memories (gotchas, node quirks, preferences, decisions). "
            "Returns reference-only facts wrapped in <muxdesk_memory_context role=\"reference_only\">."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Search keywords or problem summary"},
                "cwd": {"type": "string", "description": "Optional working directory for project scope matching"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 10, "default": 5},
            },
            "required": ["query"],
        },
    },
    {
        "name": "memory_propose",
        "description": (
            "Propose a reusable cross-session memory candidate into MuxDesk's human pending review queue "
            "(never activates automatically). Use only for durable gotchas, environment quirks, or key decisions."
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
                "cwd": {"type": "string", "description": "Optional working directory for project normalization"},
            },
            "required": ["content"],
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
    version: str = "0.3.12",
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
            msg_out = "Deduped: identical memory already exists." if res.get("deduped") else "Submitted memory candidate into pending review queue."
            return _jrpc_ok(req_id, {"content": [{"type": "text", "text": msg_out}], "isError": False})

        return _jrpc_err(req_id, -32602, "Unknown tool: {}".format(name))

    return _jrpc_err(req_id, -32601, "Method not found: {}".format(method))


def serve_mcp_stdio(
    search_fn: Callable[[Dict[str, Any]], Dict[str, Any]],
    propose_fn: Callable[[Dict[str, Any]], Dict[str, Any]],
    in_stream: Optional[TextIO] = None,
    out_stream: Optional[TextIO] = None,
    version: str = "0.3.12",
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
            resp = handle_mcp_request(msg, search_fn, propose_fn, version=version)
        if resp is not None:
            out.write(json.dumps(resp, ensure_ascii=False) + "\n")
            out.flush()
    return 0
