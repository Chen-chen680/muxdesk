"""Zero-dependency structured preview parsers for CSV, TSV, JSON, JSONL, and XLSX."""

import csv
import datetime
import io
import json
import math
import os
import re
import zipfile
from typing import Any, Dict, List, Optional, Tuple
from xml.etree import ElementTree as ET

from .sanitizer import redact_secrets

MAX_RAW_TEXT_BYTES = 131072
MAX_STRUCT_READ_BYTES = 2 * 1024 * 1024
MAX_XLSX_FILE_BYTES = 20 * 1024 * 1024
MAX_XML_ENTRY_BYTES = 16 * 1024 * 1024
MAX_TABLE_ROWS = 300
MAX_TABLE_COLS = 60
MAX_CELL_CHARS = 1000
MAX_SCAN_ROWS = 10000
MAX_XLSX_SHEETS = 20
MAX_JSON_PRETTY_CHARS = 262144

_SENSITIVE_KEY_RE = re.compile(
    r"^(?:api[_\-]?key|access[_\-]?token|auth[_\-]?token|secret[_\-]?key|"
    r"app[_\-]?secret|password|passwd|cookie|token)$",
    re.IGNORECASE,
)
_MISSING_VALS = {"", "-", "--", "—", "n/a", "na", "null", "none", "nan", "#n/a"}
_NUM_CLEAN_RE = re.compile(r"^[+−\-]?[$¥€£]?\s*[\d,]+(?:\.\d+)?\s*%?$")
_CELL_REF_RE = re.compile(r"^([A-Za-z]+)")
_BUILTIN_DATE_FMT_IDS = set(range(14, 23)) | set(range(27, 37)) | {45, 46, 47} | set(range(50, 59))
_BUILTIN_TIME_FMT_IDS = {18, 19, 20, 21, 45, 46, 47}
_OLE2_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
_PREFERRED_TABLE_KEYS = ("rows", "items", "data", "records", "results", "list", "entries", "values")

try:
    csv.field_size_limit(min(csv.field_size_limit(), 1024 * 1024))
except (ValueError, OverflowError):
    pass


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _cap_str(val: Any, limit: int = MAX_CELL_CHARS) -> str:
    s = "" if val is None else str(val)
    if len(s) > limit:
        s = s[:limit] + "…"
    return s


def _redact_cell(val: str) -> str:
    if not val:
        return ""
    return redact_secrets(_cap_str(val))


def _redact_obj(obj: Any, depth: int = 0) -> Any:
    if depth > 40:
        return _cap_str(repr(obj), 200)
    if isinstance(obj, dict):
        out: Dict[str, Any] = {}
        for k, v in obj.items():
            ks = str(k)
            if _SENSITIVE_KEY_RE.match(ks) and isinstance(v, str) and v:
                out[ks] = "***REDACTED***"
            else:
                out[ks] = _redact_obj(v, depth + 1)
        return out
    if isinstance(obj, list):
        return [_redact_obj(it, depth + 1) for it in obj]
    if isinstance(obj, str):
        return redact_secrets(obj)
    return obj


def _decode_text_bytes(raw_bytes: bytes, truncated: bool = False) -> Tuple[str, str]:
    if raw_bytes.startswith(b"\xef\xbb\xbf"):
        data = raw_bytes
        if truncated:
            # Trim incomplete trailing UTF-8 multibyte sequence.
            trim = 0
            while trim < 3 and len(data) - trim > 3 and (data[len(data) - 1 - trim] & 0xC0) == 0x80:
                trim += 1
            if trim > 0 and len(data) - trim > 3 and (data[len(data) - 1 - trim] & 0x80):
                data = data[: len(data) - 1 - trim]
        try:
            return data.decode("utf-8-sig"), "utf-8-sig"
        except UnicodeDecodeError:
            return data.decode("utf-8-sig", errors="replace"), "utf-8-sig"

    probe = raw_bytes[:65536]
    if truncated and len(probe) == len(raw_bytes):
        while probe and (probe[-1] & 0xC0) == 0x80:
            probe = probe[:-1]
        if probe and (probe[-1] & 0x80):
            probe = probe[:-1]
    try:
        probe.decode("utf-8")
        data = raw_bytes
        if truncated:
            trim = 0
            while trim < 3 and trim < len(data) and (data[len(data) - 1 - trim] & 0xC0) == 0x80:
                trim += 1
            if trim > 0 and trim < len(data) and (data[len(data) - 1 - trim] & 0x80):
                data = data[: len(data) - 1 - trim]
        return data.decode("utf-8", errors="replace"), "utf-8"
    except UnicodeDecodeError:
        try:
            return raw_bytes.decode("gb18030", errors="replace"), "gb18030"
        except Exception:
            return raw_bytes.decode("utf-8", errors="replace"), "utf-8"


