/* ---- Collapsible Left Sidebar & Multi-Session Split-Screen Layout ---- */

const _LEFT_COL_KEY = 'aip_left_collapsed_v1';
const _LAYOUTS_KEY = 'aip_layouts_v1';
const _WS_TABS_KEY = 'aip_ws_tabs_v1';
const _WS_MAX_TABS = 12;

const ML_PRESETS = [
  { id: 'split_2h', label: '左右', name: '左右并列', count: 2, cls: 'ml-p-2h', cells: ['1', '2'] },
  { id: 'split_2v', label: '上下', name: '上下排列', count: 2, cls: 'ml-p-2v', cells: ['1', '2'] },
  { id: 'split_3h', label: '三列', name: '三窗并列', count: 3, cls: 'ml-p-3h', cells: ['1', '2', '3'] },
  { id: 'split_3l', label: '主次', name: '三窗主次', count: 3, cls: 'ml-p-3l', cells: ['1', '2', '3'] },
  { id: 'split_4', label: '四格', name: '四窗宫格', count: 4, cls: 'ml-p-4', cells: ['1', '2', '3', '4'] },
];

let leftCollapsed = (function(){
  try { return localStorage.getItem(_LEFT_COL_KEY) === '1'; } catch (_) { return false; }
})();

let mlState = (function(){
  try {
    const raw = JSON.parse(localStorage.getItem(_LAYOUTS_KEY) || '{}');
    if (raw && Array.isArray(raw.list)) {
      return { activeId: raw.activeId || null, list: raw.list.filter(x => x && x.id && x.preset) };
    }
  } catch (_) {}
  return { activeId: null, list: [] };
})();

let multiLayoutActive = false;
let mlFocusedSlot = 0;
let mlDragFromSlot = -1;
let mlModalPreset = 'split_2h';
let mlRuntime = []; // [{ reqSeq, busy, sig, lastDraft, paneListSig }]
let wsOpenTabs = (function(){
  try {
    const arr = JSON.parse(localStorage.getItem(_WS_TABS_KEY) || '[]');
    return Array.isArray(arr) ? arr.filter(k => typeof k === 'string' && k).slice(0, _WS_MAX_TABS) : [];
  } catch (_) { return []; }
})();
let _lastWsTabBarSig = '';

function _saveWsTabs() {
  try { localStorage.setItem(_WS_TABS_KEY, JSON.stringify(wsOpenTabs)); } catch (_) {}
}

function ensureWsTab(key) {
  const k = String(key || '').trim();
  if (!k) return;
  if (!wsOpenTabs.includes(k)) {
    if (wsOpenTabs.length >= _WS_MAX_TABS) {
      const dropIdx = wsOpenTabs.findIndex(x => x !== selectedKey);
      wsOpenTabs.splice(dropIdx >= 0 ? dropIdx : 0, 1);
    }
    wsOpenTabs.push(k);
    _saveWsTabs();
  }
  renderWsTabBar();
}

function _wsShortNode(nid) {
  if (!nid || nid === 'local') return '';
  const tail = String(nid).split('-').pop() || nid;
  return tail.slice(0, 8);
}

function renderWsTabBar() {
  const bar = document.getElementById('wsTabBar');
  const scrollEl = document.getElementById('wsTabScroll');
  if (!bar || !scrollEl) return;
  const shouldShow = (wsOpenTabs.length > 0 || mlState.list.length > 0 || !!selectedKey);
  bar.style.display = shouldShow ? 'flex' : 'none';
  if (!shouldShow) return;

  // Detect duplicate session names across open tabs so sub-windows stay distinguishable.
  const nameCounts = {};
  wsOpenTabs.forEach(k => {
    const p = _mlFindPane(k);
    if (p && p.session) nameCounts[p.session] = (nameCounts[p.session] || 0) + 1;
  });

  const activeLay = multiLayoutActive ? _mlActiveLayout() : null;
  const sigParts = [
    multiLayoutActive ? 'ML:' + (activeLay ? activeLay.id : '') : 'S:' + (selectedKey || ''),
    wsOpenTabs.map(k => {
      const p = _mlFindPane(k);
      const ur = (typeof unreadPanesMap !== 'undefined' && unreadPanesMap[k]) ? '1' : '0';
      return `${k}:${p ? p.status + ':' + p.session : 'off'}:${ur}`;
    }).join(','),
    mlState.list.map(l => `${l.id}:${l.name}:${l.preset}`).join(','),
  ];
  const sig = sigParts.join('|');
  if (sig === _lastWsTabBarSig) return;
  _lastWsTabBarSig = sig;

  const sessHtml = wsOpenTabs.map(k => {
    const p = _mlFindPane(k);
    const isAct = !multiLayoutActive && selectedKey === k;
    const st = p ? p.status : 'idle';
    const baseName = p ? p.session : (k.split('::')[1] || k);
    const dupSuffix = (p && nameCounts[p.session] > 1 && (p.window_index || p.pane_index)) ? ` · w${p.window_index || 1}.p${p.pane_index || 1}` : '';
    const nodeBadge = (p && p.node_id && p.node_id !== 'local') ? `<span class="wt-node">${esc(_wsShortNode(p.node_id))}</span>` : '';
    const unreadCls = (!isAct && typeof unreadPanesMap !== 'undefined' && unreadPanesMap[k]) ? ' has-unread' : '';
    const safeK = k.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const tip = p ? `${p.node_id} · ${p.session} (${p.tool} · ${STATE_LABEL[st] || st})` : `${k} (离线/已关闭)`;
    return `<div class="wt-item${isAct ? ' active' : ''}${unreadCls}" title="${esc(tip)}">
      <button type="button" class="wt-btn" onclick="activateWsSessionTab('${esc(safeK)}')"><span class="dot ${esc(st)}"></span><span class="wt-lbl">${esc(baseName + dupSuffix)}</span>${nodeBadge}</button>
      <button type="button" class="wt-x" onclick="closeWsSessionTab('${esc(safeK)}',event)" title="关闭此窗口标签">×</button>
    </div>`;
  }).join('');

  const layHtml = mlState.list.map(it => {
    const isAct = !!(activeLay && activeLay.id === it.id);
    const safeId = String(it.id).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const urgCnt = (it.slots || []).reduce((acc, s) => {
      const sp = s && s.key ? _mlFindPane(s.key) : null;
      return acc + ((sp && (sp.status === 'waiting_input' || sp.status === 'error')) ? 1 : 0);
    }, 0);
    const urgBadge = urgCnt > 0 ? `<span class="wt-urg-badge" title="${urgCnt} 个窗格待审批或异常">${urgCnt}</span>` : '';
    return `<div class="wt-item is-layout${isAct ? ' active' : ''}" title="${esc(_mlGetPreset(it.preset).name)}（点击切换分屏布局）">
      <button type="button" class="wt-btn" onclick="activateMultiLayout('${esc(safeId)}')"><span class="wt-grid-ico">⊞</span><span class="wt-lbl">${esc(it.name)}</span>${urgBadge}</button>
      <button type="button" class="wt-x" onclick="deleteMultiLayout('${esc(safeId)}',event)" title="删除此布局">×</button>
    </div>`;
  }).join('');

  const sep = (sessHtml && layHtml) ? '<span class="wt-sep" aria-hidden="true"></span>' : '';
  scrollEl.innerHTML = sessHtml + sep + layHtml;
  const actEl = scrollEl.querySelector('.wt-item.active');
  if (actEl) { try { actEl.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) {} }
}

function activateWsSessionTab(key) {
  if (!key) return;
  if (multiLayoutActive) {
    multiLayoutActive = false;
    _syncMultiModeUI();
  }
  selectPane(key);
}

function closeWsSessionTab(key, ev) {
  if (ev) ev.stopPropagation();
  const idx = wsOpenTabs.indexOf(key);
  if (idx < 0) return;
  wsOpenTabs.splice(idx, 1);
  _saveWsTabs();
  if (!multiLayoutActive && selectedKey === key) {
    if (wsOpenTabs.length) {
      const nextKey = wsOpenTabs[Math.min(idx, wsOpenTabs.length - 1)];
      selectPane(nextKey);
      return;
    }
    if (mlState.list.length) {
      activateMultiLayout(mlState.activeId || mlState.list[0].id);
      return;
    }
    selectedKey = null;
    updateDetailHeader();
    renderList();
  }
  renderWsTabBar();
}

function _mlBuildPoolFromTabs() {
  const pool = [];
  if (selectedKey && _mlFindPane(selectedKey)) pool.push(selectedKey);
  wsOpenTabs.forEach(k => { if (!pool.includes(k) && _mlFindPane(k)) pool.push(k); });
  panes.forEach(p => { if (p.status !== 'shell' && !pool.includes(p.remote_key)) pool.push(p.remote_key); });
  return pool;
}

function quickSplitFromTabs(presetId) {
  const pr = _mlGetPreset(presetId);
  const qid = 'ml_quick_' + pr.id;
  const pool = _mlBuildPoolFromTabs();
  let lay = mlState.list.find(x => x.id === qid);
  if (!lay) {
    lay = { id: qid, name: pr.name, preset: pr.id, slots: [] };
    mlState.list.push(lay);
  }
  lay.preset = pr.id;
  lay.slots = [];
  for (let i = 0; i < pr.count; i++) {
    lay.slots.push({ key: pool[i] || '', tab: 'transcript' });
  }
  mlState.activeId = qid;
  multiLayoutActive = true;
  mlFocusedSlot = 0;
  _mlSaveState();
  _syncMultiModeUI();
  renderMultiLayout(true);
  const filled = lay.slots.filter(s => s.key).length;
  toast(`已切换「${pr.name}」，自动填入 ${filled}/${pr.count} 个会话`);
}

function mlFillFromOpenTabs() {
  const lay = _mlActiveLayout();
  if (!lay) return;
  _mlEnsureSlots(lay);
  const pool = _mlBuildPoolFromTabs();
  let filled = 0;
  for (let i = 0; i < lay.slots.length; i++) {
    lay.slots[i].key = pool[i] || '';
    if (lay.slots[i].key) filled++;
    const rt = mlRuntime[i];
    if (rt) { rt.reqSeq++; rt.busy = false; rt.sig = ''; }
  }
  _mlSaveState();
  renderMultiLayout(true);
  toast(`已从上方标签填入 ${filled}/${lay.slots.length} 个会话`);
}

function _mlSaveState() {
  if (typeof scheduleLocalSave === 'function') {
    scheduleLocalSave('ml_state', () => { try { localStorage.setItem(_LAYOUTS_KEY, JSON.stringify(mlState)); } catch (_) {} }, 300);
  } else {
    try { localStorage.setItem(_LAYOUTS_KEY, JSON.stringify(mlState)); } catch (_) {}
  }
}

function _mlGetPreset(id) {
  return ML_PRESETS.find(p => p.id === id) || ML_PRESETS[0];
}

function _mlActiveLayout() {
  if (!mlState.activeId) return null;
  return mlState.list.find(x => x.id === mlState.activeId) || null;
}

function _mlFindPane(key) {
  if (!key) return null;
  return allSessionPanes.find(p => p.remote_key === key) || panes.find(p => p.remote_key === key) || null;
}

function _syncLeftSidebarUI() {
  document.body.classList.toggle('left-collapsed', !!leftCollapsed);
  const btn = document.getElementById('sidebarToggleBtn');
  if (btn) {
    btn.classList.toggle('btn-active', !leftCollapsed);
    btn.setAttribute('aria-pressed', leftCollapsed ? 'true' : 'false');
    btn.title = leftCollapsed ? '展开左侧边栏 (Ctrl/Cmd+\\)' : '折叠左侧边栏 (Ctrl/Cmd+\\)';
  }
}

function toggleLeftSidebar() {
  leftCollapsed = !leftCollapsed;
  try { localStorage.setItem(_LEFT_COL_KEY, leftCollapsed ? '1' : '0'); } catch (_) {}
  _syncLeftSidebarUI();
}

function _syncMultiModeUI() {
  document.body.classList.toggle('ml-mode', !!multiLayoutActive);
  const btn = document.getElementById('multiLayoutBtn');
  if (btn) btn.classList.toggle('btn-active', !!multiLayoutActive);
  const wrap = document.getElementById('multiGridWrap');
  const detail = document.getElementById('detailWrap');
  const noSel = document.getElementById('noSelect');
  if (wrap) wrap.style.display = multiLayoutActive ? 'flex' : 'none';
  if (multiLayoutActive) {
    if (typeof selectedKey === 'string' && selectedKey) {
      const ta = document.getElementById('sendText');
      if (ta && typeof saveComposerDraft === 'function') saveComposerDraft(selectedKey, ta.value, ta);
    }
    if (detail) detail.style.display = 'none';
    if (noSel) noSel.style.display = 'none';
  } else {
    if (typeof mlCloseAc === 'function') mlCloseAc();
    if (typeof selectedKey === 'string' && selectedKey) {
      const ta = document.getElementById('sendText');
      if (ta && typeof loadComposerDraft === 'function') {
        const dVal = loadComposerDraft(selectedKey);
        if (ta.value !== dVal) ta.value = dVal;
        if (typeof autoSizeComposer === 'function') autoSizeComposer();
        if (typeof syncPasteChips === 'function') syncPasteChips(selectedKey, ta, 'sendPasteStrip');
      }
      if (typeof renderImgAttachStrip === 'function') renderImgAttachStrip();
    }
    updateDetailHeader();
  }
  renderWsTabBar();
}

function _mlEnsureRuntime(count) {
  while (mlRuntime.length < count) {
    mlRuntime.push({
      reqSeq: 0, busy: false, sig: '', serverSig: '', tailServerSig: '', lastDraft: '',
      paneListSig: '', lastPaneHash: '', lastData: null, scrollRaf: 0,
      scrollIdleTimer: 0, deferredRefreshTimer: 0, userScrollUntil: 0, jumpShown: null,
      renderedKeys: [], lastKey: '', lastTab: '',
    });
  }
  if (mlRuntime.length > count) mlRuntime.length = count;
}

const _ML_OPT_KEY = 'aip_ml_opt_v1';
const _ML_OPT_RUNNING_TTL = 1800000; // 30 min so long-running Codex/Claude turns keep queued bubbles visible
const mlOptimisticMap = (function(){
  try {
    const raw = JSON.parse(localStorage.getItem(_ML_OPT_KEY) || '{}');
    if (!raw || typeof raw !== 'object') return {};
    const now = Date.now(), out = {};
    Object.keys(raw).forEach(k => {
      if (!Array.isArray(raw[k])) return;
      const kept = raw[k].filter(it => it && it.text && (it.state === 'error' || (now - (it.ts || 0)) <= _ML_OPT_RUNNING_TTL));
      if (kept.length) out[k] = kept.slice(-8);
    });
    return out;
  } catch (_) { return {}; }
})(); // remote_key -> [{ id, text, images, ts, state, errMsg, payloadText }]
function _saveMlOptMap() {
  const persist = () => {
    try {
      const compact = {};
      Object.keys(mlOptimisticMap).forEach(k => {
        const arr = mlOptimisticMap[k];
        if (!Array.isArray(arr) || !arr.length) return;
        compact[k] = arr.slice(-8).map(it => ({
          id: it.id, text: it.text, payloadText: it.payloadText || '',
          images: Array.isArray(it.images) ? it.images.map(im => ({ url: im.url || '', name: im.name || 'image', path: im.path || '', mime: im.mime || 'image/png' })) : [],
          ts: it.ts || 0, state: it.state || '', errMsg: it.errMsg || '',
        }));
      });
      localStorage.setItem(_ML_OPT_KEY, JSON.stringify(compact));
    } catch (_) {}
  };
  if (typeof scheduleLocalSave === 'function') scheduleLocalSave('ml_opt', persist, 250);
  else persist();
}
const _mlMsgHtmlCache = new Map();
const _ML_HTML_CACHE_MAX = 480;
const _mlTranscriptCache = new Map(); // remote_key -> { data, ts }
const _ML_TR_CACHE_MAX = 12;
let _mlRefreshTimer = null;
let _mlLastRefreshAt = 0;

