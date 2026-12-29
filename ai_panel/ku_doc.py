"""Optional read-only knowledge base (`ku-doc`) integration via local CLI.

Zero external dependencies and zero hardcoded internal hosts: discovers an
already-installed `ku` / `ku-linux-amd64` CLI binary from config, env, or
standard skill directories, and surfaces clean fallback errors when the CLI is
absent or authentication is not active.
"""

import csv
import datetime
import getpass
import io
import json
import os
import re
import shutil
import subprocess
import threading
import time
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

from .sanitizer import redact_secrets

_MAX_CONTENT_CHARS = 262144
_MAX_DST_ROWS = 200
_CLI_TIMEOUT = 12.0
_CACHE_TTL_SEC = 60.0
_META_CACHE_TTL_SEC = 300.0
_META_CACHE_MAX = 256
_CACHE_LOCK = threading.Lock()
_STATUS_CACHE: Dict[str, Any] = {"ts": 0.0, "val": None}
_RECENT_CACHE: Dict[str, Any] = {"ts": 0.0, "val": None}
_DOC_META_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_PROXY_ENV_KEYS = ("http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY")


def _cache_doc_meta(doc_id: str = "", url: str = "", name: str = "", repo_name: str = "", updated: str = "", doc_type: str = "", version: Any = None) -> None:
    did = str(doc_id or "").strip()
    u = str(url or "").strip()
    nm = str(name or "").strip()
    if not did and u:
        info = parse_ku_url(u)
        did = str(info.get("doc_id") or "").strip()
    if not nm or nm == did or nm == u or nm == "知识库文档":
        return
    entry = {
        "ok": True,
        "doc_id": did,
        "url": u,
        "name": nm,
        "title": nm,
        "repo_name": str(repo_name or "").strip(),
        "updated": str(updated or "").strip(),
        "doc_type": str(doc_type or "").strip(),
        "version": version,
    }
    now = time.time()
    with _CACHE_LOCK:
        if len(_DOC_META_CACHE) >= _META_CACHE_MAX:
            oldest = sorted(_DOC_META_CACHE.items(), key=lambda kv: kv[1][0])[:32]
            for ok_k, _ in oldest:
                _DOC_META_CACHE.pop(ok_k, None)
        if did:
            _DOC_META_CACHE["doc:" + did] = (now, entry)
        if u:
            _DOC_META_CACHE["url:" + u.split("#", 1)[0].rstrip("/")] = (now, entry)


def _lookup_doc_meta(doc_id: str = "", url: str = "") -> Optional[Dict[str, Any]]:
    did = str(doc_id or "").strip()
    u = str(url or "").strip()
    if not did and u:
        did = str(parse_ku_url(u).get("doc_id") or "").strip()
    now = time.time()
    with _CACHE_LOCK:
        for k in (("doc:" + did) if did else "", ("url:" + u.split("#", 1)[0].rstrip("/")) if u else ""):
            if not k:
                continue
            hit = _DOC_META_CACHE.get(k)
            if hit and (now - hit[0]) < _META_CACHE_TTL_SEC:
                return dict(hit[1])
    return None


def _resolve_username(cfg: Optional[Dict[str, Any]] = None) -> str:
    ku_cfg = (cfg or {}).get("ku_doc") or {}
    u = str(ku_cfg.get("username") or "").strip()
    if u:
        return u
    for k in ("SANDBOX_USERNAME", "USER", "LOGNAME"):
        v = str(os.environ.get(k) or "").strip()
        if v:
            return v
    try:
        return str(getpass.getuser() or "").strip()
    except Exception:
        return ""


