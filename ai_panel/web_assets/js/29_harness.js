let commandPane;
function showCommandList(defaultTab){
  const p=currentPane(); if(!p)return;
  commandPane = {...p};
  if (defaultTab === 'commands' || defaultTab === 'skills') activeSkillTab = defaultTab;
  document.getElementById('skillsTitle').textContent=`${harnessControls[p.tool]?.name || p.tool} · 命令与 Skills`;
  document.getElementById('skillSearch').value='';
  activeSkillCat = 'all';
  document.querySelectorAll('#skCatBar .qchip').forEach(el=>el.classList.toggle('active',el.dataset.skcat==='all'));
  document.getElementById('skTabCmd').classList.toggle('btn-active', activeSkillTab==='commands');
  document.getElementById('skTabSk').classList.toggle('btn-active', activeSkillTab==='skills');
  const cb = document.getElementById('skCatBar');
  if (cb) cb.style.display = activeSkillTab === 'commands' ? 'flex' : 'none';
  document.getElementById('skillsModal').classList.add('open');
  renderSkillsModal();
  if (!skillCache.commands.length) fetchSkillsForCurrent();
}
function switchSkillTab(tab){
  activeSkillTab=tab;
  document.getElementById('skTabCmd').classList.toggle('btn-active',tab==='commands');
  document.getElementById('skTabSk').classList.toggle('btn-active',tab==='skills');
  const cb = document.getElementById('skCatBar');
  if (cb) cb.style.display = tab === 'commands' ? 'flex' : 'none';
  renderSkillsModal();
}
function setSkillCat(cat) {
  activeSkillCat = cat || 'all';
  document.querySelectorAll('#skCatBar .qchip').forEach(el => el.classList.toggle('active', el.dataset.skcat === activeSkillCat));
  renderSkillsModal();
}
function openNativeSkillsOrHelp() {
  const cmd = activeSkillTab === 'skills' ? '/skills' : '/help';
  closeModals();
  openNativeSlashInTerm(cmd);
}
function renderSkillsModal(){
  const q=document.getElementById('skillSearch').value.trim().toLowerCase(), box=document.getElementById('skillsBody');
  let list=activeSkillTab==='commands'?skillCache.commands:skillCache.skills;
  if (activeSkillTab === 'commands' && activeSkillCat !== 'all') {
    list = list.filter(it => (it.cat || 'workflow') === activeSkillCat);
  }
  const f=q?list.filter(it=>((it.cmd||it.invoke||'')+' '+(it.usage||'')+' '+(it.desc||'')).toLowerCase().includes(q)):list;
  box.replaceChildren();
  if (!commandPane || !sameView(commandPane)) return uxAdd(box,'div','会话已切换，请重新打开','empty');
  if (!f.length) return uxAdd(box,'div', q ? '无匹配结果' : '当前会话没有可用条目','empty');
  for (const it of f) {
    const inv=it.cmd || it.invoke;
    if (!inv) continue;
    const row=uxAdd(box,'div','','skill-row');
    const content=uxAdd(row,'div','','skill-main');
    const head=uxAdd(content,'div');
    uxAdd(head,'span',inv,'skill-name');
    if (it.usage) uxAdd(head,'span',it.usage,'sk-usage');
    if (it.cmd) head.insertAdjacentHTML('beforeend',_skModeBadge(it.mode,inv));
    if (it.source) uxAdd(head,'span',it.source,'tool-tag');
    const side=isBtwCmd(inv);
    uxAdd(content,'div',it.desc || it.name || '','skill-desc');
    const actions=uxAdd(row,'div','','row');
    const owner=commandPane;
    uxBtn(actions,'填入',()=>{
      if (!sameView(owner)) return;
      closeModals();
      insertCommand(inv+' ');
    },'btn-sm');
    const label=side ? '提问' : it.mode==='web' ? '打开' : it.mode==='term' ? '交互' : '发送';
    uxBtn(actions,label,()=>{
      if (sameView(owner)) runHarnessCommand(inv);
    },'btn-sm btn-primary');
  }
}

