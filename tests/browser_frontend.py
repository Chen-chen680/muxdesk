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
    page.evaluate("""() => {
      clearTimeout(pollTimer);
      window.slowTasks = 0;
      if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
        new PerformanceObserver(list => { slowTasks += list.getEntries().length; })
          .observe({type:'longtask'});
      }
    }""")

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
        page.evaluate("viewTimings.clear(); slowTasks=0")
        before = requests["/api/transcript"]
        for i in range(30):
            switch(2 - i % 2)
        rows = page.evaluate("viewTimingRows()")
        print("SWITCH_MS", int(1000 * delay), rows, "requests", requests["/api/transcript"] - before,
              "long tasks", page.evaluate("slowTasks"), flush=True)
        assert requests["/api/transcript"] - before == 30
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


def scale(page, requests, panes, messages):
    import json
    import tempfile
    from pathlib import Path
    from unittest.mock import patch
    from ai_panel import transcript
    from test_transcript_pages import fixture

    with tempfile.TemporaryDirectory() as td:
        fp = Path(td)/"sample.jsonl"
        fixture(fp)
        with patch.object(transcript, "_find_agy_transcript", return_value=str(fp)):
            data = transcript._parse_agy_transcript(td, history=True)
            old = transcript._parse_agy_transcript(td)
    sizes = []
    def serve(route):
        qs = parse_qs(urlsplit(route.request.url).query)
        assert qs["paged"] == ["1"]
        result = transcript.transcript_page(data, int(qs["limit"][0]), qs.get("before",[""])[0],
                                            qs.get("anchor",[""])[0])
        body = json.dumps(result,ensure_ascii=False)
        sizes.append(len(body.encode()))
        route.fulfill(content_type="application/json",body=body)

    page.route("**/api/transcript?*", serve)
    page.wait_for_function("() => visibleCards.size===50")
    page.evaluate("""() => {
      clearTimeout(pollTimer);
      const rows=Array.from({length:200},(_,i)=>({...allSessionPanes[0],remote_key:'local::%'+i,
          pane_id:'%'+i,instance:'instance-'+i,session:'task-'+i}));
      applyPaneList({panes:rows,counts:{}});
    }""")
    page.wait_for_function("() => !paneFrame && visibleCards.size===200")
    page.evaluate("""() => {
      const list = document.getElementById('sessionList');
      const guard = new MutationObserver(changes => {
        window.unrelated += changes.filter(c=>c.target.closest?.('.card')?.dataset.key !== 'local::%1').length;
      });
      window.unrelated = 0;
      guard.observe(list,{childList:true,subtree:true,characterData:true});
      const rows=allSessionPanes.slice();
      rows[1]={...rows[1],title:'New title'};
      applyPaneList({panes:rows,counts:{}},[rows[1]]);
    }""")
    page.wait_for_function("() => !paneFrame")
    assert page.evaluate("unrelated") == 0
    assert "New title" in page.locator("[data-key='local::%1'].card").inner_text()
    page.evaluate("selectPane('local::%1')")
    page.wait_for_function("() => !waitingView && historyWindow?.messages.length === 24")
    legacy = len(json.dumps(old,ensure_ascii=False).encode())
    assert sizes[0] < legacy * .6
    page.evaluate("cancelViewerScrollSettle();document.getElementById('viewerArea').scrollTop=0")
    first = page.locator("#umsg_0")
    anchor = first.get_attribute("data-mid")
    y = first.bounding_box()["y"]
    page.locator(".chat-older").tap()
    page.wait_for_function("() => historyWindow?.messages.length === 48 && !historyRequest")
    page.wait_for_timeout(150)
    dy = abs(page.locator("[data-mid='%s']" % anchor).bounding_box()["y"] - y)
    assert dy <= 2, dy
    print("PAGES 500: bytes", legacy, sizes[0], "dy", dy, "unrelated writes", page.evaluate("unrelated"))
    page.evaluate("document.getElementById('termSearchInput').value='Answer 13';applyTermSearch(true)")
    page.wait_for_function("() => historyWindow?.messages.length===500 && !historyRequest")
    assert "Answer 13" in page.locator(".chat-hit-cur").inner_text()
    assert page.evaluate("new Set(historyWindow.messages.map(m => m.mid)).size === 500")
    assert page.evaluate("codeCopyStore[0].includes('n = 1;') && codeCopyStore.at(-1).includes('n = 499;')")


def workspace(page, requests, panes, messages):
    layout, btw = "/static/layout.js", "/static/btw.js"
    assert not requests[layout] and not requests[btw]
    page.evaluate("selectPane('local::%1')")
    page.wait_for_function("() => !waitingView")
    page.evaluate("selectPane('local::%2')")
    page.wait_for_function("() => !waitingView")
    # Drop the first request for each optional feature. A second click retries.
    page.route("**/static/layout.js?*", lambda route: route.abort(), times=1)
    page.evaluate("quickSplitFromTabs('split_2h')")
    assert page.evaluate("!multiLayoutActive && !featureLoads.has('layout')")
    page.evaluate("quickSplitFromTabs('split_2h')")
    page.wait_for_selector("#mlTile_1")
    keys = "_mlActiveLayout().slots.map(s => s.key)"
    assert page.evaluate(keys) == ["local::%2", "local::%1"]
    assert requests[layout] == 1 and not requests[btw]
    page.fill("#mlInput_1", "first\nsecond\nthird")
    height = page.locator("#mlInput_1").evaluate("el => el.offsetHeight")
    assert height > 60
    page.keyboard.press("Backspace")
    assert page.locator("#mlInput_1").evaluate("el => el.offsetHeight") == height
    page.fill("#mlInput_1", "")
    assert page.locator("#mlInput_1").evaluate("el => el.offsetHeight") < height
    page.reload()
    page.wait_for_selector("#mlTile_1")
    assert requests[layout] == 2 and page.evaluate(keys) == ["local::%2", "local::%1"]
    page.evaluate("exitMultiLayout()")
    page.wait_for_function("() => !multiLayoutActive && selectedKey && !waitingView")
    page.route("**/static/btw.js?*", lambda route: route.abort(), times=1)
    page.fill("#sendText", "/btw keep me")
    page.evaluate("sendPrompt()")
    assert page.locator("#sendText").input_value() == "/btw keep me"
    page.evaluate("openBtwModal()")
    page.wait_for_selector("#btwModal.open")
    assert requests[btw] == 1
    page.reload()
    page.wait_for_function("() => selectedKey && !waitingView")
    assert requests[layout] == 2 and requests[btw] == 1
    # The standalone page contains every module, with no request for extra code.
    from ai_panel.web_static import APP_HTML
    page.route("http://phone.test/", lambda route: route.fulfill(content_type="text/html; charset=utf-8",
                                                              body=APP_HTML))
    page.goto("http://phone.test/")
    page.wait_for_function("() => allSessionPanes.length === 50 && !waitingView")
    page.evaluate("quickSplitFromTabs('split_2h')")
    page.wait_for_selector("#mlTile_1")
    assert requests[layout] == 2 and requests[btw] == 1
    print("Workspace OK: lazy load, retry, drafts, split/exit, reload and standalone page")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            exercise(browser.new_page(viewport=dict(width=1280, height=840)), workspace)
            exercise(browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True), measure)
            exercise(browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True), scale)
        finally:
            browser.close()
