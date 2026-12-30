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

  if (harnessControls[t]?.effort === 'model_suffix') {
    const families = new Map();
    for (const m of rawModels) {
      if (!m?.id || /^<.*>$/.test(m.id)) continue;
      const match = m.id.match(/^(.+)-(minimal|low|medium|high|xhigh|max|ultra)(-fast)?$/i);
      const base = match ? match[1] + (match[3] || '') : m.id;
      if (!families.has(base)) families.set(base, []);
      families.get(base).push({id:m.id, label:m.label || m.id, effort:match?.[2].toLowerCase() || '',
        isCur:!!curL && m.id.toLowerCase() === curL});
    }
    const order = ['', 'minimal','low','medium','high','xhigh','max','ultra'];
    const items = [];
    for (const [base, choices] of families) {
      if (!matchesQ([base, ...choices.flatMap(v => [v.id, v.label])])) continue;
      choices.sort((a,b)=>order.indexOf(a.effort)-order.indexOf(b.effort));
      const chosen = choices.find(v=>v.isCur) || choices[0];
      const variants = choices.filter(v=>v.effort);
      const levels = variants.map(v=>v.effort);
      items.push({id:chosen.id, name:choices.length>1 ? base : chosen.label, desc:'', mult:'',
        isCur:chosen.isCur, variants:choices, efforts:levels,
        rangeTag:levels.length>1 ? levels[0]+'–'+levels.at(-1) : (levels[0] || '')});
    }
    items.sort((a,b)=>Number(b.isCur)-Number(a.isCur));
    if (items.length) groups.push({title:harnessControls[t].name+' 模型',items});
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

let modelTarget = null;
let modelSwitchBusy = false;
function renderModelPop(data) {
  activeModelCatalog = data;
  const pending = recentModelChoice(currentPane());
  if (pending) {
    const model = pending.model || data.current_model;
    const efforts = data.models?.find(m => m.id === model)?.efforts;
    data = {...data, current_model:model,
      current_effort:pending.effort || (model === data.current_model ? data.current_effort : ''),
      available_efforts:efforts?.length ? efforts : data.available_efforts};
  }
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
  toolTag.setAttribute('data-tool', t);
  toolTag.textContent = harnessControls[t]?.name || t.toUpperCase();
  curEl.textContent = cur ? (curEff ? `${cur} · ${curEff}` : cur) : '未检测到当前模型';
  setModelButtonLabel(t, cur, curEff);

  const groups = buildModelGroups(data, search ? search.value : '');
  const variants = harnessControls[t]?.effort === 'model_suffix';
  const currentFamily = variants && groups[0]?.items.find(it=>it.isCur);
  const effList = variants ? currentFamily?.efforts || [] : data.available_efforts || [];
  if (effBox && effList.length) {
    const modeLabel = t === 'codex' ? '点击直接切换' : (data.effort_mode === 'direct' ? '/effort' : '变体');
    effBox.style.display = 'block';
    effBox.innerHTML = `<div class="mp-effort-head"><span>思考强度${curEff ? ` · ${esc(curEff)}` : ''}</span><span>${modeLabel}</span></div>`
      + effortButtons(effList, curEff);
  } else if (effBox) {
    effBox.style.display = 'none';
  }

  modelFlatItems = [];
  let h = '';
  const curP = currentPane();
  const nodeObj = curP && curP.node_id !== 'local' ? nodes.find(n => n.node_id === curP.node_id) : null;
  if (nodeObj && latestAgentVer && nodeObj.version && nodeObj.version !== latestAgentVer) {
    const upAct = nodeObj.version === '0.1.0'
      ? `<button type="button" class="btn btn-sm btn-warn" onclick="copyUpgradeCmd()">复制升级命令</button>`
      : `<button type="button" class="btn btn-sm btn-primary" onclick="closeModelPop();upgradeRemoteNode('${esc(nodeObj.node_id)}')">升级到 v${esc(latestAgentVer)}</button>`;
    h += `<div class="mp-node-warn"><div>节点 <b>${esc(nodeObj.node_id)}</b> 当前为 v${esc(nodeObj.version)}（最新 v${esc(latestAgentVer)}），模型列表和可用档位以该节点实际支持的功能为准。</div><div class="row" style="gap:6px">${upAct}<button type="button" class="btn btn-sm" onclick="openNativeSlashInTerm('/model')">打开原生 /model</button></div></div>`;
  }
  const realCount = (data.models || []).filter(m => m && m.id && !/^<.*>$/.test(String(m.id).trim())).length;
  if (!realCount) {
    h += '<div class="empty">当前节点未返回模型列表。可输入完整模型 ID，或打开原生菜单查看。</div>';
  } else if (t === 'claude' && realCount <= 5) {
    h += `<div style="padding:8px 10px 6px"><button type="button" class="btn btn-primary" style="width:100%;justify-content:center" onclick="openNativeSlashInTerm('/model')">打开原生 /model 菜单</button><div style="font-size:11px;color:var(--muted);margin-top:4px;text-align:center">当前节点未配置完整列表，点击直接唤起原生选择</div></div>`;
  }
  for (const g of groups) {
    h += `<div class="mp-grp">${esc(g.title)}</div>`;
    for (const it of g.items) {
      const idx = modelFlatItems.length;
      modelFlatItems.push(it);
      const multHtml = it.mult ? `<span class="mp-mult">${esc(it.mult)}</span>` : '';
      const expandable = canPickEffort(it);
      const varHtml = it.rangeTag ? `<span class="mp-mult" title="支持的推理强度">${esc(it.rangeTag)}${expandable ? ' ⌄' : ''}</span>` : '';
      const expand = expandable ? ' aria-expanded="false"' : '';
      h += `<div${expand} role="button" tabindex="0" class="mp-item${it.isCur?' active':''}${idx===modelKbIdx?' kb-focus':''}" data-mp-idx="${idx}" onclick="selectModelFlat(${idx})" onmouseenter="hoverModelFlat(${idx})">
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
  body.onkeydown = e => {
    if (e.target.matches('.mp-item') && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      selectModelFlat(Number(e.target.dataset.mpIdx));
    }
  };
  if (countEl) countEl.textContent = `${modelFlatItems.length} 项`;
  if (modeHint) modeHint.textContent = modelFlatItems.some(canPickEffort) ? '选择模型后可同时设置思考强度' : '↑/↓ 移动 · Enter 切换 · Esc 关闭';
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
function effortButtons(levels, current, index = -1) {
  return `<div class="mp-seg">${levels.map(level => {
    const on = level === current;
    return `<button type="button" class="mp-seg-btn${on?' active':''}" aria-pressed="${on}" data-effort="${esc(level)}" onclick="applySwitchEffort(this.dataset.effort,${index})">${esc(level)}</button>`;
  }).join('')}</div>`;
}
function canPickEffort(item) {
  return item.variants.length > 1 || (activeModelCatalog?.tool === 'codex' && item.efforts?.length);
}
function selectModelFlat(idx) {
  const item = modelFlatItems[idx];
  if (!item || modelSwitchBusy) return;
  if (!canPickEffort(item)) return applySwitchModel(item.id, item.variants[0]?.effort);
  const body = document.getElementById('modelPopBody');
  const row = body.querySelector(`[data-mp-idx="${idx}"]`);
  const expanded = row.getAttribute('aria-expanded') === 'true';
  body.querySelector('.mp-pick')?.remove();
  body.querySelector('[aria-expanded=true]')?.setAttribute('aria-expanded', 'false');
  if (expanded) return;
  row.setAttribute('aria-expanded', 'true');
  const panel = document.createElement('div');
  panel.className = 'mp-pick';
  const choice = recentModelChoice(currentPane());
  const effort = item.isCur ? choice?.effort || activeModelCatalog.current_effort : '';
  const base = item.variants.find(v=>!v.effort);
  const label = item.variants.length ? '默认版本' : '只切模型';
  panel.innerHTML = `<div class="mp-effort-head"><span>${esc(item.name)} · 选择强度</span></div>`
    + effortButtons(item.efforts, effort, idx);
  if (base || !item.variants.length) {
    uxBtn(panel.firstElementChild, label, () => applySwitchModel(base?.id || item.id), 'btn-sm');
  }
  row.after(panel);
  panel.scrollIntoView({block:'nearest'});
}
function applySwitchEffort(effort, index = -1) {
  if (harnessControls[modelTarget?.tool]?.effort === 'model_suffix') {
    const item = index < 0 ? modelFlatItems.find(it=>it.isCur) : modelFlatItems[index];
    const variant = item?.variants.find(v=>v.effort===effort);
    if (!variant) return toast('请清空搜索后选择具体模型档位', true);
    return applySwitchModel(variant.id, effort);
  }
  if (index >= 0) return applySwitchModel(modelFlatItems[index].id, effort);
  return sendModelChoice('switch_effort', {effort});
}
function applySwitchModel(model, effort) {
  const options = {model};
  if (effort && modelTarget?.tool === 'codex') options.effort = effort;
  return sendModelChoice('switch_model', options, effort);
}
async function sendModelChoice(command, options, effortHint) {
  const p = modelTarget;
  if (!p || modelSwitchBusy) return;
  if (!sameView(p)) {
    closeModelPop();
    return toast('会话已变化，请重新选择', true);
  }
  const pop = document.getElementById('modelPop');
  const current = recentModelChoice(p)?.model || activeModelCatalog?.current_model || '';
  modelSwitchBusy = true;
  pop.setAttribute('aria-busy', 'true');
  try {
    const d = await apiCmd(command, {target:p.pane_id, instance:p.instance, ...options}, p.node_id);
    if (!d?.ok || !sameView(p) || p !== modelTarget) return;
    closeModelPop();
    fastPollUntil = Date.now() + 8000;
    if (d.open_terminal && p.tool !== 'codex') {
      switchTab('tail', true);
      toggleKeypad(true);
      return;
    }
    const model = options.model || current;
    const variantLevel = harnessControls[p.tool]?.effort === 'model_suffix' && model.match(/-(minimal|low|medium|high|xhigh|max|ultra)(?:-fast)?$/i)?.[1];
    const effort = options.effort || effortHint || variantLevel || '';
    modelOptHint[p.remote_key] = {model, effort, instance:p.instance, ts:Date.now()};
    setModelButtonLabel(p.tool, model, effort);
    setTimeout(() => { if (sameView(p)) { fetchPanes(); refreshActiveTab(); } }, 500);
  } catch (_) {
    toast('未收到切换结果，请先核对当前模型', true);
  } finally {
    modelSwitchBusy = false;
    pop.removeAttribute('aria-busy');
  }
}
