"""Read-only Git status, commit history, untracked preview & diff inspector."""

import os
import re
import subprocess
from typing import Any, Dict, List, Optional, Tuple

from .sanitizer import redact_secrets

_MAX_DIFF_CHARS = 60000
_MAX_PREVIEW_BYTES = 16384
_COMMIT_SHA_RE = re.compile(r"^[0-9a-fA-F]{4,40}$")
_ARTIFACT_PREFIXES = ("dist/", "build/", "out/", "target/", "node_modules/", ".pytest_cache/", "__pycache__/")
_STATUS_LABELS = {
    "M": "修改",
    "A": "新增",
    "D": "删除",
    "R": "重命名",
    "C": "复制",
    "U": "冲突",
    "T": "类型变更",
    "?": "未追踪",
}


def _git(cwd: str, args: List[str], timeout: float = 6.0) -> Tuple[int, str, str]:
    try:
        proc = subprocess.run(
            ["git", "-C", cwd] + args,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout,
            errors="replace",
        )
        return proc.returncode, proc.stdout, proc.stderr
    except (subprocess.TimeoutExpired, FileNotFoundError, OSError) as exc:
        return 1, "", str(exc)


def _safe_rel_path(repo_root: str, file_path: str) -> Optional[str]:
    safe_file = (file_path or "").strip()
    if not safe_file:
        return ""
    real_root = os.path.realpath(repo_root)
    joined = os.path.realpath(os.path.join(real_root, safe_file))
    if not (joined == real_root or joined.startswith(real_root + os.sep)):
        return None
    return os.path.relpath(joined, real_root)


def _parse_numstat(raw: str) -> Dict[str, Tuple[int, int, bool]]:
    out: Dict[str, Tuple[int, int, bool]] = {}
    for ln in (raw or "").splitlines():
        parts = ln.split("\t")
        if len(parts) < 3:
            continue
        add_s, del_s, fp = parts[0], parts[1], parts[2]
        if "=>" in fp and "{" not in fp:
            fp = fp.split("=>")[-1].strip()
        is_bin = (add_s == "-" or del_s == "-")
        try:
            a_n = 0 if is_bin else int(add_s)
            d_n = 0 if is_bin else int(del_s)
        except ValueError:
            a_n, d_n = 0, 0
        out[fp.strip()] = (a_n, d_n, is_bin)
    return out


def _status_label(code: str) -> str:
    c = (code or "").strip()
    if c == "??" or c == "?":
        return _STATUS_LABELS["?"]
    ch = c[0] if c else "M"
    return _STATUS_LABELS.get(ch, c or "改动")


def _is_artifact_path(rel_path: str) -> bool:
    norm = (rel_path or "").replace("\\", "/").lstrip("./")
    return any(norm.startswith(pref) for pref in _ARTIFACT_PREFIXES)


def _parse_recent_commits(repo_root: str, limit: int = 15) -> List[Dict[str, Any]]:
    fmt = "%h%x1f%H%x1f%s%x1f%an%x1f%at%x1f%ar"
    rc, out, _ = _git(repo_root, ["log", "-n", str(max(1, min(limit, 40))), "--pretty=format:" + fmt])
    if rc != 0 or not out:
        return []
    commits: List[Dict[str, Any]] = []
    for ln in out.splitlines():
        parts = ln.split("\x1f")
        if len(parts) < 6:
            continue
        try:
            ts_val = int(parts[4])
        except ValueError:
            ts_val = 0
        commits.append({
            "short_hash": parts[0].strip(),
            "hash": parts[1].strip(),
            "subject": redact_secrets(parts[2].strip())[:180],
            "author": parts[3].strip()[:60],
            "ts": ts_val,
            "rel_time": parts[5].strip(),
        })
    return commits


def _parse_commit_detail(repo_root: str, ref: str, safe_rel: str) -> Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]], str, str, bool]:
    fmt = "%h%x1f%H%x1f%s%x1f%an%x1f%at%x1f%ar%x1f%b"
    rc_m, meta_out, err_m = _git(repo_root, ["show", "-s", "--pretty=format:" + fmt, ref])
    if rc_m != 0 or not meta_out.strip():
        return None, [], "", err_m.strip() or "commit not found", False
    parts = meta_out.split("\x1f", 6)
    try:
        ts_val = int(parts[4]) if len(parts) > 4 else 0
    except ValueError:
        ts_val = 0
    c_info = {
        "short_hash": parts[0].strip(),
        "hash": parts[1].strip() if len(parts) > 1 else parts[0].strip(),
        "subject": redact_secrets((parts[2] if len(parts) > 2 else "").strip())[:200],
        "author": (parts[3] if len(parts) > 3 else "").strip()[:60],
        "ts": ts_val,
        "rel_time": (parts[5] if len(parts) > 5 else "").strip(),
        "body": redact_secrets((parts[6] if len(parts) > 6 else "").strip())[:1200],
    }
    _, ns_out, _ = _git(repo_root, ["show", "--numstat", "--pretty=format:", ref])
    num_map = _parse_numstat(ns_out)
    _, st_out, _ = _git(repo_root, ["show", "--name-status", "--pretty=format:", ref])
    c_files: List[Dict[str, Any]] = []
    for ln in st_out.splitlines()[:160]:
        cols = ln.split("\t")
        if len(cols) < 2:
            continue
        code = cols[0].strip()
        fpath = cols[-1].strip()
        a_n, d_n, is_bin = num_map.get(fpath, (0, 0, False))
        c_files.append({
            "status": code[:2],
            "label": _status_label(code),
            "group": "commit",
            "path": fpath,
            "add": a_n,
            "del": d_n,
            "binary": is_bin,
            "is_artifact": _is_artifact_path(fpath),
        })
    show_args = ["show", "--no-color", "--pretty=format:", ref]
    if safe_rel:
        show_args.extend(["--", safe_rel])
    _, diff_out, _ = _git(repo_root, show_args)
    truncated = False
    if len(diff_out) > _MAX_DIFF_CHARS:
        diff_out = diff_out[:_MAX_DIFF_CHARS]
        truncated = True
    _, stat_out, _ = _git(repo_root, ["show", "--stat", "--pretty=format:", ref])
    return c_info, c_files, stat_out.strip(), diff_out, truncated


