async function renderMemoryAudit() {
  const listEl = document.getElementById('memListBody');
  if (!listEl) return;
  memState.specialView = 'audit';
  _memSyncStatsBar();
  listEl.innerHTML = '<div class="empty" style="padding:20px">正在执行记忆库体检...</div>';
  const d = await apiGet('/api/memories/audit');
  if (!d || !d.ok) {
    listEl.innerHTML = `<div class="empty" style="padding:20px">${esc((d && d.error) || '体检失败')}</div>`;
    return;
  }
  const hhL = d.high_hit_stale_risk || [], staleL = d.stale || [], quarL = d.quarantined || [], dupL = d.duplicates || [], coldL = d.cold || [], unmL = d.unmatched_projects || [];
  let h = `<div class="mem-ctx-row"><span>记忆库体检结果</span><button type="button" class="btn btn-sm" onclick="loadMemoryPanel(true)">返回列表</button></div>`;
  const totals = d.summary || {};
  const metrics = [['生效',d.active],['展示',totals.view_count],['阅读',totals.read_count],
    ['采纳',totals.adopted_count],['验证',totals.verified_count],['纠错',totals.flagged_count]];
  h += '<div class="mem-metrics">' + metrics.map(([label,num]) =>
    `<div>${label}<b>${Number(num)||0}</b></div>`).join('') + '</div>';
  h += '<div class="mem-evidence">生效记忆自升级后的累计反馈，展示和阅读约每分钟更新。</div>';
  const due = d.review_due || [];
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr">按类型待复核（${due.length}）</div>`
    + (due.slice(0,10).map(x => `<div class="mem-doc-row"><span>${esc(x.title)}</span>
      <button type="button" class="btn btn-sm" onclick="memQuickAction('${esc(x.id)}','verify',${Number(x.version)})">仍有效</button></div>`).join('') || '暂无待复核记忆') + '</div>';
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>高频命中待复核（命中>=3且超30天: ${hhL.length}）</span></div>`
    + (hhL.length ? hhL.slice(0, 8).map(x => `<div class="mem-doc-row"><span>${esc(x.title)} <span class="mem-chip warn">命中 ${Number(x.hit_count)||0}</span></span><button type="button" class="btn btn-sm" onclick="memQuickAction('${esc(x.id)}','verify',${Number(x.version)||1})">仍有效</button></div>`).join('') : '<div style="font-size:11px;color:var(--muted)">无高频待复核条目</div>') + '</div>';
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>疑似过期 (${staleL.length})</span><button type="button" class="btn btn-sm" onclick="memSetFilter('stale')">去筛查</button></div>`
    + (staleL.length ? staleL.slice(0, 8).map(x => `<div class="mem-doc-row"><span>${esc(x.title)}</span><span class="mem-chip err">标错 ${(x.source_ref && x.source_ref.stale_flags) || 1}</span></div>`).join('') : '<div style="font-size:11px;color:var(--muted)">无疑似过期条目</div>') + '</div>';
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>多次标错已自动隔离 (${quarL.length})</span><button type="button" class="btn btn-sm" onclick="memSetFilter('quarantined')">去查看</button></div>`
    + (quarL.length ? quarL.slice(0, 8).map(x => `<div class="mem-doc-row"><span>${esc(x.title)}</span><button type="button" class="btn btn-sm" onclick="memQuickAction('${esc(x.id)}','restore',${Number(x.version)||1})">恢复</button></div>`).join('') : '<div style="font-size:11px;color:var(--muted)">无自动隔离条目</div>') + '</div>';
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>高相似/可能重复 (${dupL.length} 对)</span></div>`
    + (dupL.length ? dupL.slice(0, 10).map(p => `<div class="mem-doc-row"><span>${esc(p.a.title)} ⇄ ${esc(p.b.title)}</span><button type="button" class="btn btn-sm" onclick="renderMemCompare('${esc(p.a.id)}','${esc(p.b.id)}')">对照 ${Number(p.score).toFixed(2)}</button></div><div id="memReview_${esc(p.a.id)}_${esc(p.b.id)}" class="mem-review" hidden></div>`).join('') : '<div style="font-size:11px;color:var(--muted)">未发现明显重复条目</div>') + '</div>';
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>冷记忆（0 命中且超 60 天未验证: ${coldL.length}）</span></div>`
    + (coldL.length ? coldL.slice(0, 8).map(x => `<div class="mem-doc-row"><span>${esc(x.title)}</span><button type="button" class="btn btn-sm" onclick="memQuickAction('${esc(x.id)}','archive',${Number(x.version)||1})">归档</button></div>`).join('') : '<div style="font-size:11px;color:var(--muted)">暂无长期未命中冷记忆</div>') + '</div>';
  if (unmL.length) {
    h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>未归一化节点私有目录 (${unmL.length})</span></div><div style="font-size:10.5px;color:var(--muted)">这些非 Git 目录仅在单节点可见；如需跨机共享，可在「诊断」中配置项目别名。</div></div>`;
  }
  listEl.innerHTML = h;
}

