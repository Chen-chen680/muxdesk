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
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>高频命中待复核（命中>=3且超30天: ${hhL.length}）</span></div>`
    + (hhL.length ? hhL.slice(0, 8).map(x => `<div class="mem-doc-row"><span>${esc(x.title)} <span class="mem-chip warn">命中 ${Number(x.hit_count)||0}</span></span><button type="button" class="btn btn-sm" onclick="memQuickAction('${esc(x.id)}','verify',${Number(x.version)||1})">仍有效</button></div>`).join('') : '<div style="font-size:11px;color:var(--muted)">无高频待复核条目</div>') + '</div>';
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>疑似过期 (${staleL.length})</span><button type="button" class="btn btn-sm" onclick="memSetFilter('stale')">去筛查</button></div>`
    + (staleL.length ? staleL.slice(0, 8).map(x => `<div class="mem-doc-row"><span>${esc(x.title)}</span><span class="mem-chip err">标错 ${(x.source_ref && x.source_ref.stale_flags) || 1}</span></div>`).join('') : '<div style="font-size:11px;color:var(--muted)">无疑似过期条目</div>') + '</div>';
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>多次标错已自动隔离 (${quarL.length})</span><button type="button" class="btn btn-sm" onclick="memSetFilter('quarantined')">去查看</button></div>`
    + (quarL.length ? quarL.slice(0, 8).map(x => `<div class="mem-doc-row"><span>${esc(x.title)}</span><button type="button" class="btn btn-sm" onclick="memQuickAction('${esc(x.id)}','restore',${Number(x.version)||1})">恢复</button></div>`).join('') : '<div style="font-size:11px;color:var(--muted)">无自动隔离条目</div>') + '</div>';
  h += `<div class="mem-audit-sec"><div class="mem-audit-hdr"><span>高相似/可能重复 (${dupL.length} 对)</span></div>`
    + (dupL.length ? dupL.slice(0, 10).map(p => `<div class="mem-doc-row"><span>${esc(p.a.title)} ⇄ ${esc(p.b.title)}</span><span class="mem-chip warn">${Number(p.score).toFixed(2)}</span></div>`).join('') : '<div style="font-size:11px;color:var(--muted)">未发现明显重复条目</div>') + '</div>';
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
