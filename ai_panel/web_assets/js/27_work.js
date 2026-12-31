// Fetch changes only when the user requests them. Never attribute the entire
// working tree to the current answer.
let workSeq=0;
async function showWorkTab(tab,p,el) {
  const seq=++workSeq;
  const current=()=>seq===workSeq && sameView(p) && rightPanelOpen && rightPanelTab===tab;
  el.replaceChildren();
  uxAdd(el,'div',p.session+' · '+p.node_id,'ux-sub');
  if (tab==='files') {
    uxAdd(el,'h4','对话引用 · '+sessionFileRefs.length);
    for (const file of sessionFileRefs) {
      const button=uxBtn(el,file.label||file.path,()=>{if(current()) openWorkspaceFile(file.path,p);});
      button.title=file.path;
      uxAdd(button,'span',_classifyFileRef(file.path).tag||'阅读','ux-sub');
    }
    if (!sessionFileRefs.length) uxAdd(el,'p','当前对话中还没有文件引用。','ux-sub');
    if (p.tool==='agy'||p.tool==='claude') uxBtn(el,'查看会话产物与计划',openArtifactBrowser);
    uxBtn(el,'查看工作区改动',()=>switchRightTab('changes'));
    return;
  }
  const status=uxAdd(el,'p','正在读取工作目录…','ux-sub');
  const qs=new URLSearchParams({node:p.node_id,target:p.pane_id,cwd:p.cwd||'',mode:'work'});
  const data=await apiGet('/api/git_diff?'+qs).catch(()=>null);
  if (!current()) return;
  setGitSnapshot(data);
  if (!data?.ok || !data.is_git) {
    status.textContent=data?.error||data?.message||'暂时无法获取 Git 改动';
    uxBtn(el,'重新读取',uxWorkTab);return;
  }
  const files=data.files||[], counts=data.counts||{};
  status.textContent=[data.branch||'工作目录',files.length+' 个文件','+'+(counts.add||0),'−'+(counts.del||0)].join(' · ');
  function diff(file,commit) {
    if (!current()) return;
    if (isMobileUI()) closeRightPanel();
    activeDiffMode=commit?'commit':'work';activeDiffCommit=commit||'';
    switchTab('git_diff',false,file||'');
  }
  uxBtn(el,'查看完整差异',()=>diff(''));
  for (const f of files) uxBtn(el,(f.status||'')+'  '+f.path,()=>diff(f.path));
  uxAdd(el,'h4','最近提交');
  for (const item of (data.recent_commits||[]).slice(0,10)) {
    uxBtn(el,(item.short_hash||'')+'  '+(item.subject||''),()=>diff('',item.hash||item.short_hash));
  }
  uxBtn(el,'刷新改动',uxWorkTab);
}
