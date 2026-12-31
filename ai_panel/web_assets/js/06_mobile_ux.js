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
let _mobFrame = 0, _mobHeight = 0, _mobTop = 0;
function _syncMobileViewport() {
  _mobFrame = 0;
  const vv = window.visualViewport, root = document.documentElement;
  if (!isMobileUI()) {
    if (_mobHeight) {
      root.style.removeProperty('--vvh');
      root.style.removeProperty('--vv-top');
      _mobHeight = _mobTop = 0;
      _mobPopping = false;
      _mobAfterPop.length = 0;
      // A phone in landscape can cross the desktop breakpoint. The detail
      // class is mobile-only in CSS, so keep it for the return to portrait.
      document.body.classList.remove('kb-open');
      renderList();
      if (selectedKey) { updateDetailHeader(); refreshActiveTab(); }
    }
    return;
  }
  // Pinch zoom is a browser operation. Don't relayout the app during it.
  if (vv && vv.scale > 1.05) return;
  if (!_mobHeight && !selectedKey) document.body.classList.remove('mobile-detail');
  const h = Math.round(vv ? vv.height : innerHeight);
  const top = Math.max(0, Math.round(vv?.offsetTop || 0));
  if (h <= 0) return;
  if (top !== _mobTop) {
    _mobTop = top;
    root.style.setProperty('--vv-top', top + 'px');
  }
  if (h !== _mobHeight) {
    _mobHeight = h;
    root.style.setProperty('--vvh', h + 'px');
  }
  document.body.classList.toggle('kb-open', innerHeight - h > 120);
}
function scheduleMobileViewport() {
  if (!_mobFrame && (_mobHeight || isMobileUI())) _mobFrame = requestAnimationFrame(_syncMobileViewport);
}
window.visualViewport?.addEventListener('resize', scheduleMobileViewport);
window.visualViewport?.addEventListener('scroll', scheduleMobileViewport);
window.addEventListener('resize', scheduleMobileViewport);
window.addEventListener('pageshow', scheduleMobileViewport);

(function followViewport() {
  const v = document.getElementById('viewerArea');
  if (!v || typeof ResizeObserver === 'undefined') return;
  // Width may reflow the text a frame before visualViewport reports a
  // different height. A scroll caused by that reflow is not a user swipe.
  let height = 0, width = 0, follow = false;
  // A real line wrap should follow only if the last message was already in view.
  const atBottom = () => v.scrollHeight - v.scrollTop - v.clientHeight < 3;
  v.addEventListener('scroll', () => {
    if (v.clientHeight === height && v.clientWidth === width) follow = atBottom();
  }, {passive:true});
  new ResizeObserver(() => {
    const next = v.clientHeight, nextWidth = v.clientWidth;
    if (height && next && (height !== next || width !== nextWidth) && follow &&
        ['transcript','tail'].includes(activeTab) && document.getElementById('autoScroll').checked) {
      v.scrollTop = v.scrollHeight;
    }
    height = next;
    width = nextWidth;
    follow = !!next && atBottom();
  }).observe(v);
})();

(function initMobComposerPlaceholder() {
  const ta = document.getElementById('sendText');
  if (ta && isTouchPhone()) {
    ta.placeholder = '输入指令，回车换行';
  }
  if (isMobileUI() && typeof rightPanelOpen !== 'undefined' && rightPanelOpen) {
    rightPanelOpen = false;
    if (typeof _syncRightPanelClasses === 'function') _syncRightPanelClasses();
  }
  _syncMobileViewport();
})();

