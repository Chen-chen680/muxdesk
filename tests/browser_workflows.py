"""Run the lazy editor against a real isolated scheduler with synthetic A2A replies."""
import os
import tempfile
import time
from types import SimpleNamespace
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import sync_playwright

from ai_panel.store import StateStore
from ai_panel.tasks import TaskService
from browser_mobile import exercise


def scenario(page, requests, panes, messages):
    width = page.viewport_size["width"]
    small = width <= 860
    page.evaluate("resizeKeyboard(innerHeight)")
    page.on("dialog", lambda d: d.accept())
    with tempfile.TemporaryDirectory() as tmp, patch("ai_panel.a2a.call_and_wait") as send:
        store = StateStore(os.path.join(tmp, "test.db"))
        store.get_pane = lambda pid: next((p for p in panes if p["pane_id"] == pid), None)
        service = TaskService(Mock(), SimpleNamespace(store=store))
        service.mode = "full"
        send.side_effect = lambda *a, **kw: dict(ok=True, outcome="done", structured_reply=True,
                                                reply="output " + a[3] + " <img onerror=alert(1)>")

        def tasks(route):
            url = urlsplit(route.request.url)
            args = parse_qs(url.query)
            body = dict(ok=True, mode=service.mode)
            try:
                if route.request.method == "POST":
                    data = route.request.post_data_json
                    result = service.execute("user", data)
                    body["report" if data["action"] in ("validate", "preflight") else "task"] = result
                elif url.path.endswith("/detail"):
                    body["task"] = service.detail("user", args["id"][0], args.get("since_revision", [None])[0])
                else:
                    body["tasks"] = service.list_summaries("user")
            except ValueError as exc:
                body = dict(ok=False, error=str(exc))
            route.fulfill(json=body)

        page.route("**/api/tasks**", tasks)
        try:
            if os.environ.get("WORKFLOW_POLL_SAMPLES"):
                poll_benchmark(page, service)
                send.assert_not_called()
            else:
                run(page, requests, width, small, send, service)
        finally:
            service.stop()
            store.close()


def run(page, requests, width, small, send, service):
    loc = page.locator
    editor = loc("#workflow")
    panel = loc(".wf-inspector")

    def click(name):
        editor.get_by_role("button", name=name, exact=True).click()

    def pick(key):
        loc('.wf-card[data-key="%s"] .wf-select' % key).click()

    def dismiss():
        if small:
            click("完成查看")

    def check_width():
        assert editor.evaluate("el=>el.scrollWidth<=el.clientWidth+1"), width
        assert panel.evaluate("el=>el.scrollWidth<=el.clientWidth+1"), width

    def launch(first=False):
        click("启动预览")
        if first:
            assert not send.called
        click("确认启动" if first else "确认继续")

    page.evaluate("openTasks()")
    loc("#taskHome").wait_for()
    assert not requests["/static/workflow.js"]
    start = time.monotonic()
    loc('[data-action="diamond"]').click()
    loc(".wf-card").first.wait_for()
    print("First editor open ms", width, round((time.monotonic()-start)*1000), flush=True)
    assert requests["/static/workflow.js"] == 1
    assert loc(".wf-card").count() == 4
    assert loc(".wf-view.is-list").count() == int(small)
    if os.environ.get("WORKFLOW_SHOTS"):
        page.screenshot(path=os.path.join(os.environ["WORKFLOW_SHOTS"], str(width) + ".png"))
    check_width()
    pick("a")
    panel.get_by_label("汇总交付", exact=True).click()
    assert "环路" in loc(".wf-status").inner_text()
    panel.get_by_label("执行指令").fill("Implement fixture")
    dismiss()
    click("＋ 步骤")
    click("删除此步骤")
    dismiss()
    click("撤销")
    assert loc(".wf-card").count() == 5
    click("重做")
    if not small:
        grip = loc('.wf-card[data-key="a"] .wf-grip').bounding_box()
        page.mouse.move(grip["x"] + 5, grip["y"] + 5)
        page.mouse.down()
        page.mouse.move(grip["x"] + 14, grip["y"] + 20, steps=3)
        page.mouse.up()
        assert loc(".wf-plane svg>path").count() == 4
    for idx, key in enumerate("abcd"):
        pick(key)
        panel.get_by_label("选择 AI 会话").select_option(index=idx+1)
        check_width()
        dismiss()
    click("保存草稿")
    page.wait_for_function("document.querySelector('.wf-status').textContent.includes('已保存')")
    assert not send.called
    task = service.store.list_tasks("user")[0]
    assert task["steps"][0]["prompt"] == "Implement fixture"
    if not small:
        assert task["steps"][0]["x"] != 32
    loc(".wf-back").click()
    loc("#taskList").get_by_text("编辑工作流", exact=True).click()
    launch(True)
    loc('.wf-card[data-key="c"][data-state="review"]').wait_for()
    assert send.call_count == 3
    for key in "bc":
        pick(key)
        assert not panel.locator("img").count()
        note = panel.get_by_label("核对后填写结果摘要", exact=False)
        note.fill("verified " + key)
        if key == "b" and width == 1280:
            loc(".wf-view").evaluate("el=>el.scrollLeft=72")
            anchor = loc(".wf-view").evaluate("el=>el.scrollLeft")
            for i in range(20):
                with service.lock:
                    service.store.save_task(service.store.get_task("user", task["id"]))
                with page.expect_response("**/api/tasks/detail?*"):
                    page.evaluate("document.querySelector('#tasksModal').showTasks()")
            assert note.input_value() == "verified b"
            assert note.evaluate("el=>document.activeElement===el")
            assert loc(".wf-view").evaluate("el=>el.scrollLeft") == anchor
        click("确认完成")
        loc('.wf-card[data-key="%s"][data-state="done"]' % key).wait_for()
        dismiss()
    launch()
    loc('.wf-card[data-key="d"][data-state="approval"]').wait_for()
    pick("d")
    assert "verified b" in panel.inner_text() and "verified c" in panel.inner_text()
    assert send.call_count == 3
    click("批准此输入")
    loc('.wf-card[data-key="d"][data-state="pending"]').wait_for()
    dismiss()
    launch()
    loc('.wf-card[data-key="d"][data-state="done"]').wait_for()
    assert send.call_count == 4
    assert "verified b" in send.call_args[0][4] and "verified c" in send.call_args[0][4]
    assert "output %0" not in send.call_args[0][4]
    loc(".wf-back").click()
    loc("#taskList").get_by_text("复制为草稿", exact=True).click()
    loc(".wf-card").first.wait_for()
    assert loc(".wf-card").count() == 4 and loc(".wf-card").filter(has_text="待配置").count() == 4
    loc(".wf-back").click()
    send.side_effect = [dict(ok=False, unknown=True, error="lost receipt"),
                        dict(ok=True, outcome="idle", structured_reply=True, reply="recovered")]
    spec = dict(action="save_draft", title="Recovery", project="demo", parallel=1, nodes=[
        dict(key="r", label="Recover", node="local", target="%4", instance="fixture-4", prompt="fixture")])
    saved = service.execute("user", spec)
    service.execute("user", dict(action="start", id=saved["id"], revision=saved["revision"]))
    loc('#taskHome [data-action="refresh"]').click()
    loc('#taskList [data-state="unknown"]').first.click()
    loc('.wf-inspector').get_by_text("lost receipt", exact=True).first.wait_for()
    assert send.call_count == 5
    panel.get_by_label("已核对原会话", exact=False).check()
    panel.get_by_label("选择 AI 会话").select_option(index=6)
    click("交接到所选会话")
    loc('.wf-card[data-state="pending"]').wait_for()
    assert send.call_count == 5
    dismiss()
    launch()
    loc('.wf-card[data-key="r"][data-state="done"]').wait_for()
    assert send.call_count == 6 and send.call_args[0][3] == "%5"
    if width == 1280:
        benchmark(page)
    print("Workflow creation, review, join, copy and handoff OK", width, flush=True)


