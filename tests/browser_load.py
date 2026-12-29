"""Measure 50 isolated tmux panes from marker input to Chromium state refresh."""
import copy
import json
import os
import resource
import subprocess
import tempfile
import time
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from ai_panel.config import DEFAULT_CONFIG
from ai_panel.daemon import MonitorDaemon
from ai_panel.web import hash_password


def tmux(*args):
    return subprocess.check_output(["tmux", *args], text=True, timeout=10)


def measure(browser, daemon, delay):
    web = daemon.web_server
    base = "http://127.0.0.1:%d" % web._server.server_port
    page = browser.new_page()
    page.context.add_cookies([dict(name="ai_panel_session", value=web.sessions.create(web.username), url=base)])
    page.route("**/api/update*", lambda route: route.fulfill(json={"ok": False}))
    requests, errors, timings = [], [], []
    page.on("request", lambda r: requests.append(urlsplit(r.url).path))
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    cdp = page.context.new_cdp_session(page)
    cdp.send("Performance.enable")
    cdp.send("Network.enable")
    if delay:
        cdp.send("Network.emulateNetworkConditions", dict(
            offline=False, latency=delay, downloadThroughput=256000, uploadThroughput=64000))

    def heap():
        metrics = {m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]}
        return round(metrics["JSHeapUsedSize"] / 1048576, 2)

    start = time.monotonic()
    page.goto(base, wait_until="domcontentloaded")
    page.wait_for_function("() => allSessionPanes.length === 50 && sseLive")
    ready = time.monotonic()
    initial = len(requests)
    before = heap()
    for i in range(5):
        marker = "tmux-probe-%d-%d" % (delay, i)
        pane = "%%%d" % (i * 11)
        issued = time.monotonic()
        tmux("send-keys", "-t", pane, marker, "Enter")
        tmux("select-pane", "-t", pane, "-T", marker)
        assert marker in tmux("capture-pane", "-p", "-t", pane)
        daemon.poll_once()
        page.wait_for_function("m => allSessionPanes.some(p => (p.last_summary || '').includes(m))",
                               arg=marker, timeout=15000)
        timings.append(round((time.monotonic() - issued) * 1000))
    assert page.evaluate("sseLive && allSessionPanes.length === 50")
    assert not errors, errors
    print("BROWSER_LOAD", json.dumps(dict(
        latency_ms=delay, ready_ms=round((ready - start) * 1000), initial_requests=initial,
        refresh_requests=len(requests) - initial, panes_requests=requests.count("/api/panes"),
        refresh_ms=timings, js_heap_mib=[before, heap()],
        hub_peak_rss_kib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)), flush=True)
    page.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        os.environ.update(AI_PANEL_HOME=tmp, HOME=tmp, TMUX_TMPDIR=tmp)
        for key in ("TMUX", "TMUX_PANE", "AI_PANEL_CONFIG", "AI_PANEL_TOKEN"):
            os.environ.pop(key, None)
        cfg = copy.deepcopy(DEFAULT_CONFIG)
        cfg["web"].update(enabled=True, host="127.0.0.1", port=0, password_hash=hash_password("test"))
        cfg.update(include_plain_shells=True, notifiers={})
        d = MonitorDaemon(cfg)
        tmux("-f", "/dev/null", "new-session", "-d", "-s", "load", "cat")
        try:
            for _ in range(49):
                tmux("new-window", "-d", "-t", "load", "cat")
            d.poll_once()
            d.web_server.start()
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                for latency in (0, 180):
                    measure(browser, d, latency)
                browser.close()
        finally:
            d.web_server.stop()
            d.store.close()
            tmux("kill-session", "-t", "load")