/* ---- Layered history stack (back button closes sheet -> modal -> reader -> detail) ---- */
// A close button updates the UI immediately. Its asynchronous popstate
// only consumes the matching history entry, never the layer underneath.
let _mobPopping = false;
const _mobAfterPop = [];
function mobPushLayer(name) {
  if (!isMobileUI() || _mobInPopstate) return;
  if (_mobPopping) { _mobAfterPop.push(name); return; }
  try {
    if (history.state?.muxLayer === name) return;
    if (!history.state?.muxLayer) {
      history.replaceState({muxLayer:'list'}, '', location.pathname + location.search);
    }
    history.pushState({muxLayer:name}, '');
  } catch (_) {}
}
function mobPopLayer(name) {
  if (!isMobileUI() || _mobInPopstate) return;
  if (_mobPopping) {
    const i = _mobAfterPop.lastIndexOf(name);
    if (i >= 0) _mobAfterPop.splice(i, 1);
    return;
  }
  if (history.state?.muxLayer === name) {
    try { _mobPopping = true; history.back(); }
    catch (_) { _mobPopping = false; }
  }
}
// Touch clicks may leave focus on the document. Keep the trigger until the
// next frame so both native focus and keyboard navigation return to the button.
let mobileTrigger = null;
document.addEventListener('click', e => {
  if (!isMobileUI()) return;
  mobileTrigger = e.target.closest?.('button');
  requestAnimationFrame(() => { mobileTrigger = null; });
}, true);
function mobileOpener() {
  const trigger = mobileTrigger || document.activeElement;
  return isMobileUI() && trigger?.matches('button') ? trigger : null;
}
function restoreMobileFocus(trigger) {
  requestAnimationFrame(() => {
    if (!trigger?.isConnected || !trigger.getClientRects().length ||
        document.querySelector('.modal-bg.open, .mob-sheet-bg.open') ||
        document.activeElement?.matches('input, textarea, [contenteditable=true]')) return;
    trigger.focus({preventScroll:true});
  });
}
function openMobSheet(id) {
  const el = document.getElementById(id);
  if (!el || el.classList.contains('open')) return;
  el._opener = mobileOpener();
  el.classList.add('open');
  el.querySelector('.mob-sheet-hdr button')?.focus({preventScroll:true});
  const body = el.querySelector('.mob-sheet-body');
  if (body) body.scrollTop = 0;
  mobPushLayer('sheet:' + id);
}
function onMobSheetBackdropClick(ev, id) {
  if (ev.target.id === id) closeMobSheet(id);
}
function closeMobSheet(id) {
  const el = document.getElementById(id);
  if (!el?.classList.contains('open')) return;
  el.classList.remove('open');
  mobPopLayer('sheet:' + id);
  restoreMobileFocus(el._opener);
  el._opener = null;
}
function _closeTopMobLayer() {
  const sheet = document.querySelector('.mob-sheet-bg.open');
  const modal = document.querySelector('#uxDialog.open') || Array.from(document.querySelectorAll('.modal-bg.open')).pop();
  if (sheet) closeMobSheet(sheet.id);
  else if (modal) modal.classList.remove('open');
  else if (document.querySelector('#modelPop.open')) closeModelPop();
  else if (rightPanelOpen) closeRightPanel();
  else if (document.body.classList.contains('ux-focus')) uxFocus(false);
  else if (!detailHidden()) mobileBackToList();
  else return false;
  return true;
}
window.addEventListener('popstate', e => {
  if (!isMobileUI()) return;
  if (_mobPopping) {
    _mobPopping = false;
    for (const name of _mobAfterPop.splice(0)) mobPushLayer(name);
    if (!detailHidden()) syncUrlHash();
    else if (e.state?.muxLayer === 'detail') mobPopLayer('detail');
    return;
  }
  _mobInPopstate = true;
  try {
    if (e.state?.muxLayer === 'detail' && detailHidden() && !document.querySelector('.modal-bg.open,.mob-sheet-bg.open')) {
      const key = parseUrlHash()?.key;
      if (key && allSessionPanes.some(p => p.remote_key === key)) selectPane(key);
    } else _closeTopMobLayer();
  } finally { _mobInPopstate = false; }
  // Unsaved editor changes may have cancelled the close.
  if (rightPanelOpen && e.state?.muxLayer !== 'reader') mobPushLayer('reader');
});
(function observeMobileModals() {
  let shown = false, opener = null;
  const observer = new MutationObserver(() => {
    const open = !!document.querySelector('.modal-bg.open');
    if (open === shown) return;
    shown = open;
    if (open) {
      opener = mobileOpener();
      mobPushLayer('modal');
    } else {
      mobPopLayer('modal');
      restoreMobileFocus(opener);
      opener = null;
    }
  });
  document.querySelectorAll('.modal-bg').forEach(el => observer.observe(el, {attributes:true,attributeFilter:['class']}));
})();

