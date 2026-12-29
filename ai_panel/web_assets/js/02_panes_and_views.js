async function apiGet(url) {
  const res = await fetch(url);
  if (res.status === 401) { window.location.href = '/login'; return null; }
  return await res.json();
}
async function apiCmd(cmd, args, nodeOverride, silent) {
  const p = currentPane();
  const node = nodeOverride || (p ? p.node_id : 'local');
  const res = await fetch('/api/command', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ai-panel' },
    body: JSON.stringify({ cmd, args, node })
  });
  if (res.status === 401) { window.location.href = '/login'; return null; }
  const data = await res.json();
  if (!res.ok || !data.ok) { if (!silent) toast(data.error || '操作失败', true); return data; }
  if (!silent) toast(data.message || '操作成功');
  return data;
}
function currentPane() {
  return allSessionPanes.find(p => p.remote_key === selectedKey) || panes.find(p => p.remote_key === selectedKey) || null;
}

function toggleKeypad(forceState) {
  keypadOpen = (typeof forceState === 'boolean') ? forceState : !keypadOpen;
  document.getElementById('keypadBar').classList.toggle('open', keypadOpen);
  document.getElementById('keypadToggleBtn').classList.toggle('btn-active', keypadOpen);
}
function toggleMoreMenu(e) { e.stopPropagation(); document.getElementById('moreMenu').classList.toggle('open'); }
function closeMoreMenu() { document.getElementById('moreMenu').classList.remove('open'); }
document.addEventListener('click', closeMoreMenu);

function pushNotif(pane, oldSt, newSt) {
  const label = STATE_LABEL[newSt] || newSt;
  const msg = `[${pane.node_id}] ${pane.session} (${pane.tool}): ${STATE_LABEL[oldSt]||oldSt} → ${label}`;
  notifHistory.unshift({ ts: Date.now()/1000, msg, status: newSt, key: pane.remote_key });
  if (notifHistory.length > 80) notifHistory.length = 80;
  unreadNotifs++; updateNotifBadge(); updateTabTitle(); toast(msg, newSt === 'error');
  if (soundNotifEnabled) playChime(newSt);
  if (browserNotifEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try { new Notification('MuxDesk · ' + label, { body: msg }); } catch (e) {}
  }
}
function updateNotifBadge() {
  const el = document.getElementById('notifBadge');
  if (el) {
    if (unreadNotifs > 0) { el.style.display = 'inline-block'; el.textContent = unreadNotifs > 99 ? '99+' : unreadNotifs; }
    else el.style.display = 'none';
  }
  const dot = document.getElementById('hdrSettingsDot');
  if (dot) dot.style.display = unreadNotifs > 0 ? 'block' : 'none';
}
function renderNotifHint() {
  const box = document.getElementById('notifHintBox');
  if (!box) return;
  const origin = window.location.origin;
  if (!window.isSecureContext) {
    box.innerHTML =
      `<div style="padding:8px 11px;border-radius:8px;border:1px solid rgba(251,191,36,.35);background:rgba(251,191,36,.08);color:var(--text-soft)">` +
      `<b>提示音与标签页角标已可直接工作（无需授权）</b>。<br>` +
      `当前地址 <code>${esc(origin)}</code> 是 HTTP（非 HTTPS 安全上下文），浏览器会自动拦截系统桌面通知。如需开启原生桌面通知，二选一：<br>` +
      `① Chrome/Edge 打开 <code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code>，填入 <code>${esc(origin)}</code> 设为 Enabled 并重启浏览器；<br>` +
      `② 用 SSH 端口转发 <code>ssh -L 8455:127.0.0.1:8455 &lt;开发机&gt;</code> 后访问 <code>http://localhost:8455</code>（localhost 天然允许通知）。` +
      `</div>`;
  } else if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
    box.innerHTML = `<div style="padding:8px 11px;border-radius:8px;border:1px solid rgba(248,113,113,.35);background:rgba(248,113,113,.08);color:var(--text-soft)">浏览器已拒绝该站点通知权限，请点击地址栏左侧图标 → 将「通知」改为「允许」。</div>`;
  } else {
    box.innerHTML = `已停用外部群机器人，所有任务完成 / 等待审批 / 异常提醒均在网页内闭环（含提示音与标题角标）。`;
  }
}
function toggleBrowserNotif() {
  if (typeof Notification === 'undefined' || !window.isSecureContext) {
    renderNotifHint();
    toast('HTTP 地址被浏览器禁止弹窗通知，请看弹窗内的 1 分钟开启方法（提示音已可用）', true);
    return;
  }
  if (Notification.permission === 'denied') {
    renderNotifHint();
    toast('请在浏览器地址栏左侧把「通知」改为允许', true);
    return;
  }
  if (browserNotifEnabled) {
    browserNotifEnabled = false; localStorage.setItem('aip_bnotif','0');
    updateNotifButtons(); return;
  }
  Notification.requestPermission().then(perm => {
    if (perm === 'granted') {
      browserNotifEnabled = true; localStorage.setItem('aip_bnotif','1');
      updateNotifButtons(); renderNotifHint();
      new Notification('MuxDesk', { body: '桌面通知已开启' });
      toast('已开启桌面提醒');
    } else {
      renderNotifHint();
      toast('未授予通知权限（已保留提示音与标题角标提醒）', true);
    }
  });
}
function openNotifModal() {
  unreadNotifs = 0; updateNotifBadge(); updateTabTitle();
  updateNotifButtons(); renderNotifHint();
  const box = document.getElementById('notifList');
  box.innerHTML = notifHistory.length ? notifHistory.map(n => `<div class="ev-item" style="cursor:pointer" onclick="closeModals();selectPane('${esc(n.key)}')">
    <div class="ev-top"><span class="badge ${esc(n.status)}">${STATE_LABEL[n.status]||n.status}</span><span>${new Date(n.ts*1000).toLocaleTimeString()}</span></div><div>${esc(n.msg)}</div></div>`).join('')
    : '<div class="empty" style="padding:28px">暂无新通知</div>';
  document.getElementById('notifModal').classList.add('open');
}
function clearNotifs() { notifHistory = []; unreadNotifs = 0; updateNotifBadge(); updateTabTitle(); openNotifModal(); }

async function fetchNodes() {
  const data = await apiGet('/api/nodes');
  if (!data || !data.ok) return;
  nodes = data.nodes || []; hubUrl = data.hub_url || window.location.origin; agentToken = data.agent_token || ''; latestAgentVer = data.latest_agent_version || '';
  document.getElementById('nodeCount').textContent = nodes.filter(n => n.online).length;
  const sel = document.getElementById('nodeFilter'), prev = sel.value;
  setHtmlIfChanged(sel, '<option value="all">全部节点</option>' + nodes.map(n => `<option value="${esc(n.node_id)}">${esc(n.node_id)}${n.online?'':' (离线)'}</option>`).join(''));
  if ([...sel.options].some(o => o.value === prev)) sel.value = prev;
  const nsel = document.getElementById('newNode'), nprev = nsel.value;
  setHtmlIfChanged(nsel, nodes.filter(n => n.online).map(n => `<option value="${esc(n.node_id)}">${esc(n.node_id)} (${esc(n.ip||n.hostname)})</option>`).join(''));
  if ([...nsel.options].some(o => o.value === nprev)) nsel.value = nprev;
}
function openNodesModal() {
  fetchNodes().then(() => {
    const updatable = nodes.filter(n => n.node_id !== 'local' && n.online && latestAgentVer && n.version && n.version !== latestAgentVer && n.version !== '0.1.0');
    const upAllBtn = document.getElementById('nodesUpgradeAllBtn');
    if (upAllBtn) {
      upAllBtn.style.display = updatable.length >= 2 ? 'inline-flex' : 'none';
      upAllBtn.textContent = `全部升级 (${updatable.length})`;
    }
    document.getElementById('nodesList').innerHTML = nodes.map(n => {
      const outdated = n.node_id !== 'local' && n.online && latestAgentVer && n.version && n.version !== latestAgentVer;
      const verTag = n.node_id === 'local' ? '' : ` · v${esc(n.version||'?')}`;
      const seenAge = (n.node_id !== 'local' && n.last_seen) ? ` · ${fmtAge(n.last_seen)}前` : '';
      const actBtn = outdated
        ? (n.version === '0.1.0'
            ? `<button class="btn btn-sm btn-warn" style="margin-left:8px" onclick="copyUpgradeCmd()">复制升级命令</button>`
            : `<button class="btn btn-sm" style="margin-left:8px" onclick="upgradeRemoteNode('${esc(n.node_id)}')">升级到 v${esc(latestAgentVer)}</button>`)
        : '';
      const delBtn = n.node_id !== 'local'
        ? `<button type="button" class="btn btn-sm btn-danger" style="margin-left:6px" onclick="deleteRemoteNode('${esc(n.node_id)}',${n.online?'true':'false'})">删除</button>`
        : '';
      return `<div class="node-row">
      <div><span class="dot ${n.online?'online':'offline'}"></span> <b>${esc(n.node_id)}</b> <span style="color:var(--muted);margin-left:6px">${esc(n.hostname)} (${esc(n.ip||'-')})${verTag}</span></div>
      <div class="row" style="color:var(--muted);gap:4px">pane: ${n.pane_count||0} · ${n.online?'在线':'离线'}${esc(seenAge)}${actBtn}${delBtn}</div></div>`;
    }).join('');
    document.getElementById('agentCmdBox').textContent =
      `curl -sS ${hubUrl}/agent/ai_panel_agent.py -o ai_panel_agent.py\nnohup python3 ai_panel_agent.py --hub ${hubUrl} --token ${agentToken} --node "$(hostname -s)" > agent.log 2>&1 &`;
    document.getElementById('a2aCmdBox').textContent =
      `# 列出全部机器上的可调用 Agent\n./bin/muxdesk a2a list\n# 同步调用远端会话并等待回复（替换节点名与会话名）\n./bin/muxdesk a2a ask "NODE_NAME::SESSION_NAME" "请帮我检查最新训练指标" --from "local::codex" --timeout 120\n# HTTP API 方式（任意语言 / 远端机器可用）\ncurl -sS --noproxy '*' -H "Authorization: Bearer ${agentToken}" ${hubUrl}/api/a2a/agents`;
    document.getElementById('nodesModal').classList.add('open');
    checkSystemUpdate(false);
  });
}
const _UPD_CHECK_KEY = 'aip_upd_check_v1';
const _UPD_DISMISS_KEY = 'aip_upd_dismiss_v1';
let _lastAvailUpdVer = '';

