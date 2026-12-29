#!/usr/bin/env python3
"""Small deterministic memory regression corpus. No network, model or runtime DB."""
import json
from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ai_panel.memory import MemoryService
from ai_panel.store import StateStore
from scripts.ai_panel_agent import offline_memory


# Two questions per reference, plus out-of-domain and other-project-only probes.
CASES = [
    ("编译构建", "在仓库根目录先运行 cmake configure，再使用 ninja 编译", ("cmake ninja", "编译构建")),
    ("部署方法", "测试环境使用 deploy.sh 发布 web，完成后检查健康状态", ("测试环境 部署", "deploy.sh web")),
    ("SQLite 写入", "sqlite wal 模式不可用时，批量提交避免锁冲突", ("sqlite wal", "锁冲突")),
    ("Python 依赖", "安装 requests 依赖前先激活 virtualenv 环境", ("requests virtualenv", "安装依赖")),
    ("容器镜像", "docker build 需要本地镜像缓存，使用离线构建", ("docker build", "镜像缓存")),
    ("前端测试", "playwright 使用 chromium 运行浏览器冒烟测试", ("playwright chromium", "浏览器测试")),
    ("回滚流程", "迁移数据库前备份，回滚时还原备份", ("数据库备份", "回滚流程")),
    ("Redis 过期", "redis ttl expiry 检查应在 replay 之前", ("redis ttl", "过期检查")),
    ("日志采集", "tmux capture-pane 只读取最近窗口的日志", ("tmux capture-pane", "日志采集")),
    ("配置加载", "读取 config.json 前使用 UTF-8 解码配置文件", ("config.json", "配置文件")),
]
MISSES = ("kubernetes helm ingress", "移动支付", "unrelated_project_flag", "图像分割")


def evaluate():
    store = StateStore(":memory:")
    try:
        service = MemoryService(store)
        expected = {}
        for title, body, questions in CASES:
            for project in ("target", "other"):
                text = body + (" unrelated_project_flag" if project == "other" else "")
                _, result = service.create("test", dict(scope="project", scope_key=project,
                                                         title=title, content=text, skip_dup_warn=True))
                if project == "target":
                    expected.update({q: result["item"]["id"] for q in questions})
        snapshot = service.get_snapshot("test", "local")
        counts = dict(questions=len(expected), top3_hits=0, wrong_project=0, negative_questions=len(MISSES),
                      false_positives=0, offline_mismatch=0, misses=[])
        for q in list(expected) + list(MISSES):
            live = service.search("test", q, project_key="target", limit=3, is_bearer=True)["items"]
            offline = offline_memory(snapshot, dict(q=q, project_key="target", node="local",
                                                     scope="current", limit=3, mode="auto"))["items"]
            ids = [it["id"] for it in live]
            counts["offline_mismatch"] += int([it["id"] for it in offline] != ids)
            counts["wrong_project"] += sum(it["scope_key"] != "target" for it in live)
            if q in expected:
                if expected[q] in ids:
                    counts["top3_hits"] += 1
                else:
                    counts["misses"].append(q)
            elif live:
                counts["false_positives"] += 1
        return counts
    finally:
        store.close()


if __name__ == "__main__":
    with patch("time.time", return_value=1700000000.0):
        print(json.dumps(evaluate(), ensure_ascii=False, indent=2))
