"""CI-only Playwright test. Never address a real tmux session."""
import copy
import os
import tempfile
from unittest.mock import patch

from playwright.sync_api import sync_playwright

from ai_panel import tmux_ctl
from ai_panel.config import DEFAULT_CONFIG
from ai_panel.daemon import MonitorDaemon
from ai_panel.web import hash_password


def delayed_send(page):
    # Keep the real submission / draft / DOM paths. Hold the HTTP response so
    # that editing and selection changes deterministically precede the ACK.
    held = []
    page.route("**/api/command", lambda route: held.append(route))
    text = page.locator("#sendText")
    for key in ("remote::%1", "local::%1"):
        page.evaluate("""() => {
            selectPane('local::%1');
            const el = document.querySelector('#queueSend');
            el.checked = false;
            changeSendMode(el);
            getCurPendingImgs().push({id:'old', path:'old.png', status:'ready'});
        }""")
        page.wait_for_function("() => !waitingView")
        text.fill("submitted")
        with page.expect_request("**/api/command"):
            page.evaluate("() => { window.sending = sendPrompt(); }")
        if key != "local::%1":
            page.evaluate("k => selectPane(k)", key)
        text.fill("new draft")
        text.evaluate("""el => {
            getCurPendingImgs().push({id:'new', path:'new.png', status:'ready'});
            renderImgAttachStrip();
            el.focus();
            el.setSelectionRange(2, 5, 'backward');
        }""")
        route, = held
        held.clear()
        assert "old.png" in route.request.post_data and "submitted" in route.request.post_data
        route.fulfill(json={"ok": True})
        page.evaluate("window.sending")
        assert text.evaluate("""el => [selectedKey, el.value, document.activeElement === el,
            el.selectionStart, el.selectionEnd, el.selectionDirection, getCurPendingImgs().map(x=>x.id)]
            """) == [key, "new draft", True, 2, 5, "backward", ["new"]]
        assert page.locator("#imgAttachStrip .img-chip").count() == 1
        other = "local::%1" if key == "remote::%1" else "remote::%1"
        page.evaluate("k => selectPane(k)", other)
        if other == "local::%1":
            assert text.input_value() == "" and page.evaluate("getCurPendingImgs().length") == 0
        page.evaluate("k => selectPane(k)", key)
        assert text.input_value() == "new draft"
        assert page.evaluate("getCurPendingImgs().map(x=>x.id)") == ["new"]


