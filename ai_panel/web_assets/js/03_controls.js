async function openStatusModal() {
  const p = currentPane(); if (!p) return;
  document.getElementById('statusModalTitle').textContent = `用量 · ${p.session} (${p.tool.toUpperCase()})`;
  const body = document.getElementById('statusModalBody');
  body.innerHTML = '<div style="color:var(--muted);padding:12px">读取中...</div>';
  document.getElementById('statusModal').classList.add('open');
  const d = await apiGet(`/api/cli_status?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}`);
  if (!d || !d.ok) { body.innerHTML = `<div class="empty">${esc((d&&d.error)||'读取失败')}</div>`; return; }
  const lt = d.last_tokens || {}, tt = d.total_tokens || {};
  const modelLabel = d.model ? (d.model + (d.effort ? ` · ${d.effort}` : '')) : '未知';
  const quotas = Array.isArray(d.quotas) ? d.quotas : [];
  const ws = d.weekly_stats || null;
  let quotaHtml = '';
  if (quotas.length) {
    quotaHtml = `<div class="quota-list">${quotas.map(q => {
        const up = Number(q.used_pct || 0);
        const rem = q.remain_pct != null ? Number(q.remain_pct) : Math.max(0, Math.round((100 - up) * 10) / 10);
        const cls = up >= 90 ? 'err' : (up >= 70 ? 'warn' : 'ok');
        const resetStr = fmtResetCountdown(q.resets_at);
        const planTag = q.plan_type ? `<span class="tool-tag" style="text-transform:none">${esc(q.plan_type)}</span>` : '';
        return `<div class="quota-card">
          <div class="quota-top"><span>${esc(q.label || '额度')} ${planTag}</span><span class="quota-pct">${up}%</span></div>
          <div class="ctx-bar ${cls}"><div style="width:${Math.min(100, Math.max(0, up))}%"></div></div>
          <div class="quota-sub"><span>${q.detail ? esc(q.detail) : `剩余 ${rem}%`}</span><span>${esc(resetStr || (q.detail ? `剩余 ${rem}%` : ''))}</span></div>
        </div>`;
      }).join('')}</div>`;
  }
  if (ws && (ws.total || ws.turns)) {
    const maxTok = Math.max(1, ...((ws.by_model || []).map(x => x.tokens || 0)));
    const modelBars = (ws.by_model || []).map(bm => `<div style="margin-top:5px">
      <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-bottom:2px"><span style="font-family:ui-monospace,monospace">${esc(bm.model)}</span><span>${fmtTok(bm.tokens)}</span></div>
      <div class="ctx-bar" style="height:4px;margin-top:0"><div style="width:${Math.max(4, Math.round(100*(bm.tokens||0)/maxTok))}%"></div></div>
    </div>`).join('');
    quotaHtml += `<div class="quota-card" style="margin-bottom:10px">
      <div class="quota-top"><span>近 ${ws.days||7} 天本机用量（${ws.sessions||0} 会话 · ${ws.turns||0} 轮）</span><span class="quota-pct">${fmtTok(ws.total)}</span></div>
      <div class="quota-sub" style="margin-top:2px;margin-bottom:4px"><span>入 ${fmtTok(ws.input)} · 出 ${fmtTok(ws.output)}</span><span>缓存 ${fmtTok(ws.cache)}</span></div>
      ${modelBars}
      <div style="font-size:11px;color:var(--muted);margin-top:7px">agy 官方周额度百分比仅在服务端刷新（不落盘且无 CLI 查询接口），以上为近 7 天本地真实 Token 汇总。</div>
    </div>`;
  } else if (!quotas.length) {
    quotaHtml = `<div style="font-size:12px;color:var(--muted);margin-bottom:10px">当前工具未在本地暴露周额度数据，可点击下方 <code>/usage</code> 或 <code>/status</code> 查看实时限额。</div>`;
  }
  const hasCtx = d.context_window > 0 || d.context_used_pct > 0;
  const ctxSub = d.context_window > 0 ? `${fmtTok(d.context_used)} / ${fmtTok(d.context_window)}` : (d.context_detail || '');
  const ctxCls = d.context_used_pct >= 90 ? 'err' : (d.context_used_pct >= 75 ? 'warn' : '');
  const ctxHtml = hasCtx
    ? `<div class="stat-box"><div class="k">上下文</div><div class="v">${d.context_used_pct}%</div>${ctxSub?`<div style="font-size:11px;color:var(--muted);margin-top:2px">${esc(ctxSub)}</div>`:''}<div class="ctx-bar ${ctxCls}"><div style="width:${Math.min(100, d.context_used_pct||0)}%"></div></div></div>`
    : '';
  const totHtml = (tt.total || tt.input || tt.output)
    ? `<div class="stat-box"><div class="k">累计 Token</div><div class="v">${fmtTok(tt.total || ((tt.input||0)+(tt.output||0)))}</div><div style="font-size:11px;color:var(--muted);margin-top:2px">入 ${fmtTok(tt.input)} · 出 ${fmtTok(tt.output)}${tt.cache?` · 缓 ${fmtTok(tt.cache)}`:''}</div></div>`
    : '';
  const qBtns = (d.quick_commands || []).map(c => {
    let act = `openNativeSlashInTerm('${esc(c.cmd)}')`;
    if (c.cmd === '/diff') act = "closeModals();switchTab('git_diff')";
    else if (c.cmd === '/artifact') act = "closeModals();openArtifactBrowser()";
    else if (c.cmd === '/skills') act = "closeModals();openSkillsModal('skills')";
    return `<button class="btn btn-sm" title="${esc(c.desc)}" onclick="${act}">${esc(c.cmd)}</button>`;
  }).join('');
  body.innerHTML = `${quotaHtml}<div class="stat-grid">
      <div class="stat-box"><div class="k">状态</div><div class="v">${esc(STATE_LABEL[d.pane_status||p.status]||p.status)}</div><div style="font-size:11px;color:var(--muted);margin-top:2px">${esc(p.node_id)} · ${esc(p.tool)}</div></div>
      <div class="stat-box"><div class="k">模型</div><div class="v" style="font-size:12.5px">${esc(modelLabel)}</div><div style="margin-top:6px"><button class="btn btn-sm" onclick="openModelModal()">切换</button></div></div>
      <div class="stat-box"><div class="k">最近 Token</div><div class="v">${fmtTok(lt.input)} / ${fmtTok(lt.output)}</div><div style="font-size:11px;color:var(--muted);margin-top:2px">入 / 出${lt.cache?` · 缓 ${fmtTok(lt.cache)}`:''}</div></div>
      ${totHtml}${ctxHtml}
    </div>
    <div style="font-size:11.5px;color:var(--muted);margin-bottom:10px;word-break:break-all">${esc(d.cwd||p.cwd||'-')}${d.source_file?` · ${esc(d.source_file)}`:''}</div>
    <div style="font-size:11.5px;color:var(--muted);margin-bottom:6px">终端快捷命令</div>
    <div class="row" style="flex-wrap:wrap;gap:6px">${qBtns}</div>`;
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
function setBtwModalCmd(cmd) {
  btwModalCmd = (cmd === '/side' && btwTargetPane && btwTargetPane.tool === 'codex') ? '/side' : '/btw';
  const b1 = document.getElementById('btwCmdBtnBtw');
  const b2 = document.getElementById('btwCmdBtnSide');
  if (b1) b1.classList.toggle('btn-active', btwModalCmd === '/btw');
  if (b2) b2.classList.toggle('btn-active', btwModalCmd === '/side');
}
function openBtwModal(targetPane, cmdOverride, slotIdx, prefill) {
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
let btwDrawerState = {
  open: false, pane: null, slotIdx: -1, cmd: '/btw', question: '', histId: '',
  beforeText: '', rawText: '', answerText: '', mode: 'md',
  sideOpen: false, exitKey: 'esc', fallbackExitKey: 'esc', exitLabel: 'Esc',
  status: 'idle', timer: 0, pollCount: 0, stableCount: 0, lastSig: '', reqSeq: 0,
};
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
    if (hasArgs) { sendBtwQuestion(args, cmd); return true; }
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
  if (handleSmartSlash(txt)) return;
  const p=currentPane(); if(!p)return; closeModals(); closeAc();
  const d=await apiCmd('send',{target:p.pane_id,text:txt,queue:document.getElementById('queueSend').checked});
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
async function sendPrompt(){
  const p=currentPane(); if(!p)return;
  const ta=document.getElementById('sendText');
  const rawTxt = ta.value;
  const txt = typeof expandPasteTokens === 'function' ? expandPasteTokens(p.remote_key, rawTxt) : rawTxt;
  const curImgs = getCurPendingImgs();
  if (curImgs.some(im => im.status === 'uploading')) { toast('图片上传中，请稍候…', true); return; }
  if (curImgs.some(im => im.status === 'error')) { toast('存在上传失败的图片，请先移除或重试', true); return; }
  if(!txt.trim() && !curImgs.length){toast('请输入指令或粘贴图片',true);return;}
  const wantQueue = document.getElementById('queueSend').checked;
  if (!wantQueue && !curImgs.length && txt.trim().toLowerCase() === '/clear') {
    if (!confirm('确认向当前会话发送 /clear 清空对话上下文？')) return;
  }
  closeAc();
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
  if (!wantQueue && activeTab === 'transcript') {
    optimisticMsg = { key: p.remote_key, text: txt || `（已发送 ${readyImgs.length} 张图片）`, images: snapImgs, payloadText, ts: Date.now(), state: '发送中…', errMsg: '' };
    lastTranscriptSig = '';
    fetchTranscript(true);
  }
  const d=await apiCmd('send',{target:p.pane_id,text:payloadText,queue:wantQueue});
  if(d&&d.ok){
    pushPromptHistory(p.remote_key, txt || payloadText);
    clearComposerDraft(p.remote_key);
    clearPendingImgs(p.remote_key);
    if (typeof clearPasteChips === 'function') clearPasteChips(p.remote_key, 'sendPasteStrip');
    histIdx = -1; histDraft = ''; histItems = [];
    ta.value=''; setMdPreview(false); autoSizeComposer(); forceTailBottom=true;
    if(d.queued) {
      optimisticMsg = null;
      toast(`已暂存为 #${d.queue_id}，可编辑、取消或立即发送`);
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
  if (!optimisticMsg) return;
  const ta = document.getElementById('sendText');
  if (ta && optimisticMsg.text && !optimisticMsg.text.startsWith('（')) { ta.value = optimisticMsg.text; autoSizeComposer(); }
  sendPrompt();
}
function dismissOptimisticMsg() {
  optimisticMsg = null;
  lastTranscriptSig = '';
  if (activeTab === 'transcript') fetchTranscript(true);
}
async function sendApprove(dec){ const p=currentPane(); if(!p)return; if(typeof haptic==='function')haptic(12); await apiCmd('approve',{target:p.pane_id,decision:dec}); setTimeout(()=>{fetchPanes();refreshActiveTab();},300); }
async function sendCancel(){ const p=currentPane(); if(!p)return; if(typeof haptic==='function')haptic(12); await apiCmd('cancel',{target:p.pane_id}); setTimeout(()=>{fetchPanes();refreshActiveTab();},300); }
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
      if (selectedKey !== targetKey) break;
      await apiCmd('send_key', { target: targetPane, key: keys[i] }, targetNode, true);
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
    await sendKeySeq([String(ip.options[idx].key)], p.remote_key);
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

const sendTa = document.getElementById('sendText');
function autoSizeComposer() {
  if (!sendTa) return;
  const isMob = window.matchMedia && window.matchMedia('(max-width: 860px)').matches;
  const minH = 44, maxH = isMob ? 120 : 160;
  sendTa.style.height = minH + 'px';
  if (sendTa.value && sendTa.scrollHeight > minH) {
    sendTa.style.height = Math.min(sendTa.scrollHeight, maxH) + 'px';
  }
  const mdHl = document.getElementById('sendMdHl');
  if (mdHl && typeof syncInlineMdBackdrop === 'function') {
    if (mdPreviewOn || !sendTa.value.trim()) {
      if (typeof clearAutoMdPreview === 'function') clearAutoMdPreview(mdHl, sendTa);
    } else {
      syncInlineMdBackdrop(sendTa, mdHl);
    }
  }
}
let mdPreviewOn = false;
let mdBarOpen = (function(){ try { return localStorage.getItem('aip_md_bar') === '1'; } catch (_) { return false; } })();
function applyMdBarState() {
  const bar = document.getElementById('mdToolbar');
  const btn = document.getElementById('mdToggleBarBtn');
  if (bar) bar.classList.toggle('open', mdBarOpen);
  if (btn) btn.classList.toggle('btn-active', mdBarOpen || mdPreviewOn);
}
function toggleMdToolbar() {
  mdBarOpen = !mdBarOpen;
  try { localStorage.setItem('aip_md_bar', mdBarOpen ? '1' : '0'); } catch (_) {}
  if (typeof syncPrefsPatch === 'function') syncPrefsPatch({ md_bar: mdBarOpen ? 1 : 0 });
  if (!mdBarOpen && mdPreviewOn) setMdPreview(false);
  applyMdBarState();
}
function setMdPreview(on, skipFocus) {
  mdPreviewOn = !!on;
  const pv = document.getElementById('sendPreview');
  const pb = document.getElementById('mdPreviewBtn');
  if (!sendTa || !pv) return;
  if (mdPreviewOn) {
    const raw = sendTa.value || '';
    pv.innerHTML = raw.trim() ? renderMarkdownRich(raw, true) : '<span class="composer-preview-empty">暂无内容，点击此处继续输入 Markdown…</span>';
    sendTa.style.display = 'none';
    pv.style.display = 'block';
    if (pb) { pb.classList.add('active'); pb.textContent = '编辑'; }
  } else {
    pv.style.display = 'none';
    sendTa.style.display = 'block';
    if (pb) { pb.classList.remove('active'); pb.textContent = '预览'; }
    autoSizeComposer();
    if (!skipFocus) { try { sendTa.focus(); } catch (_) {} }
  }
  applyMdBarState();
}
function toggleMdPreview() { setMdPreview(!mdPreviewOn); }
function mdReplaceRange(start, end, text, selStart, selEnd) {
  if (!sendTa) return;
  if (mdPreviewOn) setMdPreview(false);
  const val = sendTa.value;
  sendTa.value = val.slice(0, start) + text + val.slice(end);
  sendTa.setSelectionRange(selStart, selEnd);
  histIdx = -1; autoSizeComposer(); updateAutocomplete();
  sendTa.focus();
}
function mdWrap(pre, suf) {
  if (!sendTa) return;
  const s = sendTa.selectionStart || 0, e = sendTa.selectionEnd || 0;
  const val = sendTa.value, sel = val.slice(s, e);
  // Toggle off if already wrapped
  if (s >= pre.length && val.slice(s - pre.length, s) === pre && val.slice(e, e + suf.length) === suf) {
    mdReplaceRange(s - pre.length, e + suf.length, sel, s - pre.length, e - pre.length);
    return;
  }
  const rep = pre + sel + suf;
  if (sel) mdReplaceRange(s, e, rep, s + pre.length, s + pre.length + sel.length);
  else mdReplaceRange(s, e, rep, s + pre.length, s + pre.length);
}
function mdCodeBlock() {
  if (!sendTa) return;
  const s = sendTa.selectionStart || 0, e = sendTa.selectionEnd || 0;
  const val = sendTa.value, sel = val.slice(s, e);
  const needNl = s > 0 && val[s - 1] !== '\n' ? '\n' : '';
  const body = sel || '';
  const rep = needNl + '```\n' + body + '\n```';
  const cur = s + needNl.length + 4;
  mdReplaceRange(s, e, rep, cur, cur + body.length);
}
function mdPrefix(prefix) {
  if (!sendTa) return;
  const s = sendTa.selectionStart || 0, e = sendTa.selectionEnd || 0;
  const val = sendTa.value;
  const lineStart = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
  let lineEnd = val.indexOf('\n', e);
  if (lineEnd === -1) lineEnd = val.length;
  const chunk = val.slice(lineStart, lineEnd);
  const lines = chunk.split('\n');
  const next = lines.map((ln, idx) => {
    if (prefix === '1. ') return `${idx + 1}. ` + ln.replace(/^\d+\.\s+/, '');
    if (ln.startsWith(prefix)) return ln.slice(prefix.length);
    return prefix + ln;
  }).join('\n');
  mdReplaceRange(lineStart, lineEnd, next, lineStart, lineStart + next.length);
}
function mdInsertLink() {
  if (!sendTa) return;
  const s = sendTa.selectionStart || 0, e = sendTa.selectionEnd || 0;
  const sel = sendTa.value.slice(s, e);
  if (/^https?:\/\/\S+$/i.test(sel.trim())) {
    const rep = `[链接](${sel.trim()})`;
    mdReplaceRange(s, e, rep, s + 1, s + 3);
  } else {
    const label = sel || '文字';
    const rep = `[${label}](https://)`;
    const urlStart = s + label.length + 3;
    mdReplaceRange(s, e, rep, urlStart, urlStart + 8);
  }
}
applyMdBarState();

sendTa.addEventListener('input', () => {
  histIdx = -1;
  autoSizeComposer();
  updateAutocomplete();
  if (selectedKey && typeof syncPasteChips === 'function') syncPasteChips(selectedKey, sendTa, 'sendPasteStrip');
  const rk = selectedKey, val = sendTa.value;
  if (rk) {
    if (val.trim()) composerDrafts[rk] = val.slice(0, 16000);
    else delete composerDrafts[rk];
    if (typeof syncDraftInputsForKey === 'function') syncDraftInputsForKey(rk, val, sendTa);
  }
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(() => { saveComposerDraft(rk, val, sendTa); renderList(); }, 180);
});
/* ---- Composer image paste / drag-drop / pick / copy / lightbox ---- */
const _MAX_PENDING_IMGS = 4;
const _MAX_IMG_BYTES = 8 * 1024 * 1024;
const pendingImagesMap = {}; // remote_key -> [{ id, name, path, url, previewUrl, mime, size, status, err }]
let activeLightboxImg = null;

function getCurPendingImgs(keyOverride) {
  const k = keyOverride || selectedKey;
  if (!k) return [];
  if (!Array.isArray(pendingImagesMap[k])) pendingImagesMap[k] = [];
  return pendingImagesMap[k];
}
function clearPendingImgs(key) {
  if (!key) return;
  delete pendingImagesMap[key];
  if (key === selectedKey) renderImgAttachStrip();
}
function renderImgAttachStrip() {
  const strip = document.getElementById('imgAttachStrip');
  if (!strip) return;
  const list = getCurPendingImgs();
  if (!list.length) { strip.classList.remove('open'); strip.innerHTML = ''; return; }
  strip.classList.add('open');
  strip.innerHTML = list.map(im => {
    const src = im.url || im.previewUrl || '';
    const cls = im.status === 'uploading' ? ' uploading' : (im.status === 'error' ? ' is-err' : '');
    const stateLbl = im.status === 'uploading' ? '上传中…' : (im.status === 'error' ? '失败' : (im.size ? fmtBytes(im.size) : ''));
    const canView = src && im.status !== 'error';
    const clickAct = canView
      ? `openImgLightbox('${esc(src)}','${esc(im.name||'image')}','${esc(im.path||'')}','${esc(im.mime||'image/png')}')`
      : '';
    return `<div class="img-chip${cls}" title="${esc(im.err || im.path || im.name || '图片')}">`
      + (src ? `<img src="${esc(src)}" alt="attachment" onclick="${clickAct}">` : '')
      + `<div class="img-chip-acts"><button type="button" class="img-chip-btn" onclick="removePendingImg('${esc(im.id)}',event)" title="移除">×</button></div>`
      + (stateLbl ? `<div class="img-chip-state">${esc(stateLbl)}</div>` : '')
      + `</div>`;
  }).join('');
}
function removePendingImg(id, ev) {
  if (ev) ev.stopPropagation();
  const list = getCurPendingImgs();
  const idx = list.findIndex(x => x.id === id);
  if (idx >= 0) {
    list.splice(idx, 1);
    renderImgAttachStrip();
  }
}
function pickImageFiles() {
  const p = currentPane();
  if (!p) { toast('请先选择一个会话', true); return; }
  const inp = document.getElementById('imgFileInput');
  if (inp) { inp.value = ''; inp.click(); }
}
function onImgFilePicked(ev) {
  const files = ev && ev.target && ev.target.files ? Array.from(ev.target.files) : [];
  if (files.length) handleImageFiles(files);
}
function handleImageFiles(files) {
  const p = currentPane();
  if (!p) { toast('请先选择一个会话', true); return; }
  const imgFiles = files.filter(f => f && (String(f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(f.name || '')));
  if (!imgFiles.length) return;
  const list = getCurPendingImgs(p.remote_key);
  let avail = _MAX_PENDING_IMGS - list.length;
  if (avail <= 0) { toast(`单次最多附加 ${_MAX_PENDING_IMGS} 张图片`, true); return; }
  for (const file of imgFiles.slice(0, avail)) {
    if (file.size > _MAX_IMG_BYTES) { toast(`图片「${file.name || '截图'}」超过 8MB 上限`, true); continue; }
    uploadOneImage(file, p);
  }
}
function uploadOneImage(file, pane) {
  const key = pane.remote_key;
  const id = 'up_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const item = {
    id, name: file.name || 'clipboard.png', path: '', url: '', previewUrl: '',
    mime: file.type || 'image/png', size: file.size || 0, status: 'uploading', err: '',
  };
  getCurPendingImgs(key).push(item);
  if (key === selectedKey) renderImgAttachStrip();

  const reader = new FileReader();
  reader.onerror = () => {
    item.status = 'error'; item.err = '读取图片失败';
    if (key === selectedKey) renderImgAttachStrip();
    toast('读取图片失败', true);
  };
  reader.onload = async () => {
    const dataUrl = String(reader.result || '');
    item.previewUrl = dataUrl;
    if (key === selectedKey) renderImgAttachStrip();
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
        toast('图片已就绪，点击发送即可交给 Agent');
      }
    } catch (_) {
      item.status = 'error'; item.err = '网络请求失败';
      toast('图片上传失败，请检查网络', true);
    }
    if (key === selectedKey) renderImgAttachStrip();
  };
  reader.readAsDataURL(file);
}
let _lbZoom = 0; // 0 = fit, >0 = explicit scale factor
let _lbBgMode = 'checker';
function _applyLightboxZoom() {
  const img = document.getElementById('imgLightboxImg');
  const btn = document.getElementById('imgLightboxZoomBtn');
  if (!img) return;
  if (_lbZoom <= 0) {
    img.style.width = '';
    img.style.maxWidth = '100%';
    img.style.maxHeight = '64vh';
    img.style.cursor = 'zoom-in';
    if (btn) btn.textContent = '适配';
  } else {
    const nw = img.naturalWidth || img.width || 600;
    img.style.maxWidth = 'none';
    img.style.maxHeight = 'none';
    img.style.width = Math.max(80, Math.round(nw * _lbZoom)) + 'px';
    img.style.cursor = 'zoom-out';
    if (btn) btn.textContent = Math.round(_lbZoom * 100) + '%';
  }
}
function zoomLightbox(delta) {
  if (_lbZoom <= 0) _lbZoom = delta > 0 ? 1.25 : 0.75;
  else _lbZoom = Math.max(0.25, Math.min(5.0, Math.round((_lbZoom + delta) * 100) / 100));
  _applyLightboxZoom();
}
function resetLightboxZoom() {
  _lbZoom = _lbZoom <= 0 ? 1.0 : 0;
  _applyLightboxZoom();
}
function toggleLightboxFit() { resetLightboxZoom(); }
function onLightboxWheel(ev) {
  if (!ev) return;
  ev.preventDefault();
  zoomLightbox(ev.deltaY < 0 ? 0.2 : -0.2);
}
function cycleLightboxBg() {
  const order = ['checker', 'dark', 'light'];
  _lbBgMode = order[(order.indexOf(_lbBgMode) + 1) % order.length];
  const w = document.getElementById('imgLightboxWrap');
  if (w) {
    w.classList.remove('bg-checker', 'bg-dark', 'bg-light');
    w.classList.add('bg-' + _lbBgMode);
  }
}
function downloadLightboxImage() {
  if (!activeLightboxImg || !activeLightboxImg.url) return;
  const u = activeLightboxImg.url;
  const dl = /^\/api\/image/.test(u) ? (u + (u.includes('?') ? '&' : '?') + 'download=1') : u;
  const a = document.createElement('a');
  a.href = dl;
  a.download = activeLightboxImg.name || 'image';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
function openImgLightbox(url, name, path, mime) {
  activeLightboxImg = { url: url || '', name: name || 'image', path: path || '', mime: mime || 'image/png' };
  _lbZoom = 0;
  const img = document.getElementById('imgLightboxImg');
  const nm = document.getElementById('imgLightboxName');
  const pt = document.getElementById('imgLightboxPath');
  const dims = document.getElementById('imgLightboxDims');
  if (dims) dims.textContent = '';
  if (img) {
    img.onload = () => { if (dims) dims.textContent = `${img.naturalWidth} × ${img.naturalHeight}`; _applyLightboxZoom(); };
    img.onerror = () => { if (dims) dims.textContent = '加载失败'; };
    img.src = url || '';
  }
  _applyLightboxZoom();
  if (nm) nm.textContent = name || '图片预览';
  if (pt) pt.textContent = path || '';
  document.getElementById('imgLightboxModal').classList.add('open');
}
async function copyImageFromUrl(url, mime) {
  if (!url) return;
  if (!window.isSecureContext || typeof ClipboardItem === 'undefined' || !navigator.clipboard || !navigator.clipboard.write) {
    toast('当前 HTTP 环境限制写入剪贴板图片，请右键图片选择「复制图片」或使用 HTTPS/localhost', true);
    return;
  }
  try {
    const resp = await fetch(url);
    const blob = await resp.blob();
    let pngBlob = blob;
    if (blob.type !== 'image/png') {
      pngBlob = await new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const cv = document.createElement('canvas');
          cv.width = img.naturalWidth || img.width;
          cv.height = img.naturalHeight || img.height;
          cv.getContext('2d').drawImage(img, 0, 0);
          cv.toBlob(b => b ? resolve(b) : reject(new Error('toBlob failed')), 'image/png');
        };
        img.onerror = reject;
        img.src = URL.createObjectURL(blob);
      });
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    toast('已复制图片到剪贴板');
  } catch (_) {
    toast('复制图片失败，请右键图片选择「复制图片」', true);
  }
}
function copyLightboxImage() {
  if (activeLightboxImg) copyImageFromUrl(activeLightboxImg.url, activeLightboxImg.mime);
}
function copyLightboxPath() {
  if (activeLightboxImg && activeLightboxImg.path) copyText(activeLightboxImg.path, '已复制图片路径');
}
function openLightboxOrig() {
  if (activeLightboxImg && activeLightboxImg.url) window.open(activeLightboxImg.url, '_blank', 'noopener');
}

(function bindComposerDrop(){
  const box = document.querySelector('.composer-box');
  if (!box) return;
  let dragDepth = 0;
  box.addEventListener('dragenter', (e) => {
    const dt = e.dataTransfer;
    if (!dt || !Array.from(dt.types || []).includes('Files')) return;
    e.preventDefault(); dragDepth++; box.classList.add('drag-over');
  });
  box.addEventListener('dragover', (e) => {
    const dt = e.dataTransfer;
    if (!dt || !Array.from(dt.types || []).includes('Files')) return;
    e.preventDefault();
  });
  box.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) box.classList.remove('drag-over');
  });
  box.addEventListener('drop', (e) => {
    dragDepth = 0; box.classList.remove('drag-over');
    const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    const hasImg = files.some(f => f && (String(f.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(f.name || '')));
    if (hasImg) { e.preventDefault(); handleImageFiles(files); }
  });
})();