function _mlSetTranscriptCache(key, data) {
  if (!key || !data || !data.ok) return;
  if (_mlTranscriptCache.has(key)) _mlTranscriptCache.delete(key);
  else if (_mlTranscriptCache.size >= _ML_TR_CACHE_MAX) {
    _mlTranscriptCache.delete(_mlTranscriptCache.keys().next().value);
  }
  _mlTranscriptCache.set(key, { data, ts: Date.now() });
}
function _mlHydrateSlotFromCache(idx, slot) {
  if (!slot || !slot.key || slot.tab === 'tail') return false;
  const cached = _mlTranscriptCache.get(slot.key);
  if (!cached || !cached.data || !Array.isArray(cached.data.messages) || !cached.data.messages.length) return false;
  const body = document.getElementById('mlBody_' + idx);
  const p = _mlFindPane(slot.key);
  if (!body || !p) return false;
  const rawStatusLine = (cached.data.live_status && cached.data.live_status.status_line) || '';
  const pendList = _mlReconcileOptimistic(p, cached.data.messages, rawStatusLine);
  body.innerHTML = _mlRenderTranscriptHtml(cached.data.messages, idx, p, pendList);
  body.scrollTop = body.scrollHeight;
  const rt = mlRuntime[idx];
  if (rt) {
    rt.lastKey = p.remote_key;
    rt.lastTab = 'transcript';
    rt.lastData = cached.data;
    if (cached.data.sig) rt.serverSig = cached.data.sig;
    const msgs = cached.data.messages;
    const tailMsg = msgs.length ? String(msgs[msgs.length - 1].text || '') : '';
    const optSig = pendList.map(x => `${x.id}:${x.state}`).join(',');
    rt.sig = `tr|${msgs.length}|${tailMsg.length}|${tailMsg.slice(-120)}|${optSig}`;
  }
  _mlUpdateLiveBars(idx, p, cached.data);
  mlOnBodyScroll(idx);
  return true;
}

function _mlOptList(key) {
  if (!key) return [];
  if (!Array.isArray(mlOptimisticMap[key])) mlOptimisticMap[key] = [];
  return mlOptimisticMap[key];
}

function _mlHumanStatusLine(rawLine, pendList) {
  const s = String(rawLine || '').trim();
  const isQueuedHint = /press\s+up\s+to\s+edit\s+queued|queued\s+messages?/i.test(s);
  if (!isQueuedHint) return s;
  if (pendList && pendList.length) {
    const latest = String(pendList[pendList.length - 1].text || '').replace(/\s+/g, ' ').trim().slice(0, 64);
    return `排队中（${pendList.length} 条）· ${latest}`;
  }
  return '有排队消息等待处理（终端按 ↑ 可编辑）';
}

