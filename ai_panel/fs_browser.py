"""Safe directory browsing and creation helpers for the Web session creator."""

import os
import re
from typing import Any, Dict, List

_MAX_DIRS = 300
_MAX_FILES = 150
_SENSITIVE_NAME_RE = re.compile(
    r"(?:\.key$|\.pem$|^id_rsa|^id_ed25519|^credentials\.json$|^\.netrc$|^\.env$)",
    re.IGNORECASE,
)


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
