/* Mobile UX enhancements (P0 + P1): visualViewport keyboard adaptation, layered back-button
 * navigation, edge-swipe back, pull-to-refresh, card long-press & quick-approve sheets,
 * thumb-zone bottom tab bar, mobile slash/key bottom sheet, and haptic feedback. */

let _mobInPopstate = false;
let _mobCardSuppressClick = false;
let _mobActiveSheetKey = '';

function isMobileUI() { return window.innerWidth <= 860; }
function isTouchPhone() {
  if (!isMobileUI()) return false;
  try {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
  } catch (_) {}
  return 'ontouchstart' in window;
}
function haptic(ms) {
  try {
    if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate(ms || 10);
  } catch (_) {}
}

/* ---- Soft keyboard & visualViewport adaptation ---- */
function _syncMobileViewport() {
  const vv = window.visualViewport;
  if (!isMobileUI()) {
    document.documentElement.style.removeProperty('--vvh');
    document.body.classList.remove('kb-open');
    return;
  }
  const h = vv ? vv.height : window.innerHeight;
  document.documentElement.style.setProperty('--vvh', Math.round(h) + 'px');
  const kbOpen = vv ? ((window.innerHeight - vv.height) > 120 && vv.scale <= 1.05) : false;
  document.body.classList.toggle('kb-open', kbOpen);
  if (kbOpen && vv && vv.offsetTop > 0) {
    try { window.scrollTo(0, 0); } catch (_) {}
  }
}
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', _syncMobileViewport);
  window.visualViewport.addEventListener('scroll', _syncMobileViewport);
}
window.addEventListener('resize', _syncMobileViewport);
(function initMobComposerPlaceholder() {
  const ta = document.getElementById('sendText');
  if (ta && isTouchPhone()) {
    ta.placeholder = '输入指令（点「发送」发出，回车换行）';
  }
  if (isMobileUI() && typeof rightPanelOpen !== 'undefined' && rightPanelOpen) {
    rightPanelOpen = false;
    if (typeof _syncRightPanelClasses === 'function') _syncRightPanelClasses();
  }
  _syncMobileViewport();
})();

/* ---- Layered history stack (back button closes sheet -> modal -> reader -> detail) ---- */
function mobPushLayer(name) {
  if (!isMobileUI() || _mobInPopstate) return;
  try {
    const cur = history.state || {};
    if (cur.muxLayer === name) return;
    history.pushState({ muxLayer: name }, '');
  } catch (_) {}
}
function openMobSheet(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('open');
  mobPushLayer('sheet:' + id);
}
function onMobSheetBackdropClick(ev, id) {
  if (ev && ev.target && ev.target.id === id) closeMobSheet(id);
}
function closeMobSheet(id, mode) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('open');
  if (mode === 'pop' || !isMobileUI() || _mobInPopstate) return;
  try {
    if (history.state && history.state.muxLayer === 'sheet:' + id) {
      if (mode === 'swap') {
        history.replaceState({ muxLayer: document.body.classList.contains('mobile-detail') ? 'detail' : 'list' }, '');
      } else {
        history.back();
      }
    }
  } catch (_) {}
}
function _closeTopMobLayer(fromPop) {
  const openSheet = Array.from(document.querySelectorAll('.mob-sheet-bg.open')).pop();
  if (openSheet) { openSheet.classList.remove('open'); return true; }
  const openModal = Array.from(document.querySelectorAll('.modal-bg.open')).pop();
  if (openModal) { openModal.classList.remove('open'); return true; }
  if (typeof rightPanelOpen !== 'undefined' && rightPanelOpen && isMobileUI()) {
    const prev = _mobInPopstate;
    _mobInPopstate = true;
    try { closeRightPanel(); } finally { _mobInPopstate = prev; }
    return true;
  }
  if (document.body.classList.contains('mobile-detail')) {
    document.body.classList.remove('mobile-detail');
    return true;
  }
  return false;
}
window.addEventListener('popstate', () => {
  if (!isMobileUI()) return;
  _mobInPopstate = true;
  try { _closeTopMobLayer(true); } finally { _mobInPopstate = false; }
});