def _build_env(cfg: Optional[Dict[str, Any]] = None, bypass_proxy: Optional[bool] = None) -> Dict[str, str]:
    """Build managed global CLI env (injects SANDBOX_USERNAME; optionally strips proxy vars)."""
    ku_cfg = (cfg or {}).get("ku_doc") or {}
    env = dict(os.environ)
    user = _resolve_username(cfg)
    if user and not env.get("SANDBOX_USERNAME"):
        env["SANDBOX_USERNAME"] = user
    extra = ku_cfg.get("env")
    if isinstance(extra, dict):
        for ek, ev in extra.items():
            if ek and ev is not None:
                env[str(ek)] = str(ev)
    want_bypass = ku_cfg.get("bypass_proxy", True) if bypass_proxy is None else bool(bypass_proxy)
    if want_bypass:
        for pk in _PROXY_ENV_KEYS:
            env.pop(pk, None)
    return env


def _fmt_ts(val: Any) -> str:
    if val is None or val == "":
        return ""
    if isinstance(val, (int, float)):
        sec = float(val) / 1000.0 if float(val) > 1e12 else float(val)
        if sec <= 0:
            return ""
        try:
            return datetime.datetime.fromtimestamp(sec).strftime("%Y-%m-%d %H:%M")
        except (OSError, OverflowError, ValueError):
            return ""
    s = str(val).strip()
    if s.isdigit() and len(s) >= 10:
        return _fmt_ts(int(s))
    return s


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


def _run_ku(ku_bin: str, args: List[str], cfg: Optional[Dict[str, Any]] = None) -> Tuple[int, Any, str, bool]:
    if not ku_bin:
        return 127, None, "未检测到本机 ku-doc CLI（可直接点击 ↗ 在浏览器打开）", False
    ku_cfg = (cfg or {}).get("ku_doc") or {}
    first_bypass = bool(ku_cfg.get("bypass_proxy", True))
    attempts = [first_bypass]
    if any(os.environ.get(k) for k in _PROXY_ENV_KEYS):
        attempts.append(not first_bypass)

    proc = None
    for idx, bp in enumerate(attempts):
        try:
            proc = subprocess.run(
                [ku_bin] + args,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                universal_newlines=True,
                timeout=_CLI_TIMEOUT,
                env=_build_env(cfg, bypass_proxy=bp),
            )
        except subprocess.TimeoutExpired:
            return 124, None, "ku-doc 查询超时（12s），请稍后重试或点击 ↗ 在浏览器打开", False
        except OSError as exc:
            return 1, None, "调用 ku-doc 失败: {}".format(exc), False
        comb_try = (proc.stderr or "") + "\n" + (proc.stdout or "")
        if proc.returncode != 0 and idx + 1 < len(attempts) and re.search(r"\bEOF\b|connection reset|proxy|tls handshake|timeout", comb_try, re.IGNORECASE):
            continue
        break

    assert proc is not None
    combined = (proc.stderr or "") + "\n" + (proc.stdout or "")
    auth_err = bool(re.search(r"authentication|unauthorized|\b401\b|failed to get token|token获取失败|请先登录", combined, re.IGNORECASE))
    payload = _extract_json_payload(proc.stdout)
    if proc.returncode != 0 and payload is None:
        if auth_err:
            return proc.returncode, None, "知识库全局认证已失效，请重新完成一次 ku-doc 登录后点「重连」即可对所有会话生效。", True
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


def _strip_hl_tags(s: str) -> str:
    return re.sub(r"</?(?:em|strong|mark|b)>", "", str(s or ""), flags=re.IGNORECASE).strip()


