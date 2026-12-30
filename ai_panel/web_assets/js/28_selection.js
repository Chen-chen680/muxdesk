function _resolveSelAskContext(node) {
  const el = (node && node.nodeType === 1) ? node : (node && node.parentElement);
  if (!el || el.closest('.result-bar, .msg-foot, .composer, .ml-comp, input, textarea, select, [contenteditable="true"]')) return null;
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

function _maybeShowSelAskPop() {
  const pop = document.getElementById('selAskPop');
  const sel = window.getSelection();
  if (!sel?.rangeCount || sel.isCollapsed) return hideSelAskPop();
  const range = sel.getRangeAt(0);
  const ctx = _resolveSelAskContext(range.commonAncestorContainer);
  if (!ctx) return hideSelAskPop();
  const text = sel.toString().replace(/\r\n/g, '\n');
  const rect = range.getBoundingClientRect();
  if (!text.trim() || (!rect.width && !rect.height)) return hideSelAskPop();

  selAskState = {...ctx, text, pane:{...ctx.pane}};
  const side = harnessControls[ctx.pane.tool]?.side;
  const btw = document.getElementById('selAskSide');
  btw.hidden = !side;
  btw.title = side ? `用 ${side} 旁路提问，不打断当前对话` : '';
  pop.style.setProperty('--actions', side ? '5' : '4');
  const fav = document.getElementById('selAskFav');
  const saved = isBookmarked(ctx.pane.remote_key, text);
  fav.setAttribute('aria-pressed', String(saved));
  fav.title = saved ? '取消收藏选中文字' : '收藏选中文字';
  fav.querySelector('span').textContent = saved ? '已收藏' : '收藏';

  const vv = window.visualViewport;
  const vw = vv?.width || innerWidth, vh = vv?.height || innerHeight;
  const x = vv?.offsetLeft || 0, y = vv?.offsetTop || 0;
  const mobile = isTouchPhone() || vw < 480;
  pop.classList.toggle('mob-pinned', mobile);
  pop.classList.add('open');
  const w = pop.offsetWidth, h = pop.offsetHeight;
  const center = mobile ? x + vw / 2 : rect.left + rect.width / 2;
  const above = rect.top - h - 10, below = rect.bottom + 10;
  const bottom = y + vh - h - 8;
  let top = above >= y + 8 ? above : below;
  if (mobile) {
    // Keep clear of selection handles, the mobile keyboard and the composer.
    const composer = document.querySelector('.composer').getBoundingClientRect();
    const dock = composer.height && !ctx.inMdModal ? Math.min(bottom, composer.top - h - 8) : bottom;
    if (dock >= rect.bottom + 22) top = dock;
    else if (above >= y + 28) top = above - 20;
    else if (below > bottom) top = bottom;
  }
  pop.style.left = Math.round(Math.max(x + 8, Math.min(center - w/2, x + vw - w - 8))) + 'px';
  pop.style.top = Math.round(Math.max(y + 8, Math.min(top, bottom))) + 'px';
}

function askFromSelection(action) {
  const st = selAskState;
  hideSelAskPop();
  window.getSelection()?.removeAllRanges();
  if (!st || action === 'close') return;
  if (action === 'copy') return copyText(st.text, '已复制选中内容');
  if (!btwTargetMatches(st.pane, st.slotIdx) || (st.slotIdx < 0 && multiLayoutActive)) {
    return toast('会话已切换，请重新选择文字', true);
  }
  const text = st.text.trim();
  if (action === 'fav') {
    const added = addBookmarkRecord(text, 'assistant', new Date().toISOString(), true, st.pane);
    return toast(added ? '已收藏选中文字' : '已取消收藏');
  }
  if (st.inMdModal) closeModals();
  if (action === 'memory') return openMemoryFromSelection({...st, text});
  if (action === 'btw') {
    const compact = text.replace(/\s+/g, ' ');
    const clipped = compact.length > 360 ? compact.slice(0, 360) + '…' : compact;
    const prefix = st.sourceLabel ? `关于 \`${st.sourceLabel}\` 中的「${clipped}」：` : `关于「${clipped}」：`;
    return openBtwModal(st.pane, '/btw', st.slotIdx, prefix);
  }

  const split = st.slotIdx >= 0;
  const input = document.getElementById(split ? 'mlInput_' + st.slotIdx : 'sendText');
  if (!input) return toast('当前会话没有可用的输入框', true);
  if (!split) {
    if (isMobileUI() && rightPanelOpen) {
      closeRightPanel();
      if (rightPanelOpen) return;
    }
    uxFocus(false);
    setMdPreview(false, true);
  }
  const quote = _formatSelectionQuote(text, st.sourceLabel);
  const draft = input.value.trimEnd();
  input.value = (draft ? draft + '\n\n' : '') + quote + '\n\n';
  input.dispatchEvent(new Event('input', {bubbles:true}));
  input.focus({preventScroll:true});
  input.setSelectionRange(input.value.length, input.value.length);
  toast(split ? `已引用到 #${st.slotIdx + 1} ${st.pane.session}，请输入追问` : '已引用选中文字，请输入追问');
}