def _is_numeric_cell(val: str) -> bool:
    s = (val or "").strip()
    if not s or s.lower() in _MISSING_VALS:
        return False
    if not _NUM_CLEAN_RE.match(s):
        return False
    cleaned = s.replace(",", "").replace(" ", "").replace("−", "-")
    for ch in ("$", "¥", "€", "£", "%"):
        cleaned = cleaned.replace(ch, "")
    try:
        v = float(cleaned)
        return math.isfinite(v)
    except ValueError:
        return False


def _infer_numeric_cols(rows: List[List[str]], col_count: int) -> List[bool]:
    res: List[bool] = []
    sample = rows[:120]
    for ci in range(col_count):
        non_empty = 0
        num_ok = 0
        for row in sample:
            cell = row[ci].strip() if ci < len(row) else ""
            if not cell or cell.lower() in _MISSING_VALS:
                continue
            non_empty += 1
            if _is_numeric_cell(cell):
                num_ok += 1
        res.append(bool(non_empty >= 1 and (num_ok / float(non_empty)) >= 0.8))
    return res


def _detect_delimiter(text: str, ext: str) -> str:
    if ext in (".tsv", ".tab"):
        return "\t"
    lines = [ln for ln in text.splitlines() if ln.strip()][:12]
    if not lines:
        return ","
    sample_block = "\n".join(lines)
    candidates = [",", "\t", ";", "|"]
    best_delim = ","
    best_score = (-1, -1.0, -1)
    for idx, d in enumerate(candidates):
        if d not in sample_block:
            continue
        counts: List[int] = []
        try:
            reader = csv.reader(io.StringIO(sample_block), delimiter=d)
            for row in reader:
                if row:
                    counts.append(len(row))
        except csv.Error:
            continue
        if not counts:
            continue
        max_c = max(counts)
        if max_c <= 1:
            continue
        freq: Dict[int, int] = {}
        for c in counts:
            freq[c] = freq.get(c, 0) + 1
        mode_c, mode_hits = max(freq.items(), key=lambda kv: (kv[1], kv[0]))
        if mode_c <= 1:
            continue
        ratio = mode_hits / float(len(counts))
        # Favor consistent multi-column rows; break ties toward comma > tab > semicolon > pipe.
        score = (1 if ratio >= 0.7 else 0, round(ratio * 100) + min(mode_c, 30) * 0.1, -idx)
        if score > best_score:
            best_score = score
            best_delim = d
    return best_delim


