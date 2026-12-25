"""Portable environment diagnostics and safe GitHub self-updater (stdlib only)."""

import json
import os
import platform
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Dict, List, Optional, Tuple

from .config import PROJECT_ROOT, ensure_common_paths, get_config_path, get_runtime_dir, which_tool

DEFAULT_UPDATE_REPO = "Chen-chen680/muxdesk"
DEFAULT_UPDATE_BRANCH = "main"
_SAFE_REPO_RE = re.compile(r"^[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+$")
_SAFE_BRANCH_RE = re.compile(r"^[A-Za-z0-9_.\-/]{1,80}$")
_UPDATE_CACHE_LOCK = threading.Lock()
_UPDATE_CACHE: Dict[str, Any] = {"ts": 0.0, "key": "", "data": None}
_OVERLAY_DIRS = ("ai_panel", "scripts", "bin")
_OVERLAY_FILES = ("pyproject.toml", "README.md", "README_zh.md", "config.example.json", "LICENSE")


def parse_version(raw: str) -> Tuple[int, ...]:
    s = str(raw or "").strip().lstrip("vV")
    nums = [int(x) for x in re.findall(r"\d+", s)[:4]]
    return tuple(nums) if nums else (0,)


def get_local_version(root: str = PROJECT_ROOT) -> str:
    init_path = os.path.join(root, "ai_panel", "__init__.py")
    try:
        with open(init_path, "r", encoding="utf-8") as f:
            txt = f.read()
        m = re.search(r'__version__\s*=\s*["\']([^"\']+)["\']', txt)
        if m:
            return m.group(1).strip()
    except OSError:
        pass
    try:
        from . import __version__
        return str(__version__)
    except Exception:
        return "0.0.0"


def _run_cmd(argv: List[str], cwd: str = PROJECT_ROOT, timeout: float = 15.0) -> Tuple[int, str, str]:
    try:
        proc = subprocess.run(
            argv,
            cwd=cwd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
            errors="replace",
        )
        return proc.returncode, proc.stdout.strip(), proc.stderr.strip()
    except subprocess.TimeoutExpired:
        return 124, "", "timeout"
    except OSError as exc:
        return 127, "", str(exc)


def _get_update_settings(cfg: Optional[Dict[str, Any]], repo: str = "", branch: str = "") -> Tuple[str, str]:
    upd = (cfg or {}).get("update") if isinstance((cfg or {}).get("update"), dict) else {}
    r = (repo or os.environ.get("AI_PANEL_UPDATE_REPO") or str(upd.get("repo") or DEFAULT_UPDATE_REPO)).strip()
    b = (branch or os.environ.get("AI_PANEL_UPDATE_BRANCH") or str(upd.get("branch") or DEFAULT_UPDATE_BRANCH)).strip()
    if not _SAFE_REPO_RE.match(r):
        r = DEFAULT_UPDATE_REPO
    if not _SAFE_BRANCH_RE.match(b):
        b = DEFAULT_UPDATE_BRANCH
    return r, b


def get_git_info(root: str = PROJECT_ROOT) -> Dict[str, Any]:
    git_dir = os.path.join(root, ".git")
    if not os.path.exists(git_dir):
        return {"is_git": False}
    git_bin = which_tool("git")
    if not git_bin:
        return {"is_git": True, "git_available": False}
    _, branch, _ = _run_cmd([git_bin, "rev-parse", "--abbrev-ref", "HEAD"], cwd=root, timeout=5.0)
    _, sha, _ = _run_cmd([git_bin, "rev-parse", "--short", "HEAD"], cwd=root, timeout=5.0)
    _, status_out, _ = _run_cmd([git_bin, "status", "--porcelain", "--untracked-files=no"], cwd=root, timeout=5.0)
    dirty_lines = [ln for ln in status_out.splitlines() if ln.strip()]
    _, origin_url, _ = _run_cmd([git_bin, "remote", "get-url", "origin"], cwd=root, timeout=5.0)
    return {
        "is_git": True,
        "git_available": True,
        "branch": branch or "",
        "sha": sha or "",
        "dirty": bool(dirty_lines),
        "dirty_count": len(dirty_lines),
        "origin": origin_url or "",
    }


