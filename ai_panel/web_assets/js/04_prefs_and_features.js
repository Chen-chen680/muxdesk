/* ---- Persistent server sync helpers (SQLite-backed prefs & bookmarks) ---- */
let _prefsReady = false;
let _suppressPrefSync = false;
let _prefSyncTimer = null;
let _pendingPrefPatch = {};
async function apiPostJson(url, body) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'ai-panel' },
      body: JSON.stringify(body || {}),
    });
    if (res.status === 401) { window.location.href = '/login'; return null; }
    return await res.json();
  } catch (_) {
    return null;
  }
}
function syncPrefsPatch(patch) {
  if (!_prefsReady || _suppressPrefSync || !patch) return;
  Object.assign(_pendingPrefPatch, patch);
  clearTimeout(_prefSyncTimer);
  _prefSyncTimer = setTimeout(() => {
    const body = _pendingPrefPatch;
    _pendingPrefPatch = {};
    apiPostJson('/api/prefs', body);
  }, 180);
}
async function syncStateFromServer() {
  try {
    const pr = await apiGet('/api/prefs');
    if (pr && pr.ok && pr.prefs) {
      const p = pr.prefs;
      _suppressPrefSync = true;
      try {
        if (typeof p.theme === 'string' && _THEMES.includes(p.theme)) applyTheme(p.theme);
        if (typeof p.font_fam === 'string' && _FONT_FAMS.some(x => x.id === p.font_fam)) curFontFam = p.font_fam;
        if (p.font_size != null && !isNaN(parseFloat(p.font_size))) {
          curFontSize = Math.max(11, Math.min(22, parseFloat(p.font_size)));
        }
        applyFontPrefs();
        if (p.md_bar !== undefined) {
          mdBarOpen = !!p.md_bar && p.md_bar !== '0';
          try { localStorage.setItem('aip_md_bar', mdBarOpen ? '1' : '0'); } catch (_) {}
          applyMdBarState();
        }
        if (p.prompts_open !== undefined) {
          promptsPanelOpen = !!p.prompts_open && p.prompts_open !== '0';
          try { localStorage.setItem('ai_panel_prompts_open', promptsPanelOpen ? '1' : '0'); } catch (_) {}
          lastPromptsSig = '';
          renderPromptOutline();
        }
        if (Array.isArray(p.pinned_keys)) {
          pinnedKeys = p.pinned_keys.map(x => String(x || '')).filter(Boolean).slice(0, 50);
          renderList();
        }
        if (typeof p.sort_mode === 'string' && typeof _VALID_SORT_MODES !== 'undefined' && _VALID_SORT_MODES.has(p.sort_mode)) {
          sortMode = p.sort_mode;
          try { localStorage.setItem(_SORT_KEY, sortMode); } catch (_) {}
          renderList();
        }
      } finally {
        _suppressPrefSync = false;
      }
    }
  } catch (_) {}
  try {
    const br = await apiGet('/api/bookmarks');
    if (br && br.ok && Array.isArray(br.bookmarks)) {
      if (br.bookmarks.length > 0) {
        bookmarks = br.bookmarks;
        saveBookmarks();
      } else if (bookmarks.length > 0) {
        const sr = await apiPostJson('/api/bookmarks', { action: 'sync', bookmarks });
        if (sr && sr.ok && Array.isArray(sr.bookmarks)) {
          bookmarks = sr.bookmarks;
          saveBookmarks();
        }
      }
    }
  } catch (_) {}
  _prefsReady = true;
}