def _norm_doc_item(it: Dict[str, Any]) -> Dict[str, Any]:
    title = _strip_hl_tags(it.get("title") or it.get("docName") or it.get("name") or it.get("docTitle") or "")
    url = str(it.get("url") or it.get("docUrl") or it.get("link") or "").strip()
    doc_id = str(it.get("docGuid") or it.get("doc_id") or it.get("docId") or it.get("guid") or "").strip()
    repo_id = str(it.get("repositoryGuid") or it.get("repoGuid") or it.get("repo_id") or "").strip()
    repo_name = _strip_hl_tags(it.get("repoName") or "")
    summary = re.sub(r"\s+", " ", _strip_hl_tags(it.get("summary") or "")).strip()[:120]
    updated = _fmt_ts(
        it.get("updateTime") or it.get("modifyTime") or it.get("modified")
        or it.get("visitTime") or it.get("viewTime") or it.get("publishTime") or ""
    )
    kind = "datasheet" if ("type=dst" in url or "tb=" in url) else "doc"
    return {
        "title": title or doc_id or url or "未命名文档",
        "url": url,
        "doc_id": doc_id,
        "repo_id": repo_id,
        "repo_name": repo_name,
        "summary": summary,
        "updated": updated,
        "kind": kind,
    }


def get_status(cfg: Optional[Dict[str, Any]] = None, probe: bool = False, refresh: bool = False) -> Dict[str, Any]:
    ku_bin = find_ku_bin(cfg)
    ku_cfg = (cfg or {}).get("ku_doc") or {}
    hosts = [str(h).strip() for h in (ku_cfg.get("hosts") or []) if str(h).strip()]
    user = _resolve_username(cfg)
    base: Dict[str, Any] = {
        "ok": True,
        "available": bool(ku_bin),
        "managed": True,
        "user": user,
        "bin_name": os.path.basename(ku_bin) if ku_bin else "",
        "hosts": hosts,
        "connected": False,
        "auth_required": False,
        "error": "",
    }
    if not ku_bin or not probe:
        with _CACHE_LOCK:
            cached = _STATUS_CACHE.get("val")
            if cached and (time.time() - float(_STATUS_CACHE.get("ts") or 0.0)) < _CACHE_TTL_SEC:
                base.update(cached)
        return base
    now = time.time()
    if not refresh:
        with _CACHE_LOCK:
            cached = _STATUS_CACHE.get("val")
            if cached and (now - float(_STATUS_CACHE.get("ts") or 0.0)) < _CACHE_TTL_SEC:
                base.update(cached)
                return base
    rc, payload, err, auth_err = _run_ku(ku_bin, ["query-recent-doc", "-page-size", "1"], cfg=cfg)
    state = {
        "connected": bool(rc == 0 or payload is not None),
        "auth_required": bool(auth_err),
        "error": "" if (rc == 0 or payload is not None) else err,
    }
    with _CACHE_LOCK:
        _STATUS_CACHE["ts"] = now
        _STATUS_CACHE["val"] = state
    base.update(state)
    return base


def list_recent(cfg: Optional[Dict[str, Any]] = None, limit: int = 12, refresh: bool = False) -> Dict[str, Any]:
    now = time.time()
    if not refresh:
        with _CACHE_LOCK:
            cached = _RECENT_CACHE.get("val")
            if cached and (now - float(_RECENT_CACHE.get("ts") or 0.0)) < _CACHE_TTL_SEC:
                return dict(cached)
    ku_bin = find_ku_bin(cfg)
    rc, payload, err, auth_err = _run_ku(ku_bin, ["query-recent-doc", "-page-size", str(max(1, min(int(limit or 12), 20)))], cfg=cfg)
    if rc != 0 and payload is None:
        with _CACHE_LOCK:
            _STATUS_CACHE["ts"] = now
            _STATUS_CACHE["val"] = {"connected": False, "auth_required": bool(auth_err), "error": err}
        return {"ok": False, "managed": True, "auth_required": auth_err, "error": err}
    items = [_norm_doc_item(x) for x in _pick_list(payload)[:limit]]
    for it in items:
        _cache_doc_meta(url=it.get("url") or "", name=it.get("title") or "", repo_name=it.get("repo_name") or "", updated=it.get("updated") or "")
    res = {"ok": True, "managed": True, "items": items}
    with _CACHE_LOCK:
        _STATUS_CACHE["ts"] = now
        _STATUS_CACHE["val"] = {"connected": True, "auth_required": False, "error": ""}
        _RECENT_CACHE["ts"] = now
        _RECENT_CACHE["val"] = res
    return res


