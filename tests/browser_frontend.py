"""Measure view changes with synthetic content. No tmux sockets or real commands."""
import time
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

from browser_mobile import exercise


def measure(page, requests, panes, messages):
    def skills(route):
        requests["/api/skills"] += 1
        route.fulfill(json=dict(ok=True, data={}))

    page.route("**/api/skills?*", skills)
    delay = 0
    fail = False

    def transcript(route):
        requests["/api/transcript"] += 1
        if delay:
            time.sleep(delay)
        if fail:
            return route.fulfill(json={"ok": False, "error": "offline"})
        target = parse_qs(urlsplit(route.request.url).query)["target"][0]
        return route.fulfill(json=dict(ok=True, available=True, tool="codex", sig=target,
                                       messages=messages, message_count=len(messages)))

    page.route("**/api/transcript?*", transcript)
    page.evaluate("clearTimeout(pollTimer)")

    def switch(i):
        page.evaluate("i => selectPane('local::%'+i)", i)
        page.wait_for_function("() => !waitingView && activeVisit.done && !transcriptBusy")
        page.evaluate("() => new Promise(resolve => requestAnimationFrame(resolve))")

    switch(1)
    page.evaluate("cancelViewerScrollSettle(); document.querySelector('#viewerArea').scrollTop=360")
    switch(2)
    switch(1)
    assert abs(page.locator("#viewerArea").evaluate("v => v.scrollTop") - 360) <= 2
    for delay in (0, 0.18):
        page.evaluate("viewTimings.clear()")
        for i in range(30):
            switch(2 - i % 2)
        rows = page.evaluate("viewTimingRows()")
        print("SWITCH_MS", int(1000 * delay), rows, flush=True)
        assert any("响应后绘制" in row[0] and row[1] == 30 for row in rows)
        assert all("local::" not in row[0] and "Message" not in row[0] for row in rows)
        if delay:
            assert any("预览" in row[0] and row[1] >= 29 for row in rows)
    assert requests["/api/tool_info"] == 0
    assert requests["/api/skills"] == 2
    # Concurrent reads with the same instance and URL share one response.
    count = requests["/api/transcript"]
    page.evaluate("Promise.all([fetchTranscript(true), fetchTranscript(true)])")
    assert requests["/api/transcript"] == count+1
    delay, fail = 0, True
    page.evaluate("selectPane('local::%2')")
    page.wait_for_selector("#viewNotice button")
    page.fill("#sendText", "keep me")
    page.evaluate("sendPrompt()")
    assert page.locator("#sendText").input_value() == "keep me"
    fail = False
    page.locator("#viewNotice button").tap()
    page.wait_for_function("() => !waitingView && !transcriptBusy")
    assert page.locator("#sendText").input_value() == "keep me"


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            exercise(browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True), measure)
        finally:
            browser.close()