/* ---- Font family & size controls ---- */
const _FONT_FAMS = [
  { id: 'sans', label: '无衬线', css: '-apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif' },
  { id: 'serif', label: '衬线阅读', css: '"Songti SC", "Noto Serif CJK SC", "STSong", Georgia, "Times New Roman", serif' },
  { id: 'mono', label: '等宽极客', css: '"JetBrains Mono", "Sarasa Mono SC", "Fira Code", "Noto Sans Mono CJK SC", ui-monospace, Menlo, monospace' },
  { id: 'system', label: '系统默认', css: 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif' },
];
const _FONT_SIZES = [12, 13, 14, 15, 16, 18];
let curFontFam = (function(){ try { return localStorage.getItem('aip_font_fam') || 'sans'; } catch (_) { return 'sans'; } })();
let curFontSize = (function(){ try { const v = parseFloat(localStorage.getItem('aip_font_size')); return (!isNaN(v) && v >= 11 && v <= 22) ? v : 14.5; } catch (_) { return 14.5; } })();
function applyFontPrefs() {
  const fam = _FONT_FAMS.find(x => x.id === curFontFam) || _FONT_FAMS[0];
  document.documentElement.style.setProperty('--chat-font', fam.css);
  document.documentElement.style.setProperty('--chat-font-size', curFontSize + 'px');
  const sv = document.getElementById('fontSizeVal'); if (sv) sv.textContent = curFontSize + 'px';
  const fg = document.getElementById('fontFamGrid');
  if (fg) fg.innerHTML = _FONT_FAMS.map(x => `<button type="button" class="font-fam-btn${x.id===fam.id?' active':''}" style="font-family:${x.css.replace(/"/g,"'")}" onclick="setFontFam('${x.id}')">${x.label}</button>`).join('');
  const sp = document.getElementById('fontSzPills');
  if (sp) sp.innerHTML = _FONT_SIZES.map(sz => `<button type="button" class="font-sz-pill${Math.abs(curFontSize-sz)<0.51?' active':''}" onclick="setFontSize(${sz})">${sz}</button>`).join('');
  try { localStorage.setItem('aip_font_fam', fam.id); localStorage.setItem('aip_font_size', String(curFontSize)); } catch (_) {}
  syncPrefsPatch({ font_fam: fam.id, font_size: curFontSize });
}
function setFontFam(id) { curFontFam = id; applyFontPrefs(); }
function setFontSize(sz) { curFontSize = Math.max(11, Math.min(22, Number(sz) || 14.5)); applyFontPrefs(); }
function stepFontSize(d) { curFontSize = Math.max(11, Math.min(22, Math.round((curFontSize + d) * 2) / 2)); applyFontPrefs(); }
function toggleFontMenu(ev) {
  if (ev) ev.stopPropagation();
  const m = document.getElementById('fontMenu'); if (!m) return;
  const open = !m.classList.contains('open');
  if (open) { closeThemeMenu(); closeMoreMenu(); closeModelPop(); applyFontPrefs(); }
  m.classList.toggle('open', open);
}
function closeFontMenu() { const m = document.getElementById('fontMenu'); if (m) m.classList.remove('open'); }
applyFontPrefs();

/* ---- Reply text bookmarks / favorites (localStorage) ---- */
const _FAV_KEY = 'aip_bookmarks_v1';
let bookmarks = (function(){ try { const arr = JSON.parse(localStorage.getItem(_FAV_KEY) || '[]'); return Array.isArray(arr) ? arr : []; } catch (_) { return []; } })();
let favScope = 'all', pendingSelFavText = '';
function saveBookmarks() {
  if (bookmarks.length > 200) bookmarks = bookmarks.slice(0, 200);
  try { localStorage.setItem(_FAV_KEY, JSON.stringify(bookmarks)); } catch (_) {}
  updateFavCount();
}
function updateFavCount() {
  const c = document.getElementById('favCount');
  if (c) c.textContent = String(bookmarks.length);
  const mc = document.getElementById('favModalCnt');
  if (mc) mc.textContent = bookmarks.length ? `(${bookmarks.length})` : '';
}
function _bmKey(rKey, txt) {
  return String(rKey || '') + '::' + String(txt || '').trim().slice(0, 120);
}
function isBookmarked(rKey, txt) {
  const k = _bmKey(rKey, txt);
  return bookmarks.some(b => b.sig === k);
}
function addBookmarkRecord(text, role, ts, isSnippet, paneOverride) {
  const p = paneOverride || currentPane(); if (!p) return false;
  const raw = String(text || '').trim();
  if (!raw) return false;
  const sig = _bmKey(p.remote_key, raw);
  const existingIdx = bookmarks.findIndex(b => b.sig === sig);
  if (existingIdx >= 0) {
    const removed = bookmarks[existingIdx];
    bookmarks.splice(existingIdx, 1);
    saveBookmarks();
    apiPostJson('/api/bookmarks', { action: 'delete', id: removed.id || '', sig });
    return false;
  }
  const rec = {
    id: Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    sig,
    remote_key: p.remote_key,
    node_id: p.node_id,
    session: p.session,
    tool: p.tool,
    role: role || 'assistant',
    snippet: !!isSnippet,
    text: raw.slice(0, 12000),
    ts: ts || new Date().toISOString(),
    saved_at: Date.now(),
  };
  bookmarks.unshift(rec);
  saveBookmarks();
  apiPostJson('/api/bookmarks', { action: 'add', bookmark: rec });
  return true;
}
function toggleMsgBookmark(mid, role, ts, btn) {
  const txt = msgCopyStore[mid] || '';
  const added = addBookmarkRecord(txt, role, ts, false);
  if (btn) {
    btn.classList.toggle('active', added);
    btn.textContent = added ? '★ 已收藏' : '☆ 收藏';
    btn.title = added ? '取消收藏' : '收藏此条消息';
  }
  toast(added ? '已收藏' : '已取消收藏');
}
function hideSelFavPill() {
  const pill = document.getElementById('selFavPill');
  if (pill) pill.classList.remove('show');
  pendingSelFavText = '';
}
function saveSelectionBookmark() {
  if (!pendingSelFavText) return;
  const added = addBookmarkRecord(pendingSelFavText, 'assistant', new Date().toISOString(), true);
  toast(added ? '已收藏选中文字' : '已取消收藏');
  hideSelFavPill();
  try { window.getSelection().removeAllRanges(); } catch (_) {}
}
document.addEventListener('mouseup', () => {
  setTimeout(() => {
    const sel = window.getSelection();
    const pill = document.getElementById('selFavPill');
    const tb = document.getElementById('transcriptBox');
    if (!sel || !pill || !tb || sel.isCollapsed || !activeTab || activeTab !== 'transcript') { hideSelFavPill(); return; }
    const txt = String(sel.toString() || '').trim();
    if (txt.length < 4 || txt.length > 6000) { hideSelFavPill(); return; }
    const anc = sel.anchorNode;
    if (!anc || !tb.contains(anc.nodeType === 1 ? anc : anc.parentElement)) { hideSelFavPill(); return; }
    const r = sel.getRangeAt(0).getBoundingClientRect();
    if (!r || (!r.width && !r.height)) { hideSelFavPill(); return; }
    pendingSelFavText = txt;
    pill.style.left = Math.max(12, Math.min(window.innerWidth - 110, r.left + r.width / 2 - 48)) + 'px';
    pill.style.top = Math.max(12, r.top - 36) + 'px';
    pill.classList.add('show');
  }, 15);
});
function openFavModal() {
  closeFontMenu(); closeThemeMenu(); closeModelPop();
  document.getElementById('favSearch').value = '';
  document.getElementById('favModal').classList.add('open');
  renderFavModal();
}
function setFavScope(sc) {
  favScope = sc;
  document.getElementById('favScopeAll').classList.toggle('btn-active', sc === 'all');
  document.getElementById('favScopeCur').classList.toggle('btn-active', sc === 'current');
  renderFavModal();
}
function renderFavModal() {
  updateFavCount();
  const body = document.getElementById('favBody'); if (!body) return;
  const q = (document.getElementById('favSearch').value || '').trim().toLowerCase();
  const p = currentPane();
  let items = bookmarks.slice();
  if (favScope === 'current' && p) items = items.filter(b => b.remote_key === p.remote_key);
  if (q) items = items.filter(b => (b.text || '').toLowerCase().includes(q) || (b.session || '').toLowerCase().includes(q));
  if (!items.length) { body.innerHTML = '<div class="empty" style="padding:32px">暂无收藏（悬停消息点「☆ 收藏」，或划选回复文字直接收藏）</div>'; return; }
  codeCopyStore = [];
  body.innerHTML = items.map(b => {
    const dt = b.saved_at ? new Date(b.saved_at).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    const hasPane = allSessionPanes.some(x => x.remote_key === b.remote_key);
    return `<div class="fav-card">
      <div class="fav-head">
        <span class="row" style="gap:6px"><b style="color:var(--heading)">${esc(b.session || '-')}</b><span class="tool-tag" data-tool="${esc(b.tool||'')}">${esc(b.tool||'cli')}</span>${b.snippet?'<span class="node-tag">摘录</span>':''}<span>${esc(dt)}</span></span>
        <span class="row" style="gap:5px">${hasPane?`<button class="btn btn-sm" onclick="closeModals();selectPane('${esc(b.remote_key)}')">打开</button>`:''}<button class="btn btn-sm" onclick="copyBookmark('${esc(b.id)}')">复制</button><button class="btn btn-sm btn-danger" onclick="deleteBookmark('${esc(b.id)}')">删除</button></span>
      </div>
      <div class="fav-body md-view">${renderMarkdownRich(b.text || '', false)}</div>
    </div>`;
  }).join('');
}
function copyBookmark(id) {
  const b = bookmarks.find(x => x.id === id);
  if (b) copyText(b.text, '已复制');
}
function deleteBookmark(id) {
  const found = bookmarks.find(x => x.id === id);
  bookmarks = bookmarks.filter(x => x.id !== id);
  saveBookmarks();
  apiPostJson('/api/bookmarks', { action: 'delete', id: id || '', sig: found ? (found.sig || '') : '' });
  renderFavModal();
}
function clearBookmarks() {
  if (!bookmarks.length) return;
  bookmarks = [];
  saveBookmarks();
  apiPostJson('/api/bookmarks', { action: 'clear' });
  renderFavModal();
  toast('已清空收藏');
}
function exportBookmarksMd() {
  if (!bookmarks.length) { toast('暂无收藏', true); return; }
  const md = bookmarks.map(b => `## ${b.session || '-'} (${b.tool || 'cli'})\n\n${b.text}\n`).join('\n---\n\n');
  copyText(md, '已复制全部收藏 Markdown');
}
updateFavCount();

const _THEME_DEFS = [
  { id: 'graphite', label: '石墨', group: 'dark', swatch: '#18181b', metaBg: '#111113' },
  { id: 'slate', label: '靛青', group: 'dark', swatch: '#1e293b', metaBg: '#0f172a' },
  { id: 'tokyo', label: '东京夜', group: 'dark', swatch: '#24283b', metaBg: '#16161e' },
  { id: 'nord', label: '极光', group: 'dark', swatch: '#4c566a', metaBg: '#242933' },
  { id: 'gruvbox', label: '暖炭', group: 'dark', swatch: '#d79921', metaBg: '#1d2021' },
  { id: 'vscode-dark-modern', label: 'Dark Modern', group: 'vscode', swatch: '#0078d4', metaBg: '#181818' },
  { id: 'vscode-dark-plus', label: 'Dark+ Classic', group: 'vscode', swatch: '#007acc', metaBg: '#1e1e1e' },
  { id: 'monokai', label: 'Monokai', group: 'vscode', swatch: '#a6e22e', metaBg: '#1e1f1c' },
  { id: 'dracula', label: 'Dracula', group: 'vscode', swatch: '#bd93f9', metaBg: '#21222c' },
  { id: 'one-dark-pro', label: 'One Dark Pro', group: 'vscode', swatch: '#61afef', metaBg: '#21252b' },
  { id: 'github-dark', label: 'GitHub Dark', group: 'vscode', swatch: '#58a6ff', metaBg: '#010409' },
  { id: 'solarized-dark', label: 'Solarized Dark', group: 'vscode', swatch: '#2aa198', metaBg: '#00212b' },
  { id: 'catppuccin-mocha', label: 'Catppuccin Mocha', group: 'vscode', swatch: '#cba6f7', metaBg: '#181825' },
  { id: 'material-palenight', label: 'Palenight', group: 'vscode', swatch: '#c792ea', metaBg: '#1f2233' },
  { id: 'abyss', label: 'Abyss', group: 'vscode', swatch: '#2b3c5d', metaBg: '#051336' },
  { id: 'night-owl', label: 'Night Owl', group: 'vscode', swatch: '#7fdbca', metaBg: '#01111d' },
  { id: 'synthwave84', label: "SynthWave '84", group: 'vscode', swatch: '#ff7edb', metaBg: '#1f1c2e' },
  { id: 'paper', label: '暖纸', group: 'light', swatch: '#f4f1ea', metaBg: '#f4f1ea' },
  { id: 'daylight', label: '晴空', group: 'light', swatch: '#ffffff', metaBg: '#f5f7fa' },
  { id: 'mint', label: '薄荷护眼', group: 'light', swatch: '#dcece2', metaBg: '#eef4f0' },
];
const _THEMES = _THEME_DEFS.map(x => x.id);
function renderThemeMenu(activeId) {
  const menu = document.getElementById('themeMenu');
  if (!menu) return;
  const dark = _THEME_DEFS.filter(x => x.group === 'dark');
  const vscode = _THEME_DEFS.filter(x => x.group === 'vscode');
  const light = _THEME_DEFS.filter(x => x.group === 'light');
  const mk = (x) => `<button type="button" class="theme-opt${x.id===activeId?' active':''}" onclick="selectTheme('${x.id}')"><span class="theme-opt-l"><span class="theme-swatch" style="background:${x.swatch}"></span><span>${x.label}</span></span>${x.id===activeId?'<span class="theme-chk">✓</span>':''}</button>`;
  menu.innerHTML = `<div class="theme-grp">深色</div>${dark.map(mk).join('')}<div class="theme-grp">VS Code 经典深色</div>${vscode.map(mk).join('')}<div class="theme-grp">浅色</div>${light.map(mk).join('')}`;
}
function applyTheme(t) {
  const def = _THEME_DEFS.find(x => x.id === t) || _THEME_DEFS[0];
  document.documentElement.setAttribute('data-theme', def.id);
  try { localStorage.setItem('aip_theme', def.id); } catch (_) {}
  const lbl = document.getElementById('themeLabel');
  const sw = document.getElementById('themeSwatch');
  if (lbl) lbl.textContent = def.label;
  if (sw) sw.style.background = def.swatch;
  const metaTc = document.querySelector('meta[name="theme-color"]');
  if (metaTc) metaTc.setAttribute('content', def.metaBg || (def.group === 'light' ? '#f4f1ea' : '#111113'));
  renderThemeMenu(def.id);
  syncPrefsPatch({ theme: def.id });
}
function toggleThemeMenu(ev) {
  if (ev) ev.stopPropagation();
  const menu = document.getElementById('themeMenu');
  if (!menu) return;
  const open = !menu.classList.contains('open');
  if (open) { closeMoreMenu(); closeModelPop(); closeFontMenu(); }
  menu.classList.toggle('open', open);
}
function closeThemeMenu() {
  const menu = document.getElementById('themeMenu');
  if (menu) menu.classList.remove('open');
}
function selectTheme(id) { applyTheme(id); closeThemeMenu(); }
function cycleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'graphite';
  applyTheme(_THEMES[(_THEMES.indexOf(cur) + 1) % _THEMES.length]);
}
applyTheme((function(){ try { return localStorage.getItem('aip_theme') || 'graphite'; } catch (_) { return 'graphite'; } })());

