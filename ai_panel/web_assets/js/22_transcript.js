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
  if (historyWindow?.before) {
    const target = selectedKey;
    loadEarlier(true).then(ok => { if (ok && target === selectedKey) jumpToQuotedSource(needle); });
    return;
  }
  if (expandEarlierMessages) expandEarlierMessages();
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

let expandEarlierMessages = null;
// A rolling server window may drop the paragraph being read. Keep the DOM
// intact during mobile scroll and retain only the newest response in memory.
let pendingMobileTranscript = null;
function resumeMobileTranscript(jump) {
  const next = pendingMobileTranscript;
  if (!next) return false;
  pendingMobileTranscript = null;
  const p = currentPane();
  if (!p || next.key !== selectedKey || next.instance !== p.instance || detailHidden() || activeTab !== 'transcript') return false;
  if (jump) forceTranscriptBottom = true;
  drawTranscript(mergeHistory(next.data), p, next.key, true, false,
    document.getElementById('transcriptBox'), document.getElementById('viewerArea'), false);
  return true;
}

function syncTranscriptStatus(data, p, key) {
  lastLiveActivity = data.live_activity || null;
  const ls = data.live_status;
  if (typeof updatePaneBtwState === 'function') updatePaneBtwState(key, ls?.btw_state || null);
  if (ls?.interactive_prompt) {
    renderInteractivePrompt(ls.interactive_prompt, key);
  } else if (p.node_id !== 'local') {
    if (currentInteractiveKey !== key) renderInteractivePrompt(null, key);
    probeInteractivePromptFromTail(p);
  } else {
    renderInteractivePrompt(null, key);
  }
}
async function fetchTranscript(manual) {
  const p = currentPane(); if (!p) return;
  if (detailHidden() || (!manual && transcriptBusy)) return;
  const key = p.remote_key, seq = ++transcriptReqSeq;
  transcriptBusy = true;
  const box = document.getElementById('transcriptBox'), v = document.getElementById('viewerArea');
  const isNew = key !== lastTranscriptKey;
  if (isNew) { resetHistoryWindow(); expandEarlierMessages = null; actDetailsOpen = false; lastTranscriptUserMsgs = []; lastTranscriptPrompts = []; activePromptIdx = -1; lastPromptsSig = ''; renderPromptOutline(); box.innerHTML = `<div class="msg-card"><div class="skel" style="width:28%"></div><div class="skel" style="width:92%"></div><div class="skel" style="width:84%"></div><div class="skel" style="width:65%"></div></div>`; }
  if (isNew) showViewPreview(p, 'transcript', box);
  let data = null;
  try {
    const prevSig = (!manual && !isNew && p.status !== 'running' && lastTranscriptServerSigMap[key]) ? lastTranscriptServerSigMap[key] : '';
    const saved = isNew && savedPosition(p, 'transcript');
    const anchor = isNew ? (saved?.mid || pendingReadState?.mid || '') : '';
    const size = isMobileUI() && !(isNew && pendingReadState && !anchor) ? 24 : 80;
    const url = transcriptUrl(p,size,'',anchor,prevSig);
    data = await readView('transcript', url);
  } finally {
    if (seq === transcriptReqSeq) transcriptBusy = false;
  }
  if (!data || seq !== transcriptReqSeq || selectedKey !== key || detailHidden()) return;
  if (!data.ok || data.unchanged) finishView(p,'transcript',data.ok);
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
  const recent = data.ok && (data.messages || []).slice(-4).filter(m => m.role === 'user' || m.role === 'assistant');
  if (data.ok) rememberView(p, 'transcript', recent && recent.map(m => (m.text || '').slice(-3000)).join('\n\n'));
  const reading = !manual && !isNew && !forceTranscriptBottom && pendingJumpIdx === null
    && activeTab === 'transcript' && isMobileUI() && !isViewerNearBottom() && lastTranscriptMsgCount > 0;
  if (!data.ok) {
    renderInteractivePrompt(null, key);
    if (reading || (!isNew && lastTranscriptMsgCount)) return;
    pendingMobileTranscript = null;
    box.innerHTML = `<div class="empty">${esc(data.error||'读取失败')}</div>`;
    return;
  }
  // Approvals and status remain live independently of the reading position.
  syncTranscriptStatus(data, p, key);
  if (reading) {
    if (data.sig) lastTranscriptServerSigMap[key] = data.sig;
    const msgs = data.messages || [];
    const changed = msgs.length > 0 && (Number(data.message_count || msgs.length) !== lastTranscriptTotalCount
      || _txMsgSig(msgs[msgs.length - 1]) !== lastTranscriptTailInfo?.sig);
    pendingMobileTranscript = { key, instance: p.instance, data, changed };
    updateJumpPill();
    return;
  }
  pendingMobileTranscript = null;
  if (!manual && !isNew) {
    await new Promise(requestAnimationFrame);
    if (seq !== transcriptReqSeq || !sameView(p) || detailHidden() || activeTab !== 'transcript') return;
    if (isMobileUI() && !isViewerNearBottom() && !forceTranscriptBottom && pendingJumpIdx === null) {
      if (data.sig) lastTranscriptServerSigMap[key] = data.sig;
      pendingMobileTranscript = {key,instance:p.instance,data,changed:true};
      updateJumpPill();
      return;
    }
  }
  // Publish the signature only after accepting the new body. A superseded
  // frame must not let a later if_sig read skip an update that never rendered.
  drawTranscript(mergeHistory(data), p, key, manual, isNew, box, v, false);
  if (data.sig) lastTranscriptServerSigMap[key] = data.sig;
  finishView(p,'transcript',true);
}

