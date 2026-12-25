"""Safe directory browsing and creation helpers for the Web session creator."""

import os
import re
import subprocess
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import unquote

from . import data_preview, uploads
from .sanitizer import redact_secrets

IMAGE_EXT_TO_MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".ico": "image/x-icon",
    ".avif": "image/avif",
}
_MAX_IMAGE_VIEW_BYTES = 10 * 1024 * 1024

_MAX_DIRS = 300
_MAX_FILES = 150
_MAX_READ_BYTES = 131072
_SENSITIVE_NAME_RE = re.compile(
    r"(?:\.key$|\.pem$|^id_rsa|^id_ed25519|^credentials\.json$|^\.netrc$|^\.env(?:\.|$)|^auth\.json$|oauth-token|oneapi-key)",
    re.IGNORECASE,
)
_SENSITIVE_DIR_PARTS = {".ssh", ".aws", ".gnupg", ".kube"}
_EXT_TO_LANG = {
    ".py": "python", ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".ts": "typescript", ".tsx": "typescript", ".jsx": "javascript",
    ".json": "json", ".jsonl": "json", ".ndjson": "json",
    ".yaml": "yaml", ".yml": "yaml", ".toml": "toml", ".ini": "ini", ".cfg": "ini", ".conf": "ini",
    ".sh": "bash", ".bash": "bash", ".zsh": "bash", ".sql": "sql",
    ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".c": "c", ".h": "c", ".hpp": "cpp",
    ".go": "go", ".rs": "rust", ".java": "java", ".kt": "kotlin", ".rb": "ruby", ".php": "php",
    ".r": "r", ".lua": "lua", ".proto": "proto", ".diff": "diff", ".patch": "diff",
    ".css": "css", ".scss": "css", ".less": "css",
    ".html": "html", ".htm": "html", ".xhtml": "html", ".svg": "svg", ".xml": "xml",
    ".vue": "html", ".svelte": "html",
    ".csv": "csv", ".tsv": "tsv", ".tab": "tsv",
    ".xlsx": "xlsx", ".xlsm": "xlsx", ".xls": "xls",
    ".log": "text", ".txt": "text", ".md": "markdown", ".markdown": "markdown",
}
_SPECIAL_NAME_LANG = {
    "makefile": "bash", "dockerfile": "bash", "cmakelists.txt": "bash",
    "jenkinsfile": "java", "cargo.toml": "toml", "pyproject.toml": "toml",
}
_MAX_HTML_READ_BYTES = 524288


def _is_sensitive_file(name: str) -> bool:
    return bool(_SENSITIVE_NAME_RE.search(name))


def _build_breadcrumbs(abs_path: str) -> List[Dict[str, str]]:
    crumbs: List[Dict[str, str]] = [{"label": "/", "path": "/"}]
    trimmed = abs_path.strip("/")
    if not trimmed:
        return crumbs
    cur = ""
    for part in trimmed.split("/"):
        if not part:
            continue
        cur = cur + "/" + part
        crumbs.append({"label": part, "path": cur})
    return crumbs


def list_dir(path: str = "", default_cwd: str = "", show_hidden: bool = False) -> Dict[str, Any]:
    home = os.path.expanduser("~")
    raw = (path or "").strip()
    if "\x00" in raw:
        return {"ok": False, "error": "invalid path"}

    if not raw:
        dc = os.path.expanduser((default_cwd or "").strip())
        raw = dc if (dc and os.path.isdir(dc)) else home

    expanded = os.path.expanduser(raw)
    if not os.path.isabs(expanded):
        expanded = os.path.join(home, expanded)
    target = os.path.abspath(expanded)

    if not os.path.exists(target):
        return {"ok": False, "error": "目录不存在: {}".format(target)}
    if not os.path.isdir(target):
        target = os.path.dirname(target)
        if not os.path.isdir(target):
            return {"ok": False, "error": "无法访问目录: {}".format(target)}

    try:
        entries = os.listdir(target)
    except OSError as exc:
        return {"ok": False, "error": "无权读取目录: {}".format(exc)}

    dirs: List[Dict[str, Any]] = []
    files: List[Dict[str, Any]] = []
    for name in sorted(entries, key=lambda s: s.lower()):
        if not show_hidden and name.startswith("."):
            continue
        full = os.path.join(target, name)
        try:
            if os.path.isdir(full):
                is_git = os.path.exists(os.path.join(full, ".git"))
                dirs.append({"name": name, "path": full, "is_git": is_git})
            elif os.path.isfile(full):
                if _is_sensitive_file(name):
                    continue
                try:
                    size = int(os.path.getsize(full))
                except OSError:
                    size = 0
                files.append({"name": name, "size": size})
        except OSError:
            continue

    truncated = (len(dirs) > _MAX_DIRS) or (len(files) > _MAX_FILES)
    parent = os.path.dirname(target)
    if parent == target:
        parent = ""

    return {
        "ok": True,
        "path": target,
        "parent": parent,
        "home": home,
        "breadcrumbs": _build_breadcrumbs(target),
        "dirs": dirs[:_MAX_DIRS],
        "files": files[:_MAX_FILES],
        "dir_count": len(dirs),
        "file_count": len(files),
        "truncated": truncated,
    }


