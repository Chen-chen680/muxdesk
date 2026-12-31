// Task definitions are drafts until the operator starts them. Keep stale buttons versioned.
function startTasks(id, step) {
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
    failed:'失败', unknown:'结果未知', review:'结果待核对', input_blocked:'输入待补充'};
  closeModals();
  modal.classList.add('open');
  if (modal.showTasks) { modal.showTasks(id, step); return; }
  let editor, mode='full', opening=0;
  const home=uxEl('taskHome'), root=uxEl('workflow');
  async function openFlow(options) {
    const request=++opening;
    if (editor && !editor.leave()) return;
    if (typeof createWorkflow!=='function' && !await loadFeature('workflow')) return;
    if (!modal.classList.contains('open') || request!==opening) return;
    clearTimeout(timer);
    sequence++;
    editor?.destroy();
    home.hidden=true;
    root.hidden=false;
    editor=createWorkflow(root,labels,options,()=>{
      editor.destroy();
      editor=null;
      root.hidden=true;
      home.hidden=false;
      refresh();
    });
  }
  modal.showTasks=(taskId, idx)=>{
    if (taskId) return openFlow({id:taskId, step:idx});
    if (editor) editor.resume();
    else refresh();
  };
  modal.querySelector('[data-action=workflow]').onclick=()=>openFlow({project:project.value});
  modal.querySelector('[data-action=diamond]').onclick=()=>openFlow({project:project.value,template:true});
  new MutationObserver(()=>{
    if (!modal.classList.contains('open')) {
      clearTimeout(timer);
      editor?.suspend();
    }
  }).observe(modal,{attributes:true,attributeFilter:['class']});
  document.addEventListener('visibilitychange',()=>{
    if (!modal.classList.contains('open')) return;
    if (!document.hidden) modal.showTasks();
    else { clearTimeout(timer); editor?.suspend(); }
  });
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
  const needsReview = s => ['approval','offline','unknown','failed','waiting_input','review','input_blocked'].includes(s.state);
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
      const names = {poll:'完整轮询', focused_poll:'当前会话轮询', capture:'终端采集',workflow_ready:'工作流就绪到派发',workflow_join:'分支汇合等待',workflow_unknown:'结果未知',workflow_retry:'重试',workflow_done:'步骤完成',
        workflow_blocked_pane:'会话占用',workflow_blocked_directory:'目录占用',workflow_blocked_slot:'等待并发槽位',
        workflow_input_blocked:'输入待补充',workflow_approval:'待批准',workflow_review:'待核对',workflow_offline:'会话离线',
        workflow_failed:'步骤失败',workflow_waiting_input:'等待输入'};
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
      const res = await apiGet('/api/tasks?view=summary');
      if (seq !== sequence || !res || !res.ok) return;
      const same=tasks.length===res.tasks.length && tasks.every((t,i)=>t.id===res.tasks[i].id&&t.revision===res.tasks[i].revision);
      tasks = res.tasks;
      mode=res.mode||'full';
      modal.querySelector('.task-create').hidden=mode==='read';
      const selected = project.value;
      const names = [...new Set(tasks.map(t=>t.project))].sort();
      project.replaceChildren(new Option('全部项目',''), ...names.map(name=>new Option(name,name)));
      if (names.includes(selected)) project.value = selected;
      if (!same || !list.childNodes.length) draw();
      showMetrics();
      if (modal.classList.contains('open') && !editor && !document.hidden && tasks.some(t => t.state==='running' || t.steps.some(s => s.state === 'running'))) {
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
    const bar=element(card,'div',undefined,'ux-actions');
    const blocked=t.steps.filter(needsReview);
    const label=t.workflow && t.state==='draft' && mode!=='read'?'编辑工作流':'查看工作流';
    uxBtn(bar, label, ()=>openFlow({id:t.id}),'btn-sm btn-primary');
    if (mode!=='read') uxBtn(bar, '复制为草稿', ()=>openFlow({id:t.id,copy:true}),'btn-sm');
    uxBtn(bar, '生成交接草稿', ()=>preview(t),'btn-sm');
    if (!t.workflow) uxBtn(bar, '复用步骤', async()=>{
      const data=await apiGet('/api/tasks/detail?id='+encodeURIComponent(t.id));
      if (data?.ok) template(data.task.steps,t.title,t.parallel);
    },'btn-sm');
    if (blocked.length) {
      const group=element(card,'div',undefined,'ux-actions');
      for (const s of blocked) {
        const b=uxBtn(group,(s.label||'#'+s.id)+' · '+labels[s.state],()=>openFlow({id:t.id,step:s.id}),'btn-sm');
        b.dataset.state=s.state;
      }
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
  modal.showTasks(id,step);
}