def exercise(web, daemon, inject):
    base = "http://127.0.0.1:%d" % web._server.server_address[1]
    errors, sends = [], []
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.context.add_cookies([dict(name="ai_panel_session", value=web.sessions.create(web.username), url=base)])
        page.route("**/api/update*", lambda route: route.fulfill(json={"ok": False}))
        page.on("request", lambda r: sends.append(r.post_data) if r.url.endswith("/api/command") else None)
        page.goto(base)
        ready = "() => allSessionPanes.length === 2 && typeof sseSource !== 'undefined' && sseSource"
        page.wait_for_function(ready)
        for key in ("local::%1", "remote::%1"):
            page.evaluate("k => selectPane(k)", key)
            page.evaluate("() => {const el = document.querySelector('#queueSend');el.checked=true;changeSendMode(el)}")
            page.locator("#sendText").fill("draft " + key)
            page.locator("#sendPromptBtn").click()
            daemon.poll_once()
        page.reload()
        page.wait_for_function(ready)
        for key in ("remote::%1", "local::%1"):
            page.evaluate("k => selectPane(k)", key)
            assert page.locator("#sendText").input_value() == "draft " + key
        assert not sends and not daemon.store.list_queue()
        inject.assert_not_called()
        web.memory.create(web.username, dict(title="构建指南", content="use local build.sh", scope="global"))
        page.locator("#sendText").fill("请构建")
        suggestion = page.locator("#memSuggestions button").first
        suggestion.wait_for(timeout=5000)
        assert page.locator("#sendText").input_value() == "请构建"
        suggestion.click()
        assert "use local build.sh" in page.locator("#sendText").input_value()
        assert not sends and not daemon.store.list_queue()
        inject.assert_not_called()
        assert page.evaluate("typeof startKuEditor") == "undefined"
        page.evaluate("openTasks()")
        page.locator("#taskNew summary").click()
        page.locator('#taskForm [name="project"]').fill("Example")
        page.locator('#taskForm [name="title"]').fill("Smoke")
        page.locator("#taskSteps select").select_option(index=1)
        page.locator("#taskSteps textarea").fill("No execution")
        page.locator('#taskForm [type="submit"]').click()
        page.locator("#taskList h4").wait_for()
        assert "Smoke" in page.locator("#taskList h4").inner_text()
        page.locator("#taskMetrics summary").click()
        page.locator("#taskMetricsBody table").wait_for()
        page.get_by_text("生成交接草稿", exact=True).first.click()
        note = page.locator("#taskNote textarea")
        note.wait_for()
        assert "No execution" in note.input_value()
        page.locator('[data-action="close-note"]').click()
        page.get_by_text("查看工作流", exact=True).first.click()
        page.locator("#workflow .wf-card").first.click()
        assert "No execution" in page.locator(".wf-inspector").inner_text()
        page.locator("#workflow .wf-back").click()
        page.locator("#taskBlocked").check()
        assert page.locator("#taskList h4").count() == 0
        page.locator("#taskBlocked").uncheck()
        page.locator("#taskNew summary").click()
        page.locator('[data-action="template"]').click()
        assert page.locator("#taskSteps fieldset").count() == 4
        assert page.locator("#taskSteps fieldset").last.locator('input[type="checkbox"]').is_checked()
        assert not sends
        inject.assert_not_called()
        page.evaluate("closeModals()")
        assert page.evaluate("typeof renderModelPop === 'undefined'")
        assert page.evaluate("Promise.all(Object.keys(featureVersions).map(loadFeature)).then(a=>a.every(Boolean))")
        assert page.evaluate("typeof renderModelPop === 'function' && typeof startKuEditor === 'function' && typeof mountDataViewer === 'function'")
        # Switch while the current network response is still pending. Cached
        # text must not turn into markup or survive pane instance rollover.
        samples = page.evaluate("""() => {
          const pane = allSessionPanes.find(p => p.node_id === 'remote');
          const other = allSessionPanes.find(p => p.node_id === 'local');
          const box = document.getElementById('transcriptBox');
          const example = '<button>cached-text</button>';
          rememberView(pane,'transcript',example);
          const samples = [];
          for (let i = 0; i < 5; i++) {
            selectPane(other.remote_key);
            const start = performance.now();
            selectPane(pane.remote_key);
            if (!box.textContent.includes(example) || box.querySelector('button')) throw Error('unsafe preview');
            samples.push(performance.now() - start);
          }
          const test = document.createElement('div');
          showViewPreview({...pane,instance:'recreated'},'transcript',test);
          showViewPreview({...pane,stale:true},'transcript',test);
          if (test.childNodes.length) throw Error('preview from another instance');
          return samples;
        }""")
        print("CACHED_PREVIEW_MS", [round(ms, 2) for ms in samples])
        delayed_send(page)
        inject.assert_not_called()
        assert not errors, errors
        browser.close()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        os.environ.update(AI_PANEL_HOME=tmp, HOME=tmp, TMUX_TMPDIR=tmp)
        for k in ("TMUX", "TMUX_PANE", "AI_PANEL_TOKEN", "AI_PANEL_CONFIG"):
            os.environ.pop(k, None)
        cfg = copy.deepcopy(DEFAULT_CONFIG)
        cfg["web"].update(enabled=True, host="127.0.0.1", port=0, password_hash=hash_password("test"))
        cfg["notifiers"] = {}
        d = MonitorDaemon(cfg)
        web = d.web_server
        pane = dict(pane_id="%1", session="test", pane_pid=123, instance="test", current_command="claude",
                    window_index=0, pane_index=0, target="test:0.0", title="", cwd=tmp)
        with patch.object(tmux_ctl, "list_panes", return_value=[pane]), \
             patch.object(tmux_ctl, "list_process_tree", return_value=({}, {})), \
             patch.object(tmux_ctl, "capture_pane", return_value=(True, "ready")), \
             patch.object(tmux_ctl, "send_text_safe") as inject, \
             patch.object(web.hub, "call_node", return_value={"ok": True, "available": False}):
            d.poll_once()
            web.hub.heartbeat(dict(node_id="remote", capabilities=["deliver_v1"],
                                   panes=[dict(pane, tool="claude", tracked=True, status="idle")]))
            web.start()
            try:
                exercise(web, d, inject)
            finally:
                web.stop()
                d.store.close()
