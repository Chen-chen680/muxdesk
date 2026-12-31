// Secondary tools share the workspace drawer. Keep the main view (and its
// live transcript, search and draft) mounted while inspecting the session.
let sessionTool='overview', gitSnapshot=null, gitTimer, gitWatch='', gitVersion=0;
function sessionToolVisible(name) {
  return rightPanelOpen && rightPanelTab==='overview' && sessionTool===name;
}
function syncSessionTools() {
  const visible=rightPanelOpen && rightPanelTab==='overview';
  uxEl('sessionTools').hidden=!visible;
  uxEl('navTools').setAttribute('aria-expanded',String(visible));
  uxEl('navPrompts').setAttribute('aria-expanded',String(rightPanelOpen && rightPanelTab==='prompts'));
  for (const btn of document.querySelectorAll('[data-session-tool]')) {
    btn.setAttribute('aria-pressed',String(btn.dataset.sessionTool===sessionTool));
  }
  uxEl('sessionOverview').hidden=sessionTool!=='overview';
  uxEl('sessionActivity').hidden=sessionTool!=='events';
  uxEl('queueBox').hidden=sessionTool!=='queue';
}
function toggleSessionTools() {
  if (rightPanelOpen && rightPanelTab==='overview') return closeRightPanel();
  showSessionTool('overview');
}
function showSessionTool(name) {
  openRightPanel('overview',name);
  if (name==='queue') fetchQueue();
}
function resetSessionTools() {
  queueScope='current';
  for (const id of ['eventsBox','queueBox','toolInfoBox','rpOverviewBody']) setHtmlIfChanged(uxEl(id),'');
  uxEl('toolInfoBox')._renderedInfo=null;
  uxEl('harnessDetails').open=false;
  uxEl('harnessDetails').hidden=true;
  uxEl('onlyProblems').checked=false;
  if (typeof resetActivity==='function') resetActivity();
  gitWatch='';
  setGitSnapshot(null);
}
function clearDiffMarks() {
  for (const mark of uxEl('gitDiffBox').querySelectorAll('mark.tfind')) {
    const parent=mark.parentNode;
    mark.replaceWith(mark.textContent);
    parent.normalize();
  }
}
function currentQueue(p) {
  return p ? queueItemsAll.filter(i=>i.node===p.node_id && i.target===p.pane_id) : [];
}
function updateComposerQueuePill() {
  const p=currentPane(), items=currentQueue(p);
  const pill=uxEl('composerQueuePill');
  const review=items.filter(i=>['review','unknown'].includes(i.status)).length;
  const failed=items.filter(i=>i.status==='failed').length;
  const pending=items.filter(i=>['pending','dispatching'].includes(i.status)).length;
  const label=review?'待核对 '+review:failed?'发送失败 '+failed:pending?'排队 '+pending:'';
  if (pill.textContent!==label) {
    pill.textContent=label;
    if (isMobileUI()) uxEl('sendText').placeholder=label?'输入…':'输入指令，回车换行';
    pill.style.display=label?'inline-flex':'none';
    pill.classList.toggle('problem',!!(review||failed));
    pill.title=review?'请先核对终端，避免重复发送':failed?'查看失败原因与重试选项':'管理本会话的队列';
  }
  const warn=!!(review||failed||p?.stale||p?.status==='error');
  document.querySelectorAll('.nav-tools,[data-session-tool="events"]').forEach(b=>b.classList.toggle('attention',warn));
  document.querySelector('[data-session-tool="queue"]').classList.toggle('attention',!!(review||failed));
}
function setGitSnapshot(data) {
  ++gitVersion;
  gitSnapshot=data?.ok && data.is_git ? data : null;
  const count=gitSnapshot?.changed_count ?? gitSnapshot?.counts?.total ?? gitSnapshot?.files?.length ?? 0;
  gitSnapshot=gitSnapshot && {branch:data.branch,count};
  for (const badge of document.querySelectorAll('.change-count')) {
    badge.hidden=!count;
    badge.textContent=count>99?'99+':String(count);
    badge.title='工作目录有 '+count+' 个文件改动';
  }
  if (sessionToolVisible('overview') && typeof drawRightOverview==='function') drawRightOverview();
}
function updateSessionNav(p) {
  updateComposerQueuePill();
  const key=previewKey(p,'git')+':'+p.status;
  if (key===gitWatch) return;
  gitWatch=key;
  clearTimeout(gitTimer);
  const version=++gitVersion;
  // Only request status after selection or a status transition, never on each
  // output tick. Older remote agents can only return a full diff.
  if (!p.cwd || p.stale || p.node_id!=='local') return;
  gitTimer=setTimeout(async()=>{
    if (version!==gitVersion || !sameView(p) || detailHidden() || activeTab==='git_diff') return;
    const q=new URLSearchParams({node:p.node_id,target:p.pane_id,cwd:p.cwd,mode:'summary'});
    const data=await readView('git_status','/api/git_diff?'+q);
    if (sameView(p) && version===gitVersion) setGitSnapshot(data);
  },600);
}