/* ---- Global Cmd/Ctrl+K Command Palette ---- */
let cmdPaletteItems = [];
let cmdPaletteActive = 0;

function openCmdPalette() {
  closeFontMenu(); closeThemeMenu(); closeModelPop(); closeMoreMenu();
  const bg = document.getElementById('cmdPalette');
  const inp = document.getElementById('cmdInput');
  if (!bg || !inp) return;
  inp.value = '';
  bg.classList.add('open');
  renderCmdPalette(true);
  setTimeout(() => inp.focus(), 10);
}
function closeCmdPalette() {
  const bg = document.getElementById('cmdPalette');
  if (bg) bg.classList.remove('open');
}
function onCmdBackdropClick(ev) {
  if (ev && ev.target && ev.target.id === 'cmdPalette') closeCmdPalette();
}
function buildCmdItems(qRaw) {
  const q = String(qRaw || '').trim().toLowerCase();
  const match = (...parts) => !q || parts.some(x => String(x || '').toLowerCase().includes(q));
  const out = [];
  const p = currentPane();

  const actions = [
    { group: '快捷操作', label: '新建会话', sub: 'New Session', kw: 'new create session', run: () => openNewModal() },
    { group: '快捷操作', label: '新建多窗布局 (2/3/4 窗)', sub: 'Split Layout', kw: 'layout split grid multi tile 分屏 布局 并列 四格', run: () => openLayoutModal() },
    { group: '快捷操作', label: '折叠/展开左侧边栏', sub: 'Ctrl/Cmd+\\', kw: 'sidebar collapse toggle 侧边栏 折叠 展开', run: () => toggleLeftSidebar() },
    { group: '快捷操作', label: '浏览产物 (/artifact)', sub: 'Artifacts / Plans', kw: 'artifact artifacts plan walkthrough agy claude', run: () => openArtifactBrowser(), needPane: true },
    { group: '快捷操作', label: '交接摘要（跨会话/跨节点）', sub: 'Handoff', kw: 'handoff summary export send', run: () => openHandoffModal(), needPane: true },
    { group: '快捷操作', label: '打开用量与额度', sub: 'Usage', kw: 'usage quota status weekly', run: () => openStatusModal(), needPane: true },
    { group: '快捷操作', label: '切换模型', sub: 'Model', kw: 'model switch effort', run: () => toggleModelPop(), needPane: true },
    { group: '快捷操作', label: '终端查找', sub: 'Ctrl/Cmd+F', kw: 'find search terminal grep', run: () => openTermSearch(), needPane: true },
    { group: '快捷操作', label: '切换到对话视图', sub: 'Transcript', kw: 'chat transcript markdown', run: () => switchTab('transcript'), needPane: true },
    { group: '快捷操作', label: '切换到终端视图', sub: 'Terminal', kw: 'terminal tail raw', run: () => switchTab('tail'), needPane: true },
    { group: '快捷操作', label: '查看收藏', sub: `${bookmarks.length} 条`, kw: 'bookmark fav star', run: () => openFavModal() },
    { group: '快捷操作', label: '导出全部收藏 Markdown', sub: 'Copy MD', kw: 'export bookmark markdown', run: () => exportBookmarksMd() },
    { group: '快捷操作', label: '节点管理', sub: `${nodes.length || 1} 节点`, kw: 'node agent update', run: () => openNodesModal() },
    { group: '快捷操作', label: '键盘快捷键速查', sub: '?', kw: 'shortcut keyboard hotkey help', run: () => openShortcutsModal() },
    { group: '快捷操作', label: '刷新当前会话', sub: 'Refresh', kw: 'refresh reload', run: () => { fetchNodes(); fetchPanes(); refreshActiveTab(); } },
  ];
  for (const a of actions) {
    if (a.needPane && !p) continue;
    if (match(a.label, a.sub, a.kw)) out.push(a);
  }

  const orderedPanes = allSessionPanes.slice().sort((a, b) => {
    const pa = isPanePinned(a.remote_key) ? 0 : 1;
    const pb = isPanePinned(b.remote_key) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const ua = (a.status === 'waiting_input' || a.status === 'error') ? 0 : (a.status === 'shell' ? 2 : 1);
    const ub = (b.status === 'waiting_input' || b.status === 'error') ? 0 : (b.status === 'shell' ? 2 : 1);
    return (ua - ub) || (typeof comparePanesBase === 'function' ? comparePanesBase(a, b) : 0);
  });
  for (const x of orderedPanes) {
    if (match(x.session, x.node_id, x.tool, x.cwd, x.title, x.status)) {
      const pinMark = isPanePinned(x.remote_key) ? '★ ' : '';
      out.push({
        group: '会话',
        label: pinMark + x.session,
        sub: `${x.node_id} · ${x.tool} · ${STATE_LABEL[x.status] || x.status}`,
        dot: x.status,
        run: () => selectPane(x.remote_key),
      });
    }
  }

  if (p && lastTranscriptPrompts.length) {
    for (const pr of lastTranscriptPrompts.slice(0, 20)) {
      const txt = pr.text.replace(/\s+/g, ' ').trim();
      if (match(txt, '提问', 'prompt')) {
        out.push({
          group: '当前会话提问',
          label: `#${pr.num} ${txt.slice(0, 72)}`,
          sub: '跳转',
          run: () => { switchTab('transcript'); setTimeout(() => jumpToPrompt(pr.idx), 80); },
        });
      }
    }
  }

  for (const b of bookmarks.slice(0, 30)) {
    const txt = String(b.text || '').replace(/\s+/g, ' ').trim();
    if (match(txt, b.session, b.tool, '收藏', 'bookmark')) {
      out.push({
        group: '收藏',
        label: txt.slice(0, 72),
        sub: `${b.session || '-'} · ${b.tool || 'cli'}`,
        run: () => { openFavModal(); const fs = document.getElementById('favSearch'); if (fs) { fs.value = txt.slice(0, 20); renderFavModal(); } },
      });
    }
  }

  for (const t of _THEME_DEFS) {
    if (match(t.label, t.id, t.group, '主题', 'theme')) {
      out.push({
        group: '主题',
        label: `主题：${t.label}`,
        sub: t.group === 'light' ? '浅色' : '深色',
        swatch: t.swatch,
        run: () => applyTheme(t.id),
      });
    }
  }
  for (const f of _FONT_FAMS) {
    if (match(f.label, f.id, '字体', 'font')) {
      out.push({
        group: '字体',
        label: `字体：${f.label}`,
        sub: f.id,
        run: () => setFontFam(f.id),
      });
    }
  }
  return out.slice(0, 60);
}
function renderCmdPalette(resetIdx) {
  const inp = document.getElementById('cmdInput');
  const list = document.getElementById('cmdList');
  if (!inp || !list) return;
  cmdPaletteItems = buildCmdItems(inp.value);
  if (resetIdx) cmdPaletteActive = 0;
  if (cmdPaletteActive >= cmdPaletteItems.length) cmdPaletteActive = Math.max(0, cmdPaletteItems.length - 1);
  if (!cmdPaletteItems.length) {
    list.innerHTML = '<div class="cmd-empty">无匹配项</div>';
    return;
  }
  let html = '', prevGrp = '';
  cmdPaletteItems.forEach((it, idx) => {
    if (it.group !== prevGrp) {
      prevGrp = it.group;
      html += `<div class="cmd-grp">${esc(it.group)}</div>`;
    }
    const lead = it.dot ? `<span class="dot ${esc(it.dot)}"></span>`
      : (it.swatch ? `<span class="theme-swatch" style="background:${it.swatch}"></span>` : '');
    html += `<button type="button" class="cmd-item${idx === cmdPaletteActive ? ' active' : ''}" onclick="execCmdItem(${idx})">`
      + `<span class="cmd-item-l">${lead}<span class="cmd-item-t">${esc(it.label)}</span></span>`
      + `<span class="cmd-item-sub">${esc(it.sub || '')}</span></button>`;
  });
  list.innerHTML = html;
  const actEl = list.querySelector('.cmd-item.active');
  if (actEl) { try { actEl.scrollIntoView({ block: 'nearest' }); } catch (_) {} }
}
function execCmdItem(idx) {
  const it = cmdPaletteItems[idx];
  closeCmdPalette();
  if (it && typeof it.run === 'function') it.run();
}
(function bindCmdKeys(){
  const inp = document.getElementById('cmdInput');
  if (!inp) return;
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (cmdPaletteItems.length) { cmdPaletteActive = (cmdPaletteActive + 1) % cmdPaletteItems.length; renderCmdPalette(false); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (cmdPaletteItems.length) { cmdPaletteActive = (cmdPaletteActive - 1 + cmdPaletteItems.length) % cmdPaletteItems.length; renderCmdPalette(false); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      execCmdItem(cmdPaletteActive);
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation(); closeCmdPalette();
    }
  });
})();