def poll_benchmark(page, service):
    # Measure foreground automatic refresh on a large, already running graph.
    nodes = [dict(key="s%02d" % i, label="Node %d" % i, prompt="fixture", node="local",
                  target="%%%d" % i, instance="fixture-%d" % i) for i in range(32)]
    edges = [{"from": a["key"], "to": b["key"]} for a in nodes[:8] for b in nodes[24:]]
    task = service.execute("user", dict(action="save_draft", project="P", title="progress",
                                       nodes=nodes, edges=edges))
    task["state"] = "running"
    service.store.save_task(task)
    start = time.monotonic()
    page.evaluate("id=>openTasks(id)", task["id"])
    page.locator(".wf-card").first.wait_for()
    cold = round((time.monotonic()-start)*1000)
    samples = []
    for i in range(20):
        task["steps"][i].update(state="done", runs=[dict(id=str(i), state="done", summary="ok",
                                                       start=time.time(), end=time.time())])
        start = time.monotonic()
        service.store.save_task(task)
        page.locator('.wf-card[data-key="s%02d"][data-state="done"]' % i).wait_for()
        samples.append(round((time.monotonic()-start)*1000))
    print("32 steps, 64 edges. Open ms", cold, "foreground update p95 ms", sorted(samples)[18], flush=True)
    assert sorted(samples)[18] <= 4000, samples


def benchmark(page):
    samples = page.evaluate("""async()=>{
      const root=document.querySelector('#workflow');
      const nodes=Array.from({length:32},(_,i)=>({key:'s'+i,label:'Node '+i}));
      const edges=[];
      for(let i=0;i<8;i++)for(let j=8;j<16;j++) edges.push({from:'s'+i,to:'s'+j,share:'summary'});
      const graph={nodes,edges};
      const config={editable:true,labels:{},scale:1,blocked:()=>false,selected:'s0'};
      const view=root.querySelector('.wf-view'), start=performance.now();
      const board=flowBoard(view,graph,config);
      view.offsetWidth;
      const cold=performance.now()-start, timings=[];
      for(let i=0;i<50;i++){
        await new Promise(requestAnimationFrame);
        const now=performance.now();
        nodes[0].label='Node '+i;
        board.update(nodes[0]);
        view.offsetWidth;
        timings.push(performance.now()-now);
      }
      return {layout_ms:cold, edit_p95:timings.sort((a,b)=>a-b)[47],edges:view.querySelectorAll('svg>path').length};
    }""")
    assert samples["edges"] == 64 and samples["edit_p95"] < 100, samples
    print("Workflow 32 steps", samples, flush=True)


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for width in ((1280,) if os.environ.get("WORKFLOW_POLL_SAMPLES") else (320, 390, 920, 1280)):
            page = browser.new_page(viewport={"width": width, "height": 780}, has_touch=width <= 860)
            exercise(page, scenario)
        browser.close()
