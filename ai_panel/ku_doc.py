"""Optional read-only knowledge base (`ku-doc`) integration via local CLI.

Zero external dependencies and zero hardcoded internal hosts: discovers an
already-installed `ku` / `ku-linux-amd64` CLI binary from config, env, or
standard skill directories, and surfaces clean fallback errors when the CLI is
absent or authentication is not active.
"""

import csv
import io
import json
import os
import re
import shutil
import subprocess
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

from .sanitizer import redact_secrets

_MAX_CONTENT_CHARS = 262144
_MAX_DST_ROWS = 200
_CLI_TIMEOUT = 12.0


def find_ku_bin(cfg: Optional[Dict[str, Any]] = None) -> str:
    ku_cfg = (cfg or {}).get("ku_doc") or {}
    home = os.path.expanduser("~")
    cands = [
        str(ku_cfg.get("bin") or "").strip(),
        os.environ.get("KU_DOC_BIN", "").strip(),
        os.path.join(home, ".claude", "skills", "ku-doc-manage", "bin", "ku-linux-amd64"),
        os.path.join(home, ".gemini", "config", "skills", "ku-doc-manage", "bin", "ku-linux-amd64"),
        os.path.join(home, ".claude", "skills", "ku-doc-manage", "bin", "ku"),
        os.path.join(home, ".gemini", "config", "skills", "ku-doc-manage", "bin", "ku"),
        shutil.which("ku") or "",
    ]
    for c in cands:
        if not c:
            continue
        p = os.path.expanduser(c)
        if os.path.isfile(p) and os.access(p, os.X_OK):
            # Prefer real binary over wrapper script when sibling binary exists.
            sib = os.path.join(os.path.dirname(p), "ku-linux-amd64")
            if os.path.basename(p) == "ku" and os.path.isfile(sib) and os.access(sib, os.X_OK):
                return sib
            return p
    return ""


def parse_ku_url(url: str) -> Dict[str, str]:
    raw = (url or "").strip()
    if not raw or not re.match(r"^https?://", raw, re.IGNORECASE):
        return {}
    parsed = urlparse(raw)
    qs = parse_qs(parsed.query)
    if qs.get("tb") and (qs.get("type", [""])[0] or "").lower() == "dst":
        tb_val = qs["tb"][0]
        if "_" in tb_val:
            dist_id, view_id = tb_val.split("_", 1)
            return {"kind": "datasheet", "url": raw, "dist_id": dist_id, "view_id": view_id}
        return {"kind": "datasheet", "url": raw, "dist_id": tb_val, "view_id": ""}
    parts = [seg for seg in parsed.path.split("/") if seg]
    if len(parts) >= 4 and parts[0].lower() == "knowledge":
        return {"kind": "doc", "url": raw, "repo_id": parts[2], "doc_id": parts[3]}
    if len(parts) == 3 and parts[0].lower() == "knowledge":
        return {"kind": "repo", "url": raw, "repo_id": parts[2], "doc_id": ""}
    return {"kind": "unknown", "url": raw}


def _extract_json_payload(stdout: str) -> Any:
    txt = (stdout or "").strip()
    if not txt:
        return None
    try:
        return json.loads(txt)
    except ValueError:
        pass
    # Strip any leading diagnostic lines emitted before JSON.
    for ch in ("{", "["):
        idx = txt.find(ch)
        if idx >= 0:
            try:
                return json.loads(txt[idx:])
            except ValueError:
                pass
    return None


