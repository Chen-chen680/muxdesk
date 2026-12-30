// The editor uses the real draft as its source of truth, including on Back.
function editUXDraft(p,text,focus=false) {
  if (!sameView(p) || multiLayoutActive) return toast('会话已变化，请重新选择',true);
  const input=uxEl('sendText');
  input.value=text;
  input.dispatchEvent(new Event('input',{bubbles:true}));
  if (focus) {
    uxClose();
    if (isMobileUI() && rightPanelOpen) closeRightPanel();
    input.focus({preventScroll:true});
    input.setSelectionRange(input.value.length,input.value.length);
  }
}
function appendUX(p,text) {
  const old=uxEl('sendText').value;
  editUXDraft(p,(old?old+'\n\n':'')+text+'\n',true);
}
function uxEditor(p,preview) {
  const body=uxDialog(preview?'发送预览':'全屏编辑',true);
  uxAdd(body,'small',p.node_id+' · '+p.session+' · '+uxEl('sendPromptBtn').textContent,'ux-sub');
  const bar=uxAdd(body,'div','','ux-actions');
  const edit=uxAdd(body,'textarea','','input ux-editor');
  edit.setAttribute('aria-label','完整草稿');
  edit.value=expandPasteTokens(p.remote_key,uxEl('sendText').value);
  const out=uxAdd(body,'div','','md-view ux-preview');
  const images=getCurPendingImgs(p.remote_key);
  if (images.length) uxAdd(body,'div','图片 · '+images.map(i=>i.path||i.name||i.status).join('，'),'ux-sub');
  edit.oninput=()=>editUXDraft(p,edit.value);
  function toggle(read) {
    edit.hidden=read; out.hidden=!read;
    bar.replaceChildren();
    if (read) {
      uxBtn(bar,'继续编辑',()=>toggle(false));
      uxBtn(bar,'复制全文',()=>copyText(edit.value));
      out.innerHTML=renderMarkdownRich(edit.value,false,p);
      if (!edit.value) out.textContent='暂无文字';
    } else {
      for (const [label,prefix,suffix] of [['标题','## ',''],['加粗','**','**'],['列表','- ',''],['代码','```\n','\n```']]) {
        uxBtn(bar,label,()=>{
          const a=edit.selectionStart,b=edit.selectionEnd;
          edit.setRangeText(prefix+edit.value.slice(a,b)+suffix,a,b,'end');
          edit.setSelectionRange(a+prefix.length,b+prefix.length);
          edit.oninput(); edit.focus();
        });
      }
      uxBtn(bar,'预览',()=>toggle(true));
      edit.focus();
    }
    uxBtn(bar,'返回输入框',()=>uxClose(),'btn-primary');
  }
  toggle(preview);
}
function uxInput(parent,label,value='',max=100) {
  const item=uxAdd(parent,'label',label,'ux-field');
  const el=uxAdd(item,'input','','input');
  el.placeholder=label; el.value=value; el.maxLength=max;
  return el;
}
function uxOrganize() {
  const body=uxDialog('会话管理',true);
  const search=uxInput(body,'搜索会话、项目、标签');
  const bar=uxAdd(body,'div','','ux-actions');
  const list=uxAdd(body,'div','','ux-results');
  const chosen=new Set();
  function render() {
    list.replaceChildren();
    for (const p of allSessionPanes) {
      const m=uxMeta(p);
      const label=[p.session,p.node_id,p.cwd,m.alias,m.group,m.note,m.tags].filter(Boolean).join(' · ');
      if (!label.toLowerCase().includes(search.value.trim().toLowerCase())) continue;
      const row=uxAdd(list,'div','','ux-option');
      const line=uxAdd(row,'label','','ux-select');
      const check=uxAdd(line,'input'); check.type='checkbox';
      check.checked=chosen.has(p);
      check.onchange=()=>check.checked ? chosen.add(p) : chosen.delete(p);
      uxAdd(line,'span',(m.archived?'[已归档] ':'')+label);
      uxBtn(row,'编辑',()=>{
        const panel=uxDialog('编辑会话 · '+p.session);
        const fields=[['alias','显示名称',60],['group','分组',40],['tags','标签',80],['note','备注',240]];
        const entries=fields.map(([id,title,n])=>[id,uxInput(panel,title,m[id],n)]);
        uxAdd(panel,'small','显示名称不改变终端会话名。归档只隐藏列表项，待处理会话仍会显示。','ux-sub');
        const actions=uxAdd(panel,'div','','ux-actions');
        uxBtn(actions,'保存',()=>{
          if (!p.instance || !allSessionPanes.some(x=>x.remote_key===p.remote_key && x.instance===p.instance))
            return toast('会话已变化，请重新选择',true);
          const fields={};
          for (const [key,input] of entries) fields[key]=input.value.trim();
          uxUpdateMeta(p,fields);
          renderList(); updateDetailHeader(); uxOrganize();
        },'btn-primary');
        uxBtn(actions,'置顶 / 取消',()=>{togglePinPane(p.remote_key);uxOrganize();});
        uxBtn(actions,'返回',uxOrganize);
      });
    }
    if (!list.children.length) uxAdd(list,'p','没有匹配的会话');
  }
  for (const [name,action] of [['归档','archive'],['恢复','restore'],['静音','mute'],['取消静音','unmute']]) {
    uxBtn(bar,name,async()=>{
      if (!chosen.size) return toast('先勾选会话');
      const selection=Array.from(chosen);
      const mute=action==='mute'||action==='unmute';
      if (mute && !confirm('仅更新选中的本机终端会话，同一会话下的所有窗格都会生效。')) return;
      const sessions=new Set();
      let skipped=0;
      for (const p of selection) {
        const now=allSessionPanes.find(x=>x.remote_key===p.remote_key);
        if (!now?.instance || now.instance!==p.instance || now.session!==p.session) {skipped++;continue;}
        if (mute) {
          if (p.node_id!=='local') {skipped++;continue;}
          if (sessions.has(p.session)) continue;
          sessions.add(p.session);
          const resp=await apiCmd(action,{target:p.session},'local',true).catch(()=>null);
          if (!resp?.ok) skipped++;
        } else uxUpdateMeta(p,{archived:action==='archive'});
      }
      if (mute) fetchPanes();
      chosen.clear();renderList();render();
      toast(skipped?'有 '+skipped+' 个会话未更新，请检查节点和会话状态':'会话已更新',!!skipped);
    });
  }
  search.oninput=render;
  render();
}
// Scope each miniature to the real palette. Only the root changes on selection.
function syncThemePicker() {
  for (const button of uxEl('uxBody').querySelectorAll('[data-palette]')) {
    button.setAttribute('aria-pressed', String(button.dataset.palette === currentTheme()));
  }
}
function themePicker(body) {
  uxAdd(body,'strong','界面主题');
  function grid(parent, items, cls='') {
    const row=uxAdd(parent,'div','','palette-grid '+cls);
    for (const item of items) {
      const button=uxBtn(row,'',()=>applyTheme(item.id),'palette-choice');
      button.dataset.palette=item.id;
      const preview=uxAdd(button,'span','','palette-preview');
      preview.setAttribute('aria-hidden','true');
      if (item.id!=='system') preview.dataset.theme=item.id;
      for (const part of ['sidebar','message','reply','submit']) uxAdd(preview,'i','','sample-'+part);
      uxAdd(button,'span',item.label,'palette-name');
    }
  }
  const primary=['graphite','daylight'];
  grid(body,[{id:'system',label:'跟随系统'},..._THEME_DEFS.filter(x=>primary.includes(x.id))]);
  const more=uxAdd(body,'details','','palette-more');
  const others=_THEME_DEFS.filter(x=>!primary.includes(x.id));
  const selected=others.find(x=>x.id===currentTheme());
  more.open=!!selected;
  uxAdd(more,'summary','更多主题 · '+others.length);
  for (const [group,name] of [['light','浅色'],['dark','深色'],['vscode','编辑器主题']]) {
    uxAdd(more,'div',name,'ux-sub');
    grid(more,others.filter(x=>x.group===group),'palette-small');
  }
  syncThemePicker();
}
function uxSettings() {
  const body=uxDialog('外观与发送偏好');
  const settings=uxAdd(body,'div','','ux-settings');
  function choices(label,options,value,change) {
    uxAdd(settings,'strong',label);
    const row=uxAdd(settings,'div','','ux-actions density-options');
    for(const [id,name] of options) {
      const b=uxBtn(row,name,()=>{
        change(id);
        for(const item of row.children) item.setAttribute('aria-pressed',String(item===b));
      });
      b.setAttribute('aria-pressed',String(id===value));
    }
  }
  themePicker(settings);
  choices('信息密度',[['compact','紧凑'],['normal','标准'],['roomy','舒适']],
    document.documentElement.dataset.density||'normal',density=>{
      document.documentElement.dataset.density=density;
      syncPrefsPatch({density});
    });
  uxAdd(settings,'strong','发送与阅读');
  for (const [id,label] of [['uxDelay','直接发送普通消息前等待 3 秒，可撤销'],['autoScroll','跟随最新回复'],['memSuggestEnabled','推荐相关记忆']]) {
    const line=uxAdd(settings,'label','','ux-select');
    const input=uxAdd(line,'input'); input.type='checkbox'; input.setAttribute('role','switch');
    input.checked=uxEl(id).checked;
    input.onchange=()=>{ if (input.checked!==uxEl(id).checked) uxEl(id).click(); };
    uxAdd(line,'span',label);
  }
  uxAdd(settings,'small','快捷命令、终端按键和队列操作立即生效。等待期间切换会话、离开页面或修改正文会取消发送。','ux-sub');
}
function uxPicker(kind,p) {
  const titles={files:'文件引用',messages:'引用消息',templates:'提示词模板',favorites:'我的收藏',memory:'项目记忆',drafts:'本机草稿箱'};
  const body=uxDialog(titles[kind]);
  const q=uxInput(body,'搜索'+titles[kind]);
  const list=uxAdd(body,'div','','ux-results');
  let seq=0,timer=0;
  async function render() {
    const id=++seq, query=q.value.trim().toLowerCase();
    let rows=[];
    if (kind==='files') {
      rows=sessionFileRefs.map(f=>[f.label,f.path,'文件引用 · '+f.path]);
      if (q.value.trim()) rows.unshift(['引用路径',q.value.trim(),'文件引用 · '+q.value.trim()]);
    }
    if (kind==='templates') rows=promptTemplates.map(t=>[t.name,t.text,t.text]);
    if (kind==='favorites') rows=bookmarks.map(b=>[b.session,b.text,_formatSelectionQuote(b.text,b.session)]);
    if (kind==='messages') rows=msgCopyStore.slice().reverse().map(t=>['消息',t,_formatSelectionQuote(t,'')]);
    if (kind==='drafts') rows=Object.entries(composerDrafts).map(([key,text])=>{
      const origin=allSessionPanes.find(x=>x.remote_key===key);
      const full=expandPasteTokens(key,text);
      return [(origin?.session||key)+' · '+(origin?.node_id||'本机副本'),full,full,origin];
    });
    if (kind==='memory') {
      list.textContent='正在搜索当前项目…';
      const qs=new URLSearchParams({scope:'current',cwd:p.cwd||'',node:p.node_id,q:query,limit:'30'});
      const d=await apiGet('/api/memories?'+qs).catch(()=>null);
      if (id!==seq || !sameView(p) || !list.isConnected) return;
      if (!d?.ok) { list.replaceChildren(); uxBtn(list,'读取失败，点击重试',render);return; }
      rows=(d.items||[]).filter(it=>(!it.status||it.status==='active') && (!it.expires_at||it.expires_at*1000>Date.now()))
        .map(it=>[it.title,it.content,_memBuildCtxBlock(it)]);
    }
    list.replaceChildren();
    for (const [label,text,value,origin] of rows) {
      if (!text || (kind!=='memory' && ![label,text].join(' ').toLowerCase().includes(query))) continue;
      const card=uxAdd(list,'details','','ux-record');
      uxAdd(card,'summary',(label||'')+' · '+text.slice(0,75));
      uxAdd(card,'pre',value);
      if (origin) uxBtn(card,'回到原会话',()=>{uxClose();selectPane(origin.remote_key);});
      if (p) uxBtn(card,'插入输入框',()=>appendUX(p,value),'btn-primary');
      else uxBtn(card,'复制',()=>copyText(value));
    }
    if (!list.children.length) uxAdd(list,'p',kind==='files'?'输入项目文件路径即可引用，发送前可预览。':'暂无匹配内容','ux-sub');
  }
  q.oninput=()=>{ clearTimeout(timer); seq++;timer=setTimeout(render,160); };
  if (kind==='messages' && historyWindow?.before) uxBtn(body,'载入更早消息',async()=>{ if (await loadEarlier(true)) render(); });
  if (kind==='templates') uxBtn(body,'管理模板',()=>{uxClose();openTemplatesModal();});
  render();
}
function showUXTools(view,p,text,card) {
  if (view==='settings') return uxSettings();
  if (view==='organize') return uxOrganize();
  if (view==='code') {
    const el=uxDialog('代码阅读',true), bar=uxAdd(el,'div','','ux-actions');
    const pre=uxAdd(el,'pre',text,'ux-code');
    uxBtn(bar,'复制',()=>copyText(text));
    uxBtn(bar,'切换换行',()=>pre.classList.toggle('ux-wrap'));
    return;
  }
  if (view==='drafts') return uxPicker(view,p);
  if (!p) return toast('请先选择会话');
  if (view==='recent') {
    const el=uxDialog('最近会话');
    uxBtn(el,'当前会话 · 提问目录',()=>{uxClose();openRightPanel('prompts');},'btn-primary');
    for (const key of uxRecent) {
      const item=allSessionPanes.find(x=>x.remote_key===key);
      if (item) uxBtn(el,(uxMeta(item).alias||item.session)+' · '+item.node_id,()=>{uxClose();selectPane(key);});
    }
    return;
  }
  if (view==='quote') return appendUX(p,_formatSelectionQuote(text,''));
  if (view==='message') {
    const el=uxDialog('消息操作');
    uxAdd(el,'p',text.slice(0,160),'ux-sub');
    const bar=uxAdd(el,'div','','ux-actions');
    uxBtn(bar,'复制',()=>{copyText(text);uxClose();});
    uxBtn(bar,'引用',()=>appendUX(p,_formatSelectionQuote(text,'')));
    uxBtn(bar,'保存到记忆',()=>{uxClose();openMemoryFromSelection({pane:p,text});});
    uxBtn(bar,'定位原文',()=>{uxClose();if(card.isConnected) card.scrollIntoView({block:'center'});});
    return;
  }
  if (['edit','preview'].includes(view)) return uxEditor(p,view==='preview');
  uxPicker(view,p);
}