def _read_untracked_preview(repo_root: str, rel_path: str) -> Dict[str, Any]:
    full_p = os.path.join(repo_root, rel_path)
    if not os.path.isfile(full_p):
        return {"path": rel_path, "size": 0, "binary": False, "truncated": False, "content": ""}
    try:
        sz = os.path.getsize(full_p)
        with open(full_p, "rb") as f:
            raw = f.read(_MAX_PREVIEW_BYTES + 1)
    except OSError as exc:
        return {"path": rel_path, "size": 0, "binary": False, "truncated": False, "content": "读取失败: {}".format(exc)}
    trunc = len(raw) > _MAX_PREVIEW_BYTES
    sample = raw[:_MAX_PREVIEW_BYTES]
    if b"\x00" in sample[:4096]:
        return {"path": rel_path, "size": sz, "binary": True, "truncated": False, "content": ""}
    txt = redact_secrets(sample.decode("utf-8", errors="replace"))
    return {"path": rel_path, "size": sz, "binary": False, "truncated": trunc, "content": txt}


def _strip_git_path(raw_p: str) -> str:
    s = (raw_p or "").strip()
    if " -> " in s:
        s = s.split(" -> ")[-1].strip()
    if s.startswith('"') and s.endswith('"') and len(s) >= 2:
        s = s[1:-1]
    return s