def _finalize_table(
    raw_rows: List[List[str]],
    total_rows_seen: int,
    total_cols_seen: int,
    fmt: str,
    file_truncated: bool = False,
    delimiter: str = "",
    encoding: str = "",
    auto_header: bool = True,
) -> Dict[str, Any]:
    if not raw_rows:
        return {
            "format": fmt,
            "delimiter": delimiter,
            "encoding": encoding,
            "headers": [],
            "rows": [],
            "total_rows": 0,
            "total_cols": 0,
            "shown_rows": 0,
            "shown_cols": 0,
            "truncated_rows": False,
            "truncated_cols": False,
            "file_truncated": file_truncated,
            "has_header": False,
            "numeric_cols": [],
        }

    col_count = max(1, min(total_cols_seen or max(len(r) for r in raw_rows), MAX_TABLE_COLS))
    has_header = False
    if auto_header and len(raw_rows) >= 1:
        first = raw_rows[0][:col_count]
        non_empty = [c.strip() for c in first if c.strip()]
        all_numeric = bool(non_empty) and all(_is_numeric_cell(c) for c in non_empty)
        has_header = not all_numeric

    if has_header:
        hdr_raw = raw_rows[0][:col_count]
        headers = [
            _redact_cell(hdr_raw[i]).strip() if i < len(hdr_raw) and hdr_raw[i].strip() else "Col {}".format(i + 1)
            for i in range(col_count)
        ]
        data_rows_raw = raw_rows[1 : MAX_TABLE_ROWS + 1]
        total_data_rows = max(len(data_rows_raw), total_rows_seen - 1)
    else:
        headers = ["Col {}".format(i + 1) for i in range(col_count)]
        data_rows_raw = raw_rows[:MAX_TABLE_ROWS]
        total_data_rows = max(len(data_rows_raw), total_rows_seen)

    rows: List[List[str]] = []
    sens_cols = [bool(_SENSITIVE_KEY_RE.match(h.strip())) for h in headers]
    for r in data_rows_raw:
        padded = [
            "***REDACTED***" if (sens_cols[i] and i < len(r) and str(r[i]).strip())
            else (_redact_cell(r[i]) if i < len(r) else "")
            for i in range(col_count)
        ]
        rows.append(padded)

    numeric_cols = _infer_numeric_cols(rows, col_count)
    return {
        "format": fmt,
        "delimiter": delimiter,
        "encoding": encoding,
        "headers": headers,
        "rows": rows,
        "total_rows": total_data_rows,
        "total_cols": max(col_count, total_cols_seen),
        "shown_rows": len(rows),
        "shown_cols": col_count,
        "truncated_rows": (total_data_rows > len(rows)) or file_truncated,
        "truncated_cols": total_cols_seen > col_count,
        "file_truncated": file_truncated,
        "has_header": has_header,
        "numeric_cols": numeric_cols,
    }


def parse_delimited_bytes(raw_bytes: bytes, file_size: int, ext: str) -> Dict[str, Any]:
    file_truncated = file_size > len(raw_bytes)
    text, encoding = _decode_text_bytes(raw_bytes, truncated=file_truncated)
    text_norm = text.replace("\r\n", "\n").replace("\r", "\n")
    if file_truncated and "\n" in text_norm:
        text_norm = text_norm.rsplit("\n", 1)[0]

    delim = _detect_delimiter(text_norm[:8192], ext)
    fmt = "tsv" if delim == "\t" else "csv"

    sample_rows: List[List[str]] = []
    total_rows = 0
    total_cols = 0
    try:
        reader = csv.reader(io.StringIO(text_norm), delimiter=delim)
        for row in reader:
            if not row or (len(row) == 1 and not row[0].strip()):
                continue
            total_rows += 1
            if len(row) > total_cols:
                total_cols = len(row)
            if len(sample_rows) < MAX_TABLE_ROWS + 1:
                sample_rows.append([_cap_str(c) for c in row[:MAX_TABLE_COLS]])
            if total_rows >= MAX_SCAN_ROWS:
                break
    except csv.Error:
        for ln in text_norm.splitlines():
            if not ln.strip():
                continue
            parts = ln.split(delim)
            total_rows += 1
            if len(parts) > total_cols:
                total_cols = len(parts)
            if len(sample_rows) < MAX_TABLE_ROWS + 1:
                sample_rows.append([_cap_str(c) for c in parts[:MAX_TABLE_COLS]])
            if total_rows >= MAX_SCAN_ROWS:
                break

    raw_preview = text_norm[:MAX_RAW_TEXT_BYTES]
    table = _finalize_table(
        sample_rows,
        total_rows_seen=total_rows,
        total_cols_seen=total_cols,
        fmt=fmt,
        file_truncated=file_truncated,
        delimiter=delim,
        encoding=encoding,
        auto_header=True,
    )
    return {
        "file_type": "table",
        "lang": fmt,
        "truncated": file_truncated or table["truncated_rows"] or len(text_norm) > MAX_RAW_TEXT_BYTES,
        "content": redact_secrets(raw_preview),
        "table": table,
    }


