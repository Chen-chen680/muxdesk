function drawRightOverview(force) {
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
  const facts=uxFacts?.key===previewKey(p,'facts') ? uxFacts : null;
  const act=facts?.activity || lastLiveActivity || null;
  const usage=sessionUsage?.total_tokens?.input ? sessionUsage.total_tokens :
    facts?.meta.tokens || act?.last_tokens || sessionUsage?.last_tokens;
  const choice=recentModelChoice(p);
  const model=choice?.model || sessionUsage?.model || facts?.meta.model;
  const effort=choice?.effort || (!choice && sessionUsage?.effort);
  const ctx=sessionUsage?.context_used_pct;
  const pills=[p.tool, p.node_id, facts?.total && facts.total+' 条消息'];
  const stats=[];
  if (usage?.input || usage?.output) stats.push('输入 '+fmtTok(usage.input||0)+' · 输出 '+fmtTok(usage.output||0)+' tokens');
  if (sessionUsage?.context_window || ctx>0) stats.push('上下文剩余 '+Math.max(0,100-ctx).toFixed(1)+'%');
  const policy=sessionUsage?.approval_policy;
  const permission=skillCache.tool===p.tool && skillCache.commands.some(it=>it.cmd==='/permissions');
  const git=gitSnapshot ? [gitSnapshot.branch,gitSnapshot.count+' 个文件改动'].filter(Boolean).join(' · ') : '查看工作区改动';
  parts.push(`<div class="rp-sec session-facts">
    <div class="rp-sec-title"><strong>${esc(uxMeta(p).alias||p.session)}</strong>${esc(STATE_LABEL[p.status]||p.status)}</div>
    <div class="ux-sub">${esc(pills.filter(Boolean).join(' · '))}</div>
    <div class="ux-sub">${esc(p.cwd||'')}</div>
    <div class="ux-actions">
      ${harnessControls[p.tool]?`<button class="btn btn-sm" onclick="openModelModal()" title="切换模型与推理强度">${esc([model,effort].filter(Boolean).join(' · ')||'模型与强度')} ↗</button>
        <button class="btn btn-sm" onclick="openStatusModal()">用量</button>`:''}
      ${permission?`<button class="btn btn-sm" onclick="openNativeSlashInTerm('/permissions')">权限${policy?' · '+esc(policy):''} ↗</button>`:''}
    </div>
    ${policy&&!permission?`<div class="ux-sub">审批策略 · ${esc(policy)}</div>`:''}
    <div class="ux-sub">${esc(stats.join(' · '))}</div>
    <button class="btn btn-sm btn-ghost" onclick="openSessionView('git_diff')">${esc(git)} →</button>
  </div>`);
  const steps=Array.isArray(act?.recent_tools)?act.recent_tools.slice(-8):[];
  if (steps.length) {
    const time=fmtElapsedIso(act.started_at,p.status_since);
    parts.push(`<div class="rp-sec"><div class="rp-sec-title">工具调用记录 ${act.active && time?esc(time):''}</div>
      <ol class="ux-steps">${steps.map(step=>'<li>'+esc(String(step))+'</li>').join('')}</ol></div>`);
  }
  const subagents = (toolInfoCache && Array.isArray(toolInfoCache.subagents)) ? toolInfoCache.subagents : [];
  let actHtml = `<div class="rp-sec"><div class="rp-sec-title"><span>运行与子 Agent</span><span style="font-variant-numeric:tabular-nums">${esc(STATE_LABEL[p.status]||p.status)}</span></div>`;
  if (act && (act.active || (act.recent_tools || []).length)) {
    const stepTxt = act.current_tool || (act.recent_tools && act.recent_tools[act.recent_tools.length - 1]) || '';
    actHtml += `<div class="rp-item" style="cursor:default"><div class="rp-item-title">${act.active ? '正在执行' : '最近活动'} · ${act.tool_count || 0} 步</div>${stepTxt ? `<div class="rp-item-sub">${esc(stepTxt)}</div>` : ''}${act.thinking ? `<div class="rp-item-sub" style="white-space:normal;margin-top:4px;font-family:inherit">${esc(act.thinking.slice(0, 140))}</div>` : ''}</div>`;
  }
  if (subagents.length) {
    actHtml += subagents.slice(0, 8).map(sa => `<div class="rp-item" onclick="showHarnessDetails()"><div class="rp-item-title">${esc(sa.id)}</div><div class="rp-item-sub">${esc(sa.type || 'subagent')} · ${esc(sa.project || '')}</div></div>`).join('');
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
  let refHtml = `<div class="rp-sec"><div class="rp-sec-title"><span>会话文件 (${sessionFileRefs.length})</span><button type="button" class="btn btn-sm btn-ghost" style="height:20px;padding:0 6px;font-size:10.5px" onclick="openSessionView('git_diff')">改动</button></div>`;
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
      aHtml += plans.slice(0, 8).map(pl => `<button type="button" class="rp-item" data-name="${esc(pl.name)}" onclick="openArtifact('claude_plan',this.dataset.name,'')"><div class="rp-item-row"><span class="ft-badge ft-md">PLAN</span><span class="rp-item-title">${esc(pl.name)}</span></div>${pl.preview?`<div class="rp-item-sub" style="font-family:inherit">${esc(pl.preview)}</div>`:''}</button>`).join('');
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

  setHtmlIfChanged(box,parts.join(''));
  _scheduleKuMetaResolve(mergedKu);
}

function showHarnessDetails() {
  const details=uxEl('harnessDetails');
  details.open=true;
  details.scrollIntoView({block:'start'});
}
function drawHarnessDetails() {
  const panel=uxEl('toolInfoBox');
  if (!toolInfoCache || panel._renderedInfo===toolInfoCache) return;
  panel._renderedInfo=toolInfoCache;
  let h = '';
  if ((toolInfoCache.extra_launch_hints||[]).length) h += `<div class="info-sec"><h4>快捷启动命令</h4><div class="row" style="flex-wrap:wrap">` + toolInfoCache.extra_launch_hints.map(x => `<button class="btn" data-value="${esc(x.cmd)}" onclick="insertCommand(this.dataset.value)">${esc(x.label)}: <code>${esc(x.cmd)}</code></button>`).join('') + `</div></div>`;
  if ((toolInfoCache.plans||[]).length) h += `<div class="info-sec"><h4>Claude Plans (${toolInfoCache.plans.length}) — 点击预览</h4>` + toolInfoCache.plans.map(pl => `<div class="ev-item" style="cursor:pointer" data-name="${esc(pl.name)}" onclick="openArtifact('claude_plan',this.dataset.name,'')"><div class="ev-top"><b style="color:var(--accent)">${esc(pl.name)}</b><span>预览</span></div><div style="color:var(--muted)">${esc(pl.preview)}</div></div>`).join('') + `</div>`;
  if ((toolInfoCache.subagents||[]).length) h += `<div class="info-sec"><h4>Claude 子 Agent (${toolInfoCache.subagents.length})</h4>` + toolInfoCache.subagents.map(sa => `<div class="ev-item"><div class="ev-top"><b>${esc(sa.id)}</b><span>${esc(sa.type)}</span></div><div style="color:var(--muted)">${esc(sa.project)}</div></div>`).join('') + `</div>`;
  if ((toolInfoCache.sessions||[]).length) h += `<div class="info-sec"><h4>Claude 会话 (${toolInfoCache.sessions.length})</h4>` + toolInfoCache.sessions.map(s => `<div class="ev-item"><div class="ev-top"><b>${esc(s.name)}</b><span>${esc(s.status)} · v${esc(s.version)}</span></div><div style="color:var(--muted)">${esc(s.cwd)}</div></div>`).join('') + `</div>`;
  if ((toolInfoCache.models||[]).length) h += `<div class="info-sec"><h4>Codex 可用模型</h4><div class="row" style="flex-wrap:wrap">` + toolInfoCache.models.map(m => `<span class="tool-tag" style="padding:3px 7px;font-size:11.5px;text-transform:none">${esc(m)}</span>`).join('') + `</div></div>`;
  if ((toolInfoCache.recent_prompts||[]).length) h += `<div class="info-sec"><h4>Codex 近期指令（点击填入）</h4>` + toolInfoCache.recent_prompts.map(rp => `<div class="ev-item" style="cursor:pointer" data-value="${esc(rp.text)}" onclick="insertCommand(this.dataset.value)">${esc(rp.text)}</div>`).join('') + `</div>`;
  if ((toolInfoCache.conversations||[]).length) h += `<div class="info-sec"><h4>agy 最近对话与 Artifacts <button type="button" class="btn btn-sm" style="margin-left:8px" onclick="openArtifactBrowser()">打开产物浏览器</button></h4>` + toolInfoCache.conversations.map(c => `<div class="ev-item"><div class="ev-top"><b>${esc(c.short_id)}${c.current?' <span class="art-badge cur">当前会话</span>':''}</b><span>${esc(c.id)}</span></div><div class="row" style="flex-wrap:wrap;gap:5px;margin-top:4px">${(c.artifacts||[]).length ? c.artifacts.map(a => `<button class="btn btn-sm" style="padding:2px 7px;font-size:11px" data-name="${esc(a)}" data-conv="${esc(c.id)}" onclick="openArtifact('agy_artifact',this.dataset.name,this.dataset.conv)">${esc(a)}</button>`).join('') : '<span style="color:var(--muted)">(无 .md 产物)</span>'}</div></div>`).join('') + `</div>`;
  uxEl('harnessDetails').hidden=!h;
  setHtmlIfChanged(uxEl('toolInfoBox'),h);
}
