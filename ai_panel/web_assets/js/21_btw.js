function setBtwModalCmd(cmd) {
  btwModalCmd = (cmd === '/side' && btwTargetPane && btwTargetPane.tool === 'codex') ? '/side' : '/btw';
  const b1 = document.getElementById('btwCmdBtnBtw');
  const b2 = document.getElementById('btwCmdBtnSide');
  if (b1) b1.classList.toggle('btn-active', btwModalCmd === '/btw');
  if (b2) b2.classList.toggle('btn-active', btwModalCmd === '/side');
}
function showBtwModal(targetPane, cmdOverride, slotIdx, prefill) {
  const p = targetPane || currentPane();
  if (!p) { toast('请先选择一个会话', true); return; }
  btwTargetPane = p;
  btwTargetSlotIdx = (typeof slotIdx === 'number') ? slotIdx : -1;
  btwModalCmd = (cmdOverride === '/side' && p.tool === 'codex') ? '/side' : '/btw';
  const titleEl = document.getElementById('btwTitle');
  if (titleEl) titleEl.textContent = p.tool === 'codex' ? '旁路提问 /btw · /side' : '旁路提问 /btw';
  const tagEl = document.getElementById('btwMetaTag');
  if (tagEl) tagEl.textContent = `${p.session} · ${p.tool} · ${p.node_id}`;
  const hintEl = document.getElementById('btwHint');
  if (hintEl) {
    if (p.tool === 'claude') hintEl.textContent = 'Claude Code 临时旁路提问，不污染主上下文；结果在右下角浮窗渲染为 Markdown，关闭时自动发 Esc。';
    else if (p.tool === 'codex') hintEl.textContent = 'Codex 旁路追问（/btw 为 /side 别名），不打断主线任务；自动提取分栏内容并渲染为 Markdown。';
    else if (p.tool === 'agy') hintEl.textContent = 'agy 旁路提问，不写入主对话记录；结果在右下角浮窗渲染为 Markdown。';
    else hintEl.textContent = '发送 /btw 旁路追问（不打断主任务），后台提取并在浮窗渲染为 Markdown。';
  }
  const sw = document.getElementById('btwCmdSwitch');
  if (sw) sw.style.display = (p.tool === 'codex') ? 'flex' : 'none';
  setBtwModalCmd(btwModalCmd);
  const rb = document.getElementById('btwReopenBtn');
  if (rb) rb.style.display = (p.tool === 'claude') ? 'inline-flex' : 'none';
  const inp = document.getElementById('btwInput');
  if (inp) inp.value = prefill ? String(prefill) : '';
  document.getElementById('btwModal').classList.add('open');
  setTimeout(() => {
    if (inp) {
      inp.focus();
      try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_) {}
    }
  }, 25);
}
function onBtwInputKeydown(ev) {
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) {
    ev.preventDefault();
    submitBtwModal();
  }
}
const _BTW_NOISE_RE = /^(?:[›❯>]\s*)?(?:press\s+(?:space|enter|esc)|esc\s+to\s+(?:interrupt|cancel|close)|←\s*for\s+agents|\?\s*for\s+shortcuts|\^\/\s*for\s+side|goal\s+stalled|gpt-\d|claude-|ask\s+codex|ask\s+a\s+follow-up|type\s+your\s+message|queued\s+follow-up|working\s*\(|running\s+|new\s+activity\s*·|[›❯>]\s*$|[─━╭╮╰╯┌┐└┘├┤┬┴┼│┃\s]+$|⚠\s*\d+\s+warning)/i;

function _btwDispWidth(s) {
  let w = 0;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    const c = str.codePointAt(i);
    if (c > 0xffff) i++;
    if ((c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe10 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x20000 && c <= 0x3fffd)) w += 2;
    else w += 1;
  }
  return w;
}

function _btwStripAnsi(s) {
  return String(s || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r\n?/g, '\n');
}
function _btwCleanLine(ln) {
  return String(ln || '')
    .replace(/^[\s╭╮╰╯┌┐└┘├┤│┃]+/, '')
    .replace(/[\s╭╮╰╯┌┐└┘├┤│┃]+$/, '')
    .replace(/\s+$/, '');
}
function _btwIsChromeLine(ln) {
  const t = String(ln || '').trim();
  if (!t) return false;
  if (_BTW_NOISE_RE.test(t)) return true;
  if (/^(?:enter|space|esc)\s*\/\s*(?:enter|space|esc)/i.test(t)) return true;
  if (/to\s+dismiss\s*$/i.test(t)) return true;
  if (t.includes('×') && /\+\s*›\s*$/.test(t)) return true;
  return false;
}
function _extractBtwOverlayText(tool, afterRaw, beforeRaw, question) {
  const afterTxt = _btwStripAnsi(afterRaw);
  const beforeTxt = _btwStripAnsi(beforeRaw);
  const aLines = afterTxt.split('\n');
  const qNorm = String(question || '').trim().toLowerCase();
  const qPrefix = qNorm.slice(0, 22);

  // 1) Codex vertical split side-pane (display-width aligned across mixed CJK/ASCII lines).
  if (tool === 'codex') {
    const splitEntries = [];
    for (let i = 0; i < aLines.length; i++) {
      const idxBar = aLines[i].lastIndexOf('│');
      if (idxBar >= 1 && idxBar < aLines[i].length - 1) {
        const col = _btwDispWidth(aLines[i].slice(0, idxBar));
        if (col >= 40) splitEntries.push([col, idxBar, aLines[i]]);
      }
    }
    if (splitEntries.length >= 4) {
      const buckets = {};
      let bestCol = splitEntries[0][0], bestCnt = 0;
      splitEntries.forEach(ent => {
        const bk = Math.floor(ent[0] / 2) * 2;
        buckets[bk] = (buckets[bk] || 0) + 1;
        if (buckets[bk] > bestCnt) { bestCnt = buckets[bk]; bestCol = bk; }
      });
      if (bestCnt >= 4) {
        const side = [];
        for (let i = 0; i < splitEntries.length; i++) {
          const [col, bar, ln] = splitEntries[i];
          if (Math.abs(col - bestCol) <= 2) {
            const right = ln.slice(bar + 1).replace(/\s+$/, '');
            if (!_btwIsChromeLine(right)) side.push(right);
          }
        }
        const trimmed = side.join('\n').trim();
        if (trimmed) {
          if (qPrefix) {
            const ql = trimmed.toLowerCase().lastIndexOf(qPrefix);
            if (ql >= 0) {
              const afterQ = trimmed.slice(ql + Math.min(qNorm.length, trimmed.length - ql)).trim();
              if (afterQ) return afterQ;
            }
          }
          return trimmed;
        }
      }
    }
  }

  // 2) Claude Code /btw modal overlay box (header "btw · ..." -> "Press Space, Enter, or Esc to dismiss").
  let btwStart = -1, btwEnd = aLines.length;
  for (let i = aLines.length - 1; i >= 0; i--) {
    const clean = _btwCleanLine(aLines[i]);
    if (/^\s*\/?btw\b/i.test(clean) && (clean.includes('·') || (qPrefix && clean.toLowerCase().includes(qPrefix)) || /^btw\s*$/i.test(clean))) {
      btwStart = i + 1;
      break;
    }
  }
  if (btwStart >= 0) {
    for (let i = btwStart; i < aLines.length; i++) {
      const cl = _btwCleanLine(aLines[i]);
      if (/press\s+(?:space|enter|esc)|to\s+dismiss/i.test(cl)) { btwEnd = i; break; }
    }
    const body = aLines.slice(btwStart, btwEnd).map(_btwCleanLine).filter(ln => !_btwIsChromeLine(ln));
    const res = body.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (res) return res;
  }

  // 3) Fallback diff against baseline snapshot (agy / generic CLI / inline /btw).
  const bSet = new Set(beforeTxt.split('\n').map(x => _btwCleanLine(x).trim()).filter(Boolean));
  let fresh = aLines.map(_btwCleanLine).filter(ln => {
    const t = ln.trim();
    if (!t) return true;
    if (_btwIsChromeLine(t)) return false;
    return !bSet.has(t);
  });
  let joined = fresh.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (qPrefix && joined) {
    const qIdx = joined.toLowerCase().indexOf(qPrefix);
    if (qIdx >= 0) {
      const rest = joined.slice(qIdx).split('\n').slice(1).join('\n').trim();
      if (rest) joined = rest;
    }
  }
  return joined;
}

