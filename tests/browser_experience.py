"""Workspace and mobile journeys. All data and commands are intercepted."""
from playwright.sync_api import sync_playwright
from browser_mobile import exercise


def workspace(page, requests, panes, messages):
    def button(text):
        return page.get_by_role("button", name=text, exact=True).last

    def wait_closed():
        page.wait_for_function("() => !document.querySelector('.modal-bg.open,.mob-sheet-bg.open') && !_mobPopping")

    def switch(index):
        page.evaluate("i=>selectPane('local::%'+i)", index)
        page.wait_for_function("() => !waitingView && !transcriptBusy")
    messages[-1]["text"] = "## Summary\n\n[Report](./report.md)\n\n```python\nprint(42)\n```"
    page.route("**/api/transcript?*", lambda r: r.fulfill(json=dict(
        ok=True, available=True, tool="codex", sig="fixture", messages=messages,
        meta=dict(model="Test", tokens=dict(input=250, output=50)), message_count=len(messages))))
    diffs, patches = [], []

    def git_diff(route):
        diffs.append(route.request.url)
        route.fulfill(json=dict(ok=True, is_git=True, files=[dict(path="main.py", status="M")],
                                recent_commits=[dict(short_hash="abc1234", subject="Demo commit")]))

    def prefs(route):
        if route.request.method == "POST":
            patches.append(route.request.post_data_json)
        route.fulfill(json=dict(ok=True, prefs={}))

    page.route("**/api/git_diff?*", git_diff)
    page.route("**/api/prefs", prefs)
    page.route("**/api/memories?*", lambda r: r.fulfill(json=dict(
        ok=True, items=[dict(id="a1", title="Project memory", content="do not send", status="active")])))
    page.evaluate("clearTimeout(pollTimer)")
    switch(1)
    page.wait_for_function("() => isViewerNearBottom()")
    assert page.locator("#mobNavBar button").count() == 4
    assert page.locator("#viewerArea").evaluate("v=>v.clientHeight") >= 684
    assert not requests["/static/tools.js"] and not requests["/static/work.js"]
    page.tap("#mobQuickBtn")
    button("全屏编辑").tap()
    page.fill(".ux-editor", "first draft")
    button("预览").tap()
    assert "first draft" in page.inner_text(".ux-preview")
    button("返回输入框").tap()
    wait_closed()
    assert page.input_value("#sendText") == "first draft"
    page.locator("#transcriptBox .msg-card").last.get_by_text("引用", exact=True).tap()
    assert "> ## Summary" in page.input_value("#sendText")
    page.tap("#mobQuickBtn")
    button("项目记忆").tap()
    page.locator("#uxBody summary").first.tap()
    assert "do not send" not in page.input_value("#sendText")
    button("插入输入框").tap()
    wait_closed()
    assert "do not send" in page.input_value("#sendText")
    page.evaluate("uxOpen('preview')")
    assert "first draft" in page.inner_text("#uxBody")
    page.keyboard.press("Escape")
    wait_closed()
    page.locator(".code-block button").filter(has_text="全屏").last.tap()
    assert "print(42)" in page.inner_text(".ux-code")
    page.keyboard.press("Escape")
    wait_closed()
    page.tap("[data-mob-tab=panel]")
    page.tap("#rpTabPrompts")
    assert page.locator("#uxSections").is_visible()
    page.tap("[data-work=files]")
    page.wait_for_function("() => uxEl('uxWork').innerText.includes('Report')")
    page.tap("[data-work=changes]")
    page.wait_for_function("() => uxEl('uxWork').innerText.includes('Demo commit')")
    assert "main.py" in page.inner_text("#uxWork")
    page.locator("#uxWork button").filter(has_text="main.py").tap()
    page.wait_for_function("() => activeDiffFile==='main.py' && !_mobPopping && !!uxEl('gitDiffBox').querySelector('.diff-hdr-bar')")
    assert len(diffs) == 2 and "file=main.py" in diffs[-1], diffs
    page.tap("[data-mob-tab=transcript]")
    page.wait_for_function("() => !waitingView && !transcriptBusy")
    page.evaluate("uxFocus(true)")
    assert not page.is_visible("#sendPromptBtn")
    page.tap("#uxExitFocus")
    page.evaluate("uxEl('uxDelay').checked=true")
    page.fill("#sendText", "leave intact")
    page.tap("#sendPromptBtn")
    page.wait_for_selector("#uxUndo")
    button("撤销发送").tap()
    assert page.input_value("#sendText") == "leave intact"
    page.tap("#sendPromptBtn")
    switch(2)
    assert not page.is_visible("#uxUndo")
    page.tap("#dSession")
    button("project-1 · local").tap()
    wait_closed()
    assert page.input_value("#sendText") == "leave intact"
    page.evaluate("mobileBackToList()")
    page.wait_for_function("() => !_mobPopping")
    page.evaluate("uxOpen('organize')")
    page.locator("#uxBody .ux-option button").first.click()
    page.get_by_placeholder("分组", exact=True).fill("UI group")
    button("保存").click()
    page.keyboard.press("Escape")
    wait_closed()
    page.evaluate("onSortModeChange('custom')")
    assert "UI group" in page.inner_text("#sessionList")
    page.wait_for_timeout(3100)
    assert not requests["/api/command"]
    assert any("UI group" in str(patch.get("pane_settings")) for patch in patches)
    assert not any("leave intact" in str(patch) or "do not send" in str(patch) for patch in patches)
    print("Workspace editor, citations, memory opt-in, changes, groups, undo and focus OK")


