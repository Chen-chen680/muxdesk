async function openStatusModal() {
  const key = selectedKey;
  if (typeof showUsage !== 'function' && !await loadFeature('usage')) return;
  if (selectedKey === key) return showUsage();
}
let btwBannerKey = '', btwBannerTool = '', btwBannerCmd = '/btw';
let btwTargetPane = null, btwTargetSlotIdx = -1, btwModalCmd = '/btw';
let paneBtwStateMap = {};
const _BTW_HIST_KEY = 'aip_btw_hist_v1';

function _loadBtwHistAll() {
  try {
    const raw = JSON.parse(localStorage.getItem(_BTW_HIST_KEY) || '{}');
    return (raw && typeof raw === 'object') ? raw : {};
  } catch (_) { return {}; }
}
function _saveBtwHistAll(obj) {
  try { localStorage.setItem(_BTW_HIST_KEY, JSON.stringify(obj || {})); } catch (_) {}
}
function _getBtwHist(key) {
  if (!key) return [];
  const all = _loadBtwHistAll();
  return Array.isArray(all[key]) ? all[key] : [];
}
function _upsertBtwHist(key, entry) {
  if (!key || !entry || !entry.id) return;
  const all = _loadBtwHistAll();
  const list = Array.isArray(all[key]) ? all[key] : [];
  const idx = list.findIndex(x => x && x.id === entry.id);
  if (idx >= 0) list[idx] = Object.assign({}, list[idx], entry);
  else list.unshift(entry);
  all[key] = list.slice(0, 20);
  // Cap total stored sessions so localStorage stays lean.
  const keys = Object.keys(all);
  if (keys.length > 30) {
    keys.slice(0, keys.length - 30).forEach(k => { delete all[k]; });
  }
  _saveBtwHistAll(all);
}
function clearBtwHistory() {
  const p = btwDrawerState.pane || currentPane();
  if (!p) return;
  const all = _loadBtwHistAll();
  delete all[p.remote_key];
  _saveBtwHistAll(all);
  _renderBtwDrawer();
  toast('已清空当前会话的旁路记录');
}
function insertBtwToMainComposer(txt) {
  const t = String(txt || '').trim();
  if (!t) return;
  const ta = document.getElementById('sendText');
  if (!ta) return;
  const cur = ta.value || '';
  ta.value = cur ? (cur.replace(/\s+$/, '') + '\n\n' + t) : t;
  if (typeof autoSizeSendText === 'function') autoSizeSendText();
  if (typeof scheduleAutoMdPreview === 'function') scheduleAutoMdPreview(ta, document.getElementById('sendMdHl'));
  ta.focus();
  toast('已转入主输入框');
}
function updatePaneBtwState(key, bs) {
  if (!key || !bs || typeof bs !== 'object') return;
  const prev = paneBtwStateMap[key] || {};
  paneBtwStateMap[key] = Object.assign({}, prev, bs, { updated_at: Date.now() });
  const p = currentPane();
  if (p && p.remote_key === key) syncWsBtwPill(p);
  if (btwDrawerState.open && btwDrawerState.pane && btwDrawerState.pane.remote_key === key) {
    btwDrawerState.sideOpen = !!bs.side_open;
    btwDrawerState.exitKey = bs.exit_key || (btwDrawerState.pane.tool === 'codex' ? 'c-/' : 'esc');
    btwDrawerState.fallbackExitKey = bs.fallback_exit_key || (btwDrawerState.pane.tool === 'codex' ? 'c-_' : (btwDrawerState.pane.tool === 'claude' ? 'space' : 'esc'));
    btwDrawerState.exitLabel = bs.exit_label || (btwDrawerState.pane.tool === 'codex' ? 'Ctrl+/' : 'Esc');
    if (bs.side_open && bs.content && btwDrawerState.status !== 'waiting') {
      btwDrawerState.answerText = bs.content;
      if (bs.raw) btwDrawerState.rawText = bs.raw;
    }
    _renderBtwDrawer();
  }
}
function syncWsBtwPill(pane) {
  const p = pane || currentPane();
  const pill = document.getElementById('wsBtwPill');
  const tbtn = document.getElementById('btwToggleBtn');
  const bs = p ? paneBtwStateMap[p.remote_key] : null;
  const isOpen = !!(bs && bs.side_open);
  if (pill) {
    pill.style.display = isOpen ? 'inline-flex' : 'none';
    if (isOpen) {
      const txtEl = document.getElementById('wsBtwPillTxt');
      const exitBtn = document.getElementById('wsBtwPillExit');
      const elbl = bs.exit_label || (p.tool === 'codex' ? 'Ctrl+/' : 'Esc');
      if (txtEl) txtEl.textContent = p.tool === 'codex' ? `Side 分栏已开` : `/btw 已开`;
      if (exitBtn) exitBtn.title = `向终端发送 ${elbl} 并验证退出旁路`;
    }
  }
  if (tbtn) {
    tbtn.classList.toggle('is-side-open', isOpen);
    tbtn.classList.toggle('btn-active', !!(btwDrawerState.open && btwDrawerState.pane && p && btwDrawerState.pane.remote_key === p.remote_key));
    tbtn.title = isOpen
      ? `终端旁路已开启（${(bs && bs.exit_label) || (p.tool === 'codex' ? 'Ctrl+/' : 'Esc')} 退出）· 点击展开侧栏`
      : '打开/收起右侧 /btw · /side 旁路侧栏';
  }
}

function isBtwCmd(cmd) {
  const c = String(cmd || '').toLowerCase();
  return c === '/btw' || c === '/side';
}
function syncBtwBanner() {
  const bar = document.getElementById('btwBanner');
  if (!bar) return;
  const p = currentPane();
  const bs = p ? paneBtwStateMap[p.remote_key] : null;
  const show = !!(p && activeTab === 'tail' && ((btwBannerKey && btwBannerKey === p.remote_key) || (bs && bs.side_open)));
  bar.style.display = show ? 'flex' : 'none';
  if (!show) return;
  const tag = document.getElementById('btwBannerTag');
  if (tag) tag.textContent = p.tool === 'codex' ? '/side' : (btwBannerCmd || '/btw');
  const reopen = document.getElementById('btwBannerReopen');
  if (reopen) reopen.style.display = (p.tool === 'claude') ? 'inline-flex' : 'none';
  const txt = document.getElementById('btwBannerTxt');
  if (txt) {
    txt.textContent = p.tool === 'claude'
      ? '旁路覆盖层运行中（不写入主对话；Space / Enter / Esc 关闭）'
      : (p.tool === 'codex' ? 'Codex Side 分栏已开（按 Ctrl+/ 切换或退出；点「返回对话」也可继续操作）' : '旁路提问已发往终端（不污染主会话；Esc 关闭）');
  }
}
function dismissBtwBanner() {
  btwBannerKey = '';
  syncBtwBanner();
}
function returnFromBtwToChat() {
  btwBannerKey = '';
  syncBtwBanner();
  switchTab('transcript');
}
async function sendBtwKey(key, hideAfter) {
  const targetKey = btwBannerKey || selectedKey;
  const p = (allSessionPanes || []).find(x => x.remote_key === targetKey) || currentPane();
  if (!p) return;
  await apiCmd('send_key', { target: p.pane_id, key: key }, p.node_id, true);
  if (hideAfter) { btwBannerKey = ''; syncBtwBanner(); }
  setTimeout(() => { if (selectedKey === p.remote_key && activeTab === 'tail') fetchTail(false); }, 200);
}
let btwDrawerState = {
  open: false, pane: null, slotIdx: -1, cmd: '/btw', question: '', histId: '',
  beforeText: '', rawText: '', answerText: '', mode: 'md',
  sideOpen: false, exitKey: 'esc', fallbackExitKey: 'esc', exitLabel: 'Esc',
  status: 'idle', timer: 0, pollCount: 0, stableCount: 0, lastSig: '', reqSeq: 0,
};