function drawTranscript(data, p, key, manual, isNew, box, v, expand) {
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
  lastTranscriptTailInfo = _tailMsgObj ? { mid:_tailMsgObj.mid, sig: _txMsgSig(_tailMsgObj), ts: _tailMsgObj.ts || '' } : null;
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
    visitReferences(m, 'refs', _pushRef, collect => {
      if (m.role !== 'assistant' || !m.text) return;
      let rm;
      _refRe.lastIndex = 0;
      while ((rm = _refRe.exec(m.text)) !== null) collect(rm[1], rm[2]);
      // Strip markdown links & URLs before scanning bare doc/data paths.
      const stripped = m.text
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/https?:\/\/[^\s)>"']+/gi, ' ')
        .replace(/\[[^\]]+\]\([^)]+\)/g, ' ');
      let bm;
      _bareRefRe.lastIndex = 0;
      while ((bm = _bareRefRe.exec(stripped)) !== null) collect('', bm[1]);
    });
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
    visitReferences(m, 'ku', _pushKu, collect => {
      const src = m.role === 'user' ? 'user' : 'assistant';
      if (m.text) {
        let km;
        _kuMdRe.lastIndex = 0;
        while ((km = _kuMdRe.exec(m.text)) !== null) collect(km[2], km[1], src, '');
        _kuBareRe.lastIndex = 0;
        while ((km = _kuBareRe.exec(m.text)) !== null) collect(km[1], '', src, '');
      }
      if (Array.isArray(m.tools)) {
        m.tools.forEach(ts => {
          const s = String(ts || '');
          if (!s) return;
          let km;
          _kuBareRe.lastIndex = 0;
          while ((km = _kuBareRe.exec(s)) !== null) collect(km[1], '', 'agent_read', '');
          if (/ku|query-content|edit-mdsl|publish-doc/i.test(s)) {
            _kuDidRe.lastIndex = 0;
            while ((km = _kuDidRe.exec(s)) !== null) collect('', '', 'agent_read', km[1]);
          }
        });
      }
    });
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
  const ls = data.live_status || null;
  const optActive = !!(optimisticMsg && optimisticMsg.key === key);
  const showAct = !!((act && act.active) || p.status === 'running' || (ls && ls.status_line) || optActive);
  const qItems = panePendingQueue(p);
  const meta = data.meta || {};
  uxFacts = {key:previewKey(p,'facts'), meta, activity:data.live_activity, total:lastTranscriptTotalCount};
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
  const sig = `${key}|${p.status}|${data.sig || ''}|${data.source_file||''}|${msgs.length}|${lastMsg?(lastMsg.text||'').length:0}|${lastMsg?(lastMsg.tools||[]).length:0}|${actSig}|${lsSig}|${optSig}|${qSig}|${meta.model||''}|${tokSig}`;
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
  let anchorMid = '', anchorSig = '', anchorDelta = 0, anchorIndex = -1;
  if (!isNew && !forceTranscriptBottom && (!wasNearBottom || expand)) {
    const _cardsEl = box.querySelectorAll(':scope > .msg-card[data-msig]');
    for (let _ai = 0; _ai < _cardsEl.length; _ai++) {
      const _el = _cardsEl[_ai];
      if (_el.offsetTop + _el.offsetHeight > prevScrollTop + 2) {
        anchorIndex = (_txPatchState.start || 0) + _ai;
        anchorMid = _el.dataset.mid;
        anchorSig = _el.getAttribute('data-msig') || '';
        anchorDelta = _el.offsetTop - prevScrollTop;
        break;
      }
    }
  }
  const curMsgSigs = msgs.map(_txMsgSig);
  const horizontal = [];
  if (expand) for (const el of box.querySelectorAll('pre, .md-table-wrap')) {
    const card = el.closest('[data-mid]');
    if (card?.dataset.mid && el.scrollLeft) horizontal.push([card.dataset.mid,
      Array.from(card.querySelectorAll('pre, .md-table-wrap')).indexOf(el), el.scrollLeft]);
  }
  const unreadIdx = isNew ? _resolveUnreadAnchorIndex(msgs, curMsgSigs, pendingReadState, lastTranscriptTotalCount) : -1;
  const unreadCnt = (unreadIdx > 0 && unreadIdx < msgs.length) ? (msgs.length - unreadIdx) : 0;
  // Keep the full response for search, copy and navigation. Only build
  // recent cards until history is requested or an older unread item needs it.
  const compact = !data.paged && isMobileUI() && !expand && (isNew || !_txPatchState.expanded);
  const sameHead = !isNew && _txPatchState.firstSig === curMsgSigs[0];
  const start = compact ? Math.min(Math.max(0, msgs.length - 24),
    sameHead ? (_txPatchState.start ?? msgs.length) : msgs.length,
    isNew ? (savedPosition(p,'transcript')?.pos ?? msgs.length) : msgs.length,
    unreadIdx > 0 ? unreadIdx : msgs.length, pendingJumpIdx ?? msgs.length) : 0;
  expandEarlierMessages = start ? () => {
    if (selectedKey !== key || currentPane()?.instance !== p.instance) return;
    drawTranscript(data, currentPane(), key, true, false, box, v, true);
  } : null;
  const canPatch = !isNew && !!data.before === !!_txPatchState.before && _txPatchState.start === start
    && _txPatchState.key === key
    && !box.querySelector('#unreadDivider')
    && !!box.querySelector(':scope > .chat-meta-bar');
  const existingCards = canPatch ? box.querySelectorAll(':scope > .msg-card[data-msig]') : [];
  let prefixLen = 0;
  if (canPatch && existingCards.length > 0) {
    const maxP = Math.min(msgs.length - start, _txPatchState.sigs.length, existingCards.length);
    while (prefixLen < maxP && _txPatchState.sigs[prefixLen] === curMsgSigs[start + prefixLen] &&
           (!data.paged || _txPatchState.rows[prefixLen] === msgs[start + prefixLen])) {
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
  const older = start ? '<button type="button" class="chat-older btn" onclick="expandEarlierMessages?.()">查看更早的 ' + start + ' 条消息</button>' : '';
  const pageBtn = data.before ? '<button type="button" class="chat-older btn" onclick="loadEarlier()">查看更早消息</button>' : '';
  const hdr = pageBtn + older + `<div class="chat-meta-bar"><div class="meta-line">${metaInnerHtml}</div><button class="meta-link" onclick="switchTab('tail')">终端</button></div>`;
  const cardsArr = [];
  for (let idx = start + prefixLen; idx < msgs.length; idx++) {
    const m = msgs[idx];
    const isUser = m.role === 'user';
    const mid = msgCopyStore.length; msgCopyStore.push(m.text || '');
    const ts = m.ts ? new Date(m.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    let toolHtml = '';
    if (m.tools && m.tools.length) {
      const tcnt = m.tool_count || m.tools.length;
      const tfKey = `${m.mid || m.ts || idx}|${tcnt}|${String(m.tools[0] || '').slice(0, 40)}`;
      const tfOpen = expandedToolFolds.has(tfKey) ? ' open' : '';
      toolHtml = `<details class="tool-fold" data-tf-key="${esc(tfKey)}" ontoggle="onToolFoldToggle(this)"${tfOpen}><summary>已调用 ${tcnt} 个工具</summary><div class="tool-list">${m.tools.map(t => `<div title="${esc(t)}">${esc(t)}</div>`).join('')}</div></details>`;
    }
    const longUser = isUser && (typeof isLongUserMessage === 'function' ? isLongUserMessage(m.text || '') : (m.text || '').length > 260);
    const rawText = m.text || '';
    const lineCount = rawText ? rawText.split('\n').length : 0;
    // Auto-folding of agent/assistant replies is disabled so long responses always display in full.
    const longAsst = false;
    const bodyHtml = rawText ? cachedMarkdown(m,p) : '';
    let ufKey = '';
    if (longUser) {
      ufKey = `${m.mid || m.ts || idx}|${rawText.length}|${rawText.slice(0, 40)}`;
    }
    let wrappedBody = '';
    if (longUser) {
      wrappedBody = buildUserFoldHtml(rawText, ufKey, `um_${idx}`, expandedUserFolds, false);
    } else if (longAsst) {
      const afKey = `${m.mid || m.ts || idx}|${rawText.length}|${rawText.slice(0, 32)}`;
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
    const footHtml = rawText ? `<div class="msg-foot">${ts ? `<span>${esc(ts)}</span>` : ''}${quoteJumpHtml}<button class="msg-copy msg-quote" onclick="uxMessage(this,'quote')">引用</button>${favBtn}<button class="msg-copy" onclick="uxMessage(this,'message')" aria-label="消息操作">•••</button><button class="msg-copy msg-clipboard" onclick="copyText(msgCopyStore[${mid}],'已复制')">复制</button></div>` : '';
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
    cardsArr.push(`${dividerHtml}<div${msgIdAttr} data-row="${idx}" data-copy="${mid}" data-mid="${esc(m.mid || '')}" data-msig="${esc(_mSig)}" class="msg-card${isUser?' user':''}">${roleHdr}${toolHtml}${userImgsHtml}${wrappedBody}${footHtml}</div>`);
    nextSigs.push(_mSig);
    nextMsgEnds.push(msgCopyStore.length);
    nextCodeEnds.push(codeCopyStore.length);
  }
  const cards = cardsArr.join('');
  _txPatchState = { key, rows:data.paged ? msgs : [], before:data.before, start, expanded: !compact, firstSig: curMsgSigs[0], sigs: nextSigs, msgEnds: nextMsgEnds, codeEnds: nextCodeEnds };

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

  if (p.status==='done' && !optActive && _lastAsst) {
    const facts=[];
    if (act?.tool_count) facts.push('工具调用 '+Number(act.tool_count)+' 次');
    if (sessionFileRefs.length) facts.push('引用 '+sessionFileRefs.length+' 个文件');
    actHtml+=`<div class="ux-finished"><div class="ux-outcome"><strong>本轮已结束</strong>
      <span class="ux-sub">${esc(facts.join(' · '))}</span></div>
      <button class="btn btn-sm" onclick="openRightPanel('changes')">工作区改动</button>
      <button class="btn btn-sm" onclick="openRightPanel('files')">查看产物</button>
      <button class="btn btn-sm" onclick="uxContinue()">继续提问</button></div>`;
  }
  let qHtml = '';
  if (qItems.length) {
    qHtml = qItems.map(it => `<div class="queue-inline-card">
      <div class="queue-inline-head">
        <span>排队 #${it.id}</span>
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
  for (const [id,idx,x] of horizontal) {
    const card = Array.from(box.querySelectorAll('[data-mid]')).find(el => el.dataset.mid === id);
    const scroller = card?.querySelectorAll('pre, .md-table-wrap')[idx];
    if (scroller) scroller.scrollLeft = x;
  }
  lastTranscriptKey = key; lastTranscriptSig = sig;
  if (termSearchOpen && termSearchQuery.trim() && activeTab==='transcript' && !historyWindow?.before && !expandEarlierMessages) {
    applyTermSearch(false);
  }
  if (rightPanelOpen && rightPanelTab==='prompts') uxOutline();
  if (rightPanelOpen && rightPanelTab==='files') uxWorkTab();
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
  } else if (isNew && restorePosition(p,'transcript',v)) {
    pendingReadState = null;
    forceTranscriptBottom = false;
  } else if (!expand && (isNew || forceTranscriptBottom || (optActive && optimisticMsg.ts !== window._lastScrolledOptTs) || (document.getElementById('autoScroll').checked && wasNearBottom))) {
    if (optActive) window._lastScrolledOptTs = optimisticMsg.ts;
    pendingReadAnchor = 0;
    pendingReadState = null;
    forceTranscriptBottom = false;
    if (typeof scrollViewerToBottomSettled === 'function') scrollViewerToBottomSettled(v, key);
    else v.scrollTop = v.scrollHeight;
    markCurrentTranscriptRead();
  } else if (anchorSig) {
    // Repeated prompts can have identical signatures. Prefer the original row.
    const after = box.querySelectorAll(':scope > .msg-card[data-msig]');
    let anchor = anchorMid ? Array.from(after).find(el => el.dataset.mid === anchorMid) : after[anchorIndex - start];
    if (!anchor || (!anchorMid && anchor.dataset.msig !== anchorSig)) anchor = Array.from(after).find(el => el.dataset.msig === anchorSig);
    v.scrollTop = anchor ? Math.max(0, anchor.offsetTop - anchorDelta) : prevScrollTop;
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
  if (rightPanelOpen && rightPanelTab==='prompts') uxOutline();
  if (rightPanelOpen && rightPanelTab === 'prompts' && historyWindow?.before && !historyRequest) loadEarlier(true);
  if (isMobileUI() && (!rightPanelOpen || rightPanelTab !== 'prompts')) return;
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
  if (expandEarlierMessages && !document.getElementById('umsg_' + idx)) expandEarlierMessages();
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
  cancelViewerScrollSettle();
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
  if (!rightPanelOpen || rightPanelTab !== 'prompts' || activeTab !== 'transcript' || !lastTranscriptPrompts.length) return;
  if (_promptSyncRaf) return;
  _promptSyncRaf = requestAnimationFrame(() => {
    _promptSyncRaf = 0;
    if (!rightPanelOpen || rightPanelTab !== 'prompts' || activeTab !== 'transcript' || !lastTranscriptPrompts.length) return;
    const v = document.getElementById('viewerArea');
    const vTop = v.getBoundingClientRect().top + 52;
    // Prompts are ordered newest-first. Older cards may not be mounted yet.
    let lo = 0, hi = lastTranscriptPrompts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const el = document.getElementById('umsg_' + lastTranscriptPrompts[mid].idx);
      if (!el || el.getBoundingClientRect().top <= vTop) hi = mid;
      else lo = mid + 1;
    }
    const bestIdx = lastTranscriptPrompts[lo]?.idx ?? -1;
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
let diffSeq = 0;
async function fetchGitDiff(filePath) {
  const seq = ++diffSeq;
  const key = selectedKey;
  if (typeof loadGitDiff !== 'function' && !await loadFeature('diff')) return;
  if (seq !== diffSeq || key !== selectedKey) return;
  await loadGitDiff(filePath, seq);
  if (seq===diffSeq && key===selectedKey && activeTab==='git_diff' && termSearchOpen) applyTermSearch(false);
}
