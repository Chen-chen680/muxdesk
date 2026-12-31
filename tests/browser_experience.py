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
        if "mode=summary" in route.request.url:
            return route.fulfill(json=dict(ok=True, is_git=True, changed_count=1, branch="main"))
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



def result_copy(page, requests, panes, messages):
    table = ("| 名称 | 数量 | 备注 |\n| --- | ---: | --- |\n"
             r"| **甲** | -2 | `A|B` |" "\n"
             r"| 乙\|丙 | \(x^2\) | |")
    formula = r"\frac{a}{b} < 2"
    display = "$$\n" + formula + "\n$$"
    messages[:] = [dict(role="assistant", text="\n\n".join(
        [table, display, r"\[x+y\]", r"选字测试 $a^2$"]))]
    page.evaluate("""() => {
        resizeKeyboard(innerHeight);
        window.copies=[];
        document.execCommand=cmd=>{
          if(cmd!=='copy') return false;
          copies.push(document.activeElement.value); return true;
        };
        selectPane('local::%0');
    }""")
    page.wait_for_selector("#transcriptBox .md-result")
    blocks = page.locator("#transcriptBox .result-bar")
    assert blocks.count() == 3
    for i, plain, raw in ((0, "名称\t数量\t备注\n甲\t-2\tA|B\n乙|丙\tx^2\t", table),
                          (1, formula, display), (2, "x+y", r"\[x+y\]")):
        buttons = blocks.nth(i).locator("button")
        for j, expected in enumerate([plain, raw]):
            buttons.nth(j).tap()
            assert page.evaluate("copies.at(-1)") == expected, page.evaluate("copies.at(-1)")
            assert "copied" in buttons.nth(j).get_attribute("class")
    page.locator("#transcriptBox .inline-copy").last.tap()
    assert page.evaluate("copies.at(-1)") == "a^2"
    assert page.evaluate("""() => Array.from(document.querySelectorAll('#transcriptBox .result-bar'))
        .every(el=>el.clientWidth>=el.scrollWidth-1 && el.lastElementChild.offsetHeight>=44)""")

    def pick(text="选"):
        page.evaluate("""text => {
          let node=uxEl('pickMe');
          if(!node) {
            node=document.createElement('p'); node.id='pickMe';
            document.querySelector('#transcriptBox .md-view').appendChild(node);
          }
          node.textContent=text;
          node.scrollIntoView({block:'center'});
          const range=document.createRange(), sel=getSelection();
          range.selectNodeContents(node); sel.removeAllRanges(); sel.addRange(range);
        }""", text)
        page.wait_for_selector("#selAskPop.open")
        assert page.evaluate("""() => {
          const menu=uxEl('selAskPop'), r=menu.getBoundingClientRect();
          return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight &&
            menu.clientWidth>=menu.scrollWidth-1 && Array.from(menu.children).every(
              b=>b.offsetWidth>=44 && b.offsetHeight>=44);
        }""")

    pick()
    page.tap("#selAskFav")
    pick()
    assert page.get_attribute("#selAskFav", "aria-pressed") == "true"
    page.tap("#selAskFav")
    page.fill("#sendText", "已有草稿")
    pick()
    page.tap("#selAskPop [onclick*='chat']")
    assert page.input_value("#sendText") == "已有草稿\n\n> 选\n\n"
    pick("提问")
    page.tap("#selAskPop [onclick*='btw']")
    page.wait_for_selector("#btwModal.open")
    assert "提问" in page.input_value("#btwInput")
    page.evaluate("closeModals()")
    pick("一段记忆")
    page.tap("#selAskPop [onclick*='memory']")
    page.wait_for_selector("#memEditModal.open")
    assert page.input_value("#memInpContent") == "一段记忆"
    page.evaluate("closeModals()")
    pick("过期")
    page.evaluate("""() => { currentPane().instance='next';askFromSelection('chat'); }""")
    assert page.input_value("#sendText") == "已有草稿\n\n> 选\n\n"
    long_text = "长" * 6200 + "尾"
    pick(long_text)
    page.tap("#selAskPop [onclick*='copy']")
    assert page.evaluate("copies.at(-1)") == long_text
    assert requests["/static/selection.js"] == 1
    print("Selection, draft isolation, TSV, Markdown and LaTeX clipboard OK")