function _mlNormMatchText(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function _mlReconcileOptimistic(p, msgs, rawStatusLine) {
  if (!p || !p.remote_key) return [];
  const list = _mlOptList(p.remote_key);
  if (!list.length) return list;
  const now = Date.now();
  const isQueued = p.status === 'running' || /queued/i.test(String(rawStatusLine || ''));
  const ttl = isQueued ? _ML_OPT_RUNNING_TTL : 45000;
  const recentUsers = (msgs || []).slice(-10).filter(m => m.role === 'user').map(m => _mlNormMatchText(m.text));
  const prevLen = list.length;
  const kept = list.filter(it => {
    if (it.state === 'error') return true;
    const tNorm = _mlNormMatchText(it.text);
    const pNorm = _mlNormMatchText(it.payloadText || '');
    const matched = recentUsers.some(u => (tNorm && (u === tNorm || (tNorm.length >= 6 && u.includes(tNorm)))) || (pNorm && u === pNorm));
    if (matched) return false;
    return (now - it.ts) <= ttl;
  });
  mlOptimisticMap[p.remote_key] = kept;
  if (kept.length !== prevLen) _saveMlOptMap();
  return kept;
}

function _mlBuildOptHtml(idx, pendList) {
  if (!pendList || !pendList.length) return '';
  return pendList.map(it => {
    const imgs = Array.isArray(it.images) && it.images.length
      ? `<div class="msg-imgs-row" style="margin-bottom:5px">${it.images.map(im => `<img class="msg-img-thumb" src="${esc(im.url || im.previewUrl || '')}" alt="${esc(im.name || 'image')}">`).join('')}</div>`
      : '';
    const isErr = it.state === 'error';
    const bodyHtml = (typeof isLongUserMessage === 'function' && isLongUserMessage(it.text))
      ? buildUserFoldHtml(it.text, `mopt|${it.id}`, `mlum_opt_${idx}_${it.id}`, (typeof expandedUserFolds !== 'undefined' ? expandedUserFolds : null), true)
      : `<div class="md-view">${typeof renderMarkdownRich === 'function' ? renderMarkdownRich(it.text, true) : esc(it.text)}</div>`;
    if (isErr) {
      return `<div class="ml-msg user optimistic is-err" data-opt-id="${esc(it.id)}">${imgs}${bodyHtml}<div class="ml-opt-row"><span class="ml-opt-tag">发送失败：${esc(it.errMsg || '请检查会话状态')}</span><button type="button" class="btn btn-sm" onclick="mlRetryOpt(${idx},'${esc(it.id)}')">重试</button><button type="button" class="btn btn-sm btn-ghost" onclick="mlDismissOpt(${idx},'${esc(it.id)}')">忽略</button></div></div>`;
    }
    return `<div class="ml-msg user optimistic" data-opt-id="${esc(it.id)}">${imgs}${bodyHtml}<div class="ml-opt-tag">${esc(it.state || '已送达，等待处理…')}</div></div>`;
  }).join('');
}

function _mlSyncOptDom(idx, p) {
  const body = document.getElementById('mlBody_' + idx);
  if (!body || !p) return;
  const near = (body.scrollHeight - body.scrollTop - body.clientHeight) < 110;
  let wrap = body.querySelector('.ml-opt-wrap');
  const pend = _mlOptList(p.remote_key);
  if (!pend.length) {
    if (wrap) wrap.remove();
    return;
  }
  if (!wrap) {
    // Drop empty placeholder text once user sends an optimistic message.
    const emptyEl = body.querySelector('.ml-loading');
    if (emptyEl && /暂无对话记录/.test(emptyEl.textContent || '')) emptyEl.remove();
    wrap = document.createElement('div');
    wrap.className = 'ml-opt-wrap';
    body.appendChild(wrap);
  }
  wrap.innerHTML = _mlBuildOptHtml(idx, pend);
  if (near) body.scrollTop = body.scrollHeight;
  const rt = mlRuntime[idx];
  _mlUpdateLiveBars(idx, p, rt ? rt.lastData : null);
}

async function mlRetryOpt(idx, optId) {
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  if (!p) return;
  const list = _mlOptList(p.remote_key);
  const it = list.find(x => x.id === optId);
  if (!it) return;
  it.state = p.status === 'running' ? '重试排队中…' : '重试发送中…';
  it.errMsg = '';
  it.ts = Date.now();
  _mlSyncOptDom(idx, p);
  const res = await apiCmd('send', { target: p.pane_id, text: it.payloadText || it.text, force: true }, p.node_id, true);
  if (!res || !res.ok) {
    it.state = 'error';
    it.errMsg = (res && res.error) || '发送失败';
  } else {
    it.state = p.status === 'running' ? '排队中，等待当前轮完成…' : '已送达，等待响应…';
    fastPollUntil = Date.now() + 6000;
    setTimeout(() => { mlRefreshSlot(idx, false); fetchPanes(); }, 450);
  }
  _mlSyncOptDom(idx, p);
  _saveMlOptMap();
}

function mlDismissOpt(idx, optId) {
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  if (!p) return;
  mlOptimisticMap[p.remote_key] = _mlOptList(p.remote_key).filter(x => x.id !== optId);
  _saveMlOptMap();
  _mlSyncOptDom(idx, p);
}

function _mlEnsureSlots(layout) {
  const pr = _mlGetPreset(layout.preset);
  if (!Array.isArray(layout.slots)) layout.slots = [];
  while (layout.slots.length < pr.count) layout.slots.push({ key: '', tab: 'transcript' });
  if (layout.slots.length > pr.count) layout.slots.length = pr.count;
  layout.slots.forEach(s => {
    if (!s || typeof s !== 'object') return;
    if (s.tab !== 'tail' && s.tab !== 'transcript') s.tab = 'transcript';
    if (typeof s.key !== 'string') s.key = '';
  });
  if (mlFocusedSlot >= pr.count) mlFocusedSlot = 0;
  if (mlFocusedSlot < 0) mlFocusedSlot = 0;
  _mlEnsureRuntime(pr.count);
}

function _mlPaneOptionLabel(p) {
  const loc = p.node_id && p.node_id !== 'local' ? `[${p.node_id}] ` : '';
  const sw = (p.window_index || p.pane_index) ? ` · w${p.window_index || 1}.p${p.pane_index || 1}` : '';
  const st = STATE_LABEL[p.status] || p.status || '';
  return `${loc}${p.session}${sw} (${p.tool}${st ? ' · ' + st : ''})`;
}

function _mlBuildOptionsHtml(selectedKeyVal) {
  const ordered = allSessionPanes.slice().sort((a, b) => {
    const ua = (a.status === 'waiting_input' || a.status === 'error') ? 0 : (a.status === 'shell' ? 2 : 1);
    const ub = (b.status === 'waiting_input' || b.status === 'error') ? 0 : (b.status === 'shell' ? 2 : 1);
    if (ua !== ub) return ua - ub;
    return String(a.session || '').localeCompare(String(b.session || '')) || (a.window_index || 0) - (b.window_index || 0) || (a.pane_index || 0) - (b.pane_index || 0);
  });
  let html = `<option value="">-- 选择已有会话 / 子窗口 --</option>`;
  let found = !selectedKeyVal;
  ordered.forEach(p => {
    const sel = p.remote_key === selectedKeyVal ? ' selected' : '';
    if (sel) found = true;
    html += `<option value="${esc(p.remote_key)}"${sel}>${esc(_mlPaneOptionLabel(p))}</option>`;
  });
  if (!found && selectedKeyVal) {
    html += `<option value="${esc(selectedKeyVal)}" selected>${esc(selectedKeyVal)} (离线/已关闭)</option>`;
  }
  return html;
}

function _mlRenderToolbar() {
  const lay = _mlActiveLayout();
  const nmEl = document.getElementById('mlCurName');
  const prEl = document.getElementById('mlPresetBar');
  if (nmEl && lay) nmEl.textContent = lay.name;
  if (prEl && lay) {
    prEl.innerHTML = ML_PRESETS.map(pr =>
      `<button type="button" class="ml-pr-btn${lay.preset === pr.id ? ' active' : ''}" onclick="setMultiLayoutPreset('${pr.id}')" title="${esc(pr.name)}">${esc(pr.label)}</button>`
    ).join('');
  }
  renderWsTabBar();
}

function _mlBuildTileInner(idx, slot) {
  const p = _mlFindPane(slot.key);
  const tab = slot.tab === 'tail' ? 'tail' : 'transcript';
  const badgeHtml = p ? `<span class="dot ${esc(p.status)}" title="${esc(STATE_LABEL[p.status] || p.status)}"></span>` : `<span class="dot idle"></span>`;
  const nodeTag = (p && p.node_id && p.node_id !== 'local') ? `<span class="wt-node">${esc(_wsShortNode(p.node_id))}</span>` : '';
  const toolPill = p ? `<span class="tool-tag ml-tool-tag" data-tool="${esc(p.tool)}">${esc(p.tool)}</span>` : '';
  const pickLabel = p ? `${p.session}${(p.window_index || p.pane_index) ? ' · w' + (p.window_index || 1) + '.p' + (p.pane_index || 1) : ''}` : '选择会话 / 子窗口';
  const draftVal = p ? (typeof loadComposerDraft === 'function' ? loadComposerDraft(p.remote_key) : ((mlRuntime[idx] && mlRuntime[idx].lastDraft) || '')) : '';
  const interruptBtn = (p && p.status === 'running')
    ? `<button type="button" class="ml-ibtn ml-int-btn" onclick="mlSendKey(${idx},'c-c')" title="中断当前执行 (Ctrl-C)">■</button>`
    : '';
  const modelBtn = (p && ['claude', 'codex', 'agy'].includes(p.tool))
    ? `<button type="button" class="ml-ibtn" onclick="mlOpenModelForSlot(${idx},event)" title="切换此会话模型">模</button>`
    : '';
  const bodyHtml = p
    ? `<div class="ml-body-wrap">
         <div class="ml-body" id="mlBody_${idx}"><div class="ml-loading">加载中...</div></div>
         <button type="button" class="ml-jump-btn" id="mlJump_${idx}" onclick="mlScrollToBottom(${idx})" title="回到最新">↓</button>
       </div>`
    : `<div class="ml-body-wrap"><div class="ml-body ml-empty" id="mlBody_${idx}">
         <div class="ml-empty-title">槽位 #${idx + 1} 未分配窗口</div>
         <div class="ml-empty-sub">点击上方会话选择器、或在左侧边栏直接点击会话放入当前槽位</div>
         <div class="ml-empty-picks" id="mlEmptyPicks_${idx}"></div>
       </div></div>`;
  const compHtml = p
    ? `<div class="ml-status-strip" id="mlAct_${idx}" style="display:none"></div>
       <div class="ml-btw-bar" id="mlBtw_${idx}" style="display:${mlBtwSlots.has(idx) ? 'flex' : 'none'}">
         <span>旁路 /btw</span>
         <span class="row" style="gap:3px">
           <button type="button" class="kbtn" onclick="mlSendBtwDismiss(${idx},'c-/',true)" title="Codex 侧栏开关 Ctrl+/">Ctrl+/</button>
           <button type="button" class="kbtn" onclick="mlSendBtwDismiss(${idx},'space',false)">Space</button>
           <button type="button" class="kbtn" onclick="mlSendBtwDismiss(${idx},'enter',false)">Enter</button>
           <button type="button" class="kbtn" onclick="mlSendBtwDismiss(${idx},'esc',true)">Esc</button>
           <button type="button" class="kbtn" onclick="mlSetBtwBar(${idx},false);mlSetSlotTab(${idx},'transcript')">话</button>
           <button type="button" class="kbtn" onclick="mlSetBtwBar(${idx},false)">×</button>
         </span>
       </div>
       <div class="ml-ip-bar" id="mlIp_${idx}" style="display:none"></div>
       <div class="ml-comp" ondragover="mlOnFileDragOver(event,${idx})" ondragleave="mlOnFileDragLeave(event,${idx})" ondrop="mlOnFileDrop(event,${idx})">
         <div class="paste-strip" id="mlPasteStrip_${idx}" style="display:none"></div>
         <div class="ml-img-strip" id="mlImgStrip_${idx}"></div>
         <div class="ml-comp-row">
           <button type="button" class="ml-img-btn" onclick="mlPickImage(${idx})" title="添加/粘贴截图 (支持 Ctrl+V 粘贴或拖入图片)">
             <svg class="ico" viewBox="0 0 24 24" style="width:14px;height:14px"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
           </button>
           <div class="md-inline-wrap ml-md-wrap">
             <div class="md-inline-hl ml-md-hl" id="mlMdHl_${idx}" aria-hidden="true"></div>
             <textarea class="ml-input" id="mlInput_${idx}" rows="1" placeholder="支持 Markdown 实时着色、粘贴图片（Enter 发送 · Shift+Enter 换行）" onkeydown="mlOnInputKey(event,${idx})" oninput="mlOnInputDraft(${idx},this.value,this)" onpaste="mlOnPaste(event,${idx})">${esc(draftVal)}</textarea>
           </div>
           <select id="mlMode_${idx}" class="btn btn-sm" aria-label="发送方式">
             <option value="direct">立即</option><option value="draft">暂存草稿</option><option value="when_idle">空闲时</option>
           </select>
           <button type="button" class="btn btn-sm btn-primary ml-send-btn" onclick="mlSendFromSlot(${idx})">发送</button>
         </div>
       </div>`
    : '';
  return `<div class="ml-hdr" draggable="true" ondblclick="mlToggleZoom(${idx})" ondragstart="mlOnDragStart(event,${idx})" ondragend="mlOnDragEnd(${idx})" title="拖拽标题栏可交换位置；双击放大/还原">
      <span class="ml-drag-grip" aria-hidden="true">⋮⋮</span>
      <span class="ml-slot-num">#${idx + 1}</span>
      ${badgeHtml}
      <button type="button" class="ml-pick-btn${p ? '' : ' is-empty'}" id="mlPickBtn_${idx}" onclick="openMlPicker(${idx},event)" title="搜索并选择已有会话 / 子窗口">
        <span class="ml-pick-name">${esc(pickLabel)}</span>${toolPill}${nodeTag}<span class="ml-pick-chev">▾</span>
      </button>
      <div class="ml-acts">
        <button type="button" class="ml-btw-badge" id="mlBtwBadge_${idx}" style="display:none" onclick="mlOpenBtwDrawer(${idx})" title="当前窗格已开启旁路侧栏（点击查看或退出）"><span class="btw-dot"></span>side</button>
        ${interruptBtn}
        ${modelBtn}
        <button type="button" class="ml-ibtn${tab === 'transcript' ? ' active' : ''}" onclick="mlSetSlotTab(${idx},'transcript')" title="对话视图">话</button>
        <button type="button" class="ml-ibtn${tab === 'tail' ? ' active' : ''}" onclick="mlSetSlotTab(${idx},'tail')" title="终端视图">终</button>
        <button type="button" class="ml-ibtn" onclick="mlSwapWithNext(${idx})" title="与下一窗格交换位置">⇄</button>
        <button type="button" class="ml-ibtn${mlZoomSlot === idx ? ' active' : ''}" onclick="mlToggleZoom(${idx})" title="原地放大/还原此窗格 (Ctrl/Cmd+Shift+Z)">⤢</button>
        <button type="button" class="ml-ibtn" onclick="mlRefreshSlot(${idx},true)" title="刷新">↻</button>
        ${p ? `<button type="button" class="ml-ibtn" onclick="mlMaximizeSlot(${idx})" title="切到单窗完整模式">↗</button>` : ''}
        ${slot.key ? `<button type="button" class="ml-ibtn" onclick="mlAssignSlot(${idx},'')" title="清空此槽位">×</button>` : ''}
      </div>
    </div>${bodyHtml}${compHtml}`;
}

/* ---- Searchable Grouped Session Picker Popover ---- */
let mlPickerSlot = -1;
let mlPickerShowShells = false;

function mlGetFocusedPane() {
  const lay = _mlActiveLayout();
  if (!lay || !lay.slots[mlFocusedSlot]) return null;
  return _mlFindPane(lay.slots[mlFocusedSlot].key);
}

function openMlPicker(idx, ev) {
  if (ev) ev.stopPropagation();
  mlPickerSlot = idx;
  mlFocusSlot(idx);
  const pop = document.getElementById('mlPickerPop');
  const bd = document.getElementById('mlPickerBackdrop');
  const inp = document.getElementById('mlPickSearch');
  const btn = document.getElementById('mlPickBtn_' + idx);
  if (!pop || !bd) return;
  if (inp) inp.value = '';
  const shBtn = document.getElementById('mlPickShellBtn');
  if (shBtn) shBtn.classList.toggle('btn-active', mlPickerShowShells);
  renderMlPickerList();
  pop.classList.add('open');
  bd.classList.add('open');
  if (btn) {
    const r = btn.getBoundingClientRect();
    const pw = Math.min(380, window.innerWidth - 20);
    let left = r.left;
    if (left + pw > window.innerWidth - 10) left = Math.max(10, window.innerWidth - pw - 10);
    let top = r.bottom + 6;
    if (top + 360 > window.innerHeight - 10) top = Math.max(10, r.top - 366);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    pop.style.width = pw + 'px';
  }
  if (inp) setTimeout(() => { try { inp.focus(); } catch (_) {} }, 20);
}

function closeMlPicker() {
  const pop = document.getElementById('mlPickerPop');
  const bd = document.getElementById('mlPickerBackdrop');
  if (pop) pop.classList.remove('open');
  if (bd) bd.classList.remove('open');
  mlPickerSlot = -1;
}

function toggleMlPickerShells() {
  mlPickerShowShells = !mlPickerShowShells;
  const shBtn = document.getElementById('mlPickShellBtn');
  if (shBtn) shBtn.classList.toggle('btn-active', mlPickerShowShells);
  renderMlPickerList();
}

function mlClearPickerSlot() {
  const idx = mlPickerSlot;
  closeMlPicker();
  if (idx >= 0) mlAssignSlot(idx, '');
}

function mlPickPaneFromPop(key) {
  const idx = mlPickerSlot;
  closeMlPicker();
  if (idx >= 0) mlAssignSlot(idx, key);
}

function renderMlPickerList() {
  const box = document.getElementById('mlPickList');
  if (!box) return;
  const inp = document.getElementById('mlPickSearch');
  const q = ((inp && inp.value) || '').trim().toLowerCase();
  const lay = _mlActiveLayout();
  const curKey = (lay && lay.slots[mlPickerSlot]) ? lay.slots[mlPickerSlot].key : '';
  const slotByKey = {};
  if (lay && Array.isArray(lay.slots)) {
    lay.slots.forEach((s, i) => { if (s && s.key) slotByKey[s.key] = i + 1; });
  }
  const match = (p) => !q || [p.session, p.node_id, p.tool, p.status, STATE_LABEL[p.status] || '', p.title || '', p.cwd || ''].some(v => String(v || '').toLowerCase().includes(q));
  const localAi = [], remoteAi = [], shells = [];
  allSessionPanes.forEach(p => {
    if (!match(p)) return;
    if (p.status === 'shell' || p.tracked === false) {
      if (mlPickerShowShells || q) shells.push(p);
    } else if (p.node_id && p.node_id !== 'local') {
      remoteAi.push(p);
    } else {
      localAi.push(p);
    }
  });
  const byPrio = (a, b) => (PRIO[a.status] - PRIO[b.status]) || String(a.session || '').localeCompare(String(b.session || '')) || (a.window_index || 0) - (b.window_index || 0) || (a.pane_index || 0) - (b.pane_index || 0);
  localAi.sort(byPrio); remoteAi.sort(byPrio); shells.sort(byPrio);
  const renderRow = (p) => {
    const isCur = p.remote_key === curKey;
    const usedAt = slotByKey[p.remote_key];
    const usedBadge = isCur ? '<span class="ml-pick-tag cur">当前</span>' : (usedAt ? `<span class="ml-pick-tag">#${usedAt}</span>` : '');
    const sw = (p.window_index || p.pane_index) ? ` · w${p.window_index || 1}.p${p.pane_index || 1}` : '';
    const nd = (p.node_id && p.node_id !== 'local') ? `<span class="wt-node">${esc(_wsShortNode(p.node_id))}</span>` : '';
    const safeK = p.remote_key.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    return `<button type="button" class="ml-pick-row${isCur ? ' active' : ''}" onclick="mlPickPaneFromPop('${esc(safeK)}')">
      <span class="dot ${esc(p.status)}"></span>
      <span class="ml-pick-row-main">
        <span class="ml-pick-row-top"><b>${esc(p.session)}</b><span class="ml-pick-sw">${esc(sw)}</span>${nd}</span>
        <span class="ml-pick-row-sub">${esc(p.tool)} · ${esc(STATE_LABEL[p.status] || p.status)}${p.cwd ? ' · ' + esc(String(p.cwd).split('/').slice(-2).join('/')) : ''}</span>
      </span>
      ${usedBadge}
    </button>`;
  };
  const secs = [];
  if (localAi.length) secs.push(`<div class="ml-pick-grp">本机 AI 会话 (${localAi.length})</div>` + localAi.map(renderRow).join(''));
  if (remoteAi.length) secs.push(`<div class="ml-pick-grp">远端 AI 会话 (${remoteAi.length})</div>` + remoteAi.map(renderRow).join(''));
  if (shells.length) secs.push(`<div class="ml-pick-grp">普通 Shell (${shells.length})</div>` + shells.map(renderRow).join(''));
  const nextHtml = secs.join('') || '<div class="ml-loading">没有匹配的会话（可点右上角「含 Shell」查看普通终端）</div>';
  if (box.getAttribute('data-sig') !== nextHtml) {
    box.setAttribute('data-sig', nextHtml);
    box.innerHTML = nextHtml;
  }
}

/* ---- Per-Tile Image Paste / Drag-Drop / Upload / Strip ---- */
let mlUploadSlot = -1;
function mlPickImage(idx) {
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  if (!p) { toast('请先选择会话', true); return; }
  mlUploadSlot = idx;
  const inp = document.getElementById('mlImgInput');
  if (inp) { inp.value = ''; inp.click(); }
}
function onMlImgPicked(ev) {
  const files = ev && ev.target && ev.target.files ? Array.from(ev.target.files) : [];
  if (!files.length) return;
  if (mlUploadSlot === -999) { mlAddBcImages(files); return; }
  if (mlUploadSlot >= 0) mlHandleImageFiles(mlUploadSlot, files);
}
function mlOnPaste(ev, idx) {
  const cd = ev && ev.clipboardData;
  if (!cd || !cd.items) return;
  const imgs = [];
  for (let i = 0; i < cd.items.length; i++) {
    const it = cd.items[i];
    if (it.kind === 'file' && String(it.type || '').startsWith('image/')) {
      const f = it.getAsFile();
      if (f) imgs.push(f);
    }
  }
  if (imgs.length) {
    ev.preventDefault();
    mlHandleImageFiles(idx, imgs);
    return;
  }
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  const el = ev.target;
  if (p && el && typeof maybeFoldPastedText === 'function') {
    maybeFoldPastedText(ev, el, p.remote_key, 'mlPasteStrip_' + idx, (t) => mlOnInputDraft(idx, t.value, t));
  }
}
function mlOnFileDragOver(ev, idx) {
  if (mlDragFromSlot >= 0) return;
  if (ev && ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes('Files')) {
    ev.preventDefault();
    ev.stopPropagation();
    const el = document.getElementById('mlTile_' + idx);
    if (el) el.classList.add('drop-target');
  }
}
function mlOnFileDragLeave(ev, idx) {
  if (mlDragFromSlot >= 0) return;
  const el = document.getElementById('mlTile_' + idx);
  if (el) el.classList.remove('drop-target');
}
function mlOnFileDrop(ev, idx) {
  if (mlDragFromSlot >= 0) return;
  const files = ev && ev.dataTransfer && ev.dataTransfer.files ? Array.from(ev.dataTransfer.files) : [];
  const imgs = files.filter(f => f && (String(f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(f.name || '')));
  if (imgs.length) {
    ev.preventDefault();
    ev.stopPropagation();
    const el = document.getElementById('mlTile_' + idx);
    if (el) el.classList.remove('drop-target');
    mlHandleImageFiles(idx, imgs);
  }
}
function mlHandleImageFiles(idx, files) {
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  if (!p) { toast('请先选择会话', true); return; }
  const imgFiles = files.filter(f => f && (String(f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(f.name || '')));
  if (!imgFiles.length) return;
  const list = getCurPendingImgs(p.remote_key);
  const avail = _MAX_PENDING_IMGS - list.length;
  if (avail <= 0) { toast(`单次最多附加 ${_MAX_PENDING_IMGS} 张图片`, true); return; }
  for (const file of imgFiles.slice(0, avail)) {
    if (file.size > _MAX_IMG_BYTES) { toast(`图片「${file.name || '截图'}」超过 8MB 上限`, true); continue; }
    mlUploadOneImage(idx, file, p);
  }
}
function mlUploadOneImage(idx, file, pane) {
  const key = pane.remote_key;
  const id = 'up_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const item = { id, name: file.name || 'clipboard.png', path: '', url: '', previewUrl: '', mime: file.type || 'image/png', size: file.size || 0, status: 'uploading', err: '' };
  getCurPendingImgs(key).push(item);
  mlRenderImgStrip(idx);
  const reader = new FileReader();
  reader.onerror = () => {
    item.status = 'error'; item.err = '读取图片失败';
    mlRenderImgStrip(idx);
    toast('读取图片失败', true);
  };
  reader.onload = async () => {
    const dataUrl = String(reader.result || '');
    item.previewUrl = dataUrl;
    mlRenderImgStrip(idx);
    try {
      const res = await fetch('/api/upload_image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ai-panel' },
        body: JSON.stringify({ node: pane.node_id, target: pane.pane_id, filename: item.name, data_url: dataUrl }),
      });
      if (res.status === 401) { window.location.href = '/login'; return; }
      const d = await res.json();
      if (!res.ok || !d || !d.ok) {
        item.status = 'error'; item.err = (d && d.error) || '上传失败';
        toast(item.err, true);
      } else {
        item.status = 'ready';
        item.name = d.name || item.name;
        item.path = d.path || '';
        item.url = d.url || '';
        item.mime = d.mime || item.mime;
        item.size = d.size || item.size;
        toast(`图片已附加到 ${pane.session}`);
      }
    } catch (_) {
      item.status = 'error'; item.err = '网络请求失败';
      toast('图片上传失败', true);
    }
    mlRenderAllImgStripsForKey(key);
  };
  reader.readAsDataURL(file);
}
function mlRenderAllImgStripsForKey(key) {
  const lay = _mlActiveLayout();
  if (!lay) return;
  lay.slots.forEach((s, i) => { if (s && s.key === key) mlRenderImgStrip(i); });
}
function mlRenderImgStrip(idx) {
  const strip = document.getElementById('mlImgStrip_' + idx);
  if (!strip) return;
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  if (!p) { strip.classList.remove('open'); strip.innerHTML = ''; return; }
  const list = getCurPendingImgs(p.remote_key);
  if (!list.length) { strip.classList.remove('open'); strip.innerHTML = ''; return; }
  strip.classList.add('open');
  strip.innerHTML = list.map(im => {
    const src = im.url || im.previewUrl || '';
    const cls = im.status === 'uploading' ? ' uploading' : (im.status === 'error' ? ' is-err' : '');
    const lbl = im.status === 'uploading' ? '上传中' : (im.status === 'error' ? '失败' : (im.size ? fmtBytes(im.size) : ''));
    const clickAct = (src && im.status !== 'error')
      ? `openImgLightbox('${esc(src)}','${esc(im.name || 'image')}','${esc(im.path || '')}','${esc(im.mime || 'image/png')}')`
      : '';
    return `<div class="ml-img-chip${cls}" title="${esc(im.err || im.path || im.name || '图片')}">`
      + (src ? `<img src="${esc(src)}" alt="img" onclick="${clickAct}">` : '')
      + `<button type="button" class="ml-img-x" onclick="mlRemoveImg(${idx},'${esc(im.id)}',event)" title="移除">×</button>`
      + (lbl ? `<span class="ml-img-st">${lbl}</span>` : '')
      + `</div>`;
  }).join('');
}
function mlRemoveImg(idx, id, ev) {
  if (ev) ev.stopPropagation();
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  if (!p) return;
  const list = getCurPendingImgs(p.remote_key);
  const pos = list.findIndex(x => x.id === id);
  if (pos >= 0) {
    list.splice(pos, 1);
    mlRenderAllImgStripsForKey(p.remote_key);
  }
}
function _mlBindBodyScroll(idx, bodyEl) {
  const body = bodyEl || document.getElementById('mlBody_' + idx);
  if (!body || body._mlScrollBound) return;
  body._mlScrollBound = true;
  body.addEventListener('scroll', () => mlOnBodyScroll(idx, true), { passive: true });
  ['wheel', 'touchstart', 'pointerdown'].forEach(ev => body.addEventListener(ev, () => {
    body._mlSettleTok = (body._mlSettleTok || 0) + 1;
    const rt = mlRuntime[idx];
    if (rt) rt.userScrollUntil = Date.now() + 260;
  }, { passive: true }));
}
function _mlScheduleDeferredRefresh(idx, rt) {
  if (!rt || rt.deferredRefreshTimer) return;
  const wait = Math.max(120, (rt.userScrollUntil || 0) - Date.now() + 40);
  rt.deferredRefreshTimer = setTimeout(() => {
    rt.deferredRefreshTimer = 0;
    mlRefreshSlot(idx, false);
  }, wait);
}
function mlOnBodyScroll(idx, fromUserEvent) {
  const rt = mlRuntime[idx];
  const bodyNow = document.getElementById('mlBody_' + idx);
  if (fromUserEvent && rt) {
    rt.userScrollUntil = Date.now() + 220;
    if (bodyNow && !bodyNow.classList.contains('is-scrolling')) bodyNow.classList.add('is-scrolling');
    if (rt.scrollIdleTimer) clearTimeout(rt.scrollIdleTimer);
    rt.scrollIdleTimer = setTimeout(() => {
      rt.scrollIdleTimer = 0;
      const b = document.getElementById('mlBody_' + idx);
      if (b) b.classList.remove('is-scrolling');
    }, 140);
  }
  if (rt && rt.scrollRaf) return;
  const run = () => {
    if (rt) rt.scrollRaf = 0;
    const body = document.getElementById('mlBody_' + idx);
    const btn = document.getElementById('mlJump_' + idx);
    if (!body || !btn) return;
    const sh = body.scrollHeight, ch = body.clientHeight;
    const near = (sh - body.scrollTop - ch) < 90;
    const show = !near && sh > ch + 60;
    if (!rt || rt.jumpShown !== show) {
      if (rt) rt.jumpShown = show;
      btn.classList.toggle('show', show);
    }
  };
  if (rt && typeof requestAnimationFrame === 'function') {
    rt.scrollRaf = requestAnimationFrame(run);
  } else {
    run();
  }
}
function mlScrollToBottom(idx) {
  const body = document.getElementById('mlBody_' + idx);
  if (!body) return;
  body.scrollTop = body.scrollHeight;
  mlOnBodyScroll(idx);
}
async function mlSendKey(idx, keyName) {
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  if (!p) return;
  await apiCmd('send_key', { target: p.pane_id, key: keyName }, p.node_id, true);
  setTimeout(() => { mlRefreshSlot(idx, false); fetchPanes(); }, 350);
}
function mlOpenModelForSlot(idx, ev) {
  if (ev) ev.stopPropagation();
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  if (!p) return;
  mlMaximizeSlot(idx);
  setTimeout(() => { if (typeof openModelPop === 'function') openModelPop(); }, 80);
}

function _mlFillEmptyPicks(idx) {
  const box = document.getElementById('mlEmptyPicks_' + idx);
  if (!box) return;
  const lay = _mlActiveLayout();
  const used = new Set((lay ? lay.slots : []).map(s => s.key).filter(Boolean));
  const cands = allSessionPanes.filter(p => p.status !== 'shell' && !used.has(p.remote_key)).slice(0, 6);
  const show = cands.length ? cands : allSessionPanes.slice(0, 6);
  box.innerHTML = show.map(p =>
    `<button type="button" class="btn btn-sm" onclick="mlAssignSlot(${idx},'${esc(p.remote_key)}')"><span class="dot ${esc(p.status)}"></span>${esc(p.session)}${p.node_id !== 'local' ? ' · ' + esc(p.node_id) : ''}</button>`
  ).join('');
}

function renderMultiLayout(forceRebuild) {
  const lay = _mlActiveLayout();
  const grid = document.getElementById('mlGrid');
  if (!grid || !lay) return;
  _mlEnsureSlots(lay);
  if (mlZoomSlot >= lay.slots.length) mlZoomSlot = -1;
  const pr = _mlGetPreset(lay.preset);
  grid.className = 'ml-grid ' + pr.cls + (mlZoomSlot >= 0 ? ' has-zoom' : '');
  _mlApplyRatiosAndSplitters(lay);
  _mlRenderToolbar();
  _mlSyncCompactUI();
  if (mlBroadcastOpen) _mlRenderBroadcastTargets();

  const existing = grid.children.length === pr.count;
  if (!existing || forceRebuild) {
    grid.innerHTML = lay.slots.map((slot, idx) => {
      const sp = _mlFindPane(slot.key);
      const urgCls = sp ? (sp.status === 'waiting_input' ? ' is-urgent' : (sp.status === 'error' ? ' is-err' : '')) : '';
      return `<div class="ml-tile${idx === mlFocusedSlot ? ' focused' : ''}${idx === mlZoomSlot ? ' zoomed' : ''}${urgCls}" id="mlTile_${idx}" data-slot="${idx}" onmousedown="mlFocusSlot(${idx})" ondragover="mlOnDragOver(event,${idx})" ondragleave="mlOnDragLeave(${idx})" ondrop="mlOnDrop(event,${idx})">${_mlBuildTileInner(idx, slot)}</div>`;
    }).join('');
    lay.slots.forEach((slot, idx) => {
      _mlBindBodyScroll(idx);
      if (!slot.key) _mlFillEmptyPicks(idx);
      else {
        mlRenderImgStrip(idx);
        _mlAutoSizeEl(document.getElementById('mlInput_' + idx));
        if (typeof scheduleAutoMdPreview === 'function') scheduleAutoMdPreview(document.getElementById('mlInput_' + idx), document.getElementById('mlMdHl_' + idx));
        if (slot.key && typeof syncPasteChips === 'function') syncPasteChips(slot.key, document.getElementById('mlInput_' + idx), 'mlPasteStrip_' + idx);
        _mlHydrateSlotFromCache(idx, slot);
      }
      const rt = mlRuntime[idx];
      if (rt) rt.paneListSig = allSessionPanes.map(p => `${p.remote_key}:${p.status}`).join('|');
    });
    refreshMultiLayoutSlots(true);
    return;
  }
  syncMultiLayoutMeta();
}

function syncMultiLayoutMeta() {
  renderWsTabBar();
  if (!multiLayoutActive) return;
  const lay = _mlActiveLayout();
  if (!lay) return;
  _mlEnsureSlots(lay);
  const pSig = allSessionPanes.map(p => `${p.remote_key}:${p.status}`).join('|');
  lay.slots.forEach((slot, idx) => {
    const tile = document.getElementById('mlTile_' + idx);
    if (!tile) return;
    const p = _mlFindPane(slot.key);
    tile.classList.toggle('focused', idx === mlFocusedSlot);
    tile.classList.toggle('zoomed', idx === mlZoomSlot);
    tile.classList.toggle('is-urgent', !!(p && p.status === 'waiting_input'));
    tile.classList.toggle('is-err', !!(p && p.status === 'error'));
    const rt = mlRuntime[idx];
    if (rt && rt.paneListSig !== pSig) {
      rt.paneListSig = pSig;
      if (!slot.key) _mlFillEmptyPicks(idx);
    }
    const dot = tile.querySelector('.ml-hdr > .dot');
    if (dot) {
      const nextCls = 'dot ' + (p ? p.status : 'idle');
      const nextTitle = p ? (STATE_LABEL[p.status] || p.status) : '';
      if (dot.className !== nextCls) dot.className = nextCls;
      if (dot.title !== nextTitle) dot.title = nextTitle;
    }
  });
}

function mlFocusSlot(idx) {
  mlFocusedSlot = idx;
  const lay = _mlActiveLayout();
  if (!lay) return;
  for (let i = 0; i < lay.slots.length; i++) {
    const el = document.getElementById('mlTile_' + i);
    if (el) el.classList.toggle('focused', i === idx);
  }
}

function _mlRebuildSingleTile(idx, slot) {
  const tile = document.getElementById('mlTile_' + idx);
  if (!tile) return false;
  tile.innerHTML = _mlBuildTileInner(idx, slot);
  _mlBindBodyScroll(idx);
  if (!slot.key) {
    _mlFillEmptyPicks(idx);
    return false;
  }
  mlRenderImgStrip(idx);
  _mlAutoSizeEl(document.getElementById('mlInput_' + idx));
  if (typeof scheduleAutoMdPreview === 'function') scheduleAutoMdPreview(document.getElementById('mlInput_' + idx), document.getElementById('mlMdHl_' + idx));
  if (typeof syncPasteChips === 'function') syncPasteChips(slot.key, document.getElementById('mlInput_' + idx), 'mlPasteStrip_' + idx);
  return _mlHydrateSlotFromCache(idx, slot);
}
function mlAssignSlot(idx, key) {
  const lay = _mlActiveLayout();
  if (!lay) return;
  _mlEnsureSlots(lay);
  if (idx < 0 || idx >= lay.slots.length) return;
  lay.slots[idx].key = key || '';
  if (key) ensureWsTab(key);
  mlFocusedSlot = idx;
  // Clear stale popup when swapping/clearing slot.
  if (typeof mlCloseAc === 'function') mlCloseAc();
  const rt = mlRuntime[idx];
  if (rt) {
    rt.reqSeq++; rt.busy = false; rt.sig = ''; rt.serverSig = ''; rt.tailServerSig = '';
    rt.lastData = null; rt.renderedKeys = []; rt.lastDraft = ''; rt.jumpShown = null; rt.userScrollUntil = 0;
    if (rt.deferredRefreshTimer) { clearTimeout(rt.deferredRefreshTimer); rt.deferredRefreshTimer = 0; }
    if (rt.scrollIdleTimer) { clearTimeout(rt.scrollIdleTimer); rt.scrollIdleTimer = 0; }
  }
  _mlSaveState();
  const hydrated = _mlRebuildSingleTile(idx, lay.slots[idx]);
  mlRefreshSlot(idx, !hydrated);
}

function mlAssignFocusedSlot(key) {
  const lay = _mlActiveLayout();
  if (!lay) return false;
  _mlEnsureSlots(lay);
  const idx = mlFocusedSlot >= 0 && mlFocusedSlot < lay.slots.length ? mlFocusedSlot : 0;
  mlAssignSlot(idx, key);
  const p = _mlFindPane(key);
  toast(`已放入槽位 #${idx + 1}${p ? ' · ' + p.session : ''}`);
  // Advance focus to next empty slot when arranging sequentially.
  const nextEmpty = lay.slots.findIndex((s, i) => i > idx && !s.key);
  if (nextEmpty >= 0) mlFocusSlot(nextEmpty);
  return true;
}

const mlBtwSlots = new Set();
function mlSetBtwBar(idx, on) {
  if (on) mlBtwSlots.add(idx);
  else mlBtwSlots.delete(idx);
  const el = document.getElementById('mlBtw_' + idx);
  if (el) el.style.display = on ? 'flex' : 'none';
}
async function mlSendBtwDismiss(idx, keyName, hide) {
  await mlSendKey(idx, keyName);
  if (hide) mlSetBtwBar(idx, false);
}

function mlSetSlotTab(idx, tab) {
  const lay = _mlActiveLayout();
  if (!lay || !lay.slots[idx]) return;
  lay.slots[idx].tab = tab === 'tail' ? 'tail' : 'transcript';
  if (lay.slots[idx].tab !== 'tail') mlBtwSlots.delete(idx);
  const rt = mlRuntime[idx];
  if (rt) {
    rt.reqSeq++; rt.busy = false; rt.sig = ''; rt.serverSig = ''; rt.tailServerSig = '';
    rt.lastData = null; rt.renderedKeys = []; rt.jumpShown = null; rt.userScrollUntil = 0;
    if (rt.deferredRefreshTimer) { clearTimeout(rt.deferredRefreshTimer); rt.deferredRefreshTimer = 0; }
    if (rt.scrollIdleTimer) { clearTimeout(rt.scrollIdleTimer); rt.scrollIdleTimer = 0; }
  }
  _mlSaveState();
  const hydrated = _mlRebuildSingleTile(idx, lay.slots[idx]);
  mlRefreshSlot(idx, !hydrated);
}

function mlSwapSlots(a, b) {
  const lay = _mlActiveLayout();
  if (!lay || a === b) return;
  _mlEnsureSlots(lay);
  if (a < 0 || b < 0 || a >= lay.slots.length || b >= lay.slots.length) return;
  const tmp = lay.slots[a];
  lay.slots[a] = lay.slots[b];
  lay.slots[b] = tmp;
  const rtmp = mlRuntime[a];
  mlRuntime[a] = mlRuntime[b];
  mlRuntime[b] = rtmp;
  mlFocusedSlot = b;
  _mlSaveState();
  const grid = document.getElementById('mlGrid');
  if (grid && grid.children.length === lay.slots.length) {
    [a, b].forEach(slotIdx => {
      const rt = mlRuntime[slotIdx];
      if (rt) { rt.reqSeq++; rt.busy = false; rt.jumpShown = null; }
      const hy = _mlRebuildSingleTile(slotIdx, lay.slots[slotIdx]);
      const tile = document.getElementById('mlTile_' + slotIdx);
      if (tile) {
        const sp = _mlFindPane(lay.slots[slotIdx].key);
        tile.classList.toggle('focused', slotIdx === mlFocusedSlot);
        tile.classList.toggle('zoomed', slotIdx === mlZoomSlot);
        tile.classList.toggle('is-urgent', !!(sp && sp.status === 'waiting_input'));
        tile.classList.toggle('is-err', !!(sp && sp.status === 'error'));
      }
      if (lay.slots[slotIdx].key) mlRefreshSlot(slotIdx, !hy);
    });
    return;
  }
  renderMultiLayout(true);
}

function mlSwapWithNext(idx) {
  const lay = _mlActiveLayout();
  if (!lay || lay.slots.length < 2) return;
  mlSwapSlots(idx, (idx + 1) % lay.slots.length);
}

function mlOnDragStart(ev, idx) {
  mlDragFromSlot = idx;
  if (ev && ev.dataTransfer) {
    try { ev.dataTransfer.setData('text/plain', String(idx)); ev.dataTransfer.effectAllowed = 'move'; } catch (_) {}
  }
  const el = document.getElementById('mlTile_' + idx);
  if (el) el.classList.add('dragging');
}

function mlOnDragEnd(idx) {
  mlDragFromSlot = -1;
  document.querySelectorAll('.ml-tile.dragging,.ml-tile.drop-target').forEach(el => {
    el.classList.remove('dragging');
    el.classList.remove('drop-target');
  });
}

function mlOnDragOver(ev, idx) {
  if (mlDragFromSlot < 0 || mlDragFromSlot === idx) return;
  ev.preventDefault();
  const el = document.getElementById('mlTile_' + idx);
  if (el) el.classList.add('drop-target');
}

function mlOnDragLeave(idx) {
  const el = document.getElementById('mlTile_' + idx);
  if (el) el.classList.remove('drop-target');
}

function mlOnDrop(ev, idx) {
  ev.preventDefault();
  const from = mlDragFromSlot;
  mlOnDragEnd(from);
  if (from >= 0 && from !== idx) {
    mlSwapSlots(from, idx);
    toast(`已交换槽位 #${from + 1} 与 #${idx + 1}`);
  }
}

function mlMaximizeSlot(idx) {
  const lay = _mlActiveLayout();
  if (!lay || !lay.slots[idx] || !lay.slots[idx].key) return;
  const key = lay.slots[idx].key;
  exitMultiLayout();
  selectPane(key);
}

function _mlAutoSizeEl(el) {
  if (!el) return;
  const minH = 34, maxH = 180;
  const val = String(el.value || '');
  if (!val) {
    if (el._mlLastH !== minH) { el.style.height = minH + 'px'; el._mlLastH = minH; }
    el._mlPrevLen = 0; el._mlPrevNl = 1;
    return;
  }
  if (!el._mlLineH) el._mlLineH = Math.ceil(parseFloat(getComputedStyle(el).lineHeight) || 18);
  const lineH = el._mlLineH;
  const nlCount = val.split('\n').length;
  const prevLen = el._mlPrevLen || 0;
  const prevNl = el._mlPrevNl || 1;
  const mayShrink = (val.length < prevLen || nlCount < prevNl) && (el._mlLastH || minH) > minH;
  el._mlPrevLen = val.length; el._mlPrevNl = nlCount;
  if (mayShrink) el.style.height = minH + 'px';
  const minByNl = Math.min(maxH, nlCount * lineH + 16);
  const targetH = Math.min(maxH, Math.max(minH, el.scrollHeight, minByNl));
  if (el._mlLastH !== targetH) {
    el.style.height = targetH + 'px';
    el._mlLastH = targetH;
  }
}

const mlSkillCache = {}; // remote_key -> { commands, skills, ts, loading }
let mlAcState = { open: false, slotIdx: -1, items: [], activeIdx: 0 };

function _mlBuiltinCmds(tool) {
  const t = String(tool || '').toLowerCase();
  const base = [
    { inv: '/btw', desc: '旁路提问（不污染主上下文）', mode: 'web' },
    { inv: '/model', desc: '切换模型与思考强度', mode: 'web' },
    { inv: '/status', desc: '查看会话状态与用量', mode: 'web' },
    { inv: '/help', desc: '查看 CLI 帮助命令', mode: 'term' },
    { inv: '/skills', desc: '查看可用 Skills', mode: 'web' },
    { inv: '/clear', desc: '清空当前对话上下文', mode: 'term' },
    { inv: '/compact', desc: '压缩上下文', mode: 'term' },
  ];
  if (t === 'codex') base.splice(1, 0, { inv: '/side', desc: 'Codex 旁路提问', mode: 'web' });
  if (t === 'agy' || t === 'claude') base.push({ inv: '/artifact', desc: '浏览产物与计划', mode: 'web' });
  if (t === 'claude' || t === 'codex' || t === 'agy') base.push({ inv: '/effort', desc: '调整推理强度', mode: 'web' });
  if (t === 'claude' || t === 'codex') base.push({ inv: '/usage', desc: '查看用量与周额度', mode: 'web' });
  return base;
}

async function _mlEnsureSkillsLoaded(p, slotIdx, el) {
  if (!p || !p.remote_key) return;
  const cached = mlSkillCache[p.remote_key];
  if (cached && (cached.loading || (Date.now() - cached.ts) < 300000)) return;
  mlSkillCache[p.remote_key] = {
    commands: (cached && cached.commands) || [],
    skills: (cached && cached.skills) || [],
    ts: cached ? cached.ts : 0,
    loading: true,
  };
  const d = await apiGet(`/api/skills?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&cwd=${encodeURIComponent(p.cwd || '')}`);
  if (d && d.ok) {
    mlSkillCache[p.remote_key] = {
      commands: Array.isArray(d.commands) ? d.commands.map(c => ({ inv: c.cmd, desc: c.desc || '', usage: c.usage || '', mode: c.mode || '' })) : [],
      skills: Array.isArray(d.skills) ? d.skills.map(s => ({ inv: s.invoke, desc: s.desc || '', usage: '', mode: '' })) : [],
      ts: Date.now(),
      loading: false,
    };
    if (mlAcState.open && mlAcState.slotIdx === slotIdx && el) mlUpdateAc(slotIdx, el);
  } else {
    mlSkillCache[p.remote_key].loading = false;
  }
}

function mlCloseAc() {
  mlAcState.open = false;
  mlAcState.slotIdx = -1;
  mlAcState.items = [];
  mlAcState.activeIdx = 0;
  const pop = document.getElementById('mlAcPop');
  if (pop) pop.classList.remove('open');
}

function _mlPositionAc(pop, el) {
  if (!pop || !el) return;
  const r = el.getBoundingClientRect();
  const pw = Math.min(360, Math.max(240, r.width + 44), window.innerWidth - 20);
  let left = r.left;
  if (left + pw > window.innerWidth - 10) left = Math.max(10, window.innerWidth - pw - 10);
  const ph = Math.min(220, pop.scrollHeight || 180);
  let top = r.top - ph - 6;
  if (top < 10) top = Math.min(window.innerHeight - ph - 10, r.bottom + 6);
  pop.style.width = pw + 'px';
  pop.style.left = left + 'px';
  pop.style.top = Math.max(10, top) + 'px';
}

function _mlRenderAc() {
  const pop = document.getElementById('mlAcPop');
  if (!pop || !mlAcState.open) return;
  pop.innerHTML = mlAcState.items.map((it, i) =>
    `<div class="ac-item${i === mlAcState.activeIdx ? ' active' : ''}" onmousedown="event.preventDefault();mlPickAcItem(${i})"><span class="ac-cmd">${esc(it.inv)}${(it.mode && typeof _skModeBadge === 'function') ? _skModeBadge(it.mode, it.inv) : ''}</span><span class="ac-desc">${esc(it.desc || '')}</span></div>`
  ).join('');
  const act = pop.querySelector('.ac-item.active');
  if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest' });
}

function mlUpdateAc(idx, el) {
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  const pop = document.getElementById('mlAcPop');
  if (!p || !el || !pop) { mlCloseAc(); return; }
  const val = String(el.value || '');
  if ((!val.startsWith('/') && !val.startsWith('$')) || val.includes('\n') || val.includes(' ')) {
    mlCloseAc();
    return;
  }
  _mlEnsureSkillsLoaded(p, idx, el);
  const cached = mlSkillCache[p.remote_key];
  const merged = [];
  const seen = new Set();
  const pushItem = (it) => {
    const k = String(it.inv || '').toLowerCase();
    if (!k || seen.has(k)) return;
    seen.add(k);
    merged.push(it);
  };
  if (cached && cached.commands.length) cached.commands.forEach(pushItem);
  _mlBuiltinCmds(p.tool).forEach(pushItem);
  if (cached && cached.skills.length) cached.skills.forEach(pushItem);
  const q = val.slice(1).toLowerCase();
  const items = merged.filter(it => !q || String(it.inv || '').toLowerCase().includes(q) || String(it.usage || '').toLowerCase().includes(q) || String(it.desc || '').toLowerCase().includes(q)).slice(0, 14);
  if (!items.length) { mlCloseAc(); return; }
  mlAcState = { open: true, slotIdx: idx, items, activeIdx: 0 };
  _mlRenderAc();
  pop.classList.add('open');
  _mlPositionAc(pop, el);
}

function mlPickAcItem(itemIdx) {
  if (!mlAcState.open || mlAcState.slotIdx < 0) return;
  const it = mlAcState.items[itemIdx];
  const slotIdx = mlAcState.slotIdx;
  mlCloseAc();
  if (!it) return;
  const inp = document.getElementById('mlInput_' + slotIdx);
  if (!inp) return;
  const noArg = ['/model', '/status', '/artifact', '/usage', '/skills'].includes(String(it.inv || '').toLowerCase());
  inp.value = noArg ? it.inv : (it.inv + ' ');
  mlOnInputDraft(slotIdx, inp.value, inp);
  mlCloseAc();
  try { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_) {}
}

function mlOnInputDraft(idx, val, el) {
  const rt = mlRuntime[idx];
  if (rt) rt.lastDraft = val;
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  if (p && typeof saveComposerDraft === 'function') saveComposerDraft(p.remote_key, val, el);
  if (p && el && typeof syncPasteChips === 'function') syncPasteChips(p.remote_key, el, 'mlPasteStrip_' + idx);
  if (el) _mlAutoSizeEl(el);
  if (el && typeof scheduleAutoMdPreview === 'function') {
    scheduleAutoMdPreview(el, document.getElementById('mlMdHl_' + idx));
  }
  if (el) mlUpdateAc(idx, el);
}

function mlOnInputKey(ev, idx) {
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  const el = ev.target;
  if (mlAcState.open && mlAcState.slotIdx === idx && !ev.isComposing) {
    if (ev.key === 'Escape') { ev.preventDefault(); mlCloseAc(); return; }
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      mlAcState.activeIdx = (mlAcState.activeIdx + 1) % mlAcState.items.length;
      _mlRenderAc();
      return;
    }
    if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      mlAcState.activeIdx = (mlAcState.activeIdx - 1 + mlAcState.items.length) % mlAcState.items.length;
      _mlRenderAc();
      return;
    }
    if (ev.key === 'Tab' || (ev.key === 'Enter' && !ev.shiftKey)) {
      const picked = mlAcState.items[mlAcState.activeIdx];
      // If user typed exact command already (e.g. "/btw" + Enter), allow sending directly.
      if (picked && ev.key === 'Enter' && String(el.value || '').trim().toLowerCase() === String(picked.inv || '').toLowerCase()) {
        mlCloseAc();
      } else {
        ev.preventDefault();
        mlPickAcItem(mlAcState.activeIdx);
        return;
      }
    }
  }
  if (typeof handleSmartMdKeydown === 'function' && handleSmartMdKeydown(ev, el, (t) => mlOnInputDraft(idx, t.value, t), false)) {
    return;
  }
  if ((ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) || (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey))) {
    ev.preventDefault();
    mlSendFromSlot(idx);
    return;
  }
  // Recall per-session prompt history with ↑/↓ when cursor is at start/end.
  if (p && el && !ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && typeof promptHistMap !== 'undefined') {
    const hList = Array.isArray(promptHistMap[p.remote_key]) ? promptHistMap[p.remote_key] : [];
    const rt = mlRuntime[idx];
    if (rt && hList.length && ev.key === 'ArrowUp' && (el.selectionStart === 0 && el.selectionEnd === 0)) {
      if (rt.hIdx === undefined) rt.hIdx = -1;
      if (rt.hIdx === -1) rt.hDraft = el.value;
      if (rt.hIdx + 1 < hList.length) {
        ev.preventDefault();
        rt.hIdx++;
        el.value = hList[rt.hIdx];
        mlOnInputDraft(idx, el.value, el);
      }
    } else if (rt && ev.key === 'ArrowDown' && rt.hIdx >= 0 && el.selectionStart === el.value.length) {
      ev.preventDefault();
      rt.hIdx--;
      el.value = rt.hIdx >= 0 ? hList[rt.hIdx] : (rt.hDraft || '');
      mlOnInputDraft(idx, el.value, el);
    }
  }
}