def search_docs(query: str, cfg: Optional[Dict[str, Any]] = None, limit: int = 12) -> Dict[str, Any]:
    q = (query or "").strip()
    if not q:
        return {"ok": False, "error": "请输入搜索关键词"}
    ku_bin = find_ku_bin(cfg)
    lim = str(max(1, min(int(limit or 12), 20)))
    # Support comma-separated multi-keyword queries via `-words` (up to 10 terms).
    parts = [p.strip() for p in re.split(r"[,，]+", q) if p.strip()]
    if len(parts) > 1:
        args = ["search", "-words", ",".join(parts[:10]), "-page-size", lim]
    else:
        args = ["search", "-word", q, "-page-size", lim]
    rc, payload, err, auth_err = _run_ku(ku_bin, args, cfg=cfg)
    if rc != 0 and payload is None:
        return {"ok": False, "managed": True, "auth_required": auth_err, "error": err}
    raw_items = _pick_list(payload)
    # Retry once if the upstream search API occasionally returns an empty page transiently.
    if not raw_items and rc == 0:
        rc2, payload2, _, _ = _run_ku(ku_bin, args, cfg=cfg)
        if rc2 == 0 and payload2 is not None:
            raw_items = _pick_list(payload2)
    items = [_norm_doc_item(x) for x in raw_items[:limit]]
    for it in items:
        _cache_doc_meta(url=it.get("url") or "", name=it.get("title") or "", repo_name=it.get("repo_name") or "", updated=it.get("updated") or "")
    return {"ok": True, "managed": True, "query": q, "items": items}


def _extract_block_text(node: Any) -> List[str]:
    lines: List[str] = []
    if isinstance(node, list):
        for child in node:
            lines.extend(_extract_block_text(child))
    elif isinstance(node, dict):
        t = node.get("text")
        if isinstance(t, str) and t.strip():
            lines.append(t.strip())
        if isinstance(node.get("children"), list):
            sub = _extract_block_text(node["children"])
            if sub:
                btype = str(node.get("type") or "").lower()
                if btype in ("heading", "h1", "h2", "h3", "title"):
                    lines.append("### " + " ".join(sub))
                elif btype in ("list-item", "li"):
                    lines.append("- " + " ".join(sub))
                else:
                    lines.extend(sub)
    return lines


def _extract_doc_content(data: Dict[str, Any]) -> str:
    # Upstream `query-content -protocol markdown` returns Markdown in `result.text` (with `result.content = null`).
    for key in ("text", "markdown"):
        val = data.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    raw_c = data.get("content")
    if isinstance(raw_c, str) and raw_c.strip():
        return raw_c.strip()
    if isinstance(raw_c, (dict, list)):
        extracted = [ln for ln in _extract_block_text(raw_c) if ln.strip()]
        if extracted:
            return "\n\n".join(extracted)
        return json.dumps(raw_c, ensure_ascii=False, indent=2)
    return ""


def _detect_rich_warning(data: Dict[str, Any], content: str) -> Tuple[bool, str]:
    """Return (editable_for_cover, warning_msg) to protect non-Markdown rich docs."""
    raw_c = data.get("content")
    if isinstance(raw_c, list) and raw_c:
        return False, "检测到富格式块/幻灯片演示文档，已禁用全文覆盖以防误删组件（可点击 ↗ 在浏览器编辑）"
    if isinstance(raw_c, dict) and raw_c:
        return False, "检测到结构化富文档，已禁用全文覆盖（可点击 ↗ 在浏览器编辑）"
    # Check structured component markers (not arbitrary prose mentions like "mind-map").
    if re.search(r"<flex[-_]?builder\b|\"resourceType\"\s*:\s*\"flex[-_]?builder\"", (content or "") + "\n" + json.dumps(data.get("docInfo") or {}, ensure_ascii=False), re.IGNORECASE):
        return False, "检测到交互组件标记，已禁用全文覆盖（可改用末尾追加，或点 ↗ 在浏览器编辑）"
    return True, ""