def stable_typing(page, requests, panes, messages):
    if page.viewport_size["width"] < 600:
        page.add_style_tag(content="textarea {field-sizing:fixed !important}")
    page.evaluate("() => {resizeKeyboard(innerHeight);selectPane('local::%0')}")
    page.wait_for_function("() => !waitingView && !transcriptBusy && !!uxEl('transcriptBox').lastElementChild")
    page.fill("#sendText", "第一行\n第二行\n第三行\n末行")
    page.evaluate("""() => {
        const v=uxEl('viewerArea');
        if(innerWidth<600) resizeKeyboard(innerHeight-240);
        v.scrollTop=v.scrollHeight;
        window.position=()=>[v.scrollTop, v.clientHeight, uxEl('sendText').offsetHeight,
          uxEl('transcriptBox').lastElementChild.getBoundingClientRect().bottom];
    }""")
    page.wait_for_function("() => innerWidth>=600 || document.body.clientHeight===innerHeight-240")
    page.wait_for_function("() => position()[2]>68 && uxEl('viewerArea').scrollHeight-position()[0]-position()[1]<2")
    for at_end in (True, False):
        if not at_end:
            page.evaluate("uxEl('viewerArea').scrollTop-=320")
        page.evaluate("() => new Promise(done => requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))")
        before = page.evaluate("position()")
        page.dispatch_event("#sendText", "compositionstart")
        for c in "打字abc":
            page.keyboard.insert_text(c)
            assert page.evaluate("position()") == before, (at_end,before,page.evaluate("position()"))
        page.dispatch_event("#sendText", "compositionend")
        page.keyboard.press("Backspace")
        page.wait_for_timeout(220)
        assert page.evaluate("position()") == before, (at_end,before,page.evaluate("position()"))
        page.keyboard.press("Shift+Enter")
        if at_end:
            page.wait_for_function("() => uxEl('viewerArea').scrollHeight-position()[0]-position()[1]<2")
        else:
            assert page.evaluate("position()[0]") == before[0]
    page.fill("#sendText", "短")
    page.wait_for_function("() => position()[2]<50")
    print("Stable composer typing, IME, line growth, deletion and scroll anchors OK")


def codex_models(page, requests, panes, messages):
    commands = []
    def capture(route):
        commands.append(route.request.post_data_json)
        route.fulfill(json=dict(ok=True, open_terminal=False))

    page.route("**/api/command", capture)
    levels = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"]
    page.route("**/api/models?*", lambda r: r.fulfill(json=dict(
        ok=True, tool="codex", current_model="one", current_effort="low", available_efforts=levels,
        models=[dict(id="one", efforts=levels), dict(id="two", efforts=["medium", "high"])])))
    page.evaluate("() => {resizeKeyboard(innerHeight);selectPane('local::%0')}")
    page.wait_for_function("() => !waitingView && !transcriptBusy")
    page.evaluate("openModelPop()")
    page.tap("#modelPopEffort [data-effort=xhigh]")
    page.wait_for_selector("#modelPop.open", state="hidden")
    assert commands == [dict(cmd="switch_effort", args=dict(target="%0", instance="fixture-0", effort="xhigh"), node="local")], commands
    assert page.evaluate("activeTab==='transcript' && !keypadOpen")
    page.evaluate("openModelPop()")
    assert page.get_attribute("#modelPopEffort [data-effort=xhigh]", "aria-pressed") == "true"
    assert page.evaluate("""() => {
        const seg=document.querySelector('#modelPopEffort .mp-seg');
        return seg.scrollWidth<=seg.clientWidth && Array.from(seg.children).every(b=>b.offsetHeight>=44);
    }""")
    page.tap("[data-mp-idx='1']")
    assert page.locator(".mp-pick [data-effort]").count() == 2 and len(commands) == 1
    page.tap(".mp-pick [data-effort=high]")
    page.wait_for_selector("#modelPop.open", state="hidden")
    assert commands[1] == dict(cmd="switch_model", args=dict(target="%0", instance="fixture-0", model="two", effort="high"), node="local")
    assert page.evaluate("activeTab==='transcript' && !keypadOpen")
    assert "two · high" in page.inner_text("#modelPickTxt")
    print("Codex effort and combined model changes stay in chat OK")