const _BTW_VTHREADS_KEY = 'aip_btw_vthreads_v1';
const _BTW_W_KEY = 'aip_btw_w_v1';
let btwPaneOpenMap = {};
let btwPaneActiveThreadMap = {};
let curBtwW = (function(){
  try {
    const v = parseInt(localStorage.getItem(_BTW_W_KEY) || '', 10);
    return (!isNaN(v) && v >= 280 && v <= 1400) ? v : 460;
  } catch (_) { return 460; }
})();
let _btwDragCleanup = null;
let _btwLastDragAt = 0;
function _btwMaxWidth() {
  const vw = window.innerWidth || 1280;
  const main = document.querySelector('main');
  const mainW = main ? main.getBoundingClientRect().width : vw;
  const aside = document.querySelector('aside');
  const asideW = (aside && !document.body.classList.contains('left-collapsed') && vw > 860) ? aside.getBoundingClientRect().width : 0;
  const rp = document.getElementById('rightPanel');
  const rpW = (rp && document.body.classList.contains('right-open') && vw > 860) ? rp.getBoundingClientRect().width : 0;
  const avail = Math.round(mainW - asideW - rpW - 220);
  const hardMax = Math.min(Math.round(vw * 0.72), 1200);
  return Math.max(300, Math.min(hardMax, avail > 300 ? avail : hardMax));
}
function applyBtwWidth(w) {
  const maxW = _btwMaxWidth();
  curBtwW = Math.max(280, Math.min(maxW, Math.round(Number(w) || 460)));
  document.documentElement.style.setProperty('--btw-w', curBtwW + 'px');
}
function _clampBtwVisualWidth() {
  const vw = window.innerWidth || 1280;
  if (vw <= 860) return;
  const maxW = _btwMaxWidth();
  const vis = Math.max(280, Math.min(maxW, curBtwW));
  document.documentElement.style.setProperty('--btw-w', vis + 'px');
}
function resetBtwWidth(ev) {
  if (Date.now() - _btwLastDragAt < 350) return;
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
  applyBtwWidth(460);
  try { localStorage.removeItem(_BTW_W_KEY); } catch (_) {}
}
function startBtwResize(ev) {
  if (!ev || (typeof ev.button === 'number' && ev.button !== 0)) return;
  if (_btwDragCleanup) _btwDragCleanup();
  ev.preventDefault();
  ev.stopPropagation();
  const drw = document.getElementById('btwDrawer');
  if (!drw) return;
  const startX = ev.clientX;
  const rectW = Math.round(drw.getBoundingClientRect().width);
  const startW = rectW > 0 ? rectW : curBtwW;
  let moved = false;
  let raf = 0;
  let lastX = startX;
  let pendingW = startW;
  document.body.classList.add('btw-resizing');
  const commit = () => {
    raf = 0;
    pendingW = startW + (startX - lastX);
    applyBtwWidth(pendingW);
  };
  const cleanup = (persist) => {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    document.removeEventListener('pointercancel', onUp);
    window.removeEventListener('blur', onUp);
    document.body.classList.remove('btw-resizing');
    _btwDragCleanup = null;
    if (moved) {
      _btwLastDragAt = Date.now();
      if (persist) {
        try { localStorage.setItem(_BTW_W_KEY, String(curBtwW)); } catch (_) {}
      }
    }
  };
  const onMove = (mv) => {
    if (mv && typeof mv.buttons === 'number' && mv.buttons === 0) {
      cleanup(true);
      return;
    }
    lastX = mv.clientX;
    if (Math.abs(lastX - startX) >= 2) moved = true;
    if (!raf) raf = requestAnimationFrame(commit);
  };
  const onUp = () => cleanup(true);
  _btwDragCleanup = () => cleanup(false);
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
  document.addEventListener('pointercancel', onUp);
  window.addEventListener('blur', onUp);
}
applyBtwWidth(curBtwW);
window.addEventListener('resize', _clampBtwVisualWidth);

