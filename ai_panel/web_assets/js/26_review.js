// Every approval surface (including split panes) opens the same review.
let reviewOwner=null, reviewSeq=0;
const submittedReviews=new Set();
function approvalKey(p) {
  return JSON.stringify([p.remote_key,p.instance,p.status,p.status_since,p.last_output_hash]);
}
function reviewCurrent(p) {
  const now=allSessionPanes.find(x=>x.remote_key===p.remote_key);
  return now && !now.stale && now.status==='waiting_input' && approvalKey(now)===approvalKey(p);
}
function checkReviewState() {
  if (reviewOwner && uxEl('uxDialog').classList.contains('open') && !reviewCurrent(reviewOwner)) {
    uxEl('uxBody').querySelectorAll('[data-approval]').forEach(b=>b.disabled=true);
    const state=uxEl('reviewState');
    if (state) state.textContent='请求已变化，请关闭并重新核对。';
    reviewOwner=null;
  }
  if (uxEl('inboxModal').classList.contains('open')) {
    for (const item of uxEl('inboxBody').querySelectorAll('[data-review]')) {
      if (!reviewCurrent(item._pane)) {
        item.disabled=true;
        item.textContent='请求已变化';
      }
    }
  }
}
async function showApproval(p,decision) {
  if (!reviewCurrent(p) || !p.instance || !p.last_output_hash) return toast('审批信息不完整或已失效，请查看终端',true);
  p={...p};
  const key=approvalKey(p);
  if (submittedReviews.has(key)) return toast('已提交，请等待状态更新');
  const seq=++reviewSeq;
  reviewOwner=p;
  const body=uxDialog('核对审批请求');
  uxAdd(body,'strong',[p.session,p.tool,p.node_id,p.pane_id].join(' · '));
  uxAdd(body,'small',p.cwd||'','ux-sub');
  const state=uxAdd(body,'div','正在获取终端上下文…','ux-sub');
  state.id='reviewState'; state.setAttribute('role','status');
  const query=new URLSearchParams({node:p.node_id,target:p.pane_id,lines:'24'});
  const data=await apiGet('/api/tail?'+query).catch(()=>null);
  if (!state.isConnected || !uxEl('uxDialog').classList.contains('open') || seq!==reviewSeq) return;
  if (!reviewCurrent(p)) {state.textContent='请求已变化，请重新打开';return;}
  if (!data?.ok || !data.sig || !data.text?.trim()) {
    state.textContent='无法核对上下文，暂不可审批';
    uxBtn(body,'重试',()=>showApproval(p,decision)); return;
  }
  state.textContent='请确认当前终端请求，提交后无法撤销。';
  const pre=uxAdd(body,'pre',data.text,'ux-context');
  pre.scrollTop=pre.scrollHeight;
  const actions=uxAdd(body,'div','','ux-actions');
  const options=decision ? [decision] : ['y','n'];
  for (const choice of options) {
    const label=choice==='y'?'确认允许':choice==='n'?'确认拒绝':'确认选择 '+choice;
    const b=uxBtn(actions,label,async()=>{
      if (submittedReviews.has(key) || !reviewCurrent(p)) return checkReviewState();
      submittedReviews.add(key);
      if (submittedReviews.size>256) submittedReviews.delete(submittedReviews.values().next().value);
      actions.querySelectorAll('button').forEach(x=>x.disabled=true);
      const approval={instance:p.instance,status_since:p.status_since,last_output_hash:p.last_output_hash,sig:data.sig};
      const d=await apiCmd('approve',{target:p.pane_id,decision:choice,approval},p.node_id,true).catch(()=>null);
      if (d?.not_sent) submittedReviews.delete(key);
      if (seq===reviewSeq && state.isConnected) {
        state.textContent=d?.ok?'已发送，请等待终端更新。':d?.error||'发送状态未知，请检查终端。';
        if (d?.ok) {uxClose();toast('审批已发送');}
      }
      await fetchPanes();
      if (uxEl('inboxModal').classList.contains('open')) showReviewInbox();
    },choice==='n'?'btn-warn':'btn-primary');
    b.dataset.approval=choice;
  }
  uxBtn(actions,'返回',uxClose);
}
function switchInboxTab(tab) {inboxActiveTab=tab;showReviewInbox();}
function markAllDoneRead(){
  for (const p of allSessionPanes) if (p.status==='done' && isPaneUnread(p)) markPaneRead(p.remote_key,true);
  renderList();
  showReviewInbox();
}
function showReviewInbox(){
  uxEl('inboxModal').classList.add('open');
  const body=uxEl('inboxBody');
  body.replaceChildren();
  const offline=nodes.filter(n=>!n.online && n.node_id!=='local');
  const issues=allSessionPanes.filter(p=>['waiting_input','error'].includes(p.status));
  const done=allSessionPanes.filter(p=>p.status==='done' && isPaneUnread(p));
  for (const [name,items] of [['Urgent',issues],['Done',done],['Offline',offline]]) {
    uxEl('inboxTab'+name).classList.toggle('btn-active',inboxActiveTab===name.toLowerCase());
    uxEl('inbox'+name+'Cnt').textContent=items.length;
  }
  uxEl('inboxMarkAllBtn').style.display=inboxActiveTab==='done' && done.length?'inline-flex':'none';
  if (inboxActiveTab==='offline') {
    for (const n of offline) uxAdd(body,'div',n.node_id+' · '+(n.hostname||'离线'),'inbox-card');
  } else {
    for (const pane of inboxActiveTab==='done'?done:issues) {
      const p={...pane};
      const row=uxAdd(body,'article','','inbox-card');
      const waiting=p.status==='waiting_input';
      const question=String(p.last_summary||'');
      const confirmable=waiting && /批准|允许|授权|approve|permission|allow|\by\s*\/\s*n\b/i.test(question);
      const state=p.stale?'状态过期':waiting?(confirmable?'等待审批':'等待输入'):p.status==='done'?'完成未读':'执行异常';
      uxAdd(row,'strong',state+' · '+p.session);
      uxAdd(row,'div',[p.tool,p.node_id,p.cwd].filter(Boolean).join(' · '),'ux-sub');
      uxAdd(row,'pre',question.slice(-480)||p.title||'查看会话详情','ux-context');
      const bar=uxAdd(row,'div','','ux-actions');
      uxBtn(bar,'打开会话',()=>{closeModals();activateWsSessionTab(p.remote_key);});
      if (waiting && !p.stale) {
        const b=uxBtn(bar,'核对请求',()=>requestApproval(p));
        b.dataset.review='';b._pane=p;
        if (submittedReviews.has(approvalKey(p))) {b.disabled=true;b.textContent='已提交';}
        uxBtn(bar,'终端按键',()=>{
          if (!reviewCurrent(p)) return toast('请求已变化，请刷新收件箱',true);
          closeModals();
          activateWsSessionTab(p.remote_key);
          if (activeTab!=='tail') switchTab('tail');
          toggleKeypad(true);
        });
      }
      if (p.status==='done') uxBtn(bar,'标为已读',()=>{markPaneRead(p.remote_key);showReviewInbox();});
    }
  }
  if (!body.children.length) uxAdd(body,'p','当前没有相关会话','empty');
  if (inboxActiveTab==='urgent') {
    const group=uxAdd(body,'section');
    apiGet('/api/tasks?view=summary').then(res=>{
      if (!res?.ok || !group.isConnected || !uxEl('inboxModal').classList.contains('open')) return;
      const labels={approval:'待批准',review:'待核对',input_blocked:'输入待补充',failed:'失败',
        offline:'离线',unknown:'结果未知',waiting_input:'等待输入'};
      let count=0;
      for (const task of res.tasks) {
        if (task.state==='archived') continue;
        for (const s of task.steps) {
          if (!labels[s.state]) continue;
          const row=uxAdd(group,'article','','inbox-card');
          uxAdd(row,'strong',task.title+' · '+(s.label||'#'+s.id));
          uxBtn(row,labels[s.state]+' →',()=>openTasks(task.id,s.id),'btn-sm');
          count++;
        }
      }
      if (count) {
        body.querySelector(':scope > .empty')?.remove();
        uxEl('inboxUrgentCnt').textContent=issues.length+count;
      }
    }).catch(()=>{ if (group.isConnected) uxAdd(group,'p','未能获取工作流待办，请刷新','ux-sub'); });
  }
  uxBtn(body,'刷新',async()=>{
    await Promise.all([fetchPanes(),fetchNodes()]);
    if (uxEl('inboxModal').classList.contains('open')) showReviewInbox();
  });
}