/* ---- Bottom navigation & subbar sync ---- */
function syncMobNavUI() {
  document.querySelectorAll('#mobNavBar .mob-nav-btn').forEach(btn => {
    const t = btn.dataset.mobTab;
    const isAct = (t === 'panel')
      ? (typeof rightPanelOpen !== 'undefined' && rightPanelOpen)
      : (t === activeTab && !(typeof rightPanelOpen !== 'undefined' && rightPanelOpen));
    btn.classList.toggle('active', !!isAct);
    if (isAct) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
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
  if (target === 'panel') return toggleRightPanel();
  if (target === 'more') return openMobMoreSheet();
  if (rightPanelOpen) {
    closeRightPanel();
    if (rightPanelOpen) return;
  }
  if (target === activeTab) return;
  switchTab(target);
  syncMobNavUI();
}

/* ---- Card inline quick-approve & long-press action sheet ---- */
async function approveFromCard(nodeId, paneId, decision, ev) {
  if (ev) ev.stopPropagation();
  haptic(14);
  const pane=allSessionPanes.find(x=>x.node_id===nodeId && x.pane_id===paneId);
  return requestApproval(pane,decision);
}

function bindMobCardLongPress(el, rk) {
  let timer = null, sx = 0, sy = 0;
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  el.addEventListener('touchstart', (e) => {
    clear();
    if (!isMobileUI() || e.touches.length !== 1) return;
    if (e.target && e.target.closest('button')) return;
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY;
    timer = setTimeout(() => {
      timer = null;
      if (!el.isConnected || !detailHidden() || document.querySelector('.mob-sheet-bg.open,.modal-bg.open')) return;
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
  if (p.status === 'waiting_input' && !p.stale) {
    acts.push(`<button type="button" class="mob-act-btn ok" onclick="closeMobSheet('mobCardSheet');approveFromCard('${esc(p.node_id)}','${esc(p.pane_id)}')">核对请求</button>`);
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
  closeMobSheet('mobCardSheet');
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
  body.replaceChildren();
  const section=(title, actions, selected)=>{
    uxAdd(body,'div',title,'mob-sec-lbl');
    const grid=uxAdd(body,'div','','mob-grid');
    for (const [i,[label,run,path]] of actions.entries()) {
      const button=uxBtn(grid,label,()=>{
        closeMobSheet('mobQuickSheet');
        if (sameView(p)) run();
      },'mob-act-btn');
      if (path) {
        const ns='http://www.w3.org/2000/svg';
        const icon=document.createElementNS(ns,'svg');
        icon.setAttribute('viewBox','0 0 24 24');
        icon.setAttribute('class','ico');
        icon.setAttribute('aria-hidden','true');
        const stroke=document.createElementNS(ns,'path');
        stroke.setAttribute('d',path);
        icon.append(stroke);
        button.prepend(icon);
      }
      if (selected!==undefined) button.setAttribute('aria-pressed',String(i===selected));
    }
  };
  section('添加上下文',[
    ['上传图片',pickImageFiles,'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l6-6 4 4 3-3 5 5M15 8h.01'],
    ['文件引用',()=>uxOpen('files'),'M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6M9 17h4'],
    ['引用消息',()=>uxOpen('messages'),'M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 3V6q0-2 2-2ZM9 9l-1 3h2m5-3-1 3h2'],
    ['项目记忆',()=>uxOpen('memory'),'M12 6Q8 3 3 5v14q6-2 9 1 3-3 9-1V5q-5-2-9 1v14'],
    ['我的收藏',()=>uxOpen('favorites'),'m12 3 3 6 6.5 1-4.8 4.6 1.2 6.4-5.9-3-5.9 3 1.2-6.4L2.5 10 9 9Z'],
    ['提示词模板',()=>uxOpen('templates'),'M3 4h18v16H3ZM3 10h18M10 10v10']
  ]);
  section('编辑与发送',[
    ['全屏编辑',()=>uxOpen('edit'),'M9 4H4v5m11 11h5v-5M6 18l1-4L18 3l3 3-11 11Z'],
    ['发送预览',()=>uxOpen('preview'),'M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0'],
    ['草稿箱',()=>uxOpen('drafts'),'M3 13l3-9h12l3 9v7H3ZM3 13h6l1 3h4l1-3h6'],
    ...(harnessControls[p.tool]?.side ? [['旁路提问',()=>openBtwModal(),'M6 3v18M6 17C6 9 17 15 17 6m-4 1 4-4 4 4']] : []),
    ['快捷命令',()=>openSkillsModal(),'m5 6 6 6-6 6m8 0h6'],
    ['发送设置',()=>uxOpen('settings'),'M3 7h3m5 0h10M3 17h10m5 0h3M6 5h5v4H6ZM13 15h5v4h-5Z']
  ]);
  const modes=['直接发送','暂存草稿','空闲时发送'];
  const active=uxEl('queueSend').checked ? 1 : uxEl('whenIdle').checked ? 2 : 0;
  section('发送方式',modes.map((label,i)=>[label,()=>{
    uxEl('queueSend').checked=i===1;
    uxEl('whenIdle').checked=i===2;
    changeSendMode(uxEl(i===1?'queueSend':'whenIdle'));
  }]),active);
  const profile=harnessControls[p.tool];
  const commands=new Set(skillCache.commands.map(it=>it.cmd));
  const cmds=['/status','/diff','/model','/skills','/help',profile?.side,'/artifact','/mcp','/compact']
    .filter(cmd=>cmd && (!commands.size ? !['/mcp','/artifact'].includes(cmd) : commands.has(cmd)));
  section((profile?.name || p.tool)+' 常用命令',cmds.map(cmd=>[cmd,()=>runMobQuickCmd(cmd)]));
  if (activeTab==='tail') {
  const keys = [
    { k: 'C-c', lbl: 'Ctrl+C', act: 'cancel' },
    { k: 'esc', lbl: 'Esc' },
    { k: 'enter', lbl: 'Enter' },
    { k: 'tab', lbl: 'Tab' },
    { k: 'up', lbl: '↑' },
    { k: 'down', lbl: '↓' },
    { k: 'left', lbl: '←' },
    { k: 'right', lbl: '→' },
    { k: 'space', lbl: 'Space' },
    { k: 'pgdn', lbl: 'PgDn' },
  ];
  const keyBtns = keys.map(it =>
    `<button type="button" class="mob-act-btn mono${it.act==='cancel'||it.act==='n'?' danger':(it.act==='y'?' ok':'')}" onclick="runMobQuickKey('${it.k}','${it.act||''}')">${it.lbl}</button>`
  ).join('');
    uxAdd(body,'div','终端按键','mob-sec-lbl');
    uxAdd(body,'div','','mob-grid cols-4').innerHTML=keyBtns;
  }
  openMobSheet('mobQuickSheet');
}
async function runMobQuickCmd(cmd) {
  const p = currentPane();
  closeMobSheet('mobQuickSheet');
  if (!p) return;
  haptic(10);
  if (cmd === '/status') { openStatusModal(); return; }
  if (cmd === '/diff') { switchTab('git_diff'); return; }
  if (cmd === '/model') { toggleModelPop(); return; }
  if (isBtwCmd(cmd)) { openBtwModal(p,cmd); return; }
  if (cmd === '/memory') { openRightPanel('memory'); return; }
  if (cmd === '/image') { pickImageFiles(); return; }
  if (cmd === '/skills') { openSkillsModal('skills'); return; }
  if (cmd === '/artifact') { openArtifactBrowser(); return; }
  await sendDirectCommand(cmd);
}
async function runMobQuickKey(key, act) {
  haptic(10);
  if (act === 'cancel') { closeMobSheet('mobQuickSheet'); await sendCancel(); return; }
  if (act === 'y' || act === 'n') { closeMobSheet('mobQuickSheet'); await sendApprove(act); return; }
  await sendKey(key);
}

/* ---- Mobile more actions bottom sheet ---- */
function openMobMoreSheet() {
  const p = currentPane();
  if (!p) return;
  const body = document.getElementById('mobMoreSheetBody');
  if (!body) return;
  const navBtns = [
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');switchTab('tool_info')">概览</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');switchTab('events')">动态</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');switchTab('queue')">队列</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');refreshActiveTab()">刷新</button>`,
  ];
  const memPend = (typeof memState !== 'undefined' && memState.pendingCount > 0) ? ` (${memState.pendingCount})` : '';
  const toolBtns = [
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openRightPanel('memory')">记忆${memPend}</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openCmdPalette()">搜索</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openStatusModal()">用量</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openFavModal()">收藏</button>`,
  ];
  const ops = [
    `<button class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openTasks()">任务与工作流</button>`,
    `<button class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');uxFocus()">专注阅读</button>`,
    `<button class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');uxOpen('organize')">会话管理</button>`,
    `<button class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openInboxModal()">待处理中心</button>`,
    `<button class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');uxOpen('settings')">外观与发送</button>`,
    p.status==='running' ? `<button class="mob-act-btn danger" onclick="closeMobSheet('mobMoreSheet');sendCancel()">中断任务</button>` : '',
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openNewModal()">新建会话</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');toggleKeypad()">终端键盘</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openArtifactBrowser()">产物 /artifact</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openHandoffModal()">交接摘要</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openSubwinModal('new_window')">同目录新对话</button>`,
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openSubwinModal('split_h')">左右分屏</button>`,
    p.node_id === 'local' ? `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');toggleMute()">${p.muted ? '取消静音' : '静音'}</button>` : '',
    `<button type="button" class="mob-act-btn" onclick="closeMobSheet('mobMoreSheet');openRenameModal()">重命名</button>`,
    `<button type="button" class="mob-act-btn danger" onclick="closeMobSheet('mobMoreSheet');killCurrentPane()">关闭窗格</button>`,
    `<button type="button" class="mob-act-btn danger" onclick="closeMobSheet('mobMoreSheet');openKillModal()">关闭会话</button>`,
  ].filter(Boolean);
  body.innerHTML = `<div><div class="mob-sec-lbl">会话工具</div><div class="mob-grid cols-4">${navBtns.join('')}</div></div><div><div class="mob-sec-lbl">快捷工具</div><div class="mob-grid cols-4">${toolBtns.join('')}</div></div><div><div class="mob-sec-lbl">会话操作</div><div class="mob-grid">${ops.join('')}</div></div>`;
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
  document.addEventListener('touchcancel', () => { armed = false; }, {passive:true});
  document.addEventListener('touchend', (e) => {
    if (!armed || !e.changedTouches.length) return;
    armed = false;
    const t = e.changedTouches[0];
    const dx = t.clientX - sx, dy = t.clientY - sy;
    if (dx > 72 && Math.abs(dx) > Math.abs(dy) * 1.6) {
      if (_closeTopMobLayer()) haptic(10);
    }
  }, { passive: true });
})();

/* ---- Pull-to-refresh on session list ---- */
(function initPullToRefresh() {
  const list = document.getElementById('sessionList');
  const banner = document.getElementById('ptrBanner');
  if (!list || !banner) return;
  let sy = 0, pulling = false, dist = 0, busy = false, frame = 0;
  function reset() {
    if (frame) cancelAnimationFrame(frame);
    frame = dist = 0;
    pulling = false;
    banner.style.height = '0px';
    banner.classList.remove('pulling', 'ready');
    banner.textContent = '下拉刷新';
  }
  function paint() {
    frame = 0;
    banner.style.height = Math.round(dist) + 'px';
    banner.classList.toggle('pulling', dist > 0);
    const ready = dist >= 48;
    if (banner.classList.contains('ready') !== ready) {
      banner.classList.toggle('ready', ready);
      banner.textContent = ready ? '松开刷新' : '下拉刷新';
    }
  }
  list.addEventListener('touchstart', (e) => {
    if (!isMobileUI() || busy || e.touches.length !== 1 || list.scrollTop > 0) {
      if (pulling) reset();
      return;
    }
    sy = e.touches[0].clientY; dist = 0; pulling = true;
  }, { passive: true });
  list.addEventListener('touchmove', (e) => {
    if (!pulling || !e.touches.length) return;
    if (list.scrollTop > 0 || e.touches.length !== 1) { reset(); return; }
    const dy = e.touches[0].clientY - sy;
    dist = dy <= 6 ? 0 : Math.min(84, dy * 0.55);
    if (!frame) frame = requestAnimationFrame(paint);
  }, { passive: true });
  const end = async e => {
    if (!pulling) return;
    const refresh = e.type === 'touchend' && dist >= 48 && !busy;
    reset();
    if (!refresh) return;
    busy = true;
    haptic(12);
    banner.classList.add('pulling');
    banner.style.height = '34px';
    banner.textContent = '刷新中…';
    try { await Promise.all([fetchNodes(), fetchPanes(), fetchQueue()]); }
    catch (_) { toast('刷新失败，请检查网络', true); }
    finally {
      reset();
      busy = false;
    }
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
    const done = e => {
      if (!dragging) return;
      dragging = false;
      sheet.style.transition = 'transform .16s ease';
      if (e.type === 'touchend' && dy > 96) {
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