def _dicts_to_table(items: List[Dict[str, Any]], total_count: int, fmt: str = "json", table_path: str = "") -> Dict[str, Any]:
    headers: List[str] = []
    seen = set()
    truncated_cols = False
    for it in items:
        if not isinstance(it, dict):
            continue
        for k in it.keys():
            ks = str(k)
            if ks not in seen:
                if len(headers) >= MAX_TABLE_COLS:
                    truncated_cols = True
                    continue
                seen.add(ks)
                headers.append(ks)
    rows: List[List[str]] = []
    for it in items[:MAX_TABLE_ROWS]:
        if not isinstance(it, dict):
            rows.append([_cap_str(it)] + [""] * max(0, len(headers) - 1))
            continue
        row: List[str] = []
        for h in headers:
            v = it.get(h, "")
            if v is None:
                row.append("")
            elif isinstance(v, bool):
                row.append("true" if v else "false")
            elif isinstance(v, (dict, list)):
                row.append(_cap_str(json.dumps(v, ensure_ascii=False)))
            else:
                row.append(_cap_str(v))
        rows.append(row)
    numeric_cols = _infer_numeric_cols(rows, len(headers))
    return {
        "format": fmt,
        "delimiter": "",
        "encoding": "utf-8",
        "table_path": table_path,
        "headers": headers,
        "rows": rows,
        "total_rows": max(total_count, len(rows)),
        "total_cols": len(headers) + (1 if truncated_cols else 0),
        "shown_rows": len(rows),
        "shown_cols": len(headers),
        "truncated_rows": total_count > len(rows),
        "truncated_cols": truncated_cols,
        "file_truncated": False,
        "has_header": True,
        "numeric_cols": numeric_cols,
    }


def _is_dict_list(obj: Any) -> bool:
    if not isinstance(obj, list) or not obj:
        return False
    sample = obj[:50]
    dicts = sum(1 for x in sample if isinstance(x, dict))
    return dicts >= 1 and (dicts / float(len(sample))) >= 0.6


def _extract_json_table(parsed: Any) -> Optional[Dict[str, Any]]:
    if _is_dict_list(parsed):
        return _dicts_to_table(parsed[:MAX_TABLE_ROWS], len(parsed), fmt="json", table_path="")
    if isinstance(parsed, dict):
        best_score = -1
        best_path = ""
        best_list: Optional[List[Any]] = None

        def _consider(path_label: str, val: Any) -> None:
            nonlocal best_score, best_path, best_list
            if not _is_dict_list(val):
                return
            key_leaf = path_label.rsplit(".", 1)[-1].lower()
            bonus = 1000 if key_leaf in _PREFERRED_TABLE_KEYS else 0
            score = bonus + len(val)
            if score > best_score:
                best_score = score
                best_path = path_label
                best_list = val

        for k, v in parsed.items():
            ks = str(k)
            _consider(ks, v)
            if isinstance(v, dict):
                for k2, v2 in v.items():
                    _consider("{}.{}".format(ks, k2), v2)
        if best_list is not None:
            return _dicts_to_table(best_list[:MAX_TABLE_ROWS], len(best_list), fmt="json", table_path=best_path)
    return None


def _summarize_json_obj(parsed: Any) -> Dict[str, Any]:
    if isinstance(parsed, dict):
        keys_info = []
        for k, v in list(parsed.items())[:80]:
            if isinstance(v, dict):
                tname, sz = "object", len(v)
            elif isinstance(v, list):
                tname, sz = "array", len(v)
            elif v is None:
                tname, sz = "null", 0
            elif isinstance(v, bool):
                tname, sz = "boolean", 0
            elif isinstance(v, (int, float)):
                tname, sz = "number", 0
            else:
                tname, sz = "string", len(str(v))
            keys_info.append({"key": str(k), "type": tname, "size": sz})
        return {"root_type": "object", "total_keys": len(parsed), "total_items": 0, "keys_preview": keys_info}
    if isinstance(parsed, list):
        return {"root_type": "array", "total_keys": 0, "total_items": len(parsed), "keys_preview": []}
    return {"root_type": "primitive", "total_keys": 0, "total_items": 0, "keys_preview": []}