def _resolve_doc_id(url: str = "", doc_id: str = "") -> str:
    d = str(doc_id or "").strip()
    if d:
        return d
    if url:
        info = parse_ku_url(url)
        return str(info.get("doc_id") or "").strip()
    return ""


def _parse_query_doc(payload: Any, fallback_title: str = "") -> Tuple[str, str, Dict[str, Any], str, Any, str]:
    """Extract (title, content, data, doc_id, version, doc_type) from query-content payload."""
    title = fallback_title or "知识库文档"
    if not isinstance(payload, dict):
        return title, (json.dumps(payload, ensure_ascii=False, indent=2) if payload is not None else ""), {}, "", None, ""
    if isinstance(payload.get("result"), dict):
        data = payload["result"]
    elif isinstance(payload.get("data"), dict):
        data = payload["data"]
    else:
        data = payload
    doc_info = data.get("docInfo") if isinstance(data.get("docInfo"), dict) else {}
    title = str(doc_info.get("title") or doc_info.get("name") or data.get("title") or data.get("name") or title)
    did = str(data.get("docGuid") or doc_info.get("docGuid") or "").strip()
    ver = doc_info.get("version")
    dtype = str(doc_info.get("typeDesc") or doc_info.get("type") or "").strip()
    content = _extract_doc_content(data)
    return title, content, data, did, ver, dtype