def _build_ssl_context() -> Any:
    import ssl

    for env_k in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE"):
        p = os.environ.get(env_k, "").strip()
        if p and os.path.isfile(p):
            try:
                return ssl.create_default_context(cafile=p)
            except Exception:
                pass
    for ca in ("/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/cert.pem"):
        if os.path.isfile(ca):
            try:
                return ssl.create_default_context(cafile=ca)
            except Exception:
                pass
    return ssl.create_default_context()


def _github_get_json(url: str, timeout: float = 10.0) -> Tuple[bool, Any, str]:
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "muxdesk-updater/{}".format(get_local_version()),
    }
    tok = os.environ.get("GITHUB_TOKEN", "").strip()
    if tok:
        headers["Authorization"] = "Bearer " + tok
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_build_ssl_context()) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        return True, data, ""
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return False, None, "未找到 GitHub Release (404)"
        if exc.code == 403:
            return False, None, "GitHub API 访问受限或触发限流 (403)"
        return False, None, "GitHub API 错误 (HTTP {})".format(exc.code)
    except Exception as exc:
        return False, None, "无法连接 GitHub：{}".format(exc)


def _git_latest_tag(root: str, repo: str) -> Tuple[bool, str]:
    git_bin = which_tool("git")
    if not git_bin:
        return False, ""
    remote = "origin" if os.path.isdir(os.path.join(root, ".git")) else "https://github.com/{}.git".format(repo)
    rc, out, _ = _run_cmd([git_bin, "ls-remote", "--tags", "--refs", remote], cwd=root, timeout=12.0)
    if rc != 0 or not out:
        return False, ""
    tags: List[str] = []
    for ln in out.splitlines():
        if "\trefs/tags/" in ln:
            tag = ln.split("\trefs/tags/", 1)[1].strip()
            if re.match(r"^v?\d+\.\d+(?:\.\d+)?$", tag):
                tags.append(tag)
    if not tags:
        return False, ""
    tags.sort(key=parse_version)
    return True, tags[-1].lstrip("vV")


def check_update(
    cfg: Optional[Dict[str, Any]] = None,
    repo: str = "",
    branch: str = "",
    force: bool = False,
    root: str = PROJECT_ROOT,
) -> Dict[str, Any]:
    r, b = _get_update_settings(cfg, repo=repo, branch=branch)
    cache_key = "{}@{}|{}".format(r, b, root)
    now = time.time()
    if not force:
        with _UPDATE_CACHE_LOCK:
            if _UPDATE_CACHE["data"] is not None and _UPDATE_CACHE["key"] == cache_key and (now - _UPDATE_CACHE["ts"]) < 60.0:
                return dict(_UPDATE_CACHE["data"])

    cur_ver = get_local_version(root)
    git_info = get_git_info(root)
    mode = "git" if git_info.get("is_git") else "tarball"
    api_url = "https://api.github.com/repos/{}/releases/latest".format(r)
    ok, rel, err = _github_get_json(api_url, timeout=10.0)
    latest_ver = ""
    rel_url = "https://github.com/{}/releases".format(r)
    rel_notes = ""
    tarball_url = ""
    if ok and isinstance(rel, dict):
        tag = str(rel.get("tag_name") or "").strip()
        latest_ver = tag.lstrip("vV")
        rel_url = str(rel.get("html_url") or rel_url)
        rel_notes = str(rel.get("body") or "")[:1200]
        tarball_url = str(rel.get("tarball_url") or "")
        if not tarball_url and tag:
            tarball_url = "https://api.github.com/repos/{}/tarball/{}".format(r, tag)
    elif git_info.get("is_git"):
        ok_tag, g_tag = _git_latest_tag(root, r)
        if ok_tag and g_tag:
            ok = True
            err = ""
            latest_ver = g_tag
            rel_url = "https://github.com/{}/releases/tag/v{}".format(r, g_tag)
    has_update = bool(latest_ver and parse_version(latest_ver) > parse_version(cur_ver))
    res = {
        "ok": True,
        "online_checked": bool(ok),
        "error": "" if ok else err,
        "repo": r,
        "branch": b,
        "mode": mode,
        "current_version": cur_ver,
        "latest_version": latest_ver,
        "has_update": has_update,
        "release_url": rel_url,
        "release_notes": rel_notes,
        "tarball_url": tarball_url,
        "git": git_info,
        "checked_at": now,
    }
    with _UPDATE_CACHE_LOCK:
        _UPDATE_CACHE["ts"] = now
        _UPDATE_CACHE["key"] = cache_key
        _UPDATE_CACHE["data"] = dict(res)
    return res