/* ---- Bottom navigation & subbar sync ---- */
function syncMobNavUI() {
  document.querySelectorAll('#mobNavBar .mob-nav-btn').forEach(btn => {
    const t = btn.dataset.mobTab;
    const isAct = (t === 'panel')
      ? (typeof rightPanelOpen !== 'undefined' && rightPanelOpen)
      : (t === activeTab && !(typeof rightPanelOpen !== 'undefined' && rightPanelOpen));
    btn.classList.toggle('active', !!isAct);
  });
  const tabsEl = document.querySelector('.tabs');
  if (tabsEl) {
    const sw = document.getElementById('subwinTabs');
    const hasSibs = !!(sw && sw.children && sw.children.length > 0);
    tabsEl.classList.toggle('has-mob-subbar', activeTab === 'tail' || hasSibs);
  }
}
function mobNavGo(target) {
  haptic(8);
  if (target === 'panel') {
    if (typeof rightPanelOpen !== 'undefined' && rightPanelOpen) closeRightPanel();
    else openRightPanel('overview');
    syncMobNavUI();
    return;
  }
  if (target === 'more') {
    openMobMoreSheet();
    return;
  }
  if (typeof rightPanelOpen !== 'undefined' && rightPanelOpen) {
    rightPanelOpen = false;
    try { localStorage.setItem('aip_rp_open', '0'); } catch (_) {}
    _syncRightPanelClasses();
    if (history.state && history.state.muxLayer === 'reader') {
      try { history.replaceState({ muxLayer: 'detail' }, ''); } catch (_) {}
    }
  }
  switchTab(target);
  syncMobNavUI();
}

/* ---- Card inline quick-approve & long-press action sheet ---- */
async function approveFromCard(nodeId, paneId, decision, ev) {
  if (ev) ev.stopPropagation();
  haptic(14);
  const res = await apiCmd('approve', { target: paneId, decision }, nodeId || 'local');
  if (res && res.ok) toast(decision === 'y' ? '已允许执行' : '已拒绝执行');
  else toast((res && res.error) || '操作失败', true);
  setTimeout(fetchPanes, 350);
}

function bindMobCardLongPress(el, rk) {
  let timer = null, sx = 0, sy = 0;
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  el.addEventListener('touchstart', (e) => {
    if (!isMobileUI() || e.touches.length !== 1) return;
    if (e.target && e.target.closest('button')) return;
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY;
    clear();
    timer = setTimeout(() => {
      timer = null;
      _mobCardSuppressClick = true;
      setTimeout(() => { _mobCardSuppressClick = false; }, 550);
      haptic(18);
      openMobCardSheet(rk);
    }, 450);
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!timer || !e.touches.length) return;
    const t = e.touches[0];
    if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) clear();
  }, { passive: true });
  el.addEventListener('touchend', clear, { passive: true });
  el.addEventListener('touchcancel', clear, { passive: true });
}

