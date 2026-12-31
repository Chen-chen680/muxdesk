// Small entry points shared by the versioned shell and the standalone page.
function uxEl(id) { return document.getElementById(id); }
const uxPaneMeta = new Map();
const uxRecent = [];
let uxAction = 0;
async function uxOpen(view, ...args) {
  const seq = ++uxAction, pane = currentPane();
  if (typeof showUXTools !== 'function' && !await loadFeature('tools')) return;
  if (seq !== uxAction || (pane ? !sameView(pane) : currentPane())) return;
  showUXTools(view, pane, ...args);
}
function uxClose() {
  uxEl('uxDialog').classList.remove('open');
}
function uxDialog(title, large=false) {
  const dlg = uxEl('uxDialog');
  uxEl('uxHeading').textContent = title;
  dlg.classList.toggle('ux-large',large);
  const body = uxEl('uxBody');
  body.replaceChildren();
  body.scrollTop = 0;
  dlg.classList.add('open');
  dlg.querySelector('button').focus({preventScroll:true});
  return body;
}
function uxAdd(parent, tag, text='', cls='') {
  const el=document.createElement(tag);
  el.className=cls;
  el.textContent=text;
  parent.append(el);
  return el;
}
function uxBtn(parent, label, fn, cls='') {
  const b=uxAdd(parent,'button',label,'btn '+cls);
  b.type='button';
  b.addEventListener('click',fn);
  return b;
}
function uxMeta(p) {
  const info=uxPaneMeta.get(p.remote_key);
  return info?.instance === p.instance ? info || {} : {};
}
function uxUpdateMeta(p, fields) {
  if (!p?.instance) return;
  const entry = {...uxMeta(p), ...fields, instance:p.instance, updated:Date.now()};
  uxPaneMeta.set(p.remote_key,entry);
  const pending = _pendingPrefPatch.pane_settings || {};
  const prev=pending[p.remote_key];
  const patch={...(prev?.instance===p.instance ? prev : {}),...fields,instance:p.instance};
  syncPrefsPatch({pane_settings:{...pending,[p.remote_key]:patch}});
}
function uxMarkRead(p) {
  if (!p?.instance || p.stale || p.status==='running' || !p.last_output_hash) return;
  const mid = readPosMap[p.remote_key]?.mid || '';
  const info=uxMeta(p);
  if (info.read === p.last_output_hash && info.mid === mid) return;
  uxUpdateMeta(p,{read:p.last_output_hash,mid});
}
function uxApplyPrefs(prefs) {
  for (const [key,info] of Object.entries(prefs.pane_settings || {})) {
    const local=_pendingPrefPatch.pane_settings?.[key];
    if (local) {
      if (info?.instance===local.instance) uxPaneMeta.set(key,{...info,...local,updated:Date.now()});
    } else if (info) uxPaneMeta.set(key,info);
  }
  for (const pane of allSessionPanes) uxRestoreRead(pane);
  if (prefs.density) document.documentElement.dataset.density=prefs.density;
  if (prefs.pane_settings) renderList();
}
function uxRestoreRead(p) {
  const old=readPosMap[p.remote_key];
  if (old?.instance && old.instance!==p.instance) delete readPosMap[p.remote_key];
  const info=uxPaneMeta.get(p.remote_key);
  if (!info || info.instance !== p.instance) return;
  if (p.status==='done' && info.read && info.read === p.last_output_hash) delete unreadPanesMap[p.remote_key];
  if (info.mid && info.updated > (readPosMap[p.remote_key]?.ts || 0)) {
    readPosMap[p.remote_key]={mid:info.mid,ts:info.updated,instance:p.instance};
  }
}
window.addEventListener('focus', async () => {
  if (!_prefsReady || sendingPrefs) return;
  if (Object.keys(_pendingPrefPatch).length) return flushPrefs();
  const d=await apiGet('/api/prefs').catch(()=>null);
  if (d?.ok && d.prefs && !sendingPrefs && !Object.keys(_pendingPrefPatch).length) {
    if (Array.isArray(d.prefs.pinned_keys)) pinnedKeys=d.prefs.pinned_keys.slice(0,50);
    uxApplyPrefs(d.prefs);
    if (!d.prefs.pane_settings) renderList();
  }
});
function uxFocus(on=!document.body.classList.contains('ux-focus')) {
  if (on && rightPanelOpen) {
    closeRightPanel();
    if (rightPanelOpen) return;
  }
  document.body.classList.toggle('ux-focus',on);
}
function uxContinue() {
  uxFocus(false);
  uxEl('sendText').focus();
}
function uxRemember(p) {
  if (!p) return;
  const i=uxRecent.indexOf(p.remote_key);
  if (i>=0) uxRecent.splice(i,1);
  uxRecent.unshift(p.remote_key);
  uxRecent.length=Math.min(12,uxRecent.length);
}
let uxSendTimer = 0;
function cancelUXSend() {
  clearTimeout(uxSendTimer);
  uxSendTimer=0;
  uxEl('uxUndo').hidden=true;
}
function uxDeferSend(p,raw,imgs) {
  if (uxSendTimer) return true;
  if (!uxEl('uxDelay').checked || raw.trim().startsWith('/')) return false;
  const ta=uxEl('sendText'), snap=previewKey(p,'send'), images=imgs.slice();
  uxEl('uxUndo').hidden=false;
  uxSendTimer=setTimeout(()=>{
    cancelUXSend();
    const cur=currentPane(), now=getCurPendingImgs();
    if (!cur || previewKey(cur,'send') !== snap || ta.value !== raw || viewIsLocked(cur) ||
        detailHidden() || document.hidden || !ta.getClientRects().length || multiLayoutActive || now.length!==images.length || now.some((im,i)=>im!==images[i]) ||
        uxEl('queueSend').checked || uxEl('whenIdle').checked) return;
    sendPrompt(true);
  },3000);
  return true;
}
uxEl('sendText').addEventListener('input',cancelUXSend);
document.addEventListener('visibilitychange',()=>{ if (document.hidden) cancelUXSend(); });
window.addEventListener('pagehide',cancelUXSend);
try { uxEl('uxDelay').checked=localStorage.getItem('mux_delay')==='1'; } catch (_) {}
uxEl('uxDelay').onchange=()=>{
  cancelUXSend();
  try { localStorage.setItem('mux_delay',uxEl('uxDelay').checked?'1':'0'); } catch (_) {}
};
const navHome=uxEl('sessionActions').parentNode;
const uxModelHome=uxEl('modelPickBtn').parentNode;
function uxDockModel(){
  const nav=uxEl('sessionActions'), mobile=innerWidth<=860;
  const parent=mobile ? uxEl('uxModelDock').parentNode : navHome;
  if (nav.parentNode!==parent) parent.insertBefore(nav,parent.querySelector(mobile?'[data-mob-tab=more]':'.session-extra'));
  const dock=innerWidth<=860 ? uxEl('uxModelDock') : uxModelHome;
  if (uxEl('modelPickBtn').parentNode!==dock) dock.prepend(uxEl('modelPickBtn'));
}
uxDockModel();
window.addEventListener('resize',uxDockModel);
function uxMessage(btn,mode) {
  const el=btn.closest('.msg-card');
  const text=msgCopyStore[Number(el?.dataset.copy)];
  if (text) uxOpen(mode,text,el);
}
(function messageGestures(){
  const box=uxEl('transcriptBox');
  let start=null,timer=0;
  function stop(){clearTimeout(timer);start=null;}
  box.addEventListener('touchstart',e=>{
    stop();
    const t=e.touches[0], card=e.target.closest('.msg-card[data-copy]');
    if (!card || t.clientX<38 || e.touches.length!==1 || e.target.closest('button,a,pre,table,img,details,input,textarea') || getSelection()?.toString()) return;
    start={x:t.clientX,y:t.clientY,card};
    timer=setTimeout(()=>{
      if (card.isConnected && !getSelection()?.toString()) uxMessage(card,'message');
      stop();
    },560);
  },{passive:true});
  box.addEventListener('touchmove',e=>{
    if (!start) return;
    const t=e.touches[0];
    if (e.touches.length!==1 || Math.abs(t.clientY-start.y)>18) return stop();
    if (Math.abs(t.clientX-start.x)>8) clearTimeout(timer);
  },{passive:true});
  box.addEventListener('touchend',e=>{
    if (start && start.card.isConnected && e.changedTouches[0].clientX-start.x>74 && !getSelection()?.toString()) uxMessage(start.card,'quote');
    stop();
  },{passive:true});
  box.addEventListener('touchcancel',stop);
  document.addEventListener('selectionchange',()=>{ if (start && !getSelection()?.isCollapsed) stop(); });
})();
document.addEventListener('keydown',e=>{
  if (e.key==='Escape' && document.body.classList.contains('ux-focus') && !document.querySelector('.modal-bg.open')) uxFocus(false);
  if (e.key!=='Tab' || !uxEl('uxDialog').classList.contains('open')) return;
  const list=Array.from(uxEl('uxDialog').querySelectorAll('button,input,textarea,select,[tabindex="0"]')).filter(x=>!x.disabled && x.getClientRects().length);
  const edge=e.shiftKey?list[0]:list[list.length-1];
  if (document.activeElement===edge) {e.preventDefault(); (e.shiftKey?list[list.length-1]:list[0]).focus();}
});
async function openInboxModal() {
  if (typeof showReviewInbox!=='function' && !await loadFeature('review')) return;
  return showReviewInbox();
}
async function requestApproval(p,decision) {
  if (!p || p.stale || p.status!=='waiting_input') return toast('当前没有有效的审批请求',true);
  if (typeof showApproval!=='function' && !await loadFeature('review')) return;
  return showApproval(p,decision);
}
async function uxWorkTab() {
  const tab=rightPanelTab, p=currentPane(), el=uxEl('uxWork');
  el.style.display=['files','changes'].includes(tab)?'block':'none';
  document.querySelectorAll('[data-work]').forEach(b=>b.classList.toggle('active',b.dataset.work===tab));
  if (el.style.display==='none' || !rightPanelOpen) return;
  const filesKey=tab==='files' && p ? JSON.stringify([p.remote_key,p.instance,p.session,sessionFileRefs]) : '';
  if (filesKey && filesKey===el._filesKey) return;
  el._filesKey='';
  el.textContent='正在加载…';
  if (typeof showWorkTab!=='function' && !await loadFeature('work')) {
    el.replaceChildren(); uxBtn(el,'重新加载',uxWorkTab); return;
  }
  if (p && sameView(p) && tab===rightPanelTab) {el._filesKey=filesKey; showWorkTab(tab,p,el);}
  else if (!p) el.textContent='请先选择会话';
}
let uxFacts=null;
function uxOutline() {
  const root=uxEl('uxSections');
  const titles=Array.from(uxEl('transcriptBox').querySelectorAll('.msg-card:not(.user) :is(h1,h2,h3,h4,h5,h6)'));
  root.hidden=!titles.length;
  if (root._last===titles[titles.length-1] && root._count===titles.length) return;
  root._last=titles[titles.length-1];root._count=titles.length;
  const list=root.querySelector('div');
  list.replaceChildren();
  for (const heading of titles) uxBtn(list,heading.textContent.slice(0,96),()=>{
    if (isMobileUI()) closeRightPanel();
    if (activeTab!=='transcript') switchTab('transcript');
    cancelViewerScrollSettle();
    heading.scrollIntoView({block:'start'});
  });
}
(function lightboxNavigation(){
  const wrap=uxEl('imgLightboxWrap');
  let start=null;
  function step(delta) {
    if (_lbZoom || !activeLightboxImg) return;
    const imgs=Array.from(uxEl('transcriptBox').querySelectorAll('img')).filter(i=>i.src);
    const i=imgs.findIndex(img=>img.src===activeLightboxImg.url || img.getAttribute('src')===activeLightboxImg.url);
    if (i<0 || imgs.length<2) return;
    const img=imgs[(i+delta+imgs.length)%imgs.length];
    openImgLightbox(img.getAttribute('src'),img.alt||'图片',img.dataset.path||'');
  }
  wrap.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null;},{passive:true});
  wrap.addEventListener('touchend',e=>{
    if (!start) return;
    const dx=e.changedTouches[0].clientX-start.clientX;
    if (Math.abs(dx)>65 && Math.abs(e.changedTouches[0].clientY-start.clientY)<40) step(dx<0?1:-1);
    start=null;
  },{passive:true});
  document.addEventListener('keydown',e=>{
    if (uxEl('imgLightboxModal').classList.contains('open') && ['ArrowLeft','ArrowRight'].includes(e.key)) {
      e.preventDefault();step(e.key==='ArrowLeft'?-1:1);
    }
  });
})();