def make_dir(parent_path: str, name: str) -> Dict[str, Any]:
    raw_parent = (parent_path or "").strip()
    raw_name = (name or "").strip()
    if not raw_parent or "\x00" in raw_parent:
        return {"ok": False, "error": "请先选择有效的父目录"}
    if not raw_name or "\x00" in raw_name:
        return {"ok": False, "error": "请输入目录名称"}
    if raw_name in (".", "..") or "/" in raw_name or "\\" in raw_name:
        return {"ok": False, "error": "目录名不能包含 /、\\ 或为 . / .."}
    if len(raw_name) > 80 or any(ord(ch) < 32 for ch in raw_name):
        return {"ok": False, "error": "目录名长度需在 1-80 之间且不含控制字符"}

    parent_abs = os.path.realpath(os.path.expanduser(raw_parent))
    if not os.path.isdir(parent_abs):
        return {"ok": False, "error": "父目录不存在: {}".format(parent_abs)}

    target = os.path.join(parent_abs, raw_name)
    target_real = os.path.realpath(target)
    if not target_real.startswith(parent_abs + os.sep):
        return {"ok": False, "error": "非法目录路径"}

    if os.path.exists(target):
        if os.path.isdir(target):
            return {"ok": False, "error": "目录已存在: {}".format(raw_name)}
        return {"ok": False, "error": "同名文件已存在: {}".format(raw_name)}

    try:
        os.mkdir(target, 0o755)
    except OSError as exc:
        return {"ok": False, "error": "创建目录失败: {}".format(exc)}

    return {
        "ok": True,
        "path": target,
        "name": raw_name,
        "message": "已创建目录: {}".format(raw_name),
    }


def _find_git_root(cwd_real: str) -> str:
    if not cwd_real or not os.path.isdir(cwd_real):
        return ""
    try:
        out = subprocess.check_output(
            ["git", "-C", cwd_real, "rev-parse", "--show-toplevel"],
            stderr=subprocess.DEVNULL,
            timeout=2.0,
        )
        root = out.decode("utf-8", errors="replace").strip()
        return os.path.realpath(root) if root and os.path.isdir(root) else ""
    except (OSError, subprocess.SubprocessError):
        return ""