function withBtw(run, pane = currentPane(), slot = -1) {
  if (typeof sendBtwQuestion === 'function') return run();
  return loadFeature('btw').then(ok => {
    if (ok && btwTargetMatches(pane, slot)) return run();
  });
}
function btwTargetMatches(pane, slot) {
  if (!pane) return !currentPane();
  if (slot == null || slot < 0) return sameView(pane);
  const now = multiLayoutActive && _mlFindPane(_mlActiveLayout()?.slots[slot]?.key);
  return now && previewKey(now, '') === previewKey(pane, '');
}
function openBtwModal(pane, cmd, slot, prefill) {
  return withBtw(() => showBtwModal(pane, cmd, slot, prefill), pane || currentPane(), slot);
}

function handleSmartSlash(rawTxt) {
  const t = (rawTxt || '').trim();
  if (!t.startsWith('/')) return false;
  const sp = t.indexOf(' ');
  const cmd = (sp === -1 ? t : t.slice(0, sp)).toLowerCase();
  const args = sp === -1 ? '' : t.slice(sp + 1).trim();
  const hasArgs = args.length > 0;
  // /btw and Codex /side must never create a hanging transcript bubble; route to terminal side-question flow.
  if (isBtwCmd(cmd)) {
    const p = currentPane();
    if (cmd === '/side' && p && p.tool !== 'codex') return false;
    closeModals();
    if (hasArgs) { withBtw(() => sendBtwQuestion(args, cmd, p), p); return true; }
    openBtwModal(null, cmd);
    return true;
  }
  // Bare commands mapped to rich native Web UI panels
  if (!hasArgs) {
    if (cmd === '/model' || cmd === '/effort') { closeModals(); openModelModal(); return true; }
    if (cmd === '/status' || cmd === '/usage' || cmd === '/cost' || cmd === '/context' || cmd === '/quota' || cmd === '/credits') { closeModals(); openStatusModal(); return true; }
    if (cmd === '/diff') { closeModals(); switchTab('git_diff'); return true; }
    if (cmd === '/artifact' || cmd === '/artifacts') { closeModals(); openArtifactBrowser(); return true; }
    if (cmd === '/skills') { closeModals(); openSkillsModal('skills'); return true; }
    if (cmd === '/commands' || cmd === '/help') { closeModals(); openSkillsModal('commands'); return true; }
    if (cmd === '/export') { closeModals(); openHandoffModal(); return true; }
    if (cmd === '/copy') {
      if (lastTranscriptAssistant) copyText(lastTranscriptAssistant, '已复制最新回复');
      else if (lastPlainTail) copyText(lastPlainTail, '已复制终端输出');
      else toast('暂无可复制内容', true);
      return true;
    }
    // Interactive TUI overlays switch straight to Terminal tab + keypad
    if (TERM_OVERLAY_CMDS.has(cmd)) { openNativeSlashInTerm(cmd); return true; }
  }
  return false;
}

const DEFAULT_PROMPT_TEMPLATES = [
  { id: 'def_5why', name: '5WHY 排查报错', text: '请用 5WHY 方法排查当前报错的根因，并给出最小修复方案与验证步骤。' },
  { id: 'def_diff', name: '检查改动并跑单测', text: '请检查当前 git diff 的逻辑与边界情况，运行相关测试并汇报结果。' },
  { id: 'def_prog', name: '汇报阶段性进度', text: '请简要汇报当前已完成事项、阻塞点以及下一步计划。' },
  { id: 'def_handoff', name: '生成交接摘要', text: '请整理当前任务上下文、关键改动文件与待办事项，输出简洁的 Markdown 交接摘要。' },
];
let promptTemplates = DEFAULT_PROMPT_TEMPLATES.slice();
function setPromptTemplatesFromPrefs(list) {
  if (Array.isArray(list) && list.length) promptTemplates = list;
}
function openTemplatesModal() {
  renderTemplatesModal();
  document.getElementById('tplModal').classList.add('open');
}
function toggleAddTemplateForm(force) {
  const f = document.getElementById('tplAddForm');
  if (!f) return;
  const show = typeof force === 'boolean' ? force : (f.style.display === 'none');
  f.style.display = show ? 'block' : 'none';
  if (show) {
    const nm = document.getElementById('tplNewName');
    if (nm) nm.focus();
  }
}
function saveNewTemplate() {
  const nm = (document.getElementById('tplNewName') || {}).value || '';
  const tx = (document.getElementById('tplNewText') || {}).value || '';
  if (!nm.trim() || !tx.trim()) { toast('请输入模板名称和正文', true); return; }
  promptTemplates.unshift({ id: 'tpl_' + Date.now(), name: nm.trim().slice(0, 40), text: tx.trim().slice(0, 4000) });
  promptTemplates = promptTemplates.slice(0, 30);
  if (typeof syncPrefsPatch === 'function') syncPrefsPatch({ prompt_templates: promptTemplates });
  document.getElementById('tplNewName').value = '';
  document.getElementById('tplNewText').value = '';
  toggleAddTemplateForm(false);
  renderTemplatesModal();
  toast('已保存模板');
}
function deletePromptTemplate(id) {
  promptTemplates = promptTemplates.filter(t => t.id !== id);
  if (typeof syncPrefsPatch === 'function') syncPrefsPatch({ prompt_templates: promptTemplates });
  renderTemplatesModal();
}
function usePromptTemplate(id, sendNow) {
  const tpl = promptTemplates.find(t => t.id === id);
  if (!tpl) return;
  closeModals();
  if (sendNow) { sendDirectCommand(tpl.text); return; }
  const ta = document.getElementById('sendText');
  if (!ta) return;
  ta.value = ta.value.trim() ? (ta.value.replace(/\s+$/, '') + '\n\n' + tpl.text) : tpl.text;
  autoSizeComposer();
  ta.focus();
}
function renderTemplatesModal() {
  const body = document.getElementById('tplListBody');
  if (!body) return;
  if (!promptTemplates.length) { body.innerHTML = '<div class="empty" style="padding:28px">暂无模板，点击右上角新建</div>'; return; }
  body.innerHTML = promptTemplates.map(t => `<div class="tpl-card">
    <div class="tpl-card-head"><b>${esc(t.name)}</b><div class="row" style="gap:5px">
      <button type="button" class="btn btn-sm" onclick="usePromptTemplate('${esc(t.id)}',false)">填入</button>
      <button type="button" class="btn btn-sm btn-primary" onclick="usePromptTemplate('${esc(t.id)}',true)">发送</button>
      <button type="button" class="btn btn-sm btn-ghost" onclick="deletePromptTemplate('${esc(t.id)}')" title="删除">✕</button>
    </div></div>
    <div class="tpl-card-txt">${esc(t.text)}</div>
  </div>`).join('');
}

