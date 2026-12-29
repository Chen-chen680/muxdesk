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
async function startKuEditor() {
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