def inspect_git_diff(
    cwd: str, file_path: str = "", mode: str = "work", commit: str = ""
) -> Dict[str, Any]:
    path = os.path.expanduser((cwd or "").strip())
    if not path or not os.path.isdir(path):
        return {"ok": False, "error": "directory does not exist: {}".format(path)}

    rc_top, top_out, _ = _git(path, ["rev-parse", "--show-toplevel"])
    if rc_top != 0:
        return {"ok": True, "is_git": False, "cwd": path, "message": "当前目录不是 Git 仓库"}
    repo_root = top_out.strip()

    safe_rel = _safe_rel_path(repo_root, file_path)
    if safe_rel is None:
        return {"ok": False, "error": "invalid file path"}

    m_norm = (mode or "work").strip().lower()
    if m_norm == "summary":
        # A badge must not compute patches, history or ahead/behind counts.
        rc, out, _ = _git(repo_root, ["--no-optional-locks", "status", "--porcelain=v1", "-buall"])
        if rc or not out:
            return {"ok": False, "error": "无法读取 Git 状态"}
        lines = out.splitlines()
        branch = lines[0][3:].split("...", 1)[0]
        return {"ok": True, "is_git": True, "branch": branch, "changed_count": len(lines) - 1}

    if m_norm not in ("work", "last", "commit", "history"):
        m_norm = "work"

    _, branch_out, _ = _git(repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])
    branch = branch_out.strip() or "HEAD"

    ahead = 0
    behind = 0
    has_upstream = False
    rc_ab, ab_out, _ = _git(repo_root, ["rev-list", "--left-right", "--count", "@{u}...HEAD"])
    if rc_ab == 0 and ab_out.strip():
        ab_parts = ab_out.strip().split()
        if len(ab_parts) >= 2:
            try:
                behind, ahead = int(ab_parts[0]), int(ab_parts[1])
                has_upstream = True
            except ValueError:
                pass

    recent_commits = _parse_recent_commits(repo_root, limit=15)
    last_commit = recent_commits[0] if recent_commits else None

    # Always parse working-tree counts so the tab pill accurately reflects local status in all modes.
    _, status_out, _ = _git(repo_root, ["status", "--porcelain=v1", "-uall"])
    _, ns_head_out, _ = _git(repo_root, ["diff", "--numstat", "HEAD"])
    ns_head = _parse_numstat(ns_head_out)
    _, ns_stg_out, _ = _git(repo_root, ["diff", "--numstat", "--cached"])
    ns_stg = _parse_numstat(ns_stg_out)
    _, ns_ust_out, _ = _git(repo_root, ["diff", "--numstat"])
    ns_ust = _parse_numstat(ns_ust_out)

    work_files: List[Dict[str, Any]] = []
    staged_cnt = 0
    unstaged_cnt = 0
    untracked_cnt = 0
    total_add = 0
    total_del = 0
    for ln in status_out.splitlines()[:160]:
        if len(ln) < 3:
            continue
        x_ch, y_ch = ln[0], ln[1]
        fpath = _strip_git_path(ln[3:])
        if x_ch == "?" and y_ch == "?":
            untracked_cnt += 1
            work_files.append({
                "status": "??",
                "label": _STATUS_LABELS["?"],
                "group": "untracked",
                "path": fpath,
                "add": 0,
                "del": 0,
                "binary": False,
                "is_artifact": _is_artifact_path(fpath),
            })
            continue
        if x_ch not in (" ", "?"):
            staged_cnt += 1
            a_n, d_n, is_bin = ns_stg.get(fpath, ns_head.get(fpath, (0, 0, False)))
            total_add += a_n
            total_del += d_n
            work_files.append({
                "status": x_ch,
                "label": _status_label(x_ch),
                "group": "staged",
                "path": fpath,
                "add": a_n,
                "del": d_n,
                "binary": is_bin,
                "is_artifact": _is_artifact_path(fpath),
            })
        if y_ch not in (" ", "?"):
            unstaged_cnt += 1
            a_n, d_n, is_bin = ns_ust.get(fpath, ns_head.get(fpath, (0, 0, False)))
            if x_ch in (" ", "?"):
                total_add += a_n
                total_del += d_n
            work_files.append({
                "status": y_ch,
                "label": _status_label(y_ch),
                "group": "unstaged",
                "path": fpath,
                "add": a_n,
                "del": d_n,
                "binary": is_bin,
                "is_artifact": _is_artifact_path(fpath),
            })

    counts = {
        "staged": staged_cnt,
        "unstaged": unstaged_cnt,
        "untracked": untracked_cnt,
        "tracked": staged_cnt + unstaged_cnt,
        "total": len(work_files),
        "add": total_add,
        "del": total_del,
    }

    base_resp: Dict[str, Any] = {
        "ok": True,
        "is_git": True,
        "repo_root": repo_root,
        "repo_name": os.path.basename(repo_root.rstrip("/")) or repo_root,
        "branch": branch,
        "ahead": ahead,
        "behind": behind,
        "has_upstream": has_upstream,
        "mode": m_norm,
        "changed_count": len(status_out.splitlines()),
        "counts": counts,
        "recent_commits": recent_commits,
        "last_commit": last_commit,
        "file": safe_rel,
        "truncated": False,
        "untracked_preview": None,
        "active_commit": None,
    }

    if m_norm == "history":
        base_resp.update({"files": work_files, "stat": "", "diff": ""})
        return base_resp

    if m_norm in ("last", "commit"):
        ref = "HEAD"
        if m_norm == "commit":
            c_sha = (commit or "").strip()
            if not _COMMIT_SHA_RE.match(c_sha):
                return {"ok": False, "error": "invalid commit hash"}
            ref = c_sha
        c_info, c_files, stat_out, diff_out, truncated = _parse_commit_detail(repo_root, ref, safe_rel)
        if c_info is None:
            return {"ok": False, "error": diff_out or "commit not found"}
        base_resp.update({
            "active_commit": c_info,
            "files": c_files,
            "stat": redact_secrets(stat_out),
            "diff": redact_secrets(diff_out),
            "truncated": truncated,
        })
        return base_resp

    # mode == "work"
    untracked_match = next((f for f in work_files if f["group"] == "untracked" and f["path"] == safe_rel), None)
    if safe_rel and untracked_match is not None:
        base_resp.update({
            "files": work_files,
            "stat": "",
            "diff": "",
            "untracked_preview": _read_untracked_preview(repo_root, safe_rel),
        })
        return base_resp

    _, stat_out, _ = _git(repo_root, ["diff", "--stat", "HEAD"])
    if not stat_out.strip():
        _, stat_out, _ = _git(repo_root, ["diff", "--stat"])

    diff_args = ["diff", "--no-color", "HEAD"]
    if safe_rel:
        diff_args.extend(["--", safe_rel])
    rc_d, diff_out, _ = _git(repo_root, diff_args)
    if rc_d != 0 or not diff_out.strip():
        fallback_args = ["diff", "--no-color"]
        if safe_rel:
            fallback_args.extend(["--", safe_rel])
        _, diff_out, _ = _git(repo_root, fallback_args)

    truncated = False
    if len(diff_out) > _MAX_DIFF_CHARS:
        diff_out = diff_out[:_MAX_DIFF_CHARS]
        truncated = True

    base_resp.update({
        "files": work_files,
        "stat": redact_secrets(stat_out.strip()),
        "diff": redact_secrets(diff_out),
        "truncated": truncated,
    })
    return base_resp