def _safe_extract_tar(tar_path: str, dest_dir: str) -> Tuple[bool, str, str]:
    dest_real = os.path.realpath(dest_dir)
    top_dir = ""
    try:
        with tarfile.open(tar_path, "r:gz") as tf:
            members = tf.getmembers()
            for m in members:
                if m.issym() or m.islnk() or m.isdev():
                    continue
                name = m.name.replace("\\", "/")
                if name.startswith("/") or ".." in name.split("/"):
                    return False, "", "压缩包包含不安全路径: {}".format(m.name)
                target = os.path.realpath(os.path.join(dest_real, name))
                if target != dest_real and not target.startswith(dest_real + os.sep):
                    return False, "", "压缩包路径越界: {}".format(m.name)
                parts = [p for p in name.split("/") if p]
                if parts and not top_dir:
                    top_dir = parts[0]
            for m in members:
                if m.issym() or m.islnk() or m.isdev():
                    continue
                tf.extract(m, path=dest_real)
    except (tarfile.TarError, OSError) as exc:
        return False, "", "解压更新包失败: {}".format(exc)
    src_root = os.path.join(dest_real, top_dir) if top_dir else dest_real
    if not os.path.isdir(os.path.join(src_root, "ai_panel")):
        return False, "", "更新包结构异常（缺少 ai_panel/）"
    return True, src_root, ""


def _copy_overlay(src_root: str, dst_root: str) -> None:
    for dname in _OVERLAY_DIRS:
        sdir = os.path.join(src_root, dname)
        ddir = os.path.join(dst_root, dname)
        if not os.path.isdir(sdir):
            continue
        for cur, subdirs, files in os.walk(sdir):
            subdirs[:] = [s for s in subdirs if s != "__pycache__"]
            rel = os.path.relpath(cur, sdir)
            out_dir = ddir if rel == "." else os.path.join(ddir, rel)
            os.makedirs(out_dir, exist_ok=True)
            for fn in files:
                if fn.endswith(".pyc"):
                    continue
                src_f = os.path.join(cur, fn)
                dst_f = os.path.join(out_dir, fn)
                shutil.copy2(src_f, dst_f)
    for fname in _OVERLAY_FILES:
        sf = os.path.join(src_root, fname)
        if os.path.isfile(sf):
            shutil.copy2(sf, os.path.join(dst_root, fname))


def _schedule_restart(root: str = PROJECT_ROOT) -> None:
    bin_path = os.path.join(root, "bin", "ai-panel")
    cmd = [bin_path, "restart"] if os.path.isfile(bin_path) else [sys.executable, "-m", "ai_panel", "restart"]

    def _runner() -> None:
        time.sleep(0.8)
        try:
            subprocess.Popen(
                cmd,
                cwd=root,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                stdin=subprocess.DEVNULL,
                start_new_session=True,
            )
        except OSError:
            pass

    threading.Thread(target=_runner, daemon=True).start()