async function mlSendFromSlot(idx) {
  const lay = _mlActiveLayout();
  if (!lay || !lay.slots[idx]) return;
  const p = _mlFindPane(lay.slots[idx].key);
  if (!p) { toast('请先选择有效会话', true); return; }
  const inp = document.getElementById('mlInput_' + idx);
  mlCloseAc();
  const rawTxt = (inp ? inp.value : '') || '';
  const txt = typeof expandPasteTokens === 'function' ? expandPasteTokens(p.remote_key, rawTxt) : rawTxt;
  const curImgs = getCurPendingImgs(p.remote_key);
  if (curImgs.some(im => im.status === 'uploading')) { toast('图片上传中，请稍候…', true); return; }
  if (curImgs.some(im => im.status === 'error')) { toast('存在上传失败的图片，请先移除', true); return; }
  if (!txt.trim() && !curImgs.length) return;
  const mode = (document.getElementById('mlMode_' + idx) || {}).value || 'direct';
  if (mode === 'draft') {
    stageDraft(p.remote_key, inp, curImgs.map(im => im.path).filter(Boolean).concat([txt]).join('\n'));
    clearPasteChips(p.remote_key, 'mlPasteStrip_' + idx);
    clearPendingImgs(p.remote_key);
    mlRenderAllImgStripsForKey(p.remote_key);
    return;
  }
  const trimmed = mode === 'direct' ? txt.trim() : '';
  if (!curImgs.length && trimmed.startsWith('/')) {
    const sp = trimmed.indexOf(' ');
    const scmd = (sp === -1 ? trimmed : trimmed.slice(0, sp)).toLowerCase();
    const sarg = sp === -1 ? '' : trimmed.slice(sp + 1).trim();
    if (scmd === '/btw' || (scmd === '/side' && p.tool === 'codex')) {
      if (inp) { inp.value = ''; inp.style.height = '28px'; }
      if (mlRuntime[idx]) { mlRuntime[idx].lastDraft = ''; mlRuntime[idx].hIdx = -1; }
      if (typeof clearComposerDraft === 'function') clearComposerDraft(p.remote_key);
      if (sarg && typeof sendBtwQuestion === 'function') {
        await sendBtwQuestion(sarg, scmd, p, idx);
      } else if (typeof openBtwModal === 'function') {
        openBtwModal(p, scmd, idx);
      }
      return;
    }
  }
  if (!curImgs.length && (trimmed === '/model' || trimmed === '/status' || trimmed === '/artifact')) {
    if (inp) { inp.value = ''; inp.style.height = '28px'; }
    mlMaximizeSlot(idx);
    setTimeout(() => { if (typeof handleSmartSlash === 'function') handleSmartSlash(trimmed); }, 80);
    return;
  }
  const readyImgs = curImgs.filter(im => im.status === 'ready' && im.path);
  let payloadText = txt;
  if (readyImgs.length) {
    const imgLines = readyImgs.map(im => im.path).join('\n');
    payloadText = txt.trim()
      ? `请查看以下图片：\n${imgLines}\n\n${txt}`
      : `请查看以下图片并回复：\n${imgLines}`;
  }
  const snapImgs = readyImgs.map(im => ({ url: im.url || im.previewUrl || '', name: im.name || 'image', path: im.path || '', mime: im.mime || 'image/png' }));
  const submit = beginSubmission(p.remote_key, rawTxt, readyImgs);
  if (!submit) return;
  const optId = 'mopt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  const optItem = {
    id: optId,
    text: txt.trim() || `（已发送 ${readyImgs.length} 张图片）`,
    payloadText,
    images: snapImgs,
    ts: Date.now(),
    state: mode === 'when_idle' ? '排队中…' : '发送中…',
    errMsg: '',
  };
  const optList = _mlOptList(p.remote_key);
  optList.push(optItem);
  if (optList.length > 8) optList.splice(0, optList.length - 8);
  _saveMlOptMap();
  _mlSyncOptDom(idx, p);
  let res;
  try {
    res = await apiCmd('send', {target:p.pane_id, text:payloadText, mode, queue:mode === 'when_idle', instance:p.instance}, p.node_id, true);
  } catch (_) {
    res = { ok: false, error: '发送结果未知，请先核对终端' };
  } finally {
    pendingSubmissions.delete(p.remote_key);
  }
  if (!res || !res.ok) {
    optItem.state = 'error';
    optItem.errMsg = (res && res.error) || '发送失败';
    toast(optItem.errMsg, true);
    _saveMlOptMap();
    _mlSyncOptDom(idx, p);
    return;
  }
  completeSubmission(submit, inp, 'mlPasteStrip_' + idx);
  if (typeof pushPromptHistory === 'function') pushPromptHistory(p.remote_key, txt || payloadText);
  optItem.state = res.queued
    ? '已加入服务端队列'
    : '已送达，等待响应…';
  _saveMlOptMap();
  _mlSyncOptDom(idx, p);
  fastPollUntil = Date.now() + 6000;
  setTimeout(() => { mlRefreshSlot(idx, false); fetchPanes(); }, 420);
}

