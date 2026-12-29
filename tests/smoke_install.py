"""Run from an empty directory against an installed wheel (no source tree imports)."""
import json
import os
import subprocess
import sys
import tempfile
import urllib.request

from ai_panel import __version__
from ai_panel.config import load_config, save_config
from ai_panel.daemon import MonitorDaemon
from ai_panel.web import hash_password


def smoke():
    with tempfile.TemporaryDirectory() as tmp:
        os.environ.update(AI_PANEL_HOME=tmp, TMUX_TMPDIR=tmp, HOME=tmp)
        for key in ("TMUX", "TMUX_PANE", "AI_PANEL_CONFIG", "AI_PANEL_HUB", "AI_PANEL_TOKEN"):
            os.environ.pop(key, None)
        cmd = [sys.executable, "-m", "ai_panel"]
        subprocess.check_call(cmd + ["init-config"])
        cfg = load_config()
        cfg["web"].update(enabled=True, host="127.0.0.1", port=0, password_hash=hash_password("testing"))
        d = MonitorDaemon(cfg)
        web = d.web_server
        web.start()
        try:
            port = web._server.server_address[1]
            cfg["web"]["port"] = port
            save_config(cfg)
            result = subprocess.check_output(cmd + ["a2a", "list", "--json"])
            assert json.loads(result)["ok"]
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            base = "http://127.0.0.1:%d" % port
            with opener.open(base + "/health", timeout=5) as health:
                assert json.load(health)["ok"]
            with opener.open(base + "/agent/ai_panel_agent.py", timeout=5) as script:
                data = script.read().decode("utf-8")
                compile(data, "agent.py", "exec")
                assert 'AGENT_VERSION = "{}"'.format(__version__) in data
        finally:
            web.stop()
            d.store.close()
        print("Installation smoke OK", __version__)


if __name__ == "__main__":
    smoke()
