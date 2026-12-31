const sendTa = document.getElementById('sendText');
sendTa.addEventListener('compositionstart', () => { sendTa.isComposing = true; });
sendTa.addEventListener('compositionend', () => {
  sendTa.isComposing = false;
  autoSizeComposer();
  updateAutocomplete();
});
// Never collapse a live input to measure it. Even a synchronous reset clamps the
// adjacent scroll port before the final height is applied, moving messages on each key.
let composerMeasure;
function sizeComposerInput(el) {
  if (!el || window.CSS?.supports('field-sizing', 'content')) return;
  if (!el.value) {
    if (el.style.height) el.style.removeProperty('height');
    return;
  }
  if (!el.clientWidth) return;
  if (!composerMeasure) {
    composerMeasure = document.createElement('textarea');
    composerMeasure.tabIndex = -1;
    composerMeasure.setAttribute('aria-hidden', 'true');
    composerMeasure.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;inset:0 auto auto 0;height:0;min-height:0;overflow:hidden;resize:none;border:0';
    document.body.appendChild(composerMeasure);
  }
  const css = getComputedStyle(el);
  const mirror = composerMeasure;
  mirror.style.width = el.clientWidth + 'px';
  for (const prop of ['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','padding',
                      'tabSize','whiteSpace','wordBreak','overflowWrap']) {
    mirror.style[prop] = css[prop];
  }
  mirror.value = el.value;
  const height = mirror.scrollHeight + el.offsetHeight - el.clientHeight;
  mirror.value = '';
  const px = Math.min(parseFloat(css.maxHeight) || Infinity, Math.max(parseFloat(css.minHeight) || 0, height)) + 'px';
  if (el.style.height !== px) el.style.height = px;
}

function autoSizeComposer() {
  if (!sendTa) return;
  if (typeof memSuggestInput !== 'undefined' && memSuggestInput && sendTa.value !== memSuggestInput) clearMemSuggestions();
  const isMob = isMobileUI();
  sizeComposerInput(sendTa);
  const mdHl = document.getElementById('sendMdHl');
  if (mdHl && typeof syncInlineMdBackdrop === 'function') {
    if (mdPreviewOn || !sendTa.value.trim() || (isMob && (sendTa.isComposing || sendTa.value.length > 4000))) {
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
  if (!sendTa.isComposing) updateAutocomplete();
  if (selectedKey && typeof syncPasteChips === 'function') syncPasteChips(selectedKey, sendTa, 'sendPasteStrip');
  const rk = selectedKey, val = sendTa.value;
  if (rk) {
    rememberDraft(rk, val);
    syncDraftInputsForKey(rk, val, sendTa);
  }
  clearTimeout(draftSaveTimer);
  // Persist current state, never a pre-send snapshot captured by a stale timer.
  draftSaveTimer = setTimeout(() => { if (rk) persistDraft(rk); renderList(); }, 180);
});
window.addEventListener('pagehide', () => {
  if (selectedKey) persistDraft(selectedKey);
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
    if (k === 'f' && selectedKey) { e.preventDefault(); openTermSearch(); return; }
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
    const sheet = document.querySelector('.mob-sheet-bg.open');
    if (sheet) { e.preventDefault(); closeMobSheet(sheet.id); return; }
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
    if (termSearchOpen) { closeTermSearch(); return; }
    const kwIns = document.getElementById('kuInsertModal');
    if (kwIns && kwIns.style.display === 'flex' && typeof kuCloseInsertModal === 'function') { kuCloseInsertModal(); return; }
    const kwBm = document.getElementById('kuBlockMenu');
    if (kwBm && kwBm.style.display === 'flex') { kwBm.style.display = 'none'; return; }
    if (typeof kuStudioState !== 'undefined' && kuStudioState.slashOpen && typeof _kuCloseSlash === 'function') { _kuCloseSlash(); return; }
    if (typeof kuEditorState !== 'undefined' && kuEditorState.open) {
      if (kuEditorState.findOpen) { toggleKuFindBar(false); return; }
      if (kuEditorState.zen) { toggleKuZenMode(false); return; }
    }
    if (rightPanelOpen && ['prompts','overview'].includes(rightPanelTab) &&
        !document.querySelector('.modal-bg.open,.menu-pop.open,.ac-pop.open')) {
      closeRightPanel(); return;
    }
    closeModals(); closeMoreMenu(); closeAc();
  }
});