def preferences(page, requests, panes, messages):
    """Restore the other device's saved position without inheriting it after pane reuse."""
    page.evaluate("clearTimeout(pollTimer)")
    page.wait_for_function("() => _prefsReady && !sendingPrefs")
    key = "local::%4"
    saved = dict(instance="fixture-4", group="Design", alias="Layout", archived=True, read="ac12", mid="beef-2", updated=10)
    prefs = dict(pane_settings={key: saved}, pinned_keys=[key], density="compact")
    page.route("**/api/prefs", lambda r: r.fulfill(json=dict(ok=True, prefs=prefs)))
    page.evaluate("""key => {
      Object.assign(allSessionPanes[4],{status:'done',last_output_hash:'ac12'});
      unreadPanesMap[key]=true;
      window.dispatchEvent(new Event('focus'));
    }""", key)
    page.wait_for_function("k=>uxMeta(allSessionPanes[4]).alias==='Layout' && pinnedKeys.includes(k)", arg=key)
    assert page.evaluate("""k=>!unreadPanesMap[k] && readPosMap[k].mid==='beef-2'
        && document.documentElement.dataset.density==='compact' && !_getFilteredPanes().items.some(p=>p.remote_key===k)""", key)
    assert page.evaluate("""k=>{
      const p=allSessionPanes[4];
      p.status='error';unreadPanesMap[k]=true;uxRestoreRead(p);
      return unreadPanesMap[k] && _getFilteredPanes().items.some(p=>p.remote_key===k);
    }""", key)
    assert page.evaluate("""k=>{
      const next={...allSessionPanes[4],instance:'new',status:'idle'};
      uxRestoreRead(next);
      return !readPosMap[k] && !uxMeta(next).alias;
    }""", key)
    assert not requests["/api/command"]
    print("Synced preferences, archived errors, read position and instance isolation OK")


def delayed_send(page, requests, panes, messages):
    commands = []

    def intercept(route):
        commands.append(route.request.post_data_json)
        route.fulfill(json=dict(ok=True))

    page.route("**/api/command", intercept)
    page.route("**/api/prefs", lambda r: r.fulfill(json=dict(ok=True, prefs={})))
    page.evaluate("() => {clearTimeout(pollTimer);selectPane('local::%3')}")
    page.wait_for_function("() => !waitingView && !transcriptBusy")
    page.evaluate("uxOpen('settings')")
    page.locator("#uxBody .ux-select input").first.check()
    page.keyboard.press("Escape")
    page.wait_for_function("() => !_mobPopping && uxEl('uxDelay').checked")
    page.fill("#sendText", "draft")
    page.click("#sendPromptBtn")
    page.wait_for_selector("#uxUndo")
    page.fill("#sendText", "revised")
    assert not page.is_visible("#uxUndo")
    page.click("#sendPromptBtn")
    page.click("#sendPromptBtn")
    assert not commands
    page.wait_for_function("() => uxEl('sendText').value==='' && !uxSendTimer")
    assert len(commands) == 1 and commands[0]["cmd"] == "send"
    assert commands[0]["args"]["text"] == "revised" and commands[0]["args"]["instance"] == "fixture-3"
    print("Editing cancels delay, repeated taps send exactly one simulated command")


