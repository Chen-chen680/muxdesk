function copyLastGitDiff() {
  if (!lastGitDiffText) { toast('暂无 Diff 可复制', true); return; }
  copyText(lastGitDiffText, '已复制 Diff');
}
function _diffEscapeJsArg(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
function _renderDiffBlocksHtml(rawDiff) {
  const sections = String(rawDiff || '').split(/(?=^diff --git )/m).filter(s => s.trim());
  if (!sections.length) return '';
  return sections.map(sec => {
    const lines = sec.split('\n');
    const hdrLine = lines[0] || '';
    const fm = hdrLine.match(/^diff --git a\/(.+?) b\/(.+)$/);
    const fname = fm ? fm[2] : hdrLine.replace(/^diff --git\s*/, '').slice(0, 80);
    let addN = 0, delN = 0;
    const bodyHtml = lines.map(ln => {
      let cls = 'dl';
      if (ln.startsWith('diff --git') || ln.startsWith('index ') || ln.startsWith('--- ') || ln.startsWith('+++ ') || ln.startsWith('new file') || ln.startsWith('deleted file')) cls += ' dl-hdr';
      else if (ln.startsWith('@@')) cls += ' dl-hunk';
      else if (ln.startsWith('+')) { cls += ' dl-add'; addN++; }
      else if (ln.startsWith('-')) { cls += ' dl-del'; delN++; }
      return `<span class="${cls}">${esc(ln)}</span>`;
    }).join('');
    const openBtn = fm ? `<button type="button" class="btn btn-sm" style="height:22px;padding:0 7px;font-size:10.5px" onclick="openWorkspaceFile('${esc(_diffEscapeJsArg(fname))}')">阅读</button>` : '';
    return `<div class="diff-file-blk">
      <div class="diff-file-hdr">
        <span>${esc(fname || 'diff')}</span>
        <span class="row" style="gap:6px"><span class="diff-num"><span class="p">+${addN}</span> <span class="m">-${delN}</span></span>${openBtn}</span>
      </div>
      <div class="diff-code">${bodyHtml}</div>
    </div>`;
  }).join('');
}
function _renderDiffFileRow(f) {
  const isAct = f.path === activeDiffFile;
  const stCode = String(f.status || 'M').replace(/[^A-Z?]/gi, '').slice(0, 1) || 'M';
  const lbl = f.label || f.status || '改动';
  const numHtml = f.group === 'untracked'
    ? (f.is_artifact ? '<span style="font-size:10px;color:var(--muted)">产物</span>' : '')
    : (f.binary ? '<span style="font-size:10px;color:var(--muted)">bin</span>' : `<span class="diff-num"><span class="p">+${Number(f.add) || 0}</span> <span class="m">-${Number(f.del) || 0}</span></span>`);
  const safePath = esc(_diffEscapeJsArg(f.path));
  const shortName = String(f.path || '');
  return `<div class="diff-row${isAct ? ' active' : ''}" onclick="fetchGitDiff('${safePath}')" title="${esc(f.path)}">
    <span class="row" style="gap:5px;min-width:0;flex:1"><span class="diff-st-tag st-${esc(stCode)}">${esc(lbl)}</span><span class="diff-row-name">${esc(shortName)}</span></span>
    ${numHtml}
  </div>`;
}
function _renderDiffCommitsHtml(commits, maxShow) {
  const list = (Array.isArray(commits) ? commits : []).slice(0, maxShow || 15);
  if (!list.length) return '<div class="empty" style="padding:18px">暂无提交记录</div>';
  return `<div class="diff-commit-list">` + list.map(c => {
    const sh = esc(_diffEscapeJsArg(c.hash || c.short_hash));
    return `<button type="button" class="diff-commit-item" onclick="switchGitDiffMode('commit','${sh}')">
      <span class="row" style="gap:8px;min-width:0;flex:1">
        <span class="diff-sha">${esc(c.short_hash || '')}</span>
        <span style="font-size:12px;color:var(--heading);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.subject || '(无标题)')}</span>
      </span>
      <span style="font-size:11px;color:var(--muted);flex:0 0 auto">${esc(c.author || '')} · ${esc(c.rel_time || '')}</span>
    </button>`;
  }).join('') + `</div>`;
}
function switchGitDiffMode(mode, commitSha) {
  activeDiffMode = mode || 'work';
  activeDiffCommit = (mode === 'commit') ? String(commitSha || '') : '';
  activeDiffFile = '';
  fetchGitDiff('');
}
async function loadGitDiff(filePath, seq) {
  const p = currentPane(); if (!p) return;
  if (typeof filePath === 'string') activeDiffFile = filePath;
  const box = document.getElementById('gitDiffBox');
  if (!box.innerHTML.trim()) box.innerHTML = '<div style="color:var(--muted);padding:12px">检查 Git 变更与提交历史中...</div>';
  const qs = new URLSearchParams({
    node: p.node_id || 'local',
    target: p.pane_id || '',
    cwd: p.cwd || '',
    file: activeDiffFile || '',
    mode: activeDiffMode || 'work',
    commit: activeDiffCommit || '',
  });
  const data = await apiGet('/api/git_diff?' + qs.toString());
  if (seq !== diffSeq || !sameView(p)) return;
  setGitSnapshot(data);
  if (!data || !data.ok) { box.innerHTML = `<div class="empty">${esc((data && data.error) || '读取失败')}</div>`; return; }
  if (!data.is_git) { lastGitDiffText = ''; box.innerHTML = `<div class="empty">${esc(data.message || '非 Git 仓库')}</div>`; return; }

  const files = Array.isArray(data.files) ? data.files : [];
  const counts = data.counts || { staged: 0, unstaged: 0, untracked: 0, tracked: 0, total: files.length, add: 0, del: 0 };
  const recent = Array.isArray(data.recent_commits) ? data.recent_commits : [];
  const mode = data.mode || activeDiffMode || 'work';
  lastGitDiffText = data.diff || '';
  const syncPill = data.has_upstream
    ? ((data.ahead || data.behind)
      ? `<span class="diff-stat-pill" title="领先/落后远端提交">↑${Number(data.ahead) || 0} ↓${Number(data.behind) || 0}</span>`
      : `<span class="diff-stat-pill" style="color:var(--done)">已同步远端</span>`)
    : '';
  const workBadge = counts.tracked > 0 ? counts.tracked : (counts.untracked > 0 ? `${counts.untracked}未追踪` : '干净');
  let html = `<div class="diff-hdr-bar">
    <div class="row" style="flex-wrap:wrap;gap:6px">
      <span class="tool-tag diff-branch-tag">${esc(data.repo_name || 'repo')} · ${esc(data.branch)}</span>
      ${syncPill}
      <div class="diff-mode-tabs">
        <button type="button" class="diff-mtab${mode === 'work' ? ' active' : ''}" onclick="switchGitDiffMode('work','')">工作区 (${esc(workBadge)})</button>
        <button type="button" class="diff-mtab${mode === 'last' ? ' active' : ''}" onclick="switchGitDiffMode('last','')">最近提交</button>
        <button type="button" class="diff-mtab${mode === 'history' || mode === 'commit' ? ' active' : ''}" onclick="switchGitDiffMode('history','')">提交历史</button>
      </div>
    </div>
    <div class="row" style="gap:5px">
      <button type="button" class="btn btn-sm" onclick="fetchGitDiff(activeDiffFile)">刷新</button>
      ${lastGitDiffText ? '<button type="button" class="btn btn-sm" onclick="copyLastGitDiff()">复制 Diff</button>' : ''}
    </div>
  </div>`;

  if (mode === 'history') {
    html += `<div class="info-sec"><h4>最近提交（点击任意一条查看完整改动）</h4>${_renderDiffCommitsHtml(recent, 15)}</div>`;
    box.innerHTML = html;
    return;
  }

  if (mode === 'last' || mode === 'commit') {
    const ac = data.active_commit || {};
    const cAdd = files.reduce((a, f) => a + (Number(f.add) || 0), 0);
    const cDel = files.reduce((a, f) => a + (Number(f.del) || 0), 0);
    html += `<div class="diff-banner" style="margin-bottom:10px;border-style:solid">
      <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
        <div class="row" style="gap:7px;flex-wrap:wrap"><span class="diff-sha">${esc(ac.short_hash || '')}</span><b style="color:var(--heading)">${esc(ac.subject || '')}</b></div>
        <span class="row" style="gap:6px"><span class="diff-stat-pill"><span class="plus">+${cAdd}</span> / <span class="minus">-${cDel}</span></span><span style="font-size:11px;color:var(--muted)">${files.length} 个文件</span></span>
      </div>
      <div style="font-size:11px;color:var(--muted)">${esc(ac.author || '')} · ${esc(ac.rel_time || '')}${ac.body ? `<div style="margin-top:4px;white-space:pre-wrap;color:var(--text-soft)">${esc(ac.body)}</div>` : ''}</div>
    </div>`;
    html += `<div class="diff-layout">
      <div class="diff-side">
        <div class="diff-grp-hdr"><span>提交改动文件</span><span>${files.length}</span></div>
        <div class="diff-row${!activeDiffFile ? ' active' : ''}" onclick="fetchGitDiff('')"><span class="diff-row-name">全部文件</span><span class="diff-num"><span class="p">+${cAdd}</span> <span class="m">-${cDel}</span></span></div>
        ${files.map(_renderDiffFileRow).join('')}
      </div>
      <div class="diff-main">
        ${data.diff && data.diff.trim() ? _renderDiffBlocksHtml(data.diff) : '<div class="empty" style="padding:24px">无文本差异（可能是空提交或二进制文件）</div>'}
        ${data.truncated ? '<div style="color:var(--wait);font-size:12px">内容超过 60KB 已截断，可在左侧点选单个文件查看</div>' : ''}
      </div>
    </div>`;
    box.innerHTML = html;
    return;
  }

  // mode === 'work'
  const stagedFiles = files.filter(f => f.group === 'staged');
  const unstagedFiles = files.filter(f => f.group === 'unstaged');
  const untrackedCode = files.filter(f => f.group === 'untracked' && !f.is_artifact);
  const untrackedArt = files.filter(f => f.group === 'untracked' && f.is_artifact);
  let sideHtml = `<div class="diff-row${!activeDiffFile ? ' active' : ''}" onclick="fetchGitDiff('')"><span class="diff-row-name">全部已追踪改动</span><span class="diff-num"><span class="p">+${Number(counts.add) || 0}</span> <span class="m">-${Number(counts.del) || 0}</span></span></div>`;
  if (stagedFiles.length) sideHtml += `<div class="diff-grp-hdr"><span>已暂存 (Staged)</span><span>${stagedFiles.length}</span></div>${stagedFiles.map(_renderDiffFileRow).join('')}`;
  if (unstagedFiles.length) sideHtml += `<div class="diff-grp-hdr"><span>未暂存 (Unstaged)</span><span>${unstagedFiles.length}</span></div>${unstagedFiles.map(_renderDiffFileRow).join('')}`;
  if (untrackedCode.length) sideHtml += `<div class="diff-grp-hdr"><span>未追踪文件</span><span>${untrackedCode.length}</span></div>${untrackedCode.map(_renderDiffFileRow).join('')}`;
  if (untrackedArt.length) sideHtml += `<details style="margin-top:2px"><summary class="diff-grp-hdr" style="cursor:pointer;list-style:none"><span>▸ 未追踪构建产物</span><span>${untrackedArt.length}</span></summary>${untrackedArt.map(_renderDiffFileRow).join('')}</details>`;
  if (!files.length) sideHtml += '<div style="font-size:11.5px;color:var(--muted);padding:8px 4px">工作区没有任何改动</div>';

  let mainHtml = '';
  const up = data.untracked_preview;
  if (up && up.path) {
    const safeUp = esc(_diffEscapeJsArg(up.path));
    mainHtml += `<div class="diff-file-blk">
      <div class="diff-file-hdr">
        <span>未追踪文件预览：${esc(up.path)} (${Number(up.size) || 0} B)</span>
        <button type="button" class="btn btn-sm" style="height:22px;padding:0 7px;font-size:10.5px" onclick="openWorkspaceFile('${safeUp}')">在阅读区打开</button>
      </div>
      ${up.binary ? '<div style="padding:18px;color:var(--muted);font-size:12px">二进制文件，暂不直接预览正文。</div>' : `<pre class="diff-preview-pre">${esc(up.content || '(空文件)')}</pre>`}
      ${up.truncated ? '<div style="padding:6px 10px;color:var(--wait);font-size:11px;background:var(--panel2)">仅预览前 16 KB，可点击「在阅读区打开」查看完整内容</div>' : ''}
    </div>`;
  } else if (data.diff && data.diff.trim()) {
    mainHtml += _renderDiffBlocksHtml(data.diff);
    if (data.truncated) mainHtml += '<div style="color:var(--wait);font-size:12px">内容超过 60KB 已截断，请在左侧点选单个文件查看</div>';
  } else {
    const desc = counts.untracked > 0
      ? `当前无已追踪代码改动；检测到 <b>${counts.untracked}</b> 个未追踪文件${untrackedArt.length ? `（其中 ${untrackedArt.length} 个为构建产物，如 <code>dist/</code>）` : ''}。点击左侧文件名可预览内容。`
      : '当前工作区完全干净，所有代码改动均已提交。';
    mainHtml += `<div class="diff-banner">
      <div>${desc}</div>
      ${recent.length ? `<div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-sm btn-primary" onclick="switchGitDiffMode('last','')">查看最近提交 (${esc(recent[0].short_hash)})</button><button type="button" class="btn btn-sm" onclick="switchGitDiffMode('history','')">浏览全部提交历史</button></div>` : ''}
    </div>`;
    if (recent.length) {
      mainHtml += `<div style="margin-top:4px"><div class="diff-grp-hdr" style="margin-bottom:4px"><span>最近 5 次提交（点击直接看代码改动）</span></div>${_renderDiffCommitsHtml(recent, 5)}</div>`;
    }
  }

  html += `<div class="diff-layout"><div class="diff-side">${sideHtml}</div><div class="diff-main">${mainHtml}</div></div>`;
  box.innerHTML = html;
}
