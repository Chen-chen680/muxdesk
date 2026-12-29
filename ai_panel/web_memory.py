"""Memory HTTP endpoints for both signed-in Web users and delegated agents."""

import json
import os
import time
from typing import Any, Dict

from . import memory, memory_extract


def _remote_project(app, node, cwd):
    result = app.hub.call_node(node, "memory_project", {"cwd": cwd}, timeout_sec=4.0)
    return (result.get("project_key") or "") if result.get("ok") else ""


def get(self, app, path, qs):
    if app.memory is None:
        self._send_json(503, {"ok": False, "error": "memory service unavailable"})
        return
    has_auth_hdr = bool((self.headers.get("Authorization") or "").strip())
    if has_auth_hdr:
        if not self._agent_authorized():
            self._send_json(401, {"ok": False, "error": "invalid agent token"})
            return
        is_bearer = True
        mem_user = app.username
    else:
        u_cookie = self._current_user()
        if not u_cookie:
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return
        is_bearer = False
        mem_user = u_cookie

    if path == "/api/memories":
        q_val = (qs.get("q", [""])[0] or "")
        cwd_val = (qs.get("cwd", [""])[0] or "")
        pk_val = (qs.get("project_key", [""])[0] or "")
        node_val = (qs.get("node", qs.get("node_id", [""]))[0] or "").strip()
        if not node_val and not is_bearer:
            node_val = "local"
        scope_val = (qs.get("scope", [""])[0] or "").strip().lower()
        status_val = (qs.get("status", ["active"])[0] or "active").strip().lower()
        mode_val = (qs.get("mode", ["auto"])[0] or "auto").strip().lower()
        filter_val = (qs.get("filter", [""])[0] or "").strip().lower()
        rec_hit = qs.get("record_hit", ["0"])[0] in ("1", "true", "yes")
        try:
            lim_val = int(qs.get("limit", ["20" if not q_val else "5"])[0])
        except ValueError:
            lim_val = 5
        if not is_bearer and cwd_val and node_val != "local" and scope_val == "current" and not pk_val:
            pk_val = _remote_project(app, node_val, cwd_val)
        res = app.memory.search(
            mem_user,
            query=q_val,
            cwd=cwd_val,
            project_key=pk_val,
            node_id=node_val,
            scope_filter=scope_val,
            status_filter=status_val,
            is_bearer=is_bearer,
            limit=lim_val,
            record_hit=rec_hit,
            mode=mode_val,
            filter_tag=filter_val,
        )
        self._send_json(200, res)
        return

    if path == "/api/memories/get":
        ids_raw = (qs.get("ids", [""])[0] or "")
        node_val = (qs.get("node", qs.get("node_id", [""]))[0] or "").strip()
        if not node_val and not is_bearer:
            node_val = "local"
        ids_list = [x.strip() for x in ids_raw.split(",") if x.strip()]
        res = app.memory.get_by_ids(
            mem_user, ids_list, is_bearer=is_bearer, node_id=node_val,
            project_key=qs.get("project_key", [""])[0], scope_filter=qs.get("scope", [""])[0],
            cwd=qs.get("cwd", [""])[0])
        self._send_json(200, res)
        return

    if path == "/api/memories/history":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        items = app.store.memory_history(qs.get("id", [""])[0], mem_user)
        self._send_json(200, {"ok": True, "items": items})
        return

    if path == "/api/memories/snapshot":
        node_val = (qs.get("node_id", qs.get("node", [""]))[0] or "").strip()
        snap = app.memory.get_snapshot(mem_user, node_val)
        self._send_json(200, snap)
        return

    if path == "/api/memories/native":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        node_val = (qs.get("node", ["local"])[0] or "local").strip() or "local"
        cwd_val = (qs.get("cwd", [""])[0] or "").strip()
        if node_val != "local":
            rem = app.hub.call_node(node_val, "list_native_memories", {"cwd": cwd_val}, timeout_sec=15.0)
            if not rem.get("ok"):
                err_s = str(rem.get("error") or "远端节点读取原生记忆失败")
                if "unsupported" in err_s.lower() or "unknown" in err_s.lower():
                    err_s = "远端节点版本较旧，请在「节点」弹窗升级至 v0.3.11"
                self._send_json(200, {"ok": False, "error": err_s, "items": []})
                return
            self._send_json(200, {"ok": True, "node": node_val, "items": rem.get("items") or []})
            return
        self._send_json(200, {"ok": True, "node": "local", "items": memory.list_native_memories(cwd=cwd_val)})
        return

    if path == "/api/memories/export":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        fmt_v = (qs.get("format", ["json"])[0] or "json").strip().lower()
        inc_node = qs.get("include_node", ["1"])[0] not in ("0", "false", "no")
        fn, ctype, body_txt = app.memory.export_memories(mem_user, fmt=fmt_v, include_node=inc_node)
        self._send_bytes(
            200,
            body_txt.encode("utf-8"),
            ctype,
            extra_headers=[("Content-Disposition", 'attachment; filename="{}"'.format(fn))],
        )
        return

    if path == "/api/memories/audit":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        self._send_json(200, app.memory.audit(mem_user))
        return

    if path == "/api/memories/doctor":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        from .config import get_db_path as _get_db_p
        hub_nodes = app.hub.list_nodes() if getattr(app, "hub", None) is not None else []
        self._send_json(
            200,
            memory.doctor_report(
                db_path=_get_db_p(),
                hub_nodes=hub_nodes,
                project_aliases=app.memory.aliases,
            ),
        )
        return

    if path == "/api/memories/sessions":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        pk_q = (qs.get("project_key", [""])[0] or "").strip()
        try:
            lim_s = int(qs.get("limit", ["50"])[0])
        except ValueError:
            lim_s = 50
        rows = app.store.list_session_index(project_key=pk_q, limit=lim_s) if app.store is not None else []
        self._send_json(200, {
            "ok": True,
            "engines": memory_extract.detect_available_engines(),
            "items": rows,
        })
        return

    self._send_json(404, {"ok": False, "error": "unknown memory endpoint"})
    return