// Mirror only the currently selected pane. Opening/closing the dialog never
// confirms a choice, interrupts a turn or injects a speculative key.
async function showNativeControl(pane, command) {
  const p={...pane};
  if (!sameView(p) || viewIsLocked(p)) return;
  if (command && !/^\/[a-z0-9_-]+$/i.test(command)) return toast('请选择有效的原生命令',true);
  const waiting = p.status === 'waiting_input';
  closeModelPop();
  closeModals();
  closeAc();
  const title = harnessControls[p.tool]?.name || p.tool;
  const body = uxDialog(title+' · '+(waiting || !command ? '当前交互' : command));
  const header = uxAdd(body,'div','','harness-actions');
  const note = uxAdd(header,'span',p.session+' · '+p.node_id);
  const active = () => header.isConnected && uxEl('uxDialog').classList.contains('open') && sameView(p);
  const panel = uxAdd(body,'pre','','native-output');
  panel.tabIndex = 0;
  const choices = uxAdd(body,'div','','native-options');
  const controls = uxAdd(body,'div','','harness-actions native-keys');
  const hint = uxAdd(body,'div','读取中…','native-hint');
  hint.setAttribute('role','status');
  let busy=false, last=null, timer=0, seq=0;
  const lock = value => {
    busy=value;
    controls.querySelectorAll('button').forEach(b=>b.disabled=value);
    choices.querySelectorAll('button').forEach(b=>b.disabled=value);
  };
  const url=`/api/tail?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&lines=48`;
  async function read() {
    const data=await apiGet(url);
    if (!data?.ok) throw new Error(data?.error || '读取失败');
    return data.text || '';
  }
  function draw(text) {
    if (last===text) return;
    const follow=last===null || panel.scrollHeight-panel.scrollTop-panel.clientHeight<8;
    last=text;
    panel.textContent=text || '暂无输出';
    if (follow) panel.scrollTop=panel.scrollHeight;
    choices.replaceChildren();
    const prompt=parseInteractivePromptClient(text);
    if (!prompt?.options?.length || prompt.kind==='ack' || prompt.multi || prompt.cursor_idx<0) return;
    // Navigate only. Confirmation stays a separate, explicit action.
    prompt.options.forEach((option,i)=>{
      if (option.key || !option.label) return;
      const delta=i-prompt.cursor_idx;
      const btn=uxBtn(choices,option.label,()=>{
        if (delta) press(Array(Math.abs(delta)).fill(delta>0?'down':'up'));
      },'native-choice');
      btn.setAttribute('aria-pressed', String(!delta));
    });
  }
  async function refresh(remaining=0) {
    clearTimeout(timer);
    if (!active() || busy || document.hidden) return;
    const n=++seq;
    try {
      const text=await read();
      if (!active() || n!==seq) return;
      draw(text);
      hint.textContent='点选定位，确认后生效。收起面板会保留原生菜单。';
      if (remaining) timer=setTimeout(()=>refresh(remaining-1),remaining>2?480:1100);
    } catch (e) {
      if (active() && n===seq) hint.textContent='读取失败，请刷新。';
    }
  }
  async function press(keys) {
    if (busy || !active() || viewIsLocked(p) || ipBusy) return;
    clearTimeout(timer);
    seq++;
    lock(true);
    try {
      const fresh=await read();
      if (!active()) return;
      if (fresh!==last) {
        draw(fresh);
        hint.textContent='菜单已变化，请核对后重新操作。';
        return;
      }
      await sendKeySeq(keys,p.remote_key,active);
    } catch (_) {
      if (active()) hint.textContent='未能确认按键结果，请刷新。';
      return;
    } finally { lock(false); }
    if (active()) timer=setTimeout(()=>refresh(2),160);
  }
  uxBtn(header,'刷新',()=>refresh());
  uxBtn(header,'转到终端',()=>{
    if (!active()) return;
    uxClose(); switchTab('tail',true); toggleKeypad(true);
  });
  for (const [label,key] of [['↑','up'],['↓','down'],['←','left'],['→','right'],['Tab','tab'],['空格','space'],['Esc','esc'],['确认','enter']]) {
    const b=uxBtn(controls,label,()=>press([key]),key==='enter'?'btn-primary':'');
    b.setAttribute('aria-label',label+' · '+key);
  }
  if (command && !waiting) {
    lock(true);
    const result=await apiCmd('send',{target:p.pane_id,instance:p.instance,text:command,queue:false,mode:'direct'},p.node_id,true).catch(()=>null);
    if (!active()) return;
    if (!result?.ok) {
      hint.textContent=result?.error || '原生命令状态未知，请先核对终端，避免重复发送。';
      return;
    }
    lock(false);
  } else if (waiting) {
    note.textContent+=' · 已有待处理交互，未发送新命令';
  }
  await refresh(5);
}
