"""Measure a standalone Agent and live browser over loopback, using an isolated tmux server."""
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import time

from playwright.sync_api import sync_playwright

from mixed_nodes import server, wait


def observe(web, browser, env):
    base = env["AI_PANEL_HUB"]
    page = browser.new_page()
    page.context.add_cookies([dict(name="ai_panel_session", value=web.sessions.create(web.username), url=base)])
    page.route("**/api/update*", lambda route: route.fulfill(json={"ok": False}))
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.goto(base, wait_until="domcontentloaded")
    page.wait_for_function("() => sseLive && paneBaseSig && !paneLoad && allSessionPanes.some(p => p.node_id === 'probe')")
    samples = []
    for i in range(20):
        if i % 5 == 0:
            assert page.evaluate("fetch('/api/tail?node=probe&target=%250&lines=20').then(r=>r.json()).then(d=>d.ok)")
        page.wait_for_timeout(i * 73 % 350)
        marker = "remote-%02d-abcdefghijklmnopqrstuvwxyz" % i
        start = time.monotonic()
        subprocess.check_call(["tmux", "send-keys", "-t", "%0", marker, "Enter"], env=env, timeout=5)
        page.wait_for_function("""m => allSessionPanes.some(p => p.node_id === 'probe' &&
                               p.pane_id === '%0' && (p.last_summary || '').includes(m))""",
                               arg=marker, timeout=6000)
        samples.append(round((time.monotonic() - start) * 1000))
    assert not errors, errors
    assert web.hub.is_online("probe")
    print("REMOTE_LOOPBACK", json.dumps(dict(samples=len(samples), p95_ms=sorted(samples)[18],
                                              max_ms=max(samples))), flush=True)
    page.close()


def run(tmp):
    for key in ("TMUX", "TMUX_PANE", "AI_PANEL_TOKEN", "AI_PANEL_CONFIG"):
        os.environ.pop(key, None)
    os.environ.update(AI_PANEL_HOME=tmp, HOME=tmp, TMUX_TMPDIR=tmp)
    daemon = server("127.0.0.1")
    web = daemon.web_server
    folder = Path(tmp) / "probe"
    folder.mkdir()
    env = dict(os.environ, HOME=str(folder), TMUX_TMPDIR=str(folder), AI_PANEL_HOME=str(folder),
               AI_PANEL_NODE="probe", AI_PANEL_TOKEN=web.agent_token,
               AI_PANEL_HUB="http://%s:%s" % web._server.server_address)
    try:
        # Renaming cat breaks multicall binaries that dispatch on argv[0].
        # Run a real echo loop and use the same process hint as a Codex CLI.
        echo = folder / "openai-codex-echo.py"
        echo.write_text("import sys\nfor line in sys.stdin:\n    sys.stdout.write(line)\n", encoding="utf-8")
        command = "stty -echo; exec {} -u {}".format(shlex.quote(sys.executable), shlex.quote(str(echo)))
        subprocess.check_call(["tmux", "-f", "/dev/null", "new-session", "-d", "-s", "probe",
                               command], env=env, timeout=10)
        try:
            agent = subprocess.Popen([sys.executable, os.path.abspath("scripts/ai_panel_agent.py")],
                                     env=env, cwd=str(folder))
            try:
                def detected():
                    if agent.poll() is not None:
                        raise AssertionError("Standalone Agent exited before first heartbeat")
                    subprocess.check_call(["tmux", "has-session", "-t", "probe"], env=env, timeout=5)
                    pane = web.hub.remote_pane("probe", "%0")
                    return pane and pane["tracked"] and pane["tool"] == "codex"

                wait(detected, "tracked echo pane in first heartbeats")
                with sync_playwright() as pw:
                    browser = pw.chromium.launch()
                    try:
                        observe(web, browser, env)
                    finally:
                        browser.close()
            finally:
                agent.terminate()
                agent.wait(timeout=12)
        finally:
            subprocess.run(["tmux", "kill-session", "-t", "probe"], env=env, timeout=10)
    finally:
        web.stop()
        daemon.store.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="mdremote-") as tmp:
        run(tmp)
