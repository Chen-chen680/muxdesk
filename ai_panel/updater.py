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
_OVERLAY_DIRS = ("ai_panel", "scripts", "bin", "deploy")
_OVERLAY_FILES = (
    "pyproject.toml",
    "README.md",
    "README.zh-CN.md",
    "config.example.json",
    "LICENSE",
    "Dockerfile",
    "docker-compose.yml",
)
_EXEC_FILES = ("bin/ai-panel", "bin/muxdesk", "scripts/ai_panel_agent.py", "scripts/install_hooks.py")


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


def _detect_install_mode(root: str = PROJECT_ROOT) -> str:
    if os.path.exists(os.path.join(root, ".git")):
        return "git"
    norm = os.path.abspath(root).replace("\\", "/")
    if "/site-packages/" in norm or "/dist-packages/" in norm or not os.access(root, os.W_OK):
        return "pip"
    return "tarball"


def _download_bytes(url: str, headers: Optional[Dict[str, str]] = None, timeout: float = 60.0, max_bytes: int = 50 * 1024 * 1024) -> Tuple[bool, bytes, str]:
    req_headers = dict(headers or {})
    req = urllib.request.Request(url, headers=req_headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_build_ssl_context()) as resp:
            return True, resp.read(max_bytes), ""
    except Exception as urllib_exc:
        # Fallback to system curl (preserves TLS verification, works on legacy OpenSSL/Python 3.7).
        curl_bin = which_tool("curl")
        if not curl_bin:
            return False, b"", str(urllib_exc)
        cmd = [curl_bin, "-fsSL", "--max-time", str(int(max(10, timeout)))]
        for k, v in req_headers.items():
            cmd.extend(["-H", "{}: {}".format(k, v)])
        cmd.append(url)
        try:
            proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout + 5.0)
            if proc.returncode == 0 and proc.stdout:
                return True, proc.stdout[:max_bytes], ""
            err_txt = proc.stderr.decode("utf-8", errors="replace").strip()
            return False, b"", err_txt or str(urllib_exc)
        except Exception as curl_exc:
            return False, b"", "{} (curl: {})".format(urllib_exc, curl_exc)


def _compile_check_tree(src_root: str) -> Tuple[bool, str]:
    import py_compile

    for dname in ("ai_panel", "scripts"):
        sdir = os.path.join(src_root, dname)
        if not os.path.isdir(sdir):
            continue
        for cur, subdirs, files in os.walk(sdir):
            subdirs[:] = [s for s in subdirs if s != "__pycache__"]
            for fn in files:
                if not fn.endswith(".py"):
                    continue
                fp = os.path.join(cur, fn)
                try:
                    py_compile.compile(fp, doraise=True)
                except py_compile.PyCompileError as exc:
                    return False, "语法检查失败 ({}): {}".format(os.path.relpath(fp, src_root), exc.msg)
    return True, ""