function _loadBtwVThreadsAll() {
  try {
    const raw = JSON.parse(localStorage.getItem(_BTW_VTHREADS_KEY) || '{}');
    return (raw && typeof raw === 'object') ? raw : {};
  } catch (_) { return {}; }
}
function _saveBtwVThreadsAll(obj) {
  try { localStorage.setItem(_BTW_VTHREADS_KEY, JSON.stringify(obj || {})); } catch (_) {}
}
function _getBtwVThreads(key) {
  if (!key) return [];
  const all = _loadBtwVThreadsAll();
  return Array.isArray(all[key]) ? all[key] : [];
}
function _ensureDefaultVThread(key) {
  const list = _getBtwVThreads(key);
  if (list.length) return list;
  const def = [{ id: 'vt_default', title: '旁路 1', ts: Date.now() }];
  const all = _loadBtwVThreadsAll();
  all[key] = def;
  _saveBtwVThreadsAll(all);
  return def;
}
function _createBtwVThread(key) {
  const all = _loadBtwVThreadsAll();
  const list = Array.isArray(all[key]) ? all[key] : [];
  const n = list.length + 1;
  const vt = { id: 'vt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5), title: '旁路 ' + n, ts: Date.now() };
  list.push(vt);
  all[key] = list.slice(-12);
  _saveBtwVThreadsAll(all);
  return vt;
}
function _deleteBtwVThread(key, vtId, ev) {
  if (ev) ev.stopPropagation();
  const all = _loadBtwVThreadsAll();
  const list = (Array.isArray(all[key]) ? all[key] : []).filter(x => x && x.id !== vtId);
  all[key] = list.length ? list : [{ id: 'vt_default', title: '旁路 1', ts: Date.now() }];
  _saveBtwVThreadsAll(all);
  if (btwPaneActiveThreadMap[key] === vtId) {
    btwPaneActiveThreadMap[key] = all[key][0].id;
    btwDrawerState.activeThreadId = all[key][0].id;
  }
  _renderBtwDrawer();
}
function _getBtwCurrentAnswerText() {
  if (btwDrawerState.native && Array.isArray(btwDrawerState.nativeMessages) && btwDrawerState.nativeMessages.length) {
    const rev = btwDrawerState.nativeMessages.slice().reverse();
    const lastA = rev.find(m => m && m.role === 'assistant' && m.text);
    if (lastA) return String(lastA.text);
    return btwDrawerState.nativeMessages.map(m => `${m.role === 'user' ? '用户' : 'AI'}: ${m.text || ''}`).join('\n\n');
  }
  return String(btwDrawerState.answerText || btwDrawerState.rawText || '').trim();
}
function insertBtwCurrentToMain() {
  const txt = _getBtwCurrentAnswerText();
  if (!txt) { toast('暂无可转入的旁路内容', true); return; }
  insertBtwToMainComposer(txt);
}
function bookmarkBtwAnswer() {
  const p = btwDrawerState.pane || currentPane();
  const txt = _getBtwCurrentAnswerText();
  if (!p || !txt) { toast('暂无可收藏的旁路回答', true); return; }
  if (typeof bookmarks !== 'undefined' && typeof saveBookmarks === 'function') {
    const entry = {
      id: 'bm_' + Date.now(),
      remote_key: p.remote_key,
      session: p.session,
      tool: p.tool,
      role: 'assistant',
      text: txt.slice(0, 4000),
      note: '旁路 /side',
      ts: Date.now() / 1000,
    };
    bookmarks.unshift(entry);
    saveBookmarks();
    if (typeof apiPostJson === 'function') apiPostJson('/api/bookmarks', { action: 'add', item: entry });
    toast('已收藏旁路回答');
  }
}
function saveBtwToMemory() {
  const txt = _getBtwCurrentAnswerText();
  if (!txt) { toast('暂无可记录的旁路内容', true); return; }
  if (typeof openMemEditModal === 'function') {
    openMemEditModal('');
    setTimeout(() => {
      const ti = document.getElementById('memInpTitle');
      const ci = document.getElementById('memInpContent');
      const firstLine = txt.split('\n').map(x => x.replace(/^[#>*\-\s]+/, '').trim()).find(Boolean) || '';
      if (ti && !ti.value) ti.value = firstLine.slice(0, 80);
      if (ci && !ci.value) ci.value = txt.slice(0, 1900);
      if (typeof updateMemCharCounts === 'function') updateMemCharCounts();
    }, 40);
  } else {
    toast('记忆编辑器未加载', true);
  }
}
async function sendBtwOverlayKey(key) {
  const p = btwDrawerState.pane || currentPane();
  if (!p) return;
  await apiCmd('send_key', { target: p.pane_id, key: key }, p.node_id, true);
  setTimeout(() => fetchBtwStateForPane(p), 220);
}
function selectBtwThread(tid) {
  const p = btwDrawerState.pane || currentPane();
  if (!p || !tid) return;
  btwDrawerState.creatingNew = false;
  btwDrawerState.activeThreadId = tid;
  btwPaneActiveThreadMap[p.remote_key] = tid;
  const sc = document.getElementById('btwDrwScroll');
  if (sc) sc.scrollTop = 0;
  if (btwDrawerState.native && p.tool === 'codex' && p.node_id === 'local') {
    fetchSideThreadsForPane(p, tid);
  } else {
    btwDrawerState.answerText = '';
    btwDrawerState.rawText = '';
    btwDrawerState.question = '';
    btwDrawerState.histId = '';
    _renderBtwDrawer();
  }
}
function startNewBtwThread() {
  const p = btwDrawerState.pane || currentPane();
  if (!p) return;
  if (p.tool === 'codex' && p.node_id === 'local') {
    btwDrawerState.creatingNew = true;
    btwDrawerState.activeThreadId = '__new__';
    btwDrawerState.nativeMessages = [];
    btwDrawerState.question = '';
    btwDrawerState.answerText = '';
    btwDrawerState.status = 'idle';
    _renderBtwDrawer();
    setTimeout(() => { const inp = document.getElementById('btwDrwInput'); if (inp) inp.focus(); }, 30);
    return;
  }
  const vt = _createBtwVThread(p.remote_key);
  btwPaneActiveThreadMap[p.remote_key] = vt.id;
  btwDrawerState.activeThreadId = vt.id;
  btwDrawerState.creatingNew = false;
  btwDrawerState.answerText = '';
  btwDrawerState.rawText = '';
  btwDrawerState.question = '';
  btwDrawerState.histId = '';
  _renderBtwDrawer();
  setTimeout(() => { const inp = document.getElementById('btwDrwInput'); if (inp) inp.focus(); }, 30);
}
async function refreshBtwDrawer() {
  const p = btwDrawerState.pane || currentPane();
  if (!p) return;
  if (p.tool === 'codex' && p.node_id === 'local') {
    await Promise.all([fetchSideThreadsForPane(p, btwDrawerState.creatingNew ? '' : btwDrawerState.activeThreadId), fetchBtwStateForPane(p)]);
  } else {
    await fetchBtwStateForPane(p);
  }
}
function syncBtwDrawerForSelectedPane(key) {
  const prevPane = btwDrawerState.pane;
  if (prevPane && prevPane.remote_key && prevPane.remote_key !== key) {
    btwPaneOpenMap[prevPane.remote_key] = !!btwDrawerState.open;
    if (btwDrawerState.activeThreadId) btwPaneActiveThreadMap[prevPane.remote_key] = btwDrawerState.activeThreadId;
  }
  _stopBtwPoll();
  const nextPane = (allSessionPanes || []).find(x => x.remote_key === key) || null;
  if (!nextPane || !btwPaneOpenMap[key]) {
    btwDrawerState.open = false;
    btwDrawerState.pane = nextPane;
    btwDrawerState.reqSeq++;
    const drw = document.getElementById('btwDrawer');
    if (drw) drw.classList.remove('open');
    syncWsBtwPill(nextPane);
    return;
  }
  openBtwDrawerForPane(nextPane, -1);
}

function _renderBtwDrawer() {
  const drw = document.getElementById('btwDrawer');
  if (!drw) return;
  drw.classList.toggle('open', !!btwDrawerState.open);
  const p = btwDrawerState.pane;
  if (p && p.remote_key) btwPaneOpenMap[p.remote_key] = !!btwDrawerState.open;
  syncWsBtwPill(currentPane());
  if (!btwDrawerState.open) return;

  const sc = document.getElementById('btwDrwScroll');
  const prevTop = sc ? sc.scrollTop : 0;
  const nearBot = sc ? ((sc.scrollHeight - sc.scrollTop - sc.clientHeight) < 90) : true;

  const tagEl = document.getElementById('btwDrwTag');
  const metaEl = document.getElementById('btwDrwMeta');
  const stEl = document.getElementById('btwDrwStatus');
  const qEl = document.getElementById('btwDrwQ');
  const bodyEl = document.getElementById('btwDrwBody');
  const histEl = document.getElementById('btwDrwHist');
  const tabsEl = document.getElementById('btwTabsBar');
  const modeBtn = document.getElementById('btwDrwModeBtn');
  const stateBar = document.getElementById('btwDrwStateBar');
  const stateTxt = document.getElementById('btwDrwStateTxt');
  const exitTopBtn = document.getElementById('btwDrwExitTopBtn');
  const exitFootBtn = document.getElementById('btwDrwExitFootBtn');
  const modelTag = document.getElementById('btwDrwModelTag');
  const upBtn = document.getElementById('btwDrwUpBtn');
  const dnBtn = document.getElementById('btwDrwDnBtn');
  const inp = document.getElementById('btwDrwInput');

  const isCodexLocal = !!(p && p.tool === 'codex' && p.node_id === 'local');
  const exitLbl = btwDrawerState.exitLabel || (p && p.tool === 'codex' ? 'Ctrl+/' : 'Esc');
  if (tagEl) tagEl.textContent = (p && p.tool === 'codex') ? '/side' : (btwDrawerState.cmd || '/btw');
  if (metaEl) metaEl.textContent = p ? `${p.session} · ${p.tool}${p.node_id !== 'local' ? ' · ' + p.node_id : ''}` : '-';
  if (stEl) {
    const isSide = !!btwDrawerState.sideOpen;
    stEl.className = 'btw-drw-st' + (btwDrawerState.status === 'done' ? ' is-done' : (btwDrawerState.status === 'err' ? ' is-err' : (isSide ? ' is-side' : '')));
    stEl.textContent = btwDrawerState.status === 'waiting'
      ? '回答中…'
      : (isSide ? `分栏已开 · ${exitLbl} 退出` : (btwDrawerState.status === 'done' ? '已同步' : (btwDrawerState.status === 'err' ? '读取异常' : '就绪')));
  }
  if (stateBar) stateBar.style.display = btwDrawerState.sideOpen ? 'flex' : 'none';
  if (stateTxt) stateTxt.textContent = p && p.tool === 'codex' ? `终端 Side 分栏已开启（${exitLbl} 切换/关闭）` : `终端 /btw 浮层已开启（${exitLbl} 关闭）`;
  if (exitTopBtn) exitTopBtn.textContent = `退出旁路 (${exitLbl})`;
  if (exitFootBtn) exitFootBtn.textContent = btwDrawerState.sideOpen ? `退出旁路 (${exitLbl})` : `退出旁路`;
  if (upBtn) upBtn.style.display = (!isCodexLocal && btwDrawerState.sideOpen) ? 'inline-flex' : 'none';
  if (dnBtn) dnBtn.style.display = (!isCodexLocal && btwDrawerState.sideOpen) ? 'inline-flex' : 'none';
  if (modelTag) {
    if (isCodexLocal) modelTag.textContent = btwDrawerState.nativeModel ? `${btwDrawerState.nativeModel} · 原生分栏` : 'Codex 原生多侧栏';
    else modelTag.textContent = p ? `${p.tool === 'claude' ? 'Claude 单浮层' : p.tool} · 虚拟多标签` : '-';
  }
  if (tabsEl && p) {
    if (isCodexLocal) {
      const threads = Array.isArray(btwDrawerState.threads) ? btwDrawerState.threads : [];
      const tabBtns = threads.map(th => {
        const isAct = !btwDrawerState.creatingNew && th.id === btwDrawerState.activeThreadId;
        const sid = String(th.id).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        return `<button type="button" class="btw-tab${isAct ? ' active' : ''}" role="tab" onclick="selectBtwThread('${esc(sid)}')" title="${esc(th.title)}"><span class="btw-tab-lbl">${esc(th.title)}</span></button>`;
      }).join('');
      const newCls = btwDrawerState.creatingNew ? ' active' : '';
      tabsEl.innerHTML = tabBtns + `<button type="button" class="btw-tab-add${newCls}" onclick="startNewBtwThread()" title="通过 /side 新建独立侧边会话">+ 新建</button>`;
    } else {
      const vts = _ensureDefaultVThread(p.remote_key);
      if (!btwDrawerState.activeThreadId || !vts.some(x => x.id === btwDrawerState.activeThreadId)) {
        btwDrawerState.activeThreadId = btwPaneActiveThreadMap[p.remote_key] && vts.some(x => x.id === btwPaneActiveThreadMap[p.remote_key])
          ? btwPaneActiveThreadMap[p.remote_key]
          : vts[0].id;
      }
      const rkSafe = p.remote_key.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const tabBtns = vts.map(vt => {
        const isAct = vt.id === btwDrawerState.activeThreadId;
        const vid = String(vt.id).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        return `<div class="btw-tab${isAct ? ' active' : ''}" onclick="selectBtwThread('${esc(vid)}')"><span class="btw-tab-lbl">${esc(vt.title)}</span>${vts.length > 1 ? `<button type="button" class="btw-tab-x" onclick="_deleteBtwVThread('${esc(rkSafe)}','${esc(vid)}',event)" title="删除本地标签">×</button>` : ''}</div>`;
      }).join('');
      tabsEl.innerHTML = tabBtns + `<button type="button" class="btw-tab-add" onclick="startNewBtwThread()" title="新建本地虚拟旁路标签">+ 新建</button><span class="btw-tab-hint">仅本地分标签</span>`;
    }
  }
  if (inp) {
    inp.placeholder = isCodexLocal
      ? (btwDrawerState.creatingNew ? '输入新侧边线程问题（通过 /side 新建）...' : '输入旁路追问（以 /side 发送，Enter 提交 · Shift+Enter 换行）')
      : '输入 /btw 旁路追问（Enter 提交 · Shift+Enter 换行）';
  }
  if (modeBtn) modeBtn.textContent = btwDrawerState.mode === 'md' ? '原文' : '渲染';
  const showNativeMsgs = !!(isCodexLocal && !btwDrawerState.creatingNew && Array.isArray(btwDrawerState.nativeMessages) && btwDrawerState.nativeMessages.length);
  if (qEl) {
    qEl.style.display = (!showNativeMsgs && btwDrawerState.question) ? 'block' : 'none';
    qEl.textContent = btwDrawerState.question || '';
  }
  if (bodyEl) {
    if (showNativeMsgs) {
      bodyEl.innerHTML = btwDrawerState.nativeMessages.map(m => {
        const isU = m.role === 'user';
        const txt = String(m.text || '');
        const dt = m.ts ? new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        const bodyHtml = btwDrawerState.mode === 'md' && typeof renderMarkdownRich === 'function'
          ? `<div class="md-view">${renderMarkdownRich(txt, false, p)}</div>`
          : `<pre class="btw-raw-pre">${esc(txt)}</pre>`;
        const tools = Array.isArray(m.tools) ? m.tools : [];
        const tHtml = tools.length
          ? `<details class="btw-msg-tools"><summary>工具调用 (${tools.length})</summary><div>${tools.map(t => `<div>${esc(t)}</div>`).join('')}</div></details>`
          : '';
        return `<div class="btw-msg-card${isU ? ' user' : ''}"><div class="btw-msg-role"><span>${isU ? '你' : 'Codex Side'}</span><span>${esc(dt)}</span></div>${bodyHtml}${tHtml}</div>`;
      }).join('');
    } else if (btwDrawerState.creatingNew) {
      bodyEl.innerHTML = `<div class="btw-drw-wait">将在下方输入框以 <code>/side</code> 创建新的 Codex 独立侧边标签，不打断主对话。</div>`;
    } else {
      const txt = btwDrawerState.mode === 'md' ? (btwDrawerState.answerText || '') : (btwDrawerState.rawText || btwDrawerState.answerText || '');
      if (!txt.trim()) {
        bodyEl.innerHTML = `<div class="btw-drw-wait">${btwDrawerState.status === 'waiting' ? '已发往会话，正在后台抓取回答…' : '输入问题开始旁路提问（不写入主对话记录）。Codex 会话会自动读取全部已打开的原生侧边标签。'}</div>`;
      } else if (btwDrawerState.mode === 'md' && typeof renderMarkdownRich === 'function') {
        bodyEl.innerHTML = `<div class="md-view">${renderMarkdownRich(txt, false, p)}</div>`;
      } else {
        bodyEl.innerHTML = `<pre class="btw-raw-pre">${esc(txt)}</pre>`;
      }
    }
  }
  if (histEl) {
    if (showNativeMsgs || btwDrawerState.creatingNew) {
      histEl.style.display = 'none';
      histEl.innerHTML = '';
    } else {
      const curVt = btwDrawerState.activeThreadId || 'vt_default';
      const hist = p ? _getBtwHist(p.remote_key).filter(x => x && x.id !== btwDrawerState.histId && (!x.vtid || x.vtid === curVt || curVt === 'vt_default')) : [];
      if (!hist.length) {
        histEl.style.display = 'none';
        histEl.innerHTML = '';
      } else {
        histEl.style.display = 'flex';
        histEl.innerHTML = `<div class="btw-hist-hdr">本标签本地记录（${hist.length}，不写入主 JSONL）</div>` + hist.slice(0, 12).map(h => {
          const a = String(h.answer || '').trim();
          const q = String(h.question || '').trim();
          const dt = h.ts ? new Date(h.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
          return `<div class="btw-hist-card">
            <div class="btw-hist-top"><span class="btw-hist-q">${esc(q)}</span><span class="btw-hist-ts">${esc(dt)}</span></div>
            ${a ? `<div class="btw-hist-a">${esc(a.slice(0, 320))}${a.length > 320 ? '…' : ''}</div>` : ''}
            <div class="btw-hist-acts">
              ${a ? `<button type="button" class="btn btn-sm btn-ghost btw-hbtn" onclick="copyText(decodeURIComponent('${encodeURIComponent(a)}'),'已复制历史旁路')">复制</button>` : ''}
              ${a ? `<button type="button" class="btn btn-sm btn-ghost btw-hbtn" onclick="insertBtwToMainComposer(decodeURIComponent('${encodeURIComponent(a)}'))">转主输入</button>` : ''}
            </div>
          </div>`;
        }).join('');
      }
    }
  }
  if (sc) {
    if (btwDrawerState.status === 'waiting' && nearBot) sc.scrollTop = sc.scrollHeight;
    else sc.scrollTop = prevTop;
  }
}

async function fetchSideThreadsForPane(p, threadId) {
  if (!p || p.tool !== 'codex' || p.node_id !== 'local') return null;
  const qs = new URLSearchParams({
    node: p.node_id || 'local',
    target: p.pane_id || '',
    tool: p.tool || '',
    cwd: p.cwd || '',
    thread_id: threadId || '',
  });
  const d = await apiGet('/api/side_threads?' + qs.toString());
  if (d && d.ok && d.native && btwDrawerState.open && btwDrawerState.pane && btwDrawerState.pane.remote_key === p.remote_key) {
    btwDrawerState.native = true;
    btwDrawerState.threads = Array.isArray(d.threads) ? d.threads : [];
    btwDrawerState.nativeModel = (d.meta && d.meta.model) || '';
    if (!btwDrawerState.creatingNew) {
      btwDrawerState.activeThreadId = d.active_id || '';
      if (btwDrawerState.activeThreadId) btwPaneActiveThreadMap[p.remote_key] = btwDrawerState.activeThreadId;
      btwDrawerState.nativeMessages = Array.isArray(d.messages) ? d.messages : [];
      if (btwDrawerState.nativeMessages.length && btwDrawerState.status !== 'waiting') {
        btwDrawerState.status = 'done';
      }
    }
    _renderBtwDrawer();
  }
  return d;
}
async function fetchBtwStateForPane(p) {
  if (!p) return null;
  const qs = new URLSearchParams({ node: p.node_id || 'local', target: p.pane_id || '', tool: p.tool || '' });
  const d = await apiGet('/api/btw_state?' + qs.toString());
  if (d && d.ok) updatePaneBtwState(p.remote_key, d);
  return d;
}
async function openBtwDrawerForPane(targetPane, slotIdx) {
  const p = targetPane || currentPane();
  if (!p) { toast('请先选择一个会话', true); return; }
  const cached = paneBtwStateMap[p.remote_key] || {};
  const defaultCmd = p.tool === 'codex' ? '/side' : '/btw';
  const isCodexLocal = (p.tool === 'codex' && p.node_id === 'local');
  const savedTid = btwPaneActiveThreadMap[p.remote_key] || '';
  const samePane = btwDrawerState.pane && btwDrawerState.pane.remote_key === p.remote_key;
  btwPaneOpenMap[p.remote_key] = true;
  if (!samePane) {
    _stopBtwPoll();
    btwDrawerState = {
      open: true, pane: p, slotIdx: (typeof slotIdx === 'number') ? slotIdx : -1,
      cmd: defaultCmd, question: '', histId: '',
      native: isCodexLocal, threads: [], nativeMessages: [], nativeModel: '',
      activeThreadId: savedTid, creatingNew: false,
      beforeText: '', rawText: cached.raw || '', answerText: cached.content || '', mode: 'md',
      sideOpen: !!cached.side_open,
      exitKey: cached.exit_key || (p.tool === 'codex' ? 'c-/' : 'esc'),
      fallbackExitKey: cached.fallback_exit_key || (p.tool === 'codex' ? 'c-_' : (p.tool === 'claude' ? 'space' : 'esc')),
      exitLabel: cached.exit_label || (p.tool === 'codex' ? 'Ctrl+/' : 'Esc'),
      status: cached.side_open ? 'done' : 'idle',
      timer: 0, pollCount: 0, stableCount: 0, lastSig: '', reqSeq: btwDrawerState.reqSeq + 1,
    };
  } else {
    btwDrawerState.open = true;
    btwDrawerState.pane = p;
    btwDrawerState.native = isCodexLocal;
    if (typeof slotIdx === 'number') btwDrawerState.slotIdx = slotIdx;
    if (cached.side_open && cached.content && btwDrawerState.status !== 'waiting') {
      btwDrawerState.answerText = cached.content;
      btwDrawerState.rawText = cached.raw || btwDrawerState.rawText;
      btwDrawerState.sideOpen = true;
    }
  }
  _renderBtwDrawer();
  if (isCodexLocal) {
    await Promise.all([fetchSideThreadsForPane(p, savedTid), fetchBtwStateForPane(p)]);
  } else {
    await fetchBtwStateForPane(p);
  }
  setTimeout(() => { const inp = document.getElementById('btwDrwInput'); if (inp && btwDrawerState.open) inp.focus(); }, 30);
}
function toggleBtwDrawer() {
  const p = currentPane();
  if (!p) { toast('请先选择一个会话', true); return; }
  if (btwDrawerState.open && btwDrawerState.pane && btwDrawerState.pane.remote_key === p.remote_key) {
    closeBtwDrawer(false);
  } else {
    openBtwDrawerForPane(p, -1);
  }
}
function onBtwDrawerInputKeydown(ev) {
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) {
    ev.preventDefault();
    sendBtwDrawerFollowup();
  }
}
async function sendBtwDrawerFollowup() {
  const inp = document.getElementById('btwDrwInput');
  const q = inp ? inp.value.trim() : '';
  const p = btwDrawerState.pane || currentPane();
  if (!p) return;
  if (!q) { toast('请输入旁路追问内容', true); if (inp) inp.focus(); return; }
  const cmd = p.tool === 'codex' ? '/side' : '/btw';
  if (inp) inp.value = '';
  await sendBtwQuestion(q, cmd, p, btwDrawerState.slotIdx);
}
const _btwExitingKeys = new Set();
async function exitBtwMode(targetPane, slotIdx) {
  const p = targetPane || btwDrawerState.pane || currentPane();
  if (!p) return false;
  if (_btwExitingKeys.has(p.remote_key)) return false;
  _btwExitingKeys.add(p.remote_key);
  try {
    const cached = paneBtwStateMap[p.remote_key] || {};
    const exitLbl = cached.exit_label || (p.tool === 'codex' ? 'Ctrl+/' : 'Esc');
    // For Codex: send CSI-u Ctrl+/ (works under tmux extended-keys off). Try twice in case focus was in
    // the left main pane (1st press focuses side, 2nd hides it), then fall back once to legacy 0x1f (`c-/`).
    // Never chain `c-_` right after `c-/` because both send 0x1f under extended-keys off and would re-toggle.
    const seqKeys = (p.tool === 'codex')
      ? ['c-slash-u', 'c-slash-u', 'c-/']
      : [cached.exit_key || 'esc', cached.fallback_exit_key || (p.tool === 'claude' ? 'space' : 'esc')];
    const dedupSeq = [];
    seqKeys.forEach(k => {
      if (!k) return;
      if (p.tool === 'codex' || !dedupSeq.includes(k)) dedupSeq.push(k);
    });
    _stopBtwPoll();
    let st = null;
    for (let i = 0; i < dedupSeq.length; i++) {
      await apiCmd('send_key', { target: p.pane_id, key: dedupSeq[i] }, p.node_id, true);
      await new Promise(r => setTimeout(r, 450));
      st = await fetchBtwStateForPane(p);
      if (!st || !st.ok || !st.side_open) break;
    }
    const stillOpen = !!(st && st.ok && st.side_open);
    if (!stillOpen) {
      paneBtwStateMap[p.remote_key] = Object.assign({}, cached, { side_open: false, content: '', raw: '', updated_at: Date.now() });
      if (btwBannerKey === p.remote_key) { btwBannerKey = ''; syncBtwBanner(); }
      btwPaneOpenMap[p.remote_key] = false;
      if (btwDrawerState.pane && btwDrawerState.pane.remote_key === p.remote_key) {
        btwDrawerState.sideOpen = false;
        btwDrawerState.open = false;
        btwDrawerState.reqSeq++;
      }
      if (typeof slotIdx === 'number' && slotIdx >= 0 && typeof mlSetBtwBar === 'function') mlSetBtwBar(slotIdx, false);
      const bdg = (typeof slotIdx === 'number' && slotIdx >= 0) ? document.getElementById('mlBtwBadge_' + slotIdx) : null;
      if (bdg) bdg.style.display = 'none';
      _renderBtwDrawer();
      syncWsBtwPill(currentPane());
      toast('已退出旁路模式');
      return true;
    }
    syncWsBtwPill(currentPane());
    _renderBtwDrawer();
    toast(`未检测到侧栏退出，请在终端中按 ${exitLbl}（或 ? 查看快捷键）`, true);
    return false;
  } finally {
    _btwExitingKeys.delete(p.remote_key);
  }
}

function _stopBtwPoll() {
  if (btwDrawerState.timer) { clearTimeout(btwDrawerState.timer); btwDrawerState.timer = 0; }
}
function _scheduleBtwPoll(delayMs) {
  _stopBtwPoll();
  if (!btwDrawerState.open || !btwDrawerState.pane) return;
  btwDrawerState.timer = setTimeout(_pollBtwOnce, delayMs);
}
async function _pollBtwOnce() {
  btwDrawerState.timer = 0;
  if (!btwDrawerState.open || !btwDrawerState.pane) return;
  const p = btwDrawerState.pane;
  const seq = btwDrawerState.reqSeq;
  btwDrawerState.pollCount++;
  const data = await apiGet(`/api/tail?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&lines=120`);
  if (!btwDrawerState.open || seq !== btwDrawerState.reqSeq) return;
  if (!data || !data.ok) {
    btwDrawerState.status = 'err';
    _renderBtwDrawer();
    return;
  }
  const rawTxt = _btwStripAnsi(data.text || '');
  const extracted = _extractBtwOverlayText(p.tool, rawTxt, btwDrawerState.beforeText, btwDrawerState.question);
  const sig = extracted.length + '|' + extracted.slice(-80);
  if (extracted) {
    btwDrawerState.answerText = extracted;
    btwDrawerState.rawText = rawTxt.split('\n').slice(-40).join('\n');
    if (sig === btwDrawerState.lastSig) btwDrawerState.stableCount++;
    else { btwDrawerState.lastSig = sig; btwDrawerState.stableCount = 0; }
  }
  if (extracted && btwDrawerState.stableCount >= 3) {
    btwDrawerState.status = 'done';
    if (btwDrawerState.histId) {
      _upsertBtwHist(p.remote_key, { id: btwDrawerState.histId, vtid: btwDrawerState.activeThreadId || 'vt_default', question: btwDrawerState.question, answer: extracted, cmd: btwDrawerState.cmd, ts: Date.now() });
    }
    _renderBtwDrawer();
    fetchBtwStateForPane(p);
    if (p.tool === 'codex' && p.node_id === 'local') fetchSideThreadsForPane(p, btwDrawerState.activeThreadId === '__new__' ? '' : btwDrawerState.activeThreadId);
    return;
  }
  if (btwDrawerState.pollCount >= 35) {
    btwDrawerState.status = extracted ? 'done' : 'idle';
    if (extracted && btwDrawerState.histId) {
      _upsertBtwHist(p.remote_key, { id: btwDrawerState.histId, vtid: btwDrawerState.activeThreadId || 'vt_default', question: btwDrawerState.question, answer: extracted, cmd: btwDrawerState.cmd, ts: Date.now() });
    }
    _renderBtwDrawer();
    fetchBtwStateForPane(p);
    if (p.tool === 'codex' && p.node_id === 'local') fetchSideThreadsForPane(p, btwDrawerState.activeThreadId === '__new__' ? '' : btwDrawerState.activeThreadId);
    return;
  }
  _renderBtwDrawer();
  _scheduleBtwPoll(btwDrawerState.pollCount < 4 ? 750 : 1250);
}
function toggleBtwDrawerMode() {
  btwDrawerState.mode = btwDrawerState.mode === 'md' ? 'raw' : 'md';
  _renderBtwDrawer();
}
function copyBtwAnswer() {
  const txt = _getBtwCurrentAnswerText();
  if (!txt.trim()) { toast('暂无可复制的回答', true); return; }
  copyText(txt, '已复制旁路回答');
}
function followUpBtwDrawer() {
  const inp = document.getElementById('btwDrwInput');
  if (inp && btwDrawerState.open) { inp.focus(); return; }
  if (!btwDrawerState.pane) return;
  openBtwModal(btwDrawerState.pane, btwDrawerState.cmd, btwDrawerState.slotIdx);
}
async function closeBtwDrawer(sendExit) {
  _stopBtwPoll();
  const p = btwDrawerState.pane;
  const slotIdx = btwDrawerState.slotIdx;
  if (sendExit && p) {
    await exitBtwMode(p, slotIdx);
    return;
  }
  btwDrawerState.open = false;
  btwDrawerState.reqSeq++;
  _renderBtwDrawer();
}
function openBtwInTerminal() {
  const p = btwDrawerState.pane;
  const slotIdx = btwDrawerState.slotIdx;
  const cmd = btwDrawerState.cmd;
  _stopBtwPoll();
  btwDrawerState.open = false;
  _renderBtwDrawer();
  if (!p) return;
  if (typeof slotIdx === 'number' && slotIdx >= 0 && typeof mlSetSlotTab === 'function') {
    mlSetSlotTab(slotIdx, 'tail');
    if (typeof mlSetBtwBar === 'function') mlSetBtwBar(slotIdx, true);
    return;
  }
  btwBannerKey = p.remote_key;
  btwBannerTool = p.tool;
  btwBannerCmd = cmd;
  if (selectedKey !== p.remote_key && typeof selectPane === 'function') selectPane(p.remote_key);
  switchTab('tail', true);
  toggleKeypad(true);
  syncBtwBanner();
}

async function sendBtwQuestion(question, cmdOverride, targetPane, slotIdx) {
  const p = targetPane || currentPane();
  if (!p) return false;
  const q = String(question || '').trim();
  const cmd = (cmdOverride === '/side' && p.tool === 'codex') ? '/side' : '/btw';
  const fullTxt = q ? `${cmd} ${q}` : cmd;
  // Snapshot current terminal tail silently before sending so we can diff/extract the /btw overlay cleanly
  // WITHOUT kicking the user out of Markdown chat or multi-pane view!
  let beforeText = '';
  try {
    const snap = await apiGet(`/api/tail?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&lines=120`);
    if (snap && snap.ok) beforeText = _btwStripAnsi(snap.text || '');
  } catch (_) {}
  const d = await apiCmd('send', { target: p.pane_id, text: fullTxt, queue: false, force: true }, p.node_id);
  if (!d || !d.ok) return false;
  if (typeof pushPromptHistory === 'function') pushPromptHistory(p.remote_key, fullTxt);
  closeModals(); closeModelPop(); closeAc();
  _stopBtwPoll();
  const histId = 'btw_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
  const qLabel = q || `查看上次 ${cmd}`;
  const isCodexLocal = (p.tool === 'codex' && p.node_id === 'local');
  const activeVt = btwDrawerState.activeThreadId || 'vt_default';
  _upsertBtwHist(p.remote_key, { id: histId, vtid: activeVt, question: qLabel, answer: '', cmd, ts: Date.now() });
  btwPaneOpenMap[p.remote_key] = true;
  btwDrawerState = {
    open: true,
    pane: p,
    slotIdx: (typeof slotIdx === 'number') ? slotIdx : -1,
    cmd,
    question: qLabel,
    histId,
    native: isCodexLocal,
    threads: Array.isArray(btwDrawerState.threads) ? btwDrawerState.threads : [],
    nativeMessages: btwDrawerState.creatingNew ? [] : (Array.isArray(btwDrawerState.nativeMessages) ? btwDrawerState.nativeMessages : []),
    nativeModel: btwDrawerState.nativeModel || '',
    activeThreadId: activeVt,
    creatingNew: false,
    beforeText,
    rawText: '',
    answerText: '',
    mode: 'md',
    sideOpen: p.tool === 'codex' || p.tool === 'claude',
    exitKey: p.tool === 'codex' ? 'c-/' : 'esc',
    fallbackExitKey: p.tool === 'codex' ? 'c-_' : (p.tool === 'claude' ? 'space' : 'esc'),
    exitLabel: p.tool === 'codex' ? 'Ctrl+/' : 'Esc',
    status: 'waiting',
    timer: 0,
    pollCount: 0,
    stableCount: 0,
    lastSig: '',
    reqSeq: btwDrawerState.reqSeq + 1,
  };
  _renderBtwDrawer();
  _scheduleBtwPoll(650);
  if (isCodexLocal) {
    setTimeout(() => fetchSideThreadsForPane(p, ''), 1200);
    setTimeout(() => fetchSideThreadsForPane(p, ''), 2800);
  }
  toast(`已发送旁路 ${cmd}（在右侧旁路侧栏渲染，不切终端）`);
  return true;
}
async function submitBtwModal() {
  const inp = document.getElementById('btwInput');
  const q = (inp ? inp.value : '').trim();
  const p = btwTargetPane || currentPane();
  if (!p) return;
  if (!q) {
    if (p.tool === 'claude') { await reopenLastBtw(); return; }
    toast('请输入旁路问题内容', true);
    if (inp) inp.focus();
    return;
  }
  const slotIdx = btwTargetSlotIdx;
  const cmd = btwModalCmd;
  closeModals();
  await sendBtwQuestion(q, cmd, p, slotIdx);
}
async function reopenLastBtw() {
  const p = btwTargetPane || currentPane();
  if (!p) return;
  const slotIdx = btwTargetSlotIdx;
  closeModals();
  await sendBtwQuestion('', '/btw', p, slotIdx);
}