def _run_ku(ku_bin: str, args: List[str]) -> Tuple[int, Any, str, bool]:
    if not ku_bin:
        return 127, None, "未检测到本机 ku-doc CLI（可直接点击 ↗ 在浏览器打开）", False
    try:
        proc = subprocess.run(
            [ku_bin] + args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            universal_newlines=True,
            timeout=_CLI_TIMEOUT,
        )
    except subprocess.TimeoutExpired:
        return 124, None, "ku-doc 查询超时（12s），请稍后重试或点击 ↗ 在浏览器打开", False
    except OSError as exc:
        return 1, None, "调用 ku-doc 失败: {}".format(exc), False

    combined = (proc.stderr or "") + "\n" + (proc.stdout or "")
    auth_err = bool(re.search(r"authentication|unauthorized|\b401\b|failed to get token|token获取失败|请先登录", combined, re.IGNORECASE))
    payload = _extract_json_payload(proc.stdout)
    if proc.returncode != 0 and payload is None:
        if auth_err:
            return proc.returncode, None, "知识库认证未就绪，请先在终端完成 ku-doc 登录后再预览，或点击 ↗ 在浏览器打开。", True
        msg = (proc.stderr or proc.stdout or "ku-doc 调用失败").strip().splitlines()
        return proc.returncode, None, redact_secrets(msg[-1][:240]) if msg else "ku-doc 调用失败", False
    return proc.returncode, payload, "", auth_err


def _pick_list(payload: Any) -> List[Dict[str, Any]]:
    if isinstance(payload, list):
        return [x for x in payload if isinstance(x, dict)]
    if isinstance(payload, dict):
        for k in ("data", "result", "docs", "items", "list", "records", "elements"):
            v = payload.get(k)
            if isinstance(v, list):
                return [x for x in v if isinstance(x, dict)]
            if isinstance(v, dict):
                sub = _pick_list(v)
                if sub:
                    return sub
    return []


def _norm_doc_item(it: Dict[str, Any]) -> Dict[str, Any]:
    title = str(it.get("title") or it.get("docName") or it.get("name") or it.get("docTitle") or "").strip()
    url = str(it.get("url") or it.get("docUrl") or it.get("link") or "").strip()
    doc_id = str(it.get("docGuid") or it.get("doc_id") or it.get("docId") or it.get("guid") or "").strip()
    repo_id = str(it.get("repositoryGuid") or it.get("repoGuid") or it.get("repo_id") or "").strip()
    updated = str(it.get("updateTime") or it.get("modifyTime") or it.get("viewTime") or "").strip()
    kind = "datasheet" if ("type=dst" in url or "tb=" in url) else "doc"
    return {
        "title": title or doc_id or url or "未命名文档",
        "url": url,
        "doc_id": doc_id,
        "repo_id": repo_id,
        "updated": updated,
        "kind": kind,
    }


