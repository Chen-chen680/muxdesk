// Task definitions are drafts until the operator starts them. Keep stale buttons versioned.
function startTasks() {
  const modal = document.getElementById('tasksModal');
  const form = document.getElementById('taskForm');
  const steps = document.getElementById('taskSteps');
  const list = document.getElementById('taskList');
  const project = document.getElementById('taskProject');
  const blocked = document.getElementById('taskBlocked');
  const note = document.getElementById('taskNote');
  const metrics = document.getElementById('taskMetrics');
  const archive = document.getElementById('taskArchived');
  const labels = {draft:'草稿', running:'执行中', paused:'已暂停', done:'完成', archived:'已归档',
    pending:'待执行', approval:'待批准', waiting_input:'会话等待输入', offline:'会话失联',
    failed:'失败', unknown:'结果未知'};
  closeModals();
  modal.classList.add('open');
  if (modal.refreshTasks) { modal.refreshTasks(); return; }
  const element = (parent, tag, text, cls) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    parent.appendChild(el);
    return el;
  };
  function targets(parent) {
    const sel = element(parent, 'select', undefined, 'input');
    sel.required = true;
    element(sel, 'option', '选择 AI 会话').value = '';
    const ready = p => p.status === 'idle' || p.status === 'done';
    const candidates = [...allSessionPanes].sort((a,b) => Number(ready(b)) - Number(ready(a)));
    for (const p of candidates) {
      if (!p.instance || !p.tracked || p.can_deliver === false || p.stale || p.status === 'exited' ||
          !['claude','codex','agy','agent'].includes(p.tool)) continue;
      const opt = element(sel, 'option', p.node_id + ' / ' + p.session + ' ' + p.pane_id + ' · ' + p.tool + (ready(p) ? ' · 空闲' : ' · 忙碌'));
      opt.value = JSON.stringify({node:p.node_id,target:p.pane_id,instance:p.instance});
    }
    return sel;
  }
  function addStep(spec) {
    if (steps.childElementCount >= 32) return;
    const box = element(steps, 'fieldset');
    const n = steps.childElementCount;
    element(box, 'legend', '第 ' + n + ' 步');
    targets(box);
    const prompt = element(box, 'textarea', undefined, 'input');
    prompt.placeholder = '输入本步指令';
    prompt.maxLength = 12000;
    prompt.required = true;
    const after = element(box, 'input', undefined, 'input');
    after.placeholder = '依赖的步骤编号，用逗号分隔，留空可并行';
    after.value = n > 1 ? String(n-1) : '';
    after.disabled = n === 1;
    const gate = element(box, 'label', '执行前人工批准 ');
    const approval = element(gate, 'input');
    approval.type = 'checkbox';
    if (spec && spec.after) {
      prompt.value = spec.prompt;
      after.value = spec.after.join(', ');
      approval.checked = !!(spec.gate || spec.approved_by);
    }
  }
  const needsReview = s => ['approval','offline','unknown','failed','waiting_input'].includes(s.state);
  let sequence = 0, timer, tasks = [], noteSeq = 0;
  function draw() {
    const rows = tasks.filter(t => (archive.checked || t.state !== 'archived') &&
      (!project.value || t.project === project.value) && (!blocked.checked || t.steps.some(needsReview)));
    list.replaceChildren();
    const summary = document.getElementById('taskSummary');
    summary.replaceChildren();
    const all = rows.flatMap(t=>t.steps);
    for (const [label, n] of [['任务', rows.length], ['执行中', all.filter(s=>s.state==='running').length],
      ['待处理', all.filter(needsReview).length], ['已完成步骤',all.filter(s=>s.state==='done').length]]) {
      const stat = element(summary,'div');
      element(stat,'strong',n);
      element(stat,'span',label);
    }
    if (!rows.length) element(list,'p','当前没有匹配的任务');
    for (const t of rows) render(t);
  }
  async function showMetrics() {
    if (!metrics.open) return;
    const box = document.getElementById('taskMetricsBody');
    try {
      const res = await apiGet('/api/metrics');
      if (!res?.ok) throw new Error();
      box.replaceChildren();
      const m = res.latest;
      element(box,'p','运行 ' + Math.floor(res.uptime_sec / 60) + ' 分钟 · 最近一次采集 ' +
        (m.captured || 0) + ' 个窗格 · ' + (m.commands || 0) + ' 次命令 · 失败 ' + (m.failures || 0) + ' 次');
      const table = element(box,'table');
      const header = element(table,'tr');
      for (const col of ['环节','样本','P50 (ms)','P95 (ms)','P99 (ms)']) element(header,'th',col);
      const names = {poll:'完整轮询', focused_poll:'当前会话轮询', capture:'终端采集'};
      for (const [key, row] of Object.entries(res.timings)) {
        const tr = element(table,'tr');
        for (const v of [names[key] || key, row.samples, row.p50_ms, row.p95_ms, row.p99_ms]) element(tr,'td',v);
      }
      const rows = viewTimingRows();
      if (rows.length) {
        const ui = element(table,'tbody');
        element(element(ui,'tr'),'th','本页会话切换 · 每项最近 100 次 · 仅本机').colSpan = 5;
        for (const row of rows) {
          const tr = element(ui,'tr');
          for (const value of row) element(tr,'td',value);
        }
      }
    } catch (_) { box.textContent = '暂时无法读取指标，请刷新。'; }
  }
  function template(specs, name, parallel) {
    if ((form.elements.title.value || Array.from(steps.querySelectorAll('textarea,select')).some(e=>e.value)) &&
        !confirm('使用模板替换未保存的步骤和任务名称？')) return;
    form.elements.title.value = name;
    if (project.value) form.elements.project.value = project.value;
    form.elements.parallel.value = String(parallel);
    steps.replaceChildren();
    for (const spec of specs) addStep(spec);
    const panel = document.getElementById('taskNew');
    panel.open = true;
    panel.scrollIntoView({block:'nearest'});
  }
  async function preview(t) {
    const seq = ++noteSeq;
    if (!note.hidden && !confirm('用最新任务信息覆盖当前交接草稿？')) return;
    try {
      const data = await apiGet('/api/tasks/handoff?id=' + encodeURIComponent(t.id) + '&revision=' + t.revision);
      if (seq !== noteSeq || !modal.classList.contains('open')) return;
      if (!data?.ok) { toast('任务已变化，请刷新后重新生成', true); return; }
      note.querySelector('textarea').value = data.note;
      note.hidden = false;
      note.scrollIntoView({block:'nearest'});
    } catch (_) { toast('无法读取交接信息',true); }
  }
  async function refresh() {
    clearTimeout(timer);
    const seq = ++sequence;
    try {
      const res = await apiGet('/api/tasks');
      if (seq !== sequence || !res || !res.ok) return;
      tasks = res.tasks;
      const selected = project.value;
      const names = [...new Set(tasks.map(t=>t.project))].sort();
      project.replaceChildren(new Option('全部项目',''), ...names.map(name=>new Option(name,name)));
      if (names.includes(selected)) project.value = selected;
      draw();
      showMetrics();
      if (modal.classList.contains('open') && tasks.some(t => t.steps.some(s => s.state === 'running'))) {
        timer = setTimeout(refresh, 3000);
      }
    } catch (e) { toast('无法读取任务，请刷新',true); }
  }
  async function post(data) {
    try {
      const res = await fetch('/api/tasks',{method:'POST',
        headers:{'Content-Type':'application/json','X-Requested-With':'ai-panel'},body:JSON.stringify(data)});
      const body = await res.json();
      if (!body.ok) { toast(body.error || '任务操作失败',true); return false; }
      await refresh();
      return true;
    } catch (e) { toast('未收到回执，请先刷新核对',true); return false; }
  }
  function render(t) {
    const card = element(list,'section');
    const completed = t.steps.filter(s => s.state === 'done').length;
    element(card,'h4', t.project + ' / ' + t.title + ' · ' + labels[t.state] + ' ' + completed + '/' + t.steps.length);
    const progress = element(card,'progress');
    progress.max = t.steps.length;
    progress.value = completed;
    function action(parent,label,action,step,extra) {
      const button = element(parent,'button',label,'btn btn-sm');
      button.onclick = async () => {
        const input = extra ? extra() : {};
        if (!input) return;
        button.disabled = true;
        await post({id:t.id,revision:t.revision,action,step,...input});
        button.disabled = false;
      };
    }
    const flow = element(card,'div',undefined,'task-flow');
    const stages = new Map();
    for (const s of t.steps) {
      const col = 1 + Math.max(0,...s.after.map(id=>stages.get(id)));
      stages.set(s.id,col);
      const step = element(flow,'button','#' + s.id + ' ' + labels[s.state],'btn btn-sm');
      step.style.gridColumn = String(col);
      step.dataset.state = s.state;
      step.title = s.after.length ? '依赖 ' + s.after.join(', ') : '无前置依赖';
      step.onclick = () => {
        const detail = card.querySelector('[data-step="' + s.id + '"] details');
        detail.open = true;
        detail.scrollIntoView({block:'nearest'});
      };
    }
    element(card,'button','生成交接草稿','btn btn-sm').onclick = () => preview(t);
    element(card,'button','复用步骤','btn btn-sm').onclick = () => template(t.steps,t.title,t.parallel);
    if (['draft','paused'].includes(t.state)) action(card,'启动 / 继续','start');
    if (t.state === 'running') action(card,'暂停后续步骤','pause');
    else if (t.state !== 'archived') action(card,'归档','archive');
    for (const s of t.steps) {
      const row = element(card,'div');
      row.dataset.step = s.id;
      const deps = s.after.length ? ' ← ' + s.after.join(', ') : '';
      element(row,'p','#' + s.id + deps + ' · ' + s.node + ' / ' + s.session + ' ' + s.target +
        ' · ' + labels[s.state] + (s.gate ? ' · 需批准' : ''));
      const details = element(row,'details');
      element(details,'summary', s.prompt.slice(0,70) + ' · ' + s.runs.length + ' 次执行');
      element(details,'pre',s.prompt).style.whiteSpace='pre-wrap';
      for (const r of s.runs) {
        element(details,'p',r.node + ' / ' + r.session + ' ' + r.target + ' · ' + labels[r.state] +
          ' · ' + new Date(r.start*1000).toLocaleString() + ' · ' + r.id.slice(0,8));
        element(details,'pre',r.summary || '').style.whiteSpace='pre-wrap';
      }
      if (s.summary) element(row,'p',s.summary + ' ' + (s.artifact || ''));
      const record = () => {
        const summary = prompt('填写核对后的结果摘要', s.summary || '');
        return summary ? {summary,artifact:prompt('产物位置（可选）', s.artifact || '') || ''} : null;
      };
      if (s.state === 'done' && t.state !== 'archived') action(row,'记录产物','record',s.id,record);
      if (t.state !== 'paused') continue;
      if (s.state === 'approval') action(row,'批准本步','approve',s.id);
      if (!['waiting_input','failed','offline','unknown'].includes(s.state)) continue;
      element(row,'p','请先在会话中处理审批或核对结果。重试或交接后，点击继续才会再次发送。');
      action(row,'确认完成','confirm',s.id,record);
      const checked = () => confirm('已确认上次执行不会继续，允许再次发送本步指令？');
      action(row,'准备重试','retry',s.id,()=>checked() ? {checked:true} : null);
      const select = targets(row);
      action(row,'交接','handoff',s.id,()=>select.value && checked() ? {checked:true,...JSON.parse(select.value)} : null);
    }
    element(card,'hr');
  }
  modal.refreshTasks = refresh;
  archive.onchange = blocked.onchange = project.onchange = draw;
  metrics.ontoggle = showMetrics;
  modal.querySelector('[data-action="copy-note"]').onclick = () => copyText(note.querySelector('textarea').value);
  modal.querySelector('[data-action="close-note"]').onclick = () => {
    noteSeq++;
    note.querySelector('textarea').value = '';
    note.hidden = true;
  };
  modal.querySelector('[data-action="template"]').onclick = () => template([
    {after:[],prompt:'实现需求，并记录变更文件和验证方法。'},
    {after:[1],prompt:'执行回归测试，记录测试结果和未覆盖场景。'},
    {after:[1],prompt:'独立审查变更，列出风险和建议。'},
    {after:[2,3],gate:true,prompt:'核对测试和审查结果，汇总交付清单。'}
  ], '开发与验证', 2);
  modal.querySelector('[data-action="refresh"]').onclick = refresh;
  modal.querySelector('[data-action="add"]').onclick = () => addStep();
  modal.querySelector('[data-action="remove"]').onclick = () => {
    if (steps.childElementCount > 1) steps.lastElementChild.remove();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    const data = {action:'create',project:form.elements.project.value,title:form.elements.title.value,
      parallel:Number(form.elements.parallel.value),steps:Array.from(steps.children, box=>{
        const after = box.querySelector('input').value.trim();
        return {...JSON.parse(box.querySelector('select').value),prompt:box.querySelector('textarea').value,
          gate:box.querySelector('[type="checkbox"]').checked,after:after ? after.split(/[,，\s]+/).map(Number) : []};
      })};
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    if (await post(data)) {
      project.value = form.elements.project.value.trim(); blocked.checked = false; draw();
      form.reset(); steps.replaceChildren(); addStep();
      document.getElementById('taskNew').open = false;
    }
    submit.disabled = false;
  };
  addStep();
  refresh();
}