function openUpdateFromBanner() {
  const bar = document.getElementById('updateAvailBar');
  if (bar) bar.classList.remove('show');
  if (typeof openNodesModal === 'function') {
    openNodesModal();
    setTimeout(() => {
      const box = document.getElementById('sysUpdateBox');
      if (box && box.scrollIntoView) box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 120);
  }
}

function dismissUpdateBanner() {
  const bar = document.getElementById('updateAvailBar');
  if (bar) bar.classList.remove('show');
  if (_lastAvailUpdVer) {
    try { localStorage.setItem(_UPD_DISMISS_KEY, _lastAvailUpdVer); } catch (_) {}
  }
}

async function passiveCheckSystemUpdate() {
  const now = Date.now();
  try {
    const lastTs = parseInt(localStorage.getItem(_UPD_CHECK_KEY) || '0', 10) || 0;
    if (now - lastTs < 6 * 3600 * 1000) return;
  } catch (_) {}
  const d = await apiGet('/api/update');
  try { localStorage.setItem(_UPD_CHECK_KEY, String(now)); } catch (_) {}
  if (!d || !d.ok || !d.has_update || !d.latest_version) return;
  _lastAvailUpdVer = String(d.latest_version);
  try {
    if (localStorage.getItem(_UPD_DISMISS_KEY) === _lastAvailUpdVer) return;
  } catch (_) {}
  const bar = document.getElementById('updateAvailBar');
  const txt = document.getElementById('updateAvailText');
  if (txt) txt.textContent = `发现新版本 MuxDesk v${_lastAvailUpdVer}（当前 v${d.current_version}）`;
  if (bar) bar.classList.add('show');
}

async function checkSystemUpdate(force) {
  const infoEl = document.getElementById('sysUpdateInfo');
  const applyBtn = document.getElementById('sysApplyUpdBtn');
  const relLink = document.getElementById('sysUpdateRelLink');
  const notesEl = document.getElementById('sysUpdateNotes');
  const hintEl = document.getElementById('sysUpdateHint');
  if (!infoEl) return;
  infoEl.textContent = '检查中...';
  const d = await apiGet('/api/update' + (force ? '?force=1' : ''));
  if (!d || !d.ok) { infoEl.textContent = (d && d.error) || '检查失败'; return; }
  const modeLbl = d.mode === 'git'
    ? `git · ${(d.git && d.git.branch) || d.branch} · ${(d.git && d.git.sha) || '-'}`
    : (d.mode === 'pip' ? 'pip / 只读安装' : 'release 包');
  let txt = `当前 v${d.current_version}（${modeLbl}）`;
  if (d.online_checked && d.latest_version) {
    txt += d.has_update ? ` · 发现新版本 v${d.latest_version}` : ` · 已是最新 Release`;
  } else if (d.error) {
    txt += ` · ${d.error}`;
  }
  if (d.git && d.git.dirty) txt += ` · 本地有 ${d.git.dirty_count} 个未提交改动`;
  infoEl.textContent = txt;
  if (relLink && d.release_url) relLink.href = d.release_url;
  if (notesEl) {
    if (d.has_update && d.release_notes && typeof renderMarkdownRich === 'function') {
      notesEl.innerHTML = renderMarkdownRich(String(d.release_notes).slice(0, 1200), true);
      notesEl.style.display = 'block';
    } else {
      notesEl.style.display = 'none';
      notesEl.innerHTML = '';
    }
  }
  if (hintEl) {
    if (d.mode === 'pip') {
      hintEl.textContent = '当前为 pip / 只读安装，请使用 Release 页面或 pip install --upgrade 升级。';
      hintEl.style.display = 'block';
    } else if (!d.online_checked && d.install_cmd) {
      hintEl.textContent = `离线/受限环境可手动访问 Releases 或执行：${d.install_cmd}`;
      hintEl.style.display = 'block';
    } else {
      hintEl.style.display = 'none';
    }
  }
  if (applyBtn) {
    applyBtn.disabled = !!(d.git && d.git.dirty) || d.mode === 'pip';
    applyBtn.textContent = d.mode === 'git' ? '拉取更新' : (d.mode === 'pip' ? 'pip 升级' : (d.has_update ? `升级 v${d.latest_version}` : '检查/升级'));
  }
}
async function applySystemUpdate() {
  const btn = document.getElementById('sysApplyUpdBtn');
  const infoEl = document.getElementById('sysUpdateInfo');
  if (!confirm('将从 GitHub 拉取最新代码并在有变更时自动重启服务（不会覆盖 runtime/ 配置和数据），是否继续？')) return;
  if (btn) { btn.disabled = true; btn.textContent = '更新中...'; }
  if (infoEl) infoEl.textContent = '正在拉取 GitHub 更新...';
  const d = await apiPostJson('/api/update', { restart: true });
  if (btn) { btn.disabled = false; btn.textContent = '拉取更新'; }
  if (!d || !d.ok) {
    const err = (d && d.error) || '更新失败';
    if (infoEl) infoEl.textContent = err;
    toast(err, true);
    return;
  }
  if (infoEl) infoEl.textContent = d.message || '更新完成';
  toast(d.message || '更新完成');
  if (d.changed && d.restarting) {
    setTimeout(() => { if (typeof showReloadBanner === 'function') showReloadBanner('updated'); }, 2200);
  }
}
async function upgradeAllOutdatedNodes() {
  const targets = nodes.filter(n => n.node_id !== 'local' && n.online && latestAgentVer && n.version && n.version !== latestAgentVer && n.version !== '0.1.0');
  if (!targets.length) return;
  let okCnt = 0;
  for (const n of targets) {
    const d = await apiCmd('self_update', {}, n.node_id, true);
    if (d && d.ok) okCnt++;
  }
  toast(`已向 ${okCnt}/${targets.length} 个节点发送升级指令`);
  setTimeout(() => { fetchNodes(); openNodesModal(); }, 3500);
}
function copyAgentCmd() { copyText(document.getElementById('agentCmdBox').textContent, '已复制接入命令'); }
function copyUpgradeCmd() {
  const cmd = `pkill -f ai_panel_agent.py || true\ncurl -sS ${hubUrl}/agent/ai_panel_agent.py -o ai_panel_agent.py\nnohup python3 ai_panel_agent.py --hub ${hubUrl} --token ${agentToken} --node "$(hostname -s)" > agent.log 2>&1 &`;
  copyText(cmd, '已复制远端升级命令，请在远端机器执行');
}
async function upgradeRemoteNode(nodeId) {
  const d = await apiCmd('self_update', {}, nodeId);
  if (d && d.ok) { toast(`已触发 ${nodeId} 自动升级，约 3 秒后重连`); setTimeout(() => { fetchNodes(); openNodesModal(); }, 3500); }
}
async function deleteRemoteNode(nodeId, isOnline) {
  if (!nodeId || nodeId === 'local') return;
  const tip = isOnline
    ? `确定删除在线节点「${nodeId}」？\n（提示：若该机器上的 ai_panel_agent.py 仍在运行，下次心跳会自动重新上线。）`
    : `确定从节点列表永久删除离线节点「${nodeId}」？`;
  if (!confirm(tip)) return;
  const res = await apiPostJson('/api/nodes/delete', { node_id: nodeId });
  if (res && res.ok) {
    toast(res.message || `已删除节点 ${nodeId}`);
    const nf = document.getElementById('nodeFilter');
    if (nf && nf.value === nodeId) nf.value = 'all';
    if (selectedKey && selectedKey.startsWith(nodeId + '::')) selectedKey = null;
    await Promise.all([fetchNodes(), fetchPanes()]);
    openNodesModal();
  } else {
    toast((res && res.error) || '删除节点失败', true);
  }
}
function copyA2aCmd() { copyText(document.getElementById('a2aCmdBox').textContent, '已复制 A2A 示例'); }

const _SEEN_KEY = 'aip_seen_panes_v1';
const _READ_POS_KEY = 'aip_read_pos_v1';
let seenPaneSigMap = (function(){ try { const o = JSON.parse(localStorage.getItem(_SEEN_KEY) || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (_) { return {}; } })();
let readPosMap = (function(){ try { const o = JSON.parse(localStorage.getItem(_READ_POS_KEY) || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (_) { return {}; } })();
const unreadPanesMap = {};
let seenSeeded = Object.keys(seenPaneSigMap).length > 0;
let pendingReadAnchor = 0, pendingReadState = null, _suppressAutoReadUntil = 0;
let lastTranscriptMsgCount = 0, lastTranscriptTotalCount = 0, lastTranscriptTailInfo = null;
let lastLiveActivity = null, sessionFileRefs = [], activeDiffCount = 0;

function _txMsgSig(m) {
  if (!m) return '';
  const isU = m.role === 'user';
  const rt = m.text || '';
  const tc = (m.tools && m.tools.length) ? (m.tool_count || m.tools.length) : 0;
  return `${isU ? 'u' : 'a'}|${rt.length}|${tc}|${rt.slice(0, 24)}|${rt.slice(-24)}`;
}
function _resolveUnreadAnchorIndex(msgs, curSigs, prevState, totalCount) {
  if (!prevState || !Array.isArray(msgs) || msgs.length === 0) return -1;
  const sig = prevState.lastMsgSig || '';
  if (sig) {
    for (let i = curSigs.length - 1; i >= 0; i--) {
      if (curSigs[i] === sig) {
        return i < curSigs.length - 1 ? (i + 1) : -1;
      }
    }
    const prevTot = Number(prevState.totalCount || prevState.msgCount || 0);
    const curTot = Number(totalCount || msgs.length);
    if (prevTot > 0 && curTot > prevTot && curTot - prevTot < msgs.length) {
      return Math.max(1, msgs.length - (curTot - prevTot));
    }
    return -1;
  }
  const legacyCnt = Number(prevState.msgCount || 0);
  if (legacyCnt > 0 && legacyCnt < msgs.length) return legacyCnt;
  return -1;
}
function canAutoMarkTranscriptRead() {
  return Date.now() >= _suppressAutoReadUntil && !pendingReadState;
}
function _saveSeenMap() {
  if (typeof scheduleLocalSave === 'function') {
    scheduleLocalSave('seen_map', () => { try { localStorage.setItem(_SEEN_KEY, JSON.stringify(seenPaneSigMap)); } catch (_) {} }, 350);
  } else {
    try { localStorage.setItem(_SEEN_KEY, JSON.stringify(seenPaneSigMap)); } catch (_) {}
  }
}
function _saveReadPosMap() {
  if (typeof scheduleLocalSave === 'function') {
    scheduleLocalSave('read_pos', () => { try { localStorage.setItem(_READ_POS_KEY, JSON.stringify(readPosMap)); } catch (_) {} }, 350);
  } else {
    try { localStorage.setItem(_READ_POS_KEY, JSON.stringify(readPosMap)); } catch (_) {}
  }
}
function markCurrentTranscriptRead() {
  if (!selectedKey || lastTranscriptMsgCount <= 0) return;
  const prev = readPosMap[selectedKey] || {};
  const nextSig = (lastTranscriptTailInfo && lastTranscriptTailInfo.sig) || '';
  const nextTot = lastTranscriptTotalCount || lastTranscriptMsgCount;
  if (prev.msgCount !== lastTranscriptMsgCount || prev.totalCount !== nextTot || (nextSig && prev.lastMsgSig !== nextSig)) {
    readPosMap[selectedKey] = {
      msgCount: lastTranscriptMsgCount,
      totalCount: nextTot,
      lastMsgSig: nextSig,
      lastMsgTs: (lastTranscriptTailInfo && lastTranscriptTailInfo.ts) || '',
      ts: Date.now(),
    };
    _saveReadPosMap();
  }
  if (unreadPanesMap[selectedKey]) {
    delete unreadPanesMap[selectedKey];
    renderList();
  }
}
function startNewConvSameDir(key, ev) {
  if (ev) ev.stopPropagation();
  const target = allSessionPanes.find(x => x.remote_key === key) || currentPane();
  if (!target) return;
  if (selectedKey !== target.remote_key) selectPane(target.remote_key);
  openSubwinModal('new_window');
}
function startNewConvCurrent(ev) {
  if (ev) ev.stopPropagation();
  const p = currentPane();
  if (!p) { openNewModal(); return; }
  openSubwinModal('new_window');
}

const _SORT_KEY = 'aip_sort_mode_v1';
const _COLLAPSED_GRPS_KEY = 'aip_collapsed_grps_v1';
const _VALID_SORT_MODES = new Set(['smart', 'name', 'recent', 'node']);
let panesReqSeq = 0;
let sortMode = (function(){ try { const v = localStorage.getItem(_SORT_KEY) || 'smart'; return _VALID_SORT_MODES.has(v) ? v : 'smart'; } catch (_) { return 'smart'; } })();
let collapsedGroups = (function(){ try { const o = JSON.parse(localStorage.getItem(_COLLAPSED_GRPS_KEY) || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (_) { return {}; } })();
const sessionGraceActive = new Set();

async function fetchPanes() {
  const reqSeq = ++panesReqSeq;
  const all = document.getElementById('includeAll').checked ? '1' : '0';
  const nf = document.getElementById('nodeFilter').value || 'all';
  const fullData = await apiGet(`/api/panes?include_all=1&node=${encodeURIComponent(nf)}`);
  if (reqSeq !== panesReqSeq || !fullData || !fullData.ok) return;
  allSessionPanes = (fullData.panes || []).map(p => { p.node_id = p.node_id || 'local'; p.remote_key = p.remote_key || `${p.node_id}::${p.pane_id}`; return p; });
  const incoming = all === '1' ? allSessionPanes : allSessionPanes.filter(p => p.tracked !== false && p.status !== 'shell');
  const firstRun = prevStates.size === 0;
  let seenChanged = false;
  for (const p of incoming) {
    const rk = p.remote_key;
    const oldSt = prevStates.get(rk);
    const paneSig = `${p.status}|${p.last_output_hash || ''}|${String(p.last_summary || '').slice(-32)}`;
    const prevSig = seenPaneSigMap[rk];
    if (!seenSeeded) {
      seenPaneSigMap[rk] = paneSig;
      seenChanged = true;
    } else if (rk === selectedKey) {
      if (prevSig !== paneSig) { seenPaneSigMap[rk] = paneSig; seenChanged = true; }
    } else if (prevSig && prevSig !== paneSig) {
      if (p.status === 'done' || p.status === 'waiting_input' || p.status === 'error') {
        unreadPanesMap[rk] = true;
      }
    } else if (!prevSig && (p.status === 'done' || p.status === 'waiting_input')) {
      unreadPanesMap[rk] = true;
    }
    if (!firstRun && oldSt && oldSt !== p.status) {
      if (p.status === 'waiting_input' || p.status === 'error' || (p.status === 'done' && (oldSt === 'running' || oldSt === 'waiting_input'))) {
        if (!p.muted) pushNotif(p, oldSt, p.status);
      }
    }
    prevStates.set(rk, p.status);
  }
  if (!seenSeeded && incoming.length) seenSeeded = true;
  if (seenChanged) _saveSeenMap();
  panes = incoming;
  const c = fullData.counts || {}, wc = c.waiting_input || 0, ec = c.error || 0;
  document.getElementById('cWait').textContent = wc;
  document.getElementById('cRun').textContent = c.running || 0;
  document.getElementById('cDone').textContent = c.done || 0;
  document.getElementById('cErr').textContent = ec;
  const ib = document.getElementById('inboxBadge');
  if (wc + ec > 0) { ib.style.display = 'inline-block'; ib.textContent = wc + ec; } else ib.style.display = 'none';
  const mwp = document.getElementById('mobWaitPill'), mwc = document.getElementById('mobWaitCnt');
  if (mwp && mwc) { mwc.textContent = wc + ec; mwp.style.display = (wc + ec > 0) ? 'inline-flex' : 'none'; }
  if (selectedKey && !currentPane()) selectedKey = null;
  renderList(); updateDetailHeader(); updateMobileBackBadge();
  if (typeof updateTabTitleAndFavicon === 'function') updateTabTitleAndFavicon(c);
  if (typeof syncMultiLayoutMeta === 'function') syncMultiLayoutMeta();
}

const _DRAFT_KEY = 'aip_drafts_v1';
let composerDrafts = (function(){ try { const o = JSON.parse(localStorage.getItem(_DRAFT_KEY) || '{}'); return (o && typeof o === 'object') ? o : {}; } catch (_) { return {}; } })();
let draftSaveTimer = null;
function _persistDrafts() {
  try {
    const keys = Object.keys(composerDrafts);
    if (keys.length > 40) keys.slice(0, keys.length - 40).forEach(k => delete composerDrafts[k]);
    localStorage.setItem(_DRAFT_KEY, JSON.stringify(composerDrafts));
  } catch (_) {}
}
function syncDraftInputsForKey(key, val, sourceEl) {
  if (!key) return;
  const s = String(val == null ? '' : val);
  const ta = document.getElementById('sendText');
  if (ta && ta !== sourceEl && selectedKey === key && ta.value !== s) {
    ta.value = s;
    if (typeof autoSizeComposer === 'function') autoSizeComposer();
    if (typeof syncPasteChips === 'function') syncPasteChips(key, ta, 'sendPasteStrip');
  }
  if (typeof _mlActiveLayout === 'function') {
    const lay = _mlActiveLayout();
    if (lay && Array.isArray(lay.slots)) {
      lay.slots.forEach((sl, j) => {
        if (!sl || sl.key !== key) return;
        const inp = document.getElementById('mlInput_' + j);
        if (inp && inp !== sourceEl && inp.value !== s) {
          inp.value = s;
          if (typeof _mlAutoSizeEl === 'function') _mlAutoSizeEl(inp);
          if (typeof syncPasteChips === 'function') syncPasteChips(key, inp, 'mlPasteStrip_' + j);
          if (typeof syncInlineMdBackdrop === 'function') syncInlineMdBackdrop(inp, document.getElementById('mlMdHl_' + j));
        }
        if (typeof mlRuntime !== 'undefined' && mlRuntime[j]) mlRuntime[j].lastDraft = s;
      });
    }
  }
}
function saveComposerDraft(key, val, sourceEl) {
  if (!key) return;
  const s = String(val || '');
  if (s.trim()) composerDrafts[key] = s.slice(0, 16000);
  else delete composerDrafts[key];
  _persistDrafts();
  if (sourceEl !== undefined) syncDraftInputsForKey(key, s, sourceEl);
}
function loadComposerDraft(key) { return (key && composerDrafts[key]) ? composerDrafts[key] : ''; }
function hasComposerDraft(key) { return !!(key && composerDrafts[key] && composerDrafts[key].trim()); }
function clearComposerDraft(key) {
  if (!key) return;
  if (composerDrafts[key]) {
    delete composerDrafts[key];
    _persistDrafts();
  }
  syncDraftInputsForKey(key, '', null);
  renderList();
}

function updateMobileBackBadge() {
  const b = document.getElementById('mobileBackBadge');
  if (!b) return;
  const otherUrgent = allSessionPanes.filter(p => p.remote_key !== selectedKey && (p.status === 'waiting_input' || p.status === 'error')).length;
  if (otherUrgent > 0) { b.style.display = 'inline-block'; b.textContent = otherUrgent > 9 ? '9+' : String(otherUrgent); }
  else b.style.display = 'none';
}

function syncUrlHash() {
  if (!selectedKey) return;
  try {
    localStorage.setItem('aip_last_pane', selectedKey);
    const nextHash = '#' + encodeURIComponent(selectedKey) + '/' + encodeURIComponent(activeTab || 'transcript');
    if (location.hash !== nextHash) history.replaceState(null, '', nextHash);
  } catch (_) {}
}
function parseUrlHash() {
  const raw = String(location.hash || '').replace(/^#/, '');
  if (!raw) return null;
  const idx = raw.lastIndexOf('/');
  const key = decodeURIComponent(idx >= 0 ? raw.slice(0, idx) : raw);
  const tab = idx >= 0 ? decodeURIComponent(raw.slice(idx + 1)) : '';
  const validTabs = new Set(['transcript', 'tail', 'git_diff', 'tool_info', 'events', 'queue']);
  return { key, tab: validTabs.has(tab) ? tab : '' };
}
function restoreInitialPane() {
  if (selectedKey || !allSessionPanes.length) return;
  const parsed = parseUrlHash();
  let targetKey = parsed ? parsed.key : '';
  let targetTab = parsed ? parsed.tab : '';
  if (!targetKey) {
    try { targetKey = localStorage.getItem('aip_last_pane') || ''; } catch (_) {}
  }
  if (!targetKey) return;
  if (allSessionPanes.some(p => p.remote_key === targetKey)) {
    selectPane(targetKey);
    if (targetTab && targetTab !== activeTab) switchTab(targetTab, true);
  }
}
window.addEventListener('hashchange', () => {
  const parsed = parseUrlHash();
  if (!parsed || !parsed.key) return;
  if (allSessionPanes.some(p => p.remote_key === parsed.key)) {
    if (selectedKey !== parsed.key) selectPane(parsed.key);
    if (parsed.tab && parsed.tab !== activeTab) switchTab(parsed.tab, true);
  }
});

let pinnedKeys = [];
function isPanePinned(key) { return pinnedKeys.indexOf(key) >= 0; }
function togglePinPane(key, ev) {
  if (ev) ev.stopPropagation();
  if (typeof haptic === 'function') haptic(10);
  const idx = pinnedKeys.indexOf(key);
  if (idx >= 0) pinnedKeys.splice(idx, 1);
  else pinnedKeys.unshift(key);
  if (pinnedKeys.length > 50) pinnedKeys = pinnedKeys.slice(0, 50);
  if (typeof syncPrefsPatch === 'function') syncPrefsPatch({ pinned_keys: pinnedKeys.slice() });
  renderList();
}
function quickChipStatus(val) {
  const sf = document.getElementById('statusFilter');
  if (sf) sf.value = val;
  document.querySelectorAll('#asideQuickChips .qchip').forEach(el => {
    el.classList.toggle('active', el.dataset.qchip === val);
  });
  if (typeof syncAsideFilterBadge === 'function') syncAsideFilterBadge();
  renderList();
}
function toggleAsideFilters() {
  const panel = document.getElementById('asideFilterPanel');
  const btn = document.getElementById('asideFilterToggle');
  if (!panel) return;
  const open = panel.classList.toggle('open');
  if (btn) btn.classList.toggle('btn-active', open);
}
function syncAsideFilterBadge() {
  const badge = document.getElementById('asideFilterBadge');
  if (!badge) return;
  let n = 0;
  const nf = document.getElementById('nodeFilter');
  const tf = document.getElementById('toolFilter');
  const sf = document.getElementById('statusFilter');
  const sm = document.getElementById('sortMode');
  const ia = document.getElementById('includeAll');
  if (nf && nf.value !== 'all') n++;
  if (tf && tf.value !== 'all') n++;
  if (sf && !['all', 'attention', 'running'].includes(sf.value)) n++;
  if (sm && sm.value !== 'smart') n++;
  if (ia && ia.checked) n++;
  badge.textContent = String(n);
  badge.style.display = n > 0 ? 'inline-block' : 'none';
}
function syncWsActionButtons(p) {
  const ab = document.getElementById('wsApproveBtn');
  const rb = document.getElementById('wsRejectBtn');
  const cb = document.getElementById('wsCancelBtn');
  const hasIp = !!(currentInteractivePrompt && currentInteractiveKey && currentInteractiveKey === selectedKey);
  const needsApprove = !!(p && (p.status === 'waiting_input' || hasIp));
  if (ab) ab.style.display = needsApprove ? 'inline-flex' : 'none';
  if (rb) rb.style.display = needsApprove ? 'inline-flex' : 'none';
  if (cb) {
    const canStop = !!(p && (p.status === 'running' || p.status === 'waiting_input'));
    cb.style.display = canStop ? 'inline-flex' : 'none';
    cb.classList.toggle('btn-warn', !!(p && p.status === 'running'));
  }
}
function syncQuickChipUI() {
  const sf = document.getElementById('statusFilter');
  const val = sf ? sf.value : 'all';
  document.querySelectorAll('#asideQuickChips .qchip').forEach(el => {
    el.classList.toggle('active', el.dataset.qchip === val);
  });
}

function fmtCardAge(p) {
  if (!p || p.status === 'shell') return '常驻';
  const ts = Math.max(Number(p.status_since) || 0, Number(p.last_change_at) || 0);
  if (!ts) return '-';
  const s = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (s < 60) return '刚刚';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  return Math.floor(s / 86400) + 'd';
}
function _paneActivityTs(p) {
  if (!p || p.status === 'shell') return 0;
  return Math.max(Number(p.last_change_at) || 0, Number(p.status_since) || 0);
}
function comparePanesBase(a, b) {
  const la = (a.node_id || 'local') === 'local' ? 0 : 1;
  const lb = (b.node_id || 'local') === 'local' ? 0 : 1;
  if (la !== lb) return la - lb;
  const nc = String(a.node_id || '').localeCompare(String(b.node_id || ''), undefined, { numeric: true, sensitivity: 'base' });
  if (nc !== 0) return nc;
  const sc = String(a.session || '').localeCompare(String(b.session || ''), undefined, { numeric: true, sensitivity: 'base' });
  if (sc !== 0) return sc;
  const wi = (Number(a.window_index) || 0) - (Number(b.window_index) || 0);
  if (wi !== 0) return wi;
  const pi = (Number(a.pane_index) || 0) - (Number(b.pane_index) || 0);
  if (pi !== 0) return pi;
  return String(a.pane_id || '').localeCompare(String(b.pane_id || ''), undefined, { numeric: true });
}
function onSortModeChange(val) {
  sortMode = _VALID_SORT_MODES.has(val) ? val : 'smart';
  try { localStorage.setItem(_SORT_KEY, sortMode); } catch (_) {}
  if (typeof syncPrefsPatch === 'function') syncPrefsPatch({ sort_mode: sortMode });
  renderList();
}
function syncSortModeUI() {
  const sel = document.getElementById('sortMode');
  if (sel && sel.value !== sortMode) sel.value = sortMode;
}
function toggleListGroup(gid) {
  if (!gid) return;
  if (collapsedGroups[gid]) delete collapsedGroups[gid];
  else collapsedGroups[gid] = true;
  try { localStorage.setItem(_COLLAPSED_GRPS_KEY, JSON.stringify(collapsedGroups)); } catch (_) {}
  renderList();
}

function _getFilteredPanes() {
  const q = document.getElementById('searchInput').value.trim().toLowerCase();
  const sf = document.getElementById('statusFilter').value;
  const tf = document.getElementById('toolFilter').value;
  let items = panes.slice();
  if (sf === 'attention') items = items.filter(p => ['waiting_input','error','done'].includes(p.status));
  else if (sf !== 'all') items = items.filter(p => p.status === sf);
  if (tf !== 'all') items = items.filter(p => p.tool === tf);
  if (q) items = items.filter(p => (p.session||'').toLowerCase().includes(q) || (p.node_id||'').toLowerCase().includes(q) || (p.title||'').toLowerCase().includes(q) || (p.cwd||'').toLowerCase().includes(q));
  return { items, hasSearch: !!q };
}

function getGroupedSortedPanes() {
  const { items, hasSearch } = _getFilteredPanes();
  const nowSec = Date.now() / 1000;
  const pinIdx = (rk) => { const i = pinnedKeys.indexOf(rk); return i >= 0 ? i : 999999; };
  const cmpPin = (a, b) => (pinIdx(a.remote_key) - pinIdx(b.remote_key)) || comparePanesBase(a, b);
  const cmpUrgent = (a, b) => {
    const wa = a.status === 'waiting_input' ? 0 : 1;
    const wb = b.status === 'waiting_input' ? 0 : 1;
    return (wa - wb) || comparePanesBase(a, b);
  };
  const cmpRecent = (a, b) => {
    const ba = Math.floor(_paneActivityTs(a) / 60);
    const bb = Math.floor(_paneActivityTs(b) / 60);
    return (bb - ba) || comparePanesBase(a, b);
  };

  const groups = [];
  const pushGrp = (id, label, list, sorter) => {
    if (!list.length) return;
    list.sort(sorter || comparePanesBase);
    groups.push({ id, label, items: list });
  };

  if (sortMode === 'name') {
    const pinned = [], ai = [], shells = [];
    items.forEach(p => {
      if (isPanePinned(p.remote_key)) pinned.push(p);
      else if (p.status === 'shell') shells.push(p);
      else ai.push(p);
    });
    pushGrp('pinned', '置顶', pinned, cmpPin);
    pushGrp('ai', 'AI 会话', ai, comparePanesBase);
    pushGrp('shell', '普通 Shell', shells, comparePanesBase);
  } else if (sortMode === 'recent') {
    const pinned = [], urgent = [], ai = [], shells = [];
    items.forEach(p => {
      if (isPanePinned(p.remote_key)) pinned.push(p);
      else if (p.status === 'waiting_input' || p.status === 'error') urgent.push(p);
      else if (p.status === 'shell') shells.push(p);
      else ai.push(p);
    });
    pushGrp('pinned', '置顶', pinned, cmpPin);
    pushGrp('attention', '待处理', urgent, cmpUrgent);
    pushGrp('recent', '最近活跃', ai, cmpRecent);
    pushGrp('shell', '普通 Shell', shells, comparePanesBase);
  } else if (sortMode === 'node') {
    const pinned = [];
    const byNode = new Map();
    items.forEach(p => {
      if (isPanePinned(p.remote_key)) { pinned.push(p); return; }
      const nid = p.node_id || 'local';
      if (!byNode.has(nid)) byNode.set(nid, []);
      byNode.get(nid).push(p);
    });
    pushGrp('pinned', '置顶', pinned, cmpPin);
    const nids = Array.from(byNode.keys()).sort((a, b) => {
      if (a === 'local') return -1;
      if (b === 'local') return 1;
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    });
    nids.forEach(nid => {
      const lbl = nid === 'local' ? '本机 (local)' : nid;
      pushGrp('node_' + nid, lbl, byNode.get(nid), (a, b) => {
        const sa = a.status === 'shell' ? 1 : 0;
        const sb = b.status === 'shell' ? 1 : 0;
        return (sa - sb) || comparePanesBase(a, b);
      });
    });
  } else {
    // smart (default): calm & predictable; running <-> done stays locked in place inside "活跃".
    const pinned = [], urgent = [], active = [], rest = [], shells = [];
    items.forEach(p => {
      const rk = p.remote_key;
      if (isPanePinned(rk)) { pinned.push(p); return; }
      if (p.status === 'waiting_input' || p.status === 'error') { urgent.push(p); return; }
      if (p.status === 'shell') { shells.push(p); return; }
      if (p.status === 'exited') { rest.push(p); return; }
      const isUnread = !!(unreadPanesMap[rk] && rk !== selectedKey);
      const actAge = nowSec - _paneActivityTs(p);
      if (p.status === 'running' || isUnread || sessionGraceActive.has(rk) || (_paneActivityTs(p) > 0 && actAge < 7200)) {
        active.push(p);
      } else {
        rest.push(p);
      }
    });
    pushGrp('pinned', '置顶', pinned, cmpPin);
    pushGrp('attention', '待处理', urgent, cmpUrgent);
    pushGrp('active', '活跃', active, comparePanesBase);
    pushGrp('rest', '已完成 / 空闲', rest, (a, b) => {
      const ea = a.status === 'exited' ? 1 : 0;
      const eb = b.status === 'exited' ? 1 : 0;
      return (ea - eb) || comparePanesBase(a, b);
    });
    pushGrp('shell', '普通 Shell', shells, comparePanesBase);
  }
  return { groups, hasSearch };
}

function getVisibleSortedPanes() {
  const { groups } = getGroupedSortedPanes();
  const flat = [];
  groups.forEach(g => g.items.forEach(it => flat.push(it)));
  return flat;
}

function _createGroupHdrEl(gid) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'list-grp-hdr';
  el.dataset.grp = gid;
  el.onclick = () => toggleListGroup(gid);
  el.innerHTML = '<span class="lg-left"><span class="lg-lbl"></span><span class="lg-cnt"></span></span><span class="lg-chev"></span>';
  return el;
}
function _updateGroupHdrEl(el, label, count, collapsed) {
  el.classList.toggle('collapsed', !!collapsed);
  const lEl = el.querySelector('.lg-lbl'); if (lEl && lEl.textContent !== label) lEl.textContent = label;
  const cEl = el.querySelector('.lg-cnt'); const cs = String(count); if (cEl && cEl.textContent !== cs) cEl.textContent = cs;
  const chEl = el.querySelector('.lg-chev'); const cv = collapsed ? '▸' : '▾'; if (chEl && chEl.textContent !== cv) chEl.textContent = cv;
}
function _createCardEl(rk) {
  const el = document.createElement('div');
  el.className = 'card';
  el.dataset.key = rk;
  el.onclick = () => { if (typeof _mobCardSuppressClick !== 'undefined' && _mobCardSuppressClick) return; selectPane(rk); };
  el.innerHTML = `
    <div class="card-top">
      <span class="sess-name-wrap"><span class="unread-glow" title="有新回复/状态更新" style="display:none"></span><span class="sess-name"></span></span>
      <span class="card-acts">
        <button type="button" class="card-term-btn" title="直接打开终端视图">&gt;_</button>
        <button type="button" class="card-new-btn" title="同目录开启新对话">+</button>
        <button type="button" class="pin-btn"></button>
        <span class="badge"><span class="dot"></span><span class="badge-txt"></span></span>
      </span>
    </div>
    <div class="card-meta">
      <span class="node-tag"></span>
      <span class="tool-tag"></span>
      <span class="tool-tag sib-tag" style="display:none"></span>
      <span class="draft-tag" style="display:none">草稿</span>
      <span class="age-txt"></span>
    </div>
    <div class="card-title" style="display:none"></div>
    <div class="card-qa-row">
      <button type="button" class="card-qa-btn ok" data-qa="y">✓ 允许</button>
      <button type="button" class="card-qa-btn deny" data-qa="n">✗ 拒绝</button>
    </div>`;
  const tb = el.querySelector('.card-term-btn');
  if (tb) tb.onclick = (ev) => {
    if (ev) ev.stopPropagation();
    const inMl = (typeof multiLayoutActive !== 'undefined' && multiLayoutActive);
    const slotBefore = inMl && typeof mlFocusedSlot !== 'undefined' ? mlFocusedSlot : -1;
    selectPane(rk);
    if (!inMl) switchTab('tail');
    else if (slotBefore >= 0 && typeof mlSetSlotTab === 'function') mlSetSlotTab(slotBefore, 'tail');
  };
  const nb = el.querySelector('.card-new-btn');
  if (nb) nb.onclick = (ev) => startNewConvSameDir(rk, ev);
  const pb = el.querySelector('.pin-btn');
  if (pb) pb.onclick = (ev) => togglePinPane(rk, ev);
  el.querySelectorAll('.card-qa-btn').forEach(qb => {
    qb.onclick = (ev) => {
      if (typeof approveFromCard === 'function') approveFromCard(el.dataset.node || 'local', el.dataset.pane || '', qb.dataset.qa, ev);
    };
  });
  if (typeof bindMobCardLongPress === 'function') bindMobCardLongPress(el, rk);
  return el;
}
function _updateCardEl(el, p, sibCount) {
  const rk = p.remote_key;
  const isActive = rk === selectedKey;
  const pinned = isPanePinned(rk);
  const hasDraft = hasComposerDraft(rk);
  const isUnread = !!(unreadPanesMap[rk] && rk !== selectedKey);
  el.classList.toggle('active', isActive);
  const ud = el.querySelector('.unread-glow');
  if (ud) ud.style.display = isUnread ? 'inline-block' : 'none';
  const sn = el.querySelector('.sess-name');
  if (sn && sn.textContent !== (p.session || '')) sn.textContent = p.session || '';
  const pb = el.querySelector('.pin-btn');
  if (pb) {
    pb.classList.toggle('pinned', pinned);
    const pTxt = pinned ? '★' : '☆';
    if (pb.textContent !== pTxt) pb.textContent = pTxt;
    const pTip = pinned ? '取消置顶' : '置顶会话';
    if (pb.title !== pTip) pb.title = pTip;
  }
  const st = p.status || 'idle';
  const bg = el.querySelector('.badge');
  if (bg) {
    const bCls = 'badge ' + st;
    if (bg.className !== bCls) bg.className = bCls;
    const dt = bg.querySelector('.dot');
    const dCls = 'dot ' + st;
    if (dt && dt.className !== dCls) dt.className = dCls;
    const bt = bg.querySelector('.badge-txt');
    const bTxt = STATE_LABEL[st] || st;
    if (bt && bt.textContent !== bTxt) bt.textContent = bTxt;
  }
  const nt = el.querySelector('.node-tag');
  if (nt) {
    const nCls = p.node_id !== 'local' ? 'node-tag remote' : 'node-tag';
    if (nt.className !== nCls) nt.className = nCls;
    const nTxt = p.node_id || 'local';
    if (nt.textContent !== nTxt) nt.textContent = nTxt;
  }
  const tt = el.querySelector('.card-meta > .tool-tag:not(.sib-tag)');
  if (tt) {
    const tVal = p.tool || '';
    if (tt.getAttribute('data-tool') !== tVal) tt.setAttribute('data-tool', tVal);
    if (tt.textContent !== tVal) tt.textContent = tVal;
  }
  const stg = el.querySelector('.sib-tag');
  if (stg) {
    if (sibCount > 1) {
      stg.style.display = '';
      const sTxt = '⧉' + sibCount + '窗';
      if (stg.textContent !== sTxt) stg.textContent = sTxt;
    } else stg.style.display = 'none';
  }
  const df = el.querySelector('.draft-tag');
  if (df) df.style.display = hasDraft ? '' : 'none';
  const ag = el.querySelector('.age-txt');
  if (ag) {
    const aTxt = fmtCardAge(p) + (p.muted ? ' · 静音' : '');
    if (ag.textContent !== aTxt) ag.textContent = aTxt;
  }
  const tl = el.querySelector('.card-title');
  if (tl) {
    if (p.title) {
      tl.style.display = '';
      if (tl.textContent !== p.title) tl.textContent = p.title;
    } else tl.style.display = 'none';
  }
  el.dataset.node = p.node_id || 'local';
  el.dataset.pane = p.pane_id || '';
  const qaRow = el.querySelector('.card-qa-row');
  if (qaRow) qaRow.classList.toggle('is-open', st === 'waiting_input');
}

function renderList() {
  syncQuickChipUI();
  syncSortModeUI();
  const box = document.getElementById('sessionList');
  if (!box) return;
  const { groups, hasSearch } = getGroupedSortedPanes();
  if (!groups.length) {
    box._lastHtml = '';
    if (!box.querySelector('[data-empty="1"]')) {
      box.innerHTML = '<div data-empty="1" style="text-align:center;color:var(--muted);padding:28px 10px;font-size:13px">没有匹配的会话</div>';
    }
    return;
  }
  const sibCounts = new Map();
  allSessionPanes.forEach(x => {
    const sk = (x.node_id || 'local') + '::' + (x.session || '');
    sibCounts.set(sk, (sibCounts.get(sk) || 0) + 1);
  });

  const existingGrps = new Map();
  const existingCards = new Map();
  Array.from(box.children).forEach(ch => {
    if (ch.dataset.grp) existingGrps.set(ch.dataset.grp, ch);
    else if (ch.dataset.key) existingCards.set(ch.dataset.key, ch);
    else ch.remove();
  });

  const desired = [];
  const keepSet = new Set();
  groups.forEach(g => {
    const isCollapsed = !hasSearch && !!collapsedGroups[g.id];
    let hdrEl = existingGrps.get(g.id);
    if (!hdrEl) hdrEl = _createGroupHdrEl(g.id);
    _updateGroupHdrEl(hdrEl, g.label, g.items.length, isCollapsed);
    desired.push(hdrEl);
    keepSet.add(hdrEl);
    if (isCollapsed) return;
    g.items.forEach(p => {
      const rk = p.remote_key;
      let cEl = existingCards.get(rk);
      if (!cEl) cEl = _createCardEl(rk);
      const sk = (p.node_id || 'local') + '::' + (p.session || '');
      _updateCardEl(cEl, p, sibCounts.get(sk) || 1);
      desired.push(cEl);
      keepSet.add(cEl);
    });
  });

  // Remove stale nodes first, then reconcile order in-place (zero movement when unchanged).
  Array.from(box.children).forEach(ch => { if (!keepSet.has(ch)) ch.remove(); });
  let cur = box.firstChild;
  for (let i = 0; i < desired.length; i++) {
    const node = desired[i];
    if (node !== cur) box.insertBefore(node, cur);
    else cur = cur.nextSibling;
  }
}

function mobileBackToList() {
  if (typeof haptic === 'function') haptic(8);
  if (typeof isMobileUI === 'function' && isMobileUI() && typeof _mobInPopstate !== 'undefined' && !_mobInPopstate && history.state && history.state.muxLayer === 'detail') {
    try { history.back(); return; } catch (_) {}
  }
  document.body.classList.remove('mobile-detail');
}
window.addEventListener('resize', () => {
  if (window.innerWidth > 860) document.body.classList.remove('mobile-detail');
});

function selectPane(key) {
  if (typeof multiLayoutActive !== 'undefined' && multiLayoutActive && typeof mlAssignFocusedSlot === 'function') {
    mlAssignFocusedSlot(key);
    return;
  }
  const prevKey = selectedKey;
  const changed = selectedKey !== key;
  if (changed && prevKey) {
    const ta = document.getElementById('sendText');
    if (ta) saveComposerDraft(prevKey, ta.value);
  }
  selectedKey = key;
  if (window.innerWidth <= 860) {
    const actEl = document.activeElement;
    if (actEl && (actEl.tagName === 'INPUT' || actEl.tagName === 'TEXTAREA') && typeof actEl.blur === 'function') {
      try { actEl.blur(); } catch (_) {}
    }
    const wasDetail = document.body.classList.contains('mobile-detail');
    document.body.classList.add('mobile-detail');
    if (!wasDetail && typeof mobPushLayer === 'function') mobPushLayer('detail');
  }
  const p = currentPane();
  if (!changed && p) {
    const taSame = document.getElementById('sendText');
    const latestDraft = loadComposerDraft(key);
    if (taSame && taSame.value !== latestDraft) {
      taSame.value = latestDraft;
      if (typeof autoSizeComposer === 'function') autoSizeComposer();
    }
    if (typeof syncPasteChips === 'function' && taSame) syncPasteChips(key, taSame, 'sendPasteStrip');
    if (typeof renderImgAttachStrip === 'function') renderImgAttachStrip();
  }
  if (changed && p) {
    // Invalidate all in-flight requests from the previous session so zero stale data bleeds across panes.
    if (typeof cancelViewerScrollSettle === 'function') cancelViewerScrollSettle();
    tailReqSeq++; tailBusy = false;
    transcriptReqSeq++; transcriptBusy = false;
    ipProbeSeq++; ipProbeTs = 0;
    forceTailBottom = true; forceTranscriptBottom = false; lastRenderedTailKey = ''; lastRenderedTailHtml = '';
    _txPatchState = { key: '', sigs: [], msgEnds: [], codeEnds: [] };
    lastPlainTail = ''; lastPaneCols = 0;
    lastTranscriptKey = ''; lastTranscriptSig = ''; lastEventsSig = ''; activeDiffFile = ''; activeDiffMode = 'work'; activeDiffCommit = ''; lastGitDiffText = '';
    histIdx = -1; histDraft = ''; histItems = [];
    lastTranscriptPrompts = []; lastTranscriptAssistant = ''; activePromptIdx = -1; pendingJumpIdx = null; lastPromptsSig = '';
    lastTranscriptMsgCount = 0; lastTranscriptTotalCount = 0; lastTranscriptTailInfo = null;
    lastLiveActivity = null; sessionFileRefs = []; activeDiffCount = 0;
    sessionKuDocs = []; sessionBackendKuRefs = []; kuPanelResults = []; kuPanelMsg = ''; kuPanelMode = ''; kuPanelBusy = false; kuLastQuery = '';
    expandedUserFolds.clear(); expandedToolFolds.clear();
    if (typeof syncBtwDrawerForSelectedPane === 'function') syncBtwDrawerForSelectedPane(key);
    const _prevRead = readPosMap[key];
    pendingReadState = _prevRead ? Object.assign({}, _prevRead) : null;
    pendingReadAnchor = (_prevRead && _prevRead.msgCount > 0) ? Number(_prevRead.msgCount) : 0;
    _suppressAutoReadUntil = Date.now() + 600;
    if (unreadPanesMap[key]) { delete unreadPanesMap[key]; sessionGraceActive.add(key); }
    seenPaneSigMap[key] = `${p.status}|${p.last_output_hash || ''}|${String(p.last_summary || '').slice(-32)}`;
    _saveSeenMap();
    currentInteractivePrompt = null; currentInteractiveKey = ''; lastInteractiveSig = ''; renderInteractivePrompt(null, '');
    clearTermSearchState();
    closeModelPop();
    setModelButtonLabel(p.tool, '', '');
    const psInp = document.getElementById('promptSearchInput'); if (psInp) psInp.value = '';
    const ta = document.getElementById('sendText');
    if (ta) {
      ta.value = loadComposerDraft(key);
      if (typeof setMdPreview === 'function') setMdPreview(false, true);
      if (typeof autoSizeComposer === 'function') autoSizeComposer();
      if (typeof syncPasteChips === 'function') syncPasteChips(key, ta, 'sendPasteStrip');
    }
    const artBtn = document.getElementById('artifactBtn');
    if (artBtn) artBtn.style.display = (p.tool === 'agy' || p.tool === 'claude') ? 'inline-flex' : 'none';
    if (typeof renderImgAttachStrip === 'function') renderImgAttachStrip();
    // Smart unified default view: reading-first Markdown chat for Codex, Claude, AND agy on ALL nodes!
    // Auto-open terminal when waiting for approval / trust prompt so user can confirm immediately.
    const preferChat = ['codex', 'claude', 'agy'].includes(p.tool) && p.status !== 'waiting_input';
    activeTab = preferChat ? 'transcript' : 'tail';
    // Auto-show keypad if waiting for approval or in terminal mode.
    toggleKeypad(p.status === 'waiting_input' || activeTab === 'tail');
  }
  if (typeof ensureWsTab === 'function') ensureWsTab(key);
  renderList(); updateDetailHeader(); updateMobileBackBadge(); renderPromptOutline(); updateComposerQueuePill(); switchTab(activeTab, true);
  if (typeof renderRightOverview === 'function') renderRightOverview();
  syncUrlHash();
  fetchSkillsForCurrent(); fetchToolInfo();
}

function renderSubwinBar() {
  const p = currentPane(), box = document.getElementById('subwinTabs');
  if (!p) { setHtmlIfChanged(box, ''); if (typeof syncMobNavUI === 'function') syncMobNavUI(); return; }
  const sibs = allSessionPanes.filter(x => x.node_id === p.node_id && x.session === p.session)
    .sort((a,b) => (a.window_index||0)-(b.window_index||0) || (a.pane_index||0)-(b.pane_index||0));
  if (sibs.length <= 1) { setHtmlIfChanged(box, ''); if (typeof syncMobNavUI === 'function') syncMobNavUI(); return; }
  setHtmlIfChanged(box, sibs.map(s => `<div class="sw-tab${s.remote_key===selectedKey?' active':''}" onclick="selectPane('${esc(s.remote_key)}')"><span class="dot ${esc(s.status)}"></span>w${s.window_index||1}.p${s.pane_index||1} ${esc(s.tool)}</div>`).join(''));
  if (typeof syncMobNavUI === 'function') syncMobNavUI();
}

function updateDetailHeader() {
  const p = currentPane();
  const empty = document.getElementById('noSelect'), wrap = document.getElementById('detailWrap');
  if (typeof multiLayoutActive !== 'undefined' && multiLayoutActive) {
    if (empty) empty.style.display = 'none';
    if (wrap) wrap.style.display = 'none';
    return;
  }
  if (!p) {
    empty.style.display = 'flex'; wrap.style.display = 'none';
    renderPromptOutline();
    renderInteractivePrompt(null, '');
    return;
  }
  empty.style.display = 'none'; wrap.style.display = 'flex';
  document.getElementById('dSession').textContent = p.session;
  const b = document.getElementById('dBadge'); b.className = 'badge ' + p.status;
  b.innerHTML = `<span class="dot ${esc(p.status)}"></span>${STATE_LABEL[p.status]||p.status}`;
  const dtEl = document.getElementById('dTool'); dtEl.textContent = p.tool; dtEl.setAttribute('data-tool', p.tool);
  const dn = document.getElementById('dNode'); dn.textContent = p.node_id;
  dn.className = p.node_id !== 'local' ? 'node-tag remote' : 'node-tag';
  document.getElementById('dMeta').textContent = `${p.target} · ${p.cwd||'-'}`;
  if (typeof syncWsActionButtons === 'function') syncWsActionButtons(p);
  const mb = document.getElementById('muteBtn');
  mb.textContent = p.muted ? '取消静音' : '静音';
  mb.style.display = p.node_id === 'local' ? 'block' : 'none';
  if (typeof syncBtwBanner === 'function') syncBtwBanner();
  if (typeof syncWsBtwPill === 'function') syncWsBtwPill(p);
  renderSubwinBar();
}

function switchTab(tab, fromSelect) {
  const prevTab = activeTab;
  const viewerEl = document.getElementById('viewerArea');
  // Preserve per-pane scroll state per tab because transcript/tail share #viewerArea
  // (otherwise switching to a shorter terminal clamps scrollTop into ancient chat history).
  if (!fromSelect && selectedKey && viewerEl && prevTab !== tab && (prevTab === 'transcript' || prevTab === 'tail')) {
    if (!tabScrollStateMap[selectedKey]) tabScrollStateMap[selectedKey] = {};
    tabScrollStateMap[selectedKey][prevTab] = {
      top: viewerEl.scrollTop,
      atBottom: isViewerNearBottom(),
    };
  }
  activeTab = tab;
  document.querySelectorAll('.tab').forEach(el => el.classList.toggle('active', el.dataset.tab === tab));
  document.getElementById('transcriptBox').style.display = tab === 'transcript' ? 'flex' : 'none';
  document.getElementById('tailPre').style.display = tab === 'tail' ? 'block' : 'none';
  document.getElementById('gitDiffBox').style.display = tab === 'git_diff' ? 'block' : 'none';
  document.getElementById('toolInfoBox').style.display = tab === 'tool_info' ? 'block' : 'none';
  document.getElementById('eventsBox').style.display = tab === 'events' ? 'block' : 'none';
  document.getElementById('queueBox').style.display = tab === 'queue' ? 'block' : 'none';
  if (typeof syncMobNavUI === 'function') syncMobNavUI();
  document.getElementById('termControls').style.display = tab === 'tail' ? 'flex' : 'none';
  const ttBtn = document.getElementById('termToggleBtn');
  if (ttBtn && !ttBtn.classList.contains('tab')) ttBtn.classList.toggle('btn-active', tab === 'tail');
  const tsb = document.getElementById('termSearchBar');
  if (tsb && tab !== 'tail') tsb.classList.remove('open');
  else if (tsb && tab === 'tail' && termSearchOpen) tsb.classList.add('open');
  if (viewerEl) viewerEl.classList.toggle('term-mode', tab === 'tail');
  const ipCard = document.getElementById('interactivePromptCard');
  if (ipCard) {
    const showIp = (tab === 'transcript' || tab === 'tail') && !!(currentInteractivePrompt && currentInteractiveKey === selectedKey);
    ipCard.classList.toggle('open', showIp);
  }
  if (!fromSelect && viewerEl && prevTab !== tab && (tab === 'transcript' || tab === 'tail') && pendingJumpIdx === null) {
    const saved = (selectedKey && tabScrollStateMap[selectedKey]) ? tabScrollStateMap[selectedKey][tab] : null;
    if (!saved || saved.atBottom) {
      if (tab === 'transcript') forceTranscriptBottom = true;
      else forceTailBottom = true;
      if (typeof scrollViewerToBottomSettled === 'function') {
        scrollViewerToBottomSettled(viewerEl, selectedKey);
      } else {
        viewerEl.scrollTop = viewerEl.scrollHeight;
      }
    } else {
      if (typeof cancelViewerScrollSettle === 'function') cancelViewerScrollSettle();
      const targetTop = saved.top;
      viewerEl.scrollTop = targetTop;
      requestAnimationFrame(() => {
        if (activeTab === tab && viewerEl) viewerEl.scrollTop = targetTop;
      });
    }
  }
  if (!fromSelect && tab === 'tail') toggleKeypad(true);
  if (typeof syncBtwBanner === 'function') syncBtwBanner();
  syncUrlHash();
  refreshActiveTab();
  setTimeout(updateJumpPill, 80);
}

function applyDisplayMode() {
  const pre = document.getElementById('tailPre'), btn = document.getElementById('fitBtn'), viewer = document.getElementById('viewerArea');
  if (displayMode === 'wrap') {
    pre.classList.add('wrap'); pre.style.fontSize = '12.5px'; btn.textContent = '自动折行'; btn.classList.add('btn-active');
  } else if (displayMode === 'raw') {
    pre.classList.remove('wrap'); pre.style.fontSize = '12.5px'; btn.textContent = '原始 1:1'; btn.classList.remove('btn-active');
  } else {
    pre.classList.remove('wrap'); btn.textContent = '自适应'; btn.classList.add('btn-active');
    if (lastPaneCols > 0 && viewer) {
      const avail = Math.max(320, viewer.clientWidth - 32);
      const sz = Math.max(9.0, Math.min(13.0, avail / (lastPaneCols * 0.605)));
      pre.style.fontSize = sz.toFixed(1) + 'px';
    }
  }
}
function cycleDisplayMode() {
  displayMode = displayMode === 'wrap' ? 'fit' : (displayMode === 'fit' ? 'raw' : 'wrap');
  applyDisplayMode();
}
window.addEventListener('resize', () => { if (displayMode === 'fit') applyDisplayMode(); });

let lastTranscriptAssistant = '';
let termSearchOpen = false, termSearchQuery = '', termSearchMatches = [], termSearchIdx = -1;

function enhanceTerminalHtml(html) {
  return html ? html.replace(/((?:↓\s*)?Back to bottom(?:\s*·\s*esc)?)/gi, '<span class="term-link" onclick="sendKey(\'esc\',true)" title="点击发送 Esc 回到最新">$1</span>') : '';
}
function copyPlainTail() { if (lastPlainTail) copyText(lastPlainTail, '已复制终端文本'); }

function clearTermSearchState() {
  termSearchMatches = []; termSearchIdx = -1;
  const cnt = document.getElementById('termSearchCnt');
  if (cnt) cnt.textContent = '0/0';
}
function openTermSearch() {
  if (activeTab !== 'tail' && activeTab !== 'transcript') switchTab('transcript');
  termSearchOpen = true;
  const bar = document.getElementById('termSearchBar');
  const inp = document.getElementById('termSearchInput');
  const btn = document.getElementById('termFindBtn');
  if (bar) bar.classList.add('open');
  if (btn) btn.classList.add('btn-active');
  if (inp) {
    inp.placeholder = activeTab === 'transcript' ? '查找对话内容...' : '查找终端文本...';
    inp.focus();
    inp.select();
  }
  applyTermSearch(false);
}
function closeTermSearch() {
  termSearchOpen = false;
  termSearchQuery = '';
  const bar = document.getElementById('termSearchBar');
  const btn = document.getElementById('termFindBtn');
  const pre = document.getElementById('tailPre');
  if (bar) bar.classList.remove('open');
  if (btn) btn.classList.remove('btn-active');
  if (pre && lastRenderedTailHtml) pre.innerHTML = lastRenderedTailHtml;
  const tbox = document.getElementById('transcriptBox');
  if (tbox) tbox.querySelectorAll('.msg-card.chat-hit').forEach(el => el.classList.remove('chat-hit', 'chat-hit-cur'));
  chatSearchHits = [];
  clearTermSearchState();
}
function toggleTermSearch() {
  if (termSearchOpen) closeTermSearch();
  else openTermSearch();
}
function highlightTailDom(pre, query) {
  termSearchMatches = [];
  if (!pre || !query) return;
  const qLower = query.toLowerCase();
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT, null);
  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeValue && node.nodeValue.toLowerCase().indexOf(qLower) >= 0) {
      textNodes.push(node);
    }
  }
  const qLen = query.length;
  for (const tn of textNodes) {
    const val = tn.nodeValue;
    const low = val.toLowerCase();
    let pos = 0, idx;
    const frag = document.createDocumentFragment();
    while ((idx = low.indexOf(qLower, pos)) >= 0) {
      if (idx > pos) frag.appendChild(document.createTextNode(val.slice(pos, idx)));
      const mk = document.createElement('mark');
      mk.className = 'tfind';
      mk.textContent = val.slice(idx, idx + qLen);
      frag.appendChild(mk);
      termSearchMatches.push(mk);
      pos = idx + qLen;
      if (termSearchMatches.length >= 400) break;
    }
    if (pos < val.length) frag.appendChild(document.createTextNode(val.slice(pos)));
    if (tn.parentNode) tn.parentNode.replaceChild(frag, tn);
    if (termSearchMatches.length >= 400) break;
  }
}
function updateTermSearchCurrent(shouldScroll) {
  const cnt = document.getElementById('termSearchCnt');
  const total = termSearchMatches.length;
  if (!total) {
    termSearchIdx = -1;
    if (cnt) cnt.textContent = '0/0';
    return;
  }
  if (termSearchIdx < 0 || termSearchIdx >= total) termSearchIdx = 0;
  termSearchMatches.forEach((m, i) => m.classList.toggle('cur', i === termSearchIdx));
  if (cnt) cnt.textContent = `${termSearchIdx + 1}/${total}`;
  if (shouldScroll) {
    const cur = termSearchMatches[termSearchIdx];
    try { cur.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) { cur.scrollIntoView(); }
  }
}
let chatSearchHits = [];
function applyTermSearch(shouldScroll) {
  const inp = document.getElementById('termSearchInput');
  termSearchQuery = inp ? inp.value : '';
  const q = termSearchQuery.trim();
  if (activeTab === 'transcript') {
    const box = document.getElementById('transcriptBox');
    const cnt = document.getElementById('termSearchCnt');
    if (!box) return;
    box.querySelectorAll('.msg-card.chat-hit').forEach(el => el.classList.remove('chat-hit', 'chat-hit-cur'));
    chatSearchHits = [];
    if (!q) { if (cnt) cnt.textContent = '0/0'; return; }
    const ql = q.toLowerCase();
    box.querySelectorAll('.msg-card').forEach(el => {
      if ((el.textContent || '').toLowerCase().includes(ql)) {
        el.classList.add('chat-hit');
        chatSearchHits.push(el);
      }
    });
    if (shouldScroll) termSearchIdx = 0;
    if (termSearchIdx >= chatSearchHits.length) termSearchIdx = 0;
    if (cnt) cnt.textContent = chatSearchHits.length ? `${termSearchIdx + 1}/${chatSearchHits.length}` : '0/0';
    if (chatSearchHits.length) {
      const cur = chatSearchHits[termSearchIdx];
      cur.classList.add('chat-hit-cur');
      if (shouldScroll) cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return;
  }
  const pre = document.getElementById('tailPre');
  if (!pre) return;
  if (lastRenderedTailHtml) pre.innerHTML = lastRenderedTailHtml;
  if (!q) { clearTermSearchState(); return; }
  highlightTailDom(pre, q);
  if (shouldScroll) termSearchIdx = 0;
  updateTermSearchCurrent(!!shouldScroll);
}
function stepTermSearch(delta) {
  if (activeTab === 'transcript') {
    if (!chatSearchHits.length) { applyTermSearch(true); return; }
    chatSearchHits.forEach(el => el.classList.remove('chat-hit-cur'));
    termSearchIdx = (termSearchIdx + delta + chatSearchHits.length) % chatSearchHits.length;
    const cur = chatSearchHits[termSearchIdx];
    cur.classList.add('chat-hit-cur');
    cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const cnt = document.getElementById('termSearchCnt');
    if (cnt) cnt.textContent = `${termSearchIdx + 1}/${chatSearchHits.length}`;
    return;
  }
  if (!termSearchMatches.length) { applyTermSearch(true); return; }
  termSearchIdx = (termSearchIdx + delta + termSearchMatches.length) % termSearchMatches.length;
  updateTermSearchCurrent(true);
}
(function bindTermSearchKeys(){
  const inp = document.getElementById('termSearchInput');
  if (!inp) return;
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); stepTermSearch(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTermSearch(); }
  });
})();

const lastTailServerSigMap = {};
let _txPatchState = { key: '', sigs: [], msgEnds: [], codeEnds: [] };

async function fetchTail(isPoll) {
  const p = currentPane(); if (!p) return;
  if (isPoll && tailBusy) return;
  const key = p.remote_key, seq = ++tailReqSeq; tailBusy = true;
  const lines = document.getElementById('tailLines').value;
  try {
    const prevSig = (isPoll && key === lastRenderedTailKey && lastTailServerSigMap[key]) ? `&if_sig=${encodeURIComponent(lastTailServerSigMap[key])}` : '';
    const data = await apiGet(`/api/tail?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&lines=${lines}${prevSig}`);
    if (!data || seq !== tailReqSeq || selectedKey !== key) return;
    if (data.ok && data.unchanged) {
      if (forceTailBottom) {
        const v0 = document.getElementById('viewerArea');
        if (v0) v0.scrollTop = v0.scrollHeight;
        forceTailBottom = false;
      }
      return;
    }
    if (data.ok && data.sig) lastTailServerSigMap[key] = data.sig;
    const pre = document.getElementById('tailPre'), dim = document.getElementById('dimBadge'), v = document.getElementById('viewerArea');
    const wasNearBottom = isViewerNearBottom(), prevScrollTop = v.scrollTop;
    if (data.ok) {
      lastPlainTail = data.text || ''; lastPaneCols = data.pane_width || 0;
      currentAltScreen = !!data.alternate_on; currentScrolledHint = !!data.scrolled_hint;
      renderInteractivePrompt(parseInteractivePromptClient(lastPlainTail), key);
      const nextHtml = data.html ? enhanceTerminalHtml(data.html) : esc(data.text || '(暂无输出)');
      const changed = (key !== lastRenderedTailKey) || (nextHtml !== lastRenderedTailHtml);
      if (changed) {
        pre.innerHTML = nextHtml;
        lastRenderedTailKey = key;
        lastRenderedTailHtml = nextHtml;
        if (termSearchOpen && termSearchQuery.trim()) {
          highlightTailDom(pre, termSearchQuery.trim());
          updateTermSearchCurrent(false);
        }
      }
      applyDisplayMode();
      dim.textContent = (data.pane_width && data.pane_height) ? `${data.pane_width}×${data.pane_height}${data.alternate_on?' · 全屏':''}` : '';
      if (changed || forceTailBottom) {
        if (forceTailBottom || (document.getElementById('autoScroll').checked && !data.scrolled_hint && wasNearBottom)) v.scrollTop = v.scrollHeight;
        else v.scrollTop = prevScrollTop;
        forceTailBottom = false;
      }
      updateJumpPill();
    } else {
      currentAltScreen = false; currentScrolledHint = false;
      renderInteractivePrompt(null, key);
      pre.textContent = '读取失败: ' + (data.error || ''); lastRenderedTailHtml = ''; dim.textContent = '';
    }
  } finally { if (seq === tailReqSeq) tailBusy = false; }
}

document.getElementById('viewerArea').addEventListener('wheel', (e) => {
  if (activeTab !== 'tail' || !currentAltScreen || Math.abs(e.deltaY) < 12) return;
  const v = e.currentTarget;
  if ((e.deltaY < 0 && v.scrollTop > 2) || (e.deltaY > 0 && v.scrollTop + v.clientHeight < v.scrollHeight - 2)) return;
  e.preventDefault();
  if (wheelLock) return;
  wheelLock = true;
  sendKey(e.deltaY < 0 ? 'pgup' : 'pgdn', true).finally(() => setTimeout(() => { wheelLock = false; }, 220));
}, { passive: false });

function fmtTok(n) {
  const v = Number(n || 0);
  if (!v) return '0';
  if (v >= 1000000) return (v / 1000000).toFixed(1) + 'M';
  if (v >= 1000) return (v / 1000).toFixed(1) + 'k';
  return String(v);
}
function fmtElapsedIso(isoStr, fallbackTsSec) {
  let start = 0;
  if (isoStr) {
    const t = Date.parse(isoStr);
    if (!Number.isNaN(t)) start = t / 1000;
  }
  if (!start && fallbackTsSec) start = Number(fallbackTsSec);
  if (!start) return '';
  const s = Math.max(0, Math.floor(Date.now() / 1000 - start));
  if (s < 60) return s + 's';
  if (s < 3600) return Math.floor(s / 60) + 'm' + (s % 60) + 's';
  return Math.floor(s / 3600) + 'h' + Math.floor((s % 3600) / 60) + 'm';
}
function panePendingQueue(p) {
  if (!p || p.node_id !== 'local') return [];
  return pendingQueueItems.filter(it => it.target === p.pane_id || it.target === p.session || it.session === p.session);
}
function updateComposerQueuePill() {
  const pill = document.getElementById('composerQueuePill');
  if (!pill) return;
  const p = currentPane();
  const cnt = p ? panePendingQueue(p).length : 0;
  if (cnt > 0) { pill.style.display = 'inline-flex'; pill.textContent = `暂存 ${cnt}`; }
  else { pill.style.display = 'none'; }
}

const lastTranscriptServerSigMap = {};
const expandedAsstFolds = new Set();
function toggleAsstFold(key, idx, btn) {
  const shortEl = document.getElementById('am_s_' + idx);
  const fullEl = document.getElementById('am_f_' + idx);
  const open = fullEl && fullEl.style.display === 'none';
  if (open) expandedAsstFolds.add(key);
  else expandedAsstFolds.delete(key);
  if (shortEl) shortEl.style.display = open ? 'none' : 'block';
  if (fullEl) fullEl.style.display = open ? 'block' : 'none';
  if (btn) btn.textContent = open ? '收起' : '展开全文';
}
function jumpToQuotedSource(needle) {
  const q = String(needle || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!q || q.length < 4) return;
  const box = document.getElementById('transcriptBox');
  if (!box) return;
  const cards = box.querySelectorAll('.msg-card:not(.user)');
  for (let i = cards.length - 1; i >= 0; i--) {
    const txt = (cards[i].textContent || '').replace(/\s+/g, ' ').toLowerCase();
    if (txt.includes(q.slice(0, 60))) {
      cards[i].scrollIntoView({ behavior: 'smooth', block: 'center' });
      cards[i].classList.remove('jump-flash');
      void cards[i].offsetWidth;
      cards[i].classList.add('jump-flash');
      return;
    }
  }
  toast('未在当前已加载回复中找到原文', true);
}

async function fetchTranscript(manual) {
  const p = currentPane(); if (!p) return;
  if (!manual && transcriptBusy) return;
  const key = p.remote_key, seq = ++transcriptReqSeq;
  transcriptBusy = true;
  const box = document.getElementById('transcriptBox'), v = document.getElementById('viewerArea');
  const isNew = key !== lastTranscriptKey;
  if (isNew) { actDetailsOpen = false; lastTranscriptUserMsgs = []; lastTranscriptPrompts = []; activePromptIdx = -1; lastPromptsSig = ''; renderPromptOutline(); box.innerHTML = `<div class="msg-card"><div class="skel" style="width:28%"></div><div class="skel" style="width:92%"></div><div class="skel" style="width:84%"></div><div class="skel" style="width:65%"></div></div>`; }
  let data = null;
  try {
    const prevSig = (!manual && !isNew && p.status !== 'running' && lastTranscriptServerSigMap[key]) ? lastTranscriptServerSigMap[key] : '';
    const sigParam = prevSig ? `&if_sig=${encodeURIComponent(prevSig)}` : '';
    const url = `/api/transcript?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}&limit=80${sigParam}`;
    data = await apiGet(url);
  } finally {
    if (seq === transcriptReqSeq) transcriptBusy = false;
  }
  if (!data || seq !== transcriptReqSeq || selectedKey !== key) return;
  if (data.ok && data.unchanged) {
    if (forceTranscriptBottom) {
      forceTranscriptBottom = false;
      if (typeof scrollViewerToBottomSettled === 'function') scrollViewerToBottomSettled(v, key);
      else v.scrollTop = v.scrollHeight;
      markCurrentTranscriptRead();
      updateJumpPill();
    }
    return;
  }
  if (data.ok && data.sig) lastTranscriptServerSigMap[key] = data.sig;
  if (!data.ok) { renderInteractivePrompt(null, key); box.innerHTML = `<div class="empty">${esc(data.error||'读取失败')}</div>`; return; }
  const msgs = data.messages || [];
  lastTranscriptUserMsgs = msgs.filter(m => m.role === 'user' && (m.text||'').trim()).map(m => m.text.trim()).slice(-20).reverse();
  const nextPrompts = [];
  let pNum = 0;
  msgs.forEach((m, idx) => {
    const raw = (m.text || '').trim();
    if (m.role === 'user' && raw) {
      pNum++;
      nextPrompts.push({ idx, num: pNum, text: raw, ts: m.ts || '' });
    }
  });
  lastTranscriptPrompts = nextPrompts.reverse();
  lastTranscriptMsgCount = msgs.length;
  lastTranscriptTotalCount = Number(data.message_count || msgs.length);
  const _tailMsgObj = msgs.length ? msgs[msgs.length - 1] : null;
  lastTranscriptTailInfo = _tailMsgObj ? { sig: _txMsgSig(_tailMsgObj), ts: _tailMsgObj.ts || '' } : null;
  const _lastAsst = msgs.slice().reverse().find(m => m.role === 'assistant' && (m.text || '').trim());
  lastTranscriptAssistant = _lastAsst ? _lastAsst.text.trim() : '';
  // Collect relative, file://, and bare/inline-code report/artifact paths mentioned in assistant replies.
  const _seenRef = new Set();
  const _refs = [];
  const _pushRef = (label, rawPath) => {
    let rp = String(rawPath || '').trim().replace(/^file:\/\/(?:localhost)?/i, '');
    const norm = rp.replace(/#L?\d+(?:-L?\d+)?$/i, '').replace(/[.,;!?)]+$/, '');
    if (!norm || /^https?:\/\//i.test(norm) || _seenRef.has(norm)) return;
    _seenRef.add(norm);
    const cleanLbl = String(label || '').replace(/#L\d+(?:-L?\d+)?$/i, '').trim() || norm.split('/').pop() || norm;
    _refs.push({ label: cleanLbl, path: norm });
  };
  const _refRe = /\[([^\]]{1,80})\]\((?!https?:\/\/|mailto:|#|data:|javascript:)([^\s)]+)\)/gi;
  const _bareRefRe = /(?:^|[\s(:：,;'"`=（【])((?:\.\.?\/|\/)?[A-Za-z0-9_.\-]+(?:\/[A-Za-z0-9_.\-\u4e00-\u9fa5%]+)+\.(?:md|markdown|html|htm|svg|png|jpe?g|webp|gif|bmp|ico|avif|csv|tsv|json|jsonl|xlsx|xlsm|xls|txt|log)(?:#L?\d+(?:-L?\d+)?)?)(?![A-Za-z0-9_])/gi;
  msgs.forEach(m => {
    if (m.role !== 'assistant' || !m.text) return;
    let rm;
    _refRe.lastIndex = 0;
    while ((rm = _refRe.exec(m.text)) !== null) _pushRef(rm[1], rm[2]);
    // Strip markdown links & URLs before scanning bare doc/data paths.
    const stripped = m.text
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/https?:\/\/[^\s)>"']+/gi, ' ')
      .replace(/\[[^\]]+\]\([^)]+\)/g, ' ');
    let bm;
    _bareRefRe.lastIndex = 0;
    while ((bm = _bareRefRe.exec(stripped)) !== null) _pushRef('', bm[1]);
  });
  sessionFileRefs = _refs.reverse().slice(0, 40);
  // Auto-extract wiki / ku-doc links across user prompts, assistant replies, and tool calls (plus backend untruncated ku_refs).
  sessionBackendKuRefs = Array.isArray(data.ku_refs) ? data.ku_refs : [];
  const _seenKuMap = new Map();
  let _kuOrd = 0;
  const _kuMdRe = /\[([^\]]{1,120})\]\((https?:\/\/[^\s)<>'"]*\/knowledge\/[^\s)<>'"]*)\)/gi;
  const _kuBareRe = /(?:^|[\s(>"'`])(https?:\/\/[^\s<>"'`)]*\/knowledge\/[^\s<>"'`)]*)/gi;
  const _kuDidRe = /-doc-id\s+["']?([A-Za-z0-9_-]{6,64})["']?/gi;
  const _pushKu = (url, label, src, didHint) => {
    const cleanU = String(url || '').replace(/[.,;!?]+$/, '').trim();
    const meta = _kuCanonInfo({ url: cleanU, doc_id: didHint || '' });
    if (!meta.key) return;
    _kuOrd++;
    const prio = { user: 1, assistant: 2, agent_read: 3 };
    const cleanLbl = String(label || '').trim().slice(0, 120);
    const prev = _seenKuMap.get(meta.key);
    if (!prev) {
      _seenKuMap.set(meta.key, {
        url: cleanU,
        doc_id: meta.docId,
        title: cleanLbl,
        kind: meta.kind,
        source: src || 'assistant',
        seen_by_user: src === 'user',
        seen_by_agent: src === 'agent_read' || src === 'assistant',
        order: _kuOrd,
      });
      return;
    }
    prev.order = _kuOrd;
    if (cleanU && !prev.url) prev.url = cleanU;
    if (meta.docId && !prev.doc_id) prev.doc_id = meta.docId;
    if (cleanLbl && _kuLooksLikeRawId(prev.title, prev.doc_id)) prev.title = cleanLbl;
    if (src === 'user') prev.seen_by_user = true;
    if (src === 'agent_read' || src === 'assistant') prev.seen_by_agent = true;
    if ((prio[src] || 0) > (prio[prev.source] || 0)) prev.source = src;
  };
  msgs.forEach(m => {
    const src = m.role === 'user' ? 'user' : 'assistant';
    if (m.text) {
      let km;
      _kuMdRe.lastIndex = 0;
      while ((km = _kuMdRe.exec(m.text)) !== null) _pushKu(km[2], km[1], src, '');
      _kuBareRe.lastIndex = 0;
      while ((km = _kuBareRe.exec(m.text)) !== null) _pushKu(km[1], '', src, '');
    }
    if (Array.isArray(m.tools)) {
      m.tools.forEach(ts => {
        const s = String(ts || '');
        if (!s) return;
        let km;
        _kuBareRe.lastIndex = 0;
        while ((km = _kuBareRe.exec(s)) !== null) _pushKu(km[1], '', 'agent_read', '');
        if (/ku|query-content|edit-mdsl|publish-doc/i.test(s)) {
          _kuDidRe.lastIndex = 0;
          while ((km = _kuDidRe.exec(s)) !== null) _pushKu('', '', 'agent_read', km[1]);
        }
      });
    }
  });
  sessionKuDocs = Array.from(_seenKuMap.values()).sort((a, b) => (b.order || 0) - (a.order || 0)).slice(0, 24);
  if (rightPanelOpen && rightPanelTab === 'overview') renderRightOverview();
  renderPromptOutline();
  // Clear optimistic user bubble once the real message appears or after TTL (longer when queued/running).
  const _rawLsLine = String((data.live_status && data.live_status.status_line) || '');
  if (optimisticMsg && optimisticMsg.key === key && optimisticMsg.state !== 'error') {
    const optTtl = (p.status === 'running' || /queued/i.test(_rawLsLine)) ? 1800000 : 45000;
    const matched = msgs.slice(-8).some(m => m.role === 'user' && (m.text||'').trim() === optimisticMsg.text.trim());
    if (matched || (Date.now() - optimisticMsg.ts) > optTtl) optimisticMsg = null;
  }
  const act = data.live_activity || null;
  lastLiveActivity = act;
  const ls = data.live_status || null;
  if (typeof updatePaneBtwState === 'function') updatePaneBtwState(key, (ls && ls.btw_state) || null);
  if (ls && ls.interactive_prompt) {
    renderInteractivePrompt(ls.interactive_prompt, key);
  } else if (p.node_id !== 'local') {
    if (currentInteractiveKey !== key) renderInteractivePrompt(null, key);
    probeInteractivePromptFromTail(p);
  } else {
    renderInteractivePrompt(null, key);
  }
  const optActive = !!(optimisticMsg && optimisticMsg.key === key);
  const showAct = !!((act && act.active) || p.status === 'running' || (ls && ls.status_line) || optActive);
  const qItems = panePendingQueue(p);
  const meta = data.meta || {};
  const tok = meta.tokens || (act && act.last_tokens) || null;
  if (!data.available && !msgs.length && !optActive) {
    const isOldAgent = p.node_id !== 'local' && String(data.message || '').includes('远端节点暂请');
    const emptyHtml = isOldAgent
      ? `<div class="empty" style="padding:36px;flex-direction:column;gap:12px;text-align:center"><div style="color:var(--heading);font-weight:600">远端节点 ${esc(p.node_id)} 版本较旧（v0.1.0）</div><div style="font-size:12.5px;color:var(--muted);max-width:460px;line-height:1.6">升级到 v${esc(latestAgentVer||'0.2.9')} 后支持对话视图与网页一键更新。</div><div class="row" style="gap:8px"><button class="btn btn-primary" onclick="copyUpgradeCmd()">复制升级命令</button><button class="btn" onclick="switchTab('tail')">打开终端</button></div></div>`
      : `<div class="empty" style="padding:36px;flex-direction:column;gap:10px"><div>${esc(data.message||'暂无结构化对话记录')}</div><button class="btn btn-primary" onclick="switchTab('tail')">打开终端</button></div>`;
    if (lastTranscriptSig !== emptyHtml) { box.innerHTML = emptyHtml; lastTranscriptSig = emptyHtml; }
    lastTranscriptKey = key; return;
  }
  if (!msgs.length && !showAct && !qItems.length && !optActive) {
    const emptyHtml = `<div class="empty" style="padding:36px;flex-direction:column;gap:10px"><div>${esc(data.message||'暂无结构化对话记录')}</div><button class="btn btn-primary" onclick="switchTab('tail')">打开终端</button></div>`;
    if (lastTranscriptSig !== emptyHtml) { box.innerHTML = emptyHtml; lastTranscriptSig = emptyHtml; }
    lastTranscriptKey = key; return;
  }
  const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
  const actSig = act ? `${act.active?1:0}|${act.tool_count||0}|${act.current_tool||''}|${act.last_update_at||''}|${(act.thinking||'').slice(0,40)}` : 'none';
  const lsSig = ls ? `${ls.status_line||''}|${(ls.live_preview||[]).join('\n')}` : '';
  const optSig = optActive ? `${optimisticMsg.ts}:${optimisticMsg.state}` : '';
  const qSig = qItems.map(it => `${it.id}:${(it.text||'').length}:${(it.text||'').slice(0,24)}`).join('|');
  const tokSig = tok ? `${tok.input||0}/${tok.output||0}/${tok.cache||0}` : '';
  const sig = `${key}|${p.status}|${data.source_file||''}|${msgs.length}|${lastMsg?(lastMsg.text||'').length:0}|${lastMsg?(lastMsg.tools||[]).length:0}|${actSig}|${lsSig}|${optSig}|${qSig}|${meta.model||''}|${tokSig}`;
  if (!manual && !isNew && sig === lastTranscriptSig) {
    if (forceTranscriptBottom) {
      forceTranscriptBottom = false;
      if (typeof scrollViewerToBottomSettled === 'function') scrollViewerToBottomSettled(v, key);
      else v.scrollTop = v.scrollHeight;
      markCurrentTranscriptRead();
      updateJumpPill();
    }
    return;
  }

  const prevDet = box.querySelector('details.activity-line');
  if (prevDet) actDetailsOpen = !!prevDet.open;
  box.querySelectorAll('details.tool-fold[data-tf-key]').forEach(el => {
    const tk = el.getAttribute('data-tf-key') || '';
    if (!tk) return;
    if (el.open) expandedToolFolds.add(tk);
    else expandedToolFolds.delete(tk);
  });
  const wasNearBottom = isViewerNearBottom(), prevScrollTop = v.scrollTop;
  let anchorSig = '', anchorDelta = 0;
  if (!isNew && !forceTranscriptBottom && !wasNearBottom) {
    const _cardsEl = box.querySelectorAll(':scope > .msg-card[data-msig]');
    for (let _ai = 0; _ai < _cardsEl.length; _ai++) {
      const _el = _cardsEl[_ai];
      if (_el.offsetTop + _el.offsetHeight > prevScrollTop + 2) {
        anchorSig = _el.getAttribute('data-msig') || '';
        anchorDelta = _el.offsetTop - prevScrollTop;
        break;
      }
    }
  }
  const curMsgSigs = msgs.map(_txMsgSig);
  const unreadIdx = isNew ? _resolveUnreadAnchorIndex(msgs, curMsgSigs, pendingReadState, lastTranscriptTotalCount) : -1;
  const unreadCnt = (unreadIdx > 0 && unreadIdx < msgs.length) ? (msgs.length - unreadIdx) : 0;
  const canPatch = !isNew
    && _txPatchState.key === key
    && !box.querySelector('#unreadDivider')
    && !!box.querySelector(':scope > .chat-meta-bar');
  const existingCards = canPatch ? box.querySelectorAll(':scope > .msg-card[data-msig]') : [];
  let prefixLen = 0;
  if (canPatch && existingCards.length > 0) {
    const maxP = Math.min(msgs.length, _txPatchState.sigs.length, existingCards.length);
    while (prefixLen < maxP && _txPatchState.sigs[prefixLen] === curMsgSigs[prefixLen]) {
      prefixLen++;
    }
  }
  if (prefixLen > 0) {
    msgCopyStore.length = _txPatchState.msgEnds[prefixLen - 1] || 0;
    codeCopyStore.length = _txPatchState.codeEnds[prefixLen - 1] || 0;
  } else {
    msgCopyStore = []; codeCopyStore = [];
  }
  const nextSigs = prefixLen > 0 ? _txPatchState.sigs.slice(0, prefixLen) : [];
  const nextMsgEnds = prefixLen > 0 ? _txPatchState.msgEnds.slice(0, prefixLen) : [];
  const nextCodeEnds = prefixLen > 0 ? _txPatchState.codeEnds.slice(0, prefixLen) : [];

  const metaParts = [`${data.message_count||msgs.length} 条`];
  if (meta.model) metaParts.push(esc(meta.model));
  const rawMetaModel = String(meta.model || '');
  const metaModelParts = rawMetaModel.split(' · ');
  setModelButtonLabel(data.tool || p.tool, metaModelParts[0] || '', metaModelParts[1] || '');
  if (tok && (tok.input || tok.output)) {
    metaParts.push(`${fmtTok(tok.input)} / ${fmtTok(tok.output)} tok`);
  }
  const metaInnerHtml = metaParts.join('<span class="meta-sep">·</span>');
  const hdr = `<div class="chat-meta-bar"><div class="meta-line">${metaInnerHtml}</div><button class="meta-link" onclick="switchTab('tail')">终端</button></div>`;
  const cardsArr = [];
  for (let idx = prefixLen; idx < msgs.length; idx++) {
    const m = msgs[idx];
    const isUser = m.role === 'user';
    const mid = msgCopyStore.length; msgCopyStore.push(m.text || '');
    const ts = m.ts ? new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    let toolHtml = '';
    if (m.tools && m.tools.length) {
      const tcnt = m.tool_count || m.tools.length;
      const tfKey = `${m.ts || idx}|${tcnt}|${String(m.tools[0] || '').slice(0, 40)}`;
      const tfOpen = expandedToolFolds.has(tfKey) ? ' open' : '';
      toolHtml = `<details class="tool-fold" data-tf-key="${esc(tfKey)}" ontoggle="onToolFoldToggle(this)"${tfOpen}><summary>已调用 ${tcnt} 个工具</summary><div class="tool-list">${m.tools.map(t => `<div title="${esc(t)}">${esc(t)}</div>`).join('')}</div></details>`;
    }
    const longUser = isUser && (typeof isLongUserMessage === 'function' ? isLongUserMessage(m.text || '') : (m.text || '').length > 260);
    const rawText = m.text || '';
    const lineCount = rawText ? rawText.split('\n').length : 0;
    // Auto-folding of agent/assistant replies is disabled so long responses always display in full.
    const longAsst = false;
    const bodyHtml = rawText ? renderMarkdownRich(rawText, true, p) : '';
    let ufKey = '';
    if (longUser) {
      ufKey = `${m.ts || idx}|${rawText.length}|${rawText.slice(0, 40)}`;
    }
    let wrappedBody = '';
    if (longUser) {
      wrappedBody = buildUserFoldHtml(rawText, ufKey, `um_${idx}`, expandedUserFolds, false);
    } else if (longAsst) {
      const afKey = `${m.ts || idx}|${rawText.length}|${rawText.slice(0, 32)}`;
      const afOpen = expandedAsstFolds.has(afKey) || idx === msgs.length - 1;
      let aPrev = rawText.split('\n').slice(0, 36).join('\n').slice(0, 1400);
      if (((aPrev.match(/```/g) || []).length) % 2 === 1) aPrev += '\n```';
      else aPrev += '\n\n…';
      wrappedBody = `<div class="asst-fold-bar"><span>长回复（${rawText.length} 字 · ${lineCount} 行）</span><button type="button" class="user-fold-btn" style="margin:0" onclick="toggleAsstFold('${esc(afKey)}',${idx},this)">${afOpen ? '收起' : '展开全文'}</button></div>`
        + `<div id="am_s_${idx}" class="md-view"${afOpen ? ' style="display:none"' : ''}>${renderMarkdownRich(aPrev, true)}</div>`
        + `<div id="am_f_${idx}" class="md-view"${afOpen ? '' : ' style="display:none"'}>${bodyHtml}</div>`;
    } else {
      wrappedBody = bodyHtml ? `<div class="md-view">${bodyHtml}</div>` : '';
    }
    let quoteJumpHtml = '';
    if (isUser && rawText) {
      const qm = rawText.match(/^>\s+(.{6,120})/m);
      if (qm) {
        const qSafe = esc(qm[1].replace(/['"\\`\r\n]/g, ' ').trim());
        quoteJumpHtml = `<button type="button" class="quote-jump-btn" onclick="jumpToQuotedSource('${qSafe}')" title="跳转回被引用的原回复">↗ 定位原文</button>`;
      }
    }
    const favActive = isBookmarked(p.remote_key, rawText);
    const favBtn = rawText ? `<button class="msg-copy msg-fav${favActive?' active':''}" onclick="toggleMsgBookmark(${mid},'${esc(m.role)}','${esc(m.ts||'')}',this)" title="${favActive?'取消收藏':'收藏此条消息'}">${favActive?'★ 已收藏':'☆ 收藏'}</button>` : '';
    const footHtml = rawText ? `<div class="msg-foot">${ts ? `<span>${esc(ts)}</span>` : ''}${quoteJumpHtml}${favBtn}<button class="msg-copy" onclick="copyText(msgCopyStore[${mid}],'已复制')">复制</button></div>` : '';
    const msgIdAttr = isUser ? ` id="umsg_${idx}" data-msg-idx="${idx}"` : '';
    let userImgsHtml = '';
    if (isUser && m.text) {
      const seenImgs = new Set();
      const imgRe = /(?:\/[^\s'"]+\/)?(img_[0-9]+_[0-9a-f]{8,16}\.(?:png|jpg|webp|gif))/gi;
      let im;
      const thumbs = [];
      while ((im = imgRe.exec(m.text)) !== null) {
        const fn = im[1];
        if (seenImgs.has(fn)) continue;
        seenImgs.add(fn);
        const fullP = im[0];
        const mime = fn.endsWith('.jpg') ? 'image/jpeg' : (fn.endsWith('.webp') ? 'image/webp' : (fn.endsWith('.gif') ? 'image/gif' : 'image/png'));
        thumbs.push(`<img class="msg-img-thumb" src="/api/uploads/${esc(fn)}" alt="${esc(fn)}" loading="lazy" onclick="openImgLightbox('/api/uploads/${esc(fn)}','${esc(fn)}','${esc(fullP)}','${mime}')" onerror="this.style.display='none'">`);
      }
      if (thumbs.length) userImgsHtml = `<div class="msg-imgs-row">${thumbs.join('')}</div>`;
    }
    const dividerHtml = (isNew && unreadIdx > 0 && unreadIdx < msgs.length && idx === unreadIdx)
      ? `<div class="unread-divider" id="unreadDivider"><span>以下为 ${unreadCnt} 条新消息</span></div>`
      : '';
    const _mSig = curMsgSigs[idx];
    const roleHdr = !isUser
      ? `<div class="msg-role-hdr"><span class="msg-role-dot"></span><span class="msg-role-name">${esc(String(data.tool || p.tool || 'AI').toUpperCase())}</span>${ts ? `<span class="msg-role-ts">${esc(ts)}</span>` : ''}</div>`
      : '';
    cardsArr.push(`${dividerHtml}<div${msgIdAttr} data-msig="${esc(_mSig)}" class="msg-card${isUser?' user':''}">${roleHdr}${toolHtml}${userImgsHtml}${wrappedBody}${footHtml}</div>`);
    nextSigs.push(_mSig);
    nextMsgEnds.push(msgCopyStore.length);
    nextCodeEnds.push(codeCopyStore.length);
  }
  const cards = cardsArr.join('');
  _txPatchState = { key, sigs: nextSigs, msgEnds: nextMsgEnds, codeEnds: nextCodeEnds };

  let optHtml = '';
  if (optActive) {
    const isOptErr = optimisticMsg.state === 'error';
    const optImgs = Array.isArray(optimisticMsg.images) && optimisticMsg.images.length
      ? `<div class="msg-imgs-row">${optimisticMsg.images.map(im => `<img class="msg-img-thumb" src="${esc(im.url)}" alt="${esc(im.name||'image')}" onclick="openImgLightbox('${esc(im.url)}','${esc(im.name||'image')}','${esc(im.path||'')}','${esc(im.mime||'image/png')}')">`).join('')}</div>`
      : '';
    const optBody = (typeof isLongUserMessage === 'function' && isLongUserMessage(optimisticMsg.text))
      ? buildUserFoldHtml(optimisticMsg.text, `opt|${optimisticMsg.ts}`, `um_opt_${optimisticMsg.ts}`, expandedUserFolds, false)
      : `<div class="md-view">${renderMarkdownRich(optimisticMsg.text, true)}</div>`;
    optHtml = isOptErr
      ? `<div class="msg-card user optimistic is-err">${optImgs}${optBody}<div class="msg-opt-row"><span class="msg-opt-tag">发送失败：${esc(optimisticMsg.errMsg || '请检查网络或会话状态')}</span><button type="button" class="btn btn-sm" onclick="retryOptimisticSend()">重试</button><button type="button" class="btn btn-sm btn-ghost" onclick="dismissOptimisticMsg()">忽略</button></div></div>`
      : `<div class="msg-card user optimistic">${optImgs}${optBody}<div class="msg-opt-tag">${esc(optimisticMsg.state || '已发送，等待响应…')}</div></div>`;
  }

  let actHtml = '';
  const isActuallyRunning = p.status === 'running' || p.status === 'waiting_input' || optActive;
  const rawStatusLine = (ls && ls.status_line) ? ls.status_line : '';
  const statusLine = /press\s+up\s+to\s+edit\s+queued|queued\s+messages?/i.test(rawStatusLine)
    ? (optActive ? `排队中 · ${String(optimisticMsg.text || '').replace(/\s+/g, ' ').trim().slice(0, 64)}` : '有排队消息等待处理（终端按 ↑ 可编辑）')
    : rawStatusLine;
  const previewLines = (ls && Array.isArray(ls.live_preview)) ? ls.live_preview : [];
  const thinkingTxt = (isActuallyRunning && act && act.thinking) ? act.thinking : '';
  if (isActuallyRunning || (act && act.tool_count > 0) || statusLine) {
    const tc = (act && act.tool_count) || 0;
    const cur = (act && act.current_tool) || '';
    const recent = (act && act.recent_tools) || [];
    const elapsed = isActuallyRunning ? fmtElapsedIso(act && act.started_at, p.status_since) : '';
    const title = isActuallyRunning
      ? (p.status === 'waiting_input' ? '等待确认' : (tc > 0 ? `正在执行 · ${tc} 步` : '等待响应…'))
      : (p.status === 'done' ? `近期工具 · ${tc} 步` : `上次停在 · ${tc} 步`);
    const dotCls = p.status === 'waiting_input' ? 'dot waiting_input' : (isActuallyRunning ? 'dot running' : 'dot idle');
    const primaryDetail = statusLine || cur;
    const curHtml = primaryDetail ? `<span class="activity-cur" title="${esc(primaryDetail)}">${esc(primaryDetail)}</span>` : '';
    const elHtml = elapsed ? `<span class="activity-elapsed">${esc(elapsed)}</span>` : '';
    const thinkHtml = thinkingTxt ? `<div class="activity-thinking">${esc(thinkingTxt)}</div>` : '';
    const prevHtml = (isActuallyRunning && previewLines.length)
      ? `<div class="activity-preview">${previewLines.map(ln => `<div title="${esc(ln)}">${esc(ln)}</div>`).join('')}</div>`
      : '';
    if (recent.length) {
      actHtml = `<details class="activity-line"${actDetailsOpen?' open':''}><summary class="activity-summary"><span class="${dotCls}"></span><span>${esc(title)}</span>${curHtml}${elHtml}</summary>${thinkHtml}${prevHtml}<div class="tool-list">${recent.map(t => `<div title="${esc(t)}">${esc(t)}</div>`).join('')}</div></details>`;
    } else if (isActuallyRunning || statusLine) {
      actHtml = `<div class="activity-line"><div class="activity-summary" style="cursor:default"><span class="${dotCls}"></span><span>${esc(title)}</span>${curHtml}${elHtml}</div>${thinkHtml}${prevHtml}</div>`;
    }
  }

  let qHtml = '';
  if (qItems.length) {
    qHtml = qItems.map(it => `<div class="queue-inline-card">
      <div class="queue-inline-head">
        <span>暂存 #${it.id}</span>
        <span>
          <button class="queue-inline-act" onclick="openEditQueueModal(${it.id})">编辑</button>
          <button class="queue-inline-act" onclick="sendQueueNow(${it.id})">立即发送</button>
          <button class="queue-inline-act danger" onclick="dropQueue(${it.id})">取消</button>
        </span>
      </div>
      <div class="queue-inline-text">${esc(it.text)}</div>
    </div>`).join('');
  }

  box.setAttribute('data-tool', String(data.tool || p.tool || 'agy').toLowerCase());
  if (prefixLen > 0) {
    const ml = box.querySelector(':scope > .chat-meta-bar .meta-line');
    if (ml && ml.innerHTML !== metaInnerHtml) ml.innerHTML = metaInnerHtml;
    const anchorNode = existingCards[prefixLen - 1];
    while (anchorNode && anchorNode.nextSibling) {
      box.removeChild(anchorNode.nextSibling);
    }
    const tailHtml = cards + optHtml + actHtml + qHtml;
    if (tailHtml) {
      const tpl = document.createElement('template');
      tpl.innerHTML = tailHtml;
      box.appendChild(tpl.content);
    }
  } else {
    box.innerHTML = hdr + cards + optHtml + actHtml + qHtml;
  }
  lastTranscriptKey = key; lastTranscriptSig = sig;
  if (typeof renderRightOverview === 'function') renderRightOverview();
  if (pendingJumpIdx !== null) {
    const targetIdx = pendingJumpIdx;
    pendingJumpIdx = null;
    pendingReadState = null;
    forceTranscriptBottom = false;
    if (typeof cancelViewerScrollSettle === 'function') cancelViewerScrollSettle();
    requestAnimationFrame(() => scrollToPromptNode(targetIdx));
  } else if (isNew && unreadIdx > 0 && unreadIdx < msgs.length) {
    const divEl = document.getElementById('unreadDivider');
    pendingReadAnchor = 0;
    pendingReadState = null;
    forceTranscriptBottom = false;
    _suppressAutoReadUntil = Date.now() + 800;
    if (divEl && typeof scrollViewerToElSettled === 'function') scrollViewerToElSettled(v, 'unreadDivider', key);
    else if (divEl) requestAnimationFrame(() => divEl.scrollIntoView({ block: 'start' }));
    else if (typeof scrollViewerToBottomSettled === 'function') scrollViewerToBottomSettled(v, key);
    else v.scrollTop = v.scrollHeight;
  } else if (isNew || forceTranscriptBottom || (optActive && optimisticMsg.ts !== window._lastScrolledOptTs) || (document.getElementById('autoScroll').checked && wasNearBottom)) {
    if (optActive) window._lastScrolledOptTs = optimisticMsg.ts;
    pendingReadAnchor = 0;
    pendingReadState = null;
    forceTranscriptBottom = false;
    if (typeof scrollViewerToBottomSettled === 'function') scrollViewerToBottomSettled(v, key);
    else v.scrollTop = v.scrollHeight;
    markCurrentTranscriptRead();
  } else if (anchorSig) {
    let restored = false;
    const _afterCards = box.querySelectorAll(':scope > .msg-card[data-msig]');
    for (let _ai = 0; _ai < _afterCards.length; _ai++) {
      if ((_afterCards[_ai].getAttribute('data-msig') || '') === anchorSig) {
        v.scrollTop = Math.max(0, _afterCards[_ai].offsetTop - anchorDelta);
        restored = true;
        break;
      }
    }
    if (!restored) v.scrollTop = prevScrollTop;
  } else {
    v.scrollTop = prevScrollTop;
  }
  updateJumpPill();
  syncActivePromptOnScroll();
}

function togglePromptsPanel() {
  if (rightPanelOpen && rightPanelTab === 'prompts') closeRightPanel();
  else openRightPanel('prompts');
}
function renderPromptOutline(fromSearch) {
  const list = document.getElementById('promptList');
  const cnt = document.getElementById('promptCount');
  if (!list || !cnt) return;
  const p = currentPane();
  if (!p) {
    cnt.textContent = '0';
    list.innerHTML = '<div class="aside-prompts-empty">请选择一个会话以查看提问记录</div>';
    return;
  }
  const qEl = document.getElementById('promptSearchInput');
  const q = qEl ? qEl.value.trim().toLowerCase() : '';
  const visible = q ? lastTranscriptPrompts.filter(x => (x.text || '').toLowerCase().includes(q)) : lastTranscriptPrompts;
  cnt.textContent = q ? `${visible.length}/${lastTranscriptPrompts.length}` : String(lastTranscriptPrompts.length);
  const sig = `${p.remote_key}|${q}|${visible.map(x => `${x.idx}:${x.text.length}:${x.text.slice(0,16)}`).join('|')}`;
  if (!fromSearch && sig === lastPromptsSig) { renderPromptOutlineActive(); return; }
  lastPromptsSig = sig;
  if (!visible.length) {
    list.innerHTML = `<div class="aside-prompts-empty">${q ? '无匹配的历史输入' : '暂无提问记录'}</div>`;
    return;
  }
  list.innerHTML = visible.map(it => {
    const preview = it.text.replace(/\s+/g, ' ').trim();
    const ts = it.ts ? new Date(it.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    const act = it.idx === activePromptIdx ? ' active' : '';
    return `<button class="prompt-item${act}" data-prompt-idx="${it.idx}" onclick="jumpToPrompt(${it.idx})" title="${esc(it.text.slice(0, 600))}"><span class="prompt-idx">#${it.num}</span><span class="prompt-body"><span class="prompt-text">${esc(preview)}</span>${ts ? `<span class="prompt-time">${esc(ts)}</span>` : ''}</span></button>`;
  }).join('');
}
function renderPromptOutlineActive() {
  const list = document.getElementById('promptList');
  if (!list) return;
  list.querySelectorAll('.prompt-item').forEach(el => {
    el.classList.toggle('active', Number(el.dataset.promptIdx) === activePromptIdx);
  });
}
function jumpToPrompt(idx) {
  const p = currentPane(); if (!p) return;
  activePromptIdx = idx;
  forceTailBottom = false;
  forceTranscriptBottom = false;
  renderPromptOutlineActive();
  if (window.innerWidth <= 860) {
    if (rightPanelOpen) closeRightPanel();
    document.body.classList.add('mobile-detail');
  }
  if (activeTab !== 'transcript') {
    pendingJumpIdx = idx;
    switchTab('transcript');
    if (document.getElementById('umsg_' + idx)) {
      pendingJumpIdx = null;
      requestAnimationFrame(() => scrollToPromptNode(idx));
    }
    return;
  }
  scrollToPromptNode(idx);
}
function scrollToPromptNode(idx) {
  const el = document.getElementById('umsg_' + idx);
  if (!el) return;
  forceTailBottom = false;
  forceTranscriptBottom = false;
  activePromptIdx = idx;
  renderPromptOutlineActive();
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.classList.remove('jump-flash');
  void el.offsetWidth;
  el.classList.add('jump-flash');
  setTimeout(updateJumpPill, 220);
}
let _promptSyncRaf = 0;
function syncActivePromptOnScroll() {
  if (activeTab !== 'transcript' || !lastTranscriptPrompts.length) return;
  if (_promptSyncRaf) return;
  _promptSyncRaf = requestAnimationFrame(() => {
    _promptSyncRaf = 0;
    const v = document.getElementById('viewerArea');
    if (!v) return;
    const vTop = v.getBoundingClientRect().top + 52;
    let bestIdx = lastTranscriptPrompts[lastTranscriptPrompts.length - 1].idx;
    for (let i = lastTranscriptPrompts.length - 1; i >= 0; i--) {
      const it = lastTranscriptPrompts[i];
      const el = document.getElementById('umsg_' + it.idx);
      if (!el) continue;
      if (el.getBoundingClientRect().top <= vTop) bestIdx = it.idx;
    }
    if (bestIdx !== activePromptIdx) {
      activePromptIdx = bestIdx;
      renderPromptOutlineActive();
    }
  });
}
const expandedUserFolds = new Set();
const expandedToolFolds = new Set();
function onToolFoldToggle(el) {
  if (!el) return;
  const tk = el.getAttribute('data-tf-key') || '';
  if (!tk) return;
  if (el.open) expandedToolFolds.add(tk);
  else expandedToolFolds.delete(tk);
}
function toggleUserFold(idx, btn) {
  const s = document.getElementById('um_s_'+idx), f = document.getElementById('um_f_'+idx);
  if (!s || !f || !btn) return;
  const open = f.style.display === 'none';
  s.style.display = open ? 'none' : 'block'; f.style.display = open ? 'block' : 'none';
  btn.textContent = open ? '收起' : '展开';
  const uk = btn.getAttribute('data-uf-key') || '';
  if (uk) {
    if (open) expandedUserFolds.add(uk);
    else expandedUserFolds.delete(uk);
  }
}

let lastGitDiffText = '';
let activeDiffMode = 'work';
let activeDiffCommit = '';
function copyLastGitDiff() {
  if (!lastGitDiffText) { toast('暂无 Diff 可复制', true); return; }
  copyText(lastGitDiffText, '已复制 Diff');
}
function _diffEscapeJsArg(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
function _renderDiffBlocksHtml(rawDiff) {
  const sections = String(rawDiff || '').split(/(?=^diff --git )/m).filter(s => s.trim());
  if (!sections.length) return '';
  return sections.map(sec => {
    const lines = sec.split('\n');
    const hdrLine = lines[0] || '';
    const fm = hdrLine.match(/^diff --git a\/(.+?) b\/(.+)$/);
    const fname = fm ? fm[2] : hdrLine.replace(/^diff --git\s*/, '').slice(0, 80);
    let addN = 0, delN = 0;
    const bodyHtml = lines.map(ln => {
      let cls = 'dl';
      if (ln.startsWith('diff --git') || ln.startsWith('index ') || ln.startsWith('--- ') || ln.startsWith('+++ ') || ln.startsWith('new file') || ln.startsWith('deleted file')) cls += ' dl-hdr';
      else if (ln.startsWith('@@')) cls += ' dl-hunk';
      else if (ln.startsWith('+')) { cls += ' dl-add'; addN++; }
      else if (ln.startsWith('-')) { cls += ' dl-del'; delN++; }
      return `<span class="${cls}">${esc(ln)}</span>`;
    }).join('');
    const openBtn = fm ? `<button type="button" class="btn btn-sm" style="height:22px;padding:0 7px;font-size:10.5px" onclick="openWorkspaceFile('${esc(_diffEscapeJsArg(fname))}')">阅读</button>` : '';
    return `<div class="diff-file-blk">
      <div class="diff-file-hdr">
        <span>${esc(fname || 'diff')}</span>
        <span class="row" style="gap:6px"><span class="diff-num"><span class="p">+${addN}</span> <span class="m">-${delN}</span></span>${openBtn}</span>
      </div>
      <div class="diff-code">${bodyHtml}</div>
    </div>`;
  }).join('');
}
function _renderDiffFileRow(f) {
  const isAct = f.path === activeDiffFile;
  const stCode = String(f.status || 'M').replace(/[^A-Z?]/gi, '').slice(0, 1) || 'M';
  const lbl = f.label || f.status || '改动';
  const numHtml = f.group === 'untracked'
    ? (f.is_artifact ? '<span style="font-size:10px;color:var(--muted)">产物</span>' : '')
    : (f.binary ? '<span style="font-size:10px;color:var(--muted)">bin</span>' : `<span class="diff-num"><span class="p">+${Number(f.add) || 0}</span> <span class="m">-${Number(f.del) || 0}</span></span>`);
  const safePath = esc(_diffEscapeJsArg(f.path));
  const shortName = String(f.path || '');
  return `<div class="diff-row${isAct ? ' active' : ''}" onclick="fetchGitDiff('${safePath}')" title="${esc(f.path)}">
    <span class="row" style="gap:5px;min-width:0;flex:1"><span class="diff-st-tag st-${esc(stCode)}">${esc(lbl)}</span><span class="diff-row-name">${esc(shortName)}</span></span>
    ${numHtml}
  </div>`;
}
function _renderDiffCommitsHtml(commits, maxShow) {
  const list = (Array.isArray(commits) ? commits : []).slice(0, maxShow || 15);
  if (!list.length) return '<div class="empty" style="padding:18px">暂无提交记录</div>';
  return `<div class="diff-commit-list">` + list.map(c => {
    const sh = esc(_diffEscapeJsArg(c.hash || c.short_hash));
    return `<button type="button" class="diff-commit-item" onclick="switchGitDiffMode('commit','${sh}')">
      <span class="row" style="gap:8px;min-width:0;flex:1">
        <span class="diff-sha">${esc(c.short_hash || '')}</span>
        <span style="font-size:12px;color:var(--heading);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.subject || '(无标题)')}</span>
      </span>
      <span style="font-size:11px;color:var(--muted);flex:0 0 auto">${esc(c.author || '')} · ${esc(c.rel_time || '')}</span>
    </button>`;
  }).join('') + `</div>`;
}
function switchGitDiffMode(mode, commitSha) {
  activeDiffMode = mode || 'work';
  activeDiffCommit = (mode === 'commit') ? String(commitSha || '') : '';
  activeDiffFile = '';
  fetchGitDiff('');
}
async function fetchGitDiff(filePath) {
  const p = currentPane(); if (!p) return;
  if (typeof filePath === 'string') activeDiffFile = filePath;
  const box = document.getElementById('gitDiffBox');
  if (!box.innerHTML.trim()) box.innerHTML = '<div style="color:var(--muted);padding:12px">检查 Git 变更与提交历史中...</div>';
  const qs = new URLSearchParams({
    node: p.node_id || 'local',
    target: p.pane_id || '',
    cwd: p.cwd || '',
    file: activeDiffFile || '',
    mode: activeDiffMode || 'work',
    commit: activeDiffCommit || '',
  });
  const data = await apiGet('/api/git_diff?' + qs.toString());
  if (!data || !data.ok) { box.innerHTML = `<div class="empty">${esc((data && data.error) || '读取失败')}</div>`; return; }
  if (!data.is_git) { lastGitDiffText = ''; box.innerHTML = `<div class="empty">${esc(data.message || '非 Git 仓库')}</div>`; return; }

  const files = Array.isArray(data.files) ? data.files : [];
  const counts = data.counts || { staged: 0, unstaged: 0, untracked: 0, tracked: 0, total: files.length, add: 0, del: 0 };
  const recent = Array.isArray(data.recent_commits) ? data.recent_commits : [];
  const mode = data.mode || activeDiffMode || 'work';
  lastGitDiffText = data.diff || '';
  const syncPill = data.has_upstream
    ? ((data.ahead || data.behind)
      ? `<span class="diff-stat-pill" title="领先/落后远端提交">↑${Number(data.ahead) || 0} ↓${Number(data.behind) || 0}</span>`
      : `<span class="diff-stat-pill" style="color:var(--done)">已同步远端</span>`)
    : '';
  const workBadge = counts.tracked > 0 ? counts.tracked : (counts.untracked > 0 ? `${counts.untracked}未追踪` : '干净');
  let html = `<div class="diff-hdr-bar">
    <div class="row" style="flex-wrap:wrap;gap:6px">
      <span class="tool-tag diff-branch-tag">${esc(data.repo_name || 'repo')} · ${esc(data.branch)}</span>
      ${syncPill}
      <div class="diff-mode-tabs">
        <button type="button" class="diff-mtab${mode === 'work' ? ' active' : ''}" onclick="switchGitDiffMode('work','')">工作区 (${esc(workBadge)})</button>
        <button type="button" class="diff-mtab${mode === 'last' ? ' active' : ''}" onclick="switchGitDiffMode('last','')">最近提交</button>
        <button type="button" class="diff-mtab${mode === 'history' || mode === 'commit' ? ' active' : ''}" onclick="switchGitDiffMode('history','')">提交历史</button>
      </div>
    </div>
    <div class="row" style="gap:5px">
      <button type="button" class="btn btn-sm" onclick="fetchGitDiff(activeDiffFile)">刷新</button>
      ${lastGitDiffText ? '<button type="button" class="btn btn-sm" onclick="copyLastGitDiff()">复制 Diff</button>' : ''}
    </div>
  </div>`;

  if (mode === 'history') {
    html += `<div class="info-sec"><h4>最近提交（点击任意一条查看完整改动）</h4>${_renderDiffCommitsHtml(recent, 15)}</div>`;
    box.innerHTML = html;
    return;
  }

  if (mode === 'last' || mode === 'commit') {
    const ac = data.active_commit || {};
    const cAdd = files.reduce((a, f) => a + (Number(f.add) || 0), 0);
    const cDel = files.reduce((a, f) => a + (Number(f.del) || 0), 0);
    html += `<div class="diff-banner" style="margin-bottom:10px;border-style:solid">
      <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div class="row" style="gap:7px;flex-wrap:wrap"><span class="diff-sha">${esc(ac.short_hash || '')}</span><b style="color:var(--heading)">${esc(ac.subject || '')}</b></div>
        <span class="row" style="gap:6px"><span class="diff-stat-pill"><span class="plus">+${cAdd}</span> / <span class="minus">-${cDel}</span></span><span style="font-size:11px;color:var(--muted)">${files.length} 个文件</span></span>
      </div>
      <div style="font-size:11px;color:var(--muted)">${esc(ac.author || '')} · ${esc(ac.rel_time || '')}${ac.body ? `<div style="margin-top:4px;white-space:pre-wrap;color:var(--text-soft)">${esc(ac.body)}</div>` : ''}</div>
    </div>`;
    html += `<div class="diff-layout">
      <div class="diff-side">
        <div class="diff-grp-hdr"><span>提交改动文件</span><span>${files.length}</span></div>
        <div class="diff-row${!activeDiffFile ? ' active' : ''}" onclick="fetchGitDiff('')"><span class="diff-row-name">全部文件</span><span class="diff-num"><span class="p">+${cAdd}</span> <span class="m">-${cDel}</span></span></div>
        ${files.map(_renderDiffFileRow).join('')}
      </div>
      <div class="diff-main">
        ${data.diff && data.diff.trim() ? _renderDiffBlocksHtml(data.diff) : '<div class="empty" style="padding:24px">无文本差异（可能是空提交或二进制文件）</div>'}
        ${data.truncated ? '<div style="color:var(--wait);font-size:12px">内容超过 60KB 已截断，可在左侧点选单个文件查看</div>' : ''}
      </div>
    </div>`;
    box.innerHTML = html;
    return;
  }

  // mode === 'work'
  const stagedFiles = files.filter(f => f.group === 'staged');
  const unstagedFiles = files.filter(f => f.group === 'unstaged');
  const untrackedCode = files.filter(f => f.group === 'untracked' && !f.is_artifact);
  const untrackedArt = files.filter(f => f.group === 'untracked' && f.is_artifact);
  let sideHtml = `<div class="diff-row${!activeDiffFile ? ' active' : ''}" onclick="fetchGitDiff('')"><span class="diff-row-name">全部已追踪改动</span><span class="diff-num"><span class="p">+${Number(counts.add) || 0}</span> <span class="m">-${Number(counts.del) || 0}</span></span></div>`;
  if (stagedFiles.length) sideHtml += `<div class="diff-grp-hdr"><span>已暂存 (Staged)</span><span>${stagedFiles.length}</span></div>${stagedFiles.map(_renderDiffFileRow).join('')}`;
  if (unstagedFiles.length) sideHtml += `<div class="diff-grp-hdr"><span>未暂存 (Unstaged)</span><span>${unstagedFiles.length}</span></div>${unstagedFiles.map(_renderDiffFileRow).join('')}`;
  if (untrackedCode.length) sideHtml += `<div class="diff-grp-hdr"><span>未追踪文件</span><span>${untrackedCode.length}</span></div>${untrackedCode.map(_renderDiffFileRow).join('')}`;
  if (untrackedArt.length) sideHtml += `<details style="margin-top:2px"><summary class="diff-grp-hdr" style="cursor:pointer;list-style:none"><span>▸ 未追踪构建产物</span><span>${untrackedArt.length}</span></summary>${untrackedArt.map(_renderDiffFileRow).join('')}</details>`;
  if (!files.length) sideHtml += '<div style="font-size:11.5px;color:var(--muted);padding:8px 4px">工作区没有任何改动</div>';

  let mainHtml = '';
  const up = data.untracked_preview;
  if (up && up.path) {
    const safeUp = esc(_diffEscapeJsArg(up.path));
    mainHtml += `<div class="diff-file-blk">
      <div class="diff-file-hdr">
        <span>未追踪文件预览：${esc(up.path)} (${Number(up.size) || 0} B)</span>
        <button type="button" class="btn btn-sm" style="height:22px;padding:0 7px;font-size:10.5px" onclick="openWorkspaceFile('${safeUp}')">在阅读区打开</button>
      </div>
      ${up.binary ? '<div style="padding:18px;color:var(--muted);font-size:12px">二进制文件，暂不直接预览正文。</div>' : `<pre class="diff-preview-pre">${esc(up.content || '(空文件)')}</pre>`}
      ${up.truncated ? '<div style="padding:6px 10px;color:var(--wait);font-size:11px;background:var(--panel2)">仅预览前 16 KB，可点击「在阅读区打开」查看完整内容</div>' : ''}
    </div>`;
  } else if (data.diff && data.diff.trim()) {
    mainHtml += _renderDiffBlocksHtml(data.diff);
    if (data.truncated) mainHtml += '<div style="color:var(--wait);font-size:12px">内容超过 60KB 已截断，请在左侧点选单个文件查看</div>';
  } else {
    const desc = counts.untracked > 0
      ? `当前无已追踪代码改动；检测到 <b>${counts.untracked}</b> 个未追踪文件${untrackedArt.length ? `（其中 ${untrackedArt.length} 个为构建产物，如 <code>dist/</code>）` : ''}。点击左侧文件名可预览内容。`
      : '当前工作区完全干净，所有代码改动均已提交。';
    mainHtml += `<div class="diff-banner">
      <div>${desc}</div>
      ${recent.length ? `<div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-sm btn-primary" onclick="switchGitDiffMode('last','')">查看最近提交 (${esc(recent[0].short_hash)})</button><button type="button" class="btn btn-sm" onclick="switchGitDiffMode('history','')">浏览全部提交历史</button></div>` : ''}
    </div>`;
    if (recent.length) {
      mainHtml += `<div style="margin-top:4px"><div class="diff-grp-hdr" style="margin-bottom:4px"><span>最近 5 次提交（点击直接看代码改动）</span></div>${_renderDiffCommitsHtml(recent, 5)}</div>`;
    }
  }

  html += `<div class="diff-layout"><div class="diff-side">${sideHtml}</div><div class="diff-main">${mainHtml}</div></div>`;
  box.innerHTML = html;
}

async function fetchEvents() {
  const p = currentPane();
  const q = p && p.node_id === 'local' ? '&pane_id=' + encodeURIComponent(p.pane_id) : '';
  const data = await apiGet('/api/events?limit=60' + q);
  if (!data || !data.ok) return;
  const items = data.events || [], sig = items.length ? `${p?p.remote_key:''}|${items[0].id}|${items.length}` : 'empty';
  if (sig === lastEventsSig) return; lastEventsSig = sig;
  document.getElementById('eventsBox').innerHTML = items.length ? items.map(e => `<div class="ev-item"><div class="ev-top"><span>[${esc(e.kind)}] ${esc(e.old_status)} → ${esc(e.new_status)} (${esc(e.source)})</span><span>${new Date((e.ts||0)*1000).toLocaleTimeString()}</span></div><div style="white-space:pre-wrap;color:var(--text-soft)">${esc((e.message||'').slice(0,400))}</div></div>`).join('') : '<div class="empty">暂无事件</div>';
}
const QUEUE_STATUS_LABEL = { pending: '排队中', sent: '已发送', failed: '失败', cancelled: '已取消' };
function setQueueScope(sc) {
  queueScope = sc === 'current' ? 'current' : 'all';
  renderQueueBox();
}
function renderQueueBox() {
  const box = document.getElementById('queueBox');
  if (!box) return;
  const p = currentPane();
  const visible = (queueScope === 'current' && p && p.node_id === 'local')
    ? queueItemsAll.filter(it => it.target === p.pane_id || it.target === p.session || it.session === p.session)
    : queueItemsAll;
  const pendCnt = visible.filter(it => it.status === 'pending').length;
  const histCnt = visible.length - pendCnt;
  const toolbar = `<div class="queue-toolbar">
    <div class="row" style="gap:6px">
      <button class="btn btn-sm${queueScope==='current'?' btn-active':''}" onclick="setQueueScope('current')">当前会话</button>
      <button class="btn btn-sm${queueScope==='all'?' btn-active':''}" onclick="setQueueScope('all')">全部会话</button>
      <span style="font-size:11.5px;color:var(--muted);margin-left:4px">排队 ${pendCnt} · 历史 ${histCnt}</span>
    </div>
    <button class="btn btn-sm" onclick="clearQueueHistory()" ${histCnt?'':'disabled'}>清空历史</button>
  </div>`;
  const body = visible.length ? visible.map(it => {
    const st = it.status || 'pending';
    const ts = it.sent_at || it.created_at;
    const acts = st === 'pending'
      ? `<span class="row" style="gap:4px"><button class="btn btn-sm" onclick="openEditQueueModal(${it.id})">编辑</button><button class="btn btn-sm" onclick="sendQueueNow(${it.id})">立即发送</button><button class="btn btn-sm btn-danger" onclick="dropQueue(${it.id})">取消</button></span>`
      : `<span style="font-size:11px;color:var(--muted)">${ts ? new Date(ts*1000).toLocaleTimeString() : ''}</span>`;
    const meta = [it.session || it.target, it.tool || '', it.source || ''].filter(Boolean).join(' · ');
    const note = (st !== 'pending' && it.result) ? `<div style="font-size:11px;color:var(--muted);margin-top:4px">${esc(it.result)}</div>` : '';
    return `<div class="ev-item">
      <div class="ev-top">
        <span class="row" style="gap:6px;flex-wrap:wrap"><span class="q-status ${esc(st)}">${QUEUE_STATUS_LABEL[st]||esc(st)}</span><span>#${it.id}</span><span>${esc(meta)}</span></span>
        ${acts}
      </div>
      <div style="white-space:pre-wrap;word-break:break-word;color:var(--text-soft)">${esc(it.text)}</div>
      ${note}
    </div>`;
  }).join('') : '<div class="empty" style="padding:28px">暂无队列记录</div>';
  setHtmlIfChanged(box, toolbar + body);
}
async function fetchQueue() {
  const data = await apiGet('/api/queue?status=all');
  if (!data || !data.ok) return;
  queueItemsAll = data.items || [];
  pendingQueueItems = queueItemsAll.filter(it => it.status === 'pending');
  document.getElementById('qCount').textContent = pendingQueueItems.length;
  updateComposerQueuePill();
  const qSig = queueItemsAll.map(it => `${it.id}:${it.status}:${(it.text||'').length}:${(it.text||'').slice(0,24)}`).join('|');
  renderQueueBox();
  if (qSig !== lastQueueSig) {
    lastQueueSig = qSig;
    if (selectedKey && activeTab === 'transcript') fetchTranscript(false);
  }
}
async function fetchSkillsForCurrent() {
  const p = currentPane(); if (!p) return;
  const t = ['claude','codex','agy','agent'].includes(p.tool) ? p.tool : '';
  if (!t) { skillCache = { commands:[], skills:[], tool:p.tool }; document.getElementById('skillBadgeCount').textContent='0'; document.getElementById('quickCmds').innerHTML=''; return; }
  const data = await apiGet(`/api/skills?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(t)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}`);
  if (!data || !data.ok || !data.data) return;
  skillCache = { tool: t, commands: data.data.commands || [], skills: data.data.skills || [] };
  document.getElementById('skillBadgeCount').textContent = String(skillCache.commands.length + skillCache.skills.length);
  const _hideQuick = new Set(['/model', '/effort', '/status', '/usage']);
  const quickList = skillCache.commands.filter(c => !_hideQuick.has(String(c.cmd || '').toLowerCase())).slice(0, 5);
  document.getElementById('quickCmds').innerHTML = quickList.map(c => `<button class="btn btn-sm" style="font-size:11px;font-family:ui-monospace,monospace" title="${esc(c.desc)}" onclick="insertCommand('${esc(c.cmd)} ')">${esc(c.cmd)}</button>`).join('');
}
async function fetchToolInfo() {
  const p = currentPane(); if (!p) return;
  const data = await apiGet(`/api/tool_info?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}`);
  if (!data || !data.ok || !data.data) return;
  toolInfoCache = data.data;
  document.getElementById('toolShortcuts').innerHTML = (toolInfoCache.shortcuts||[]).map(s => `<button class="kbtn tool" title="${esc(s.desc||'')}" onclick="sendKey('${esc(s.key)}')">${esc(s.label)}</button>`).join('');
  let h = '';
  if ((toolInfoCache.extra_launch_hints||[]).length) h += `<div class="info-sec"><h4>快捷启动命令</h4><div class="row" style="flex-wrap:wrap">` + toolInfoCache.extra_launch_hints.map(x => `<button class="btn" onclick="insertCommand('${esc(x.cmd)}')">${esc(x.label)}: <code>${esc(x.cmd)}</code></button>`).join('') + `</div></div>`;
  if ((toolInfoCache.plans||[]).length) h += `<div class="info-sec"><h4>Claude Plans (${toolInfoCache.plans.length}) — 点击预览</h4>` + toolInfoCache.plans.map(pl => `<div class="ev-item" style="cursor:pointer" onclick="openArtifact('claude_plan','${esc(pl.name)}','')"><div class="ev-top"><b style="color:var(--accent)">${esc(pl.name)}</b><span>预览</span></div><div style="color:var(--muted)">${esc(pl.preview)}</div></div>`).join('') + `</div>`;
  if ((toolInfoCache.subagents||[]).length) h += `<div class="info-sec"><h4>Claude 子 Agent (${toolInfoCache.subagents.length})</h4>` + toolInfoCache.subagents.map(sa => `<div class="ev-item"><div class="ev-top"><b>${esc(sa.id)}</b><span>${esc(sa.type)}</span></div><div style="color:var(--muted)">${esc(sa.project)}</div></div>`).join('') + `</div>`;
  if ((toolInfoCache.sessions||[]).length) h += `<div class="info-sec"><h4>Claude 会话 (${toolInfoCache.sessions.length})</h4>` + toolInfoCache.sessions.map(s => `<div class="ev-item"><div class="ev-top"><b>${esc(s.name)}</b><span>${esc(s.status)} · v${esc(s.version)}</span></div><div style="color:var(--muted)">${esc(s.cwd)}</div></div>`).join('') + `</div>`;
  if ((toolInfoCache.models||[]).length) h += `<div class="info-sec"><h4>Codex 可用模型</h4><div class="row" style="flex-wrap:wrap">` + toolInfoCache.models.map(m => `<span class="tool-tag" style="padding:3px 7px;font-size:11.5px;text-transform:none">${esc(m)}</span>`).join('') + `</div></div>`;
  if ((toolInfoCache.recent_prompts||[]).length) h += `<div class="info-sec"><h4>Codex 近期指令（点击填入）</h4>` + toolInfoCache.recent_prompts.map(rp => `<div class="ev-item" style="cursor:pointer" onclick="insertCommand('${esc(rp.text).replace(/'/g,'')}')">${esc(rp.text)}</div>`).join('') + `</div>`;
  if ((toolInfoCache.conversations||[]).length) h += `<div class="info-sec"><h4>agy 最近对话与 Artifacts <button type="button" class="btn btn-sm" style="margin-left:8px" onclick="openArtifactBrowser()">打开产物浏览器</button></h4>` + toolInfoCache.conversations.map(c => `<div class="ev-item"><div class="ev-top"><b>${esc(c.short_id)}${c.current?' <span class="art-badge cur">当前会话</span>':''}</b><span>${esc(c.id)}</span></div><div class="row" style="flex-wrap:wrap;gap:5px;margin-top:4px">${(c.artifacts||[]).length ? c.artifacts.map(a => `<button class="btn btn-sm" style="padding:2px 7px;font-size:11px" onclick="openArtifact('agy_artifact','${esc(a)}','${esc(c.id)}')">${esc(a)}</button>`).join('') : '<span style="color:var(--muted)">(无 .md 产物)</span>'}</div></div>`).join('') + `</div>`;
  document.getElementById('toolInfoBox').innerHTML = h || '<div class="empty">当前工具暂无额外元数据</div>';
  if (typeof renderRightOverview === 'function') renderRightOverview();
}

/* ---- Docked Right-Side Inspector & ChatGPT-Canvas Reading Pane ---- */
let rightPanelOpen = (function(){ try { return localStorage.getItem('aip_rp_open') === '1'; } catch (_) { return false; } })();
let rightPanelTab = 'overview';
let rightPanelWide = false;
let rpRawMode = false;
let rpCurrentContent = '', rpCurrentType = 'markdown', rpCurrentLang = 'text', rpCurrentTitle = '';

function _syncRightPanelClasses() {
  document.body.classList.toggle('right-open', rightPanelOpen);
  document.body.classList.toggle('rp-reader-mode', rightPanelOpen && rightPanelTab === 'reader');
  document.body.classList.toggle('rp-wide', rightPanelOpen && rightPanelWide);
  const btn = document.getElementById('rightPanelToggleBtn');
  if (btn) btn.classList.toggle('btn-active', rightPanelOpen);
  const tOv = document.getElementById('rpTabOverview');
  const tPr = document.getElementById('rpTabPrompts');
  const tMm = document.getElementById('rpTabMemory');
  const tRd = document.getElementById('rpTabReader');
  if (tOv) tOv.classList.toggle('active', rightPanelTab === 'overview');
  if (tPr) tPr.classList.toggle('active', rightPanelTab === 'prompts');
  if (tMm) tMm.classList.toggle('active', rightPanelTab === 'memory');
  if (tRd) tRd.classList.toggle('active', rightPanelTab === 'reader');
  const ovB = document.getElementById('rpOverviewBody');
  const prB = document.getElementById('rpPromptsBody');
  const mmB = document.getElementById('rpMemoryBody');
  const rdB = document.getElementById('rpReaderBody');
  if (ovB) ovB.style.display = rightPanelTab === 'overview' ? 'block' : 'none';
  if (prB) prB.style.display = rightPanelTab === 'prompts' ? 'flex' : 'none';
  if (mmB) mmB.style.display = rightPanelTab === 'memory' ? 'flex' : 'none';
  if (rdB) rdB.style.display = rightPanelTab === 'reader' ? 'flex' : 'none';
  const wb = document.getElementById('rpWideBtn');
  if (wb) wb.textContent = rightPanelWide ? '还原' : '加宽';
}
function openRightPanel(tab) {
  const wasOpen = rightPanelOpen;
  rightPanelOpen = true;
  if (tab === 'overview' || tab === 'prompts' || tab === 'memory' || tab === 'reader') rightPanelTab = tab;
  try { localStorage.setItem('aip_rp_open', '1'); } catch (_) {}
  _syncRightPanelClasses();
  if (!wasOpen && typeof mobPushLayer === 'function') mobPushLayer('reader');
  if (typeof syncMobNavUI === 'function') syncMobNavUI();
  if (rightPanelTab === 'overview') renderRightOverview();
  else if (rightPanelTab === 'prompts') renderPromptOutline();
  else if (rightPanelTab === 'memory' && typeof renderMemoryPanel === 'function') renderMemoryPanel();
}
function closeRightPanel() {
  if (kuEditorState.open && kuEditorState.dirty && !window.confirm('当前 ku-doc 有未保存的改动，确定收起面板吗？')) return;
  const wasOpen = rightPanelOpen;
  rightPanelOpen = false;
  try { localStorage.setItem('aip_rp_open', '0'); } catch (_) {}
  _syncRightPanelClasses();
  if (typeof syncMobNavUI === 'function') syncMobNavUI();
  if (wasOpen && typeof isMobileUI === 'function' && isMobileUI() && typeof _mobInPopstate !== 'undefined' && !_mobInPopstate && history.state && history.state.muxLayer === 'reader') {
    try { history.back(); } catch (_) {}
  }
}
function toggleRightPanel() {
  if (rightPanelOpen) closeRightPanel();
  else openRightPanel('overview');
}
function switchRightTab(tab) {
  rightPanelTab = (tab === 'reader' || tab === 'prompts' || tab === 'memory') ? tab : 'overview';
  _syncRightPanelClasses();
  if (rightPanelTab === 'overview') renderRightOverview();
  else if (rightPanelTab === 'prompts') renderPromptOutline();
  else if (rightPanelTab === 'memory' && typeof renderMemoryPanel === 'function') renderMemoryPanel();
}
function toggleRightWide() {
  rightPanelWide = !rightPanelWide;
  _syncRightPanelClasses();
}
function toggleRightReaderRaw() {
  if (typeof dvSwitchView === 'function' && typeof dvState !== 'undefined' && dvState.fileType === 'markdown') {
    dvSwitchView(dvState.view === 'raw' ? 'markdown' : 'raw');
    return;
  }
  rpRawMode = !rpRawMode;
  const ren = document.getElementById('rpRendered');
  const raw = document.getElementById('rpRaw');
  const btn = document.getElementById('rpRawBtn');
  if (ren) ren.style.display = rpRawMode ? 'none' : 'block';
  if (raw) raw.style.display = rpRawMode ? 'block' : 'none';
  if (btn) btn.textContent = rpRawMode ? '渲染' : '源码';
}
function copyRightReader() {
  if (rpCurrentContent) copyText(rpCurrentContent, '已复制文件内容');
}
let rpOpenTabs = [];
let rpActiveTabKey = '';
const _RP_MAX_TABS = 12;

function _rpTabBadge(tab) {
  if (tab.file_type === 'table' && tab.lang === 'ku-dst') return { tag: '表', cls: 'ft-xls' };
  if (tab.path && /^https?:\/\//i.test(tab.path)) return { tag: 'KU', cls: 'ft-ku' };
  if (tab.meta && Object.keys(tab.meta).length) return { tag: 'ART', cls: 'ft-md' };
  if (typeof _classifyFileRef === 'function') {
    const m = _classifyFileRef(tab.path || tab.title || '');
    return { tag: m.tag, cls: m.cls };
  }
  return { tag: 'DOC', cls: 'ft-md' };
}
function renderRightFileTabs() {
  const bar = document.getElementById('rpFileTabs');
  if (!bar) return;
  if (!rpOpenTabs.length) { bar.style.display = 'none'; bar.innerHTML = ''; return; }
  bar.style.display = 'flex';
  const curP = currentPane();
  const curRk = curP ? curP.remote_key : '';
  const tabsHtml = rpOpenTabs.map((t, i) => {
    const b = _rpTabBadge(t);
    const act = t.tabKey === rpActiveTabKey ? ' active' : '';
    const sessBadge = (t.ownerKey && curRk && t.ownerKey !== curRk && t.ownerSession) ? `<span class="rp-ftab-sess" title="来自会话 ${esc(t.ownerSession)}">${esc(t.ownerSession.slice(0, 10))}</span>` : '';
    return `<div class="rp-ftab${act}" title="${esc((t.ownerSession ? '[' + t.ownerSession + '] ' : '') + (t.path || t.title))}">
      <button type="button" class="rp-ftab-btn" onclick="activateRightFileTab(${i})"><span class="ft-badge ${b.cls}">${esc(b.tag)}</span>${sessBadge}<span class="rp-ftab-lbl">${esc(t.title)}</span></button>
      <button type="button" class="rp-ftab-x" onclick="closeRightFileTab(${i},event)" title="关闭此标签">×</button>
    </div>`;
  }).join('');
  const clr = rpOpenTabs.length >= 2 ? `<button type="button" class="rp-ftab-clr" onclick="clearRightFileTabs()" title="关闭全部文件标签">清空</button>` : '';
  bar.innerHTML = tabsHtml + clr;
  const actEl = bar.querySelector('.rp-ftab.active');
  if (actEl) { try { actEl.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) {} }
}
function _renderRightReaderBody(opts) {
  rpCurrentTitle = opts.title || '文档预览';
  rpCurrentContent = opts.content || '';
  rpCurrentType = opts.file_type || 'markdown';
  rpCurrentLang = opts.lang || 'text';
  rpRawMode = false;
  codeCopyStore = [];
  rpCurrentKuMeta = (opts.ku_meta && opts.ku_meta.doc_id) ? opts.ku_meta : null;
  const editBtn = document.getElementById('rpKuEditBtn');
  if (editBtn) editBtn.style.display = (rpCurrentKuMeta && rpCurrentKuMeta.editable !== false && rpCurrentType === 'markdown') ? 'inline-flex' : 'none';
  if (kuEditorState.open) _hideKuEditorUI();
  const tEl = document.getElementById('rpReaderTitle');
  const pEl = document.getElementById('rpReaderPath');
  const mEl = document.getElementById('rpMetaBar');
  const renEl = document.getElementById('rpRendered');
  const rawEl = document.getElementById('rpRaw');
  const rawBtn = document.getElementById('rpRawBtn');
  if (tEl) tEl.textContent = rpCurrentTitle + (opts.truncated ? ' (已截断)' : '');
  if (pEl) {
    if (opts.path) { pEl.style.display = 'block'; pEl.textContent = opts.path; }
    else pEl.style.display = 'none';
  }
  if (mEl) {
    const m = opts.meta || {};
    const tags = [];
    if (m.request_feedback) tags.push('<span class="art-badge fb">待确认</span>');
    if (m.user_facing) tags.push('<span class="art-badge">用户可见</span>');
    if (opts.size) tags.push(`<span class="art-badge">${esc(fmtBytes(opts.size))}</span>`);
    if (m.summary || tags.length) {
      mEl.style.display = 'block';
      mEl.innerHTML = `${tags.length ? `<div class="row" style="gap:5px;margin-bottom:${m.summary?'4px':'0'}">${tags.join('')}</div>` : ''}${m.summary ? `<div>${esc(m.summary)}</div>` : ''}`;
    } else mEl.style.display = 'none';
  }
  if (rawEl) { rawEl.textContent = rpCurrentContent; rawEl.style.display = 'none'; }
  if (rawBtn) rawBtn.style.display = 'none';
  if (typeof mountDataViewer === 'function') {
    mountDataViewer(opts);
    if (opts.savedView && typeof dvSwitchView === 'function') dvSwitchView(opts.savedView);
  } else if (renEl) {
    if (rpCurrentType === 'markdown') {
      renEl.innerHTML = renderMarkdownRich(rpCurrentContent, true);
    } else if (rpCurrentType === 'json' || rpCurrentType === 'code') {
      renEl.innerHTML = `<div class="code-block"><div class="code-hdr"><span>${esc(rpCurrentLang || rpCurrentType)}</span><span class="code-hdr-acts"><button type="button" class="code-copy code-wrap-btn" onclick="toggleCodeBlockWrap(this)" title="切换软换行">换行</button><button class="code-copy" onclick="copyRightReader()">复制</button></span></div><pre>${highlightCode(rpCurrentContent, rpCurrentLang)}</pre></div>`;
    } else {
      renEl.innerHTML = `<pre class="term wrap">${esc(rpCurrentContent)}</pre>`;
    }
    renEl.style.display = 'block';
  }
  openRightPanel('reader');
}
function _showInRightReader(opts) {
  const tabKey = opts.tabKey || `${opts.file_type || 'doc'}|${opts.path || opts.title || ''}`;
  const entry = {
    tabKey,
    title: opts.title || '文档预览',
    path: opts.path || '',
    content: opts.content || '',
    file_type: opts.file_type || 'markdown',
    lang: opts.lang || 'text',
    size: opts.size || 0,
    truncated: !!opts.truncated,
    meta: opts.meta || {},
    table: opts.table || null,
    json_meta: opts.json_meta || null,
    jsonl_items: opts.jsonl_items || null,
    image_url: opts.image_url || '',
    mime: opts.mime || '',
    lineStart: Number(opts.lineStart) || 0,
    lineEnd: Number(opts.lineEnd) || 0,
    savedView: opts.savedView || '',
    ownerKey: (currentPane() && currentPane().remote_key) || '',
    ownerSession: (currentPane() && currentPane().session) || '',
    ku_meta: opts.ku_meta || null,
  };
  const exIdx = rpOpenTabs.findIndex(x => x.tabKey === tabKey);
  if (exIdx >= 0) {
    rpOpenTabs[exIdx] = Object.assign({}, rpOpenTabs[exIdx], entry);
  } else {
    if (rpOpenTabs.length >= _RP_MAX_TABS) rpOpenTabs.shift();
    rpOpenTabs.push(entry);
  }
  rpActiveTabKey = tabKey;
  renderRightFileTabs();
  _renderRightReaderBody(entry);
}
function activateRightFileTab(idx) {
  if (kuEditorState.open && kuEditorState.dirty && !window.confirm('当前 ku-doc 有未保存改动，确定切换文档标签吗？')) return;
  const tab = rpOpenTabs[idx];
  if (!tab) return;
  rpActiveTabKey = tab.tabKey;
  renderRightFileTabs();
  _renderRightReaderBody(tab);
}
function closeRightFileTab(idx, ev) {
  if (ev) ev.stopPropagation();
  const rem = rpOpenTabs[idx];
  if (!rem) return;
  const wasActive = rem.tabKey === rpActiveTabKey;
  rpOpenTabs.splice(idx, 1);
  if (!rpOpenTabs.length) {
    rpActiveTabKey = '';
    renderRightFileTabs();
    switchRightTab('overview');
    return;
  }
  if (wasActive) {
    const nextIdx = Math.min(idx, rpOpenTabs.length - 1);
    activateRightFileTab(nextIdx);
  } else {
    renderRightFileTabs();
  }
}
function clearRightFileTabs() {
  rpOpenTabs = [];
  rpActiveTabKey = '';
  renderRightFileTabs();
  switchRightTab('overview');
}
function syncActiveRightTabView(viewId) {
  if (!rpActiveTabKey) return;
  const t = rpOpenTabs.find(x => x.tabKey === rpActiveTabKey);
  if (t) t.savedView = viewId || '';
}
async function openWorkspaceFile(rawPath, paneOverride) {
  const p = paneOverride || ((typeof multiLayoutActive !== 'undefined' && multiLayoutActive && typeof mlGetFocusedPane === 'function') ? mlGetFocusedPane() : null) || currentPane();
  if (!p) { toast('请先选择一个会话', true); return; }
  const clean = String(rawPath || '').trim();
  if (!clean) return;
  let lineStart = 0, lineEnd = 0;
  const lm = clean.match(/#L?(\d+)(?:-L?(\d+))?$/i);
  if (lm) {
    lineStart = parseInt(lm[1], 10) || 0;
    lineEnd = lm[2] ? (parseInt(lm[2], 10) || lineStart) : lineStart;
    if (lineEnd < lineStart) { const tmp = lineStart; lineStart = lineEnd; lineEnd = tmp; }
  }
  openRightPanel('reader');
  const tEl = document.getElementById('rpReaderTitle');
  const renEl = document.getElementById('rpRendered');
  const modeBar = document.getElementById('rpModeBar');
  if (modeBar) modeBar.style.display = 'none';
  if (tEl) tEl.textContent = clean.replace(/#L?\d+(?:-L?\d+)?$/i, '').split('/').pop() || clean;
  if (renEl) { renEl.style.display = 'block'; renEl.innerHTML = '<div style="color:var(--muted);padding:16px">加载文件中...</div>'; }
  const url = `/api/read_file?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd || '')}&path=${encodeURIComponent(clean)}`;
  const d = await apiGet(url);
  if (!d || !d.ok) {
    const errMsg = (d && d.error) || '读取文件失败';
    if (renEl) {
      renEl.innerHTML = `<div class="dv-wrap" style="padding:12px 0"><div class="dv-notice warn">${esc(errMsg)}</div><div style="font-size:11.5px;color:var(--muted);word-break:break-all;padding:0 2px"><div>节点: <code>${esc(p.node_id)}</code></div><div>路径: <code>${esc(clean)}</code></div>${p.cwd ? `<div>工作目录: <code>${esc(p.cwd)}</code></div>` : ''}</div></div>`;
    }
    toast(errMsg, true);
    return;
  }
  const imgUrl = (d.file_type === 'image')
    ? `/api/image?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd || '')}&path=${encodeURIComponent(d.path || clean)}`
    : '';
  _showInRightReader({
    title: d.name || clean,
    path: d.rel_path || d.path || clean,
    content: d.content || '',
    file_type: d.file_type || 'text',
    lang: d.lang || 'text',
    size: d.size || 0,
    truncated: !!d.truncated,
    table: d.table || null,
    json_meta: d.json_meta || null,
    jsonl_items: d.jsonl_items || null,
    image_url: imgUrl,
    mime: d.mime || '',
    lineStart,
    lineEnd,
  });
}
let sessionKuDocs = [];
let sessionBackendKuRefs = [];
let kuMetaCache = (function(){
  try {
    const o = JSON.parse(localStorage.getItem('aip_ku_meta_v1') || '{}');
    return (o && typeof o === 'object') ? o : {};
  } catch (_) { return {}; }
})();
const _kuMetaPending = new Set();
const _kuMetaFailedTs = {};
function _kuCanonInfo(it) {
  const rawU = String((it && it.url) || '').trim().replace(/[.,;!?\\]+$/, '');
  let did = String((it && it.doc_id) || '').trim();
  if (rawU) {
    const kIdx = rawU.indexOf('/knowledge/');
    if (kIdx >= 0 && rawU.slice(0, kIdx).includes('...')) return { key: '', docId: '', url: '', kind: 'doc' };
    if (/[?&]type=dst\b/i.test(rawU) && /[?&]tb=/i.test(rawU)) {
      const mTb = rawU.match(/[?&]tb=([^&#]+)/);
      const dist = mTb ? mTb[1].split('_')[0] : rawU.split('#')[0].replace(/\/+$/, '');
      return { key: 'dst:' + dist, docId: '', url: rawU, kind: 'datasheet' };
    }
    if (kIdx >= 0) {
      const after = rawU.slice(kIdx + 11).split('?')[0].split('#')[0].replace(/^\/+|\/+$/g, '');
      if (!after) return { key: '', docId: '', url: '', kind: 'doc' };
      const segs = after.split('/').filter(Boolean);
      const last = segs[segs.length - 1] || '';
      if (segs.length >= 3 && /^[A-Za-z0-9_-]{6,64}$/.test(last)) {
        if (!did) did = last;
        return { key: 'doc:' + did, docId: did, url: rawU, kind: (it && it.kind) || 'doc' };
      }
    }
    return { key: 'url:' + rawU.split('#')[0].replace(/\/+$/, ''), docId: did, url: rawU, kind: (it && it.kind) || 'doc' };
  }
  if (did) return { key: 'doc:' + did, docId: did, url: '', kind: (it && it.kind) || 'doc' };
  return { key: '', docId: '', url: '', kind: 'doc' };
}
function _kuLooksLikeRawId(title, docId) {
  const t = String(title || '').trim();
  if (!t || t === '知识库文档' || (docId && t === docId)) return true;
  if (/^https?:\/\//i.test(t)) return true;
  return /^[A-Za-z0-9_-]{8,32}$/.test(t) && !/[\u4e00-\u9fa5\s]/.test(t);
}
function _saveKuMeta(docId, url, name, repoName, updated) {
  const nm = String(name || '').trim();
  const ci = _kuCanonInfo({ url, doc_id: docId });
  if (!ci.key || !nm || _kuLooksLikeRawId(nm, ci.docId)) return;
  const entry = { name: nm.slice(0, 120), url: ci.url || '', doc_id: ci.docId || '', repo_name: repoName || '', updated: updated || '', ts: Date.now() };
  kuMetaCache[ci.key] = entry;
  if (ci.docId) kuMetaCache['doc:' + ci.docId] = entry;
  const keys = Object.keys(kuMetaCache);
  if (keys.length > 140) {
    keys.sort((a, b) => ((kuMetaCache[a] && kuMetaCache[a].ts) || 0) - ((kuMetaCache[b] && kuMetaCache[b].ts) || 0));
    keys.slice(0, keys.length - 120).forEach(k => delete kuMetaCache[k]);
  }
  try { localStorage.setItem('aip_ku_meta_v1', JSON.stringify(kuMetaCache)); } catch (_) {}
}
function _lookupKuMeta(it) {
  const ci = _kuCanonInfo(it);
  if (ci.key && kuMetaCache[ci.key]) return kuMetaCache[ci.key];
  if (ci.docId && kuMetaCache['doc:' + ci.docId]) return kuMetaCache['doc:' + ci.docId];
  return null;
}
function _scheduleKuMetaResolve(list) {
  if (!kuGlobalStatus.loaded || !kuGlobalStatus.connected) return;
  const now = Date.now();
  const todo = [];
  for (let i = 0; i < list.length && todo.length < 3; i++) {
    const it = list[i];
    if (it.kind === 'datasheet') continue;
    const ci = _kuCanonInfo(it);
    if (!ci.key || _kuMetaPending.has(ci.key)) continue;
    if (_kuMetaFailedTs[ci.key] && (now - _kuMetaFailedTs[ci.key]) < 300000) continue;
    if (!_kuLooksLikeRawId(it.title, ci.docId) && it.url) continue;
    if (!ci.url && !ci.docId) continue;
    todo.push(ci);
  }
  todo.forEach(async (ci) => {
    _kuMetaPending.add(ci.key);
    try {
      const qs = ci.url ? `url=${encodeURIComponent(ci.url)}` : `doc_id=${encodeURIComponent(ci.docId)}`;
      const d = await apiGet(`/api/ku_doc?action=meta&${qs}`);
      if (d && d.ok && d.name) {
        _saveKuMeta(d.doc_id || ci.docId, d.url || ci.url, d.name, '', '');
        if (rightPanelOpen && rightPanelTab === 'overview') renderRightOverview(false);
      } else {
        _kuMetaFailedTs[ci.key] = Date.now();
      }
    } catch (_) {
      _kuMetaFailedTs[ci.key] = Date.now();
    } finally {
      _kuMetaPending.delete(ci.key);
    }
  });
}
let kuPanelResults = [];
let kuPanelMsg = '';
let kuPanelMode = ''; // '' | 'recent' | 'search' | 'add'
let kuPanelBusy = false;
let rpCollapsedCats = (function(){
  try {
    const o = JSON.parse(localStorage.getItem('aip_rp_cats_v1') || '{"code":true}');
    return (o && typeof o === 'object') ? o : { code: true };
  } catch (_) { return { code: true }; }
})();
let kuPinnedMap = (function(){
  try {
    const o = JSON.parse(localStorage.getItem('aip_ku_docs_v1') || '{}');
    return (o && typeof o === 'object') ? o : {};
  } catch (_) { return {}; }
})();

function _saveKuPinned() { try { localStorage.setItem('aip_ku_docs_v1', JSON.stringify(kuPinnedMap)); } catch (_) {} }
function toggleRpCat(cat) {
  if (rpCollapsedCats[cat]) delete rpCollapsedCats[cat];
  else rpCollapsedCats[cat] = true;
  try { localStorage.setItem('aip_rp_cats_v1', JSON.stringify(rpCollapsedCats)); } catch (_) {}
  renderRightOverview();
}
function _classifyFileRef(pathStr) {
  const fn = String(pathStr || '').split('/').pop() || '';
  const low = fn.toLowerCase();
  const dot = low.lastIndexOf('.');
  const ext = dot >= 0 ? low.slice(dot) : '';
  if (ext === '.md' || ext === '.markdown') return { cat: 'docs', tag: 'MD', cls: 'ft-md' };
  if (ext === '.html' || ext === '.htm' || ext === '.xhtml') return { cat: 'docs', tag: 'HTML', cls: 'ft-html' };
  if (ext === '.pdf') return { cat: 'docs', tag: 'PDF', cls: 'ft-pdf' };
  if (ext === '.doc' || ext === '.docx' || ext === '.ppt' || ext === '.pptx') return { cat: 'docs', tag: 'DOC', cls: 'ft-md' };
  if (ext === '.txt' || ext === '.rst') return { cat: 'docs', tag: 'TXT', cls: 'ft-txt' };
  if (ext === '.xlsx' || ext === '.xlsm' || ext === '.xls') return { cat: 'data', tag: 'XLS', cls: 'ft-xls' };
  if (ext === '.csv') return { cat: 'data', tag: 'CSV', cls: 'ft-csv' };
  if (ext === '.tsv' || ext === '.tab') return { cat: 'data', tag: 'TSV', cls: 'ft-tsv' };
  if (ext === '.json') return { cat: 'data', tag: 'JSON', cls: 'ft-json' };
  if (ext === '.jsonl' || ext === '.ndjson') return { cat: 'data', tag: 'JSONL', cls: 'ft-json' };
  if (ext === '.svg') return { cat: 'media', tag: 'SVG', cls: 'ft-svg' };
  if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || ext === '.gif' || ext === '.bmp' || ext === '.ico' || ext === '.avif') return { cat: 'media', tag: 'IMG', cls: 'ft-img' };
  const codeTag = {
    '.py': 'PY', '.js': 'JS', '.mjs': 'JS', '.cjs': 'JS', '.ts': 'TS', '.tsx': 'TS', '.jsx': 'JS',
    '.cc': 'C++', '.cpp': 'C++', '.cxx': 'C++', '.c': 'C', '.h': 'H', '.hpp': 'H++',
    '.go': 'GO', '.rs': 'RS', '.java': 'JAVA', '.kt': 'KT', '.rb': 'RB', '.php': 'PHP',
    '.sh': 'SH', '.bash': 'SH', '.sql': 'SQL', '.yaml': 'YAML', '.yml': 'YAML',
    '.toml': 'TOML', '.ini': 'INI', '.cfg': 'CFG', '.conf': 'CFG', '.xml': 'XML',
    '.css': 'CSS', '.scss': 'CSS', '.proto': 'PROTO', '.diff': 'DIFF', '.patch': 'DIFF',
  }[ext] || (low === 'makefile' || low === 'dockerfile' ? 'BLD' : (ext === '.log' ? 'LOG' : 'FILE'));
  if (ext === '.log') return { cat: 'docs', tag: 'LOG', cls: 'ft-txt' };
  return { cat: 'code', tag: codeTag, cls: 'ft-code' };
}

let kuLastQuery = '';
let kuGlobalStatus = { loaded: false, busy: false, available: false, managed: true, connected: false, auth_required: false, user: '', error: '' };
async function ensureKuStatusLoaded(force) {
  if (kuGlobalStatus.busy) return;
  if (kuGlobalStatus.loaded && !force) return;
  kuGlobalStatus.busy = true;
  const d = await apiGet('/api/ku_doc?action=status&probe=1' + (force ? '&refresh=1' : ''));
  kuGlobalStatus.busy = false;
  kuGlobalStatus.loaded = true;
  if (d && d.ok) {
    kuGlobalStatus = Object.assign({ loaded: true, busy: false }, d);
  }
  if (rightPanelOpen && rightPanelTab === 'overview') renderRightOverview(false);
}
function toggleKuPanelMode(mode) {
  kuPanelMode = kuPanelMode === mode ? '' : mode;
  kuPanelMsg = '';
  if (kuPanelMode === 'recent') { loadKuRecent(); return; }
  renderRightOverview(true);
  if (kuPanelMode === 'search') {
    setTimeout(() => { const el = document.getElementById('kuSearchInput'); if (el) el.focus(); }, 20);
  }
}
async function loadKuRecent(refresh) {
  kuPanelMode = 'recent'; kuPanelBusy = true; kuPanelMsg = ''; kuPanelResults = [];
  renderRightOverview(true);
  const d = await apiGet('/api/ku_doc?action=recent' + (refresh ? '&refresh=1' : ''));
  kuPanelBusy = false;
  if (!d || !d.ok) {
    kuPanelMsg = (d && d.error) || '加载最近知识库文档失败';
    kuGlobalStatus.connected = false;
    kuGlobalStatus.auth_required = !!(d && d.auth_required);
  } else {
    kuPanelResults = d.items || [];
    kuPanelResults.forEach(it => _saveKuMeta(it.doc_id || '', it.url || '', it.title || '', it.repo_name || '', it.updated || ''));
    kuGlobalStatus.loaded = true;
    kuGlobalStatus.connected = true;
    kuGlobalStatus.auth_required = false;
    if (!kuPanelResults.length) kuPanelMsg = '暂无最近浏览记录';
  }
  renderRightOverview(true);
}
async function searchKuDocs() {
  const inp = document.getElementById('kuSearchInput');
  const q = (inp ? inp.value : kuLastQuery).trim();
  if (!q) { toast('请输入搜索关键词', true); if (inp) inp.focus(); return; }
  kuLastQuery = q;
  kuPanelMode = 'search'; kuPanelBusy = true; kuPanelMsg = ''; kuPanelResults = [];
  renderRightOverview(true);
  const d = await apiGet(`/api/ku_doc?action=search&q=${encodeURIComponent(q)}`);
  kuPanelBusy = false;
  if (!d || !d.ok) {
    kuPanelMsg = (d && d.error) || '搜索失败';
    if (d && d.auth_required) { kuGlobalStatus.connected = false; kuGlobalStatus.auth_required = true; }
  } else {
    kuGlobalStatus.loaded = true; kuGlobalStatus.connected = true; kuGlobalStatus.auth_required = false;
    kuPanelResults = d.items || [];
    kuPanelResults.forEach(it => _saveKuMeta(it.doc_id || '', it.url || '', it.title || '', it.repo_name || '', it.updated || ''));
    if (!kuPanelResults.length) kuPanelMsg = `未找到与「${q}」匹配的文档`;
  }
  renderRightOverview(true);
}
function addPinnedKuDoc() {
  const p = currentPane();
  if (!p) return;
  const uInp = document.getElementById('kuUrlInput');
  const tInp = document.getElementById('kuTitleInput');
  const url = uInp ? uInp.value.trim() : '';
  if (!/^https?:\/\//i.test(url)) { toast('请输入有效的 http(s) 链接', true); return; }
  const title = (tInp && tInp.value.trim()) || url.split('?')[0].split('/').filter(Boolean).pop() || url;
  const kind = /[?&]type=dst\b/i.test(url) && /[?&]tb=/i.test(url) ? 'datasheet' : 'doc';
  const list = Array.isArray(kuPinnedMap[p.remote_key]) ? kuPinnedMap[p.remote_key] : [];
  if (!list.some(x => x.url === url)) {
    list.unshift({ url, title: title.slice(0, 90), kind });
    kuPinnedMap[p.remote_key] = list.slice(0, 20);
    _saveKuPinned();
  }
  kuPanelMode = '';
  renderRightOverview();
  toast('已挂载到当前会话');
}
function removePinnedKuDoc(urlOrKey, docId) {
  const p = currentPane();
  if (!p || !Array.isArray(kuPinnedMap[p.remote_key])) return;
  const target = _kuCanonInfo({ url: urlOrKey, doc_id: docId || '' });
  kuPinnedMap[p.remote_key] = kuPinnedMap[p.remote_key].filter(x => {
    if (!x) return false;
    const xc = _kuCanonInfo(x);
    return xc.key ? xc.key !== target.key : x.url !== urlOrKey;
  });
  _saveKuPinned();
  renderRightOverview();
}
function togglePinKuItem(url, docId, title, kind) {
  const p = currentPane();
  if (!p) return;
  const ci = _kuCanonInfo({ url, doc_id: docId, kind });
  if (!ci.key) return;
  const list = Array.isArray(kuPinnedMap[p.remote_key]) ? kuPinnedMap[p.remote_key] : [];
  const exists = list.some(x => _kuCanonInfo(x).key === ci.key);
  if (exists) {
    kuPinnedMap[p.remote_key] = list.filter(x => _kuCanonInfo(x).key !== ci.key);
    _saveKuPinned();
    renderRightOverview();
    toast('已取消固定');
  } else {
    const cleanT = String(title || ci.docId || ci.url || '知识库文档').trim().slice(0, 90);
    list.unshift({ url: ci.url, doc_id: ci.docId, title: cleanT, kind: ci.kind });
    kuPinnedMap[p.remote_key] = list.slice(0, 20);
    _saveKuPinned();
    renderRightOverview();
    toast('已固定到当前会话');
  }
}
function openKuDocAndEdit(url, title, docId) {
  openKuDoc(url, title, false, docId, true);
}
let rpCurrentKuMeta = null;
let kuEditorState = {
  open: false, mode: 'append', tab: 'edit', dirty: false, busy: false,
  zen: false, tocOpen: false, findOpen: false,
  findMatches: [], findIdx: -1, syncingScroll: false,
  previewTimer: 0, draftTimer: 0, statsTimer: 0, pendingDraft: null,
  url: '', docId: '', version: null, title: '', baseText: '', coverAllowed: true,
  richWarning: '', noticeMsg: '', noticeCls: '', conflict: false,
  appendDraft: '', coverDraft: '', canEdit: true,
};
function _kuClearTimers() {
  if (kuEditorState.previewTimer) { clearTimeout(kuEditorState.previewTimer); kuEditorState.previewTimer = 0; }
  if (kuEditorState.draftTimer) { clearTimeout(kuEditorState.draftTimer); kuEditorState.draftTimer = 0; }
  if (kuEditorState.statsTimer) { clearTimeout(kuEditorState.statsTimer); kuEditorState.statsTimer = 0; }
}
function _kuDraftKey(docId, mode) {
  return `aip_ku_draft_v1:${String(docId || '')}:${String(mode || 'cover')}`;
}
function _kuLoadLocalDraft(docId, mode) {
  if (!docId) return null;
  try {
    const raw = localStorage.getItem(_kuDraftKey(docId, mode));
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj.text !== 'string') return null;
    return obj;
  } catch (_) { return null; }
}
function kuAutoSaveDraft() {
  if (!kuEditorState.open || !kuEditorState.docId) return;
  const key = _kuDraftKey(kuEditorState.docId, kuEditorState.mode);
  const ta = document.getElementById('rpKuTextarea');
  const text = (typeof kuStudioGetMd === 'function' && kuEditorState.tab === 'doc') ? kuStudioGetMd() : (ta ? ta.value : '');
  const shouldKeep = kuEditorState.mode === 'append' ? text.trim().length > 0 : text !== kuEditorState.baseText;
  try {
    if (!shouldKeep) {
      localStorage.removeItem(key);
    } else if (text.length <= 250000) {
      localStorage.setItem(key, JSON.stringify({
        text,
        baseVersion: kuEditorState.version,
        savedAt: Date.now(),
      }));
    }
  } catch (_) {}
}
function kuClearLocalDraft(mode) {
  if (!kuEditorState.docId) return;
  try {
    if (mode) localStorage.removeItem(_kuDraftKey(kuEditorState.docId, mode));
    else {
      localStorage.removeItem(_kuDraftKey(kuEditorState.docId, 'cover'));
      localStorage.removeItem(_kuDraftKey(kuEditorState.docId, 'append'));
    }
  } catch (_) {}
}
function kuRestoreLocalDraft() {
  const pd = kuEditorState.pendingDraft;
  if (!pd || typeof pd.text !== 'string') return;
  const ta = document.getElementById('rpKuTextarea');
  if (ta) ta.value = pd.text;
  if (kuEditorState.mode === 'append') kuEditorState.appendDraft = pd.text;
  else kuEditorState.coverDraft = pd.text;
  if (typeof kuStudioRenderFromMd === 'function') {
    kuStudioRenderFromMd(pd.text);
    kuStudioResetHistory(pd.text);
    if (typeof kuStudioState !== 'undefined') kuStudioState.docDirty = true;
  }
  kuEditorState.pendingDraft = null;
  kuEditorState.noticeMsg = '已恢复本地未保存草稿';
  kuEditorState.noticeCls = 'ok';
  onKuEditorInput();
  _syncKuEditorUI();
  if (kuEditorState.tab === 'doc') {
    const cv = document.getElementById('rpKuCanvas');
    if (cv) cv.focus();
  } else if (ta) ta.focus();
}
function kuDiscardLocalDraft() {
  kuEditorState.pendingDraft = null;
  kuClearLocalDraft(kuEditorState.mode);
  kuEditorState.noticeMsg = '';
  kuEditorState.noticeCls = '';
  _syncKuEditorUI();
}
function _kuUpdateStats(val) {
  const el = document.getElementById('rpKuEditStats');
  if (!el) return;
  const s = String(val || '');
  const chars = s.replace(/\s+/g, '').length;
  const lines = s ? s.split('\n').length : 1;
  if (chars === 0) {
    el.textContent = `0 字 · ${lines} 行`;
  } else {
    const mins = Math.max(1, Math.ceil(chars / 400));
    el.textContent = `${chars} 字 · ${lines} 行 · 约 ${mins} 分钟`;
  }
}
function _kuRenderPreviewNow() {
  const pv = document.getElementById('rpKuPreview');
  const ta = document.getElementById('rpKuTextarea');
  if (!pv || !ta) return;
  pv.innerHTML = ta.value.trim() ? renderMarkdownRich(ta.value, true) : '<div style="color:var(--muted)">暂无预览内容</div>';
}
function kuRenderDiffHtml(oldText, newText) {
  const a = String(oldText || '').split('\n');
  const b = String(newText || '').split('\n');
  if (String(oldText || '') === String(newText || '')) {
    return '<div style="padding:18px;text-align:center;color:var(--muted)">当前内容与线上版本一致，无改动</div>';
  }
  let pfx = 0;
  const minLen = Math.min(a.length, b.length);
  while (pfx < minLen && a[pfx] === b[pfx]) pfx++;
  let sfx = 0;
  while (sfx < minLen - pfx && a[a.length - 1 - sfx] === b[b.length - 1 - sfx]) sfx++;
  const midA = a.slice(pfx, a.length - sfx);
  const midB = b.slice(pfx, b.length - sfx);
  const ops = [];
  for (let i = 0; i < pfx; i++) ops.push({ t: 'ctx', lnA: i + 1, lnB: i + 1, txt: a[i] });
  let truncated = false;
  if (midA.length * midB.length <= 250000) {
    const n = midA.length, m = midB.length;
    const dp = new Array(n + 1);
    for (let i = 0; i <= n; i++) dp[i] = new Int32Array(m + 1);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
        else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && midA[i] === midB[j]) {
        ops.push({ t: 'ctx', lnA: pfx + i + 1, lnB: pfx + j + 1, txt: midA[i] });
        i++; j++;
      } else if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
        ops.push({ t: 'del', lnA: pfx + i + 1, lnB: '', txt: midA[i] });
        i++;
      } else {
        ops.push({ t: 'add', lnA: '', lnB: pfx + j + 1, txt: midB[j] });
        j++;
      }
    }
  } else {
    truncated = midA.length > 400 || midB.length > 400;
    const maxA = Math.min(midA.length, 400);
    const maxB = Math.min(midB.length, 400);
    for (let i = 0; i < maxA; i++) ops.push({ t: 'del', lnA: pfx + i + 1, lnB: '', txt: midA[i] });
    for (let j = 0; j < maxB; j++) ops.push({ t: 'add', lnA: '', lnB: pfx + j + 1, txt: midB[j] });
  }
  for (let i = 0; i < sfx; i++) {
    const ai = a.length - sfx + i;
    const bi = b.length - sfx + i;
    ops.push({ t: 'ctx', lnA: ai + 1, lnB: bi + 1, txt: a[ai] });
  }
  let adds = 0, dels = 0;
  for (let k = 0; k < ops.length; k++) {
    if (ops[k].t === 'add') adds++;
    else if (ops[k].t === 'del') dels++;
  }
  const keep = new Uint8Array(ops.length);
  const fullShow = ops.length <= 200;
  for (let k = 0; k < ops.length; k++) {
    if (fullShow || ops[k].t !== 'ctx') {
      const lo = Math.max(0, k - 3), hi = Math.min(ops.length - 1, k + 3);
      for (let q = lo; q <= hi; q++) keep[q] = 1;
    }
  }
  const rows = [];
  let skipping = false;
  for (let k = 0; k < ops.length; k++) {
    if (!keep[k]) {
      if (!skipping) { rows.push('<div class="ku-dl ctx"><span class="ku-dl-ln">⋯</span><span></span></div>'); skipping = true; }
      continue;
    }
    skipping = false;
    const o = ops[k];
    const sig = o.t === 'add' ? '+' : (o.t === 'del' ? '-' : ' ');
    const ln = o.t === 'add' ? o.lnB : o.lnA;
    rows.push(`<div class="ku-dl ${o.t}"><span class="ku-dl-ln">${ln}</span><span>${sig} ${esc(o.txt)}</span></div>`);
  }
  const note = truncated ? '<span style="color:var(--wait)">（变更过大，已截断前 400 行展示）</span>' : '';
  return `<div class="ku-diff-hdr"><span style="color:var(--done)">+${adds}</span><span style="color:var(--err)">-${dels}</span><span>相对线上版本 (${a.length} → ${b.length} 行)</span>${note}</div>${rows.join('')}`;
}
function _kuDiffTargetText() {
  const ta = document.getElementById('rpKuTextarea');
  const val = (typeof kuStudioGetMd === 'function' && kuEditorState.tab === 'doc') ? kuStudioGetMd() : (ta ? ta.value : '');
  if (kuEditorState.mode === 'append') {
    if (!val.trim()) return kuEditorState.baseText || '';
    return kuEditorState.baseText ? (kuEditorState.baseText + '\n\n' + val) : val;
  }
  return val;
}
function kuBuildToc(text) {
  const panel = document.getElementById('rpKuTocPanel');
  if (!panel) return;
  const lines = String(text || '').split('\n');
  const items = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (/^\s*(```|~~~)/.test(ln)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const mt = ln.match(/^(#{1,3})\s+(.+?)\s*#*$/);
    if (mt) items.push({ lvl: mt[1].length, text: mt[2].trim(), line: i });
  }
  if (!items.length) {
    panel.innerHTML = '<div class="rp-ku-toc-hdr">大纲 (0)</div><div style="font-size:11px;color:var(--muted);padding:4px">暂无标题（使用 # / ## / ###）</div>';
    return;
  }
  panel.innerHTML = `<div class="rp-ku-toc-hdr">大纲 (${items.length})</div>` + items.map(it =>
    `<button type="button" class="rp-ku-toc-item lvl-${it.lvl}" onclick="kuJumpToLine(${it.line})" title="${esc(it.text)}">${esc(it.text)}</button>`
  ).join('');
}
function kuJumpToLine(lineIdx) {
  const ta = document.getElementById('rpKuTextarea');
  if (!ta) return;
  if (kuEditorState.tab === 'preview' || kuEditorState.tab === 'diff') {
    kuEditorState.tab = 'split';
    _syncKuEditorUI();
  }
  const lines = String(ta.value || '').split('\n');
  const target = Math.max(0, Math.min(lineIdx, lines.length - 1));
  let offset = 0;
  for (let i = 0; i < target; i++) offset += lines[i].length + 1;
  const lineLen = (lines[target] || '').length;
  ta.focus();
  try { ta.setSelectionRange(offset, offset + lineLen); } catch (_) {}
  const ratio = lines.length > 1 ? target / (lines.length - 1) : 0;
  ta.scrollTop = Math.max(0, Math.round(ratio * Math.max(0, ta.scrollHeight - ta.clientHeight) - ta.clientHeight * 0.25));
  kuSyncScroll('ta');
}
function toggleKuToc(force) {
  kuEditorState.tocOpen = typeof force === 'boolean' ? force : !kuEditorState.tocOpen;
  _syncKuEditorUI();
}
function toggleKuZenMode(force) {
  const next = typeof force === 'boolean' ? force : !kuEditorState.zen;
  kuEditorState.zen = next;
  if (next) {
    if (kuEditorState.tab === 'edit') kuEditorState.tab = 'split';
    if (window.innerWidth >= 1100 && !kuEditorState.tocOpen) kuEditorState.tocOpen = true;
  }
  _syncKuEditorUI();
  if (kuEditorState.tab === 'doc') {
    const cv = document.getElementById('rpKuCanvas');
    if (cv) setTimeout(() => { if (kuEditorState.open) cv.focus(); }, 20);
  } else {
    const ta = document.getElementById('rpKuTextarea');
    if (ta && (kuEditorState.tab === 'edit' || kuEditorState.tab === 'split')) {
      setTimeout(() => { if (kuEditorState.open) ta.focus(); }, 20);
    }
  }
}
function kuSyncScroll(src) {
  if (kuEditorState.tab !== 'split' || kuEditorState.syncingScroll) return;
  const ta = document.getElementById('rpKuTextarea');
  const pv = document.getElementById('rpKuPreview');
  if (!ta || !pv) return;
  const from = src === 'pv' ? pv : ta;
  const to = src === 'pv' ? ta : pv;
  const maxFrom = Math.max(1, from.scrollHeight - from.clientHeight);
  const maxTo = Math.max(0, to.scrollHeight - to.clientHeight);
  kuEditorState.syncingScroll = true;
  to.scrollTop = Math.round((from.scrollTop / maxFrom) * maxTo);
  const clear = () => { kuEditorState.syncingScroll = false; };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(clear);
  else setTimeout(clear, 16);
}
function _onKuMdEditAfter() {
  onKuEditorInput();
}
function kuWrapSel(pre, suf) {
  const ta = document.getElementById('rpKuTextarea');
  if (!ta) return;
  mdWrapEl(ta, pre, suf, _onKuMdEditAfter);
}
function kuPrefixLine(prefix) {
  const ta = document.getElementById('rpKuTextarea');
  if (!ta) return;
  const val = String(ta.value || '');
  const s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
  const lineStart = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
  const rawEnd = val.indexOf('\n', e);
  const lineEnd = rawEnd === -1 ? val.length : rawEnd;
  const lines = val.slice(lineStart, lineEnd).split('\n');
  let nextLines;
  if (/^#{1,3} $/.test(prefix)) {
    nextLines = lines.map(ln => ln.startsWith(prefix) ? ln.slice(prefix.length) : prefix + ln.replace(/^#{1,6}\s+/, ''));
  } else if (prefix === '1. ') {
    const allNum = lines.filter(l => l.trim()).length > 0 && lines.every(l => !l.trim() || /^\d+\.\s+/.test(l));
    let idx = 1;
    nextLines = allNum
      ? lines.map(ln => ln.replace(/^\d+\.\s+/, ''))
      : lines.map(ln => ln.trim() ? `${idx++}. ${ln.replace(/^\d+\.\s+/, '')}` : ln);
  } else {
    const allHave = lines.filter(l => l.trim()).length > 0 && lines.every(l => !l.trim() || l.startsWith(prefix));
    nextLines = allHave
      ? lines.map(ln => ln.startsWith(prefix) ? ln.slice(prefix.length) : ln)
      : lines.map(ln => prefix + ln);
  }
  const rep = nextLines.join('\n');
  mdApplyToEl(ta, lineStart, lineEnd, rep, lineStart, lineStart + rep.length, _onKuMdEditAfter);
}
function kuInsertCodeBlock() {
  const ta = document.getElementById('rpKuTextarea');
  if (!ta) return;
  const s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
  const sel = String(ta.value || '').slice(s, e);
  if (sel) {
    const rep = '\n```\n' + sel + '\n```\n';
    mdApplyToEl(ta, s, e, rep, s + 5, s + 5 + sel.length, _onKuMdEditAfter);
  } else {
    const rep = '```text\n代码内容\n```\n';
    mdApplyToEl(ta, s, e, rep, s + 3, s + 7, _onKuMdEditAfter);
  }
}
function kuInsertTable() {
  const ta = document.getElementById('rpKuTextarea');
  if (!ta) return;
  const s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
  const tpl = '| 列1 | 列2 | 列3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n';
  const pre = (s > 0 && ta.value[s - 1] !== '\n') ? '\n\n' : '';
  const rep = pre + tpl;
  mdApplyToEl(ta, s, e, rep, s + pre.length + 2, s + pre.length + 4, _onKuMdEditAfter);
}
function kuInsertLink() {
  const ta = document.getElementById('rpKuTextarea');
  if (!ta) return;
  mdInsertLinkEl(ta, _onKuMdEditAfter);
}
function kuInsertImage() {
  const ta = document.getElementById('rpKuTextarea');
  if (!ta) return;
  const s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
  const sel = String(ta.value || '').slice(s, e).trim();
  if (/^https?:\/\/\S+$/i.test(sel)) {
    const rep = `![图片描述](${sel})`;
    mdApplyToEl(ta, s, e, rep, s + 2, s + 6, _onKuMdEditAfter);
  } else {
    const alt = sel || '图片描述';
    const rep = `![${alt}](https://)`;
    const urlStart = s + alt.length + 4;
    mdApplyToEl(ta, s, e, rep, urlStart, urlStart + 8, _onKuMdEditAfter);
  }
}
function kuInsertHr() {
  const ta = document.getElementById('rpKuTextarea');
  if (!ta) return;
  const s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
  const pre = (s > 0 && ta.value[s - 1] !== '\n') ? '\n\n' : '\n';
  const rep = pre + '---\n\n';
  mdApplyToEl(ta, s, e, rep, s + rep.length, s + rep.length, _onKuMdEditAfter);
}
function kuHandleSmartEnter(ev, ta) {
  if (!ev || !ta || ev.isComposing || ev.keyCode === 229) return false;
  if (ev.key !== 'Enter' || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return false;
  const s = ta.selectionStart || 0, end = ta.selectionEnd || 0;
  if (s !== end) return false;
  const val = String(ta.value || '');
  // Do not auto-continue lists/quotes inside fenced code blocks.
  const fenceMatches = val.slice(0, s).match(/^\s*(```|~~~)/gm);
  if (fenceMatches && (fenceMatches.length % 2 === 1)) return false;
  const lineStart = val.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
  const before = val.slice(lineStart, s);
  const mt = before.match(/^(\s*)(- \[[ xX]\] |[-*+] |\d+\. |>\s?)(.*)$/);
  if (!mt) return false;
  ev.preventDefault();
  const indent = mt[1], marker = mt[2], rest = mt[3];
  if (!rest.trim()) {
    mdApplyToEl(ta, lineStart, s, indent, lineStart + indent.length, lineStart + indent.length, _onKuMdEditAfter);
  } else {
    let nextMarker = marker;
    if (/^- \[[ xX]\] $/.test(marker)) nextMarker = '- [ ] ';
    else if (/^\d+\. $/.test(marker)) nextMarker = (parseInt(marker, 10) + 1) + '. ';
    const ins = '\n' + indent + nextMarker;
    mdApplyToEl(ta, s, end, ins, s + ins.length, s + ins.length, _onKuMdEditAfter);
  }
  return true;
}
function _kuScrollTaToPos(ta, pos) {
  if (!ta) return;
  const text = String(ta.value || '');
  const lineIdx = text.slice(0, pos).split('\n').length - 1;
  const totalLines = Math.max(1, text.split('\n').length - 1);
  ta.scrollTop = Math.max(0, Math.round((lineIdx / totalLines) * Math.max(0, ta.scrollHeight - ta.clientHeight) - ta.clientHeight * 0.25));
}
function toggleKuFindBar(force) {
  kuEditorState.findOpen = typeof force === 'boolean' ? force : !kuEditorState.findOpen;
  _syncKuEditorUI();
  if (kuEditorState.findOpen) {
    const inp = document.getElementById('rpKuFindInp');
    const ta = document.getElementById('rpKuTextarea');
    if (inp) {
      let sel = '';
      if (kuEditorState.tab === 'doc') {
        const ws = window.getSelection();
        if (ws && !ws.isCollapsed) sel = ws.toString();
      } else if (ta) {
        sel = String(ta.value || '').slice(ta.selectionStart || 0, ta.selectionEnd || 0);
      }
      if (sel && sel.length <= 80 && !sel.includes('\n')) inp.value = sel;
      kuUpdateFind(true);
      setTimeout(() => { inp.focus(); inp.select(); }, 15);
    }
  } else {
    if (kuEditorState.tab === 'doc') {
      const cv = document.getElementById('rpKuCanvas');
      if (cv) cv.focus();
    } else {
      const ta = document.getElementById('rpKuTextarea');
      if (ta && (kuEditorState.tab === 'edit' || kuEditorState.tab === 'split')) ta.focus();
    }
  }
}
function kuUpdateFind(keepPos) {
  if (kuEditorState.tab === 'doc' && typeof kuStudioDocUpdateFind === 'function') {
    kuStudioDocUpdateFind();
    return;
  }
  const inp = document.getElementById('rpKuFindInp');
  const cntEl = document.getElementById('rpKuFindCnt');
  const ta = document.getElementById('rpKuTextarea');
  const q = inp ? inp.value : '';
  const matches = [];
  if (q && ta) {
    const hay = String(ta.value || '').toLowerCase();
    const needle = q.toLowerCase();
    let from = 0;
    while (matches.length < 5000) {
      const idx = hay.indexOf(needle, from);
      if (idx === -1) break;
      matches.push(idx);
      from = idx + Math.max(1, needle.length);
    }
  }
  kuEditorState.findMatches = matches;
  if (!matches.length) {
    kuEditorState.findIdx = -1;
    if (cntEl) cntEl.textContent = '0/0';
    return;
  }
  if (keepPos && ta) {
    const cur = ta.selectionStart || 0;
    const found = matches.findIndex(m => m >= cur);
    kuEditorState.findIdx = found >= 0 ? found : 0;
  } else if (kuEditorState.findIdx < 0 || kuEditorState.findIdx >= matches.length) {
    kuEditorState.findIdx = 0;
  }
  if (cntEl) cntEl.textContent = `${kuEditorState.findIdx + 1}/${matches.length}`;
  if (ta) _kuScrollTaToPos(ta, matches[kuEditorState.findIdx]);
}
function kuStepFind(dir) {
  if (kuEditorState.tab === 'doc' && typeof kuStudioDocStepFind === 'function') {
    kuStudioDocStepFind(dir);
    return;
  }
  const inp = document.getElementById('rpKuFindInp');
  const ta = document.getElementById('rpKuTextarea');
  const cntEl = document.getElementById('rpKuFindCnt');
  const q = inp ? inp.value : '';
  if (!q || !ta) return;
  if (!kuEditorState.findMatches.length) { kuUpdateFind(false); }
  const matches = kuEditorState.findMatches;
  if (!matches.length) return;
  kuEditorState.findIdx = (kuEditorState.findIdx + dir + matches.length) % matches.length;
  const pos = matches[kuEditorState.findIdx];
  if (cntEl) cntEl.textContent = `${kuEditorState.findIdx + 1}/${matches.length}`;
  try { ta.setSelectionRange(pos, pos + q.length); } catch (_) {}
  _kuScrollTaToPos(ta, pos);
}
function kuOnFindKey(ev) {
  if (!ev) return;
  if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); toggleKuFindBar(false); return; }
  if (ev.key === 'Enter') {
    ev.preventDefault();
    kuStepFind(ev.shiftKey ? -1 : 1);
  }
}
function kuReplaceOne() {
  if (kuEditorState.tab === 'doc' && typeof kuStudioDocReplaceOne === 'function') {
    kuStudioDocReplaceOne();
    return;
  }
  const inp = document.getElementById('rpKuFindInp');
  const repInp = document.getElementById('rpKuRepInp');
  const ta = document.getElementById('rpKuTextarea');
  const q = inp ? inp.value : '';
  const rep = repInp ? repInp.value : '';
  if (!q || !ta) return;
  if (!kuEditorState.findMatches.length) { kuUpdateFind(false); }
  if (!kuEditorState.findMatches.length) return;
  const idx = kuEditorState.findIdx >= 0 ? kuEditorState.findIdx : 0;
  const pos = kuEditorState.findMatches[idx];
  const val = String(ta.value || '');
  if (val.slice(pos, pos + q.length).toLowerCase() !== q.toLowerCase()) { kuUpdateFind(false); return; }
  ta.value = val.slice(0, pos) + rep + val.slice(pos + q.length);
  try { ta.setSelectionRange(pos, pos + rep.length); } catch (_) {}
  onKuEditorInput();
  kuUpdateFind(true);
}
function kuReplaceAll() {
  if (kuEditorState.tab === 'doc' && typeof kuStudioDocReplaceAll === 'function') {
    kuStudioDocReplaceAll();
    return;
  }
  const inp = document.getElementById('rpKuFindInp');
  const repInp = document.getElementById('rpKuRepInp');
  const ta = document.getElementById('rpKuTextarea');
  const q = inp ? inp.value : '';
  const rep = repInp ? repInp.value : '';
  if (!q || !ta) return;
  const escRe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escRe, 'gi');
  let count = 0;
  ta.value = String(ta.value || '').replace(re, () => { count++; return rep; });
  if (!count) { toast('未找到匹配内容', true); return; }
  onKuEditorInput();
  kuUpdateFind(false);
  toast(`已替换 ${count} 处`);
}
function _hideKuEditorUI() {
  _kuClearTimers();
  if (typeof kuStudioHideOverlays === 'function') kuStudioHideOverlays();
  if (typeof kuCloseInsertModal === 'function') kuCloseInsertModal();
  kuEditorState.open = false;
  kuEditorState.dirty = false;
  kuEditorState.zen = false;
  kuEditorState.findOpen = false;
  kuEditorState.tocOpen = false;
  kuEditorState.pendingDraft = null;
  const ed = document.getElementById('rpKuEditor');
  const rc = document.getElementById('rpReaderContent');
  if (ed) { ed.style.display = 'none'; ed.classList.remove('is-zen'); }
  if (rc) rc.style.display = '';
}
function _syncKuEditorUI() {
  const ed = document.getElementById('rpKuEditor');
  const rc = document.getElementById('rpReaderContent');
  if (!ed) return;
  ed.style.display = kuEditorState.open ? 'flex' : 'none';
  ed.classList.toggle('is-zen', !!(kuEditorState.open && kuEditorState.zen));
  if (rc) rc.style.display = kuEditorState.open ? 'none' : '';
  if (!kuEditorState.open) return;
  const titleBadge = document.getElementById('rpKuEditTitleBadge');
  const bApp = document.getElementById('rpKuModeAppend');
  const bCov = document.getElementById('rpKuModeCover');
  const bDoc = document.getElementById('rpKuTabDoc');
  const bEdit = document.getElementById('rpKuTabEdit');
  const bSplit = document.getElementById('rpKuTabSplit');
  const bPrev = document.getElementById('rpKuTabPrev');
  const bDiff = document.getElementById('rpKuTabDiff');
  const bZen = document.getElementById('rpKuZenBtn');
  const bToc = document.getElementById('rpKuTocBtn');
  const bFind = document.getElementById('rpKuFindBtn');
  const findBar = document.getElementById('rpKuFindBar');
  const tocPanel = document.getElementById('rpKuTocPanel');
  const ws = document.getElementById('rpKuWorkspace');
  const verEl = document.getElementById('rpKuEditVer');
  const nEl = document.getElementById('rpKuEditNotice');
  const docSc = document.getElementById('rpKuDocScroll');
  const ta = document.getElementById('rpKuTextarea');
  const pv = document.getElementById('rpKuPreview');
  const df = document.getElementById('rpKuDiff');
  const stEl = document.getElementById('rpKuEditStatus');
  const bDraft = document.getElementById('rpKuSaveDraftBtn');
  const bPub = document.getElementById('rpKuPublishBtn');
  if (titleBadge) {
    titleBadge.style.display = (kuEditorState.zen && kuEditorState.title) ? 'inline-block' : 'none';
    titleBadge.textContent = kuEditorState.title || '';
  }
  if (bApp) bApp.classList.toggle('btn-active', kuEditorState.mode === 'append');
  if (bCov) {
    bCov.classList.toggle('btn-active', kuEditorState.mode === 'cover');
    bCov.disabled = !kuEditorState.coverAllowed;
    bCov.title = kuEditorState.coverAllowed ? '直接基于源文档全文编辑并保存（校验版本防覆盖）' : (kuEditorState.richWarning || '此文档已禁用全文覆盖');
  }
  if (bDoc) bDoc.classList.toggle('btn-active', kuEditorState.tab === 'doc');
  if (bEdit) bEdit.classList.toggle('btn-active', kuEditorState.tab === 'edit');
  if (bSplit) bSplit.classList.toggle('btn-active', kuEditorState.tab === 'split');
  if (bPrev) bPrev.classList.toggle('btn-active', kuEditorState.tab === 'preview');
  if (bDiff) bDiff.classList.toggle('btn-active', kuEditorState.tab === 'diff');
  if (bZen) {
    bZen.classList.toggle('btn-active', !!kuEditorState.zen);
    bZen.textContent = kuEditorState.zen ? '退出专注' : '专注';
  }
  if (bToc) bToc.classList.toggle('active', !!kuEditorState.tocOpen);
  if (bFind) bFind.classList.toggle('active', !!kuEditorState.findOpen);
  if (findBar) findBar.style.display = kuEditorState.findOpen ? 'flex' : 'none';
  if (tocPanel) {
    tocPanel.style.display = kuEditorState.tocOpen ? 'flex' : 'none';
    if (kuEditorState.tocOpen) {
      if (typeof kuStudioBuildToc === 'function') kuStudioBuildToc();
      else if (ta) kuBuildToc(ta.value);
    }
  }
  if (ws) ws.dataset.view = kuEditorState.tab;
  if (verEl) verEl.textContent = (kuEditorState.version !== null && kuEditorState.version !== undefined && kuEditorState.version !== '') ? `v${kuEditorState.version}` : '';
  if (nEl) {
    const pd = kuEditorState.pendingDraft;
    const msg = kuEditorState.noticeMsg || (pd ? '检测到本地未保存草稿，是否恢复？' : (kuEditorState.richWarning || ''));
    if (msg) {
      nEl.style.display = 'flex';
      nEl.className = 'rp-ku-notice' + (kuEditorState.noticeCls ? ' ' + kuEditorState.noticeCls : '');
      const btns = [];
      if (pd && !kuEditorState.noticeMsg) {
        btns.push('<button type="button" class="btn btn-sm btn-primary" onclick="kuRestoreLocalDraft()">恢复草稿</button>');
        btns.push('<button type="button" class="btn btn-sm" onclick="kuDiscardLocalDraft()">丢弃</button>');
      }
      if (kuEditorState.conflict) {
        btns.push('<button type="button" class="btn btn-sm" onclick="reloadKuEditorDoc()">刷新线上版本</button>');
      }
      nEl.innerHTML = `<span>${esc(msg)}</span>${btns.length ? `<span class="row" style="gap:5px;flex:0 0 auto">${btns.join('')}</span>` : ''}`;
    } else nEl.style.display = 'none';
  }
  const showDoc = kuEditorState.tab === 'doc';
  const showTa = kuEditorState.tab === 'edit' || kuEditorState.tab === 'split';
  const showPv = kuEditorState.tab === 'split' || kuEditorState.tab === 'preview';
  const showDf = kuEditorState.tab === 'diff';
  if (docSc) docSc.style.display = showDoc ? 'block' : 'none';
  if (ta) ta.style.display = showTa ? 'block' : 'none';
  if (pv) {
    pv.style.display = showPv ? 'block' : 'none';
    if (showPv) _kuRenderPreviewNow();
  }
  if (df) {
    df.style.display = showDf ? 'block' : 'none';
    if (showDf) df.innerHTML = kuRenderDiffHtml(kuEditorState.baseText, _kuDiffTargetText());
  }
  if (!showDoc && typeof kuStudioHideOverlays === 'function') kuStudioHideOverlays();
  if (typeof kuStudioUpdateHistoryBtns === 'function') kuStudioUpdateHistoryBtns();
  const curMd = (typeof kuStudioGetMd === 'function' && showDoc) ? kuStudioGetMd() : (ta ? ta.value : '');
  _kuUpdateStats(curMd);
  if (stEl) {
    stEl.className = 'rp-ku-status' + (kuEditorState.dirty ? ' dirty' : '');
    stEl.textContent = kuEditorState.busy ? '保存中…' : (!kuEditorState.canEdit ? '只读（无编辑权限）' : (kuEditorState.dirty ? '有未保存改动' : '无未保存改动'));
  }
  if (bDraft) bDraft.disabled = kuEditorState.busy || !kuEditorState.canEdit;
  if (bPub) bPub.disabled = kuEditorState.busy || !kuEditorState.canEdit;
}
async function openKuEditor() {
  if (!rpCurrentKuMeta || !rpCurrentKuMeta.doc_id) { toast('当前文档不支持编辑', true); return; }
  _kuClearTimers();
  const coverOk = rpCurrentKuMeta.cover_allowed !== false;
  const initMode = coverOk ? 'cover' : 'append';
  const initText = initMode === 'cover' ? (rpCurrentContent || '') : '';
  const saved = _kuLoadLocalDraft(rpCurrentKuMeta.doc_id, initMode);
  const pendingDraft = (saved && saved.text !== initText && (initMode === 'cover' || saved.text.trim().length > 0)) ? saved : null;
  kuEditorState = {
    open: true,
    mode: initMode,
    tab: 'doc',
    dirty: false,
    busy: false,
    zen: false,
    tocOpen: false,
    findOpen: false,
    findMatches: [],
    findIdx: -1,
    syncingScroll: false,
    previewTimer: 0,
    draftTimer: 0,
    statsTimer: 0,
    pendingDraft,
    url: rpCurrentKuMeta.url || '',
    docId: rpCurrentKuMeta.doc_id || '',
    version: rpCurrentKuMeta.version,
    title: rpCurrentTitle || '',
    baseText: rpCurrentContent || '',
    coverAllowed: coverOk,
    richWarning: rpCurrentKuMeta.rich_warning || '',
    noticeMsg: '',
    noticeCls: '',
    conflict: false,
    appendDraft: '',
    coverDraft: rpCurrentContent || '',
    canEdit: true,
  };
  const ta = document.getElementById('rpKuTextarea');
  if (ta) ta.value = initText;
  if (typeof kuStudioRenderFromMd === 'function') {
    kuStudioRenderFromMd(initText);
    kuStudioResetHistory(initText);
  }
  _syncKuEditorUI();
  setTimeout(() => {
    if (!kuEditorState.open) return;
    const cv = document.getElementById('rpKuCanvas');
    if (kuEditorState.tab === 'doc' && cv) cv.focus();
    else if (ta) ta.focus();
  }, 25);
  // Best-effort edit permission probe (never blocks editing on unknown responses).
  const d = await apiGet(`/api/ku_doc?action=perm&doc_id=${encodeURIComponent(kuEditorState.docId)}`);
  if (kuEditorState.open && d && d.ok && d.can_edit === false) {
    kuEditorState.canEdit = false;
    kuEditorState.noticeMsg = d.error || '当前账号暂无此文档编辑权限';
    kuEditorState.noticeCls = 'err';
    _syncKuEditorUI();
  }
}
function closeKuEditor(force) {
  if (!force && kuEditorState.dirty && !window.confirm('有未保存的 ku-doc 改动，确定放弃编辑吗？')) return;
  if (!force) kuClearLocalDraft();
  _hideKuEditorUI();
}
function setKuEditMode(mode) {
  if (mode === 'cover' && !kuEditorState.coverAllowed) { toast(kuEditorState.richWarning || '已禁用全文覆盖', true); return; }
  const ta = document.getElementById('rpKuTextarea');
  const curVal = (typeof kuStudioGetMd === 'function' && kuEditorState.tab === 'doc') ? kuStudioGetMd() : (ta ? ta.value : '');
  if (kuEditorState.mode === 'append') kuEditorState.appendDraft = curVal;
  else kuEditorState.coverDraft = curVal;
  kuEditorState.mode = mode === 'cover' ? 'cover' : 'append';
  kuEditorState.noticeMsg = '';
  kuEditorState.noticeCls = '';
  const targetVal = kuEditorState.mode === 'cover' ? kuEditorState.coverDraft : kuEditorState.appendDraft;
  const saved = _kuLoadLocalDraft(kuEditorState.docId, kuEditorState.mode);
  kuEditorState.pendingDraft = (saved && saved.text !== targetVal && (kuEditorState.mode === 'cover' || saved.text.trim().length > 0)) ? saved : null;
  if (ta) ta.value = targetVal;
  if (typeof kuStudioRenderFromMd === 'function') {
    kuStudioRenderFromMd(targetVal);
    kuStudioResetHistory(targetVal);
  }
  kuEditorState.dirty = kuEditorState.mode === 'append' ? targetVal.trim().length > 0 : targetVal !== kuEditorState.baseText;
  _syncKuEditorUI();
}
function setKuEditTab(tab) {
  const prevTab = kuEditorState.tab;
  const valid = (tab === 'doc' || tab === 'split' || tab === 'preview' || tab === 'diff') ? tab : 'edit';
  const ta = document.getElementById('rpKuTextarea');
  if (prevTab === 'doc' && valid !== 'doc' && typeof kuStudioGetMd === 'function') {
    const md = kuStudioGetMd();
    if (ta) ta.value = md;
    if (kuEditorState.mode === 'append') kuEditorState.appendDraft = md;
    else kuEditorState.coverDraft = md;
    if (typeof kuStudioHideOverlays === 'function') kuStudioHideOverlays();
  }
  kuEditorState.tab = valid;
  if (valid === 'doc' && prevTab !== 'doc' && typeof kuStudioRenderFromMd === 'function') {
    const src = ta ? ta.value : (kuEditorState.mode === 'append' ? kuEditorState.appendDraft : kuEditorState.coverDraft);
    kuStudioRenderFromMd(src || '');
    kuStudioResetHistory(src || '');
  }
  _syncKuEditorUI();
  setTimeout(() => {
    if (!kuEditorState.open) return;
    if (valid === 'doc') {
      const cv = document.getElementById('rpKuCanvas');
      if (cv) cv.focus();
    } else if (ta && (valid === 'edit' || valid === 'split')) {
      ta.focus();
    }
  }, 15);
}
function onKuEditorInput() {
  const ta = document.getElementById('rpKuTextarea');
  const val = ta ? ta.value : '';
  if (kuEditorState.mode === 'append') {
    kuEditorState.appendDraft = val;
    kuEditorState.dirty = val.trim().length > 0;
  } else {
    kuEditorState.coverDraft = val;
    kuEditorState.dirty = val !== kuEditorState.baseText;
  }
  const stEl = document.getElementById('rpKuEditStatus');
  if (stEl) {
    stEl.className = 'rp-ku-status' + (kuEditorState.dirty ? ' dirty' : '');
    stEl.textContent = kuEditorState.busy ? '保存中…' : (!kuEditorState.canEdit ? '只读（无编辑权限）' : (kuEditorState.dirty ? '有未保存改动' : '无未保存改动'));
  }
  if (kuEditorState.statsTimer) clearTimeout(kuEditorState.statsTimer);
  kuEditorState.statsTimer = setTimeout(() => {
    _kuUpdateStats(val);
    if (kuEditorState.tocOpen) kuBuildToc(val);
  }, 100);
  if (kuEditorState.tab === 'split' || kuEditorState.tab === 'preview') {
    if (kuEditorState.previewTimer) clearTimeout(kuEditorState.previewTimer);
    kuEditorState.previewTimer = setTimeout(_kuRenderPreviewNow, 120);
  } else if (kuEditorState.tab === 'diff') {
    const df = document.getElementById('rpKuDiff');
    if (df) df.innerHTML = kuRenderDiffHtml(kuEditorState.baseText, _kuDiffTargetText());
  }
  if (kuEditorState.draftTimer) clearTimeout(kuEditorState.draftTimer);
  kuEditorState.draftTimer = setTimeout(kuAutoSaveDraft, 600);
}
function onKuEditorKeydown(ev) {
  if (!ev || ev.isComposing || ev.keyCode === 229) return;
  const ta = document.getElementById('rpKuTextarea');
  if (ev.key === 'Escape') {
    if (kuEditorState.findOpen) { ev.preventDefault(); ev.stopPropagation(); toggleKuFindBar(false); return; }
    if (kuEditorState.zen) { ev.preventDefault(); ev.stopPropagation(); toggleKuZenMode(false); return; }
    return;
  }
  const mod = ev.ctrlKey || ev.metaKey;
  const k = String(ev.key || '').toLowerCase();
  if (mod && !ev.altKey && k === 's') {
    ev.preventDefault();
    saveKuDoc(!!ev.shiftKey);
    return;
  }
  if (mod && !ev.altKey && !ev.shiftKey && k === 'f') {
    ev.preventDefault();
    toggleKuFindBar(true);
    return;
  }
  if (mod && !ev.altKey && !ev.shiftKey && k === 'k') {
    ev.preventDefault();
    kuInsertLink();
    return;
  }
  if (ta && typeof handleSmartMdKeydown === 'function' && handleSmartMdKeydown(ev, ta, _onKuMdEditAfter, false)) return;
  if (ta) kuHandleSmartEnter(ev, ta);
}
async function reloadKuEditorDoc() {
  if (!kuEditorState.url && !kuEditorState.docId) return;
  const qs = kuEditorState.url ? `url=${encodeURIComponent(kuEditorState.url)}` : `doc_id=${encodeURIComponent(kuEditorState.docId)}`;
  const d = await apiGet('/api/ku_doc?action=read&' + qs);
  if (!d || !d.ok) { toast((d && d.error) || '刷新线上版本失败', true); return; }
  kuEditorState.version = d.version;
  kuEditorState.baseText = d.content || '';
  kuEditorState.coverDraft = d.content || '';
  kuEditorState.coverAllowed = d.cover_allowed !== false;
  kuEditorState.richWarning = d.rich_warning || '';
  kuEditorState.conflict = false;
  kuEditorState.pendingDraft = null;
  kuEditorState.noticeMsg = '已刷新为线上最新版本，请检查后再保存';
  kuEditorState.noticeCls = 'ok';
  if (kuEditorState.mode === 'cover') {
    const ta = document.getElementById('rpKuTextarea');
    if (ta) ta.value = kuEditorState.coverDraft;
    if (typeof kuStudioRenderFromMd === 'function') {
      kuStudioRenderFromMd(kuEditorState.coverDraft);
      kuStudioResetHistory(kuEditorState.coverDraft);
    }
    kuEditorState.dirty = false;
    kuClearLocalDraft('cover');
  }
  rpCurrentKuMeta = {
    url: kuEditorState.url, doc_id: d.doc_id || kuEditorState.docId,
    version: d.version, editable: d.editable !== false,
    cover_allowed: d.cover_allowed !== false, rich_warning: d.rich_warning || '',
  };
  _syncKuEditorUI();
}
async function saveKuDoc(publish) {
  if (kuEditorState.busy || !kuEditorState.canEdit) return;
  const ta = document.getElementById('rpKuTextarea');
  const md = (typeof kuStudioGetMd === 'function' && kuEditorState.tab === 'doc') ? kuStudioGetMd() : (ta ? ta.value : '');
  if (!md.trim()) {
    toast('请输入要保存的 Markdown 内容', true);
    if (kuEditorState.tab === 'doc') { const cv = document.getElementById('rpKuCanvas'); if (cv) cv.focus(); }
    else if (ta) ta.focus();
    return;
  }
  if (kuEditorState.mode === 'cover') {
    const msg = publish
      ? '确定用当前编辑器全文覆盖线上文档并立即发布吗？（建议先确认未误删原有组件/图片）'
      : '确定用当前编辑器全文覆盖编辑态草稿吗？';
    if (!window.confirm(msg)) return;
  }
  kuEditorState.busy = true;
  kuEditorState.noticeMsg = '';
  kuEditorState.noticeCls = '';
  kuEditorState.conflict = false;
  _syncKuEditorUI();
  const d = await apiPostJson('/api/ku_doc', {
    action: 'edit',
    url: kuEditorState.url,
    doc_id: kuEditorState.docId,
    mode: kuEditorState.mode,
    markdown: md,
    publish: !!publish,
    expected_version: kuEditorState.version,
  });
  kuEditorState.busy = false;
  if (!d || !d.ok) {
    kuEditorState.conflict = !!(d && d.conflict);
    kuEditorState.noticeMsg = (d && d.error) || '保存失败';
    kuEditorState.noticeCls = 'err';
    _syncKuEditorUI();
    toast((d && d.error) || '保存失败', true);
    return;
  }
  kuEditorState.dirty = false;
  kuEditorState.pendingDraft = null;
  kuClearLocalDraft(kuEditorState.mode);
  if (!publish) {
    kuEditorState.noticeMsg = d.message || '已保存为编辑态草稿（读者暂不可见）';
    kuEditorState.noticeCls = 'ok';
    _syncKuEditorUI();
    toast('已保存 ku-doc 草稿');
    return;
  }
  toast(d.message || '已保存并发布生效');
  const fresh = d.doc;
  _hideKuEditorUI();
  if (fresh && fresh.ok) {
    _showInRightReader({
      title: fresh.name || kuEditorState.title || '知识库文档',
      path: kuEditorState.url || fresh.path || '',
      content: fresh.content || '',
      file_type: fresh.file_type || 'markdown',
      lang: fresh.lang || 'markdown',
      truncated: !!fresh.truncated,
      table: fresh.table || null,
      ku_meta: {
        url: kuEditorState.url,
        doc_id: fresh.doc_id || kuEditorState.docId,
        version: fresh.version,
        editable: fresh.editable !== false,
        cover_allowed: fresh.cover_allowed !== false,
        rich_warning: fresh.rich_warning || '',
      },
    });
  } else if (kuEditorState.url) {
    openKuDoc(kuEditorState.url, kuEditorState.title, true);
  }
}

async function openKuDoc(url, title, skipConfirm, docId, autoEdit) {
  const cleanU = String(url || '').trim();
  const cleanDid = String(docId || '').trim();
  if (!cleanU && !cleanDid) return;
  if (!skipConfirm && kuEditorState.open && kuEditorState.dirty && !window.confirm('当前 ku-doc 有未保存改动，确定打开另一篇文档吗？')) return;
  if (kuEditorState.open) _hideKuEditorUI();
  openRightPanel('reader');
  const tEl = document.getElementById('rpReaderTitle');
  const pEl = document.getElementById('rpReaderPath');
  const mEl = document.getElementById('rpMetaBar');
  const renEl = document.getElementById('rpRendered');
  const modeBar = document.getElementById('rpModeBar');
  const editBtn = document.getElementById('rpKuEditBtn');
  if (modeBar) modeBar.style.display = 'none';
  if (editBtn) editBtn.style.display = 'none';
  rpCurrentKuMeta = null;
  if (tEl) tEl.textContent = title || cleanDid || '知识库文档';
  if (pEl) { pEl.style.display = 'block'; pEl.textContent = cleanU || cleanDid; }
  if (mEl) { mEl.style.display = 'none'; }
  if (renEl) { renEl.style.display = 'block'; renEl.innerHTML = '<div style="color:var(--muted);padding:16px">正在读取 ku-doc 内容...</div>'; }
  const qs = cleanU ? `url=${encodeURIComponent(cleanU)}` : `doc_id=${encodeURIComponent(cleanDid)}`;
  const d = await apiGet(`/api/ku_doc?action=read&${qs}`);
  if (!d || !d.ok) {
    const errMsg = (d && d.error) || '读取失败';
    if (renEl) {
      const extBtn = cleanU ? `<div><a class="btn btn-sm btn-primary" href="${esc(cleanU)}" target="_blank" rel="noopener noreferrer">↗ 在浏览器中打开</a></div>` : '';
      renEl.innerHTML = `<div class="dv-wrap" style="padding:10px 0"><div class="dv-notice warn">${esc(errMsg)}</div>${extBtn}</div>`;
    }
    return;
  }
  const finalU = d.url || cleanU;
  const finalDid = d.doc_id || cleanDid;
  if (d.name) {
    _saveKuMeta(finalDid, finalU, d.name, '', '');
    if (rightPanelOpen && rightPanelTab === 'overview') renderRightOverview(false);
  }
  _showInRightReader({
    title: d.name || title || finalDid || '知识库文档',
    path: finalU || finalDid,
    content: d.content || '',
    file_type: d.file_type || 'markdown',
    lang: d.lang || 'markdown',
    truncated: !!d.truncated,
    table: d.table || null,
    ku_meta: finalDid ? {
      url: finalU,
      doc_id: finalDid,
      version: d.version,
      editable: d.editable !== false,
      cover_allowed: d.cover_allowed !== false,
      rich_warning: d.rich_warning || '',
    } : null,
  });
  if (autoEdit && finalDid && d.editable !== false && typeof openKuEditor === 'function') {
    openKuEditor();
  }
}

function renderRightOverview(force) {
  const box = document.getElementById('rpOverviewBody');
  const p = currentPane();
  if (!box) return;
  // Never clobber active typing inside ku-doc search or URL mount inputs during live transcript polls.
  if (!force) {
    const ae = document.activeElement;
    if (ae && box.contains(ae) && (ae.id === 'kuSearchInput' || ae.id === 'kuUrlInput' || ae.id === 'kuTitleInput')) return;
  }
  if (!p) { box.innerHTML = '<div class="rp-empty">请选择一个会话以查看产物与知识库</div>'; return; }
  const parts = [];

  // 1) Live activity & subagents
  const act = lastLiveActivity || null;
  const subagents = (toolInfoCache && Array.isArray(toolInfoCache.subagents)) ? toolInfoCache.subagents : [];
  let actHtml = `<div class="rp-sec"><div class="rp-sec-title"><span>运行与子 Agent</span><span style="font-variant-numeric:tabular-nums">${esc(STATE_LABEL[p.status]||p.status)}</span></div>`;
  if (act && (act.active || (act.recent_tools || []).length)) {
    const stepTxt = act.current_tool || (act.recent_tools && act.recent_tools[act.recent_tools.length - 1]) || '';
    actHtml += `<div class="rp-item" style="cursor:default"><div class="rp-item-title">${act.active ? '正在执行' : '最近活动'} · ${act.tool_count || 0} 步</div>${stepTxt ? `<div class="rp-item-sub">${esc(stepTxt)}</div>` : ''}${act.thinking ? `<div class="rp-item-sub" style="white-space:normal;margin-top:4px;font-family:inherit">${esc(act.thinking.slice(0, 140))}</div>` : ''}</div>`;
  }
  if (subagents.length) {
    actHtml += subagents.slice(0, 8).map(sa => `<div class="rp-item" onclick="switchTab('tool_info')"><div class="rp-item-title">${esc(sa.id)}</div><div class="rp-item-sub">${esc(sa.type || 'subagent')} · ${esc(sa.project || '')}</div></div>`).join('');
  }
  if (!act && !subagents.length) actHtml += '<div class="rp-empty">暂无活跃子 Agent 或工具调用</div>';
  actHtml += '</div>';
  parts.push(actHtml);

  // 2) Categorized workspace artifacts (docs / data / media expanded; code collapsed by default!)
  const buckets = { docs: [], data: [], media: [], code: [] };
  sessionFileRefs.forEach(rf => {
    const meta = _classifyFileRef(rf.path);
    buckets[meta.cat].push({ label: rf.label, path: rf.path, tag: meta.tag, cls: meta.cls });
  });
  const catDefs = [
    { key: 'docs', label: '文档与报告', empty: '' },
    { key: 'data', label: '数据与表格', empty: '' },
    { key: 'media', label: '图片与图表', empty: '' },
    { key: 'code', label: '代码文件', empty: '' },
  ];
  let refHtml = `<div class="rp-sec"><div class="rp-sec-title"><span>会话文件 (${sessionFileRefs.length})</span><button type="button" class="btn btn-sm btn-ghost" style="height:20px;padding:0 6px;font-size:10.5px" onclick="switchTab('git_diff')">改动</button></div>`;
  if (!sessionFileRefs.length) {
    refHtml += '<div class="rp-empty">回复中引用的文档、表格、JSON、HTML、代码会自动分类汇总到这里</div>';
  } else {
    catDefs.forEach(cd => {
      const list = buckets[cd.key];
      if (!list.length) return;
      const collapsed = !!rpCollapsedCats[cd.key];
      refHtml += `<button type="button" class="rp-cat-hdr" onclick="toggleRpCat('${cd.key}')"><span>${cd.label} <span class="lg-cnt">${list.length}</span></span><span class="lg-chev">${collapsed ? '▸' : '▾'}</span></button>`;
      if (collapsed) return;
      refHtml += list.map(it => {
        const safeP = it.path.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        return `<button type="button" class="rp-item" onclick="openWorkspaceFile('${esc(safeP)}')"><div class="rp-item-row"><span class="ft-badge ${it.cls}">${esc(it.tag)}</span><span class="rp-item-title">${esc(it.label)}</span></div><div class="rp-item-sub">${esc(it.path)}</div></button>`;
      }).join('');
    });
  }
  refHtml += '</div>';
  parts.push(refHtml);

  // 3) Tool artifacts (agy brain artifacts / Claude Plans)
  const convs = (toolInfoCache && Array.isArray(toolInfoCache.conversations)) ? toolInfoCache.conversations : [];
  const curConv = convs.find(c => c.current) || null;
  const agyArts = curConv ? (curConv.artifacts_detail || []) : [];
  const plans = (toolInfoCache && Array.isArray(toolInfoCache.plans)) ? toolInfoCache.plans : [];
  if (p.tool === 'agy' || p.tool === 'claude') {
    let aHtml = `<div class="rp-sec"><div class="rp-sec-title"><span>${p.tool === 'claude' ? 'Plans' : '会话产物'}</span><button type="button" class="btn btn-sm btn-ghost" style="height:20px;padding:0 6px;font-size:10.5px" onclick="openArtifactBrowser()">全部</button></div>`;
    if (p.tool === 'agy' && agyArts.length) {
      aHtml += agyArts.map(a => {
        const m = _classifyFileRef(a.name);
        return `<button type="button" class="rp-item" onclick="openArtifact('agy_artifact','${esc(a.name)}','${esc(curConv.id)}')"><div class="rp-item-row"><span class="ft-badge ${m.cls}">${esc(m.tag)}</span><span class="rp-item-title">${esc(a.name)}${a.request_feedback?' · 待确认':''}</span></div>${a.summary?`<div class="rp-item-sub" style="font-family:inherit">${esc(a.summary)}</div>`:''}</button>`;
      }).join('');
    } else if (p.tool === 'claude' && plans.length) {
      aHtml += plans.slice(0, 8).map(pl => `<button type="button" class="rp-item" onclick="openArtifact('claude_plan','${esc(pl.name)}','')"><div class="rp-item-row"><span class="ft-badge ft-md">PLAN</span><span class="rp-item-title">${esc(pl.name)}</span></div>${pl.preview?`<div class="rp-item-sub" style="font-family:inherit">${esc(pl.preview)}</div>`:''}</button>`).join('');
    } else {
      aHtml += '<div class="rp-empty">暂无独立产物（点「全部」浏览历史对话产物）</div>';
    }
    aHtml += '</div>';
    parts.push(aHtml);
  }

  // 4) Unified ku-doc knowledge base section (pinned + backend untruncated tool/chat ku_refs + frontend fallback)
  const pinnedKu = Array.isArray(kuPinnedMap[p.remote_key]) ? kuPinnedMap[p.remote_key] : [];
  const mergedMap = new Map();
  const mergedKu = [];
  const _srcPrio = { user: 1, assistant: 2, agent_read: 3 };
  const _mergeKu = (raw, isPinned) => {
    if (!raw) return;
    const ci = _kuCanonInfo(raw);
    if (!ci.key) return;
    const cached = _lookupKuMeta(raw);
    const bestUrl = ci.url || (cached && cached.url) || '';
    const bestDid = ci.docId || (cached && cached.doc_id) || '';
    const rawTitle = String(raw.title || '').trim();
    const cachedName = cached ? cached.name : '';
    const bestTitle = (!isPinned && cachedName) ? cachedName : (rawTitle && !_kuLooksLikeRawId(rawTitle, bestDid) ? rawTitle : (cachedName || rawTitle || bestDid || bestUrl));
    const prev = mergedMap.get(ci.key);
    if (!prev) {
      const obj = {
        key: ci.key,
        url: bestUrl,
        doc_id: bestDid,
        title: bestTitle,
        kind: ci.kind,
        repo_name: raw.repo_name || (cached && cached.repo_name) || '',
        updated: raw.updated || (cached && cached.updated) || '',
        summary: raw.summary || '',
        source: raw.source || (isPinned ? 'pinned' : 'assistant'),
        pinned: !!isPinned,
      };
      mergedMap.set(ci.key, obj);
      mergedKu.push(obj);
      return;
    }
    if (isPinned) prev.pinned = true;
    if (bestUrl && !prev.url) prev.url = bestUrl;
    if (bestDid && !prev.doc_id) prev.doc_id = bestDid;
    if (bestTitle && _kuLooksLikeRawId(prev.title, prev.doc_id) && !_kuLooksLikeRawId(bestTitle, prev.doc_id)) prev.title = bestTitle;
    if (raw.repo_name && !prev.repo_name) prev.repo_name = raw.repo_name;
    if (raw.updated && !prev.updated) prev.updated = raw.updated;
    if (raw.summary && !prev.summary) prev.summary = raw.summary;
    if ((_srcPrio[raw.source] || 0) > (_srcPrio[prev.source] || 0)) prev.source = raw.source;
  };
  pinnedKu.forEach(x => _mergeKu(x, true));
  sessionBackendKuRefs.forEach(x => _mergeKu(x, false));
  sessionKuDocs.forEach(x => _mergeKu(x, false));
  const renderKuItem = (it, canDel) => {
    const rawU = String(it.url || '').trim();
    const rawDid = String(it.doc_id || '').trim();
    const safeHref = /^https?:\/\//i.test(rawU) ? rawU : '';
    const safeU = rawU.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const safeDid = rawDid.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const safeT = String(it.title || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const safeK = String(it.kind || 'doc').replace(/'/g, '');
    const badge = it.kind === 'datasheet' ? '<span class="ft-badge ft-xls">表</span>' : '<span class="ft-badge ft-ku">KU</span>';
    let srcPill = '';
    if (it.pinned) srcPill = '<span class="ku-src-pill pinned">已固定</span>';
    else if (it.source === 'agent_read') srcPill = '<span class="ku-src-pill agent" title="Agent 通过工具读取或引用过此文档">Agent已读</span>';
    else if (it.source === 'user' || it.source === 'assistant') srcPill = '<span class="ku-src-pill chat" title="对话中提及的文档">对话提及</span>';
    const subTxt = [it.repo_name, it.updated, it.summary].filter(Boolean).join(' · ') || rawU || (rawDid ? `doc_id: ${rawDid}` : '');
    const pinBtn = `<button type="button" class="rp-icon-btn${it.pinned ? ' is-pinned' : ''}" onclick="togglePinKuItem('${esc(safeU)}','${esc(safeDid)}','${esc(safeT)}','${esc(safeK)}')" title="${it.pinned ? '取消固定' : '固定到当前会话'}">${it.pinned ? '★' : '☆'}</button>`;
    const editBtn = it.kind !== 'datasheet' ? `<button type="button" class="rp-icon-btn" onclick="openKuDocAndEdit('${esc(safeU)}','${esc(safeT)}','${esc(safeDid)}')" title="打开并编辑">✎</button>` : '';
    return `<div class="rp-item rp-ku-item">
      <button type="button" class="rp-ku-main" onclick="openKuDoc('${esc(safeU)}','${esc(safeT)}',false,'${esc(safeDid)}')">
        <div class="rp-item-row">${badge}<span class="rp-item-title">${esc(it.title || rawDid || rawU)}</span>${srcPill}</div>
        <div class="rp-item-sub">${esc(subTxt)}</div>
      </button>
      <div class="rp-ku-acts">
        ${pinBtn}
        ${editBtn}
        ${safeHref ? `<a class="rp-icon-btn" href="${esc(safeHref)}" target="_blank" rel="noopener noreferrer" title="新标签打开">↗</a>` : ''}
        ${canDel ? `<button type="button" class="rp-icon-btn" onclick="removePinnedKuDoc('${esc(safeU)}','${esc(safeDid)}')" title="移除挂载">×</button>` : ''}
      </div>
    </div>`;
  };
  if (!kuGlobalStatus.loaded && !kuGlobalStatus.busy) ensureKuStatusLoaded(false);
  const kuBadgeHtml = !kuGlobalStatus.loaded
    ? `<span class="ku-managed-pill" id="kuManagedBadge">检测中</span>`
    : (kuGlobalStatus.connected
      ? `<span class="ku-managed-pill ok" id="kuManagedBadge" title="Hub 全局托管连接（所有会话免终端登录）">全局已托管</span>`
      : `<button type="button" class="ku-managed-pill warn" id="kuManagedBadge" onclick="ensureKuStatusLoaded(true)" title="${esc(kuGlobalStatus.error || '点击重新检测全局连接')}">未连接 · 重连</button>`);
  let kuHtml = `<div class="rp-sec">
    <div class="rp-sec-title">
      <span class="row" style="gap:2px;min-width:0"><span>ku-doc 知识库${mergedKu.length ? ` (${mergedKu.length})` : ''}</span>${kuBadgeHtml}</span>
      <span class="row" style="gap:2px">
        <button type="button" class="btn btn-sm btn-ghost${kuPanelMode==='recent'?' btn-active':''}" style="height:20px;padding:0 5px;font-size:10.5px" onclick="toggleKuPanelMode('recent')">最近</button>
        <button type="button" class="btn btn-sm btn-ghost${kuPanelMode==='search'?' btn-active':''}" style="height:20px;padding:0 5px;font-size:10.5px" onclick="toggleKuPanelMode('search')">搜索</button>
        <button type="button" class="btn btn-sm btn-ghost${kuPanelMode==='add'?' btn-active':''}" style="height:20px;padding:0 5px;font-size:10.5px" onclick="toggleKuPanelMode('add')">+ 挂载</button>
      </span>
    </div>`;
  if (kuPanelMode === 'add') {
    kuHtml += `<div class="ku-form">
      <input class="input" id="kuUrlInput" placeholder="粘贴 ku-doc 链接 (https://...)">
      <input class="input" id="kuTitleInput" placeholder="标题（可选）" onkeydown="if(event.key==='Enter')addPinnedKuDoc()">
      <button type="button" class="btn btn-sm btn-primary" onclick="addPinnedKuDoc()">挂载到会话</button>
    </div>`;
  } else if (kuPanelMode === 'search') {
    kuHtml += `<div class="ku-form row" style="gap:4px">
      <input class="input" id="kuSearchInput" value="${esc(kuLastQuery)}" placeholder="输入关键词（逗号分隔多词），Enter 搜索" oninput="kuLastQuery=this.value" onkeydown="if(event.key==='Enter'){event.preventDefault();searchKuDocs();}">
      <button type="button" class="btn btn-sm btn-primary" style="flex:0 0 auto" onclick="searchKuDocs()">搜</button>
    </div>`;
  }
  if (kuPanelMode === 'recent' || kuPanelMode === 'search') {
    if (kuPanelBusy) kuHtml += '<div class="rp-empty">正在查询 ku-doc...</div>';
    else if (kuPanelMsg) kuHtml += `<div class="dv-notice warn" style="margin-bottom:6px">${esc(kuPanelMsg)}</div>`;
    else if (kuPanelResults.length) kuHtml += kuPanelResults.map(it => renderKuItem({ ...it, source: '' }, false)).join('');
  }
  if (mergedKu.length) kuHtml += mergedKu.map(it => renderKuItem(it, !!it.pinned)).join('');
  else if (!kuPanelMode) kuHtml += '<div class="rp-empty">对话中发送或由 Agent 读取的 ku-doc 会自动汇总到这里，也可点「+ 挂载」固定常用文档</div>';
  kuHtml += '</div>';
  parts.push(kuHtml);

  box.innerHTML = parts.join('');
  _scheduleKuMetaResolve(mergedKu);
}
const _RP_W_KEY = 'aip_rp_w_v1';
let curRightPanelW = (function(){
  try {
    const v = parseInt(localStorage.getItem(_RP_W_KEY) || '', 10);
    return (!isNaN(v) && v >= 260 && v <= 1400) ? v : 380;
  } catch (_) { return 380; }
})();
let _rpDragCleanup = null;
let _rpLastDragAt = 0;
function applyRightPanelWidth(w) {
  const maxW = Math.min(1200, Math.max(360, Math.round(window.innerWidth * 0.72)));
  curRightPanelW = Math.max(260, Math.min(maxW, Math.round(Number(w) || 380)));
  document.documentElement.style.setProperty('--rp-w', curRightPanelW + 'px');
}
function resetRightPanelWidth(ev) {
  if (Date.now() - _rpLastDragAt < 350) return;
  if (ev) { ev.preventDefault(); ev.stopPropagation(); }
  rightPanelWide = false;
  applyRightPanelWidth(380);
  try { localStorage.removeItem(_RP_W_KEY); } catch (_) {}
  _syncRightPanelClasses();
}
applyRightPanelWidth(curRightPanelW);
(function bindRightPanelResize(){
  const handle = document.getElementById('rpResize');
  const panel = document.getElementById('rightPanel');
  if (!handle || !panel) return;
  handle.title = '拖动调整右侧面板宽度（双击恢复默认）';
  handle.addEventListener('dblclick', resetRightPanelWidth);
  handle.addEventListener('mousedown', (e) => {
    if (!e || (typeof e.button === 'number' && e.button !== 0)) return;
    if (_rpDragCleanup) _rpDragCleanup();
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const rectW = Math.round(panel.getBoundingClientRect().width);
    const startW = rectW > 0 ? rectW : curRightPanelW;
    if (rightPanelWide) {
      applyRightPanelWidth(startW);
      rightPanelWide = false;
      _syncRightPanelClasses();
    }
    let moved = false, raf = 0, lastX = startX;
    document.body.classList.add('rp-resizing');
    const commit = () => {
      raf = 0;
      applyRightPanelWidth(startW + (startX - lastX));
    };
    const cleanup = (persist) => {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
      document.body.classList.remove('rp-resizing');
      _rpDragCleanup = null;
      if (moved) {
        _rpLastDragAt = Date.now();
        if (persist) {
          try { localStorage.setItem(_RP_W_KEY, String(curRightPanelW)); } catch (_) {}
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
    _rpDragCleanup = () => cleanup(false);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
  });
})();
_syncRightPanelClasses();

let artBrowserScope = 'current', artBrowserFromList = false;
async function openArtifactBrowser() {
  const p = currentPane();
  if (!p) { toast('请先选择一个会话', true); return; }
  closeMoreMenu(); closeFontMenu(); closeThemeMenu(); closeModelPop();
  document.getElementById('artSearchInput').value = '';
  document.getElementById('artBrowserTitle').textContent = p.tool === 'claude' ? `Plans · ${p.session}` : `产物 · ${p.session}`;
  const natBtn = document.getElementById('artNativeTermBtn');
  if (natBtn) natBtn.style.display = p.tool === 'agy' ? 'inline-flex' : 'none';
  document.getElementById('artifactBrowserModal').classList.add('open');
  document.getElementById('artBrowserBody').innerHTML = '<div style="color:var(--muted);padding:18px;text-align:center">读取产物列表中...</div>';
  await refreshArtifactBrowser(true);
}
async function refreshArtifactBrowser(autoScope) {
  const p = currentPane(); if (!p) return;
  await fetchToolInfo();
  const data = toolInfoCache || {};
  const convTag = document.getElementById('artBrowserConvTag');
  if (convTag) {
    if (p.tool === 'agy' && data.current_conv_id) { convTag.style.display = 'inline-block'; convTag.textContent = data.current_conv_id.slice(0, 8); }
    else { convTag.style.display = 'none'; }
  }
  if (autoScope && p.tool === 'agy') {
    const curConv = (data.conversations || []).find(c => c.current);
    const hasCur = curConv && ((curConv.artifacts_detail || curConv.artifacts || []).length > 0);
    artBrowserScope = hasCur ? 'current' : 'all';
  }
  document.getElementById('artScopeCur').style.display = p.tool === 'agy' ? 'inline-flex' : 'none';
  document.getElementById('artScopeAll').style.display = p.tool === 'agy' ? 'inline-flex' : 'none';
  document.getElementById('artScopeCur').classList.toggle('btn-active', artBrowserScope === 'current');
  document.getElementById('artScopeAll').classList.toggle('btn-active', artBrowserScope === 'all');
  renderArtifactBrowser();
}
function setArtifactScope(sc) {
  artBrowserScope = sc === 'all' ? 'all' : 'current';
  document.getElementById('artScopeCur').classList.toggle('btn-active', artBrowserScope === 'current');
  document.getElementById('artScopeAll').classList.toggle('btn-active', artBrowserScope === 'all');
  renderArtifactBrowser();
}
function renderArtifactBrowser() {
  const body = document.getElementById('artBrowserBody');
  const p = currentPane();
  if (!body || !p) return;
  const q = (document.getElementById('artSearchInput').value || '').trim().toLowerCase();
  const data = toolInfoCache || {};
  const cards = [];
  if (p.tool === 'claude') {
    (data.plans || []).forEach(pl => {
      if (q && !(pl.name || '').toLowerCase().includes(q) && !(pl.preview || '').toLowerCase().includes(q)) return;
      cards.push(`<div class="art-card" onclick="openBrowserArtifact('claude_plan','${esc(pl.name)}','')">
        <div class="art-head"><span class="art-name">${esc(pl.name)}</span><span class="art-badges"><span class="art-badge">Claude Plan</span></span></div>
        ${pl.preview ? `<div class="art-sum">${esc(pl.preview)}</div>` : ''}
        <div class="art-meta">${pl.mtime ? esc(fmtAge(pl.mtime) + '前') : ''}${pl.size ? ' · ' + esc(fmtBytes(pl.size)) : ''}</div>
      </div>`);
    });
  } else {
    const convs = (data.conversations || []).filter(c => artBrowserScope === 'all' || c.current);
    convs.forEach(c => {
      const list = Array.isArray(c.artifacts_detail) && c.artifacts_detail.length
        ? c.artifacts_detail
        : (c.artifacts || []).map(nm => ({ name: nm, size: 0, mtime: c.mtime || 0, summary: '' }));
      list.forEach(a => {
        if (q && !(a.name || '').toLowerCase().includes(q) && !(a.summary || '').toLowerCase().includes(q) && !(c.short_id || '').toLowerCase().includes(q)) return;
        const badges = [];
        if (c.current) badges.push('<span class="art-badge cur">当前会话</span>');
        if (a.request_feedback) badges.push('<span class="art-badge fb">待确认</span>');
        if (a.user_facing) badges.push('<span class="art-badge">用户可见</span>');
        cards.push(`<div class="art-card" onclick="openBrowserArtifact('agy_artifact','${esc(a.name)}','${esc(c.id)}')">
          <div class="art-head"><span class="art-name">${esc(a.name)}</span><span class="art-badges">${badges.join('')}</span></div>
          ${a.summary ? `<div class="art-sum">${esc(a.summary)}</div>` : ''}
          <div class="art-meta">${esc(c.short_id)}${a.mtime ? ' · ' + esc(fmtAge(a.mtime) + '前') : ''}${a.size ? ' · ' + esc(fmtBytes(a.size)) : ''}</div>
        </div>`);
      });
    });
  }
  if (!cards.length) {
    const hint = (p.tool === 'agy' && artBrowserScope === 'current')
      ? '当前会话暂无 .md 产物，可切换到「全部对话」查看历史产物。'
      : '未找到匹配的 Markdown 产物（旧版本远端节点升级到 v0.3.0 后可浏览远端产物）。';
    body.innerHTML = `<div class="empty" style="padding:32px">${esc(hint)}</div>`;
    return;
  }
  body.innerHTML = cards.join('');
}
function openBrowserArtifact(kind, name, convId) {
  artBrowserFromList = true;
  document.getElementById('artifactBrowserModal').classList.remove('open');
  openArtifact(kind, name, convId, true);
}
function backToArtifactBrowser() {
  document.getElementById('mdModal').classList.remove('open');
  openArtifactBrowser();
}
function openNativeArtifactInTerm() {
  closeModals();
  openNativeSlashInTerm('/artifact');
}

async function openArtifact(kind, name, convId, fromBrowser) {
  const p = currentPane();
  const node = p ? p.node_id : 'local';
  const data = await apiGet(`/api/artifact?node=${encodeURIComponent(node)}&kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}&conv_id=${encodeURIComponent(convId||'')}`);
  if (!data || !data.ok) { toast((data&&data.error)||'读取失败', true); return; }
  lastMdRaw = data.content || ''; mdShowRaw = false; codeCopyStore = [];
  artBrowserFromList = !!fromBrowser;
  _showInRightReader({
    title: name,
    path: kind === 'agy_artifact' && convId ? `${convId.slice(0,8)}/${name}` : name,
    content: lastMdRaw,
    file_type: 'markdown',
    lang: 'markdown',
    size: data.size || 0,
    meta: data.meta || {},
    truncated: !!data.truncated,
  });
}
function toggleMdRaw() { mdShowRaw = !mdShowRaw; document.getElementById('mdRendered').style.display = mdShowRaw?'none':'block'; document.getElementById('mdRaw').style.display = mdShowRaw?'block':'none'; document.getElementById('mdToggleBtn').textContent = mdShowRaw?'渲染预览':'源码'; }
function copyMdRaw() { copyText(lastMdRaw, '已复制 Markdown'); }

const inboxDrafts = {};
let inboxActiveTab = 'urgent';
function isPaneUnread(p) {
  if (!p) return false;
  const rk = p.remote_key || `${p.node_id || 'local'}::${p.pane_id}`;
  return !!(unreadPanesMap[rk] && rk !== selectedKey);
}
function markPaneRead(rk) {
  if (!rk) return;
  if (unreadPanesMap[rk]) delete unreadPanesMap[rk];
  const p = allSessionPanes.find(x => (x.remote_key || `${x.node_id || 'local'}::${x.pane_id}`) === rk);
  if (p) {
    seenPaneSigMap[rk] = `${p.status}|${p.last_output_hash || ''}|${String(p.last_summary || '').slice(-32)}`;
    _saveSeenMap();
  }
  if (typeof renderList === 'function') renderList();
}
function switchInboxTab(tab) {
  inboxActiveTab = tab === 'done' ? 'done' : 'urgent';
  const uBtn = document.getElementById('inboxTabUrgent');
  const dBtn = document.getElementById('inboxTabDone');
  if (uBtn) uBtn.classList.toggle('btn-active', inboxActiveTab === 'urgent');
  if (dBtn) dBtn.classList.toggle('btn-active', inboxActiveTab === 'done');
  openInboxModal();
}
function markAllDoneRead() {
  let cnt = 0;
  allSessionPanes.forEach(p => {
    if (p.status === 'done' && isPaneUnread(p)) { markPaneRead(p.remote_key); cnt++; }
  });
  if (typeof renderList === 'function') renderList();
  toast(cnt ? `已将 ${cnt} 个已完工会话标记为已读` : '暂无已完工会话');
  openInboxModal();
}
function onInboxDraftInput(rk, val) { inboxDrafts[rk] = val; }
function onInboxKeydown(ev, n, p, id, rk) {
  if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); inboxSend(n, p, id, rk); }
}
async function openInboxModal() {
  document.getElementById('inboxModal').classList.add('open');
  const body = document.getElementById('inboxBody');
  const urgent = allSessionPanes.filter(p => p.status === 'waiting_input' || p.status === 'error');
  const doneUnread = allSessionPanes.filter(p => p.status === 'done' && (typeof isPaneUnread === 'function' ? isPaneUnread(p) : true));
  const uc = document.getElementById('inboxUrgentCnt'); if (uc) uc.textContent = String(urgent.length);
  const dc = document.getElementById('inboxDoneCnt'); if (dc) dc.textContent = String(doneUnread.length);
  const mb = document.getElementById('inboxMarkAllBtn'); if (mb) mb.style.display = (inboxActiveTab === 'done' && doneUnread.length) ? 'inline-flex' : 'none';
  if (inboxActiveTab === 'done') {
    if (!doneUnread.length) { body.innerHTML = '<div class="empty" style="padding:36px">所有已完工会话均已查阅</div>'; return; }
    body.innerHTML = doneUnread.map(p => {
      const sum = String(p.last_summary || '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').trim().slice(-320);
      return `<div class="inbox-card">
        <div class="row" style="justify-content:space-between;flex-wrap:wrap"><div class="row"><span class="badge done">已完成</span><b>${esc(p.session)}</b><span class="node-tag${p.node_id!=='local'?' remote':''}">${esc(p.node_id)}</span><span class="tool-tag">${esc(p.tool)}</span></div><div class="row" style="gap:6px"><button class="btn btn-sm" onclick="markPaneRead('${esc(p.remote_key)}');openInboxModal()">标记已读</button><button class="btn btn-sm btn-primary" onclick="closeModals();selectPane('${esc(p.remote_key)}')">打开</button></div></div>
        <div class="inbox-pre" style="white-space:pre-wrap">${esc(sum || p.title || '任务已完成')}</div>
      </div>`;
    }).join('');
    return;
  }
  if (!urgent.length) { body.innerHTML = '<div class="empty" style="padding:36px">当前所有节点均无待审批或异常会话</div>'; return; }
  body.innerHTML = '<div style="color:var(--muted);padding:12px">加载上下文...</div>';
  const cards = await Promise.all(urgent.map(async p => {
    const t = await apiGet(`/api/tail?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&lines=12`);
    const ctxHtml = (t && t.ok && t.html) ? t.html : esc((t && t.text) || p.last_summary || '');
    const id = 'ib_' + p.remote_key.replace(/[^a-zA-Z0-9_]/g,'_');
    const saved = esc(inboxDrafts[p.remote_key] || '');
    return `<div class="inbox-card${p.status==='error'?' err':''}">
      <div class="row" style="justify-content:space-between;flex-wrap:wrap"><div class="row"><span class="badge ${esc(p.status)}">${STATE_LABEL[p.status]||p.status}</span><b>${esc(p.session)}</b><span class="node-tag${p.node_id!=='local'?' remote':''}">${esc(p.node_id)}</span><span class="tool-tag">${esc(p.tool)}</span></div><button class="btn btn-sm" onclick="closeModals();selectPane('${esc(p.remote_key)}')">打开</button></div>
      <div class="inbox-pre">${ctxHtml}</div>
      <div class="row" style="flex-wrap:wrap;gap:5px"><button class="btn btn-sm btn-ok" onclick="inboxApprove('${esc(p.node_id)}','${esc(p.pane_id)}','y')">批准 y</button><button class="btn btn-sm btn-warn" onclick="inboxApprove('${esc(p.node_id)}','${esc(p.pane_id)}','n')">拒绝 n</button><button class="kbtn" onclick="inboxKey('${esc(p.node_id)}','${esc(p.pane_id)}','1')">1</button><button class="kbtn" onclick="inboxKey('${esc(p.node_id)}','${esc(p.pane_id)}','2')">2</button><button class="kbtn" onclick="inboxKey('${esc(p.node_id)}','${esc(p.pane_id)}','enter')">Enter</button><button class="btn btn-sm btn-danger" onclick="inboxKey('${esc(p.node_id)}','${esc(p.pane_id)}','c-c')">Ctrl-C</button><input class="input" id="${id}" value="${saved}" oninput="onInboxDraftInput('${esc(p.remote_key)}',this.value)" onkeydown="onInboxKeydown(event,'${esc(p.node_id)}','${esc(p.pane_id)}','${id}','${esc(p.remote_key)}')" placeholder="快速回复 (Enter 发送)..." style="flex:1;min-width:130px;padding:4px 8px"><button class="btn btn-sm btn-primary" onclick="inboxSend('${esc(p.node_id)}','${esc(p.pane_id)}','${id}','${esc(p.remote_key)}')">发送</button></div>
    </div>`;
  }));
  body.innerHTML = cards.join('');
}
async function inboxApprove(n,p,d){ await apiCmd('approve',{target:p,decision:d},n); setTimeout(async()=>{await fetchPanes();openInboxModal();},450); }
async function inboxKey(n,p,k){ await apiCmd('send_key',{target:p,key:k},n,true); setTimeout(async()=>{await fetchPanes();openInboxModal();},350); }
async function inboxSend(n,p,id,rk){ const el=document.getElementById(id); const txt=(el?el.value:'')||''; if(!txt.trim())return; const res=await apiCmd('send',{target:p,text:txt,force:true},n); if(res&&res.ok&&rk) delete inboxDrafts[rk]; setTimeout(async()=>{await fetchPanes();openInboxModal();},500); }

const TERM_OVERLAY_CMDS = new Set([
  '/status','/usage','/cost','/context','/quota','/credits',
  '/config','/settings','/permissions','/approvals','/sandbox',
  '/mcp','/hooks','/plugin','/plugins','/marketplace','/memory',
  '/resume','/rewind','/checkpoint','/fork','/rename','/title',
  '/agents','/tasks','/worktrees','/projects','/add-dir',
  '/doctor','/debug','/changelog','/release-notes','/keybindings',
  '/voice','/thinking','/theme','/vim','/output-style','/cache',
  '/codesearch','/remote-control','/ultrareview','/feedback','/bug',
  '/btw','/side','/skills','/help','/model','/effort','/login','/logout',
]);
let cachedModels = [];
let modelCatalogCache = {};
let activeModelCatalog = null;
let modelFlatItems = [];
let modelKbIdx = -1;
let modelOptHint = {}; // { key: { model, effort, ts } }

function shortModelLabel(mid) {
  let s = String(mid || '').trim();
  if (!s) return '';
  if (/^<.*>$/.test(s)) return '';
  s = s.replace(/-\d{4}$/, ''); // trim short date suffix like -1214 in trigger pill only
  return s.length > 22 ? s.slice(0, 20) + '…' : s;
}
function setModelButtonLabel(tool, modelId, effort) {
  const btn = document.getElementById('modelPickBtn');
  const txt = document.getElementById('modelPickTxt');
  if (!btn || !txt) return;
  const p = currentPane();
  const opt = p && modelOptHint[p.remote_key];
  if (opt && (Date.now() - opt.ts) < 25000) {
    if (!modelId && opt.model) modelId = opt.model;
    if (opt.model && modelId && modelId.toLowerCase() !== opt.model.toLowerCase() && (Date.now() - opt.ts) < 12000) modelId = opt.model;
    if (opt.effort) effort = opt.effort;
  }
  const t = String(tool || (p && p.tool) || '').toLowerCase();
  btn.setAttribute('data-tool', t);
  let disp = shortModelLabel(modelId);
  if (t === 'agy' && disp && effort) {
    disp = disp.replace(/-(?:low|medium|high|xhigh|max)$/i, '');
  }
  if (!disp) txt.textContent = '模型';
  else txt.textContent = effort ? `${disp} · ${effort}` : disp;
  btn.title = modelId ? `当前模型: ${modelId}${effort ? ' · ' + effort : ''}（点击切换）` : '切换模型与推理强度';
}
function positionModelPop() {
  const pop = document.getElementById('modelPop');
  const btn = document.getElementById('modelPickBtn');
  if (!pop || !btn || window.innerWidth <= 860) return;
  const r = btn.getBoundingClientRect();
  const pw = Math.min(436, window.innerWidth - 20);
  let left = r.left;
  if (left + pw > window.innerWidth - 10) left = Math.max(10, window.innerWidth - pw - 10);
  const bottom = Math.max(10, window.innerHeight - r.top + 8);
  const availH = Math.max(240, window.innerHeight - bottom - 16);
  pop.style.left = left + 'px';
  pop.style.bottom = bottom + 'px';
  pop.style.maxHeight = availH + 'px';
  pop.style.top = 'auto';
  pop.style.right = 'auto';
}
function closeModelPop() {
  const pop = document.getElementById('modelPop');
  const bd = document.getElementById('modelBackdrop');
  const btn = document.getElementById('modelPickBtn');
  if (pop) pop.classList.remove('open');
  if (bd) bd.classList.remove('open');
  if (btn) btn.classList.remove('btn-active');
}
function toggleModelPop(ev) {
  if (ev) ev.stopPropagation();
  const pop = document.getElementById('modelPop');
  if (pop && pop.classList.contains('open')) { closeModelPop(); return; }
  openModelPop();
}
function openModelModal() { openModelPop(); }

function openNativeSlashInTerm(cmdTxt) {
  const p = currentPane(); if (!p) return;
  const targetKey = p.remote_key;
  closeModals(); closeModelPop(); closeAc();
  switchTab('tail', true);
  toggleKeypad(true);
  ipProbeTs = 0;
  apiCmd('send', { target: p.pane_id, text: cmdTxt, queue: false }, p.node_id).then(() => {
    fastPollUntil = Date.now() + 9000;
    [280, 700, 1250, 1950].forEach(ms => setTimeout(() => {
      if (selectedKey === targetKey && activeTab === 'tail') fetchTail(false);
    }, ms));
  });
}

function buildModelGroups(data, query) {
  const t = String(data.tool || '').toLowerCase();
  const cur = String(data.current_model || '');
  const curL = cur.toLowerCase();
  const q = String(query || '').trim().toLowerCase();
  const rawModels = data.models || [];
  const groups = [];
  const matchesQ = (texts) => !q || texts.some(s => String(s || '').toLowerCase().includes(q));
  const cleanDesc = (d) => {
    const s = String(d || '').trim();
    if (!s || /倍率未确认|近期使用模型|默认配置模型|当前会话模型|Claude 别名/.test(s)) return '';
    return s;
  };
  const extractMult = (label) => {
    const m = String(label || '').match(/·\s*([0-9.]+[×xX])\s*$/);
    const clean = String(label || '').replace(/\s*·\s*[0-9.]+[×xX]\s*$/, '').trim();
    return { name: clean, mult: m ? m[1].replace(/[xX]/, '×') : '' };
  };

  if (t === 'agy') {
    const famMap = new Map();
    for (const m of rawModels) {
      if (!m || !m.id || /^<.*>$/.test(String(m.id).trim())) continue;
      const mm = String(m.id || '').match(/^(.*?)-(low|medium|high|xhigh|max)$/i);
      const base = mm ? mm[1] : String(m.id || '');
      const eff = mm ? mm[2].toLowerCase() : '';
      if (!famMap.has(base)) famMap.set(base, { base, variants: [], isCur: false, desc: '' });
      const fam = famMap.get(base);
      fam.variants.push({ id: m.id, effort: eff, isCur: curL && m.id.toLowerCase() === curL });
      if (curL && m.id.toLowerCase() === curL) fam.isCur = true;
    }
    const order = { low: 0, medium: 1, high: 2, xhigh: 3, max: 4 };
    const items = [];
    for (const fam of famMap.values()) {
      fam.variants.sort((a, b) => (order[a.effort] ?? 9) - (order[b.effort] ?? 9));
      const allIds = fam.variants.map(v => v.id);
      if (!matchesQ([fam.base, ...allIds])) continue;
      const defaultVar = fam.variants.find(v => v.isCur) || fam.variants.find(v => v.effort === 'high') || fam.variants[0];
      items.push({
        id: defaultVar.id,
        name: fam.base,
        mult: '',
        desc: '',
        isCur: fam.isCur,
        variants: fam.variants.filter(v => v.effort),
        rangeTag: '',
      });
    }
    items.sort((a, b) => (b.isCur ? 1 : 0) - (a.isCur ? 1 : 0));
    if (items.length) groups.push({ title: 'agy 模型', items });
    return groups;
  }

  const pinned = [], aliases = [], rest = [];
  for (const m of rawModels) {
    if (!m || !m.id || /^<.*>$/.test(String(m.id).trim())) continue;
    const parsed = extractMult(m.label || m.id);
    const isCur = !!(curL && m.id.toLowerCase() === curL);
    const dStr = cleanDesc(m.desc);
    const effs = Array.isArray(m.efforts) ? m.efforts : [];
    const rangeTag = effs.length >= 2 ? `${effs[0]}–${effs[effs.length - 1]}` : (effs[0] || '');
    if (!matchesQ([m.id, parsed.name, dStr, ...effs])) continue;
    const item = { id: m.id, name: parsed.name || m.id, mult: parsed.mult, desc: dStr, isCur, variants: [], rangeTag, efforts: effs };
    if (isCur || /默认配置/.test(m.desc || '')) pinned.push(item);
    else if (/别名/.test(m.desc || '')) aliases.push(item);
    else rest.push(item);
  }
  if (pinned.length) groups.push({ title: '当前 / 默认', items: pinned });
  if (aliases.length) groups.push({ title: '快捷别名', items: aliases });
  if (rest.length) groups.push({ title: t === 'codex' ? '可用模型' : '全部模型', items: rest });
  return groups;
}

function renderModelPop(data) {
  activeModelCatalog = data;
  const pop = document.getElementById('modelPop');
  const toolTag = document.getElementById('modelPopTool');
  const curEl = document.getElementById('modelPopCur');
  const effBox = document.getElementById('modelPopEffort');
  const body = document.getElementById('modelPopBody');
  const countEl = document.getElementById('modelPopCount');
  const modeHint = document.getElementById('modelPopModeHint');
  const search = document.getElementById('modelSearchInput');
  if (!pop || !body) return;

  const t = String(data.tool || '').toLowerCase();
  const cur = String(data.current_model || '');
  const curEff = String(data.current_effort || '').toLowerCase();
  pop.setAttribute('data-tool', t);
  toolTag.textContent = t.toUpperCase() || 'CLI';
  toolTag.setAttribute('data-tool', t);
  curEl.textContent = cur ? (curEff ? `${cur} · ${curEff}` : cur) : '未检测到当前模型';
  setModelButtonLabel(t, cur, curEff);

  // Effort segmented control shown for ALL three CLIs (Claude: /effort, agy: model variant, Codex: /model menu)!
  const effList = data.available_efforts || [];
  if (effBox && effList.length) {
    const modeLabel = data.effort_mode === 'direct'
      ? '/effort'
      : (data.effort_mode === 'model_suffix' ? '变体' : '/model');
    effBox.style.display = 'block';
    effBox.innerHTML = `<div class="mp-effort-head"><span>思考强度${curEff ? ` · ${esc(curEff)}` : ''}</span><span>${modeLabel}</span></div>`
      + `<div class="mp-seg">${effList.map(lv => `<button type="button" class="mp-seg-btn${lv.toLowerCase()===curEff?' active':''}" onclick="applySwitchEffort('${esc(lv)}')">${esc(lv)}</button>`).join('')}</div>`;
  } else if (effBox) {
    effBox.style.display = 'none';
  }

  const groups = buildModelGroups(data, search ? search.value : '');
  modelFlatItems = [];
  let h = '';
  const curP = currentPane();
  const nodeObj = curP && curP.node_id !== 'local' ? nodes.find(n => n.node_id === curP.node_id) : null;
  if (nodeObj && latestAgentVer && nodeObj.version && nodeObj.version !== latestAgentVer) {
    const upAct = nodeObj.version === '0.1.0'
      ? `<button type="button" class="btn btn-sm btn-warn" onclick="copyUpgradeCmd()">复制升级命令</button>`
      : `<button type="button" class="btn btn-sm btn-primary" onclick="closeModelPop();upgradeRemoteNode('${esc(nodeObj.node_id)}')">升级到 v${esc(latestAgentVer)}</button>`;
    h += `<div class="mp-node-warn"><div>节点 <b>${esc(nodeObj.node_id)}</b> 当前为 v${esc(nodeObj.version)}（最新 v${esc(latestAgentVer)}），升级后才能同步完整 Claude/ducc 模型列表与中文模型切换。</div><div class="row" style="gap:6px">${upAct}<button type="button" class="btn btn-sm" onclick="openNativeSlashInTerm('/model')">打开原生 /model</button></div></div>`;
  }
  const realCount = (data.models || []).filter(m => m && m.id && !/^<.*>$/.test(String(m.id).trim())).length;
  if (t === 'claude' && realCount <= 5) {
    h += `<div style="padding:8px 10px 6px"><button type="button" class="btn btn-primary" style="width:100%;justify-content:center" onclick="openNativeSlashInTerm('/model')">打开原生 /model 菜单</button><div style="font-size:11px;color:var(--muted);margin-top:4px;text-align:center">当前节点未配置完整列表，点击直接唤起原生选择</div></div>`;
  }
  for (const g of groups) {
    h += `<div class="mp-grp">${esc(g.title)}</div>`;
    for (const it of g.items) {
      const idx = modelFlatItems.length;
      modelFlatItems.push(it);
      const multHtml = it.mult ? `<span class="mp-mult">${esc(it.mult)}</span>` : '';
      const rangeHtml = (!it.variants.length && it.rangeTag) ? `<span class="mp-mult" title="支持的推理强度">${esc(it.rangeTag)}</span>` : '';
      const varHtml = it.variants.length
        ? `<div class="mp-item-pills">${it.variants.map(v => `<button type="button" class="mp-var-btn${v.isCur?' active':''}" onclick="event.stopPropagation();applySwitchModel('${esc(v.id)}','${esc(v.effort)}')" title="${esc(v.id)}">${esc(v.effort)}</button>`).join('')}</div>`
        : rangeHtml;
      h += `<div class="mp-item${it.isCur?' active':''}${idx===modelKbIdx?' kb-focus':''}" data-mp-idx="${idx}" onclick="selectModelFlat(${idx})" onmouseenter="hoverModelFlat(${idx})">
        <div class="mp-item-l">
          <span class="mp-check">${it.isCur ? '✓' : ''}</span>
          <div style="min-width:0;flex:1">
            <div class="mp-name-row"><span class="mp-name">${esc(it.name)}</span>${multHtml}</div>
            ${it.desc ? `<div class="mp-desc" title="${esc(it.desc)}">${esc(it.desc)}</div>` : ''}
          </div>
        </div>
        ${varHtml}
      </div>`;
    }
  }
  body.innerHTML = h || '<div class="empty" style="padding:20px;font-size:12.5px">无匹配模型，可在下方输入自定义模型名切换</div>';
  if (countEl) countEl.textContent = `${modelFlatItems.length} 项`;
  if (modeHint) modeHint.textContent = '↑/↓ 移动 · Enter 切换 · Esc 关闭';
  cachedModels = data.models || [];
  positionModelPop();
}

function onModelSearchInput() {
  modelKbIdx = 0;
  if (activeModelCatalog) renderModelPop(activeModelCatalog);
}
function hoverModelFlat(idx) {
  modelKbIdx = idx;
  const body = document.getElementById('modelPopBody');
  if (!body) return;
  body.querySelectorAll('.mp-item').forEach(el => el.classList.toggle('kb-focus', Number(el.dataset.mpIdx) === idx));
}
async function selectModelFlat(idx) {
  const it = modelFlatItems[idx]; if (!it) return;
  await applySwitchModel(it.id);
}
async function openModelPop() {
  const p = currentPane(); if (!p) return;
  closeMoreMenu(); closeAc();
  const pop = document.getElementById('modelPop');
  const bd = document.getElementById('modelBackdrop');
  const btn = document.getElementById('modelPickBtn');
  const search = document.getElementById('modelSearchInput');
  const custom = document.getElementById('modelCustomInput');
  const body = document.getElementById('modelPopBody');
  if (!pop) return;
  if (search) search.value = '';
  if (custom) custom.value = '';
  modelKbIdx = -1;
  pop.setAttribute('data-tool', String(p.tool || '').toLowerCase());
  document.getElementById('modelPopTool').textContent = String(p.tool || 'CLI').toUpperCase();
  document.getElementById('modelPopTool').setAttribute('data-tool', String(p.tool || '').toLowerCase());
  pop.classList.add('open');
  if (bd) bd.classList.add('open');
  if (btn) btn.classList.add('btn-active');
  positionModelPop();

  // Instant cached render (0ms open!), then refresh silently in background.
  const cKey = `${p.node_id}::${p.tool}::${p.pane_id}`;
  if (modelCatalogCache[cKey]) {
    renderModelPop(modelCatalogCache[cKey]);
  } else {
    document.getElementById('modelPopCur').textContent = '读取中...';
    body.innerHTML = '<div style="color:var(--muted);padding:18px;text-align:center;font-size:12.5px">读取可用模型中...</div>';
  }
  if (search && window.innerWidth > 860) setTimeout(() => { try { search.focus(); } catch (_) {} }, 20);

  const data = await apiGet(`/api/models?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}`);
  if (!data || !data.ok) {
    if (!modelCatalogCache[cKey]) body.innerHTML = `<div class="empty" style="padding:18px">${esc((data&&data.error)||'读取失败')}</div>`;
    return;
  }
  modelCatalogCache[cKey] = data;
  if (pop.classList.contains('open') && selectedKey === p.remote_key) renderModelPop(data);
}
async function switchCustomModel() {
  const v = (document.getElementById('modelCustomInput').value || '').trim();
  if (!v) { toast('请输入模型名', true); return; }
  await applySwitchModel(v);
}
async function applySwitchEffort(eff) {
  const p = currentPane(); if (!p) return;
  const d = await apiCmd('switch_effort', { target: p.pane_id, effort: eff });
  if (d && d.ok) {
    closeModelPop(); closeModals();
    modelOptHint[p.remote_key] = { model: (activeModelCatalog && activeModelCatalog.current_model) || '', effort: eff, ts: Date.now() };
    setModelButtonLabel(p.tool, (activeModelCatalog && activeModelCatalog.current_model) || '', eff);
    fastPollUntil = Date.now() + 8000;
    if (d.open_terminal) {
      switchTab('tail', true);
      toggleKeypad(true);
      setTimeout(() => fetchTail(false), 320);
      setTimeout(() => fetchTail(false), 900);
    } else {
      setTimeout(() => { fetchPanes(); refreshActiveTab(); }, 500);
    }
  }
}
async function applySwitchModel(modelId, effortHint) {
  const p = currentPane(); if (!p) return;
  const d = await apiCmd('switch_model', { target: p.pane_id, model: modelId });
  if (d && d.ok) {
    closeModelPop(); closeModals();
    fastPollUntil = Date.now() + 8000;
    const eff = effortHint || ((String(p.tool || '').toLowerCase() === 'agy' && (String(modelId).match(/-(low|medium|high|xhigh|max)$/i) || [])[1]) || '').toLowerCase();
    modelOptHint[p.remote_key] = { model: modelId, effort: eff, ts: Date.now() };
    setModelButtonLabel(p.tool, modelId, eff);
    setTimeout(() => { fetchPanes(); refreshActiveTab(); }, 500);
  }
}
function fmtResetCountdown(tsSec) {
  const ts = Number(tsSec || 0);
  if (!ts) return '';
  const diff = Math.floor(ts - Date.now() / 1000);
  if (diff <= 0) return '即将重置';
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  if (d > 0) return `${d}天${h}h后重置`;
  if (h > 0) return `${h}h${m}m后重置`;
  return `${Math.max(1, m)}m后重置`;
}