def read_workspace_file(path: str, cwd: str = "", max_bytes: int = _MAX_READ_BYTES) -> Dict[str, Any]:
    """Safely read a workspace report/JSON/code file relative to pane cwd or allowlisted roots."""
    raw = (path or "").strip()
    if not raw or "\x00" in raw:
        return {"ok": False, "error": "无效的文件路径"}
    # Strip optional line/fragment suffixes (e.g. ./P0.md#L10-L20 or file:///...)
    is_file_uri = bool(re.match(r"^file://", raw, re.IGNORECASE))
    if is_file_uri:
        raw = unquote(re.sub(r"^file://(?:localhost)?", "", raw, flags=re.IGNORECASE))
    raw = re.sub(r"#L?\d+(?:-L?\d+)?$", "", raw, flags=re.IGNORECASE)
    raw = raw.split("#", 1)[0].split("?", 1)[0].strip()
    if not raw or "\x00" in raw:
        return {"ok": False, "error": "无效的文件路径"}

    home = os.path.expanduser("~")
    cwd_exp = os.path.expanduser((cwd or "").strip())
    cwd_abs = os.path.abspath(cwd_exp) if cwd_exp else ""
    cwd_real = os.path.realpath(cwd_exp) if (cwd_exp and os.path.isdir(cwd_exp)) else ""

    def _resolve_cand(p_str: str) -> str:
        exp = os.path.expanduser(p_str)
        if os.path.isabs(exp):
            return exp
        return os.path.join(cwd_real, exp) if cwd_real else ""

    if not os.path.isabs(os.path.expanduser(raw)) and not cwd_real:
        return {"ok": False, "error": "缺少会话工作目录，无法解析相对路径"}
    cand = _resolve_cand(raw)
    # Handle URL-encoded relative/absolute markdown paths (e.g. %20 or CJK) if literal path is missing.
    if not is_file_uri and "%" in raw and not os.path.isfile(cand):
        decoded = unquote(raw)
        if "\x00" in decoded:
            return {"ok": False, "error": "无效的文件路径"}
        dec_cand = _resolve_cand(decoded)
        if dec_cand and os.path.exists(dec_cand):
            raw = decoded
            cand = dec_cand

    logical_cand = os.path.abspath(os.path.normpath(cand))
    target = os.path.realpath(cand)
    roots: List[str] = []
    if cwd_real:
        roots.append(cwd_real)
        groot = _find_git_root(cwd_real)
        if groot and groot not in roots:
            roots.append(groot)
            # Retry relative path against repo root if not found under cwd
            if not os.path.isfile(target) and not os.path.isabs(raw):
                alt = os.path.realpath(os.path.join(groot, raw))
                if os.path.isfile(alt):
                    target = alt
    for extra in (
        os.path.join(home, ".gemini", "antigravity-cli", "brain"),
        os.path.join(home, ".claude", "plans"),
        uploads.default_uploads_dir(),
    ):
        er = os.path.realpath(extra)
        if os.path.isdir(er):
            roots.append(er)

    if not any(target.startswith(r + os.sep) for r in roots):
        if cwd_abs and logical_cand.startswith(cwd_abs + os.sep) and os.path.islink(cand):
            return {"ok": False, "error": "符号链接目标位于工作区之外: {} -> {}".format(raw, target)}
        if cwd_abs and logical_cand.startswith(cwd_abs + os.sep) and target != logical_cand:
            return {"ok": False, "error": "路径经符号链接指向工作区之外: {} -> {}".format(raw, target)}
        return {"ok": False, "error": "拒绝访问工作区与产物目录之外的文件"}

    parts = set(target.split(os.sep))
    if parts & _SENSITIVE_DIR_PARTS:
        return {"ok": False, "error": "出于安全考虑禁止读取该目录"}
    fname = os.path.basename(target)
    if _is_sensitive_file(fname):
        return {"ok": False, "error": "出于安全考虑禁止读取敏感文件: {}".format(fname)}
    if not os.path.isfile(target):
        return {"ok": False, "error": "文件不存在: {}".format(raw)}

    try:
        st = os.stat(target)
        size = int(st.st_size)
        mtime = float(st.st_mtime)
    except OSError as exc:
        return {"ok": False, "error": "读取文件失败: {}".format(exc)}

    ext = os.path.splitext(fname)[1].lower()
    lang = _EXT_TO_LANG.get(ext) or _SPECIAL_NAME_LANG.get(fname.lower(), "text")
    rel_path = os.path.relpath(target, cwd_real) if (cwd_real and target.startswith(cwd_real + os.sep)) else target

    if ext in IMAGE_EXT_TO_MIME:
        return {
            "ok": True,
            "name": fname,
            "path": target,
            "rel_path": rel_path,
            "file_type": "image",
            "mime": IMAGE_EXT_TO_MIME[ext],
            "lang": ext.lstrip("."),
            "size": size,
            "mtime": mtime,
            "truncated": False,
            "content": "",
        }

    if ext in (".xlsx", ".xlsm"):
        parsed_xlsx = data_preview.parse_xlsx_file(target, size)
        if not parsed_xlsx.get("ok"):
            return parsed_xlsx
        parsed_xlsx.update({"name": fname, "path": target, "rel_path": rel_path, "size": size, "mtime": mtime})
        return parsed_xlsx

    try:
        if ext in (".csv", ".tsv", ".tab", ".json", ".jsonl", ".ndjson", ".xls"):
            cap = data_preview.MAX_STRUCT_READ_BYTES
        elif ext in (".html", ".htm", ".xhtml", ".svg"):
            cap = _MAX_HTML_READ_BYTES
        else:
            cap = max(4096, min(int(max_bytes or _MAX_READ_BYTES), 262144))
        with open(target, "rb") as f:
            raw_bytes = f.read(cap)
    except OSError as exc:
        return {"ok": False, "error": "读取文件失败: {}".format(exc)}

    if ext == ".xls":
        if data_preview.is_ole2_xls(raw_bytes[:16]):
            return {"ok": False, "error": "暂不支持旧版二进制 .xls 格式，请转换为 .xlsx 或 .csv 后预览"}
        if b"\x00" in raw_bytes[:2048]:
            return {"ok": False, "error": "不支持预览二进制文件"}
        probe = raw_bytes[:512].lstrip().lower()
        if probe.startswith((b"<?xml", b"<html", b"<!doctype", b"<table", b"<workbook")):
            return {
                "ok": True, "name": fname, "path": target, "rel_path": rel_path,
                "file_type": "code", "lang": "xml" if probe.startswith(b"<?xml") else "html",
                "size": size, "mtime": mtime, "truncated": size > len(raw_bytes),
                "content": redact_secrets(raw_bytes[:_MAX_READ_BYTES].decode("utf-8", errors="replace")),
            }
        parsed_xls = data_preview.parse_delimited_bytes(raw_bytes, size, ".tsv" if b"\t" in raw_bytes[:4096] else ".csv")
        parsed_xls.update({"ok": True, "name": fname, "path": target, "rel_path": rel_path, "size": size, "mtime": mtime})
        return parsed_xls

    if b"\x00" in raw_bytes[:2048]:
        return {"ok": False, "error": "不支持预览二进制文件"}

    if ext in (".csv", ".tsv", ".tab"):
        parsed_tbl = data_preview.parse_delimited_bytes(raw_bytes, size, ext)
        parsed_tbl.update({"ok": True, "name": fname, "path": target, "rel_path": rel_path, "size": size, "mtime": mtime})
        return parsed_tbl

    if ext == ".json":
        parsed_js = data_preview.parse_json_bytes(raw_bytes, size)
        parsed_js.update({"ok": True, "name": fname, "path": target, "rel_path": rel_path, "size": size, "mtime": mtime})
        return parsed_js

    if ext in (".jsonl", ".ndjson"):
        parsed_jl = data_preview.parse_jsonl_bytes(raw_bytes, size)
        parsed_jl.update({"ok": True, "name": fname, "path": target, "rel_path": rel_path, "size": size, "mtime": mtime})
        return parsed_jl

    content = raw_bytes.decode("utf-8", errors="replace")
    truncated = size > cap
    if ext in (".md", ".markdown"):
        file_type = "markdown"
    elif ext in (".html", ".htm", ".xhtml", ".svg"):
        file_type = "html"
    elif lang != "text":
        file_type = "code"
    else:
        file_type = "text"

    return {
        "ok": True,
        "name": fname,
        "path": target,
        "rel_path": rel_path,
        "file_type": file_type,
        "lang": lang,
        "size": size,
        "mtime": mtime,
        "truncated": truncated,
        "content": redact_secrets(content),
    }


