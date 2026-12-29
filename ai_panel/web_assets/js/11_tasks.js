// Task definitions are drafts until the operator starts them. Keep stale buttons versioned.
function startTasks() {
  const modal = document.getElementById('tasksModal');
  const form = document.getElementById('taskForm');
  const steps = document.getElementById('taskSteps');
  const list = document.getElementById('taskList');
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
    for (const p of allSessionPanes) {
      if (!p.instance || !p.tracked || p.stale || p.status === 'exited' ||
          !['claude','codex','agy','agent'].includes(p.tool)) continue;
      const opt = element(sel, 'option', p.node_id + ' / ' + p.session + ' ' + p.pane_id);
      opt.value = JSON.stringify({node:p.node_id,target:p.pane_id,instance:p.instance});
    }
    return sel;
  }
  function addStep() {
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
    element(gate, 'input').type = 'checkbox';
  }
  let sequence = 0, timer;
  async function refresh() {
    clearTimeout(timer);
    const seq = ++sequence;
    try {
      const res = await apiGet('/api/tasks');
      if (seq !== sequence || !res || !res.ok) return;
      list.replaceChildren();
      const tasks = res.tasks.filter(t => archive.checked || t.state !== 'archived');
      if (!tasks.length) element(list,'p','暂无任务');
      for (const t of tasks) render(t);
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
    if (['draft','paused'].includes(t.state)) action(card,'启动 / 继续','start');
    if (t.state === 'running') action(card,'暂停后续步骤','pause');
    else if (t.state !== 'archived') action(card,'归档','archive');
    for (const s of t.steps) {
      const row = element(card,'div');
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
  archive.onchange = refresh;
  modal.querySelector('[data-action="refresh"]').onclick = refresh;
  modal.querySelector('[data-action="add"]').onclick = addStep;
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
      form.reset(); steps.replaceChildren(); addStep();
      document.getElementById('taskNew').open = false;
    }
    submit.disabled = false;
  };
  addStep();
  refresh();
}
