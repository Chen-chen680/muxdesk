"""Safe zero-dependency image upload storage for pasted/attached composer images.

Validates MIME type AND file magic bytes (PNG/JPEG/WebP/GIF), stores files with
0700 dir / 0600 file permissions under runtime/uploads/, auto-prunes files older
than 7 days (or beyond 200 files), and serves them strictly by allowlisted
filename pattern with realpath containment.
"""

import base64
import binascii
import os
import re
import secrets
import time
from typing import Any, Dict, Optional, Tuple

from .config import PROJECT_ROOT

MAX_IMAGE_BYTES = 8 * 1024 * 1024
DEFAULT_RETENTION_SEC = 7 * 86400
MAX_UPLOAD_FILES = 200
SAFE_IMAGE_NAME_RE = re.compile(r"^img_[0-9]+_[0-9a-f]{8,16}\.(png|jpg|webp|gif)$")

_EXT_TO_MIME = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "webp": "image/webp",
    "gif": "image/gif",
}


def default_uploads_dir() -> str:
    return os.path.join(PROJECT_ROOT, "runtime", "uploads")


def sniff_image_type(raw: bytes) -> Optional[Tuple[str, str]]:
    """Return (ext, mime) if magic bytes match PNG, JPEG, GIF, WebP, BMP, ICO, or AVIF."""
    if not raw or len(raw) < 12:
        return None
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png", "image/png"
    if raw.startswith(b"\xff\xd8\xff"):
        return "jpg", "image/jpeg"
    if raw.startswith(b"GIF87a") or raw.startswith(b"GIF89a"):
        return "gif", "image/gif"
    if raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
        return "webp", "image/webp"
    if raw.startswith(b"BM") and len(raw) >= 26:
        return "bmp", "image/bmp"
    if raw.startswith(b"\x00\x00\x01\x00"):
        return "ico", "image/x-icon"
    if len(raw) >= 16 and raw[4:8] == b"ftyp" and raw[8:12] in (b"avif", b"avis", b"mif1"):
        return "avif", "image/avif"
    return None


def decode_image_payload(data_url: str = "", data_b64: str = "") -> Tuple[Optional[bytes], str, str, str]:
    """Decode base64/data URL image payload and verify magic bytes & size.

    Returns (raw_bytes, ext, mime, error).
    """
    b64 = (data_b64 or "").strip()
    if not b64 and data_url:
        raw_url = str(data_url).strip()
        if not raw_url.startswith("data:") or ";base64," not in raw_url:
            return None, "", "", "不支持的图片编码格式（需要 base64 data URL）"
        header, b64 = raw_url.split(",", 1)
        mime_part = header[5:].split(";", 1)[0].strip().lower()
        if mime_part not in ("image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"):
            return None, "", "", "仅支持 PNG / JPEG / WebP / GIF 图片"
    if not b64:
        return None, "", "", "缺少图片数据"
    # Quick upper-bound check before allocating decoded bytes.
    if len(b64) > (MAX_IMAGE_BYTES * 4 // 3) + 1024:
        return None, "", "", "图片超过 8MB 上限"
    try:
        raw = base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError):
        return None, "", "", "图片 base64 解码失败"
    if not raw:
        return None, "", "", "图片内容为空"
    if len(raw) > MAX_IMAGE_BYTES:
        return None, "", "", "图片超过 8MB 上限"
    sniffed = sniff_image_type(raw)
    if not sniffed or sniffed[0] not in _EXT_TO_MIME:
        return None, "", "", "文件内容不是有效的 PNG/JPEG/WebP/GIF 图片"
    ext, mime = sniffed
    return raw, ext, mime, ""


def _ensure_dir(uploads_dir: str) -> str:
    d = os.path.abspath(uploads_dir or default_uploads_dir())
    os.makedirs(d, mode=0o700, exist_ok=True)
    try:
        os.chmod(d, 0o700)
    except OSError:
        pass
    return d


def _prune_old(uploads_dir: str, retention_sec: float = DEFAULT_RETENTION_SEC, max_files: int = MAX_UPLOAD_FILES) -> None:
    try:
        now = time.time()
        entries = []
        for nm in os.listdir(uploads_dir):
            if not SAFE_IMAGE_NAME_RE.match(nm):
                continue
            fp = os.path.join(uploads_dir, nm)
            try:
                st = os.stat(fp)
            except OSError:
                continue
            if now - st.st_mtime > retention_sec:
                try:
                    os.unlink(fp)
                except OSError:
                    pass
                continue
            entries.append((st.st_mtime, fp))
        if len(entries) > max_files:
            entries.sort(key=lambda x: x[0])
            for _, fp in entries[: len(entries) - max_files]:
                try:
                    os.unlink(fp)
                except OSError:
                    pass
    except OSError:
        pass


def save_image_bytes(raw: bytes, uploads_dir: str = "", fixed_name: str = "") -> Dict[str, Any]:
    """Validate and save raw image bytes under uploads_dir with 0600 permissions."""
    sniffed = sniff_image_type(raw)
    if not sniffed:
        return {"ok": False, "error": "文件内容不是有效的 PNG/JPEG/WebP/GIF 图片"}
    if len(raw) > MAX_IMAGE_BYTES:
        return {"ok": False, "error": "图片超过 8MB 上限"}
    ext, mime = sniffed
    target_dir = _ensure_dir(uploads_dir)
    if fixed_name and SAFE_IMAGE_NAME_RE.match(fixed_name) and fixed_name.endswith("." + ext):
        name = fixed_name
    else:
        name = "img_{}_{}.{}".format(int(time.time() * 1000), secrets.token_hex(6), ext)
    path = os.path.join(target_dir, name)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(raw)
    except Exception:
        try:
            os.unlink(path)
        except OSError:
            pass
        raise
    _prune_old(target_dir)
    return {
        "ok": True,
        "name": name,
        "path": path,
        "ext": ext,
        "mime": mime,
        "size": len(raw),
        "url": "/api/uploads/" + name,
    }


def read_uploaded_image(name: str, uploads_dir: str = "") -> Tuple[Optional[bytes], str, str]:
    """Safely read an uploaded image strictly by allowlisted filename."""
    fn = (name or "").strip()
    m = SAFE_IMAGE_NAME_RE.match(fn)
    if not m:
        return None, "", "invalid image filename"
    root = os.path.realpath(uploads_dir or default_uploads_dir())
    target = os.path.realpath(os.path.join(root, fn))
    if not target.startswith(root + os.sep) or not os.path.isfile(target):
        return None, "", "image not found"
    try:
        with open(target, "rb") as f:
            data = f.read(MAX_IMAGE_BYTES + 1)
    except OSError as exc:
        return None, "", str(exc)
    if len(data) > MAX_IMAGE_BYTES:
        return None, "", "image too large"
    ext = m.group(1)
    return data, _EXT_TO_MIME.get(ext, "application/octet-stream"), ""