def _backup_overlay(dst_root: str, backup_root: str) -> None:
    for dname in _OVERLAY_DIRS:
        ddir = os.path.join(dst_root, dname)
        if os.path.isdir(ddir):
            shutil.copytree(ddir, os.path.join(backup_root, dname), ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    for fname in _OVERLAY_FILES:
        df = os.path.join(dst_root, fname)
        if os.path.isfile(df):
            shutil.copy2(df, os.path.join(backup_root, fname))


def _verify_sha256_manifest(raw_bytes: bytes, filename: str, sums_text: str) -> Tuple[bool, str]:
    import hashlib

    expected = ""
    for ln in sums_text.splitlines():
        parts = ln.strip().split()
        if len(parts) >= 2 and parts[1].lstrip("*") == filename:
            expected = parts[0].strip().lower()
            break
    if not expected:
        return True, ""
    actual = hashlib.sha256(raw_bytes).hexdigest().lower()
    if actual != expected:
        return False, "SHA256 校验失败（{}）：期望 {}，实际 {}".format(filename, expected[:12], actual[:12])
    return True, ""


def _github_get_json(url: str, timeout: float = 10.0) -> Tuple[bool, Any, str]:
    headers = {
        "Accept": "application/vnd.github+json",
        "User-Agent": "muxdesk-updater/{}".format(get_local_version()),
    }
    tok = os.environ.get("GITHUB_TOKEN", "").strip()
    if tok:
        headers["Authorization"] = "Bearer " + tok
    ok, raw, err = _download_bytes(url, headers=headers, timeout=timeout, max_bytes=4 * 1024 * 1024)
    if not ok:
        if "404" in err:
            return False, None, "未找到 GitHub Release (404)"
        if "403" in err:
            return False, None, "GitHub API 访问受限或触发限流 (403)"
        return False, None, "无法连接 GitHub：{}".format(err)
    try:
        return True, json.loads(raw.decode("utf-8", errors="replace")), ""
    except ValueError as exc:
        return False, None, "GitHub API 返回异常 JSON：{}".format(exc)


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
            cached = _UPDATE_CACHE["data"]
            ttl = 300.0 if (cached and cached.get("online_checked")) else 60.0
            if cached is not None and _UPDATE_CACHE["key"] == cache_key and (now - _UPDATE_CACHE["ts"]) < ttl:
                return dict(cached)

    cur_ver = get_local_version(root)
    git_info = get_git_info(root)
    mode = _detect_install_mode(root)
    repo_url = "https://github.com/{}".format(r)
    api_url = "https://api.github.com/repos/{}/releases/latest".format(r)
    ok, rel, err = _github_get_json(api_url, timeout=10.0)
    latest_ver = ""
    rel_url = "{}/releases".format(repo_url)
    rel_notes = ""
    tarball_url = ""
    asset_tar_url = ""
    checksums_url = ""
    if ok and isinstance(rel, dict):
        tag = str(rel.get("tag_name") or "").strip()
        latest_ver = tag.lstrip("vV")
        rel_url = str(rel.get("html_url") or rel_url)
        rel_notes = str(rel.get("body") or "")[:1800]
        tarball_url = str(rel.get("tarball_url") or "")
        for asset in (rel.get("assets") or []):
            if not isinstance(asset, dict):
                continue
            anm = str(asset.get("name") or "")
            aurl = str(asset.get("browser_download_url") or "")
            if anm == "muxdesk-{}.tar.gz".format(latest_ver) and aurl:
                asset_tar_url = aurl
            elif anm == "SHA256SUMS.txt" and aurl:
                checksums_url = aurl
        if not tarball_url and tag:
            tarball_url = "{}/archive/refs/tags/{}.tar.gz".format(repo_url, tag)
    else:
        ok_tag, g_tag = _git_latest_tag(root, r)
        if ok_tag and g_tag:
            ok = True
            err = ""
            latest_ver = g_tag
            rel_url = "{}/releases/tag/v{}".format(repo_url, g_tag)
            asset_tar_url = "{}/releases/download/v{}/muxdesk-{}.tar.gz".format(repo_url, g_tag, g_tag)
            checksums_url = "{}/releases/download/v{}/SHA256SUMS.txt".format(repo_url, g_tag)
            tarball_url = "{}/archive/refs/tags/v{}.tar.gz".format(repo_url, g_tag)
    has_update = bool(latest_ver and parse_version(latest_ver) > parse_version(cur_ver))
    res = {
        "ok": True,
        "online_checked": bool(ok),
        "error": "" if ok else err,
        "repo": r,
        "repo_url": repo_url,
        "branch": b,
        "mode": mode,
        "current_version": cur_ver,
        "latest_version": latest_ver,
        "has_update": has_update,
        "release_url": rel_url,
        "release_notes": rel_notes,
        "tarball_url": tarball_url,
        "asset_tar_url": asset_tar_url,
        "checksums_url": checksums_url,
        "install_cmd": "curl -fsSL {}/releases/latest/download/install.sh | sh".format(repo_url),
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
    for rel_exec in _EXEC_FILES:
        ef = os.path.join(dst_root, rel_exec)
        if os.path.isfile(ef):
            try:
                os.chmod(ef, 0o755)
            except OSError:
                pass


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
    mode = _detect_install_mode(root)

    if mode == "pip":
        info = check_update(cfg, repo=r, branch=b, force=True, root=root)
        ver_tag = "v{}".format(info.get("latest_version") or old_ver)
        return {
            "ok": False,
            "mode": "pip",
            "error": "当前为只读或 pip 安装模式，请执行：pip install --upgrade https://github.com/{}/releases/download/{}/muxdesk-{}-py3-none-any.whl".format(
                r, ver_tag, (info.get("latest_version") or old_ver)
            ),
            "release_url": info.get("release_url") or "https://github.com/{}/releases".format(r),
        }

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
        rc_full, full_sha, _ = _run_cmd([git_bin, "rev-parse", "HEAD"], cwd=root, timeout=5.0)
        if git_info.get("branch") == "HEAD":
            return {"ok": False, "error": "当前仓库处于游离 HEAD 状态，请先切换到分支 '{}' 后再拉取更新".format(b)}
        rc_f, _, err_f = _run_cmd([git_bin, "fetch", "--tags", "origin", b], cwd=root, timeout=60.0)
        if rc_f != 0:
            return {"ok": False, "error": "git fetch 失败: {}".format(err_f or rc_f)}
        rc_p, out_p, err_p = _run_cmd([git_bin, "pull", "--ff-only", "origin", b], cwd=root, timeout=60.0)
        if rc_p != 0:
            return {"ok": False, "error": "git pull --ff-only 失败: {}".format(err_p or out_p or rc_p)}
        ok_c, err_c = _compile_check_tree(root)
        if not ok_c:
            if rc_full == 0 and full_sha:
                _run_cmd([git_bin, "reset", "--hard", full_sha], cwd=root, timeout=15.0)
            return {"ok": False, "error": "新版本{}，已自动回滚到 {}".format(err_c, old_sha or "旧提交")}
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
    asset_tar_url = str(info.get("asset_tar_url") or "")
    checksums_url = str(info.get("checksums_url") or "")
    tar_url = str(info.get("tarball_url") or "")
    new_ver = str(info.get("latest_version") or "")
    if (not asset_tar_url and not tar_url) or not new_ver:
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
        raw = b""
        chosen_name = ""
        last_err = ""
        candidates = []
        if asset_tar_url:
            candidates.append((asset_tar_url, "muxdesk-{}.tar.gz".format(new_ver), True))
        if tar_url and tar_url != asset_tar_url:
            candidates.append((tar_url, "", False))
        for cand_url, cand_name, verify_sum in candidates:
            ok_dl, dl_bytes, dl_err = _download_bytes(cand_url, headers=headers, timeout=60.0)
            if ok_dl and dl_bytes:
                raw = dl_bytes
                chosen_name = cand_name
                if verify_sum and checksums_url:
                    ok_s, s_bytes, _ = _download_bytes(checksums_url, headers=headers, timeout=15.0, max_bytes=64 * 1024)
                    if ok_s and s_bytes:
                        ok_chk, err_chk = _verify_sha256_manifest(raw, chosen_name, s_bytes.decode("utf-8", errors="replace"))
                        if not ok_chk:
                            return {"ok": False, "error": err_chk}
                break
            last_err = dl_err
        if not raw:
            return {"ok": False, "error": "下载更新包失败: {}".format(last_err or "empty response")}
        with open(tar_path, "wb") as f:
            f.write(raw)
        extract_dir = os.path.join(td, "ext")
        os.makedirs(extract_dir, exist_ok=True)
        ok_x, src_root, err_x = _safe_extract_tar(tar_path, extract_dir)
        if not ok_x:
            return {"ok": False, "error": err_x}
        ok_c, err_c = _compile_check_tree(src_root)
        if not ok_c:
            return {"ok": False, "error": "更新包{}".format(err_c)}
        backup_dir = os.path.join(td, "backup")
        os.makedirs(backup_dir, exist_ok=True)
        try:
            _backup_overlay(root, backup_dir)
            _copy_overlay(src_root, root)
        except Exception as exc:
            try:
                _copy_overlay(backup_dir, root)
            except Exception:
                pass
            return {"ok": False, "error": "覆盖更新失败并已尝试回滚: {}".format(exc)}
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
    upd_mode = _detect_install_mode(PROJECT_ROOT)
    checks.append({
        "name": "update",
        "ok": True,
        "detail": "v{} mode={} repo={} branch={} dirty={}".format(
            get_local_version(PROJECT_ROOT),
            upd_mode,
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