sendTa.addEventListener('paste', (e) => {
  const cd = e.clipboardData || window.clipboardData;
  if (!cd) return;
  // 1) Check clipboard for pasted image files / screenshots first.
  const imgFiles = [];
  if (cd.items && cd.items.length) {
    for (let i = 0; i < cd.items.length; i++) {
      const it = cd.items[i];
      if (it && it.kind === 'file' && String(it.type || '').startsWith('image/')) {
        const f = it.getAsFile();
        if (f) imgFiles.push(f);
      }
    }
  }
  if (!imgFiles.length && cd.files && cd.files.length) {
    for (let i = 0; i < cd.files.length; i++) {
      const f = cd.files[i];
      if (f && String(f.type || '').startsWith('image/')) imgFiles.push(f);
    }
  }
  if (imgFiles.length) {
    e.preventDefault();
    handleImageFiles(imgFiles);
    return;
  }
  // 2) Existing smart URL-over-selection Markdown link paste.
  const s = sendTa.selectionStart || 0, end = sendTa.selectionEnd || 0;
  if (s !== end) {
    const pasted = (cd.getData('text') || '').trim();
    if (/^https?:\/\/\S+$/i.test(pasted)) {
      const sel = sendTa.value.slice(s, end);
      if (!/[\r\n]/.test(sel)) {
        e.preventDefault();
        mdReplaceRange(s, end, `[${sel}](${pasted})`, s, s + sel.length + pasted.length + 4);
        return;
      }
    }
  }
  // 3) Claude Code-style collapse for large pasted text blocks.
  if (selectedKey && typeof maybeFoldPastedText === 'function') {
    maybeFoldPastedText(e, sendTa, selectedKey, 'sendPasteStrip', () => {
      histIdx = -1; autoSizeComposer(); updateAutocomplete();
      saveComposerDraft(selectedKey, sendTa.value);
    });
  }
});
sendTa.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeAc(); if (mdPreviewOn) setMdPreview(false); return; }
  if (e.isComposing || e.keyCode === 229) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && e.key.toLowerCase() === 'p' && e.shiftKey) {
    e.preventDefault(); toggleMdPreview(); return;
  }
  if (typeof handleSmartMdKeydown === 'function' && handleSmartMdKeydown(e, sendTa, () => {
    histIdx = -1; autoSizeComposer(); updateAutocomplete();
  }, true)) return;
  if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
    const beforeCaret = sendTa.value.slice(0, sendTa.selectionStart || 0);
    if (histIdx >= 0 || !sendTa.value || beforeCaret.indexOf('\n') === -1) {
      const p = currentPane();
      if (histIdx < 0) {
        histDraft = sendTa.value;
        histItems = buildRecallItems(p);
      }
      if (histItems.length && histIdx + 1 < histItems.length) {
        e.preventDefault();
        histIdx++;
        const item = histItems[histIdx];
        sendTa.value = item.text;
        autoSizeComposer();
        sendTa.setSelectionRange(item.text.length, item.text.length);
        closeAc();
        if (item.meta) toast(`已召回 ${item.meta}`);
      }
      return;
    }
  }
  if (e.key === 'ArrowDown' && histIdx >= 0 && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
    const afterCaret = sendTa.value.slice(sendTa.selectionEnd || 0);
    if (afterCaret.indexOf('\n') === -1) {
      e.preventDefault();
      histIdx--;
      const nextVal = histIdx >= 0 ? histItems[histIdx].text : histDraft;
      sendTa.value = nextVal;
      autoSizeComposer();
      sendTa.setSelectionRange(nextVal.length, nextVal.length);
      closeAc();
      return;
    }
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    if (typeof isTouchPhone === 'function' && isTouchPhone()) return;
    e.preventDefault();
    sendPrompt();
  }
});

