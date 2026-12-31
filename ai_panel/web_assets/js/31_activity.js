// Loaded with the overview. Queue receipts are scoped by node and pane.
// Older Hub events only have a local tmux ID, never use them for remote panes.
const queueLabels={pending:'排队中',dispatching:'投递中',unknown:'结果未知',review:'待核对',sent:'已发送',failed:'发送失败',cancelled:'已取消'};
const needsReview=st=>st==='unknown'||st==='review';
let remoteGitRead=false;
let activityRows=[], activityAt=0, activityError='', sessionUsage=null, usageAt=0, toolsKey='';
function resetActivity() {
  remoteGitRead=false; activityRows=[]; activityAt=0; activityError='';
  sessionUsage=null; usageAt=0; toolsKey='';
}
function renderSessionTool(force) {
  const p=currentPane();
  if (!p) return;
  const key=previewKey(p,'inspector');
  if (toolsKey!==key) { resetActivity(); toolsKey=key; }
  if (sessionTool==='events') {
    if (Date.now()-activityAt>=4000) fetchEvents();
    return drawActivity();
  }
  if (sessionTool==='queue') return renderQueueBox();
  if (!toolInfoCache && !viewReads.has('tool_info')) fetchToolInfo();
  if (harnessControls[p.tool] && Date.now()-usageAt>30000) {
    usageAt=Date.now();
    const q=new URLSearchParams({node:p.node_id,tool:p.tool,target:p.pane_id,cwd:p.cwd||''});
    readView('session_usage','/api/cli_status?'+q).then(data=>{
      if (!data?.ok || !sameView(p) || toolsKey!==key) return;
      sessionUsage=data;
      if (sessionToolVisible('overview')) drawRightOverview();
    });
  }
  if (p.node_id!=='local' && p.cwd && !gitSnapshot && !viewReads.has('git_status') && !p.stale && !remoteGitRead) {
    remoteGitRead=true;
    const q=new URLSearchParams({node:p.node_id,target:p.pane_id,cwd:p.cwd,mode:'summary'});
    const version=gitVersion;
    readView('git_status','/api/git_diff?'+q).then(data=>{
      if (sameView(p) && version===gitVersion) setGitSnapshot(data);
    });
  }
  drawHarnessDetails();
  drawRightOverview(force);
}
function openSessionView(tab) {
  if (isMobileUI()) { closeRightPanel(); if (rightPanelOpen) return; }
  if (tab!==activeTab) switchTab(tab);
}
async function fetchEvents(poll=false) {
  const p=currentPane();
  if (!p || detailHidden() || !sessionToolVisible('events')) return;
  if (poll && Date.now()-activityAt<4000) return;
  activityAt=Date.now();
  const q=new URLSearchParams({node:p.node_id,pane_id:p.pane_id,limit:60});
  const data=await readView('events','/api/events?'+q);
  if (!sameView(p) || !data) return;
  activityError=data.ok?'':'暂时无法读取动态，请刷新重试';
  // Delivery events can refer to remote panes with the same numeric ID.
  // Render these from the scoped queue below, with their actual receipt.
  if (data.ok) activityRows=(data.events||[]).filter(e=>!e.kind?.startsWith('queue') &&
    (!e.session || e.session===p.session) && (!e.pane_id || e.pane_id===p.pane_id));
  if (sessionToolVisible('events')) drawActivity();
}
function commandFailed(e) {
  return e.kind==='command' && !/^(send\(ok\)|(?:approve|cancel)\(.*?\): ok)/.test(e.message||'');
}
function activityTitle(e) {
  if (e.queue) return '消息 #'+e.id+' · '+queueLabels[e.new_status];
  if (e.kind==='command') {
    if (commandFailed(e)) return '操作失败';
    if (e.message?.startsWith('approve(')) return '已回复审批';
    if (e.message?.startsWith('cancel(')) return '已发送中断';
    return '已发送指令';
  }
  return STATE_LABEL[e.new_status] || ({created:'会话创建',renamed:'会话重命名',killed:'会话关闭'})[e.new_status] || e.new_status || e.kind;
}
function drawActivity() {
  const p=currentPane();
  if (!p || !sessionToolVisible('events')) return;
  const rows=activityRows.concat(currentQueue(p).map(i=>({queue:true,id:i.id,source:'发送队列',
    new_status:i.status,message:i.result||i.text,ts:i.sent_at||i.created_at})));
  if (p.stale || (p.status==='error' && activityRows[0]?.new_status!=='error')) {
    rows.push({new_status:'error',message:p.stale?'采集过期，已暂停发送':p.last_error,ts:p.status_since});
  }
  const errors=uxEl('onlyProblems').checked;
  const body=rows.sort((a,b)=>b.ts-a.ts).map(e=>{
    const fail=['error','failed','review','unknown'].includes(e.new_status) ||
      commandFailed(e);
    if (errors && !fail) return '';
    const when=e.ts?new Date(e.ts*1000):null;
    const time=when?.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})||'';
    return `<li class="activity-item${fail?' problem':''}">
      <div><strong>${esc(activityTitle(e))}</strong><time title="${esc(when?.toLocaleString()||'')}">${esc(time)}</time></div>
      <div class="ux-sub">${esc(e.source||'')} ${esc(String(e.message||'').slice(0,400))}</div>
      ${e.queue?'<button class="btn btn-sm" onclick="switchTab(\'queue\')">查看队列</button>':''}
    </li>`;
  }).join('');
  const steps=uxFacts?.key===previewKey(p,'facts') ? uxFacts.activity?.recent_tools?.slice(-6) : null;
  const recent=!errors && steps?.length ? `<div class="ux-record"><strong>最近工具调用</strong>
    <ol class="ux-steps">${steps.map(step=>'<li>'+esc(String(step))+'</li>').join('')}</ol></div>` : '';
  const note=p.node_id==='local'?'最近会话事件':'远端 · 本次连接的状态与队列记录';
  setHtmlIfChanged(uxEl('eventsBox'),`<div class="ux-sub">${esc(p.session)} · ${esc(note)}</div>
    <div class="ux-actions">
      <button class="btn btn-sm" onclick="openSessionView('tail')">查看终端</button>
      <button class="btn btn-sm" onclick="openSessionView('git_diff')">工作区改动</button>
    </div>${recent}${activityError?'<p class="problem">'+esc(activityError)+'</p>':''}
    ${body?'<ol class="activity-list">'+body+'</ol>':'<div class="rp-empty">'+(errors?'暂无异常':'暂无动态')+'</div>'}`);
}
function setQueueScope(scope) {
  queueScope=scope==='all'?'all':'current';
  renderQueueBox();
}
async function retryFailed(id, stamp) {
  const item=queueItemsAll.find(i=>i.id===id);
  if (!item || item.status!=='failed' || item.sent_at!==stamp) return fetchQueue();
  if (!confirm('确认重新发送 #'+id+' 到 '+item.node+' · '+(item.session||item.target)+'？')) return;
  const res=await apiCmd('send_queue_now',{id,retry_failed_at:stamp},'local');
  if (res?.ok) toast('已重新发送 #'+id);
  await fetchQueue();
  fetchPanes();
}
function queueCard(i) {
  const id=Number(i.id), st=i.status, p=currentPane();
  const when=i.sent_at||i.created_at;
  const local=p && i.node===p.node_id && i.target===p.pane_id;
  const review=needsReview(st), failed=st==='failed';
  let actions='';
  if (st==='pending') {
    actions=`<button class="btn btn-sm" onclick="openEditQueueModal(${id})">编辑</button>
      <button class="btn btn-sm" onclick="sendQueueNow(${id})">立即发送</button>
      <button class="btn btn-sm btn-danger" onclick="dropQueue(${id})">取消</button>`;
  } else if (review || failed) {
    if (local) actions+='<button class="btn btn-sm" onclick="openSessionView(\'tail\')">去终端核对</button>';
    if (failed && i.sent_at) actions+=`<button class="btn btn-sm" onclick="retryFailed(${id},${Number(i.sent_at)})">重试</button>`;
    actions+=`<button class="btn btn-sm" onclick="dropQueue(${id})">${review?'已核对，移入历史':'忽略'}</button>`;
  }
  return `<div class="queue-card">
    <div class="ux-sub">#${id} · ${esc([i.node,i.session||i.target,i.tool].filter(Boolean).join(' · '))}
      ${when?esc(new Date(when*1000).toLocaleString()):''}</div>
    <strong class="${failed||review?'problem':''}">${esc(queueLabels[st]||st)}</strong>
    <div class="queue-text">${esc(i.text)}</div>
    <div class="ux-sub">${esc(i.result||'')}${review?' 请先核对原终端，避免重复发送。':''}</div>
    <div class="ux-actions">${actions}</div></div>`;
}
function renderQueueBox() {
  const all=queueScope==='all', box=uxEl('queueBox');
  if (box._items===queueItemsAll && box._all===all && box._key===selectedKey && box.childElementCount) return;
  box._items=queueItemsAll; box._all=all; box._key=selectedKey;
  const items=all?queueItemsAll:currentQueue(currentPane());
  const history=items.filter(i=>['sent','cancelled'].includes(i.status));
  const active=items.filter(i=>!['sent','cancelled'].includes(i.status));
  const open=box.querySelector('details')?.open;
  const html=`<div class="ux-actions">
    <button class="btn btn-sm" aria-pressed="${!all}" onclick="setQueueScope('current')">当前会话</button>
    <button class="btn btn-sm" aria-pressed="${all}" onclick="setQueueScope('all')">全部会话</button>
  </div>${active.map(queueCard).join('')||'<div class="rp-empty">暂无待处理消息</div>'}
  <details><summary>发送历史 · ${history.length}</summary>
    ${all && history.length?'<button class="btn btn-sm" onclick="clearQueueHistory()">清空全部会话历史</button>':''}
    ${history.map(queueCard).join('')||'<div class="rp-empty">暂无发送历史</div>'}
  </details>`;
  if (setHtmlIfChanged(box,html) && open) box.querySelector('details').open=true;
}