def read_workspace_image(
    path: str, cwd: str = "", max_bytes: int = _MAX_IMAGE_VIEW_BYTES
) -> Tuple[Optional[bytes], str, str, str, str]:
    """Safely read image bytes inside allowlisted workspace/artifact/uploads roots.

    Returns (raw_bytes, mime, filename, abs_path, error).
    """
    meta = read_workspace_file(path=path, cwd=cwd)
    if not meta.get("ok"):
        return None, "", "", "", str(meta.get("error") or "无法读取图片")
    if meta.get("file_type") != "image":
        return None, "", "", "", "目标文件不是受支持的图片格式"
    target = str(meta.get("path") or "")
    fname = str(meta.get("name") or os.path.basename(target))
    size = int(meta.get("size") or 0)
    limit = max(1024, min(int(max_bytes or _MAX_IMAGE_VIEW_BYTES), 16 * 1024 * 1024))
    if size > limit:
        return None, "", fname, target, "图片超过 {} MB 预览上限".format(limit // (1024 * 1024))
    try:
        with open(target, "rb") as f:
            raw = f.read(limit + 1)
    except OSError as exc:
        return None, "", fname, target, "读取图片失败: {}".format(exc)
    if len(raw) > limit:
        return None, "", fname, target, "图片超过预览大小上限"
    sniffed = uploads.sniff_image_type(raw)
    if not sniffed:
        return None, "", fname, target, "图片文件头校验失败，已拒绝渲染"
    _, mime = sniffed
    return raw, mime, fname, target, ""