function quickFilterStatus(st) {
  const el = document.getElementById('statusFilter');
  if (!el) return;
  el.value = (el.value === st) ? 'all' : st;
  renderList();
}
document.querySelectorAll('.modal-bg').forEach(bg => {
  bg.addEventListener('click', (e) => {
    if (e.target !== bg) return;
    if (bg.id === 'dirModal') closeDirPicker();
    else closeModals();
  });
});
document.getElementById('dirPathInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); dirJumpInput(); }
});
document.getElementById('dirNewName').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); submitDirMkdir(); }
});
document.getElementById('modelCustomInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); switchCustomModel(); }
  else if (e.key === 'Escape') { e.preventDefault(); closeModelPop(); }
});
document.getElementById('modelSearchInput').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (!modelFlatItems.length) return;
    modelKbIdx = Math.min(modelFlatItems.length - 1, modelKbIdx + 1);
    hoverModelFlat(modelKbIdx);
    const el = document.querySelector(`.mp-item[data-mp-idx="${modelKbIdx}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (!modelFlatItems.length) return;
    modelKbIdx = Math.max(0, modelKbIdx - 1);
    hoverModelFlat(modelKbIdx);
    const el = document.querySelector(`.mp-item[data-mp-idx="${modelKbIdx}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (modelKbIdx >= 0 && modelKbIdx < modelFlatItems.length) selectModelFlat(modelKbIdx);
    else if (modelFlatItems.length) selectModelFlat(0);
    else {
      const q = (e.target.value || '').trim();
      if (q) applySwitchModel(q);
    }
  } else if (e.key === 'Escape') {
    e.preventDefault(); closeModelPop();
  }
});
window.addEventListener('resize', () => {
  const pop = document.getElementById('modelPop');
  if (pop && pop.classList.contains('open')) positionModelPop();
});
document.addEventListener('click', (e) => {
  const hs = document.getElementById('hdrSettingsMenu');
  if (hs && hs.classList.contains('open') && !e.target.closest('#hdrSettingsWrap')) {
    if (typeof closeHdrSettingsMenu === 'function') closeHdrSettingsMenu();
  }
  const tm = document.getElementById('themeMenu');
  if (tm && tm.classList.contains('open') && !e.target.closest('.theme-wrap')) closeThemeMenu();
  const fm = document.getElementById('fontMenu');
  if (fm && fm.classList.contains('open') && !e.target.closest('.font-wrap')) closeFontMenu();
  if (!e.target.closest('#wsSplitWrap,#compToolsWrap,#compOptsWrap,#memMoreSubWrap,#memToolsWrap')) {
    if (typeof closeAllSmallPops === 'function') closeAllSmallPops();
  }
});
function openShortcutsModal() {
  closeMoreMenu(); closeFontMenu(); closeThemeMenu(); closeModelPop();
  const el = document.getElementById('shortcutsModal');
  if (el) el.classList.add('open');
}
function stepSession(delta) {
  const list = getVisibleSortedPanes();
  if (!list.length) return;
  const idx = list.findIndex(p => p.remote_key === selectedKey);
  const next = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  selectPane(list[next].remote_key);
}
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && !e.shiftKey && !e.isComposing) {
    const k = String(e.key || '').toLowerCase();
    if (k === 'k') { e.preventDefault(); openCmdPalette(); return; }
    if (e.key === '\\' && typeof toggleLeftSidebar === 'function') { e.preventDefault(); toggleLeftSidebar(); return; }
    if (k === 'f' && (activeTab === 'tail' || activeTab === 'transcript') && selectedKey) { e.preventDefault(); openTermSearch(); return; }
  }
  if (mod && e.shiftKey && !e.altKey && !e.isComposing && String(e.key || '').toLowerCase() === 'z') {
    if (typeof multiLayoutActive !== 'undefined' && multiLayoutActive && typeof mlToggleZoom === 'function') {
      e.preventDefault(); mlToggleZoom(mlFocusedSlot); return;
    }
  }
  if (e.altKey && e.shiftKey && !mod && !e.isComposing) {
    if (typeof multiLayoutActive !== 'undefined' && multiLayoutActive && typeof mlNavSlotKey === 'function') {
      if (mlNavSlotKey(e.key)) { e.preventDefault(); return; }
    }
  }
  if (e.altKey && !mod && !e.shiftKey && !e.isComposing) {
    if (e.key === '[' || e.key === ']') {
      if (typeof wsStepTab === 'function') { e.preventDefault(); wsStepTab(e.key === ']' ? 1 : -1); return; }
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); stepSession(1); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); stepSession(-1); return; }
    if (String(e.key || '').toLowerCase() === 'i') { e.preventDefault(); openInboxModal(); return; }
    const tabOrder = ['transcript', 'tail', 'git_diff', 'tool_info', 'events', 'queue'];
    if (/^[1-6]$/.test(e.key) && selectedKey) {
      e.preventDefault();
      switchTab(tabOrder[parseInt(e.key, 10) - 1]);
      return;
    }
  }
  const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
  const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
  if (e.key === '?' && !mod && !e.altKey && !inField && !e.isComposing) {
    e.preventDefault(); openShortcutsModal(); return;
  }
  if (e.key === 'Escape') {
    const cp = document.getElementById('cmdPalette');
    if (cp && cp.classList.contains('open')) { closeCmdPalette(); return; }
    if (document.getElementById('fontMenu') && document.getElementById('fontMenu').classList.contains('open')) { closeFontMenu(); return; }
    if (document.getElementById('themeMenu') && document.getElementById('themeMenu').classList.contains('open')) { closeThemeMenu(); return; }
    if (document.getElementById('hdrSettingsMenu') && document.getElementById('hdrSettingsMenu').classList.contains('open')) { closeHdrSettingsMenu(); return; }
    if (typeof closeAllSmallPops === 'function') closeAllSmallPops();
    if (document.getElementById('modelPop').classList.contains('open')) { closeModelPop(); return; }
    if (document.getElementById('mlPickerPop') && document.getElementById('mlPickerPop').classList.contains('open')) { closeMlPicker(); return; }
    if (document.getElementById('mlHandoffPop') && document.getElementById('mlHandoffPop').classList.contains('open')) { closeMlHandoffPop(); return; }
    if (document.getElementById('dirModal').classList.contains('open')) { closeDirPicker(); return; }
    if (termSearchOpen && activeTab === 'tail') { closeTermSearch(); return; }
    const kwIns = document.getElementById('kuInsertModal');
    if (kwIns && kwIns.style.display === 'flex' && typeof kuCloseInsertModal === 'function') { kuCloseInsertModal(); return; }
    const kwBm = document.getElementById('kuBlockMenu');
    if (kwBm && kwBm.style.display === 'flex') { kwBm.style.display = 'none'; return; }
    if (typeof kuStudioState !== 'undefined' && kuStudioState.slashOpen && typeof _kuCloseSlash === 'function') { _kuCloseSlash(); return; }
    if (typeof kuEditorState !== 'undefined' && kuEditorState.open) {
      if (kuEditorState.findOpen) { toggleKuFindBar(false); return; }
      if (kuEditorState.zen) { toggleKuZenMode(false); return; }
    }
    closeModals(); closeMoreMenu(); closeAc();
  }
});