def apply_update(
    cfg: Optional[Dict[str, Any]] = None,
    repo: str = "",
    branch: str = "",
    restart: bool = True,
    root: str = PROJECT_ROOT,
) -> Dict[str, Any]:
    r, b = _get_update_settings(cfg, repo=repo, branch=branch)
    old_ver = get_local_version(root)
    git_info = get_git_info(root)

    if git_info.get("is_git"):
        git_bin = which_tool("git")
        if not git_bin:
            return {"ok": False, "error": "未找到 git 命令，无法执行仓库拉取更新"}
        if git_info.get("dirty"):
            return {
                "ok": False,
                "dirty": True,
                "error": "本地存在 {} 个已跟踪文件未提交改动，请先 commit/stash 后再拉取更新".format(
                    git_info.get("dirty_count", 0)
                ),
            }
        old_sha = str(git_info.get("sha") or "")
        rc_f, _, err_f = _run_cmd([git_bin, "fetch", "--tags", "origin", b], cwd=root, timeout=60.0)
        if rc_f != 0:
            return {"ok": False, "error": "git fetch 失败: {}".format(err_f or rc_f)}
        rc_p, out_p, err_p = _run_cmd([git_bin, "pull", "--ff-only", "origin", b], cwd=root, timeout=60.0)
        if rc_p != 0:
            return {"ok": False, "error": "git pull --ff-only 失败: {}".format(err_p or out_p or rc_p)}
        _, new_sha, _ = _run_cmd([git_bin, "rev-parse", "--short", "HEAD"], cwd=root, timeout=5.0)
        new_ver = get_local_version(root)
        changed = (new_sha != old_sha) or (new_ver != old_ver)
        with _UPDATE_CACHE_LOCK:
            _UPDATE_CACHE["ts"] = 0.0
        restarting = False
        if changed and restart:
            _schedule_restart(root)
            restarting = True
        return {
            "ok": True,
            "mode": "git",
            "repo": r,
            "branch": b,
            "old_version": old_ver,
            "new_version": new_ver,
            "old_sha": old_sha,
            "new_sha": new_sha,
            "changed": changed,
            "restarting": restarting,
            "message": ("已更新 {} -> {} ({} -> {}){}".format(
                old_ver, new_ver, old_sha or "-", new_sha or "-",
                "，正在自动重启服务..." if restarting else ""
            )) if changed else "当前已是最新提交 ({})".format(new_sha or old_ver),
        }

    # Non-git install: download latest GitHub release tarball safely without touching runtime/.
    info = check_update(cfg, repo=r, branch=b, force=True, root=root)
    if not info.get("online_checked"):
        return {"ok": False, "error": info.get("error") or "无法获取 GitHub Release"}
    tar_url = str(info.get("tarball_url") or "")
    new_ver = str(info.get("latest_version") or "")
    if not tar_url or not new_ver:
        return {"ok": False, "error": "GitHub Release 未提供可下载源码包"}
    if not info.get("has_update"):
        return {
            "ok": True,
            "mode": "tarball",
            "repo": r,
            "old_version": old_ver,
            "new_version": new_ver,
            "changed": False,
            "restarting": False,
            "message": "当前已是最新版本 v{}".format(old_ver),
        }
    headers = {"User-Agent": "muxdesk-updater/{}".format(old_ver)}
    tok = os.environ.get("GITHUB_TOKEN", "").strip()
    if tok:
        headers["Authorization"] = "Bearer " + tok
    with tempfile.TemporaryDirectory(prefix="muxdesk_upd_") as td:
        tar_path = os.path.join(td, "release.tar.gz")
        try:
            req = urllib.request.Request(tar_url, headers=headers)
            with urllib.request.urlopen(req, timeout=60.0) as resp:
                raw = resp.read(50 * 1024 * 1024)
            with open(tar_path, "wb") as f:
                f.write(raw)
        except Exception as exc:
            return {"ok": False, "error": "下载更新包失败: {}".format(exc)}
        extract_dir = os.path.join(td, "ext")
        os.makedirs(extract_dir, exist_ok=True)
        ok_x, src_root, err_x = _safe_extract_tar(tar_path, extract_dir)
        if not ok_x:
            return {"ok": False, "error": err_x}
        _copy_overlay(src_root, root)
    with _UPDATE_CACHE_LOCK:
        _UPDATE_CACHE["ts"] = 0.0
    restarting = False
    if restart:
        _schedule_restart(root)
        restarting = True
    return {
        "ok": True,
        "mode": "tarball",
        "repo": r,
        "old_version": old_ver,
        "new_version": new_ver,
        "changed": True,
        "restarting": restarting,
        "message": "已升级 v{} -> v{}{}".format(old_ver, new_ver, "，正在自动重启服务..." if restarting else ""),
    }