async function mlQuickKey(idx, keyName) {
  const lay = _mlActiveLayout();
  if (!lay || !lay.slots[idx]) return;
  const p = _mlFindPane(lay.slots[idx].key);
  if (!p) return;
  await apiCmd('approve', { target: p.pane_id, decision: keyName }, p.node_id);
  setTimeout(() => { mlRefreshSlot(idx, false); fetchPanes(); }, 400);
}

const mlMsgStore = {}; // slotIdx -> [{ text, role, ts }]

function _mlRenderOneMsg(m, mi, idx, paneObj, storeArr) {
  const role = m.role === 'user' ? 'user' : 'assistant';
  const raw = String(m.text || '').trim();
  if (!raw) return null;
  const mid = storeArr.length;
  storeArr.push({ text: raw, role, ts: m.ts || '' });
  const tcnt = (m.tools && m.tools.length) ? (m.tool_count || m.tools.length) : 0;
  const favOn = !!(paneObj && typeof isBookmarked === 'function' && isBookmarked(paneObj.remote_key, raw));
  const isLongU = role === 'user' && typeof isLongUserMessage === 'function' && isLongUserMessage(raw);
  const ufKey = isLongU ? `ml|${m.ts || mi}|${raw.length}|${raw.slice(0, 40)}` : '';
  const ufOpen = isLongU && typeof expandedUserFolds !== 'undefined' && expandedUserFolds.has(ufKey);
  const cKey = isLongU
    ? `${role}|${raw.length}|${raw.slice(0, 32)}|${raw.slice(-32)}|${tcnt}|${favOn ? 1 : 0}|${ufOpen ? 1 : 0}|${idx}`
    : `${role}|${raw.length}|${raw.slice(0, 32)}|${raw.slice(-32)}|${tcnt}|${favOn ? 1 : 0}`;
  let inner = _mlMsgHtmlCache.get(cKey);
  if (!inner) {
    let toolHtml = '';
    if (m.tools && m.tools.length) {
      const tfKey = `${m.ts || mi}|${tcnt}|${String(m.tools[0] || '').slice(0, 40)}`;
      const tfOpen = (typeof expandedToolFolds !== 'undefined' && expandedToolFolds.has(tfKey)) ? ' open' : '';
      toolHtml = `<details class="tool-fold" data-tf-key="${esc(tfKey)}" ontoggle="onToolFoldToggle(this)"${tfOpen}><summary>已调用 ${tcnt} 个工具</summary><div class="tool-list">${m.tools.map(t => `<div title="${esc(t)}">${esc(t)}</div>`).join('')}</div></details>`;
    }
    let thumbsHtml = '';
    if (role === 'user') {
      const seenI = new Set();
      const imRe = /(?:\/[^\s'"]+\/)?(img_[0-9]+_[0-9a-f]{8,16}\.(?:png|jpg|webp|gif))/gi;
      let im;
      const ths = [];
      while ((im = imRe.exec(raw)) !== null) {
        const fn = im[1];
        if (seenI.has(fn)) continue;
        seenI.add(fn);
        const mime = fn.endsWith('.jpg') ? 'image/jpeg' : (fn.endsWith('.webp') ? 'image/webp' : (fn.endsWith('.gif') ? 'image/gif' : 'image/png'));
        ths.push(`<img class="msg-img-thumb" src="/api/uploads/${esc(fn)}" alt="${esc(fn)}" loading="lazy" onclick="openImgLightbox('/api/uploads/${esc(fn)}','${esc(fn)}','${esc(im[0])}','${mime}')" onerror="this.style.display='none'">`);
      }
      if (ths.length) thumbsHtml = `<div class="msg-imgs-row" style="margin-bottom:5px">${ths.join('')}</div>`;
    }
    const body = isLongU
      ? buildUserFoldHtml(raw, ufKey, `mlum_${idx}_${mi}`, (typeof expandedUserFolds !== 'undefined' ? expandedUserFolds : null), true)
      : `<div class="md-view">${renderMarkdownRich(raw, role === 'user', paneObj)}</div>`;
    inner = `${toolHtml}${thumbsHtml}${body}`;
    if (_mlMsgHtmlCache.size >= _ML_HTML_CACHE_MAX) {
      const oldest = _mlMsgHtmlCache.keys().next().value;
      _mlMsgHtmlCache.delete(oldest);
    }
    _mlMsgHtmlCache.set(cKey, inner);
  }
  const acts = `<div class="ml-msg-acts">
    <button type="button" class="ml-msg-act" onclick="mlCopyMsg(${idx},${mid})">复制</button>
    <button type="button" class="ml-msg-act${favOn ? ' active' : ''}" onclick="mlFavMsg(${idx},${mid},this)">${favOn ? '★' : '☆'}</button>
    <button type="button" class="ml-msg-act" onclick="mlOpenHandoffMenu(${idx},${mid},event)">转交</button>
  </div>`;
  const sig = `${role}|${raw.length}|${raw.slice(-48)}|${tcnt}`;
  return { sig, html: `<div class="ml-msg ${role}" data-msig="${esc(sig)}">${inner}${acts}</div>` };
}

function _mlRenderTranscriptHtml(msgs, idx, paneObj, pendList) {
  const slice = (msgs || []).slice(-32);
  mlMsgStore[idx] = [];
  const parts = [];
  const sigs = [];
  slice.forEach((m, mi) => {
    const out = _mlRenderOneMsg(m, mi, idx, paneObj, mlMsgStore[idx]);
    if (out) { parts.push(out.html); sigs.push(out.sig); }
  });
  const optHtml = _mlBuildOptHtml(idx, pendList);
  const rt = mlRuntime[idx];
  if (rt) rt.renderedKeys = sigs;
  if (!parts.length && !optHtml) return '<div class="ml-loading">暂无对话记录，可切到「终」查看实时终端</div>';
  return parts.join('') + (optHtml ? `<div class="ml-opt-wrap">${optHtml}</div>` : '');
}

function mlOpenBtwDrawer(idx) {
  const lay = _mlActiveLayout();
  const slot = lay && lay.slots && lay.slots[idx];
  const p = slot && slot.key ? _mlFindPane(slot.key) : null;
  if (!p) return;
  if (typeof openBtwDrawerForPane === 'function') openBtwDrawerForPane(p, idx);
}
function _mlUpdateLiveBars(idx, p, data) {
  const actEl = document.getElementById('mlAct_' + idx);
  const ipEl = document.getElementById('mlIp_' + idx);
  const btwBadge = document.getElementById('mlBtwBadge_' + idx);
  const bs = (data && data.live_status && data.live_status.btw_state) || null;
  if (p && typeof updatePaneBtwState === 'function') updatePaneBtwState(p.remote_key, bs);
  if (btwBadge) {
    const cached = (p && typeof paneBtwStateMap !== 'undefined') ? paneBtwStateMap[p.remote_key] : null;
    const isSideOpen = !!(cached && cached.side_open);
    btwBadge.style.display = isSideOpen ? 'inline-flex' : 'none';
    if (isSideOpen && cached && cached.exit_label) btwBadge.title = `旁路侧栏已开启（${cached.exit_label} 退出）· 点击查看或关闭`;
  }
  if (actEl) {
    const act = data && data.live_activity;
    const ls = data && data.live_status;
    const pend = _mlOptList(p.remote_key);
    const isRun = p.status === 'running' || p.status === 'waiting_input' || pend.some(x => x.state !== 'error');
    const rawLine = (ls && ls.status_line) || (act && act.current_tool) || '';
    const txt = _mlHumanStatusLine(rawLine, pend);
    if (isRun || (act && act.active) || txt) {
      const steps = (act && act.tool_count) ? ` · ${act.tool_count} 步` : '';
      const lbl = p.status === 'waiting_input' ? '等待确认' : (pend.length && p.status === 'running' ? '排队执行中' : '执行中');
      actEl.style.display = 'flex';
      const nextActHtml = `<span class="dot ${esc(p.status === 'waiting_input' ? 'waiting_input' : 'running')}"></span><span class="ml-act-txt" title="${esc(rawLine || txt)}">${esc(lbl + steps + (txt ? ' — ' + txt : ''))}</span>${p.status === 'running' ? `<button type="button" class="ml-act-stop" onclick="mlSendKey(${idx},'c-c')">中断</button>` : ''}`;
      if (actEl.getAttribute('data-sig') !== nextActHtml) {
        actEl.setAttribute('data-sig', nextActHtml);
        actEl.innerHTML = nextActHtml;
      }
    } else if (actEl.style.display !== 'none') {
      actEl.style.display = 'none';
      actEl.removeAttribute('data-sig');
    }
  }
  if (ipEl) {
    const ip = (data && data.live_status && data.live_status.interactive_prompt) || null;
    if (ip && Array.isArray(ip.options) && ip.options.length) {
      ipEl.style.display = 'flex';
      const opts = ip.options.slice(0, 4).map((o, oi) =>
        o.key
          ? `<button type="button" class="btn btn-sm${o.key === 'enter' ? ' btn-ok' : ''}" onclick="mlSendKey(${idx},'${esc(o.key)}')">${esc(o.label)}</button>`
          : `<button type="button" class="btn btn-sm" onclick="mlSendKey(${idx},'${esc(String(o.num || (oi + 1)))}')">${esc(String(o.num || (oi + 1)) + '. ' + String(o.label || '').slice(0, 18))}</button>`
      ).join('');
      const nextIp = `<span class="ml-ip-lbl">${esc(ip.title || '待选择')}</span><div class="ml-ip-opts">${opts}<button type="button" class="btn btn-sm btn-ghost" onclick="mlSendKey(${idx},'esc')">Esc</button></div>`;
      if (ipEl.getAttribute('data-sig') !== nextIp) { ipEl.setAttribute('data-sig', nextIp); ipEl.innerHTML = nextIp; }
    } else if (p.status === 'waiting_input') {
      ipEl.style.display = 'flex';
      const nextIp = `<span class="ml-ip-lbl">等待审批</span><div class="ml-ip-opts"><button type="button" class="btn btn-sm btn-ok" onclick="mlQuickKey(${idx},'y')">批准 y</button><button type="button" class="btn btn-sm btn-warn" onclick="mlQuickKey(${idx},'n')">拒绝 n</button><button type="button" class="btn btn-sm" onclick="mlSendKey(${idx},'enter')">Enter</button><button type="button" class="btn btn-sm btn-ghost" onclick="mlSendKey(${idx},'esc')">Esc</button></div>`;
      if (ipEl.getAttribute('data-sig') !== nextIp) { ipEl.setAttribute('data-sig', nextIp); ipEl.innerHTML = nextIp; }
    } else if (ipEl.style.display !== 'none') {
      ipEl.style.display = 'none';
      ipEl.removeAttribute('data-sig');
    }
  }
}

function _mlCaptureScrollAnchor(body) {
  if (!body) return { top: 0, sig: '', delta: 0, nearBottom: true };
  const top = body.scrollTop;
  const nearBottom = (body.scrollHeight - top - body.clientHeight) < 64;
  let sig = '';
  let delta = 0;
  if (!nearBottom) {
    const msgs = body.querySelectorAll(':scope > .ml-msg[data-msig]');
    for (let i = 0; i < msgs.length; i++) {
      const el = msgs[i];
      if (el.offsetTop + el.offsetHeight > top + 2) {
        sig = el.getAttribute('data-msig') || '';
        delta = el.offsetTop - top;
        break;
      }
    }
  }
  return { top, sig, delta, nearBottom };
}

function _mlRestoreScrollAnchor(body, snap, forceScroll) {
  if (!body) return;
  if (forceScroll || (snap && snap.nearBottom)) {
    const tok = (body._mlSettleTok = (body._mlSettleTok || 0) + 1);
    let lastH = -1, stable = 0, step = 0;
    body.scrollTop = body.scrollHeight;
    const tick = () => {
      if (tok !== body._mlSettleTok) return;
      const h = body.scrollHeight;
      const target = Math.max(0, h - body.clientHeight);
      if (Math.abs(target - body.scrollTop) > 1) body.scrollTop = target;
      if (h === lastH && Math.abs(target - body.scrollTop) <= 2) stable++;
      else stable = 0;
      lastH = h;
      step++;
      if (stable < 2 && step < 3) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return;
  }
  if (snap && snap.sig) {
    const msgs = body.querySelectorAll(':scope > .ml-msg[data-msig]');
    for (let i = 0; i < msgs.length; i++) {
      if ((msgs[i].getAttribute('data-msig') || '') === snap.sig) {
        body.scrollTop = Math.max(0, msgs[i].offsetTop - snap.delta);
        return;
      }
    }
  }
  if (snap) body.scrollTop = Math.min(snap.top, Math.max(0, body.scrollHeight - body.clientHeight));
}

async function mlRefreshSlot(idx, forceScroll) {
  if (!multiLayoutActive || document.hidden) return;
  const lay = _mlActiveLayout();
  if (!lay || !lay.slots[idx]) return;
  const slot = lay.slots[idx];
  const body = document.getElementById('mlBody_' + idx);
  if (!body) return;
  const p = _mlFindPane(slot.key);
  if (!p) return;
  _mlEnsureRuntime(lay.slots.length);
  const rt = mlRuntime[idx];
  _mlBindBodyScroll(idx, body);
  if (rt.lastKey !== p.remote_key || rt.lastTab !== slot.tab) {
    rt.lastKey = p.remote_key;
    rt.lastTab = slot.tab;
    rt.serverSig = '';
    rt.tailServerSig = '';
    rt.sig = '';
    rt.renderedKeys = [];
    rt.lastData = null;
    rt.jumpShown = null;
  }
  if (!forceScroll && Date.now() < (rt.userScrollUntil || 0)) {
    _mlScheduleDeferredRefresh(idx, rt);
    return;
  }
  if (rt.busy && !forceScroll) return;
  const seq = ++rt.reqSeq;
  rt.busy = true;
  try {
    if (slot.tab === 'tail') {
      const useTailSig = !forceScroll && rt.tailServerSig;
      const tSigParam = useTailSig ? `&if_sig=${encodeURIComponent(rt.tailServerSig)}` : '';
      const data = await apiGet(`/api/tail?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&lines=120${tSigParam}`);
      if (!data || seq !== rt.reqSeq || !multiLayoutActive) return;
      if (data.ok && data.unchanged) { _mlUpdateLiveBars(idx, p, null); return; }
      if (!data.ok) { body.innerHTML = `<div class="ml-loading">${esc(data.error || '读取失败')}</div>`; return; }
      if (data.sig) rt.tailServerSig = data.sig;
      if (!forceScroll && Date.now() < (rt.userScrollUntil || 0)) { _mlScheduleDeferredRefresh(idx, rt); return; }
      const sig = 'tail|' + (data.text || '').slice(-400) + '|' + (data.text || '').length;
      if (forceScroll || sig !== rt.sig) {
        // Measure scroll state RIGHT before mutating DOM (never before await!)
        const snap = _mlCaptureScrollAnchor(body);
        rt.sig = sig;
        body.innerHTML = `<pre class="term wrap ml-term">${data.html || esc(data.text || '')}</pre>`;
        _mlRestoreScrollAnchor(body, snap, !!forceScroll);
      }
      _mlUpdateLiveBars(idx, p, null);
      mlOnBodyScroll(idx);
    } else {
      const useIfSig = !forceScroll && rt.serverSig && p.status !== 'running';
      const sigParam = useIfSig ? `&if_sig=${encodeURIComponent(rt.serverSig)}` : '';
      const data = await apiGet(`/api/transcript?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd || '')}&limit=32${sigParam}`);
      if (!data || seq !== rt.reqSeq || !multiLayoutActive) return;
      if (data.ok && data.unchanged) {
        _mlUpdateLiveBars(idx, p, rt.lastData);
        return;
      }
      if (!data.ok) { body.innerHTML = `<div class="ml-loading">${esc(data.error || '读取对话失败')}</div>`; return; }
      if (data.sig) rt.serverSig = data.sig;
      rt.lastData = data;
      _mlSetTranscriptCache(p.remote_key, data);
      if (!forceScroll && Date.now() < (rt.userScrollUntil || 0)) { _mlScheduleDeferredRefresh(idx, rt); return; }
      const rawStatusLine = (data.live_status && data.live_status.status_line) || '';
      const pendList = _mlReconcileOptimistic(p, data.messages || [], rawStatusLine);
      if (data.available === false && !pendList.length) {
        body.innerHTML = `<div class="ml-loading">${esc(data.message || '暂无对话文件')}<br><button type="button" class="btn btn-sm" style="margin-top:8px" onclick="mlSetSlotTab(${idx},'tail')">切换到终端</button></div>`;
        return;
      }
      const msgs = data.messages || [];
      const tailMsg = msgs.length ? String(msgs[msgs.length - 1].text || '') : '';
      const optSig = pendList.map(x => `${x.id}:${x.state}`).join(',');
      const sig = `tr|${msgs.length}|${tailMsg.length}|${tailMsg.slice(-120)}|${optSig}`;
      if (forceScroll || sig !== rt.sig) {
        // Measure scroll anchor RIGHT before DOM mutation so scrolling during fetch is never overridden!
        const snap = _mlCaptureScrollAnchor(body);
        const slice = msgs.slice(-32).filter(m => String(m.text || '').trim());
        const prevKeys = rt.renderedKeys || [];
        const domNodes = body.querySelectorAll(':scope > .ml-msg:not(.optimistic)');
        const canPatch = !forceScroll && prevKeys.length > 0 && domNodes.length === prevKeys.length && slice.length >= prevKeys.length && slice.length <= prevKeys.length + 2;
        if (canPatch) {
          let matchPrefix = 0;
          for (let k = 0; k < prevKeys.length - 1; k++) {
            const m = slice[k];
            const tcnt = (m.tools && m.tools.length) ? (m.tool_count || m.tools.length) : 0;
            const ms = `${m.role === 'user' ? 'user' : 'assistant'}|${String(m.text || '').trim().length}|${String(m.text || '').trim().slice(-48)}|${tcnt}`;
            if (ms === prevKeys[k]) matchPrefix++;
            else break;
          }
          if (matchPrefix >= prevKeys.length - 1) {
            const oldOptWrap = body.querySelector(':scope > .ml-opt-wrap');
            if (oldOptWrap) oldOptWrap.remove();
            for (let k = prevKeys.length - 1; k < slice.length; k++) {
              const store = mlMsgStore[idx] || (mlMsgStore[idx] = []);
              if (k < domNodes.length) {
                const mk = slice[k];
                const mkT = (mk.tools && mk.tools.length) ? (mk.tool_count || mk.tools.length) : 0;
                const mkSig = `${mk.role === 'user' ? 'user' : 'assistant'}|${String(mk.text || '').trim().length}|${String(mk.text || '').trim().slice(-48)}|${mkT}`;
                if (mkSig === prevKeys[k]) continue;
                const out = _mlRenderOneMsg(mk, k, idx, p, store);
                if (out) {
                  const tmp = document.createElement('div');
                  tmp.innerHTML = out.html;
                  if (tmp.firstElementChild) domNodes[k].replaceWith(tmp.firstElementChild);
                  rt.renderedKeys[k] = out.sig;
                }
              } else {
                const out = _mlRenderOneMsg(slice[k], k, idx, p, store);
                if (out) {
                  body.insertAdjacentHTML('beforeend', out.html);
                  rt.renderedKeys.push(out.sig);
                }
              }
            }
            const optHtml = _mlBuildOptHtml(idx, pendList);
            if (optHtml) body.insertAdjacentHTML('beforeend', `<div class="ml-opt-wrap">${optHtml}</div>`);
            rt.sig = sig;
            _mlRestoreScrollAnchor(body, snap, false);
            _mlUpdateLiveBars(idx, p, data);
            mlOnBodyScroll(idx);
            return;
          }
        }
        body.querySelectorAll('details.tool-fold[data-tf-key]').forEach(el => {
          const tk = el.getAttribute('data-tf-key') || '';
          if (!tk || typeof expandedToolFolds === 'undefined') return;
          if (el.open) expandedToolFolds.add(tk);
          else expandedToolFolds.delete(tk);
        });
        rt.sig = sig;
        body.innerHTML = _mlRenderTranscriptHtml(msgs, idx, p, pendList);
        _mlRestoreScrollAnchor(body, snap, !!forceScroll);
      }
      _mlUpdateLiveBars(idx, p, data);
      mlOnBodyScroll(idx);
    }
  } finally {
    if (seq === rt.reqSeq) rt.busy = false;
  }
}

let _mlPollTick = 0;
function _mlDoRefreshSlots(forceMode) {
  if (!multiLayoutActive || document.hidden) return;
  const lay = _mlActiveLayout();
  if (!lay) return;
  _mlEnsureSlots(lay);
  _mlPollTick++;
  const forceAll = !!forceMode;
  const forceScroll = forceMode === true;
  for (let i = 0; i < lay.slots.length; i++) {
    const sk = lay.slots[i].key;
    if (!sk) continue;
    if (!forceAll) {
      const sp = _mlFindPane(sk);
      const isHot = sp && (sp.status === 'running' || sp.status === 'waiting_input');
      // Adaptive polling: idle/done tiles poll every 4th tick to save bandwidth & jitter.
      if (!isHot && (_mlPollTick % 4 !== 0)) continue;
    }
    mlRefreshSlot(i, forceScroll);
  }
}

function refreshMultiLayoutSlots(forceMode) {
  if (!multiLayoutActive || document.hidden) return;
  if (forceMode) {
    _mlLastRefreshAt = Date.now();
    clearTimeout(_mlRefreshTimer); _mlRefreshTimer = null;
    _mlDoRefreshSlots(forceMode);
    return;
  }
  const now = Date.now();
  const wait = 320 - (now - _mlLastRefreshAt);
  if (wait <= 0) {
    _mlLastRefreshAt = now;
    _mlDoRefreshSlots(false);
  } else if (!_mlRefreshTimer) {
    _mlRefreshTimer = setTimeout(() => {
      _mlRefreshTimer = null;
      _mlLastRefreshAt = Date.now();
      _mlDoRefreshSlots(false);
    }, wait);
  }
}

function setMultiLayoutPreset(presetId) {
  const lay = _mlActiveLayout();
  if (!lay) return;
  const pr = _mlGetPreset(presetId);
  lay.preset = pr.id;
  _mlEnsureSlots(lay);
  _mlSaveState();
  renderMultiLayout(true);
}

function activateMultiLayout(id) {
  const found = mlState.list.find(x => x.id === id);
  if (!found) return;
  mlState.activeId = found.id;
  multiLayoutActive = true;
  mlFocusedSlot = 0;
  mlZoomSlot = -1;
  mlBcSelected.clear();
  _mlEnsureSlots(found);
  _mlSaveState();
  _syncMultiModeUI();
  renderMultiLayout(true);
}

function exitMultiLayout() {
  const lay = _mlActiveLayout();
  multiLayoutActive = false;
  if (!selectedKey) {
    const firstSlotKey = lay && Array.isArray(lay.slots) ? (lay.slots.find(s => s && s.key) || {}).key : '';
    const fallback = wsOpenTabs.find(k => _mlFindPane(k)) || firstSlotKey || '';
    if (fallback && _mlFindPane(fallback)) {
      _syncMultiModeUI();
      selectPane(fallback);
      return;
    }
  }
  _syncMultiModeUI();
}

function deleteMultiLayout(id, ev) {
  if (ev) ev.stopPropagation();
  const idx = mlState.list.findIndex(x => x.id === id);
  if (idx < 0) return;
  const wasCurrent = multiLayoutActive && mlState.activeId === id;
  mlState.list.splice(idx, 1);
  if (mlState.activeId === id) {
    mlState.activeId = mlState.list.length ? mlState.list[0].id : null;
  }
  _mlSaveState();
  if (!wasCurrent) {
    renderWsTabBar();
    toast('已删除布局');
    return;
  }
  if (!mlState.activeId) {
    exitMultiLayout();
    toast('已删除布局');
    return;
  }
  renderMultiLayout(true);
  toast('已删除布局');
}

function openMultiLayoutEntry() {
  if (window.innerWidth <= 860) {
    toast('多窗分屏布局更适合宽屏/桌面端使用');
  }
  if (multiLayoutActive) {
    openLayoutModal();
    return;
  }
  if (mlState.list.length) {
    const id = mlState.activeId && mlState.list.some(x => x.id === mlState.activeId) ? mlState.activeId : mlState.list[0].id;
    activateMultiLayout(id);
  } else {
    openLayoutModal();
  }
}

function _renderLayoutModalPresets() {
  const box = document.getElementById('lmPresetGrid');
  if (!box) return;
  box.innerHTML = ML_PRESETS.map(pr => {
    const cells = pr.cells.map(c => `<div class="lm-mini-cell">${c}</div>`).join('');
    return `<button type="button" class="lm-preset-card${mlModalPreset === pr.id ? ' active' : ''}" onclick="selectLayoutModalPreset('${pr.id}')">
      <div class="lm-mini-grid ${pr.cls}">${cells}</div>
      <div class="lm-preset-lbl">${esc(pr.name)}</div>
    </button>`;
  }).join('');
}

function selectLayoutModalPreset(presetId) {
  mlModalPreset = presetId;
  _renderLayoutModalPresets();
  const nm = document.getElementById('lmName');
  const pr = _mlGetPreset(presetId);
  if (nm && (!nm.value.trim() || ML_PRESETS.some(x => x.name === nm.value.trim()))) {
    nm.value = pr.name;
  }
}

function openLayoutModal() {
  closeMoreMenu();
  if (!mlModalPreset) mlModalPreset = 'split_2h';
  const nm = document.getElementById('lmName');
  if (nm) nm.value = _mlGetPreset(mlModalPreset).name;
  _renderLayoutModalPresets();
  const modal = document.getElementById('layoutModal');
  if (modal) modal.classList.add('open');
  if (nm) setTimeout(() => { try { nm.focus(); nm.select(); } catch (_) {} }, 40);
}

function createMultiLayoutFromModal() {
  const pr = _mlGetPreset(mlModalPreset);
  const nmEl = document.getElementById('lmName');
  const name = ((nmEl && nmEl.value.trim()) || pr.name).slice(0, 32);
  const id = 'ml_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5);
  const fillChk = document.getElementById('lmAutoFill');
  const autoFill = !fillChk || !!fillChk.checked;
  const slots = [];
  if (autoFill) {
    const pool = _mlBuildPoolFromTabs();
    for (let i = 0; i < pr.count; i++) {
      slots.push({ key: pool[i] || '', tab: 'transcript' });
    }
  } else {
    for (let i = 0; i < pr.count; i++) slots.push({ key: '', tab: 'transcript' });
  }
  const lay = { id, name, preset: pr.id, slots };
  mlState.list.push(lay);
  mlState.activeId = id;
  mlFocusedSlot = 0;
  _mlSaveState();
  closeModals();
  multiLayoutActive = true;
  _syncMultiModeUI();
  renderMultiLayout(true);
  toast(`已创建布局「${name}」，可随时切换或拖拽重排子窗口`);
}

/* ---- P0 + P1: Compact Mode, Zoom, Keyboard Nav, Resizable Splitters, Broadcast & Handoff ---- */
const _ML_COMPACT_KEY = 'aip_ml_compact_v1';
let mlCompact = (function(){ try { return localStorage.getItem(_ML_COMPACT_KEY) === '1'; } catch (_) { return false; } })();
let mlZoomSlot = -1;
let mlBroadcastOpen = false;
let mlBcSelected = new Set();
let mlBcImages = []; // shared broadcast attachments uploaded per-target at send time
let _mlHandoffPayload = null;

function _mlSyncCompactUI() {
  document.body.classList.toggle('ml-compact', !!mlCompact);
  const btn = document.getElementById('mlCompactBtn');
  if (btn) btn.classList.toggle('btn-active', !!mlCompact);
}
function toggleMlCompact() {
  mlCompact = !mlCompact;
  try { localStorage.setItem(_ML_COMPACT_KEY, mlCompact ? '1' : '0'); } catch (_) {}
  _mlSyncCompactUI();
}
function mlToggleZoom(idx) {
  const lay = _mlActiveLayout();
  if (!lay || idx < 0 || idx >= lay.slots.length) return;
  mlZoomSlot = (mlZoomSlot === idx) ? -1 : idx;
  mlFocusedSlot = idx;
  const grid = document.getElementById('mlGrid');
  if (grid) grid.classList.toggle('has-zoom', mlZoomSlot >= 0);
  for (let i = 0; i < lay.slots.length; i++) {
    const t = document.getElementById('mlTile_' + i);
    if (t) {
      t.classList.toggle('zoomed', i === mlZoomSlot);
      t.classList.toggle('focused', i === mlFocusedSlot);
    }
  }
  _mlApplyRatiosAndSplitters(lay);
}
function mlNavSlotKey(keyName) {
  const lay = _mlActiveLayout();
  if (!lay || !lay.slots.length) return false;
  const n = lay.slots.length;
  let next = -1;
  if (/^[1-4]$/.test(keyName)) {
    const t = parseInt(keyName, 10) - 1;
    if (t < n) next = t;
  } else if (keyName === 'ArrowRight' || keyName === 'ArrowDown') {
    next = (mlFocusedSlot + 1) % n;
  } else if (keyName === 'ArrowLeft' || keyName === 'ArrowUp') {
    next = (mlFocusedSlot - 1 + n) % n;
  }
  if (next < 0) return false;
  mlFocusSlot(next);
  const inp = document.getElementById('mlInput_' + next);
  if (inp) { try { inp.focus(); } catch (_) {} }
  return true;
}
function wsStepTab(delta) {
  const items = [];
  wsOpenTabs.forEach(k => items.push({ type: 'sess', id: k }));
  mlState.list.forEach(l => items.push({ type: 'lay', id: l.id }));
  if (!items.length) return;
  const curIdx = items.findIndex(x =>
    (multiLayoutActive && x.type === 'lay' && x.id === mlState.activeId)
    || (!multiLayoutActive && x.type === 'sess' && x.id === selectedKey)
  );
  const nxt = items[(curIdx + delta + items.length) % items.length];
  if (nxt.type === 'lay') activateMultiLayout(nxt.id);
  else activateWsSessionTab(nxt.id);
}

function _mlApplyRatiosAndSplitters(lay) {
  const grid = document.getElementById('mlGrid');
  const colH = document.getElementById('mlSplitCol');
  const rowH = document.getElementById('mlSplitRow');
  if (!grid || !lay) return;
  const ratios = (lay.ratios && typeof lay.ratios === 'object') ? lay.ratios : { col: 50, row: 50 };
  const col = Math.max(22, Math.min(78, Number(ratios.col) || 50));
  const row = Math.max(22, Math.min(78, Number(ratios.row) || 50));
  const zoomed = mlZoomSlot >= 0;
  const prId = lay.preset;
  if (colH) colH.style.display = 'none';
  if (rowH) rowH.style.display = 'none';
  if (zoomed) { grid.style.gridTemplateColumns = ''; grid.style.gridTemplateRows = ''; return; }
  if (prId === 'split_2h') {
    grid.style.gridTemplateColumns = `${col}% minmax(0, 1fr)`;
    grid.style.gridTemplateRows = 'minmax(0, 1fr)';
    if (colH) { colH.style.display = 'block'; colH.style.left = col + '%'; }
  } else if (prId === 'split_2v') {
    grid.style.gridTemplateColumns = 'minmax(0, 1fr)';
    grid.style.gridTemplateRows = `${row}% minmax(0, 1fr)`;
    if (rowH) { rowH.style.display = 'block'; rowH.style.top = row + '%'; rowH.style.left = '6px'; }
  } else if (prId === 'split_3l') {
    grid.style.gridTemplateColumns = `${col}% minmax(0, 1fr)`;
    grid.style.gridTemplateRows = `${row}% minmax(0, 1fr)`;
    if (colH) { colH.style.display = 'block'; colH.style.left = col + '%'; }
    if (rowH) { rowH.style.display = 'block'; rowH.style.top = row + '%'; rowH.style.left = col + '%'; }
  } else if (prId === 'split_4') {
    grid.style.gridTemplateColumns = `${col}% minmax(0, 1fr)`;
    grid.style.gridTemplateRows = `${row}% minmax(0, 1fr)`;
    if (colH) { colH.style.display = 'block'; colH.style.left = col + '%'; }
    if (rowH) { rowH.style.display = 'block'; rowH.style.top = row + '%'; rowH.style.left = '6px'; }
  } else {
    grid.style.gridTemplateColumns = '';
    grid.style.gridTemplateRows = '';
  }
}
function mlStartSplitDrag(ev, axis) {
  ev.preventDefault();
  const lay = _mlActiveLayout();
  const host = document.getElementById('mlGridHost');
  const handle = document.getElementById(axis === 'col' ? 'mlSplitCol' : 'mlSplitRow');
  if (!lay || !host) return;
  if (!lay.ratios || typeof lay.ratios !== 'object') lay.ratios = { col: 50, row: 50 };
  if (handle) handle.classList.add('active');
  document.body.classList.add('ml-resizing');
  const hostRect = host.getBoundingClientRect();
  let lastCol = lay.ratios.col, lastRow = lay.ratios.row;
  let dragRaf = 0;
  let lastEv = null;
  const apply = () => {
    dragRaf = 0;
    if (!lastEv) return;
    if (axis === 'col' && hostRect.width > 0) {
      const nextCol = Math.round(Math.max(22, Math.min(78, ((lastEv.clientX - hostRect.left) / hostRect.width) * 100)) * 10) / 10;
      if (nextCol === lastCol) return;
      lay.ratios.col = lastCol = nextCol;
    } else if (axis === 'row' && hostRect.height > 0) {
      const nextRow = Math.round(Math.max(22, Math.min(78, ((lastEv.clientY - hostRect.top) / hostRect.height) * 100)) * 10) / 10;
      if (nextRow === lastRow) return;
      lay.ratios.row = lastRow = nextRow;
    }
    _mlApplyRatiosAndSplitters(lay);
  };
  const onMove = (me) => {
    lastEv = me;
    if (!dragRaf) dragRaf = requestAnimationFrame(apply);
  };
  const onUp = () => {
    if (dragRaf) cancelAnimationFrame(dragRaf);
    if (handle) handle.classList.remove('active');
    document.body.classList.remove('ml-resizing');
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    _mlSaveState();
  };
  document.addEventListener('mousemove', onMove, { passive: true });
  document.addEventListener('mouseup', onUp);
}
function mlResetSplitRatio(axis) {
  const lay = _mlActiveLayout();
  if (!lay) return;
  if (!lay.ratios || typeof lay.ratios !== 'object') lay.ratios = { col: 50, row: 50 };
  lay.ratios[axis === 'col' ? 'col' : 'row'] = 50;
  _mlSaveState();
  _mlApplyRatiosAndSplitters(lay);
  toast('已恢复均分比例');
}

function _mlRenderBroadcastTargets() {
  const box = document.getElementById('mlBcTargets');
  const lay = _mlActiveLayout();
  if (!box || !lay) return;
  const activeSlots = [];
  lay.slots.forEach((s, i) => {
    const sp = s && s.key ? _mlFindPane(s.key) : null;
    if (sp) activeSlots.push({ idx: i, p: sp });
  });
  if (!mlBcSelected.size) activeSlots.forEach(x => mlBcSelected.add(x.idx));
  box.innerHTML = `<span style="color:var(--muted)">目标：</span>` + (activeSlots.length
    ? activeSlots.map(x => `<label class="ml-bc-chk"><input type="checkbox"${mlBcSelected.has(x.idx) ? ' checked' : ''} onchange="mlToggleBcTarget(${x.idx},this.checked)">#${x.idx + 1} ${esc(x.p.session)}</label>`).join('')
    : '<span style="color:var(--muted)">暂无已分配会话</span>');
}
function mlToggleBcTarget(idx, on) {
  if (on) mlBcSelected.add(idx);
  else mlBcSelected.delete(idx);
}
function toggleMlBroadcast() {
  mlBroadcastOpen = !mlBroadcastOpen;
  const bar = document.getElementById('mlBroadcastBar');
  const btn = document.getElementById('mlBroadcastBtn');
  if (bar) bar.style.display = mlBroadcastOpen ? 'flex' : 'none';
  if (btn) btn.classList.toggle('btn-active', mlBroadcastOpen);
  if (mlBroadcastOpen) {
    _mlRenderBroadcastTargets();
    mlRenderBcImgStrip();
    const inp = document.getElementById('mlBcInput');
    if (inp) setTimeout(() => { try { inp.focus(); } catch (_) {} }, 20);
  }
}
function mlPickBcImage() {
  mlUploadSlot = -999; // sentinel for broadcast image picker
  const inp = document.getElementById('mlImgInput');
  if (inp) { inp.value = ''; inp.click(); }
}
function mlOnBcPaste(ev) {
  const cd = ev && ev.clipboardData;
  if (!cd || !cd.items) return;
  const imgs = [];
  for (let i = 0; i < cd.items.length; i++) {
    const it = cd.items[i];
    if (it.kind === 'file' && String(it.type || '').startsWith('image/')) {
      const f = it.getAsFile();
      if (f) imgs.push(f);
    }
  }
  if (imgs.length) { ev.preventDefault(); mlAddBcImages(imgs); return; }
  const el = ev.target;
  if (el && typeof maybeFoldPastedText === 'function') {
    maybeFoldPastedText(ev, el, '__broadcast__', 'mlBcPasteStrip', (t) => {
      _mlAutoSizeEl(t);
      if (typeof scheduleAutoMdPreview === 'function') scheduleAutoMdPreview(t, document.getElementById('mlBcMdHl'));
    });
  }
}
function mlAddBcImages(files) {
  const valid = files.filter(f => f && (String(f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(f.name || '')));
  const avail = _MAX_PENDING_IMGS - mlBcImages.length;
  if (avail <= 0) { toast(`群发最多附加 ${_MAX_PENDING_IMGS} 张图片`, true); return; }
  valid.slice(0, avail).forEach(file => {
    if (file.size > _MAX_IMG_BYTES) { toast('图片超过 8MB 上限', true); return; }
    const id = 'bc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const reader = new FileReader();
    reader.onload = () => {
      mlBcImages.push({ id, name: file.name || 'clipboard.png', mime: file.type || 'image/png', dataUrl: String(reader.result || ''), size: file.size || 0 });
      mlRenderBcImgStrip();
    };
    reader.readAsDataURL(file);
  });
}
function mlRenderBcImgStrip() {
  const strip = document.getElementById('mlBcImgStrip');
  if (!strip) return;
  if (!mlBcImages.length) { strip.classList.remove('open'); strip.innerHTML = ''; return; }
  strip.classList.add('open');
  strip.innerHTML = mlBcImages.map(im =>
    `<div class="ml-img-chip" title="${esc(im.name + ' · ' + fmtBytes(im.size || 0))}"><img src="${esc(im.dataUrl)}" alt="img"><button type="button" class="ml-img-x" onclick="mlRemoveBcImg('${esc(im.id)}')" title="移除">×</button></div>`
  ).join('');
}
function mlRemoveBcImg(id) {
  mlBcImages = mlBcImages.filter(x => x.id !== id);
  mlRenderBcImgStrip();
}
function mlOnBcKey(ev) {
  const el = ev.target;
  if (typeof handleSmartMdKeydown === 'function' && handleSmartMdKeydown(ev, el, (t) => {
    _mlAutoSizeEl(t);
    scheduleAutoMdPreview(t, document.getElementById('mlBcMdHl'));
  }, false)) return;
  if ((ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) || (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey))) {
    ev.preventDefault();
    mlSendBroadcast();
  }
}
async function mlSendBroadcast() {
  const lay = _mlActiveLayout();
  const inp = document.getElementById('mlBcInput');
  const rawBcTxt = (inp ? inp.value : '') || '';
  const txt = typeof expandPasteTokens === 'function' ? expandPasteTokens('__broadcast__', rawBcTxt) : rawBcTxt;
  if (!lay) return;
  const targets = [];
  lay.slots.forEach((s, i) => {
    if (!mlBcSelected.has(i) || !s || !s.key) return;
    const sp = _mlFindPane(s.key);
    if (sp) targets.push({ idx: i, p: sp });
  });
  if (!targets.length) { toast('请先勾选至少一个群发窗格', true); return; }
  if (!txt.trim() && !mlBcImages.length) { toast('请输入群发内容或粘贴图片', true); return; }
  let okCnt = 0;
  const failed = [];
  const imgSnap = mlBcImages.slice();
  for (const t of targets) {
    let payloadText = txt;
    if (imgSnap.length) {
      const upPaths = [];
      for (const im of imgSnap) {
        try {
          const r = await fetch('/api/upload_image', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ai-panel' },
            body: JSON.stringify({ node: t.p.node_id, target: t.p.pane_id, filename: im.name, data_url: im.dataUrl }),
          });
          const dj = await r.json();
          if (r.ok && dj && dj.ok && dj.path) upPaths.push(dj.path);
        } catch (_) {}
      }
      if (upPaths.length) {
        payloadText = txt.trim()
          ? `请查看以下图片：\n${upPaths.join('\n')}\n\n${txt}`
          : `请查看以下图片并回复：\n${upPaths.join('\n')}`;
      }
    }
    const res = await apiCmd('send', { target: t.p.pane_id, text: payloadText, force: true }, t.p.node_id, true);
    if (res && res.ok) {
      okCnt++;
      const optL = _mlOptList(t.p.remote_key);
      optL.push({
        id: 'mbc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
        text: txt.trim() || `（群发 ${imgSnap.length} 张图片）`,
        payloadText,
        images: [],
        ts: Date.now(),
        state: res.queued ? '已加入服务端队列' : (t.p.status === 'running' ? '已送达 · 排队等待当前轮完成…' : '已送达，等待响应…'),
        errMsg: '',
      });
      if (optL.length > 8) optL.splice(0, optL.length - 8);
      _saveMlOptMap();
      _mlSyncOptDom(t.idx, t.p);
      if (typeof pushPromptHistory === 'function') pushPromptHistory(t.p.remote_key, txt || payloadText);
    } else {
      failed.push(t.p.session);
    }
  }
  if (okCnt > 0) {
    if (inp) { inp.value = ''; _mlAutoSizeEl(inp); }
    if (typeof clearAutoMdPreview === 'function') clearAutoMdPreview(document.getElementById('mlBcMdHl'));
    if (typeof clearPasteChips === 'function') clearPasteChips('__broadcast__', 'mlBcPasteStrip');
    mlBcImages = [];
    mlRenderBcImgStrip();
    fastPollUntil = Date.now() + 6000;
    setTimeout(() => refreshMultiLayoutSlots('manual'), 450);
  }
  toast(failed.length ? `群发完成 ${okCnt}/${targets.length}，失败：${failed.join('、')}` : `已群发到 ${okCnt} 个窗格`, failed.length > 0 && okCnt === 0);
}

function mlCopyMsg(idx, mid) {
  const m = (mlMsgStore[idx] || [])[mid];
  if (m && m.text) copyText(m.text, '已复制');
}
function mlFavMsg(idx, mid, btn) {
  const lay = _mlActiveLayout();
  const p = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  const m = (mlMsgStore[idx] || [])[mid];
  if (!p || !m || typeof addBookmarkRecord !== 'function') return;
  const added = addBookmarkRecord(m.text, m.role, m.ts, false, p);
  if (btn) { btn.classList.toggle('active', added); btn.textContent = added ? '★' : '☆'; }
  toast(added ? '已收藏' : '已取消收藏');
}
function mlOpenHandoffMenu(idx, mid, ev) {
  if (ev) ev.stopPropagation();
  const lay = _mlActiveLayout();
  const srcP = lay && lay.slots[idx] ? _mlFindPane(lay.slots[idx].key) : null;
  const m = (mlMsgStore[idx] || [])[mid];
  const pop = document.getElementById('mlHandoffPop');
  if (!lay || !srcP || !m || !pop) return;
  const targets = [];
  lay.slots.forEach((s, ti) => {
    if (ti === idx || !s || !s.key) return;
    const tp = _mlFindPane(s.key);
    if (tp) targets.push({ ti, p: tp });
  });
  if (!targets.length) { toast('没有可转交的其他窗格', true); return; }
  _mlHandoffPayload = { src: srcP.session, text: m.text.slice(0, 3000) };
  pop.innerHTML = `<div class="ml-handoff-hdr">转交到其他窗格（填入输入框）</div>` + targets.map(t =>
    `<button type="button" class="ml-handoff-btn" onclick="mlHandoffToSlot(${t.ti})"><span class="dot ${esc(t.p.status)}"></span>#${t.ti + 1} ${esc(t.p.session)}</button>`
  ).join('');
  pop.classList.add('open');
  if (ev && ev.target) {
    const r = ev.target.getBoundingClientRect();
    let left = r.left;
    if (left + 210 > window.innerWidth - 10) left = Math.max(10, window.innerWidth - 220);
    let top = r.bottom + 4;
    if (top + 160 > window.innerHeight - 10) top = Math.max(10, r.top - 150);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }
}
function closeMlHandoffPop() {
  const pop = document.getElementById('mlHandoffPop');
  if (pop) pop.classList.remove('open');
  _mlHandoffPayload = null;
}
function mlHandoffToSlot(targetIdx) {
  const payload = _mlHandoffPayload;
  closeMlHandoffPop();
  if (!payload) return;
  const inp = document.getElementById('mlInput_' + targetIdx);
  if (!inp) return;
  const snippet = `[来自 ${payload.src}]\n${payload.text}\n\n`;
  inp.value = inp.value ? (inp.value.trimEnd() + '\n\n' + snippet) : snippet;
  mlOnInputDraft(targetIdx, inp.value, inp);
  mlFocusSlot(targetIdx);
  try { inp.focus(); } catch (_) {}
  toast(`已转交到槽位 #${targetIdx + 1} 输入框`);
}
document.addEventListener('click', (e) => {
  const hp = document.getElementById('mlHandoffPop');
  if (hp && hp.classList.contains('open') && !hp.contains(e.target)) closeMlHandoffPop();
  const ap = document.getElementById('mlAcPop');
  if (ap && ap.classList.contains('open') && !ap.contains(e.target) && !(e.target && e.target.classList && e.target.classList.contains('ml-input'))) mlCloseAc();
});

_mlSyncCompactUI();
_syncLeftSidebarUI();
renderWsTabBar();
