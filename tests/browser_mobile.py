"""Touch UI regression checks. Serve bundled assets and synthetic data only."""
from collections import Counter
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

from ai_panel.web_static import APP_CSS, APP_HTML_SPLIT, BOOT_JS, FEATURE_JS


def exercise(page):
    requests, errors = Counter(), []
    files = {"/": ("text/html", APP_HTML_SPLIT),
             "/static/app.js": ("application/javascript", BOOT_JS),
             "/static/styles.css": ("text/css", APP_CSS)}
    for key, script in FEATURE_JS.items():
        files["/static/" + key + ".js"] = ("application/javascript", script)
    panes = [dict(pane_id="%" + str(i), remote_key="local::%" + str(i), node_id="local",
                  session="project-" + str(i), title="Synthetic test session", instance="fixture-" + str(i),
                  tool="codex", tracked=True, cwd="/demo", status="idle", window_index=0, pane_index=0)
             for i in range(50)]
    messages = [dict(role="assistant" if i % 2 else "user", text="Message %d\n\n" % i + "Example text " * 10)
                for i in range(80)]
    # Repeated prompts should not redirect the scroll anchor to an older copy.
    messages[4]["text"] = messages[56]["text"]

    def serve(route):
        path = urlsplit(route.request.url).path
        requests[path] += 1
        if path in files:
            kind, body = files[path]
            return route.fulfill(content_type=kind + "; charset=utf-8", body=body)
        result = {"/api/panes": dict(ok=True, panes=panes, counts={}, cursor="a"),
                  "/api/tasks": dict(ok=True, tasks=[]),
                  "/api/nodes": dict(ok=True, nodes=[]),
                  "/api/transcript": dict(ok=True, available=True, tool="codex", messages=messages,
                                          message_count=len(messages), sig=str(len(messages))),
                  "/api/tail": dict(ok=True, text="terminal output")}.get(path, dict(ok=False))
        return route.fulfill(json=result)

    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.route("**/*", serve)
    # A touch browser has no OS keyboard in headless mode. Exercise the same
    # resize/scroll callbacks with a controllable visual viewport.
    page.add_init_script("""window.EventSource = class {
      constructor(){this.readyState=1;} addEventListener(){} removeEventListener(){} close(){}
    };
    Object.defineProperty(window,'visualViewport',{value:Object.assign(new EventTarget(),
        {height:844,offsetTop:0,scale:1})});
    window.resizeKeyboard = (height,offsetTop=0,scale=1) => {
      Object.assign(visualViewport,{height,offsetTop,scale});
      visualViewport.dispatchEvent(new Event('resize'));
    };""")
    page.goto("http://phone.test/")
    page.wait_for_function("() => allSessionPanes.length === 50 && !paneLoad")
    page.set_default_timeout(8000)

    def layer(name):
        page.wait_for_function("name => history.state?.muxLayer === name && !_mobPopping", arg=name)

    def tap(selector):
        page.locator(selector).first.tap()

    def cards(count):
        page.wait_for_function("n => document.querySelectorAll('#transcriptBox .msg-card[data-msig]').length === n",
                               arg=count)

    for width, height in ((320, 568), (360, 740), (740, 360), (430, 932), (390, 844)):
        page.set_viewport_size(dict(width=width, height=height))
        page.evaluate("h => resizeKeyboard(h)", height)
        page.wait_for_function("h => document.body.clientHeight === h", arg=height)
        assert page.evaluate("document.querySelector('header').scrollWidth <= innerWidth"), width
    tap("header button[onclick='openTasks()']")
    layer("modal")
    page.evaluate("history.back()")
    layer("list")
    assert not page.locator("#tasksModal").is_visible()
    page.evaluate("document.getElementById('sessionList').scrollTop=540")
    previous_top = page.evaluate("document.getElementById('sessionList').scrollTop")
    tap("#sessionList .card[data-key='local::%8']")
    layer("detail")
    cards(24)
    assert requests["/static/overview.js"] == 0
    assert page.evaluate("lastTranscriptPrompts.length === 40 && lastTranscriptMsgCount === 80")
    page.wait_for_function("() => isViewerNearBottom()")
    page.evaluate("""() => {
      window.cardUpdates=0; window.promptReads=0;
      const update = _updateCardEl, rect = Element.prototype.getBoundingClientRect;
      _updateCardEl = (...args) => { cardUpdates++; return update(...args); };
      Element.prototype.getBoundingClientRect = function(){
        if(this.id.startsWith('umsg_')) promptReads++;
        return rect.call(this);
      };
      for(let i=0;i<12;i++) {
        const panes=allSessionPanes.map(p=>p.pane_id==='%49'?{...p,title:'update '+i}:p);
        applyPaneList({panes,counts:{}});
      }
    }""")
    page.wait_for_function("() => paneFrame === 0")
    assert page.evaluate("cardUpdates === 0")
    page.evaluate("resizeKeyboard(436,12)")
    page.wait_for_function("() => document.body.classList.contains('kb-open') && isViewerNearBottom()")
    assert page.evaluate("document.getElementById('sendPromptBtn').getBoundingClientRect().bottom <= 448")
    page.evaluate("resizeKeyboard(240, 36, 1.6)")
    page.wait_for_timeout(60)
    assert page.evaluate("document.body.clientHeight === 436")
    page.evaluate("document.getElementById('viewerArea').scrollTop=250")
    page.wait_for_timeout(100)
    page.evaluate("resizeKeyboard(844)")
    page.wait_for_function("() => !document.body.classList.contains('kb-open')")
    assert page.evaluate("Math.abs(document.getElementById('viewerArea').scrollTop - 250) < 2")
    assert page.evaluate("promptReads === 0")
    page.evaluate("document.getElementById('viewerArea').scrollTop=0")
    page.wait_for_timeout(80)
    before = requests["/api/transcript"]
    first = page.locator("#umsg_56")
    pos = first.bounding_box()["y"]
    tap(".chat-older")
    cards(80)
    page.evaluate("() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
    assert abs(first.bounding_box()["y"] - pos) < 3
    assert requests["/api/transcript"] == before
    assert page.evaluate("msgCopyStore[0].startsWith('Message 0') && msgCopyStore[79].startsWith('Message 79')")
    tap("#mobQuickBtn")
    layer("sheet:mobQuickSheet")
    tap("#mobQuickSheet .mob-sheet-hdr button")
    layer("detail")
    assert page.locator("#sendText").is_visible()
    tap("[data-mob-tab=more]")
    layer("sheet:mobMoreSheet")
    page.evaluate("history.back()")
    layer("detail")
    assert not page.locator("#mobMoreSheet").is_visible()
    tap("[data-mob-tab=panel]")
    layer("reader")
    page.wait_for_function("() => typeof drawRightOverview === 'function' && !overviewLoadPending")
    tap("#rpTabPrompts")
    assert page.locator("#promptList .prompt-item").count() == 40
    tap(".rp-hdr button[onclick='closeRightPanel()']")
    layer("detail")
    assert page.locator("#sendText").is_visible()
    tap("[data-mob-tab=more]")
    layer("sheet:mobMoreSheet")
    tap("#mobMoreSheetBody button[onclick*='events']")
    layer("detail")
    assert page.evaluate("activeTab === 'events' && parseUrlHash().tab === 'events'")
    tap("[data-mob-tab=tail]")
    page.wait_for_function("() => activeTab === 'tail' && !tailBusy")
    assert page.locator("#tailPre").inner_text() == "terminal output"
    tap("[data-mob-tab=transcript]")
    cards(80)
    draft = page.locator("#sendText")
    draft.fill("中文草稿")
    draft.evaluate("""ta => {
        ta.dispatchEvent(new CompositionEvent('compositionstart'));
        ta.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',isComposing:true,bubbles:true}));
        ta.dispatchEvent(new CompositionEvent('compositionend'));
    }""")
    assert draft.input_value() == "中文草稿"
    draft.press("Enter")
    assert draft.input_value() == "中文草稿\n"
    tap(".mobile-back-btn")
    layer("list")
    assert page.evaluate("document.getElementById('sessionList').scrollTop") == previous_top
    assert "update 11" in page.locator("#sessionList .card[data-key='local::%49']").text_content()
    before = requests["/api/transcript"]
    page.evaluate("fetchTranscript(false)")
    assert requests["/api/transcript"] == before
    tap("#sessionList .card[data-key='local::%8']")
    layer("detail")
    assert draft.input_value() == "中文草稿\n"
    page.evaluate("history.back()")
    layer("list")
    assert page.locator("#sessionList").is_visible()
    # An older unread position wins over the recent-message limit. A jump
    # through the prompt outline can also address an unmounted message.
    page.evaluate("readPosMap['local::%9'] = {msgCount:10,totalCount:10}")
    tap("#sessionList .card[data-key='local::%9']")
    layer("detail")
    cards(70)
    assert "70" in page.locator("#unreadDivider").inner_text()
    assert page.locator("#umsg_0").count() == 0
    tap("[data-mob-tab=panel]")
    layer("reader")
    tap("#rpTabPrompts")
    tap("#promptList [data-prompt-idx='0']")
    layer("detail")
    cards(80)
    page.wait_for_function("""() => {
        const top = document.getElementById('umsg_0').getBoundingClientRect().top;
        const viewer = document.getElementById('viewerArea').getBoundingClientRect();
        return top >= viewer.top - 1 && top < viewer.bottom;
    }""")
    tap(".mobile-back-btn")
    layer("list")
    tap("#sessionList .card[data-key='local::%10']")
    layer("detail")
    cards(24)
    page.evaluate("document.getElementById('termSearchInput').value = 'Message 13'; applyTermSearch(true)")
    cards(80)
    assert "Message 13" in page.locator(".chat-hit-cur").inner_text()
    # Wide landscape phones can temporarily cross the desktop breakpoint.
    page.set_viewport_size(dict(width=932, height=430))
    page.evaluate("resizeKeyboard(430)")
    page.wait_for_function("() => !isMobileUI() && _mobHeight === 0")
    page.set_viewport_size(dict(width=390, height=844))
    page.evaluate("resizeKeyboard(844)")
    page.wait_for_function("() => isMobileUI() && _mobHeight === 844 && !detailHidden()")
    tap("#modelPickBtn")
    layer("models")
    page.locator("#modelSearchInput").focus()
    page.evaluate("resizeKeyboard(436,12)")
    page.wait_for_function("() => document.body.classList.contains('kb-open')")
    page.wait_for_function("() => getComputedStyle(document.getElementById('modelPop')).transform === 'none'")
    assert page.locator("#modelPop").evaluate("""el => {
        const rect = el.getBoundingClientRect();
        return rect.top >= visualViewport.offsetTop && rect.bottom <= visualViewport.height + visualViewport.offsetTop;
    }""")
    page.evaluate("history.back()")
    layer("detail")
    assert not page.locator("#modelPop").is_visible()
    assert requests["/api/command"] == 0 and not errors, errors
    print("Mobile UI OK: phone widths, keyboard, scroll, history, lazy render, drafts and zero sends")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            exercise(browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True))
        finally:
            browser.close()