def run_doctor(cfg: Dict[str, Any]) -> Dict[str, Any]:
    """Run portable environment self-checks for troubleshooting on new machines."""
    ensure_common_paths()
    checks: List[Dict[str, Any]] = []

    py_ok = sys.version_info >= (3, 7)
    checks.append({
        "name": "python",
        "ok": py_ok,
        "detail": "{} ({})".format(platform.python_version(), sys.executable),
        "hint": "" if py_ok else "请升级至 Python 3.7+",
    })

    sq_ver = sqlite3.sqlite_version
    checks.append({
        "name": "sqlite",
        "ok": True,
        "detail": "v{} ({})".format(sq_ver, "WAL" if parse_version(sq_ver) >= (3, 7) else "legacy DELETE mode"),
        "hint": "",
    })

    tmux_p = which_tool("tmux")
    tmux_ver = ""
    if tmux_p:
        _, tmux_ver, _ = _run_cmd([tmux_p, "-V"], timeout=5.0)
    checks.append({
        "name": "tmux",
        "ok": bool(tmux_p),
        "detail": "{} ({})".format(tmux_p, tmux_ver) if tmux_p else "missing",
        "hint": "" if tmux_p else "请先安装 tmux（apt/yum/brew install tmux）",
    })

    for bname in ("ps", "git", "curl"):
        bp = which_tool(bname)
        checks.append({"name": bname, "ok": bool(bp), "detail": bp or "missing", "hint": ""})

    ai_found = []
    for cli in ("claude", "ducc", "codex", "agy", "agent", "cursor-agent"):
        cp = which_tool(cli)
        if cp:
            ai_found.append("{} -> {}".format(cli, cp))
    checks.append({
        "name": "ai_clis",
        "ok": bool(ai_found),
        "detail": "; ".join(ai_found) if ai_found else "未在常见路径检测到 AI CLI",
        "hint": "" if ai_found else "请确认 claude/codex/agy/agent 已安装或在 PATH 中",
    })

    rt_dir = get_runtime_dir()
    writable = os.access(rt_dir, os.W_OK)
    cfg_path = get_config_path()
    checks.append({
        "name": "runtime",
        "ok": writable,
        "detail": "{} (writable={}, config={})".format(rt_dir, writable, os.path.isfile(cfg_path)),
        "hint": "" if writable else "检查 runtime 目录写权限",
    })

    web_cfg = cfg.get("web") or {}
    port = int(web_cfg.get("port", 8455))
    host = str(web_cfg.get("host", "0.0.0.0"))
    port_in_use = False
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.settimeout(0.5)
        port_in_use = (s.connect_ex(("127.0.0.1", port)) == 0)
        s.close()
    except OSError:
        pass
    checks.append({
        "name": "web",
        "ok": bool(web_cfg.get("password_hash")) or not bool(web_cfg.get("enabled")),
        "detail": "enabled={} {}:{} listening={}".format(bool(web_cfg.get("enabled")), host, port, port_in_use),
        "hint": "" if (bool(web_cfg.get("password_hash")) or not bool(web_cfg.get("enabled"))) else "请运行 ./bin/muxdesk web-passwd <user> <password>",
    })

    upd_repo, upd_branch = _get_update_settings(cfg)
    git_info = get_git_info(PROJECT_ROOT)
    checks.append({
        "name": "update",
        "ok": True,
        "detail": "v{} mode={} repo={} branch={} dirty={}".format(
            get_local_version(PROJECT_ROOT),
            "git" if git_info.get("is_git") else "tarball",
            upd_repo,
            upd_branch,
            bool(git_info.get("dirty")),
        ),
        "hint": "",
    })

    return {
        "ok": all(c["ok"] for c in checks if c["name"] in ("python", "tmux", "runtime", "web")),
        "platform": platform.platform(),
        "version": get_local_version(PROJECT_ROOT),
        "checks": checks,
    }