def review(page, requests, panes, messages):
    page.route("**/api/tail?*", lambda r: r.fulfill(json=dict(ok=True, text="allow?", sig="one")))
    page.evaluate("""() => {
      clearTimeout(pollTimer);
      allSessionPanes[0].status='waiting_input';
      allSessionPanes[0].last_output_hash='ff';
      allSessionPanes[0].status_since=3;
      allSessionPanes[0].last_summary='Allow?';
      nodes=[{node_id:'remote',online:false}];
      renderList();
    }""")
    page.evaluate("openInboxModal()")
    page.click("[data-review]")
    page.wait_for_selector("[data-approval=y]")
    assert "allow?" in page.inner_text("#uxBody")
    page.evaluate("""() => {
      allSessionPanes[0].instance='replacement';
      checkReviewState();
    }""")
    assert page.locator("[data-approval=y]").is_disabled()
    page.click("#uxDialog h3 button")
    page.click("#inboxTabOffline")
    assert "remote" in page.inner_text("#inboxBody")
    assert not requests["/api/command"]
    commands = []

    def confirm(route):
        commands.append(route.request.post_data_json)
        route.fulfill(json=dict(ok=True))

    page.route("**/api/command", confirm)
    page.click("#inboxTabUrgent")
    page.click("[data-review]")
    page.wait_for_selector("[data-approval=n]")
    page.evaluate("""() => {
      const deny=document.querySelector('[data-approval=n]');
      deny.click(); deny.click();
    }""")
    page.wait_for_function("() => !uxEl('uxDialog').classList.contains('open')")
    assert len(commands) == 1 and commands[0]["cmd"] == "approve"
    assert commands[0]["args"] == dict(target="%0", decision="n", approval=dict(
        instance="replacement", status_since=3, sig="one", last_output_hash="ff"))
    print("Stale approval disabled, offline node visible, simulated double click submitted once")


def appearance(page, requests, panes, messages):
    """Exercise the real theme picker, saved preference and pre-paint bootstrap."""
    from ai_panel.web_static import BOOT_JS, LOGIN_HTML

    page.route("**/api/prefs", lambda r: r.fulfill(json=dict(ok=True, prefs={})))
    page.emulate_media(color_scheme="dark")
    page.evaluate("uxOpen('settings')")
    page.wait_for_selector(".palette-grid")
    assert page.locator("[data-palette]").count() == page.evaluate("_THEMES.length")
    page.tap("[data-palette=system]")
    page.wait_for_function("() => currentTheme()==='system' && document.documentElement.dataset.theme==='graphite'")
    page.emulate_media(color_scheme="light")
    page.wait_for_function("() => document.documentElement.dataset.theme==='daylight'")
    assert page.locator("#themeMenu [aria-pressed=true]").count() == 1
    assert page.locator("[data-palette][aria-pressed=true]").get_attribute("data-palette") == "system"
    page.tap(".palette-more summary")
    assert page.evaluate("""() => {
      const host=uxEl('uxBody');
      return host.scrollWidth<=host.clientWidth+1 &&
        Array.from(host.querySelectorAll('[data-palette]')).every(b=>b.offsetHeight>=44 && b.offsetWidth>=44);
    }""")
    page.tap("[data-palette=tokyo]")
    page.emulate_media(color_scheme="dark")
    page.wait_for_function("() => currentTheme()==='tokyo' && localStorage.getItem('aip_theme')==='tokyo'")
    page.tap("[data-palette=daylight]")
    page.wait_for_function("() => !sendingPrefs && !Object.keys(_pendingPrefPatch).length")
    page.route("**/static/app.js*", lambda r: r.fulfill(
        content_type="application/javascript; charset=utf-8",
        body="window.themeBeforeApp=document.documentElement.dataset.theme;\n" + BOOT_JS))
    page.reload()
    page.wait_for_function("() => window.themeBeforeApp==='daylight' && currentTheme()==='daylight'")
    page.route("**/login", lambda r: r.fulfill(content_type="text/html; charset=utf-8", body=LOGIN_HTML))
    page.goto("http://phone.test/login")
    assert page.evaluate("""() => document.documentElement.dataset.theme==='daylight' &&
        document.querySelector('.logo svg') && document.body.scrollWidth<=innerWidth""")
    assert not requests["/api/command"]
    print("Theme gallery, system changes, saved colors before boot and login OK")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            exercise(browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True), workspace)
            exercise(browser.new_page(viewport=dict(width=1280, height=840)), review)
            exercise(browser.new_page(viewport=dict(width=1280, height=840)), preferences)
            exercise(browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True), delayed_send)
            exercise(browser.new_page(viewport=dict(width=320, height=568), is_mobile=True, has_touch=True), appearance)
        finally:
            browser.close()
