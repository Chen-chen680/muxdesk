"""Read-only Git status & diff inspector for AI session working directories."""

import os
import subprocess
from typing import Any, Dict, List, Tuple

from .sanitizer import redact_secrets

_MAX_DIFF_CHARS = 60000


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


def inspect_git_diff(cwd: str, file_path: str = "") -> Dict[str, Any]:
    path = os.path.expanduser((cwd or "").strip())
    if not path or not os.path.isdir(path):
        return {"ok": False, "error": "directory does not exist: {}".format(path)}

    rc_top, top_out, err_top = _git(path, ["rev-parse", "--show-toplevel"])
    if rc_top != 0:
        return {"ok": True, "is_git": False, "cwd": path, "message": "当前目录不是 Git 仓库"}
    repo_root = top_out.strip()

    _, branch_out, _ = _git(repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])
    branch = branch_out.strip() or "HEAD"

    _, status_out, _ = _git(repo_root, ["status", "--short", "-uall"])
    files: List[Dict[str, str]] = []
    for ln in status_out.splitlines()[:120]:
        if len(ln) < 3:
            continue
        code = ln[:2].strip() or "?"
        fpath = ln[3:].strip()
        files.append({"status": code, "path": fpath})

    _, stat_out, _ = _git(repo_root, ["diff", "--stat", "HEAD"])
    if not stat_out.strip():
        _, stat_out, _ = _git(repo_root, ["diff", "--stat"])

    diff_args = ["diff", "--no-color", "HEAD"]
    safe_file = (file_path or "").strip()
    if safe_file:
        # Restrict path strictly inside repo_root.
        joined = os.path.realpath(os.path.join(repo_root, safe_file))
        if not joined.startswith(os.path.realpath(repo_root) + os.sep):
            return {"ok": False, "error": "invalid file path"}
        rel = os.path.relpath(joined, os.path.realpath(repo_root))
        diff_args.extend(["--", rel])

    rc_d, diff_out, _ = _git(repo_root, diff_args)
    if rc_d != 0 or not diff_out.strip():
        # Fallback if repo has no commits yet or file is staged/unstaged.
        fallback_args = ["diff", "--no-color"]
        if safe_file:
            fallback_args.extend(["--", safe_file])
        _, diff_out, _ = _git(repo_root, fallback_args)

    truncated = False
    if len(diff_out) > _MAX_DIFF_CHARS:
        diff_out = diff_out[:_MAX_DIFF_CHARS]
        truncated = True

    return {
        "ok": True,
        "is_git": True,
        "repo_root": repo_root,
        "branch": branch,
        "files": files,
        "stat": redact_secrets(stat_out.strip()),
        "diff": redact_secrets(diff_out),
        "file": safe_file,
        "truncated": truncated,
    }