function insertCommand(txt){ const ta=document.getElementById('sendText'); ta.value=txt; autoSizeComposer(); ta.focus(); closeAc(); }
async function sendDirectCommand(txt){
  const p=currentPane(); if(!p)return;
  if (document.getElementById('queueSend').checked) {
    closeModals(); closeAc();
    const el = document.getElementById('sendText');
    stageDraft(p.remote_key, el, el.value ? el.value + '\n\n' + txt : txt);
    return;
  }
  const queue = document.getElementById('whenIdle').checked;
  if (!queue && handleSmartSlash(txt)) return;
  closeModals(); closeAc();
  const d=await apiCmd('send',{target:p.pane_id,text:txt,queue,mode:queue?'when_idle':'direct'},p.node_id);
  if(d&&d.ok) setTimeout(()=>{fetchPanes();refreshActiveTab();},350);
}
let activeSkillCat = 'all';
function openSkillsModal(defaultTab){
  const p=currentPane(); if(!p)return;
  if (defaultTab === 'commands' || defaultTab === 'skills') activeSkillTab = defaultTab;
  document.getElementById('skillsTitle').textContent=`${p.tool.toUpperCase()} 命令与 Skills (${p.node_id})`;
  document.getElementById('skillSearch').value='';
  document.getElementById('skTabCmd').classList.toggle('btn-active', activeSkillTab==='commands');
  document.getElementById('skTabSk').classList.toggle('btn-active', activeSkillTab==='skills');
  const cb = document.getElementById('skCatBar');
  if (cb) cb.style.display = activeSkillTab === 'commands' ? 'flex' : 'none';
  document.getElementById('skillsModal').classList.add('open');
  renderSkillsModal();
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
function _skModeBadge(mode, cmd) {
  const c = String(cmd || '').toLowerCase();
  if (c === '/btw' || c === '/side') return '<span class="sk-mode-tag btw">旁路</span>';
  if (mode === 'web') return '<span class="sk-mode-tag web">面板</span>';
  if (mode === 'term') return '<span class="sk-mode-tag term">终端</span>';
  if (mode === 'send') return '<span class="sk-mode-tag send">指令</span>';
  return '';
}
function renderSkillsModal(){
  const q=document.getElementById('skillSearch').value.trim().toLowerCase(), box=document.getElementById('skillsBody');
  let list=activeSkillTab==='commands'?skillCache.commands:skillCache.skills;
  if (activeSkillTab === 'commands' && activeSkillCat !== 'all') {
    list = list.filter(it => (it.cat || 'workflow') === activeSkillCat);
  }
  const f=q?list.filter(it=>((it.cmd||it.invoke||'')+' '+(it.usage||'')+' '+(it.desc||'')).toLowerCase().includes(q)):list;
  box.innerHTML=f.length?f.map(it=>{
    const inv=it.cmd||it.invoke;
    const isBtw = activeSkillTab === 'commands' && isBtwCmd(inv);
    const badge = activeSkillTab === 'commands' ? _skModeBadge(it.mode, inv) : '';
    const usage = (activeSkillTab === 'commands' && it.usage) ? `<span class="sk-usage">${esc(it.usage)}</span>` : '';
    const actLbl = isBtw ? '提问' : (it.mode === 'web' ? '打开' : (it.mode === 'term' ? '终端打开' : '发送'));
    return `<div class="skill-row"><div class="skill-main"><div><span class="skill-name">${esc(inv)}</span>${usage}${badge}${it.source?`<span class="tool-tag" style="margin-left:5px">${esc(it.source)}</span>`:''}</div><div class="skill-desc" title="${esc(it.desc)}">${esc(it.desc)}</div></div><div class="row"><button class="btn btn-sm" onclick="closeModals();insertCommand('${esc(inv)} ')">填入</button><button class="btn btn-sm btn-primary" onclick="sendDirectCommand('${esc(inv)}')">${actLbl}</button></div></div>`;
  }).join(''):'<div class="empty" style="padding:24px">无匹配结果</div>';
}
function updateAutocomplete(){
  const val=document.getElementById('sendText').value, pop=document.getElementById('acPop');
  if((!val.startsWith('/')&&!val.startsWith('$'))||val.includes('\n')||val.includes(' ')){pop.classList.remove('open');return;}
  const q=val.slice(1).toLowerCase();
  const all=[
    ...skillCache.commands.map(c=>({inv:c.cmd,desc:c.desc,usage:c.usage||'',mode:c.mode||''})),
    ...skillCache.skills.map(s=>({inv:s.invoke,desc:s.desc,usage:'',mode:''}))
  ].filter(it=>!q||it.inv.toLowerCase().includes(q)||it.usage.toLowerCase().includes(q)||it.desc.toLowerCase().includes(q)).slice(0,18);
  if(!all.length){pop.classList.remove('open');return;}
  pop.innerHTML=all.map(it=>`<div class="ac-item" onclick="insertCommand('${esc(it.inv)} ')"><span class="ac-cmd">${esc(it.inv)}${it.mode?_skModeBadge(it.mode,it.inv):''}</span><span class="ac-desc">${esc(it.desc)}</span></div>`).join('');
  pop.classList.add('open');
}
function closeAc(){ document.getElementById('acPop').classList.remove('open'); }
function refreshActiveTab(){
  if(activeTab==='transcript') fetchTranscript(true);
  else if(activeTab==='tail') fetchTail(false);
  else if(activeTab==='git_diff') fetchGitDiff('');
  else if(activeTab==='tool_info') fetchToolInfo();
  else if(activeTab==='events') fetchEvents();
  else if(activeTab==='queue') fetchQueue();
}
async function sendPrompt(afterDelay=false){
  if (typeof viewIsLocked === 'function' && viewIsLocked(currentPane())) { toast('会话正在更新，草稿已保留',true); return; }
  const p=currentPane(); if(!p)return;
  const ta=document.getElementById('sendText');
  const rawTxt = ta.value;
  const txt = typeof expandPasteTokens === 'function' ? expandPasteTokens(p.remote_key, rawTxt) : rawTxt;
  const curImgs = getCurPendingImgs();
  if (curImgs.some(im => im.status === 'uploading')) { toast('图片上传中，请稍候…', true); return; }
  if (curImgs.some(im => im.status === 'error')) { toast('存在上传失败的图片，请先移除或重试', true); return; }
  if(!txt.trim() && !curImgs.length){toast('请输入指令或粘贴图片',true);return;}
  if (document.getElementById('queueSend').checked) {
    const paths = curImgs.map(im => im.path).filter(Boolean);
    stageDraft(p.remote_key, ta, paths.concat([txt]).join('\n'));
    clearPasteChips(p.remote_key, 'sendPasteStrip');
    if (paths.length) clearPendingImgs(p.remote_key);
    return;
  }
  const wantQueue = document.getElementById('whenIdle').checked;
  if (!wantQueue && afterDelay !== true && typeof uxDeferSend === 'function' && uxDeferSend(p,rawTxt,curImgs)) return;
  if (!wantQueue && !curImgs.length && txt.trim().toLowerCase() === '/clear') {
    if (!confirm('确认向当前会话发送 /clear 清空对话上下文？')) return;
  }
  closeAc();
  if (!wantQueue && !curImgs.length && /^\/(?:btw|side)(?:\s|$)/i.test(txt.trim()) && typeof sendBtwQuestion !== 'function') {
    if (!await loadFeature('btw') || !sameView(p) || ta.value !== rawTxt || viewIsLocked(p)) return;
  }
  if (!wantQueue && !curImgs.length && handleSmartSlash(txt)) { pushPromptHistory(p.remote_key, txt); clearComposerDraft(p.remote_key); if (typeof clearPasteChips === 'function') clearPasteChips(p.remote_key, 'sendPasteStrip'); ta.value=''; setMdPreview(false); autoSizeComposer(); histIdx=-1; return; }
  const readyImgs = curImgs.filter(im => im.status === 'ready' && im.path);
  let payloadText = txt;
  if (readyImgs.length) {
    const imgLines = readyImgs.map(im => im.path).join('\n');
    payloadText = txt.trim()
      ? `请查看以下图片：\n${imgLines}\n\n${txt}`
      : `请查看以下图片并回复：\n${imgLines}`;
  }
  const snapImgs = readyImgs.map(im => ({ url: im.url, name: im.name, path: im.path, mime: im.mime }));
  const submit = beginSubmission(p.remote_key, rawTxt, readyImgs);
  if (!submit) return;
  if (!wantQueue && activeTab === 'transcript') {
    optimisticMsg = { key: p.remote_key, text: txt || `（已发送 ${readyImgs.length} 张图片）`, images: snapImgs, payloadText, ts: Date.now(), state: '发送中…', errMsg: '' };
    lastTranscriptSig = '';
    fetchTranscript(true);
  }
  let d;
  try {
    d = await apiCmd('send', {target:p.pane_id,text:payloadText,queue:wantQueue,mode:wantQueue?'when_idle':'direct'},p.node_id);
  } catch (_) {
    toast('发送结果未知，请先核对终端', true);
  } finally {
    pendingSubmissions.delete(p.remote_key);
  }
  if(d&&d.ok){
    pushPromptHistory(p.remote_key, txt || payloadText);
    const cleared = completeSubmission(submit, ta, 'sendPasteStrip');
    if (selectedKey !== p.remote_key) return;
    if (cleared) {
      histIdx = -1; histDraft = ''; histItems = [];
      setMdPreview(false); autoSizeComposer(); forceTailBottom=true;
    }
    if(d.queued) {
      optimisticMsg = null;
      toast(`已排队 #${d.queue_id}，可编辑、取消或立即发送`);
    } else {
      if (optimisticMsg && optimisticMsg.key === p.remote_key) optimisticMsg.state = '已送达，等待响应…';
      fastPollUntil = Date.now() + 10000;
    }
    await fetchQueue();
    fetchPanes();
    if(activeTab==='transcript') fetchTranscript(true);
    else if(activeTab==='tail') setTimeout(()=>fetchTail(false),180);
    else if(activeTab==='queue') renderQueueBox();
  } else {
    if (selectedKey !== p.remote_key) return;
    if (!wantQueue && activeTab === 'transcript') {
      optimisticMsg = { key: p.remote_key, text: txt || `（${readyImgs.length} 张图片）`, images: snapImgs, payloadText, ts: Date.now(), state: 'error', errMsg: (d && d.error) || '网络异常' };
      lastTranscriptSig = '';
      fetchTranscript(true);
    } else {
      optimisticMsg = null;
    }
  }
}
function retryOptimisticSend() {
  if (!optimisticMsg || optimisticMsg.key !== selectedKey) return;
  if (!confirm('请先核对终端。确认要重新发送当前输入框中的内容吗？')) return;
  sendPrompt();
}
function dismissOptimisticMsg() {
  optimisticMsg = null;
  lastTranscriptSig = '';
  if (activeTab === 'transcript') fetchTranscript(true);
}
async function sendApprove(dec){ const p=currentPane(); if(!p)return; if(typeof haptic==='function')haptic(12); await apiCmd('approve',{target:p.pane_id,decision:dec}); setTimeout(()=>{fetchPanes();refreshActiveTab();},300); }
async function sendCancel(){ const p=currentPane(); if(!p || !confirm('中断 '+p.node_id+' · '+p.session+' 的当前任务？'))return; if(typeof haptic==='function')haptic(12); await apiCmd('cancel',{target:p.pane_id}); setTimeout(()=>{fetchPanes();refreshActiveTab();},300); }
async function sendKey(k, silent){ const p=currentPane(); if(!p)return; await apiCmd('send_key',{target:p.pane_id,key:k},null,!!silent); setTimeout(()=>fetchTail(false),180); }
async function toggleMute(){ const p=currentPane(); if(!p)return; await apiCmd(p.muted?'unmute':'mute',{target:p.session}); fetchPanes(); }
let editingQueueId = 0;
function openEditQueueModal(id) {
  const it = queueItemsAll.find(x => Number(x.id) === Number(id));
  if (!it) { toast('未找到待编辑消息', true); return; }
  editingQueueId = Number(it.id);
  document.getElementById('editQueueIdTag').textContent = '#' + editingQueueId;
  const ta = document.getElementById('editQueueText');
  ta.value = it.text || '';
  document.getElementById('editQueueModal').classList.add('open');
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 20);
}
async function submitEditQueue(sendNow) {
  if (!editingQueueId) return;
  const txt = (document.getElementById('editQueueText').value || '').trim();
  if (!txt) { toast('消息内容不能为空', true); return; }
  const qid = editingQueueId;
  const d = await apiCmd('edit_queue', { id: qid, text: txt }, 'local');
  if (!d || !d.ok) return;
  if (sendNow) {
    const s = await apiCmd('send_queue_now', { id: qid }, 'local');
    if (s && s.ok) toast(`已保存并发送 #${qid}`);
  }
  editingQueueId = 0;
  closeModals();
  await fetchQueue();
  fetchPanes();
  if (activeTab === 'transcript') fetchTranscript(true);
}
document.getElementById('editQueueText').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    submitEditQueue(false);
  }
});
async function dropQueue(id){ await apiCmd('drop_queue',{id},'local'); await fetchQueue(); if(activeTab==='transcript') fetchTranscript(true); }
async function sendQueueNow(id){ const d=await apiCmd('send_queue_now',{id},'local'); if(d&&d.ok) toast(`已立即发送 #${id}`); await fetchQueue(); fetchPanes(); if(activeTab==='transcript') fetchTranscript(true); }
async function clearQueueHistory(){ await apiCmd('clear_queue_history',{},'local'); await fetchQueue(); }