function openMobCardSheet(rk) {
  const p = allSessionPanes.find(x => x.remote_key === rk);
  if (!p) return;
  _mobActiveSheetKey = rk;
  const titleEl = document.getElementById('mobCardSheetTitle');
  const bodyEl = document.getElementById('mobCardSheetBody');
  if (titleEl) titleEl.textContent = `${p.session} · ${p.node_id || 'local'}`;
  if (!bodyEl) return;
  const pinned = isPanePinned(rk);
  const acts = [];
  if (p.status === 'waiting_input') {
    acts.push(`<button type="button" class="mob-act-btn ok" onclick="closeMobSheet('mobCardSheet','swap');approveFromCard('${esc(p.node_id)}','${esc(p.pane_id)}','y')">✓ 允许执行</button>`);
    acts.push(`<button type="button" class="mob-act-btn danger" onclick="closeMobSheet('mobCardSheet','swap');approveFromCard('${esc(p.node_id)}','${esc(p.pane_id)}','n')">✗ 拒绝执行</button>`);
  }
  acts.push(`<button type="button" class="mob-act-btn" onclick="mobCardAct('pin')">${pinned ? '★ 取消置顶' : '☆ 置顶会话'}</button>`);
  if (p.node_id === 'local') {
    acts.push(`<button type="button" class="mob-act-btn" onclick="mobCardAct('mute')">${p.muted ? '取消静音' : '静音提醒'}</button>`);
  }
  acts.push(`<button type="button" class="mob-act-btn" onclick="mobCardAct('new_conv')">+ 同目录新对话</button>`);
  acts.push(`<button type="button" class="mob-act-btn" onclick="mobCardAct('tail')">打开终端</button>`);
  acts.push(`<button type="button" class="mob-act-btn" onclick="mobCardAct('copy')">复制会话名</button>`);
  bodyEl.innerHTML = `<div class="mob-grid cols-2">${acts.join('')}</div>`;
  openMobSheet('mobCardSheet');
}
async function mobCardAct(act) {
  const rk = _mobActiveSheetKey;
  const p = allSessionPanes.find(x => x.remote_key === rk);
  closeMobSheet('mobCardSheet', 'swap');
  if (!p) return;
  haptic(10);
  if (act === 'pin') togglePinPane(rk);
  else if (act === 'mute') { await apiCmd(p.muted ? 'unmute' : 'mute', { target: p.session }); fetchPanes(); }
  else if (act === 'new_conv') startNewConvSameDir(rk);
  else if (act === 'tail') { selectPane(rk); switchTab('tail'); }
  else if (act === 'copy') copyText(p.session, '已复制会话名');
}

/* ---- Mobile quick commands & terminal keys sheet ---- */
function openMobQuickSheet() {
  const p = currentPane();
  if (!p) { toast('请先选择一个会话', true); return; }
  haptic(8);
  const body = document.getElementById('mobQuickSheetBody');
  if (!body) return;
  const cmds = [
    { cmd: '/status', sub: '状态用量' },
    { cmd: '/diff', sub: '代码改动' },
    { cmd: '/model', sub: '切换模型' },
    { cmd: '/btw', sub: '旁路提问' },
    { cmd: '/memory', sub: '长期记忆' },
    { cmd: '/image', sub: '上传图片' },
    { cmd: '/compact', sub: '压缩上下文' },
    { cmd: '/skills', sub: '命令列表' },
    { cmd: '/help', sub: '查看帮助' },
  ];
  if (p.tool === 'agy' || p.tool === 'claude') cmds.splice(6, 0, { cmd: '/artifact', sub: '产物/Plans' });
  const cmdBtns = cmds.map(c =>
    `<button type="button" class="mob-act-btn mono" onclick="runMobQuickCmd('${c.cmd}')"><span>${c.cmd}</span><span class="sub">${c.sub}</span></button>`
  ).join('');
  const keys = [
    { k: 'C-c', lbl: 'Ctrl+C', act: 'cancel' },
    { k: 'esc', lbl: 'Esc' },
    { k: 'enter', lbl: 'Enter' },
    { k: 'tab', lbl: 'Tab' },
    { k: 'up', lbl: '↑' },
    { k: 'down', lbl: '↓' },
    { k: 'left', lbl: '←' },
    { k: 'right', lbl: '→' },
    { k: 'y', lbl: 'y (允许)', act: 'y' },
    { k: 'n', lbl: 'n (拒绝)', act: 'n' },
    { k: 'space', lbl: 'Space' },
    { k: 'pgdn', lbl: 'PgDn' },
  ];
  const keyBtns = keys.map(it =>
    `<button type="button" class="mob-act-btn mono${it.act==='cancel'||it.act==='n'?' danger':(it.act==='y'?' ok':'')}" onclick="runMobQuickKey('${it.k}','${it.act||''}')">${it.lbl}</button>`
  ).join('');
  body.innerHTML = `<div><div class="mob-sec-lbl">常用指令</div><div class="mob-grid">${cmdBtns}</div></div><div><div class="mob-sec-lbl">终端按键</div><div class="mob-grid cols-4">${keyBtns}</div></div>`;
  openMobSheet('mobQuickSheet');
}
async function runMobQuickCmd(cmd) {
  const p = currentPane();
  closeMobSheet('mobQuickSheet', 'swap');
  if (!p) return;
  haptic(10);
  if (cmd === '/status') { openStatusModal(); return; }
  if (cmd === '/diff') { switchTab('git_diff'); return; }
  if (cmd === '/model') { toggleModelPop(); return; }
  if (cmd === '/btw') { openBtwModal(); return; }
  if (cmd === '/memory') { openRightPanel('memory'); return; }
  if (cmd === '/image') { pickImageFiles(); return; }
  if (cmd === '/skills') { openSkillsModal(); return; }
  if (cmd === '/artifact') { openArtifactBrowser(); return; }
  const res = await apiCmd('send', { target: p.pane_id, text: cmd, force: true }, p.node_id);
  if (res && res.ok) toast('已发送 ' + cmd);
  else toast((res && res.error) || '发送失败', true);
}
async function runMobQuickKey(key, act) {
  haptic(10);
  if (act === 'cancel') { closeMobSheet('mobQuickSheet', 'swap'); await sendCancel(); return; }
  if (act === 'y' || act === 'n') { closeMobSheet('mobQuickSheet', 'swap'); await sendApprove(act); return; }
  await sendKey(key);
}