def parse_json_bytes(raw_bytes: bytes, file_size: int) -> Dict[str, Any]:
    file_truncated = file_size > len(raw_bytes)
    text, _ = _decode_text_bytes(raw_bytes, truncated=file_truncated)
    if not file_truncated:
        try:
            parsed = json.loads(text)
        except ValueError as exc:
            return {
                "file_type": "json",
                "lang": "json",
                "truncated": False,
                "content": redact_secrets(text[:MAX_RAW_TEXT_BYTES]),
                "json_meta": {"valid": False, "error": str(exc), "root_type": "invalid", "parse_truncated": False},
            }
        safe_obj = _redact_obj(parsed)
        meta = _summarize_json_obj(safe_obj)
        meta["valid"] = True
        meta["error"] = ""
        meta["parse_truncated"] = False
        table = _extract_json_table(safe_obj)
        if table:
            meta["table_path"] = table.get("table_path", "")
        pretty = json.dumps(safe_obj, ensure_ascii=False, indent=2)
        content_truncated = len(pretty) > MAX_JSON_PRETTY_CHARS
        if content_truncated:
            pretty = pretty[:MAX_JSON_PRETTY_CHARS]
        res: Dict[str, Any] = {
            "file_type": "json",
            "lang": "json",
            "truncated": content_truncated,
            "content": pretty,
            "json_meta": meta,
        }
        if table:
            res["table"] = table
        return res

    return {
        "file_type": "json",
        "lang": "json",
        "truncated": True,
        "content": redact_secrets(text[:MAX_RAW_TEXT_BYTES]),
        "json_meta": {
            "valid": False,
            "error": "文件超过 {} MB，已截断显示原始内容".format(MAX_STRUCT_READ_BYTES // (1024 * 1024)),
            "root_type": "large",
            "parse_truncated": True,
        },
    }


def parse_jsonl_bytes(raw_bytes: bytes, file_size: int) -> Dict[str, Any]:
    file_truncated = file_size > len(raw_bytes)
    text, encoding = _decode_text_bytes(raw_bytes, truncated=file_truncated)
    text_norm = text.replace("\r\n", "\n").replace("\r", "\n")
    if file_truncated and "\n" in text_norm:
        text_norm = text_norm.rsplit("\n", 1)[0]

    items: List[Any] = []
    total_items = 0
    invalid_lines = 0
    dict_count = 0
    for ln in text_norm.splitlines():
        st = ln.strip()
        if not st:
            continue
        total_items += 1
        if len(items) < MAX_TABLE_ROWS:
            try:
                obj = _redact_obj(json.loads(st))
                items.append(obj)
                if isinstance(obj, dict):
                    dict_count += 1
            except ValueError:
                invalid_lines += 1
        elif total_items >= MAX_SCAN_ROWS:
            break

    table = None
    if items and dict_count >= max(1, int(len(items) * 0.5)):
        table = _dicts_to_table(items, total_items, fmt="jsonl", table_path="")
        table["encoding"] = encoding
        table["file_truncated"] = file_truncated

    res: Dict[str, Any] = {
        "file_type": "jsonl",
        "lang": "json",
        "truncated": file_truncated or total_items > len(items) or len(text_norm) > MAX_RAW_TEXT_BYTES,
        "content": redact_secrets(text_norm[:MAX_RAW_TEXT_BYTES]),
        "json_meta": {
            "valid": invalid_lines == 0,
            "error": "{} 行无法解析为 JSON".format(invalid_lines) if invalid_lines else "",
            "root_type": "jsonl",
            "total_items": total_items,
            "shown_items": len(items),
            "invalid_lines": invalid_lines,
            "parse_truncated": file_truncated,
        },
        "jsonl_items": items,
    }
    if table:
        res["table"] = table
    return res


class _BoundedReader(object):
    """Wrap a ZipExtFile stream so XML parsing cannot blow memory on zip bombs."""

    def __init__(self, stream: Any, limit: int) -> None:
        self._stream = stream
        self._limit = limit
        self._read = 0

    def read(self, n: int = -1) -> bytes:
        if n == 0:
            return b""
        remain = self._limit - self._read
        if remain < 0:
            raise ValueError("Excel XML entry exceeds safety limit")
        if n is None or n < 0:
            chunk = self._stream.read(remain + 1)
        else:
            chunk = self._stream.read(min(n, remain + 1))
        if not chunk:
            return b""
        self._read += len(chunk)
        if self._read > self._limit:
            raise ValueError("Excel XML entry exceeds safety limit")
        return chunk


def _normalize_zip_member(target: str) -> str:
    t = (target or "").replace("\\", "/").strip()
    if t.startswith("/"):
        t = t.lstrip("/")
    elif not t.startswith("xl/"):
        t = "xl/" + t
    norm_parts: List[str] = []
    for part in t.split("/"):
        if not part or part == ".":
            continue
        if part == "..":
            if norm_parts:
                norm_parts.pop()
            else:
                return ""
        else:
            norm_parts.append(part)
    return "/".join(norm_parts)


def _col_letters_to_idx(ref: str) -> Optional[int]:
    m = _CELL_REF_RE.match((ref or "").strip())
    if not m:
        return None
    idx = 0
    for ch in m.group(1).upper():
        idx = idx * 26 + (ord(ch) - 64)
    return idx - 1


def _is_date_format_code(code: str) -> str:
    if not code:
        return ""
    cleaned = re.sub(r'"[^"]*"', "", code)
    cleaned = re.sub(r"\[[^\]]*\]", "", cleaned)
    cleaned = re.sub(r"\\.", "", cleaned).lower()
    has_date = any(ch in cleaned for ch in ("y", "d"))
    has_time = any(ch in cleaned for ch in ("h", "s"))
    if has_date and has_time:
        return "datetime"
    if has_date:
        return "date"
    if has_time:
        return "time"
    if "m" in cleaned and not re.search(r"0\s*m|m\s*0", cleaned):
        return "date"
    return ""


def _excel_serial_to_str(raw: str, is_date1904: bool, fmt_kind: str) -> str:
    try:
        num = float(raw)
    except ValueError:
        return raw
    if not math.isfinite(num) or num < 0 or num > 2958465:
        return raw
    try:
        if is_date1904:
            base = datetime.datetime(1904, 1, 1)
            dt = base + datetime.timedelta(days=num)
        else:
            if num < 1.0 and fmt_kind == "time":
                secs = int(round(num * 86400)) % 86400
                return "{:02d}:{:02d}:{:02d}".format(secs // 3600, (secs % 3600) // 60, secs % 60)
            base = datetime.datetime(1899, 12, 30) if num >= 60 else datetime.datetime(1899, 12, 31)
            dt = base + datetime.timedelta(days=num)
    except (OverflowError, ValueError):
        return raw
    if fmt_kind == "time":
        return dt.strftime("%H:%M:%S")
    if fmt_kind == "datetime" or (abs(num - round(num)) > 1e-6):
        return dt.strftime("%Y-%m-%d %H:%M:%S")
    return dt.strftime("%Y-%m-%d")


def _extract_elem_text(elem: ET.Element) -> str:
    parts: List[str] = []

    def _walk(node: ET.Element) -> None:
        lt = _local_tag(node.tag)
        if lt == "rPh":
            return
        if lt == "t" and node.text:
            parts.append(node.text)
            return
        for child in node:
            _walk(child)

    _walk(elem)
    return "".join(parts)


def _load_xlsx_styles(zf: zipfile.ZipFile) -> List[str]:
    names = set(zf.namelist())
    if "xl/styles.xml" not in names:
        return []
    custom_fmts: Dict[int, str] = {}
    style_kinds: List[str] = []
    try:
        with zf.open("xl/styles.xml") as raw:
            root = ET.parse(_BoundedReader(raw, MAX_XML_ENTRY_BYTES)).getroot()
    except Exception:
        return []
    for elem in root:
        lt = _local_tag(elem.tag)
        if lt == "numFmts":
            for nf in elem:
                if _local_tag(nf.tag) != "numFmt":
                    continue
                try:
                    fid = int(nf.attrib.get("numFmtId", "-1"))
                except ValueError:
                    continue
                kind = _is_date_format_code(nf.attrib.get("formatCode", ""))
                if kind:
                    custom_fmts[fid] = kind
        elif lt == "cellXfs":
            for xf in elem:
                if _local_tag(xf.tag) != "xf":
                    continue
                try:
                    fid = int(xf.attrib.get("numFmtId", "0"))
                except ValueError:
                    fid = 0
                if fid in custom_fmts:
                    style_kinds.append(custom_fmts[fid])
                elif fid in _BUILTIN_TIME_FMT_IDS:
                    style_kinds.append("time")
                elif fid in _BUILTIN_DATE_FMT_IDS:
                    style_kinds.append("date")
                else:
                    style_kinds.append("")
    return style_kinds


def _load_xlsx_shared_strings(zf: zipfile.ZipFile) -> List[str]:
    names = set(zf.namelist())
    if "xl/sharedStrings.xml" not in names:
        return []
    out: List[str] = []
    try:
        with zf.open("xl/sharedStrings.xml") as raw:
            reader = _BoundedReader(raw, MAX_XML_ENTRY_BYTES)
            for _event, elem in ET.iterparse(reader, events=("end",)):
                if _local_tag(elem.tag) == "si":
                    out.append(_extract_elem_text(elem))
                    elem.clear()
    except Exception:
        return out
    return out


def _resolve_xlsx_sheets(zf: zipfile.ZipFile) -> Tuple[List[Tuple[str, str]], bool]:
    names = set(zf.namelist())
    is_date1904 = False
    rels: Dict[str, str] = {}
    if "xl/_rels/workbook.xml.rels" in names:
        try:
            with zf.open("xl/_rels/workbook.xml.rels") as raw:
                root = ET.parse(_BoundedReader(raw, MAX_XML_ENTRY_BYTES)).getroot()
            for rel in root:
                if _local_tag(rel.tag) != "Relationship":
                    continue
                rid = rel.attrib.get("Id", "")
                tgt = _normalize_zip_member(rel.attrib.get("Target", ""))
                if rid and tgt:
                    rels[rid] = tgt
        except Exception:
            pass

    sheets: List[Tuple[str, str]] = []
    if "xl/workbook.xml" in names:
        try:
            with zf.open("xl/workbook.xml") as raw:
                root = ET.parse(_BoundedReader(raw, MAX_XML_ENTRY_BYTES)).getroot()
            for elem in root.iter():
                lt = _local_tag(elem.tag)
                if lt == "workbookPr":
                    d1904 = elem.attrib.get("date1904", "").lower()
                    is_date1904 = d1904 in ("1", "true")
                elif lt == "sheet":
                    sname = elem.attrib.get("name", "Sheet")
                    rid = ""
                    for ak, av in elem.attrib.items():
                        if ak.endswith("}id") or ak == "r:id" or ak == "id":
                            if av in rels:
                                rid = av
                                break
                    target = rels.get(rid, "")
                    if target and target in names:
                        sheets.append((sname, target))
        except Exception:
            pass

    if not sheets:
        ws_files = sorted(n for n in names if re.match(r"^xl/worksheets/sheet\d+\.xml$", n, re.IGNORECASE))
        for idx, wf in enumerate(ws_files, 1):
            sheets.append(("Sheet{}".format(idx), wf))
    return sheets[:MAX_XLSX_SHEETS], is_date1904


def _parse_xlsx_sheet(
    zf: zipfile.ZipFile,
    member: str,
    shared_strings: List[str],
    style_kinds: List[str],
    is_date1904: bool,
) -> Dict[str, Any]:
    raw_rows: List[List[str]] = []
    total_rows = 0
    total_cols = 0
    with zf.open(member) as raw:
        reader = _BoundedReader(raw, MAX_XML_ENTRY_BYTES * 2)
        for _event, elem in ET.iterparse(reader, events=("end",)):
            if _local_tag(elem.tag) != "row":
                continue
            row_map: Dict[int, str] = {}
            next_col = 0
            row_max_col = 0
            has_data = False
            for c in elem:
                if _local_tag(c.tag) != "c":
                    continue
                cidx = _col_letters_to_idx(c.attrib.get("r", ""))
                if cidx is None:
                    cidx = next_col
                next_col = cidx + 1
                ctype = c.attrib.get("t", "")
                try:
                    sidx = int(c.attrib.get("s", "-1"))
                except ValueError:
                    sidx = -1
                val = ""
                v_elem = None
                is_elem = None
                for ch in c:
                    clt = _local_tag(ch.tag)
                    if clt == "v":
                        v_elem = ch
                    elif clt == "is":
                        is_elem = ch
                if ctype == "s":
                    if v_elem is not None and v_elem.text is not None:
                        try:
                            si = int(v_elem.text.strip())
                            if 0 <= si < len(shared_strings):
                                val = shared_strings[si]
                        except ValueError:
                            val = v_elem.text
                elif ctype == "inlineStr":
                    if is_elem is not None:
                        val = _extract_elem_text(is_elem)
                elif ctype == "b":
                    if v_elem is not None and v_elem.text is not None:
                        val = "TRUE" if v_elem.text.strip() == "1" else "FALSE"
                elif ctype in ("str", "e"):
                    if v_elem is not None and v_elem.text is not None:
                        val = v_elem.text
                else:
                    if v_elem is not None and v_elem.text is not None:
                        vtxt = v_elem.text.strip()
                        fmt_kind = style_kinds[sidx] if 0 <= sidx < len(style_kinds) else ""
                        if fmt_kind:
                            val = _excel_serial_to_str(vtxt, is_date1904, fmt_kind)
                        else:
                            val = vtxt
                if val != "":
                    has_data = True
                if cidx < MAX_TABLE_COLS:
                    row_map[cidx] = _cap_str(val)
                if cidx + 1 > row_max_col:
                    row_max_col = cidx + 1
            elem.clear()
            if not has_data:
                continue
            total_rows += 1
            if row_max_col > total_cols:
                total_cols = row_max_col
            if len(raw_rows) < MAX_TABLE_ROWS + 1:
                width = min(row_max_col, MAX_TABLE_COLS)
                row_list = [row_map.get(i, "") for i in range(width)]
                raw_rows.append(row_list)
            if total_rows >= MAX_SCAN_ROWS:
                break

    return _finalize_table(
        raw_rows,
        total_rows_seen=total_rows,
        total_cols_seen=total_cols,
        fmt="xlsx",
        file_truncated=False,
        delimiter="\t",
        encoding="utf-8",
        auto_header=True,
    )


def _table_to_tsv(table: Dict[str, Any], limit_bytes: int = MAX_RAW_TEXT_BYTES) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, delimiter="\t", lineterminator="\n")
    if table.get("headers"):
        writer.writerow(table["headers"])
    for r in table.get("rows") or []:
        writer.writerow(r)
        if buf.tell() >= limit_bytes:
            break
    return buf.getvalue()[:limit_bytes]


def parse_xlsx_file(path: str, file_size: int) -> Dict[str, Any]:
    if file_size > MAX_XLSX_FILE_BYTES:
        return {"ok": False, "error": "Excel 文件过大（上限 {} MB）".format(MAX_XLSX_FILE_BYTES // (1024 * 1024))}
    if not zipfile.is_zipfile(path):
        return {"ok": False, "error": "无效的 .xlsx 文件（非 ZIP/OOXML 格式）"}
    try:
        with zipfile.ZipFile(path, "r") as zf:
            sheet_defs, is_date1904 = _resolve_xlsx_sheets(zf)
            if not sheet_defs:
                return {"ok": False, "error": "Excel 文件中未找到可读取的工作表"}
            shared = _load_xlsx_shared_strings(zf)
            styles = _load_xlsx_styles(zf)
            sheets: List[Dict[str, Any]] = []
            for sname, member in sheet_defs:
                try:
                    t = _parse_xlsx_sheet(zf, member, shared, styles, is_date1904)
                except Exception as exc:
                    t = _finalize_table([["读取工作表失败", str(exc)]], 2, 2, fmt="xlsx", auto_header=True)
                t["name"] = sname
                sheets.append(t)
    except Exception as exc:
        return {"ok": False, "error": "解析 Excel 文件失败: {}".format(exc)}

    active = sheets[0]
    table_payload = dict(active)
    table_payload["sheets"] = sheets
    table_payload["active_sheet"] = 0
    table_payload["total_sheets"] = len(sheets)
    raw_tsv = _table_to_tsv(active)
    return {
        "ok": True,
        "file_type": "table",
        "lang": "xlsx",
        "truncated": bool(active.get("truncated_rows") or active.get("truncated_cols")),
        "content": redact_secrets(raw_tsv),
        "table": table_payload,
    }


def is_ole2_xls(header: bytes) -> bool:
    return header.startswith(_OLE2_MAGIC)