/* ---- One-click Handoff Summary ---- */
function buildHandoffMarkdown(p) {
  const lines = [
    `# 会话交接摘要 · ${p.session}`,
    '',
    `- **来源节点**：\`${p.node_id}\``,
    `- **工具 / 窗格**：\`${p.tool}\` (\`${p.target}\`)`,
    `- **状态**：${STATE_LABEL[p.status] || p.status}`,
    `- **工作目录**：\`${p.cwd || '-'}\``,
    '',
  ];
  const recentPrompts = lastTranscriptPrompts.slice(0, 6).reverse();
  if (recentPrompts.length) {
    lines.push('## 近期提问');
    recentPrompts.forEach(pr => {
      const clean = pr.text.replace(/\s+/g, ' ').trim().slice(0, 220);
      lines.push(`- ${clean}`);
    });
    lines.push('');
  }
  const latestReply = lastTranscriptAssistant
    ? lastTranscriptAssistant.slice(0, 1800)
    : (lastPlainTail ? lastPlainTail.split('\n').slice(-28).join('\n').trim() : '');
  if (latestReply) {
    lines.push('## 最新回复 / 终端尾段', '', latestReply, '');
  }
  const sessMarks = bookmarks.filter(b => b.remote_key === p.remote_key).slice(0, 5);
  if (sessMarks.length) {
    lines.push('## 关键收藏');
    sessMarks.forEach(b => {
      const snippet = String(b.text || '').trim().slice(0, 400).replace(/\n/g, '\n  ');
      lines.push(`- ${snippet}`);
    });
    lines.push('');
  }
  lines.push('---', '请基于以上上下文继续推进任务，先确认关键现状再动手。');
  return lines.join('\n');
}
function openHandoffModal() {
  const p = currentPane();
  if (!p) { toast('请先选择一个会话', true); return; }
  const srcTag = document.getElementById('handoffSrcTag');
  if (srcTag) srcTag.textContent = `${p.node_id} · ${p.session}`;
  const ta = document.getElementById('handoffText');
  if (ta) ta.value = buildHandoffMarkdown(p);
  const sel = document.getElementById('handoffTarget');
  if (sel) {
    const others = allSessionPanes.filter(x => x.remote_key !== p.remote_key);
    const list = others.length ? others : [p];
    sel.innerHTML = list.map(x => `<option value="${esc(x.remote_key)}">${esc(x.node_id)} · ${esc(x.session)} (${esc(x.tool)})</option>`).join('');
  }
  document.getElementById('handoffModal').classList.add('open');
}
function copyHandoffMd() {
  const ta = document.getElementById('handoffText');
  if (ta && ta.value) copyText(ta.value, '已复制交接摘要 Markdown');
}
async function sendHandoffToPane() {
  const sel = document.getElementById('handoffTarget');
  const ta = document.getElementById('handoffText');
  if (!sel || !ta || !ta.value.trim()) return;
  const target = allSessionPanes.find(x => x.remote_key === sel.value);
  if (!target) { toast('未找到目标会话', true); return; }
  const res = await apiCmd('send', { target: target.pane_id, text: ta.value.trim(), enter: true }, target.node_id, true);
  if (res && res.ok) {
    toast(`已发送到 ${target.node_id} · ${target.session}`);
    closeModals();
  } else {
    toast((res && res.error) || '发送失败', true);
  }
}