/* ---- Mobile more actions bottom sheet ---- */
function openMobMoreSheet() {
  const p = currentPane();
  if (!p) return;
  const body = document.getElementById('mobMoreSheetBody');
  if (!body) return;
  const navBtns = [
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');switchTab('tool_info')">详情</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');switchTab('events')">日志</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');switchTab('queue')">队列</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');refreshActiveTab()">刷新</button>`,
  ];
  const memPend = (typeof memState !== 'undefined' && memState.pendingCount > 0) ? ` (${memState.pendingCount})` : '';
  const toolBtns = [
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');openRightPanel('memory')">记忆${memPend}</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');openCmdPalette()">搜索</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');openStatusModal()">用量</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');openFavModal()">收藏</button>`,
  ];
  const ops = [
    `<button type="button" class="mob-act-btn ok" onclick="closeMobSheet('mobMoreSheet','swap');sendApprove('y')">✓ 批准 (y)</button>`,
    `<button type="button" class="mob-act-btn danger" onclick="closeMobSheet('mobMoreSheet','swap');sendApprove('n')">✗ 拒绝 (n)</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');sendCancel()">中断 Ctrl+C</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');openNewModal()">新建会话</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');toggleKeypad()">终端键盘</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');openArtifactBrowser()">产物 /artifact</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');openHandoffModal()">交接摘要</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');openSubwinModal('new_window')">同目录新对话</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');openSubwinModal('split_h')">左右分屏</button>`,
    p.node_id === 'local' ? `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');toggleMute()">${p.muted ? '取消静音' : '静音'}</button>` : '',
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet','swap');openRenameModal()">重命名</button>`,
    `<button type="button" class="mob-act-btn danger" onclick="closeMobSheet('mobMoreSheet','swap');killCurrentPane()">关闭窗格</button>`,
    `<button type="button" class="mob-act-btn danger" onclick="closeMobSheet('mobMoreSheet','swap');openKillModal()">关闭会话</button>`,
  ].filter(Boolean);
  body.innerHTML = `<div><div class="mob-sec-lbl">快捷工具</div><div class="mob-grid cols-4">${toolBtns.join('')}</div></div><div><div class="mob-sec-lbl">更多视图</div><div class="mob-grid cols-4">${navBtns.join('')}</div></div><div><div class="mob-sec-lbl">会话操作</div><div class="mob-grid">${ops.join('')}</div></div>`;
  openMobSheet('mobMoreSheet');
}

/* ---- Left-edge swipe-right gesture (back) ---- */
(function initEdgeSwipeBack() {
  let sx = 0, sy = 0, armed = false;
  document.addEventListener('touchstart', (e) => {
    armed = false;
    if (!isMobileUI() || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (t.clientX > 28) return;
    const tg = e.target;
    if (tg && tg.closest('input, textarea, select, .dv-table-scroll, .cv-root, .code-block, .composer-bar, .keypad-bar')) return;
    sx = t.clientX; sy = t.clientY; armed = true;
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!armed || !e.changedTouches.length) return;
    armed = false;
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (dx > 72 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      if (_closeTopMobLayer(false)) haptic(10);
    }
  }, { passive: true });
})();