def check_permission(doc_id: str, cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Best-effort edit permission check for the managed user via `query-permission`."""
    did = str(doc_id or "").strip()
    user = _resolve_username(cfg)
    if not did or not user:
        return {"ok": True, "can_edit": True, "unknown": True, "username": user}
    ku_bin = find_ku_bin(cfg)
    rc, payload, err, auth_err = _run_ku(ku_bin, ["query-permission", "-doc-id", did, "-usernames", user], cfg=cfg)
    if rc != 0 and payload is None:
        return {"ok": False, "can_edit": True, "unknown": True, "auth_required": auth_err, "error": err}
    txt = json.dumps(payload, ensure_ascii=False).lower() if payload is not None else ""
    if re.search(r'"(?:permission|role|auth)"\s*:\s*"(?:none|no_permission)"|"canedit"\s*:\s*false|"editable"\s*:\s*false', txt):
        return {"ok": True, "can_edit": False, "unknown": False, "username": user, "error": "当前账号暂无此文档编辑权限"}
    return {"ok": True, "can_edit": True, "unknown": False, "username": user}


def edit_doc(
    url: str = "",
    doc_id: str = "",
    mode: str = "append",
    markdown: str = "",
    publish: bool = True,
    expected_version: Any = None,
    cfg: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Edit a regular ku-doc Markdown body safely (draft or atomic edit+publish)."""
    m = str(mode or "append").strip().lower()
    if m not in ("append", "cover"):
        return {"ok": False, "error": "仅支持 append（末尾追加）或 cover（全文覆盖）模式"}
    md = str(markdown or "")
    if not md.strip():
        return {"ok": False, "error": "请输入要保存的 Markdown 内容"}
    if len(md) > _MAX_CONTENT_CHARS:
        return {"ok": False, "error": "内容过长（超过 256KB 上限）"}
    info = parse_ku_url(url) if url else {}
    if info.get("kind") == "datasheet":
        return {"ok": False, "error": "在线数据表暂不支持 Markdown 编辑，请点 ↗ 在浏览器修改"}
    did = _resolve_doc_id(url=url, doc_id=doc_id)
    if not did:
        return {"ok": False, "error": "未能解析文档 doc_id"}
    user = _resolve_username(cfg)
    if not user:
        return {"ok": False, "error": "未能确定编辑用户名（请配置 ku_doc.username 或 SANDBOX_USERNAME）"}

    ku_bin = find_ku_bin(cfg)
    # Guard `cover` against overwriting rich components or another user's newer version.
    if m == "cover":
        chk_args = ["query-content", "-protocol", "markdown", "-show-doc-info", "-doc-id", did]
        rc_c, pl_c, err_c, auth_c = _run_ku(ku_bin, chk_args, cfg=cfg)
        if rc_c != 0 and pl_c is None:
            return {"ok": False, "auth_required": auth_c, "error": "校验文档版本失败：" + err_c}
        _, cur_content, cur_data, cur_did, cur_ver, _ = _parse_query_doc(pl_c, did)
        if cur_did:
            did = cur_did
        cover_ok, warn_msg = _detect_rich_warning(cur_data, cur_content)
        if not cover_ok:
            return {"ok": False, "rich_blocked": True, "error": warn_msg}
        if expected_version is not None and str(expected_version).strip() != "" and cur_ver is not None:
            if str(cur_ver) != str(expected_version):
                return {
                    "ok": False,
                    "conflict": True,
                    "current_version": cur_ver,
                    "expected_version": expected_version,
                    "error": "文档已被他人更新（当前版本 v{}，打开基线 v{}），请先刷新后再保存".format(cur_ver, expected_version),
                }

    op_json = json.dumps({"mode": m, "markdown": md}, ensure_ascii=False)
    edit_args = ["edit-mdsl-content", "-doc-id", did, "-username", user, "-operation", op_json, "-no-publish"]
    rc_e, pl_e, err_e, auth_e = _run_ku(ku_bin, edit_args, cfg=cfg)
    if rc_e != 0 or (isinstance(pl_e, dict) and pl_e.get("success") is False):
        if isinstance(pl_e, dict) and pl_e.get("success") is False and not err_e:
            err_e = redact_secrets(str(pl_e.get("msg") or pl_e.get("returnMessage") or "写入编辑态失败")[:240])
        return {"ok": False, "saved_draft": False, "published": False, "auth_required": auth_e, "error": err_e or "保存草稿失败"}

    with _CACHE_LOCK:
        _RECENT_CACHE["ts"] = 0.0
        _RECENT_CACHE["val"] = None

    if not publish:
        return {
            "ok": True,
            "saved_draft": True,
            "published": False,
            "doc_id": did,
            "mode": m,
            "message": "已保存为编辑态草稿（读者暂不可见，点「保存并发布」后生效）",
        }

    pub_args = ["publish-doc", "-doc-id", did, "-username", user]
    rc_p, pl_p, err_p, auth_p = _run_ku(ku_bin, pub_args, cfg=cfg)
    if rc_p != 0 or (isinstance(pl_p, dict) and pl_p.get("success") is False):
        if isinstance(pl_p, dict) and pl_p.get("success") is False and not err_p:
            err_p = redact_secrets(str(pl_p.get("msg") or pl_p.get("returnMessage") or "发布失败")[:240])
        return {
            "ok": False,
            "saved_draft": True,
            "published": False,
            "doc_id": did,
            "mode": m,
            "auth_required": auth_p,
            "error": "内容已保存为草稿，但发布失败：" + (err_p or "请稍后重试或去浏览器发布"),
        }

    fresh = read_doc(url=url, doc_id=did, cfg=cfg)
    return {
        "ok": True,
        "saved_draft": True,
        "published": True,
        "doc_id": did,
        "mode": m,
        "message": "已保存并发布生效",
        "doc": fresh if fresh.get("ok") else None,
    }


def resolve_doc_meta(url: str = "", doc_id: str = "", cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Return cached or freshly queried lightweight title/url metadata for a ku-doc."""
    clean_u = (url or "").strip()
    did = _resolve_doc_id(url=clean_u, doc_id=doc_id)
    cached = _lookup_doc_meta(doc_id=did, url=clean_u)
    if cached:
        return cached
    if not clean_u and not did:
        return {"ok": False, "error": "缺少文档 URL 或 doc_id"}
    ku_bin = find_ku_bin(cfg)
    cmd_args = ["query-content", "-protocol", "markdown", "-show-doc-info"]
    if clean_u:
        if not re.match(r"^https?://", clean_u, re.IGNORECASE):
            return {"ok": False, "error": "仅支持 http(s) 知识库链接"}
        cmd_args += ["-url", clean_u]
    else:
        cmd_args += ["-doc-id", did]
    rc, payload, err, auth_err = _run_ku(ku_bin, cmd_args, cfg=cfg)
    if rc != 0 and payload is None:
        return {"ok": False, "auth_required": auth_err, "error": err, "doc_id": did, "url": clean_u}
    title, _, data, resolved_did, version, doc_type = _parse_query_doc(payload, did or clean_u or "知识库文档")
    resolved_did = resolved_did or did
    doc_info = data.get("docInfo") if isinstance(data.get("docInfo"), dict) else {}
    resolved_url = clean_u or str(doc_info.get("url") or doc_info.get("shareUrl") or data.get("url") or "").strip()
    _cache_doc_meta(doc_id=resolved_did, url=resolved_url, name=title, doc_type=doc_type, version=version)
    return {
        "ok": True,
        "doc_id": resolved_did,
        "url": resolved_url,
        "name": title,
        "title": title,
        "version": version,
        "doc_type": doc_type,
    }


def read_doc(url: str = "", doc_id: str = "", cfg: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    ku_bin = find_ku_bin(cfg)
    info = parse_ku_url(url) if url else {}
    if info.get("kind") == "datasheet" and info.get("dist_id"):
        args = ["get-datasheet-records", "-dist-id", info["dist_id"], "-page-size", str(_MAX_DST_ROWS)]
        if info.get("view_id"):
            args += ["-view-id", info["view_id"]]
        rc, payload, err, auth_err = _run_ku(ku_bin, args, cfg=cfg)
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

    rc, payload, err, auth_err = _run_ku(ku_bin, cmd_args, cfg=cfg)
    if rc != 0 and payload is None:
        return {"ok": False, "auth_required": auth_err, "error": err, "url": url}

    title, content, data, resolved_did, version, doc_type = _parse_query_doc(payload, doc_id or url or "知识库文档")
    if not resolved_did:
        resolved_did = _resolve_doc_id(url=url, doc_id=doc_id)
    doc_info = data.get("docInfo") if isinstance(data.get("docInfo"), dict) else {}
    resolved_url = (url or "").strip() or str(doc_info.get("url") or doc_info.get("shareUrl") or data.get("url") or "").strip()
    _cache_doc_meta(doc_id=resolved_did, url=resolved_url, name=title, doc_type=doc_type, version=version)
    cover_ok, rich_warning = _detect_rich_warning(data, content)
    if not content.strip():
        content = "> 该文档暂无可提取的 Markdown/文本正文（可能为空文档、画板或纯图片演示页），可点击右上角「↗」在浏览器中查看原文。"
    content = redact_secrets(content)
    truncated = len(content) > _MAX_CONTENT_CHARS
    return {
        "ok": True,
        "name": title,
        "path": resolved_url or resolved_did or doc_id,
        "url": resolved_url,
        "doc_id": resolved_did,
        "version": version,
        "doc_type": doc_type,
        "editable": True,
        "cover_allowed": bool(cover_ok and not truncated),
        "rich_warning": rich_warning or ("文档已截断，已禁用全文覆盖（请改用末尾追加）" if truncated else ""),
        "file_type": "markdown",
        "lang": "markdown",
        "truncated": truncated,
        "content": content[:_MAX_CONTENT_CHARS],
    }