def get_status(cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    ku_bin = find_ku_bin(cfg)
    ku_cfg = (cfg or {}).get("ku_doc") or {}
    hosts = [str(h).strip() for h in (ku_cfg.get("hosts") or []) if str(h).strip()]
    return {
        "ok": True,
        "available": bool(ku_bin),
        "bin_name": os.path.basename(ku_bin) if ku_bin else "",
        "hosts": hosts,
    }


def list_recent(cfg: Optional[Dict[str, Any]] = None, limit: int = 12) -> Dict[str, Any]:
    ku_bin = find_ku_bin(cfg)
    rc, payload, err, auth_err = _run_ku(ku_bin, ["query-recent-doc", "-page-size", str(max(1, min(int(limit or 12), 20)))])
    if rc != 0 and payload is None:
        return {"ok": False, "auth_required": auth_err, "error": err}
    items = [_norm_doc_item(x) for x in _pick_list(payload)[:limit]]
    return {"ok": True, "items": items}


def search_docs(query: str, cfg: Optional[Dict[str, Any]] = None, limit: int = 12) -> Dict[str, Any]:
    q = (query or "").strip()
    if not q:
        return {"ok": False, "error": "请输入搜索关键词"}
    ku_bin = find_ku_bin(cfg)
    rc, payload, err, auth_err = _run_ku(
        ku_bin, ["search", "-word", q, "-page-size", str(max(1, min(int(limit or 12), 20)))]
    )
    if rc != 0 and payload is None:
        return {"ok": False, "auth_required": auth_err, "error": err}
    items = [_norm_doc_item(x) for x in _pick_list(payload)[:limit]]
    return {"ok": True, "query": q, "items": items}


def read_doc(url: str = "", doc_id: str = "", cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    ku_bin = find_ku_bin(cfg)
    info = parse_ku_url(url) if url else {}
    if info.get("kind") == "datasheet" and info.get("dist_id"):
        args = ["get-datasheet-records", "-dist-id", info["dist_id"], "-page-size", str(_MAX_DST_ROWS)]
        if info.get("view_id"):
            args += ["-view-id", info["view_id"]]
        rc, payload, err, auth_err = _run_ku(ku_bin, args)
        if rc != 0 and payload is None:
            return {"ok": False, "auth_required": auth_err, "error": err, "url": url}
        recs = _pick_list(payload)
        headers: List[str] = []
        seen = set()
        norm_rows: List[List[str]] = []
        for rec in recs[:_MAX_DST_ROWS]:
            fields = rec.get("fields") if isinstance(rec.get("fields"), dict) else rec
            for k in fields.keys():
                ks = str(k)
                if ks not in seen and len(headers) < 60:
                    seen.add(ks)
                    headers.append(ks)
        for rec in recs[:_MAX_DST_ROWS]:
            fields = rec.get("fields") if isinstance(rec.get("fields"), dict) else rec
            norm_rows.append([
                redact_secrets(json.dumps(fields.get(h), ensure_ascii=False) if isinstance(fields.get(h), (dict, list)) else ("" if fields.get(h) is None else str(fields.get(h))))[:1000]
                for h in headers
            ])
        buf = io.StringIO()
        wr = csv.writer(buf, delimiter="\t", lineterminator="\n")
        if headers:
            wr.writerow(headers)
        for r in norm_rows:
            wr.writerow(r)
        return {
            "ok": True,
            "name": info["dist_id"],
            "path": url,
            "file_type": "table",
            "lang": "ku-dst",
            "content": buf.getvalue()[:_MAX_CONTENT_CHARS],
            "table": {
                "format": "ku-dst",
                "headers": headers,
                "rows": norm_rows,
                "total_rows": len(recs),
                "total_cols": len(headers),
                "shown_rows": len(norm_rows),
                "shown_cols": len(headers),
                "truncated_rows": len(recs) > len(norm_rows),
                "truncated_cols": False,
                "has_header": True,
                "numeric_cols": [False] * len(headers),
            },
        }

    cmd_args = ["query-content", "-protocol", "markdown", "-show-doc-info"]
    if url:
        if not re.match(r"^https?://", url.strip(), re.IGNORECASE):
            return {"ok": False, "error": "仅支持 http(s) 知识库链接"}
        cmd_args += ["-url", url.strip()]
    elif doc_id:
        cmd_args += ["-doc-id", doc_id.strip()]
    else:
        return {"ok": False, "error": "缺少文档 URL 或 doc_id"}

    rc, payload, err, auth_err = _run_ku(ku_bin, cmd_args)
    if rc != 0 and payload is None:
        return {"ok": False, "auth_required": auth_err, "error": err, "url": url}

    title = doc_id or url or "知识库文档"
    content = ""
    if isinstance(payload, dict):
        data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
        doc_info = data.get("docInfo") if isinstance(data.get("docInfo"), dict) else {}
        title = str(doc_info.get("title") or data.get("title") or data.get("name") or title)
        raw_c = data.get("content") or data.get("markdown") or ""
        if isinstance(raw_c, (dict, list)):
            content = json.dumps(raw_c, ensure_ascii=False, indent=2)
        else:
            content = str(raw_c)
    else:
        content = json.dumps(payload, ensure_ascii=False, indent=2) if payload is not None else ""

    content = redact_secrets(content)
    truncated = len(content) > _MAX_CONTENT_CHARS
    return {
        "ok": True,
        "name": title,
        "path": url or doc_id,
        "file_type": "markdown",
        "lang": "markdown",
        "truncated": truncated,
        "content": content[:_MAX_CONTENT_CHARS],
    }