def post(self, app, path):
    if app.memory is None:
        self._send_json(503, {"ok": False, "error": "memory service unavailable"})
        return
    has_auth_hdr = bool((self.headers.get("Authorization") or "").strip())
    if has_auth_hdr:
        if not self._agent_authorized():
            self._send_json(401, {"ok": False, "error": "invalid agent token"})
            return
        is_bearer = True
        mem_user = app.username
    else:
        u_cookie = self._current_user()
        if not u_cookie:
            self._send_json(401, {"ok": False, "error": "unauthorized"})
            return
        if self.headers.get("X-Requested-With") != "ai-panel":
            self._send_json(403, {"ok": False, "error": "missing X-Requested-With header"})
            return
        is_bearer = False
        mem_user = u_cookie

    data = self._read_json()
    if not isinstance(data, dict):
        self._send_json(400, {"ok": False, "error": "invalid json"})
        return

    if (not is_bearer and path in ("/api/memories", "/api/memories/update")
            and data.get("scope") == "project" and not data.get("scope_key")
            and data.get("cwd") and data.get("node_id", "local") != "local"):
        data["scope_key"] = _remote_project(app, data["node_id"], data["cwd"])
        data["run_git"] = False

    if path == "/api/memories":
        actor = (
            "agent:{}:{}".format(
                str(data.get("node_id") or "remote")[:24],
                str(data.get("tool") or "cli")[:16],
            )
            if is_bearer
            else "web:{}".format(mem_user)
        )
        code, res = app.memory.create(mem_user, data, is_bearer=is_bearer, actor=actor)
        self._send_json(code, res)
        return

    if path == "/api/memories/update":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "agent token cannot modify memories"})
            return
        code, res = app.memory.update(mem_user, data, actor="web:{}".format(mem_user))
        self._send_json(code, res)
        return

    if path == "/api/memories/delete":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "agent token cannot delete memories"})
            return
        code, res = app.memory.delete(
            mem_user,
            str(data.get("id") or ""),
            hard=bool(data.get("hard", False)),
            suppress=bool(data.get("suppress", False)),
        )
        self._send_json(code, res)
        return

    if path == "/api/memories/project_alias":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        raw_path = str(data.get("path") or "").strip()
        raw_alias = str(data.get("alias") or "").strip()[:64]
        if not raw_path:
            self._send_json(400, {"ok": False, "error": "路径不能为空"})
            return
        if raw_alias:
            app.memory.aliases[raw_path] = raw_alias
        else:
            app.memory.aliases.pop(raw_path, None)
        try:
            from .config import get_config_path as _get_cfg_p, save_config as _sv_cfg
            cfg_p = _get_cfg_p()
            raw_cfg: Dict[str, Any] = {}
            if os.path.isfile(cfg_p):
                with open(cfg_p, "r", encoding="utf-8") as f_c:
                    loaded_c = json.load(f_c)
                    if isinstance(loaded_c, dict):
                        raw_cfg = loaded_c
            mem_sec = raw_cfg.setdefault("memory", {})
            if not isinstance(mem_sec, dict):
                mem_sec = {}
                raw_cfg["memory"] = mem_sec
            mem_sec["project_aliases"] = dict(app.memory.aliases)
            _sv_cfg(raw_cfg, cfg_p)
        except Exception:
            pass
        app.memory._bump_rev()
        self._send_json(200, {"ok": True, "project_aliases": dict(app.memory.aliases)})
        return

    if path == "/api/memories/hit":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        item = app.store.get_memory(str(data.get("id") or ""), mem_user)
        if not item or item["status"] != "active" or memory.is_expired(item, time.time()):
            self._send_json(404, {"ok": False, "error": "记忆不可用"})
            return
        app.memory.record_hit(item["id"])
        self._send_json(200, {"ok": True})
        return

    if path == "/api/memories/feedback":
        code, res = app.memory.feedback(mem_user, str(data.get("id") or ""), data.get("event"), is_bearer, data)
        self._send_json(code, res)
        return

    if path == "/api/memories/flag_stale":
        actor = (
            "agent:{}:{}".format(
                str(data.get("node_id") or "remote")[:24],
                str(data.get("tool") or "cli")[:16],
            )
            if is_bearer
            else "web:{}".format(mem_user)
        )
        code, res = app.memory.flag_stale(
            mem_user,
            str(data.get("id") or ""),
            reason=str(data.get("reason") or ""),
            context=data if is_bearer else None,
            actor=actor,
        )
        self._send_json(code, res)
        return

    if path == "/api/memories/approve_all":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        self._send_json(200, app.memory.approve_all_pending(mem_user, actor="web:{}".format(mem_user)))
        return

    if path == "/api/memories/scan_history":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        try:
            days_v = int(data.get("days", 30))
        except (TypeError, ValueError):
            days_v = 30
        res = memory_extract.scan_local_session_history(
            app.store,
            days=days_v,
            node_id="local",
            aliases=app.memory.aliases,
            dry_run=bool(data.get("dry_run", False)),
        )
        self._send_json(200, res)
        return

    if path == "/api/memories/extract":
        if is_bearer:
            self._send_json(403, {"ok": False, "error": "forbidden for agent token"})
            return
        node_e = str(data.get("node") or "local").strip() or "local"
        tool_e = str(data.get("tool") or "").strip().lower()
        target_e = str(data.get("target") or data.get("session") or "").strip()
        cwd_e = str(data.get("cwd") or "").strip()
        engine_e = str(data.get("engine") or "auto").strip().lower()
        dry_e = bool(data.get("dry_run", False))
        if node_e != "local":
            tr_res = app.hub.call_node(
                node_e, "transcript",
                {"tool": tool_e, "target": target_e, "cwd": cwd_e, "limit": 80},
                timeout_sec=20.0,
            )
        else:
            tr_res = app.router.execute(
                "transcript",
                {"tool": tool_e, "target": target_e, "cwd": cwd_e, "limit": 80},
                source="web:{}".format(mem_user),
            )
        msgs = tr_res.get("messages") if isinstance(tr_res, dict) else []
        if not msgs:
            self._send_json(400, {"ok": False, "error": (tr_res or {}).get("message") or "未读取到可提炼的对话消息"})
            return
        code, res = memory_extract.distill_messages(
            app.memory,
            mem_user,
            msgs,
            cwd=cwd_e,
            node_id=node_e,
            project_key=(_remote_project(app, node_e, cwd_e) if node_e != "local" and cwd_e else ""),
            tool=tool_e,
            session=target_e,
            source_file=str((tr_res or {}).get("source_file") or ""),
            engine=engine_e,
            dry_run=dry_e,
        )
        self._send_json(code, res)
        return

    self._send_json(404, {"ok": False, "error": "unknown memory endpoint"})
    return