const FOLDER_ICO = '<svg class="ico" viewBox="0 0 24 24"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
const FILE_ICO = '<svg class="ico" style="width:12px;height:12px" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
let dirState = { targetInputId: 'newCwd', node: 'local', path: '', parent: '', home: '', dirs: [], crumbs: [] };
function fmtBytes(n) {
  const v = Number(n || 0);
  if (v < 1024) return v + 'B';
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + 'K';
  if (v < 1024 * 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + 'M';
  return (v / (1024 * 1024 * 1024)).toFixed(1) + 'G';
}
function openDirPicker(inputId, nodeSelectId) {
  const p = currentPane();
  const node = nodeSelectId ? ((document.getElementById(nodeSelectId)||{}).value || 'local') : ((p && p.node_id) || 'local');
  dirState.targetInputId = inputId || 'newCwd';
  dirState.node = node;
  const tag = document.getElementById('dirNodeTag');
  if (tag) { tag.textContent = node; tag.className = node !== 'local' ? 'node-tag remote' : 'node-tag'; }
  toggleDirMkdir(false);
  const seed = ((document.getElementById(dirState.targetInputId)||{}).value || '').trim();
  document.getElementById('dirModal').classList.add('open');
  loadDirPicker(seed);
}
function closeDirPicker() {
  document.getElementById('dirModal').classList.remove('open');
  toggleDirMkdir(false);
}
async function loadDirPicker(path) {
  const grid = document.getElementById('dirGrid');
  const filesBox = document.getElementById('dirFiles');
  grid.innerHTML = '<div style="color:var(--muted);font-size:12px;padding:8px">读取目录中...</div>';
  const showHidden = document.getElementById('dirShowHidden').checked ? '1' : '0';
  const qs = `node=${encodeURIComponent(dirState.node)}&path=${encodeURIComponent(path||'')}&show_hidden=${showHidden}`;
  const data = await apiGet('/api/list_dir?' + qs);
  if (!data || !data.ok) {
    const errMsg = (data && data.error) || '读取目录失败';
    grid.innerHTML = `<div style="color:var(--err);font-size:12px;padding:8px">${esc(errMsg)}</div>`;
    if (path) toast(errMsg, true);
    return;
  }
  dirState.path = data.path || '';
  dirState.parent = data.parent || '';
  dirState.home = data.home || '';
  dirState.dirs = data.dirs || [];
  dirState.crumbs = data.breadcrumbs || [];
  document.getElementById('dirPathInput').value = dirState.path;
  document.getElementById('dirFootPath').textContent = dirState.path;
  document.getElementById('dirFootPath').title = dirState.path;
  document.getElementById('dirUpBtn').disabled = !dirState.parent;
  const crumbsEl = document.getElementById('dirCrumbs');
  crumbsEl.innerHTML = dirState.crumbs.map((c, i) => {
    const isLast = i === dirState.crumbs.length - 1;
    const sep = i > 0 ? '<span class="dir-crumb-sep">/</span>' : '';
    const lbl = c.label === '/' ? '/' : esc(c.label);
    return `${sep}<button type="button" class="dir-crumb${isLast?' active':''}" onclick="openCrumbAt(${i})">${lbl}</button>`;
  }).join('');
  const dirs = dirState.dirs;
  document.getElementById('dirDirCount').textContent = data.truncated ? `${dirs.length}/${data.dir_count||dirs.length}` : String(dirs.length);
  grid.innerHTML = dirs.length
    ? dirs.map((d, i) => `<button type="button" class="dir-btn" title="${esc(d.path)}" onclick="openDirAt(${i})">${FOLDER_ICO}<span class="dir-name">${esc(d.name)}</span>${d.is_git?'<span class="dir-git">git</span>':''}</button>`).join('')
    : '<div style="color:var(--muted);font-size:12px;padding:10px 4px">（当前目录无子目录）</div>';
  const files = data.files || [];
  document.getElementById('dirFileCount').textContent = String(data.file_count != null ? data.file_count : files.length);
  filesBox.innerHTML = files.length
    ? files.map(f => `<span class="dir-file-chip" title="${esc(f.name)} (${fmtBytes(f.size)})">${FILE_ICO}<span class="fn">${esc(f.name)}</span><span class="fs">${fmtBytes(f.size)}</span></span>`).join('')
    : '<span style="color:var(--muted);font-size:12px">（无文件或已隐藏）</span>';
}
function openDirAt(idx) { const d = dirState.dirs[idx]; if (d) loadDirPicker(d.path); }
function openCrumbAt(idx) { const c = dirState.crumbs[idx]; if (c) loadDirPicker(c.path); }
function dirJumpUp() { if (dirState.parent) loadDirPicker(dirState.parent); }
function dirJumpHome() { loadDirPicker(''); }
function dirJumpInput() { loadDirPicker(document.getElementById('dirPathInput').value.trim()); }
function selectDirPickerCurrent() {
  if (!dirState.path) { toast('请先选择一个有效目录', true); return; }
  const inp = document.getElementById(dirState.targetInputId);
  if (inp) inp.value = dirState.path;
  closeDirPicker();
  toast('已选择目录: ' + dirState.path);
}
function toggleDirMkdir(force) {
  const row = document.getElementById('dirMkdirRow');
  if (!row) return;
  const open = typeof force === 'boolean' ? force : !row.classList.contains('open');
  row.classList.toggle('open', open);
  if (open) {
    const inp = document.getElementById('dirNewName');
    inp.value = '';
    setTimeout(() => inp.focus(), 20);
  }
}
async function submitDirMkdir() {
  const name = (document.getElementById('dirNewName').value || '').trim();
  if (!name) { toast('请输入新目录名称', true); return; }
  const res = await apiCmd('mkdir', { parent: dirState.path, name }, dirState.node);
  if (res && res.ok) {
    toggleDirMkdir(false);
    loadDirPicker(res.path || dirState.path);
  }
}

function closeModals(){ document.querySelectorAll('.modal-bg').forEach(m=>m.classList.remove('open')); }
function toggleTerminalView() {
  if (!currentPane()) { toast('请先选择一个会话', true); return; }
  switchTab(activeTab === 'tail' ? 'transcript' : 'tail');
}
function openQuickNewTerminal() { openNewModal('bash'); }
function openNewModal(defaultTool){ fetchNodes().then(()=>{ const nt=document.getElementById('newTool'); if(nt && defaultTool) nt.value=defaultTool; document.getElementById('newModal').classList.add('open');document.getElementById('newName').focus();}); }
function openSubwinModal(mode){
  const p=currentPane(); if(!p)return;
  subwinMode=mode;
  document.getElementById('subwinTitle').textContent=mode==='split_h'?'左右分屏':mode==='split_v'?'上下分屏':'同目录新建对话';
  document.getElementById('swNameWrap').style.display=mode==='new_window'?'block':'none';
  document.getElementById('swName').value='';
  document.getElementById('swCwd').value=p.cwd||'';
  const swTool=document.getElementById('swTool');
  if(swTool && ['claude','codex','agy','agent','bash'].includes(p.tool)) swTool.value=p.tool;
  document.getElementById('subwinModal').classList.add('open');
}
function openRenameModal(){ const p=currentPane(); if(!p)return; document.getElementById('renameInput').value=p.session; document.getElementById('renameModal').classList.add('open'); document.getElementById('renameInput').focus(); }
function openKillModal(){ const p=currentPane(); if(!p)return; document.getElementById('killNode').textContent=p.node_id; document.getElementById('killName').textContent=p.session; document.getElementById('killModal').classList.add('open'); }
async function submitNewSession(){ const node=document.getElementById('newNode').value||'local'; const d=await apiCmd('new_session',{name:document.getElementById('newName').value.trim(),tool:document.getElementById('newTool').value,cwd:document.getElementById('newCwd').value.trim()},node); if(d&&d.ok){closeModals();document.getElementById('newName').value='';setTimeout(fetchPanes,700);} }
async function submitSubwin(){ const p=currentPane(); if(!p)return; const tool=document.getElementById('swTool').value, cwd=document.getElementById('swCwd').value.trim(); const d=subwinMode==='new_window'?await apiCmd('new_window',{session:p.session,window_name:document.getElementById('swName').value.trim(),tool,cwd}):await apiCmd('split_pane',{target:p.pane_id,direction:subwinMode==='split_v'?'v':'h',tool,cwd}); if(d&&d.ok){closeModals();setTimeout(async()=>{await fetchPanes();if(d.pane_id)selectPane(`${p.node_id}::${d.pane_id}`);},600);} }
async function zoomCurrentPane(){ const p=currentPane(); if(!p)return; await apiCmd('zoom_pane',{target:p.pane_id}); setTimeout(()=>fetchTail(false),300); }
async function killCurrentPane(){ const p=currentPane(); if(!p)return; const sibs=allSessionPanes.filter(x=>x.node_id===p.node_id&&x.session===p.session); if(!confirm(`确认关闭 ${sibs.length<=1?'整个会话 '+p.session:'子窗格 '+p.pane_id}？`))return; const d=await apiCmd('kill_pane',{target:p.pane_id}); if(d&&d.ok){selectedKey=null;setTimeout(async()=>{await fetchPanes();const r=allSessionPanes.find(x=>x.node_id===p.node_id&&x.session===p.session);if(r)selectPane(r.remote_key);},500);} }
async function submitRename(){ const p=currentPane(); if(!p)return; const d=await apiCmd('rename_session',{old_name:p.session,new_name:document.getElementById('renameInput').value.trim()}); if(d&&d.ok){closeModals();setTimeout(fetchPanes,500);} }
async function submitKill(){ const p=currentPane(); if(!p)return; const d=await apiCmd('kill_session',{session:p.session}); if(d&&d.ok){closeModals();selectedKey=null;mobileBackToList();setTimeout(fetchPanes,500);} }
async function logout(){ await fetch('/api/auth/logout',{method:'POST'}); window.location.href='/login'; }

let promptHistMap = {};
try { promptHistMap = JSON.parse(localStorage.getItem('aip_prompt_hist') || '{}') || {}; } catch (e) { promptHistMap = {}; }
let lastTranscriptUserMsgs = [], histIdx = -1, histDraft = '', histItems = [];
let lastTranscriptPrompts = [], activePromptIdx = -1, pendingJumpIdx = null, lastPromptsSig = '';
let promptsPanelOpen = (function(){ try { return localStorage.getItem('ai_panel_prompts_open') !== '0'; } catch (_) { return true; } })();
let currentInteractivePrompt = null, currentInteractiveKey = '', lastInteractiveSig = '', ipBusy = false, ipProbeTs = 0, ipProbeSeq = 0;

function dedupeRepeatedTextClient(parts) {
  const cleaned = parts.map(p => String(p||'').replace(/\s+/g,' ').trim()).filter(Boolean);
  if (!cleaned.length) return '';
  const n = cleaned.length;
  if (n >= 2 && n % 2 === 0 && cleaned.slice(0, n/2).join('\n') === cleaned.slice(n/2).join('\n')) {
    return cleaned.slice(0, n/2).join(' ');
  }
  const joined = cleaned.join(' ');
  const words = joined.split(' ');
  if (words.length >= 4 && words.length % 2 === 0) {
    const h = words.length / 2;
    if (words.slice(0, h).join(' ') === words.slice(h).join(' ')) return words.slice(0, h).join(' ');
  }
  return joined;
}
function parseInteractivePromptClient(rawText) {
  if (!rawText) return null;
  const lines = String(rawText).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').split(/\r?\n/);
  const nonEmpty = lines.map(l => l.replace(/\s+$/,'')).filter(l => l.trim());
  if (!nonEmpty.length) return null;
  const tailStr = nonEmpty.slice(-36).join('\n');
  if (/>\s*_?\s*Session status\b|←\/→\s*tabs\b.*esc\s+close|Context window:\s*\[|Weekly limit:\s*\[|\bspace\s*,?\s*enter\s*,?\s*(?:or\s+)?esc\s+to\s+dismiss\b|\bpress\s+(?:space|enter|esc)\b.{0,24}\bto\s+dismiss\b|\bUsage:\s*\/(?:btw|side)\b/i.test(tailStr)) return null;
  const win = lines.slice(-75);
  const divIdxs = [];
  for (let i = 0; i < win.length; i++) {
    const st = win[i].trim();
    if (st.length >= 20 && /^[─━═\-]+$/.test(st)) divIdxs.push(i);
  }
  const unnumLineRe = /^\s*[❯>›]?\s*(?:Chat about this|Type something\.?|Other)\s*$/im;
  const composerFooterRe = /\?\s+for\s+shortcuts|press\s+esc\s+again\s+to\s+rewind|esc\s+to\s+interrupt|auto\s*[·•]\s*gemini/i;
  const menuNavRe = /↑\s*\/\s*↓\s+to\s+(?:navigate|select|choose|move)|←\s*\/\s*→\s+to\s+(?:adjust|change|select|cycle)|(?:enter|return)\s+to\s+(?:confirm|submit|select)|space\s+to\s+(?:select|toggle)/i;
  let block = win;
  if (divIdxs.length) {
    const opt1Re = /^\s*[❯>›]?\s*1\.\s+/;
    const hdrRe = /ask\s*[·•]\s*question\s+\d+|select\s+model|choose\s+(?:the\s+)?(?:default\s+)?model|do you trust|do you want to|☐|←.*→/i;
    const stopRe = /^\s*(?:●\s|✻\s|✢\s|▸\s*Thought for\s|Thought for\s|›\s)/i;
    block = win.slice(divIdxs[divIdxs.length - 1] + 1);
    const bottomTxt = block.join('\n');
    const isMenuTail = unnumLineRe.test(bottomTxt) || menuNavRe.test(bottomTxt);
    if (composerFooterRe.test(bottomTxt) && !isMenuTail && !block.some(ln => opt1Re.test(ln))) return null;
    if (isMenuTail && !block.some(ln => opt1Re.test(ln))) {
      const prevs = divIdxs.slice(0, -1).slice(-4).reverse();
      for (const pd of prevs) {
        const cand = win.slice(pd + 1);
        const firstNon = (cand.find(l => l.trim()) || '').trim();
        if (stopRe.test(firstNon)) break;
        if (cand.some(ln => opt1Re.test(ln) || hdrRe.test(ln))) {
          block = cand;
          if (cand.some(ln => opt1Re.test(ln))) break;
        }
      }
      if (
        !block.some(ln => opt1Re.test(ln))
        && unnumLineRe.test(bottomTxt)
        && win.some(ln => opt1Re.test(ln))
      ) {
        let opt1I = -1;
        for (let i = win.length - 1; i >= 0; i--) { if (opt1Re.test(win[i])) { opt1I = i; break; } }
        let startI = opt1I;
        for (let j = opt1I - 1; j >= Math.max(0, opt1I - 10); j--) {
          const stJ = win[j].trim();
          if (stopRe.test(stJ) || divIdxs.includes(j)) { startI = j + 1; break; }
          if (stJ) startI = j;
        }
        block = win.slice(startI);
      }
    }
  }
  const blockText = block.join('\n');
  const hasUnnumOpt = unnumLineRe.test(blockText);
  const hasMenuNav = menuNavRe.test(blockText);
  const hasHint = hasMenuNav || hasUnnumOpt || /(?:enter|return) to (?:continue|proceed|acknowledge|dismiss)|esc to (?:cancel|exit|go back)|ask\s*[·•]\s*question\s+\d+|select\s+model|choose\s+(?:the\s+)?(?:default\s+)?model/i.test(blockText);
  if (!hasHint && !/do you trust the contents of this project|do you want to (?:proceed|continue|run|allow)/i.test(blockText)) return null;
  let title = '', question = '', hint = '', hasSubmit = false, hasLr = /←\s*\/\s*→|left\/right/i.test(blockText), multi = false, cursorIdx = -1;
  const options = [];
  const optRe = /^\s*([❯>›])?\s*(\d+)\.\s*(\[[\s✔✓xX]\])?\s*(.+)$/;
  const unnumOptRe = /^\s*([❯>›])?\s*((?:Chat about this|Type something\.?|Other))\s*$/i;
  const submitRe = /^\s*([❯>›])?\s*(?:Submit|Confirm|提交|确认)\s*$/i;
  const trustRe = /^\s*([❯>›])?\s*((?:Yes,.*|No,.*))$/i;
  const hintRe = /↑\s*\/\s*↓|←\s*\/\s*→|(?:enter|return) to (?:confirm|submit|select|continue|proceed|acknowledge|dismiss)|esc to (?:cancel|exit|go back)|space to (?:select|toggle)|enter confirm/i;
  const titleRe = /^\s*((?:Ask\s*[·•]\s*Question\s+\d+|Select\s+model|Choose\s+(?:the\s+)?(?:default\s+)?model).*?)\s*$/i;
  const divLineRe = /^[─━═\-]{12,}$/;
  let curParts = [];
  const flush = () => {
    if (options.length && curParts.length) options[options.length - 1].label = dedupeRepeatedTextClient(curParts).slice(0, 240);
    curParts = [];
  };
  for (const ln of block) {
    const st = ln.trim();
    if (!st || divLineRe.test(st)) continue;
    if (hintRe.test(st)) { flush(); hint = st.slice(0, 160); continue; }
    const mt = st.match(titleRe);
    if (mt && !options.length) { title = mt[1].trim(); continue; }
    const ms = ln.match(submitRe);
    if (ms && options.length) { flush(); hasSubmit = true; if (ms[1]) cursorIdx = options.length; continue; }
    const mo = ln.match(optRe);
    if (mo) {
      flush();
      const chk = mo[3] || '';
      const isChecked = !!(chk && /[✔✓xX]/.test(chk));
      if (chk) multi = true;
      const isCur = !!mo[1];
      if (isCur) cursorIdx = options.length;
      options.push({ num: Number(mo[2]), label: '', checked: isChecked, selected: isCur });
      curParts = [mo[4].trim()];
      continue;
    }
    if (options.length) {
      const mu = ln.match(unnumOptRe);
      if (mu) {
        flush();
        const isCur = !!mu[1];
        if (isCur) cursorIdx = options.length;
        options.push({ num: options[options.length - 1].num + 1, label: mu[2].trim().slice(0, 120), checked: false, selected: isCur });
        continue;
      }
    }
    if (options.length && !hasSubmit && (/^  |\t/.test(ln))) { curParts.push(st); continue; }
    if (!options.length && !question) question = st.slice(0, 200);
    else if (!options.length && question && st !== title) question = (question + ' ' + st).slice(0, 240);
  }
  flush();
  if (!options.length) {
    for (const ln of block) {
      const m = ln.match(trustRe);
      if (m) {
        const isCur = !!m[1];
        if (isCur) cursorIdx = options.length;
        options.push({ num: options.length + 1, label: m[2].trim().slice(0, 180), checked: false, selected: isCur });
      }
    }
  }
  if (!options.length) {
    if (hint && /\b(?:enter|return)\s+to\s+(?:continue|proceed|confirm|acknowledge|dismiss)\b/i.test(hint) && !/esc to interrupt/i.test(blockText)) {
      const msgLines = block.map(l => l.trim()).filter(l => l && !hintRe.test(l));
      const ackOpts = [{ num: 1, label: '继续 (Enter)', key: 'enter', checked: false, selected: true }];
      if (/\besc\s+to\s+(?:cancel|exit|dismiss|go back)\b/i.test(hint)) {
        ackOpts.push({ num: 2, label: '取消 (Esc)', key: 'esc', checked: false, selected: false });
      }
      return { kind: 'ack', title: '等待确认继续', question: msgLines.join(' ').slice(0, 640), multi: false, has_submit: false, has_lr: false, cursor_idx: -1, options: ackOpts, hint };
    }
    return null;
  }
  if (cursorIdx < 0 && !multi && !title && !hasSubmit && !hasMenuNav && !hasUnnumOpt) return null;
  if (!multi && /多选|multiple/i.test(question)) multi = true;
  return { kind: /model/i.test(title) ? 'model_picker' : ((title || hasSubmit || multi) ? 'ask_question' : 'choice'), title: title || '等待选择', question, multi, has_submit: hasSubmit, has_lr: hasLr, cursor_idx: cursorIdx, options, hint };
}
const dismissedPromptSigs = {};
function dismissInteractivePrompt(ownerKey) {
  const k = ownerKey || currentInteractiveKey || selectedKey || '';
  if (k && lastInteractiveSig) dismissedPromptSigs[k] = lastInteractiveSig;
  const card = document.getElementById('interactivePromptCard');
  if (card) card.classList.remove('open');
}
async function probeInteractivePromptFromTail(p) {
  if (!p) return;
  const key = p.remote_key;
  if (key !== selectedKey) return;
  if (Date.now() - ipProbeTs < 4000) return;
  ipProbeTs = Date.now();
  const pSeq = ++ipProbeSeq;
  const data = await apiGet(`/api/tail?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&lines=50`);
  if (!data || !data.ok || pSeq !== ipProbeSeq || selectedKey !== key) return;
  lastPlainTail = data.text || '';
  renderInteractivePrompt(parseInteractivePromptClient(lastPlainTail), key);
}
function renderInteractivePrompt(ip, ownerKey) {
  const card = document.getElementById('interactivePromptCard');
  if (!card) return;
  const boundKey = (ownerKey !== undefined && ownerKey !== null) ? String(ownerKey) : String(selectedKey || '');
  // Strictly refuse to render stale prompts belonging to a different session.
  if (boundKey && selectedKey && boundKey !== selectedKey) return;
  if (!ip || !ip.options || !ip.options.length || !boundKey) {
    currentInteractivePrompt = null;
    currentInteractiveKey = '';
    if (boundKey) delete dismissedPromptSigs[boundKey];
    if (lastInteractiveSig !== '') { card.classList.remove('open'); card.innerHTML = ''; card.removeAttribute('data-owner-key'); lastInteractiveSig = ''; }
    if (typeof syncWsActionButtons === 'function') syncWsActionButtons(currentPane());
    return;
  }
  currentInteractivePrompt = ip;
  currentInteractiveKey = boundKey;
  if (typeof syncWsActionButtons === 'function') syncWsActionButtons(currentPane());
  card.setAttribute('data-owner-key', boundKey);
  const canShow = activeTab === 'transcript' || activeTab === 'tail';
  const sig = JSON.stringify([boundKey, ip.title, ip.question, ip.cursor_idx, ip.has_submit, ip.options.map(o => [o.num, o.checked, o.selected, o.label.slice(0, 60)])]);
  if (dismissedPromptSigs[boundKey] === sig) { lastInteractiveSig = sig; card.classList.remove('open'); return; }
  if (sig === lastInteractiveSig) { card.classList.toggle('open', canShow); return; }
  lastInteractiveSig = sig;
  const escKey = esc(boundKey);
  const isAck = ip.kind === 'ack';
  const optsHtml = ip.options.map((o, i) => {
    const isFocused = ip.cursor_idx === i || o.selected;
    const mark = isAck ? (o.key === 'esc' ? '⎋' : '↵') : (ip.multi ? (o.checked ? '[✓]' : '[ ]') : `${o.num}.`);
    const tip = o.key ? `点击发送 ${o.key.toUpperCase()}` : `点击选中/切换第 ${o.num} 项`;
    return `<button type="button" class="ip-opt${o.checked?' checked':''}${isFocused?' focused':''}" onclick="chooseInteractiveOption(${i},'${escKey}')" title="${esc(tip)}"><span class="ip-opt-mark">${isFocused&&!isAck?'❯ ':''}${esc(mark)}</span><span class="ip-opt-text">${esc(o.label)}</span></button>`;
  }).join('');
  const subBtn = ip.has_submit
    ? `<button type="button" class="btn btn-sm btn-primary" onclick="submitInteractivePrompt('${escKey}')">${ip.cursor_idx === ip.options.length ? '❯ ' : ''}提交 Submit</button>`
    : '';
  const navKeyBtns = isAck
    ? `<button type="button" class="kbtn" onclick="sendInteractiveKey('enter','${escKey}')" title="回车继续">Enter</button><button type="button" class="kbtn" onclick="sendInteractiveKey('esc','${escKey}')" title="取消">Esc</button><button type="button" class="kbtn" onclick="dismissInteractivePrompt('${escKey}')" title="仅在面板隐藏此卡片（不向终端按键）">×</button>`
    : `<button type="button" class="kbtn" onclick="sendInteractiveKey('up','${escKey}')" title="上移">↑</button><button type="button" class="kbtn" onclick="sendInteractiveKey('down','${escKey}')" title="下移">↓</button>${ip.has_lr ? `<button type="button" class="kbtn" onclick="sendInteractiveKey('left','${escKey}')" title="左/降低强度">←</button><button type="button" class="kbtn" onclick="sendInteractiveKey('right','${escKey}')" title="右/提高强度">→</button>` : ''}<button type="button" class="kbtn" onclick="sendInteractiveKey('space','${escKey}')" title="空格切换">Space</button><button type="button" class="kbtn" onclick="sendInteractiveKey('enter','${escKey}')" title="回车确认">Enter</button><button type="button" class="kbtn" onclick="sendInteractiveKey('esc','${escKey}')" title="取消">Esc</button><button type="button" class="kbtn" onclick="dismissInteractivePrompt('${escKey}')" title="仅在面板隐藏此卡片（不向终端按键）">×</button>`;
  card.innerHTML = `<div class="ip-inner">
    <div class="ip-head">
      <span class="ip-title"><span class="dot waiting_input"></span>${esc(ip.title || '等待选择')}${ip.multi?' · 可多选':''}</span>
      <div class="row" style="gap:4px">${navKeyBtns}</div>
    </div>
    ${ip.question ? `<div class="ip-q">${esc(ip.question)}</div>` : ''}
    <div class="ip-opts">${optsHtml}</div>
    <div class="ip-actions">
      <span class="ip-hint">${esc(ip.hint || '点击选项即可远程操控终端菜单')}</span>
      <div class="row" style="gap:6px">${subBtn}<button type="button" class="btn btn-sm" onclick="sendInteractiveKey('esc','${escKey}')">取消</button></div>
    </div>
  </div>`;
  card.classList.toggle('open', canShow);
}
async function sendKeySeq(keys, ownerKey) {
  const p = currentPane();
  if (!p || ipBusy) return;
  const targetKey = p.remote_key;
  if (ownerKey && ownerKey !== targetKey) { toast('会话已切换，已取消过期选项操作', true); return; }
  if (currentInteractiveKey && currentInteractiveKey !== targetKey) { toast('选项与当前会话不匹配，已刷新', true); renderInteractivePrompt(null, ''); return; }
  const targetNode = p.node_id, targetPane = p.pane_id;
  ipBusy = true;
  try {
    for (let i = 0; i < keys.length; i++) {
      if (!sameView(p) || viewIsLocked(p)) return;
      const result=await apiCmd('send_key', {target:targetPane, instance:p.instance, key:keys[i]}, targetNode, true).catch(()=>null);
      if (!result?.ok) return toast(result?.error || '按键状态未知，请检查终端', true);
      if (i + 1 < keys.length) await new Promise(r => setTimeout(r, 70));
    }
    if (selectedKey !== targetKey) return;
    ipProbeTs = 0;
    fastPollUntil = Date.now() + 6000;
    setTimeout(() => {
      if (selectedKey !== targetKey) return;
      if (activeTab === 'tail') fetchTail(false);
      else if (activeTab === 'transcript') fetchTranscript(true);
      fetchPanes();
    }, 260);
    setTimeout(() => {
      if (selectedKey !== targetKey) return;
      ipProbeTs = 0;
      if (activeTab === 'transcript') fetchTranscript(true);
      else if (activeTab === 'tail') fetchTail(false);
    }, 800);
  } finally {
    ipBusy = false;
  }
}
async function sendInteractiveKey(k, ownerKey) { await sendKeySeq([k], ownerKey); }
async function chooseInteractiveOption(idx, ownerKey) {
  const p = currentPane();
  if (!p || !currentInteractivePrompt || currentInteractiveKey !== p.remote_key) return;
  if (ownerKey && ownerKey !== p.remote_key) return;
  const ip = currentInteractivePrompt;
  if (!ip.options || idx < 0 || idx >= ip.options.length) return;
  if (ip.options[idx].key) {
    if (typeof haptic === 'function') haptic(12);
    const key=String(ip.options[idx].key);
    if (p.status==='waiting_input' && /^[yn]$/i.test(key)) return requestApproval(p,key.toLowerCase());
    await sendKeySeq([key], p.remote_key);
    return;
  }
  if (ip.cursor_idx >= 0) {
    const delta = idx - ip.cursor_idx;
    const keys = [];
    const dir = delta > 0 ? 'down' : 'up';
    for (let i = 0; i < Math.abs(delta); i++) keys.push(dir);
    keys.push('enter');
    await sendKeySeq(keys, p.remote_key);
  } else {
    const num = String(ip.options[idx].num);
    if (/^[1-9]$/.test(num)) await sendKeySeq([num], p.remote_key);
    else toast('未能识别当前光标位置，请用卡片右上角 ↑/↓/Enter 操作', true);
  }
}
async function submitInteractivePrompt(ownerKey) {
  const p = currentPane();
  if (!p || !currentInteractivePrompt || currentInteractiveKey !== p.remote_key) return;
  if (ownerKey && ownerKey !== p.remote_key) return;
  const ip = currentInteractivePrompt;
  if (!ip.options) return;
  if (ip.cursor_idx >= 0 && ip.has_submit) {
    const delta = ip.options.length - ip.cursor_idx;
    const keys = [];
    const dir = delta > 0 ? 'down' : 'up';
    for (let i = 0; i < Math.abs(delta); i++) keys.push(dir);
    keys.push('enter');
    await sendKeySeq(keys, p.remote_key);
  } else {
    await sendKeySeq(['enter'], p.remote_key);
  }
}
function pushPromptHistory(key, text) {
  const t = String(text || '').trim();
  if (!key || !t) return;
  const arr = Array.isArray(promptHistMap[key]) ? promptHistMap[key] : [];
  const filtered = arr.filter(x => x !== t);
  filtered.unshift(t);
  promptHistMap[key] = filtered.slice(0, 40);
  if (typeof scheduleLocalSave === 'function') {
    scheduleLocalSave('prompt_hist', () => { try { localStorage.setItem('aip_prompt_hist', JSON.stringify(promptHistMap)); } catch (e) {} }, 400);
  } else {
    try { localStorage.setItem('aip_prompt_hist', JSON.stringify(promptHistMap)); } catch (e) {}
  }
}
function buildRecallItems(p) {
  if (!p) return [];
  const out = [], seen = new Set();
  const push = (text, meta) => {
    const t = String(text || '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    out.push({ text: t, meta: meta || '' });
  };
  // 1. Unsent/pending queued messages first (newest first).
  panePendingQueue(p).slice().reverse().forEach(it => push(it.text, `未发送 #${it.id}`));
  // 2. Sent commands recorded in browser history for this session.
  (Array.isArray(promptHistMap[p.remote_key]) ? promptHistMap[p.remote_key] : []).forEach(t => push(t, ''));
  // 3. Fallback: recent user messages from live transcript.
  lastTranscriptUserMsgs.forEach(t => push(t, ''));
  return out;
}