def harness_controls(page, requests, panes, messages):
    from ai_panel.skills import BUILTIN_COMMANDS
    calls = []
    menus = ["Select Model\n› 1. First\n  2. Second\nenter select · esc back"]

    def capture(route):
        calls.append(route.request.post_data_json)
        route.fulfill(json=dict(ok=True))

    models = {
        "claude": dict(current_model="opus", current_effort="medium", available_efforts=["low", "medium", "high"],
                       effort_mode="direct", models=[dict(id="opus")]),
        "agy": dict(current_model="gemini-low", models=[dict(id="gemini-low"), dict(id="gemini-high"), dict(id="plain")]),
        "agent": dict(current_model="", models=[dict(id="mini-high-fast"), dict(id="mini-low-fast"), dict(id="auto")]),
    }
    tools = list(models)
    for i, tool in enumerate(tools):
        panes[i]["tool"] = tool
    page.evaluate("(tools)=>tools.forEach((tool,i)=>allSessionPanes.find(p=>p.pane_id==='%'+i).tool=tool)", tools)
    page.route("**/api/command", capture)
    page.route("**/api/tail?*", lambda r: r.fulfill(json=dict(ok=True, text=menus[0])))
    page.route("**/api/cli_status?*", lambda r: r.fulfill(json=dict(ok=True, quick_commands=[dict(cmd="/effort")])))
    for i, tool in enumerate(tools):
        page.route("**/api/skills?*", lambda r: r.fulfill(json=dict(ok=True, data=dict(commands=BUILTIN_COMMANDS[tool]))))
        page.route("**/api/models?*", lambda r: r.fulfill(json=dict(ok=True, tool=tool, **models[tool])))
        page.evaluate("i=>selectPane('local::%'+i)", i)
        page.wait_for_function("t=>!waitingView && !transcriptBusy && skillCache.tool===t && !!skillCache.commands.length", arg=tool)
        initial_ui = page.evaluate("[activeTab,keypadOpen]")
        page.evaluate("openSkillsModal('commands')")
        page.wait_for_selector("#skillsModal.open")
        assert page.locator("#skillsBody .skill-row").count() >= 10
        page.fill("#skillSearch", "/effort")
        page.locator("#skillsBody .btn-primary").first.tap()
        page.wait_for_selector("#modelPop.open .mp-item")
        if tool == "agent":
            assert not page.is_visible("#modelPopEffort")
            page.tap("[data-mp-idx='0']")
            page.tap(".mp-pick [data-effort=high]")
        else:
            page.tap("#modelPopEffort [data-effort=high]")
        page.wait_for_selector("#modelPop.open", state="hidden")
        assert calls[-1]["args"]["instance"] == "fixture-" + str(i)
        assert page.evaluate("[activeTab,keypadOpen]") == initial_ui, (tool, initial_ui, page.evaluate("[activeTab,keypadOpen]"))
    assert [call["cmd"] for call in calls] == ["switch_effort", "switch_model", "switch_model"]
    assert calls[1]["args"]["model"] == "gemini-high"
    assert calls[2]["args"]["model"] == "mini-high-fast"
    page.evaluate("openSkillsModal('commands')")
    page.fill("#skillSearch", "/mcp")
    tab = page.evaluate("activeTab")
    page.tap("#skillsBody .btn-primary")
    page.wait_for_function("()=>document.querySelector('.native-output')?.textContent.includes('Second')")
    assert calls[-1]["args"]["text"] == "/mcp"
    assert page.evaluate("activeTab") == tab
    page.tap(".native-keys [aria-label$='down']")
    page.wait_for_function("()=>!document.querySelector('.native-keys button').disabled")
    assert calls[-1]["cmd"] == "send_key" and calls[-1]["args"]["key"] == "down"
    menus[0] = "Updated view"
    page.evaluate("document.querySelector('.native-keys [aria-label$=enter]').click()")
    page.wait_for_function("()=>document.querySelector('.native-output').textContent==='Updated view'")
    assert len(calls) == 5
    page.evaluate("""() => {
        currentPane().instance='replaced';
        document.querySelector('.native-keys button').click();
        uxClose();
    }""")
    page.wait_for_timeout(200)
    assert len(calls) == 5
    print("Claude, Antigravity, Cursor fast variants and guarded native interactions OK")


