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