/* ---- SSE real-time push with graceful polling fallback ---- */
let sseSource = null, sseLive = false, sseReconnectTimer = null, lastSseSig = '';
function setSseState(mode) {
  sseLive = (mode === 'live');
  const dot = document.getElementById('sseDot');
  if (!dot) return;
  dot.classList.remove('live', 'warn');
  if (mode === 'live') { dot.classList.add('live'); dot.title = '实时推送已连接 (SSE)'; }
  else if (mode === 'warn') { dot.classList.add('warn'); dot.title = '实时推送中断，已回退轮询'; }
  else { dot.title = '正在建立实时推送...'; }
}
function onPageResume() {
  if (!sseLive && !sseSource) connectEventStream();
  fetchPanes();
  if (selectedKey && activeTab === 'transcript') fetchTranscript(false);
  else if (selectedKey && activeTab === 'tail') fetchTail(true);
  else if (activeTab === 'events') fetchEvents();
}
let _loadedAppEtag = '';
let _reloadBannerDismissed = '';
function showReloadBanner(nextTag) {
  if (!nextTag || _reloadBannerDismissed === nextTag) return;
  const el = document.getElementById('reloadToastBar');
  if (!el) return;
  el.setAttribute('data-etag', nextTag);
  el.classList.add('show');
}
function dismissReloadBanner() {
  const el = document.getElementById('reloadToastBar');
  if (!el) return;
  _reloadBannerDismissed = el.getAttribute('data-etag') || '';
  el.classList.remove('show');
}
function reloadForNewVersion() {
  try { window.location.reload(); } catch (_) {}
}
function connectEventStream() {
  if (typeof EventSource === 'undefined') { setSseState('warn'); return; }
  try {
    if (sseSource) { sseSource.close(); sseSource = null; }
    const es = new EventSource('/api/events_stream');
    sseSource = es;
    es.onopen = () => {
      setSseState('live');
      clearTimeout(sseReconnectTimer);
      scheduleNextPoll();
    };
    es.addEventListener('state', (ev) => {
      let sigChanged = true;
      try {
        const d = JSON.parse((ev && ev.data) || '{}');
        if (d.app_etag) {
          if (!_loadedAppEtag) _loadedAppEtag = d.app_etag;
          else if (d.app_etag !== _loadedAppEtag) showReloadBanner(d.app_etag);
        }
        if (d.counts) {
          const c = d.counts, wc = c.waiting_input || 0, ec = c.error || 0;
          const cw = document.getElementById('cWait'); if (cw) cw.textContent = wc;
          const cr = document.getElementById('cRun'); if (cr) cr.textContent = c.running || 0;
          const cd = document.getElementById('cDone'); if (cd) cd.textContent = c.done || 0;
          const ce = document.getElementById('cErr'); if (ce) ce.textContent = ec;
          const ib = document.getElementById('inboxBadge');
          if (ib) { if (wc + ec > 0) { ib.style.display = 'inline-block'; ib.textContent = wc + ec; } else ib.style.display = 'none'; }
        }
        if (d.sig) {
          sigChanged = (d.sig !== lastSseSig);
          lastSseSig = d.sig;
        }
      } catch (_) {}
      if (document.hidden || !sigChanged) return;
      fetchPanes();
      if (selectedKey && activeTab === 'transcript') fetchTranscript(false);
      else if (selectedKey && activeTab === 'tail') fetchTail(true);
      else if (activeTab === 'events') fetchEvents();
    });
    es.onerror = () => {
      setSseState('warn');
      try { es.close(); } catch (_) {}
      if (sseSource === es) sseSource = null;
      scheduleNextPoll();
      clearTimeout(sseReconnectTimer);
      sseReconnectTimer = setTimeout(() => { if (!document.hidden) connectEventStream(); }, 10000);
    };
  } catch (_) {
    setSseState('warn');
  }
}