def session_navigation(page, requests, panes, messages):
    mobile = page.viewport_size["width"] <= 860
    items = [dict(id=11, target="%1", node="remote", status="pending", text="other node")]
    page.route("**/api/queue?*", lambda r: r.fulfill(json=dict(ok=True, items=items)))
    page.route("**/api/git_diff?*", lambda r: r.fulfill(json=dict(
        ok=True, is_git=True, branch="demo", changed_count=2, files=[],
        diff="diff --git a/main.py b/main.py\n+nav needle\n+next needle")))
    page.route("**/api/cli_status?*", lambda r: r.fulfill(json=dict(
        ok=True, model="demo", effort="high", context_window=1000, context_used_pct=36.5)))
    page.route("**/api/events?*", lambda r: r.fulfill(json=dict(ok=True, events=[
        dict(kind="transition", ts=42, new_status="done", message="completed"),
        dict(kind="command", ts=43, new_status="idle", message="approve(y): ok"),
        dict(kind="transition", ts=44, new_status="error", message="check this"),
        dict(kind="queue_failed", ts=45, new_status="error", message="another node")])))
    page.evaluate("()=>{resizeKeyboard(innerHeight);clearTimeout(pollTimer);selectPane('local::%1')}")
    page.wait_for_function("!waitingView && !transcriptBusy && gitSnapshot?.count===2")
    assert page.locator(".tab-group .tab").count() == 3
    assert page.locator(".change-count:visible").inner_text() == "2"
    page.evaluate("fetchQueue()")
    pill = page.locator("#composerQueuePill")
    assert not pill.is_visible()
    page.fill("#sendText", "未发送的草稿")
    page.evaluate("()=>{cancelViewerScrollSettle();const v=uxEl('viewerArea');v.scrollTop=v.scrollHeight/2}")
    page.wait_for_timeout(120)
    anchor = page.evaluate("""()=>{const v=uxEl('viewerArea');
        const el=Array.from(v.querySelectorAll('.msg-card[data-msig]')).find(n=>n.offsetTop>=v.scrollTop);
        window.navAnchor=el;return el.getBoundingClientRect().top-v.getBoundingClientRect().top;}""")
    page.click("#navPrompts")
    page.wait_for_selector(".prompt-item")
    page.click(".rp-hdr button[onclick='closeRightPanel()']")
    page.wait_for_function("!_mobPopping && !rightPanelOpen")
    assert abs(anchor - page.evaluate("navAnchor.getBoundingClientRect().top-uxEl('viewerArea').getBoundingClientRect().top")) < 3
    if mobile:
        page.tap("[data-mob-tab=more]")
        page.tap("#mobMoreSheetBody button[onclick*='tool_info']")
    else:
        page.click("#navTools")
    page.wait_for_function("uxEl('sessionOverview').innerText.includes('63.5%')")
    assert "demo · high" in page.inner_text("#sessionOverview")
    page.click('[data-session-tool="events"]')
    page.wait_for_function("uxEl('eventsBox').innerText.includes('completed')")
    page.check("#onlyProblems")
    assert page.locator(".activity-item").count() == 1
    assert "check this" in page.inner_text("#eventsBox")
    page.click('[data-session-tool="queue"]')
    assert "other node" not in page.inner_text("#queueBox")
    page.locator("#queueBox").get_by_text("全部会话", exact=True).click()
    assert "other node" in page.inner_text("#queueBox")
    page.click(".rp-hdr button[onclick='closeRightPanel()']")
    page.wait_for_function("!_mobPopping && !rightPanelOpen")
    record = dict(id=12, target="%1", node="local", status="pending", text="local command")
    items.append(record)
    page.evaluate("fetchQueue()")
    assert pill.inner_text() == "排队 1"
    record.update(status="unknown", sent_at=46)
    page.evaluate("fetchQueue()")
    assert pill.inner_text() == "待核对 1"
    pill.click()
    assert "other node" not in page.inner_text("#queueBox")
    assert "重试" not in page.inner_text("#queueBox")
    record.update(status="failed", sent_at=47)
    page.evaluate("fetchQueue()")
    assert "重试" in page.inner_text("#queueBox")
    page.locator("#queueBox").get_by_text("去终端核对").click()
    page.wait_for_function("activeTab==='tail' && !_mobPopping && !tailBusy")
    if not mobile:
        page.keyboard.press("Escape")
        page.wait_for_function("!rightPanelOpen")
    page.click("#termFindBtn")
    page.fill("#termSearchInput", "terminal")
    assert page.locator("#tailPre mark.cur").count() == 1
    page.click("[data-mob-tab=git_diff]" if mobile else "[data-tab=git_diff]")
    page.wait_for_selector("#gitDiffBox .diff-file-blk")
    page.click("#termFindBtn")
    page.fill("#termSearchInput", "needle")
    assert page.inner_text("#termSearchCnt") == "1/2"
    page.press("#termSearchInput", "Enter")
    assert page.inner_text("#termSearchCnt") == "2/2"
    page.press("#termSearchInput", "Escape")
    assert not page.locator("#gitDiffBox mark").count()
    assert "nav needle" in page.inner_text("#gitDiffBox")
    assert page.input_value("#sendText") == "未发送的草稿"
    page.evaluate("selectPane('local::%2')")
    assert not pill.is_visible() and not page.locator(".change-count:visible").count()
    print("Session navigation: drawer, anchor, scoped receipt, activity and diff search OK", flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            exercise(browser.new_page(viewport=dict(width=1280, height=800)), session_navigation)
            exercise(browser.new_page(viewport=dict(width=320, height=640), is_mobile=True, has_touch=True), session_navigation)
            exercise(browser.new_page(viewport=dict(width=320, height=568), is_mobile=True, has_touch=True), result_copy)
            exercise(browser.new_page(viewport=dict(width=1280, height=840)), stable_typing)
            phone = browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True)
            phone.add_init_script("const support=CSS.supports.bind(CSS);CSS.supports=(name,...args)=>name!=='field-sizing' && support(name,...args);")
            exercise(phone, stable_typing)
            exercise(browser.new_page(viewport=dict(width=320, height=568), is_mobile=True, has_touch=True), codex_models)
            exercise(browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True), harness_controls)
            exercise(browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True), workspace)
            exercise(browser.new_page(viewport=dict(width=1280, height=840)), review)
            exercise(browser.new_page(viewport=dict(width=1280, height=840)), preferences)
            exercise(browser.new_page(viewport=dict(width=390, height=844), is_mobile=True, has_touch=True), delayed_send)
            exercise(browser.new_page(viewport=dict(width=320, height=568), is_mobile=True, has_touch=True), appearance)
        finally:
            browser.close()
