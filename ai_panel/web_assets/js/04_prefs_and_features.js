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
let sendingPrefs=false, prefFailed=false;
function syncPrefsPatch(patch) {
  if (_suppressPrefSync || !patch) return;
  if (!_prefsReady && !patch.pane_settings) return;
  Object.assign(_pendingPrefPatch, patch);
  if (!_prefsReady || sendingPrefs) return;
  clearTimeout(_prefSyncTimer);
  _prefSyncTimer = setTimeout(flushPrefs, 180);
}
async function flushPrefs() {
  if (!_prefsReady || sendingPrefs || !Object.keys(_pendingPrefPatch).length) return;
  const body=_pendingPrefPatch;
  _pendingPrefPatch={};
  sendingPrefs=true;
  const result=await apiPostJson('/api/prefs',body);
  sendingPrefs=false;
  if (!result?.ok) {
    // Preserve edits made while the previous request was in flight.
    const pending=_pendingPrefPatch;
    _pendingPrefPatch={...body,...pending};
    for (const [key,item] of Object.entries(body.pane_settings||{})) {
      const next=pending.pane_settings?.[key];
      if (!next || next.instance===item.instance) _pendingPrefPatch.pane_settings[key]={...item,...next};
    }
    if (!prefFailed) toast('偏好尚未同步，网络恢复后将重试',true);
    prefFailed=true;
    return;
  }
  prefFailed=false;
  if (Object.keys(_pendingPrefPatch).length) syncPrefsPatch({});
}
window.addEventListener('online',flushPrefs);
async function syncStateFromServer() {
  try {
    const pr = await apiGet('/api/prefs');
    if (pr && pr.ok && pr.prefs) {
      const p = pr.prefs;
      _suppressPrefSync = true;
      try {
        uxApplyPrefs(p);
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
        if (Array.isArray(p.prompt_templates) && typeof setPromptTemplatesFromPrefs === 'function') {
          setPromptTemplatesFromPrefs(p.prompt_templates);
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
  if (Object.keys(_pendingPrefPatch).length) syncPrefsPatch({});
}

/* ---- Font family & size controls ---- */
const _FONT_FAMS = [
  { id: 'sans', label: '无衬线', css: '-apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif' },
  { id: 'serif', label: '衬线阅读', css: '"Songti SC", "Noto Serif CJK SC", "STSong", Georgia, "Times New Roman", serif' },
  { id: 'mono', label: '等宽极客', css: '"JetBrains Mono", "Sarasa Mono SC", "Fira Code", "Noto Sans Mono CJK SC", ui-monospace, Menlo, monospace' },
  { id: 'system', label: '系统默认', css: 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif' },
];
const _FONT_SIZES = [12, 13, 14, 15, 16, 18];
const _LINE_HEIGHTS = [
  { id: 'compact', label: '紧凑', val: 1.52 },
  { id: 'normal', label: '标准', val: 1.72 },
  { id: 'loose', label: '宽松', val: 1.92 },
];
const _CODE_WRAP_KEY = 'aip_code_wrap_v1';
const _LINE_HEIGHT_KEY = 'aip_line_height_v1';
const _ASIDE_W_KEY = 'aip_aside_w_v1';
let curFontFam = (function(){ try { return localStorage.getItem('aip_font_fam') || 'sans'; } catch (_) { return 'sans'; } })();
let curFontSize = (function(){ try { const v = parseFloat(localStorage.getItem('aip_font_size')); return (!isNaN(v) && v >= 11 && v <= 22) ? v : 14.5; } catch (_) { return 14.5; } })();
let curLineHeightId = (function(){ try { return localStorage.getItem(_LINE_HEIGHT_KEY) || 'normal'; } catch (_) { return 'normal'; } })();
let curCodeWrap = (function(){ try { return localStorage.getItem(_CODE_WRAP_KEY) === '1'; } catch (_) { return false; } })();
let curAsideW = (function(){ try { const v = parseInt(localStorage.getItem(_ASIDE_W_KEY) || '', 10); return (!isNaN(v) && v >= 200 && v <= 480) ? v : 280; } catch (_) { return 280; } })();

function applyFontPrefs() {
  const fam = _FONT_FAMS.find(x => x.id === curFontFam) || _FONT_FAMS[0];
  const lh = _LINE_HEIGHTS.find(x => x.id === curLineHeightId) || _LINE_HEIGHTS[1];
  document.documentElement.style.setProperty('--chat-font', fam.css);
  document.documentElement.style.setProperty('--chat-font-size', curFontSize + 'px');
  document.documentElement.style.setProperty('--chat-line-height', String(lh.val));
  document.body.classList.toggle('code-wrap', !!curCodeWrap);
  const sv = document.getElementById('fontSizeVal'); if (sv) sv.textContent = curFontSize + 'px';
  const fg = document.getElementById('fontFamGrid');
  if (fg) fg.innerHTML = _FONT_FAMS.map(x => `<button type="button" class="font-fam-btn${x.id===fam.id?' active':''}" style="font-family:${x.css.replace(/"/g,"'")}" onclick="setFontFam('${x.id}')">${x.label}</button>`).join('');
  const sp = document.getElementById('fontSzPills');
  if (sp) sp.innerHTML = _FONT_SIZES.map(sz => `<button type="button" class="font-sz-pill${Math.abs(curFontSize-sz)<0.51?' active':''}" onclick="setFontSize(${sz})">${sz}</button>`).join('');
  const lhp = document.getElementById('fontLhPills');
  if (lhp) lhp.innerHTML = _LINE_HEIGHTS.map(x => `<button type="button" class="font-sz-pill${x.id===lh.id?' active':''}" onclick="setLineHeight('${x.id}')">${x.label}</button>`).join('');
  const cwBtn = document.getElementById('codeWrapGlobalBtn');
  if (cwBtn) { cwBtn.textContent = curCodeWrap ? '开' : '关'; cwBtn.classList.toggle('btn-active', !!curCodeWrap); }
  try {
    localStorage.setItem('aip_font_fam', fam.id);
    localStorage.setItem('aip_font_size', String(curFontSize));
    localStorage.setItem(_LINE_HEIGHT_KEY, lh.id);
    localStorage.setItem(_CODE_WRAP_KEY, curCodeWrap ? '1' : '0');
  } catch (_) {}
  syncPrefsPatch({ font_fam: fam.id, font_size: curFontSize });
}
function setFontFam(id) { curFontFam = id; applyFontPrefs(); }
function setFontSize(sz) { curFontSize = Math.max(11, Math.min(22, Number(sz) || 14.5)); applyFontPrefs(); }
function stepFontSize(d) { curFontSize = Math.max(11, Math.min(22, Math.round((curFontSize + d) * 2) / 2)); applyFontPrefs(); }
function setLineHeight(id) { curLineHeightId = id; applyFontPrefs(); }
function toggleGlobalCodeWrap() { curCodeWrap = !curCodeWrap; applyFontPrefs(); }
function toggleCodeBlockWrap(btn) {
  const blk = btn && btn.closest ? btn.closest('.code-block') : null;
  if (!blk) return;
  const on = blk.classList.toggle('is-wrap');
  btn.classList.toggle('active', on);
}
function applyAsideWidth(w) {
  curAsideW = Math.max(200, Math.min(480, Math.round(Number(w) || 280)));
  document.documentElement.style.setProperty('--aside-w', curAsideW + 'px');
}
function resetAsideWidth() {
  applyAsideWidth(280);
  try { localStorage.setItem(_ASIDE_W_KEY, '280'); } catch (_) {}
  toast('已恢复默认侧边栏宽度');
}
function startAsideResize(ev) {
  if (!ev || window.innerWidth <= 860 || document.body.classList.contains('left-collapsed')) return;
  ev.preventDefault();
  const handle = document.getElementById('asideResizer');
  if (handle) handle.classList.add('active');
  document.body.classList.add('aside-resizing');
  const startX = ev.clientX;
  const startW = curAsideW;
  let raf = 0, lastX = startX;
  const apply = () => {
    raf = 0;
    applyAsideWidth(startW + (lastX - startX));
  };
  const onMove = (me) => {
    lastX = me.clientX;
    if (!raf) raf = requestAnimationFrame(apply);
  };
  const onUp = () => {
    if (raf) cancelAnimationFrame(raf);
    if (handle) handle.classList.remove('active');
    document.body.classList.remove('aside-resizing');
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    try { localStorage.setItem(_ASIDE_W_KEY, String(curAsideW)); } catch (_) {}
  };
  document.addEventListener('mousemove', onMove, { passive: true });
  document.addEventListener('mouseup', onUp);
}
applyAsideWidth(curAsideW);
function toggleHdrSettingsMenu(ev) {
  if (ev) ev.stopPropagation();
  const m = document.getElementById('hdrSettingsMenu');
  const b = document.getElementById('hdrSettingsBtn');
  if (!m) return;
  const open = !m.classList.contains('open');
  if (open) { closeMoreMenu(); closeModelPop(); closeAllSmallPops(); }
  else { closeFontMenu(); closeThemeMenu(); }
  m.classList.toggle('open', open);
  if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
}
function closeHdrSettingsMenu() {
  const m = document.getElementById('hdrSettingsMenu');
  const b = document.getElementById('hdrSettingsBtn');
  if (m) m.classList.remove('open');
  if (b) b.setAttribute('aria-expanded', 'false');
  closeFontMenu();
  closeThemeMenu();
}
function togglePopMenu(id, ev) {
  if (ev) ev.stopPropagation();
  const el = document.getElementById(id);
  if (!el) return;
  const wasOpen = el.classList.contains('open');
  closeAllSmallPops(id);
  closeMoreMenu(); closeModelPop();
  if (!wasOpen) {
    closeHdrSettingsMenu();
    el.classList.add('open');
  } else {
    el.classList.remove('open');
  }
}
function closeAllSmallPops(exceptId) {
  ['wsSplitMenu', 'compToolsPop', 'compOptsPop', 'memMoreSubMenu', 'memToolsPop'].forEach(pid => {
    if (pid === exceptId) return;
    const el = document.getElementById(pid);
    if (el) el.classList.remove('open');
  });
}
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
let favScope = 'all';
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
        <span class="row" style="gap:5px">${hasPane?`<button class="btn btn-sm" onclick="closeModals();selectPane('${esc(b.remote_key)}')">打开</button>`:''}<button class="btn btn-sm" onclick="closeModals();openMemoryFromBookmark('${esc(b.id)}')">记记忆</button><button class="btn btn-sm" onclick="copyBookmark('${esc(b.id)}')">复制</button><button class="btn btn-sm btn-danger" onclick="deleteBookmark('${esc(b.id)}')">删除</button></span>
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
  { id: 'graphite', label: '石墨', group: 'dark', swatch: '#222b43', metaBg: '#171b26' },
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
  { id: 'daylight', label: '晴空', group: 'light', swatch: '#edf0ff', metaBg: '#ffffff' },
  { id: 'mint', label: '薄荷护眼', group: 'light', swatch: '#dcece2', metaBg: '#eef4f0' },
];
const _THEMES = _THEME_DEFS.map(x => x.id).concat('system');
const uxScheme = matchMedia('(prefers-color-scheme: dark)');
let uxSystemTheme=false;
uxScheme.addEventListener?.('change',()=>{ if (uxSystemTheme) applyTheme('system'); });
function currentTheme() {
  return uxSystemTheme ? 'system' : document.documentElement.dataset.theme;
}
function renderThemeMenu(activeId) {
  const menu = document.getElementById('themeMenu');
  if (!menu) return;
  const dark = _THEME_DEFS.filter(x => x.group === 'dark');
  const vscode = _THEME_DEFS.filter(x => x.group === 'vscode');
  const light = _THEME_DEFS.filter(x => x.group === 'light');
  const mk = (x) => `<button type="button" aria-pressed="${x.id===activeId}" class="theme-opt${x.id===activeId?' active':''}" onclick="selectTheme('${x.id}')"><span class="theme-opt-l"><span class="theme-swatch" style="background:${x.swatch}"></span><span>${x.label}</span></span>${x.id===activeId?'<span class="theme-chk">✓</span>':''}</button>`;
  menu.innerHTML = `<button class="theme-opt${uxSystemTheme?' active':''}" aria-pressed="${uxSystemTheme}" onclick="selectTheme('system')">跟随系统${uxSystemTheme?' ✓':''}</button><div class="theme-grp">深色</div>${dark.map(mk).join('')}<div class="theme-grp">VS Code 经典深色</div>${vscode.map(mk).join('')}<div class="theme-grp">浅色</div>${light.map(mk).join('')}`;
}
function applyTheme(t) {
  uxSystemTheme = t==='system';
  const effective = uxSystemTheme ? (uxScheme.matches ? 'graphite' : 'daylight') : t;
  const def = _THEME_DEFS.find(x => x.id === effective) || _THEME_DEFS[0];
  document.documentElement.setAttribute('data-theme', def.id);
  try { localStorage.setItem('aip_theme', uxSystemTheme ? 'system' : def.id); } catch (_) {}
  const lbl = document.getElementById('themeLabel');
  const sw = document.getElementById('themeSwatch');
  if (lbl) lbl.textContent = uxSystemTheme ? '跟随系统' : def.label;
  if (sw) sw.style.background = def.swatch;
  const metaTc = document.querySelector('meta[name="theme-color"]');
  if (metaTc) metaTc.setAttribute('content', def.metaBg || (def.group === 'light' ? '#f4f1ea' : '#111113'));
  renderThemeMenu(currentTheme());
  if (typeof syncThemePicker === 'function') syncThemePicker();
  syncPrefsPatch({ theme: uxSystemTheme ? 'system' : def.id });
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
  applyTheme(_THEMES[(_THEMES.indexOf(currentTheme()) + 1) % _THEMES.length]);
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
    { group: '快捷操作', label: 'Prompt 模板库', sub: '常用提示词', kw: 'template snippet prompt 模板 常用 片段', run: () => openTemplatesModal() },
    { group: '快捷操作', label: '效率与活动统计', sub: 'Stats', kw: 'stats trend chart analytics 统计 趋势 效率', run: () => openStatsModal(7) },
    { group: '快捷操作', label: '查看提问记录', sub: '右侧面板 · 提问', kw: 'prompt history outline 提问 记录 大纲 历史', run: () => openRightPanel('prompts'), needPane: true },
    { group: '快捷操作', label: '旁路提问 (/btw)', sub: '不污染主上下文', kw: 'btw side question 旁路 追问 提问', run: () => openBtwModal(), needPane: true },
    { group: '快捷操作', label: '交接摘要（跨会话/跨节点）', sub: 'Handoff', kw: 'handoff summary export send', run: () => openHandoffModal(), needPane: true },
    { group: '快捷操作', label: '打开用量与额度', sub: 'Usage', kw: 'usage quota status weekly', run: () => openStatusModal(), needPane: true },
    { group: '快捷操作', label: '切换模型', sub: 'Model', kw: 'model switch effort', run: () => toggleModelPop(), needPane: true },
    { group: '快捷操作', label: '对话 / 终端查找', sub: 'Ctrl/Cmd+F', kw: 'find search terminal chat grep 查找 搜索', run: () => openTermSearch(), needPane: true },
    { group: '快捷操作', label: '切换到对话视图', sub: 'Transcript', kw: 'chat transcript markdown', run: () => switchTab('transcript'), needPane: true },
    { group: '快捷操作', label: '切换到终端视图', sub: 'Terminal', kw: 'terminal tail raw', run: () => switchTab('tail'), needPane: true },
    { group: '快捷操作', label: '查看收藏', sub: `${bookmarks.length} 条`, kw: 'bookmark fav star', run: () => openFavModal() },
    { group: '快捷操作', label: '打开长期记忆库', sub: '右侧面板 · 记忆', kw: 'memory memories gotcha 记忆 踩坑', run: () => openRightPanel('memory') },
    { group: '快捷操作', label: '新增长期记忆', sub: 'Memory', kw: 'add memory new 记忆 新增', run: () => { if (typeof openMemEditModal === 'function') openMemEditModal(''); } },
    { group: '快捷操作', label: '复制 Agent 记忆接入指引', sub: '3 行薄指引', kw: 'memory guide hook 记忆 指引', run: () => { if (typeof copyMemoryGuide === 'function') copyMemoryGuide(); } },
    { group: '快捷操作', label: '导出全部收藏 Markdown', sub: 'Copy MD', kw: 'export bookmark markdown', run: () => exportBookmarksMd() },
    { group: '快捷操作', label: '节点管理', sub: `${nodes.length || 1} 节点`, kw: 'node agent update', run: () => openNodesModal() },
    { group: '快捷操作', label: '检查 / 拉取 GitHub 更新', sub: 'Update', kw: 'update github pull upgrade release 更新 升级', run: () => { openNodesModal(); checkSystemUpdate(true); } },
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
let _cmdSearchTimer = null;
let _cmdSearchHits = [];
let _cmdSearchLastQ = '';
function _scheduleCmdGlobalSearch(qRaw) {
  const q = String(qRaw || '').trim();
  if (q.length < 2) { _cmdSearchHits = []; _cmdSearchLastQ = ''; return; }
  if (q === _cmdSearchLastQ) return;
  clearTimeout(_cmdSearchTimer);
  _cmdSearchTimer = setTimeout(async () => {
    const d = await apiGet('/api/search?q=' + encodeURIComponent(q));
    if (!d || !d.ok) return;
    _cmdSearchLastQ = q;
    _cmdSearchHits = Array.isArray(d.hits) ? d.hits : [];
    const inp = document.getElementById('cmdInput');
    if (inp && inp.value.trim() === q && document.getElementById('cmdPalette').classList.contains('open')) {
      renderCmdPalette(false);
    }
  }, 240);
}
function renderCmdPalette(resetIdx) {
  const inp = document.getElementById('cmdInput');
  const list = document.getElementById('cmdList');
  if (!inp || !list) return;
  const qv = inp.value || '';
  _scheduleCmdGlobalSearch(qv);
  if (typeof _scheduleCmdMemSearch === 'function') _scheduleCmdMemSearch(qv);
  cmdPaletteItems = buildCmdItems(qv);
  if (qv.trim().length >= 2 && typeof _cmdMemHits !== 'undefined' && _cmdMemLastQ === qv.trim() && _cmdMemHits.length) {
    for (const mh of _cmdMemHits.slice(0, 6)) {
      cmdPaletteItems.push({
        group: '长期记忆（回车插入）',
        label: `[${mh.kind || 'gotcha'}] ${mh.title || ''}`,
        sub: String(mh.content || '').replace(/\s+/g, ' ').slice(0, 60),
        run: () => { if (typeof insertMemoryIntoComposer === 'function') insertMemoryIntoComposer(mh); },
      });
    }
  }
  if (qv.trim().length >= 2 && _cmdSearchLastQ === qv.trim() && _cmdSearchHits.length) {
    for (const h of _cmdSearchHits.slice(0, 12)) {
      cmdPaletteItems.push({
        group: '跨会话全文匹配',
        label: `${h.session} (${h.node_id} · ${h.tool})`,
        sub: h.snippet || '',
        run: () => { if (h.remote_key) selectPane(h.remote_key); },
      });
    }
  }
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
let _lastTabBadgeSig = '';
function updateTabTitleAndFavicon(counts) {
  const c = counts || {};
  const urgent = (c.waiting_input || 0) + (c.error || 0);
  const run = c.running || 0;
  const sig = `${urgent}:${run}:${c.error || 0}`;
  if (sig === _lastTabBadgeSig) return;
  _lastTabBadgeSig = sig;
  document.title = urgent > 0 ? `(${urgent}!) MuxDesk` : (run > 0 ? `(${run}▶) MuxDesk` : 'MuxDesk');
  const dotColor = (c.error || 0) > 0 ? '#f87171' : (urgent > 0 ? '#fbbf24' : (run > 0 ? '#5eead4' : ''));
  const badgeSvg = dotColor ? `<circle cx="154" cy="38" r="32" fill="${dotColor}" stroke="#161619" stroke-width="10"/>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192"><rect width="192" height="192" rx="40" fill="#161619"/><rect x="20" y="20" width="152" height="152" rx="28" fill="#f4f4f5"/><text x="96" y="114" text-anchor="middle" font-family="sans-serif" font-size="68" font-weight="800" fill="#111113">MX</text>${badgeSvg}</svg>`;
  let link = document.querySelector('link[rel="icon"]');
  if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.appendChild(link); }
  link.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
}
async function attachHandoffDiff() {
  const p = currentPane(); if (!p) return;
  const ta = document.getElementById('handoffText'); if (!ta) return;
  const d = await apiGet(`/api/git_diff?node=${encodeURIComponent(p.node_id)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}`);
  if (!d || !d.ok) { toast((d && d.error) || '读取 git diff 失败', true); return; }
  const diffTxt = String(d.diff || d.stat || '').trim().slice(0, 6000);
  if (!diffTxt) { toast('当前工作区无未提交改动'); return; }
  ta.value = `${ta.value.replace(/\s+$/, '')}\n\n## 待审查 Git Diff\n\`\`\`diff\n${diffTxt}\n\`\`\`\n\n请重点检查潜在 Bug、边界条件和安全性，并给出结论。`;
  toast('已附带 Git diff');
}
async function openStatsModal(days) {
  const span = days || 7;
  document.getElementById('statsModal').classList.add('open');
  const body = document.getElementById('statsModalBody');
  body.innerHTML = '<div style="color:var(--muted);padding:12px">统计中...</div>';
  const d = await apiGet(`/api/stats?days=${span}`);
  if (!d || !d.ok || !d.stats) { body.innerHTML = '<div class="empty">读取统计失败</div>'; return; }
  const st = d.stats, c = d.counts || {};
  const daily = st.daily || [];
  const maxDay = Math.max(1, ...daily.map(x => x.total || 0));
  const barsHtml = daily.map(x => `<div class="stats-bar-col" title="${x.day}: 总计 ${x.total} · 完成 ${x.done} · 异常 ${x.error}"><div class="stats-bar-fill" style="height:${Math.max(4, Math.round(100 * (x.total || 0) / maxDay))}%"></div><span class="stats-bar-lbl">${esc(x.day)}</span></div>`).join('');
  const toolRows = (st.by_tool || []).map(t => `<div class="quota-card" style="margin-bottom:6px"><div class="quota-top"><span class="tool-tag" data-tool="${esc(t.tool)}">${esc(t.tool)}</span><span>${t.events} 事件</span></div><div class="quota-sub"><span>完成 ${t.done} · 等待 ${t.waiting_input}</span><span style="color:${t.error?'var(--err)':'var(--muted)'}">异常 ${t.error}</span></div></div>`).join('') || '<div class="empty" style="padding:18px">暂无工具统计</div>';
  body.innerHTML = `<div class="stats-grid">
    <div class="stat-box"><div class="k">近 ${st.days} 天事件</div><div class="v">${st.total_events || 0}</div></div>
    <div class="stat-box"><div class="k">当前运行中</div><div class="v">${c.running || 0}</div></div>
    <div class="stat-box"><div class="k">等待审批</div><div class="v">${c.waiting_input || 0}</div></div>
    <div class="stat-box"><div class="k">当前异常</div><div class="v">${c.error || 0}</div></div>
  </div>
  <div style="font-size:11.5px;color:var(--muted);margin-bottom:6px">每日活动趋势</div>
  <div class="stats-bars">${barsHtml}</div>
  <div style="font-size:11.5px;color:var(--muted);margin-bottom:6px">按工具分布</div>
  ${toolRows}`;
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
  const startup = globalThis.muxdeskStartup;
  delete globalThis.muxdeskStartup;
  if (typeof EventSource === 'undefined') { setSseState('warn'); return; }
  try {
    if (sseSource) { sseSource.close(); sseSource = null; }
    const base = typeof paneBaseSig !== 'undefined' && paneBaseSig;
    const early = startup?.stream;
    if (early) early.removeEventListener('state', startup.remember);
    const es = (early && early.readyState !== 2 && early) || new EventSource('/api/events_stream' + (base ? '?since=' + encodeURIComponent(base) : ''));
    sseSource = es;
    es.onopen = () => {
      if (sseSource !== es) return;
      setSseState('live');
      lastPaneReconcile = Date.now();
      clearTimeout(sseReconnectTimer);
      scheduleNextPoll();
    };
    const onState = (ev) => {
      if (sseSource !== es) return;
      let sigChanged = true;
      let changedKeys = null, update = null;
      try {
        const d = JSON.parse((ev && ev.data) || '{}');
        if (d.app_etag) {
          if (!_loadedAppEtag) _loadedAppEtag = d.app_etag;
          else if (d.app_etag !== _loadedAppEtag) showReloadBanner(d.app_etag);
        }
        if (Array.isArray(d.changed_keys)) changedKeys = d.changed_keys;
        update = d;
        if (d.counts) {
          const c = d.counts, wc = c.waiting_input || 0, ec = c.error || 0;
          const cw = document.getElementById('cWait'); if (cw) cw.textContent = wc;
          const cr = document.getElementById('cRun'); if (cr) cr.textContent = c.running || 0;
          const cd = document.getElementById('cDone'); if (cd) cd.textContent = c.done || 0;
          const ce = document.getElementById('cErr'); if (ce) ce.textContent = ec;
          const ib = document.getElementById('inboxBadge');
          if (ib) { if (wc + ec > 0) { ib.style.display = 'inline-block'; ib.textContent = wc + ec; } else ib.style.display = 'none'; }
          const mwp = document.getElementById('mobWaitPill'), mwc = document.getElementById('mobWaitCnt');
          if (mwp && mwc) { mwc.textContent = wc + ec; mwp.style.display = (wc + ec > 0) ? 'inline-flex' : 'none'; }
          if (typeof updateTabTitleAndFavicon === 'function') updateTabTitleAndFavicon(c);
        }
        if (d.sig) {
          sigChanged = (d.sig !== lastSseSig);
          lastSseSig = d.sig;
        }
      } catch (_) {}
      if (document.hidden || (!sigChanged && !changedKeys?.length)) return;
      const synced = typeof paneBaseSig !== 'undefined' && paneBaseSig && paneBaseSig === update?.sig;
      const loadingInitial = typeof paneLoad !== 'undefined' && paneLoad && !paneBaseSig;
      if (!synced && !loadingInitial && (!update?.delta || !applyPaneDelta(update))) fetchPanes();
      const isWild = !changedKeys || !changedKeys.length || changedKeys.includes('*');
      if (typeof multiLayoutActive !== 'undefined' && multiLayoutActive && typeof refreshMultiLayoutSlots === 'function') {
        if (isWild) {
          refreshMultiLayoutSlots(false);
        } else if (typeof _mlActiveLayout === 'function' && typeof mlRefreshSlot === 'function') {
          const lay = _mlActiveLayout();
          if (lay && Array.isArray(lay.slots)) {
            lay.slots.forEach((s, i) => {
              if (s && s.key && changedKeys.includes(s.key)) mlRefreshSlot(i, false);
            });
          }
        }
      } else if (selectedKey && (isWild || changedKeys.includes(selectedKey))) {
        if (activeTab === 'transcript') fetchTranscript(false);
        else if (activeTab === 'tail') fetchTail(true);
      } else if (activeTab === 'events') fetchEvents();
    };
    es.addEventListener('state', onState);
    if (es === early) {
      if (es.readyState === 1) es.onopen();
      if (startup.latest) onState(startup.latest);
    }
    es.onerror = () => {
      if (sseSource !== es) return;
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
  if (Date.now() < fastPollUntil) return 850;
  if (sseLive && typeof detailHidden === 'function' && detailHidden()) return 15000;
  let hot = false;
  if (typeof multiLayoutActive !== 'undefined' && multiLayoutActive && typeof _mlActiveLayout === 'function') {
    const lay = _mlActiveLayout();
    if (lay && Array.isArray(lay.slots)) {
      hot = lay.slots.some(s => {
        const sp = s && s.key ? _mlFindPane(s.key) : null;
        return sp && (sp.status === 'running' || sp.status === 'waiting_input');
      });
    }
  } else {
    const p = currentPane();
    hot = !!(p && (p.status === 'running' || p.status === 'waiting_input'));
  }
  if (sseLive) return hot ? 3600 : 15000;
  return hot ? 1000 : 2200;
}
let lastPaneReconcile = 0;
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
        if (!sseLive || Date.now() - lastPaneReconcile >= 30000) {
          fetchNodes(); fetchPanes();
          lastPaneReconcile = Date.now();
        }
        fetchQueue();
      }
    }
    scheduleNextPoll();
  }, currentPollInterval());
}
/* ---- Text selection floating follow-up (chat / reader / diff / terminal / multi-pane tiles) ---- */
let selAskState = null;
let _selAskTimer = null;

function hideSelAskPop() {
  const pop = document.getElementById('selAskPop');
  if (pop) pop.classList.remove('open');
  selAskState = null;
}

function _resolveSelAskContext(node) {
  const el = (node && node.nodeType === 1) ? node : (node && node.parentElement);
  if (!el || el.closest('#selAskPop, .composer, .ml-comp, input, textarea, select, [contenteditable="true"]')) return null;
  const mlBody = el.closest('.ml-body');
  if (mlBody) {
    const m = /^mlBody_(\d+)$/.exec(mlBody.id || '');
    if (m && typeof _mlActiveLayout === 'function' && typeof _mlFindPane === 'function') {
      const idx = Number(m[1]);
      const lay = _mlActiveLayout();
      const slot = lay && lay.slots && lay.slots[idx];
      const pane = slot ? _mlFindPane(slot.key) : null;
      if (pane) return { pane, slotIdx: idx, sourceLabel: '', inMdModal: false };
    }
    return null;
  }
  const rp = el.closest('#rpRendered, #rpRaw');
  if (rp) {
    const p = currentPane();
    if (!p) return null;
    const tEl = document.getElementById('rpReaderTitle');
    const lbl = tEl ? String(tEl.textContent || '').trim() : '';
    return { pane: p, slotIdx: -1, sourceLabel: (lbl && lbl !== '未选择文件') ? lbl : '', inMdModal: false };
  }
  const md = el.closest('#mdRendered, #mdRaw');
  if (md) {
    const p = currentPane();
    if (!p) return null;
    const tEl = document.getElementById('mdTitle');
    const lbl = tEl ? String(tEl.textContent || '').trim() : '';
    return { pane: p, slotIdx: -1, sourceLabel: (lbl && lbl !== '文档预览') ? lbl : '', inMdModal: true };
  }
  if (el.closest('#transcriptBox, #tailPre, #gitDiffBox')) {
    const p = currentPane();
    if (!p) return null;
    return { pane: p, slotIdx: -1, sourceLabel: '', inMdModal: false };
  }
  return null;
}

function _formatSelectionQuote(text, sourceLabel, maxChars) {
  let clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return '';
  const limit = maxChars || 2000;
  let truncated = false;
  if (clean.length > limit) {
    clean = clean.slice(0, limit).trim();
    truncated = true;
  }
  const quoted = clean.split('\n').map(ln => `> ${ln}`).join('\n') + (truncated ? '\n> ...(已截断)' : '');
  return sourceLabel ? `关于 \`${sourceLabel}\`：\n${quoted}` : quoted;
}

function _maybeShowSelAskPop() {
  const pop = document.getElementById('selAskPop');
  if (!pop || !window.getSelection) return;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount < 1) { hideSelAskPop(); return; }
  const raw = String(sel.toString() || '').replace(/\r\n/g, '\n').trim();
  if (raw.length < 2) { hideSelAskPop(); return; }
  const range = sel.getRangeAt(0);
  const ctx = _resolveSelAskContext(range.commonAncestorContainer);
  if (!ctx) { hideSelAskPop(); return; }
  let rect = range.getBoundingClientRect();
  if (!rect || (!rect.width && !rect.height)) {
    const rects = range.getClientRects();
    rect = (rects && rects.length) ? rects[0] : null;
  }
  if (!rect || (!rect.width && !rect.height)) { hideSelAskPop(); return; }
  selAskState = { text: raw.slice(0, 6000), sourceLabel: ctx.sourceLabel, pane: ctx.pane, slotIdx: ctx.slotIdx, inMdModal: ctx.inMdModal };
  const touchMob = (typeof isTouchPhone === 'function') && isTouchPhone();
  pop.classList.toggle('mob-pinned', touchMob);
  pop.classList.add('open');
  if (touchMob) {
    pop.style.left = '';
    pop.style.top = '';
    return;
  }
  const pw = pop.offsetWidth || 180;
  const ph = pop.offsetHeight || 34;
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  let left = rect.left + (rect.width / 2) - (pw / 2);
  left = Math.max(8, Math.min(left, vw - pw - 8));
  let top = rect.top - ph - 8;
  if (top < 8) top = Math.min(vh - ph - 8, rect.bottom + 8);
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function _scheduleSelAskPop(delayMs) {
  clearTimeout(_selAskTimer);
  _selAskTimer = setTimeout(_maybeShowSelAskPop, delayMs || 25);
}

function askFromSelection(action) {
  const st = selAskState;
  hideSelAskPop();
  if (!st || !st.text) return;
  if (action === 'copy') {
    copyText(st.text, '已复制选中内容');
    try { window.getSelection().removeAllRanges(); } catch (_) {}
    return;
  }
  if (action === 'fav') {
    const added = addBookmarkRecord(st.text, 'assistant', new Date().toISOString(), true, st.pane);
    toast(added ? '已收藏选中文字' : '已取消收藏');
    try { window.getSelection().removeAllRanges(); } catch (_) {}
    return;
  }
  if (action === 'memory') {
    if (st.inMdModal) closeModals();
    try { window.getSelection().removeAllRanges(); } catch (_) {}
    if (typeof openMemoryFromSelection === 'function') openMemoryFromSelection(st);
    return;
  }
  if (action === 'btw') {
    if (st.inMdModal) closeModals();
    const compact = st.text.replace(/\s+/g, ' ').trim();
    const clipped = compact.length > 360 ? compact.slice(0, 360) + '…' : compact;
    const prefix = st.sourceLabel ? `关于 \`${st.sourceLabel}\` 中的「${clipped}」：` : `关于「${clipped}」：`;
    try { window.getSelection().removeAllRanges(); } catch (_) {}
    if (typeof openBtwModal === 'function') openBtwModal(st.pane, '/btw', st.slotIdx, prefix);
    return;
  }
  // Insert blockquote into target composer (multi-pane tile OR single-pane composer)
  const quote = _formatSelectionQuote(st.text, st.sourceLabel, 2000);
  if (!quote) return;
  try { window.getSelection().removeAllRanges(); } catch (_) {}
  if (st.inMdModal) closeModals();
  if (st.slotIdx >= 0 && typeof multiLayoutActive !== 'undefined' && multiLayoutActive) {
    const inp = document.getElementById('mlInput_' + st.slotIdx);
    if (inp) {
      const prev = inp.value || '';
      inp.value = prev.trim() ? `${prev.replace(/\s+$/, '')}\n\n${quote}\n\n` : `${quote}\n\n`;
      if (typeof mlOnInputDraft === 'function') mlOnInputDraft(st.slotIdx, inp.value, inp);
      inp.focus();
      try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_) {}
      toast(`已引用到 #${st.slotIdx + 1} ${st.pane.session}，请输入追问`);
      return;
    }
  }
  if (st.pane && selectedKey !== st.pane.remote_key && typeof selectPane === 'function') selectPane(st.pane.remote_key);
  const ta = document.getElementById('sendText');
  if (!ta) return;
  if (typeof setMdPreview === 'function') setMdPreview(false);
  const prev = ta.value || '';
  ta.value = prev.trim() ? `${prev.replace(/\s+$/, '')}\n\n${quote}\n\n` : `${quote}\n\n`;
  if (st.pane && typeof saveComposerDraft === 'function') saveComposerDraft(st.pane.remote_key, ta.value);
  if (typeof autoSizeComposer === 'function') autoSizeComposer();
  if (typeof updateAutocomplete === 'function') updateAutocomplete();
  ta.focus();
  try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (_) {}
  toast('已引用选中文字，请输入追问');
}

(function initSelectionAsk() {
  document.addEventListener('mouseup', () => _scheduleSelAskPop(20));
  document.addEventListener('touchend', () => _scheduleSelAskPop(260), { passive: true });
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed) { clearTimeout(_selAskTimer); hideSelAskPop(); return; }
    _scheduleSelAskPop(160);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideSelAskPop();
  });
  window.addEventListener('resize', hideSelAskPop, { passive: true });
  document.addEventListener('scroll', (e) => {
    const pop = document.getElementById('selAskPop');
    if (!pop || !pop.classList.contains('open')) return;
    if (e && e.target && e.target.nodeType === 1 && e.target.closest('#selAskPop')) return;
    hideSelAskPop();
  }, true);
})();

(async function init(){
  await Promise.resolve(); // Let the remaining script modules initialize first.
  // The first pane snapshot and the event cursor can arrive in either order.
  // Bookmarks and profile requests must not block a visible session list.
  const initial = fetchPanes();
  const savedLayout = savedDesktopLayout();
  const layoutReady = savedLayout && (typeof renderMultiLayout === 'function' || loadFeature('layout'));
  connectEventStream();
  scheduleNextPoll();
  syncStateFromServer();
  Promise.allSettled([fetchNodes(), fetchQueue(), apiGet('/api/me')]).then(results => {
    const me = results[2].value, label = document.getElementById('userLabel');
    if (me?.ok && label) label.textContent = me.username + ' · 退出';
  });
  try {
    await initial;
    if (layoutReady && await layoutReady && !selectedKey && savedDesktopLayout() === savedLayout) {
      activateMultiLayout(savedLayout);
    } else restoreInitialPane();
  }
  catch (_) { toast('暂时无法读取会话，正在重试', true); setTimeout(fetchPanes, 1200); }
  setTimeout(() => { if (typeof passiveCheckSystemUpdate === 'function') passiveCheckSystemUpdate(); }, 3500);
})();
