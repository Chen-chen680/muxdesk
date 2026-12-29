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


function savedDesktopLayout() {
  if (isMobileUI() || location.hash || !_mlActiveLayout()) return null;
  try { return localStorage.getItem('aip_layout_open_v1') === '1' ? mlState.activeId : null; }
  catch (_) { return null; }
}

function withLayout(run) {
  if (typeof renderMultiLayout === 'function') return run();
  return loadFeature('layout').then(ok => { if (ok) return run(); });
}
function openMultiLayoutEntry() { return withLayout(() => showMultiLayoutEntry()); }
function openLayoutModal() { return withLayout(() => showLayoutModal()); }
function quickSplitFromTabs(id) { return withLayout(() => createQuickSplit(id)); }
function activateMultiLayout(id) { return withLayout(() => showMultiLayout(id)); }
function deleteMultiLayout(id, ev) {
  if (ev) ev.stopPropagation();
  return withLayout(() => removeMultiLayout(id));
}

_syncLeftSidebarUI();
renderWsTabBar();