async function renderMemoryDoctor() {
  const listEl = document.getElementById('memListBody');
  if (!listEl) return;
  memState.specialView = 'doctor';
  _memSyncStatsBar();
  listEl.innerHTML = '<div class="empty" style="padding:20px">正在诊断指引、快照与远端节点...</div>';
  const d = await apiGet('/api/memories/doctor');
  if (!d || !d.ok) {
    listEl.innerHTML = `<div class="empty" style="padding:20px">${esc((d && d.error) || '诊断失败')}</div>`;
    return;
  }
  let h = `<div class="mem-ctx-row"><span>记忆系统诊断（目标 v${esc(d.min_version || '')}）</span><button type="button" class="btn btn-sm" onclick="loadMemoryPanel(true)">返回列表</button></div>`;
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>本机 CLI 薄指引状态</span><button type="button" class="btn btn-sm" onclick="copyMemoryGuide()">复制新版指引</button></div>`;
  (d.guides || []).forEach(g => {
    const cls = g.status === 'ok' ? 'ok' : (g.status === 'outdated' ? 'warn' : 'err');
    h += `<div class="mem-doc-row"><div><b>${esc(g.tool)}</b> <span style="color:var(--muted)">${esc(g.path)}</span><div style="color:var(--muted)">${esc(g.note || '')}${g.perm_private === false ? ' · 权限过宽，建议 chmod 600' : ''}</div></div><span class="mem-chip ${cls}">${esc(g.status)}</span></div>`;
  });
  h += '</div>';

  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>远端节点版本与 MCP 兼容</span></div>`;
  if (!(d.nodes || []).length) {
    h += '<div style="font-size:11px;color:var(--muted)">暂无已接入远端节点</div>';
  } else {
    (d.nodes || []).forEach(n => {
      h += `<div class="mem-doc-row"><div><b>${esc(n.node_id)}</b> <span class="mem-chip ${n.outdated ? 'warn' : 'ok'}">${esc(n.version)}</span><div style="color:var(--muted)">${esc(n.note || '')}</div></div>${n.outdated ? '<button type="button" class="btn btn-sm" onclick="copyMemoryMcpConfig()">复制MCP</button>' : ''}</div>`;
    });
  }
  h += '</div>';

  const aliases = d.project_aliases || {};
  const ctxCwd = _memCurrentPaneCtx().cwd || '';
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>非 Git 跨机项目别名</span></div>`;
  const aKeys = Object.keys(aliases);
  if (aKeys.length) {
    h += aKeys.map(k => `<div class="mem-doc-row"><span style="word-break:break-all">${esc(k)} → <b>${esc(aliases[k])}</b></span><button type="button" class="btn btn-sm" onclick="memSaveAlias('${esc(k)}','')">移除</button></div>`).join('');
  } else {
    h += '<div style="font-size:11px;color:var(--muted)">暂未配置项目别名</div>';
  }
  h += `<div class="mem-alias-row"><input class="input" id="memAliasPath" value="${esc(ctxCwd)}" placeholder="本地目录路径"><input class="input" id="memAliasName" placeholder="统一别名 (如 my-proj)"><button type="button" class="btn btn-sm mem-act-primary" onclick="memSaveAliasFromInput()">保存</button></div></div>`;
  listEl.innerHTML = h;
}
async function memSaveAliasFromInput() {
  const p = ((document.getElementById('memAliasPath') || {}).value || '').trim();
  const a = ((document.getElementById('memAliasName') || {}).value || '').trim();
  if (!p || !a) { toast('请填写目录路径与别名', true); return; }
  await memSaveAlias(p, a);
}
async function memSaveAlias(pathVal, aliasVal) {
  const res = await apiPostJson('/api/memories/project_alias', { path: pathVal, alias: aliasVal });
  if (!res || !res.ok) { toast((res && res.error) || '保存别名失败', true); return; }
  toast(aliasVal ? '已保存项目别名' : '已移除项目别名');
  memOpenDoctor();
}

async function renderMemHistory(id, version) {
  const box = document.getElementById('memReview_' + id);
  if (!box) return;
  if (!box.hidden) { box.hidden = true; return; }
  const result = await apiGet('/api/memories/history?id=' + encodeURIComponent(id));
  if (!result || !result.ok) { toast('读取历史失败', true); return; }
  box.hidden = false;
  box.innerHTML = (result.items || []).map(row => `<details class="mem-native-det">
    <summary>v${Number(row.version)} · ${esc(_memFormatDate(row.updated_at))} · ${esc(row.title)}</summary>
    <div class="mem-card-body">${esc(row.content)}</div>
    <div class="mem-evidence">${esc(row.source_ref.valid_when || '')} ${esc(row.source_ref.evidence_quote || '')}</div>
    <button type="button" class="btn btn-sm" data-restore="${Number(row.version)}">恢复内容</button>
    </details>`).join('') || '暂无历史内容';
  box.querySelectorAll('[data-restore]').forEach(btn => {
    btn.onclick = async () => {
      if (!confirm('恢复此版本的标题、正文、类型、标签和证据？当前作用域、状态和期限将保留。')) return;
      const res = await apiPostJson('/api/memories/update', {
        id, version, action:'restore_version', history_version:Number(btn.dataset.restore)
      });
      if (!res || !res.ok) { toast((res && res.error) || '恢复失败', true); return; }
      loadMemoryPanel(true);
    };
  });
}

async function renderMemCompare(id, otherId) {
  const box = document.getElementById('memReview_' + id + (otherId ? '_' + otherId : ''));
  if (!box) return;
  if (!box.hidden) { box.hidden = true; return; }
  let candidate = memState.items.find(x => x.id === id);
  const target = otherId || (candidate && candidate.source_ref.conflict_with);
  if (!target) return;
  const ids = otherId ? [target, id] : [target];
  const result = await apiGet('/api/memories/get?ids=' + encodeURIComponent(ids.join(',')));
  const items = result && result.ok ? result.items : [];
  const old = items.find(x => x.id === target);
  if (otherId) candidate = items.find(x => x.id === id);
  if (!candidate || candidate.status === 'archived') { toast('记录已变更，请刷新', true); return; }
  if (!old || old.status === 'archived') { toast('原记忆已失效，请单独审阅候选', true); return; }
  box.hidden = false;
  box.innerHTML = `<div class="mem-audit-sec">
    <b>原记录 · ${esc(old.title)}</b><div class="mem-card-body">${esc(old.content)}</div>
    <div class="mem-evidence">${esc(old.source_ref.valid_when || '')} ${esc(old.source_ref.evidence_quote || '')}</div>
    <b>保留 · ${esc(candidate.title || '')}</b>
    <div class="mem-evidence">${esc(candidate.source_ref.valid_when || '')} ${esc(candidate.source_ref.evidence_quote || '')}</div>
    <label>合并正文（保留此条的标题、证据和期限，归档原记录）</label>
    <textarea class="input" maxlength="2000" aria-label="合并正文"></textarea>
    <button class="btn btn-sm mem-act-primary" type="button">保存合并并生效</button></div>`;
  const text = box.querySelector('textarea');
  text.value = candidate.content;
  box.querySelector('button').onclick = async () => {
    if (!text.value.trim()) { toast('合并正文不能为空', true); return; }
    const res = await apiPostJson('/api/memories/update', {
      id, version:candidate.version, action:'merge', content:text.value,
      supersedes_id:old.id, supersedes_version:old.version
    });
    if (!res || !res.ok) { toast((res && res.error) || '合并失败', true); return; }
    toast('已合并，原记录已归档');
    if (otherId) renderMemoryAudit(); else loadMemoryPanel(true);
  };
}

function copyMcpConfigText() {
  const cfg = JSON.stringify({
    mcpServers: {
      'muxdesk-memory': {
        command: 'muxdesk',
        args: ['memory', 'mcp'],
      },
      'muxdesk-memory-remote': {
        command: 'python3',
        args: ['~/ai_panel_agent.py', 'memory', 'mcp'],
      },
    },
  }, null, 2);
  copyText(cfg, '已复制 MCP stdio 配置（按本机或远端节点选用其一）');
}

function copyMemoryGuideText() {
  const guide = [
    '## MuxDesk 跨 Agent 长期记忆（默认自动入库，已接入 `muxdesk-memory` MCP）',
    '- 排查环境/构建/部署报错、进入陌生模块或新项目沿用历史经验前，调用 `memory_search`（可用 `mode="index"` 先看单行索引，再用 `memory_get` 取全文）。',
    '- 发现跨会话可复用的踩坑（gotcha）、环境怪癖（node）或已拍板决策（decision）时，优先用窄作用域（`project`/`node`，`global` 会进待审）调用 `memory_propose`，并尽量附上 `evidence` 与 `valid_when`（前提/版本）；禁存密钥、临时 PID/端口或未提交状态。',
    '- 默认检索当前范围，只有需要其他项目示例时才加 cross_project=true。使用同一 cwd 读取详情。实际采纳或实测验证后可用 memory_feedback 分别报告 adopted 或 verified。',
    '- 若某条记忆与当前代码或实测冲突，以实测为准，并调用 `memory_flag_stale` 标记。',
  ].join('\n');
  copyText(guide, '已复制 Agent 记忆接入指引');
}
