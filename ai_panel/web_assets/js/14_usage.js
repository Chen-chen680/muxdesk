async function showUsage() {
  const p = currentPane(); if (!p) return;
  document.getElementById('statusModalTitle').textContent = `${harnessControls[p.tool]?.name || p.tool} · ${p.session}`;
  const body = document.getElementById('statusModalBody');
  body.innerHTML = '<div style="color:var(--muted);padding:12px">读取中...</div>';
  document.getElementById('statusModal').classList.add('open');
  const d = await apiGet(`/api/cli_status?node=${encodeURIComponent(p.node_id)}&tool=${encodeURIComponent(p.tool)}&target=${encodeURIComponent(p.pane_id)}&cwd=${encodeURIComponent(p.cwd||'')}`);
  if (!sameView(p)) return;
  if (!d || !d.ok) { body.innerHTML = `<div class="empty">${esc((d&&d.error)||'读取失败')}</div>`; return; }
  const lt = d.last_tokens || {}, tt = d.total_tokens || {};
  const choice = recentModelChoice(p);
  const model = choice?.model || d.model, effort = choice?.effort || (!choice && d.effort);
  const modelLabel = model ? model + (effort ? ' · '+effort : '') : '未检测到';
  const quotas = Array.isArray(d.quotas) ? d.quotas : [];
  const ws = d.weekly_stats || null;
  let quotaHtml = '';
  if (quotas.length) {
    quotaHtml = `<div class="quota-list">${quotas.map(q => {
        const up = Number(q.used_pct || 0);
        const rem = q.remain_pct != null ? Number(q.remain_pct) : Math.max(0, Math.round((100 - up) * 10) / 10);
        const cls = up >= 90 ? 'err' : (up >= 70 ? 'warn' : 'ok');
        const resetStr = fmtResetCountdown(q.resets_at);
        const planTag = q.plan_type ? `<span class="tool-tag" style="text-transform:none">${esc(q.plan_type)}</span>` : '';
        return `<div class="quota-card">
          <div class="quota-top"><span>${esc(q.label || '额度')} ${planTag}</span><span class="quota-pct">${up}%</span></div>
          <div class="ctx-bar ${cls}"><div style="width:${Math.min(100, Math.max(0, up))}%"></div></div>
          <div class="quota-sub"><span>${q.detail ? esc(q.detail) : `剩余 ${rem}%`}</span><span>${esc(resetStr || (q.detail ? `剩余 ${rem}%` : ''))}</span></div>
        </div>`;
      }).join('')}</div>`;
  }
  if (ws && (ws.total || ws.turns)) {
    const maxTok = Math.max(1, ...((ws.by_model || []).map(x => x.tokens || 0)));
    const modelBars = (ws.by_model || []).map(bm => `<div style="margin-top:5px">
      <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--muted);margin-bottom:2px"><span style="font-family:ui-monospace,monospace">${esc(bm.model)}</span><span>${fmtTok(bm.tokens)}</span></div>
      <div class="ctx-bar" style="height:4px;margin-top:0"><div style="width:${Math.max(4, Math.round(100*(bm.tokens||0)/maxTok))}%"></div></div>
    </div>`).join('');
    quotaHtml += `<div class="quota-card" style="margin-bottom:10px">
      <div class="quota-top"><span>近 ${ws.days||7} 天本机用量（${ws.sessions||0} 会话 · ${ws.turns||0} 轮）</span><span class="quota-pct">${fmtTok(ws.total)}</span></div>
      <div class="quota-sub" style="margin-top:2px;margin-bottom:4px"><span>入 ${fmtTok(ws.input)} · 出 ${fmtTok(ws.output)}</span><span>缓存 ${fmtTok(ws.cache)}</span></div>
      ${modelBars}
      <div style="font-size:11px;color:var(--muted);margin-top:7px">agy 官方周额度百分比仅在服务端刷新（不落盘且无 CLI 查询接口），以上为近 7 天本地真实 Token 汇总。</div>
    </div>`;
  } else if (!quotas.length) {
    quotaHtml = `<div style="font-size:12px;color:var(--muted);margin-bottom:10px">当前工具未在本地暴露周额度数据，可点击下方 <code>/usage</code> 或 <code>/status</code> 查看实时限额。</div>`;
  }
  const hasCtx = d.context_window > 0 || d.context_used_pct > 0;
  const ctxSub = d.context_window > 0 ? `${fmtTok(d.context_used)} / ${fmtTok(d.context_window)}` : (d.context_detail || '');
  const ctxCls = d.context_used_pct >= 90 ? 'err' : (d.context_used_pct >= 75 ? 'warn' : '');
  const ctxHtml = hasCtx
    ? `<div class="stat-box"><div class="k">上下文</div><div class="v">${d.context_used_pct}%</div>${ctxSub?`<div style="font-size:11px;color:var(--muted);margin-top:2px">${esc(ctxSub)}</div>`:''}<div class="ctx-bar ${ctxCls}"><div style="width:${Math.min(100, d.context_used_pct||0)}%"></div></div></div>`
    : '';
  const totHtml = (tt.total || tt.input || tt.output)
    ? `<div class="stat-box"><div class="k">累计 Token</div><div class="v">${fmtTok(tt.total || ((tt.input||0)+(tt.output||0)))}</div><div style="font-size:11px;color:var(--muted);margin-top:2px">入 ${fmtTok(tt.input)} · 出 ${fmtTok(tt.output)}${tt.cache?` · 缓 ${fmtTok(tt.cache)}`:''}</div></div>`
    : '';
  body.innerHTML = `${quotaHtml}<div class="stat-grid">
      <div class="stat-box"><div class="k">状态</div><div class="v">${esc(STATE_LABEL[d.pane_status||p.status]||p.status)}</div><div style="font-size:11px;color:var(--muted);margin-top:2px">${esc(p.node_id)} · ${esc(p.tool)}</div></div>
      <div class="stat-box"><div class="k">模型</div><div class="v" style="font-size:12.5px">${esc(modelLabel)}</div><div style="margin-top:6px"><button class="btn btn-sm" onclick="closeModals();openModelModal()">切换</button></div></div>
      ${Object.keys(lt).length ? `<div class="stat-box"><div class="k">最近 Token</div><div class="v">${fmtTok(lt.input)} / ${fmtTok(lt.output)}</div><div style="font-size:11px;color:var(--muted);margin-top:2px">入 / 出${lt.cache?` · 缓 ${fmtTok(lt.cache)}`:''}</div></div>` : ''}
      ${totHtml}${ctxHtml}
    </div>
    <div style="font-size:11.5px;color:var(--muted);margin-bottom:10px;word-break:break-all">${esc(d.cwd||p.cwd||'-')}${d.source_file?` · ${esc(d.source_file)}`:''}</div>
    <div class="harness-actions"></div>`;
  const actions = body.querySelector('.harness-actions');
  uxBtn(actions,'全部命令',()=>{ if (sameView(p)) { closeModals();openSkillsModal('commands'); } });
  const covered = new Set(['/model','/status','/usage','/context','/credits','/quota','/cost']);
  for (const c of d.quick_commands || []) {
    if (covered.has(c.cmd)) continue;
    covered.add(c.cmd);
    const b=uxBtn(actions,c.cmd,()=>{ if (sameView(p)) runHarnessCommand(c.cmd); });
    b.title=c.desc || '';
  }
}