/* ---- Pull-to-refresh on session list ---- */
(function initPullToRefresh() {
  const list = document.getElementById('sessionList');
  const banner = document.getElementById('ptrBanner');
  if (!list || !banner) return;
  let sy = 0, pulling = false, dist = 0, busy = false;
  list.addEventListener('touchstart', (e) => {
    if (!isMobileUI() || busy || e.touches.length !== 1 || list.scrollTop > 0) { pulling = false; return; }
    sy = e.touches[0].clientY; dist = 0; pulling = true;
  }, { passive: true });
  list.addEventListener('touchmove', (e) => {
    if (!pulling || !e.touches.length) return;
    if (list.scrollTop > 0) { pulling = false; banner.style.height = '0px'; banner.classList.remove('pulling', 'ready'); return; }
    const dy = e.touches[0].clientY - sy;
    if (dy <= 6) return;
    dist = Math.min(84, dy * 0.55);
    banner.style.height = Math.round(dist) + 'px';
    banner.classList.add('pulling');
    const ready = dist >= 48;
    banner.classList.toggle('ready', ready);
    banner.textContent = ready ? '松开刷新' : '下拉刷新';
  }, { passive: true });
  const end = async () => {
    if (!pulling) return;
    pulling = false;
    if (dist >= 48 && !busy) {
      busy = true;
      haptic(12);
      banner.style.height = '34px';
      banner.textContent = '刷新中…';
      try { await Promise.all([fetchNodes(), fetchPanes(), fetchQueue()]); } catch (_) {}
      setTimeout(() => {
        banner.style.height = '0px';
        banner.classList.remove('pulling', 'ready');
        banner.textContent = '下拉刷新';
        busy = false;
      }, 260);
    } else {
      banner.style.height = '0px';
      banner.classList.remove('pulling', 'ready');
    }
    dist = 0;
  };
  list.addEventListener('touchend', end, { passive: true });
  list.addEventListener('touchcancel', end, { passive: true });
})();

/* ---- Bottom sheet swipe-down-to-dismiss ---- */
(function initMobSheetSwipeDismiss() {
  document.querySelectorAll('.mob-sheet-bg').forEach(bg => {
    const sheet = bg.querySelector('.mob-sheet');
    const body = bg.querySelector('.mob-sheet-body');
    if (!sheet) return;
    let sy = 0, dy = 0, dragging = false;
    sheet.addEventListener('touchstart', (e) => {
      if (!isMobileUI() || e.touches.length !== 1) return;
      const onHandle = e.target && e.target.closest('.mp-handle, .mob-sheet-hdr');
      if (!onHandle && body && body.scrollTop > 2) return;
      sy = e.touches[0].clientY; dy = 0; dragging = true;
      sheet.style.transition = 'none';
    }, { passive: true });
    sheet.addEventListener('touchmove', (e) => {
      if (!dragging || !e.touches.length) return;
      const cur = e.touches[0].clientY - sy;
      if (cur <= 0) { dy = 0; sheet.style.transform = ''; return; }
      if (!e.target.closest('.mp-handle, .mob-sheet-hdr') && body && body.scrollTop > 2) { dragging = false; sheet.style.transform = ''; return; }
      dy = cur;
      sheet.style.transform = `translateY(${Math.round(dy)}px)`;
    }, { passive: true });
    const done = () => {
      if (!dragging) return;
      dragging = false;
      sheet.style.transition = 'transform .16s ease';
      if (dy > 96) {
        sheet.style.transform = '';
        closeMobSheet(bg.id);
        haptic(8);
      } else {
        sheet.style.transform = '';
      }
      dy = 0;
    };
    sheet.addEventListener('touchend', done, { passive: true });
    sheet.addEventListener('touchcancel', done, { passive: true });
  });
})();