function currentPollInterval() {
  const p = currentPane();
  if (Date.now() < fastPollUntil) return 750;
  if (sseLive) return (p && (p.status === 'running' || p.status === 'waiting_input')) ? 1800 : 4500;
  if (p && (p.status === 'running' || p.status === 'waiting_input')) return 850;
  return 2000;
}
function scheduleNextPoll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    if (!document.hidden) {
      const fast = currentPollInterval() < 1200;
      if (typeof multiLayoutActive !== 'undefined' && multiLayoutActive && typeof refreshMultiLayoutSlots === 'function') {
        refreshMultiLayoutSlots(false);
      } else if (selectedKey && activeTab === 'transcript') fetchTranscript(false);
      else if (selectedKey && activeTab === 'tail') fetchTail(true);
      else if (activeTab === 'events') fetchEvents();
      if (!fast || (Math.floor(Date.now() / 800) % 2 === 0)) {
        fetchNodes(); fetchPanes(); fetchQueue();
      }
    }
    scheduleNextPoll();
  }, currentPollInterval());
}
(async function init(){
  const me = await apiGet('/api/me');
  if (me && me.ok) { const ul = document.getElementById('userLabel'); if (ul) { ul.textContent = me.username + ' · 退出'; } }
  await Promise.all([syncStateFromServer(), fetchNodes(), fetchPanes(), fetchQueue()]);
  restoreInitialPane();
  connectEventStream();
  scheduleNextPoll();
})();
