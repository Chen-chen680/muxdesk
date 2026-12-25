/* Interactive zero-dependency viewer for CSV, TSV, Excel (.xlsx/.xlsm), JSON, and JSONL */

let dvState = {
  fileType: 'text',
  lang: 'text',
  table: null,
  sheets: null,
  activeSheet: 0,
  view: 'raw',
  filter: '',
  sortCol: -1,
  sortDir: 0,
  jsonData: null,
  jsonMeta: null,
  jsonFilter: '',
  jsonExpandDepth: 2,
  rawText: '',
  selectedCell: null,
  codeWrap: false,
  htmlDarkBg: false,
  lineStart: 0,
  lineEnd: 0,
  truncated: false,
};

const _DV_MAX_TREE_NODES = 1800;
const _DV_MISS = new Set(['', '-', '--', '—', 'n/a', 'na', 'null', 'none', 'nan', '#n/a']);

function _dvParseNum(val) {
  const s = String(val == null ? '' : val).trim();
  if (!s || _DV_MISS.has(s.toLowerCase())) return NaN;
  const cleaned = s.replace(/,/g, '').replace(/\s+/g, '').replace(/−/g, '-').replace(/[$¥€£%]/g, '');
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(cleaned)) return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function _dvActiveTable() {
  if (dvState.sheets && dvState.sheets.length) {
    return dvState.sheets[dvState.activeSheet] || dvState.sheets[0];
  }
  return dvState.table || null;
}

function _dvCsvEscape(val, delim) {
  const s = String(val == null ? '' : val);
  if (s.includes('"') || s.includes('\n') || s.includes('\r') || s.includes(delim)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function dvCopyTable(delim) {
  const t = _dvActiveTable();
  if (!t) return;
  const d = delim || ',';
  const rows = _dvFilteredSortedRows(t);
  const lines = [];
  if (t.headers && t.headers.length) lines.push(t.headers.map(h => _dvCsvEscape(h, d)).join(d));
  rows.forEach(r => lines.push(r.map(c => _dvCsvEscape(c, d)).join(d)));
  copyText(lines.join('\n'), d === '\t' ? '已复制为 TSV' : '已复制为 CSV');
}

function dvCopyJson() {
  if (dvState.jsonData != null) {
    try {
      copyText(JSON.stringify(dvState.jsonData, null, 2), '已复制格式化 JSON');
      return;
    } catch (_) {}
  }
  copyText(dvState.rawText || '', '已复制内容');
}

function _dvFilteredSortedRows(t) {
  const allRows = Array.isArray(t.rows) ? t.rows : [];
  const q = (dvState.filter || '').trim().toLowerCase();
  let rows = q ? allRows.filter(r => r.some(c => String(c || '').toLowerCase().includes(q))) : allRows.slice();
  const sc = dvState.sortCol;
  const sd = dvState.sortDir;
  if (sc >= 0 && sd !== 0) {
    const isNum = Array.isArray(t.numeric_cols) && !!t.numeric_cols[sc];
    rows = rows.map((r, idx) => ({ r, idx })).sort((a, b) => {
      const av = String(a.r[sc] == null ? '' : a.r[sc]);
      const bv = String(b.r[sc] == null ? '' : b.r[sc]);
      const aEmpty = _DV_MISS.has(av.trim().toLowerCase());
      const bEmpty = _DV_MISS.has(bv.trim().toLowerCase());
      if (aEmpty && bEmpty) return a.idx - b.idx;
      if (aEmpty) return 1;
      if (bEmpty) return -1;
      let cmp = 0;
      if (isNum) {
        const an = _dvParseNum(av), bn = _dvParseNum(bv);
        if (Number.isFinite(an) && Number.isFinite(bn)) cmp = an - bn;
        else if (Number.isFinite(an)) cmp = -1;
        else if (Number.isFinite(bn)) cmp = 1;
        else cmp = av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' });
      } else {
        cmp = av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' });
      }
      return cmp !== 0 ? cmp * sd : (a.idx - b.idx);
    }).map(x => x.r);
  }
  return rows;
}

function _dvGetAvailableViews() {
  const ft = dvState.fileType;
  if (ft === 'table') return [{ id: 'table', label: '表格' }, { id: 'raw', label: '源码' }];
  if (ft === 'json') {
    const v = [];
    if (dvState.jsonData != null) v.push({ id: 'tree', label: '树形' });
    if (_dvActiveTable()) v.push({ id: 'table', label: '表格' });
    v.push({ id: 'pretty', label: '美化' });
    v.push({ id: 'raw', label: '源码' });
    return v;
  }
  if (ft === 'jsonl') {
    const v = [];
    if (_dvActiveTable()) v.push({ id: 'table', label: '表格' });
    if (dvState.jsonData != null) v.push({ id: 'tree', label: '树形' });
    v.push({ id: 'raw', label: '源码' });
    return v;
  }
  if (ft === 'markdown') return [{ id: 'markdown', label: '渲染' }, { id: 'raw', label: '源码' }];
  if (ft === 'html') return [{ id: 'html_preview', label: '预览' }, { id: 'code', label: '高亮' }, { id: 'raw', label: '源码' }];
  if (ft === 'code') return [{ id: 'code', label: '阅读' }, { id: 'raw', label: '源码' }];
  if (ft === 'image') return [];
  return [];
}

function _dvRenderModeBar() {
  const bar = document.getElementById('rpModeBar');
  if (!bar) return;
  const views = _dvGetAvailableViews();
  if (!views.length) { bar.style.display = 'none'; bar.innerHTML = ''; return; }
  bar.style.display = 'flex';
  bar.innerHTML = views.map(v =>
    `<button type="button" class="dv-mode-btn${dvState.view === v.id ? ' active' : ''}" onclick="dvSwitchView('${v.id}')">${esc(v.label)}</button>`
  ).join('');
}

function dvSwitchView(viewId) {
  dvState.view = viewId;
  dvState.selectedCell = null;
  if (typeof syncActiveRightTabView === 'function') syncActiveRightTabView(viewId);
  _dvRenderModeBar();
  dvRenderActive();
}

function dvSelectSheet(idx) {
  if (!dvState.sheets || idx < 0 || idx >= dvState.sheets.length) return;
  dvState.activeSheet = idx;
  dvState.sortCol = -1;
  dvState.sortDir = 0;
  dvState.filter = '';
  dvState.selectedCell = null;
  dvRenderActive();
}

function dvSort(colIdx) {
  if (dvState.sortCol !== colIdx) {
    dvState.sortCol = colIdx;
    dvState.sortDir = 1;
  } else if (dvState.sortDir === 1) {
    dvState.sortDir = -1;
  } else {
    dvState.sortCol = -1;
    dvState.sortDir = 0;
  }
  dvRenderTableBodyOnly();
}

function dvOnFilterInput(val) {
  dvState.filter = val;
  dvRenderTableBodyOnly();
}

function dvOnJsonFilterInput(val) {
  dvState.jsonFilter = val;
  if (val && val.trim()) dvState.jsonExpandDepth = 99;
  dvRenderJsonTreeOnly();
}

function dvSetJsonExpand(depth) {
  dvState.jsonExpandDepth = depth;
  dvRenderJsonTreeOnly();
}

function dvInspectCell(rowIdx, colIdx) {
  const sel = window.getSelection ? String(window.getSelection() || '') : '';
  if (sel) return;
  const t = _dvActiveTable();
  if (!t) return;
  const rows = _dvFilteredSortedRows(t);
  const r = rows[rowIdx];
  if (!r) return;
  const hdr = (t.headers && t.headers[colIdx]) || ('Col ' + (colIdx + 1));
  const val = String(r[colIdx] == null ? '' : r[colIdx]);
  dvState.selectedCell = { row: rowIdx + 1, header: hdr, value: val };
  dvRenderCellInspector();
}

function dvCloseCellInspector() {
  dvState.selectedCell = null;
  dvRenderCellInspector();
}

function dvCopyInspectedCell() {
  if (dvState.selectedCell) copyText(dvState.selectedCell.value, '已复制单元格内容');
}

function dvRenderCellInspector() {
  const el = document.getElementById('dvCellInspector');
  if (!el) return;
  const sc = dvState.selectedCell;
  if (!sc) { el.style.display = 'none'; el.innerHTML = ''; return; }
  let bodyHtml = `<pre class="dv-insp-pre">${esc(sc.value)}</pre>`;
  const trimmed = sc.value.trim();
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      const pretty = JSON.stringify(JSON.parse(trimmed), null, 2);
      bodyHtml = `<pre class="dv-insp-pre is-json">${highlightCode(pretty, 'json')}</pre>`;
    } catch (_) {}
  }
  el.style.display = 'block';
  el.innerHTML = `<div class="dv-insp-hdr"><span>第 ${sc.row} 行 · <b>${esc(sc.header)}</b></span><div class="row" style="gap:4px"><button type="button" class="btn btn-sm" style="height:22px;padding:0 8px" onclick="dvCopyInspectedCell()">复制</button><button type="button" class="btn btn-sm btn-ghost" style="height:22px;padding:0 6px" onclick="dvCloseCellInspector()">✕</button></div></div>${bodyHtml}`;
}

function _dvBuildTableRowsHtml(t) {
  const headers = Array.isArray(t.headers) ? t.headers : [];
  const numCols = Array.isArray(t.numeric_cols) ? t.numeric_cols : [];
  const rows = _dvFilteredSortedRows(t);
  const th = '<th class="dv-rn">#</th>' + headers.map((h, ci) => {
    const active = dvState.sortCol === ci;
    const arrow = active ? (dvState.sortDir === 1 ? ' ▲' : ' ▼') : '';
    const cls = (numCols[ci] ? 'dv-num ' : '') + (active ? 'sorted' : '');
    return `<th class="${cls.trim()}" title="点击按此列排序" onclick="dvSort(${ci})"><span>${esc(h)}</span><span class="dv-sort-ind">${arrow}</span></th>`;
  }).join('');
  if (!rows.length) {
    return {
      thead: th,
      tbody: `<tr><td colspan="${headers.length + 1}" class="dv-empty-row">${dvState.filter ? '无匹配行，请调整筛选关键词' : '（空表）'}</td></tr>`,
      shown: 0,
    };
  }
  const tbody = rows.map((r, ri) => {
    const tds = headers.map((_, ci) => {
      const val = r[ci] == null ? '' : String(r[ci]);
      const cls = numCols[ci] ? ' class="dv-num"' : '';
      return `<td${cls} onclick="dvInspectCell(${ri},${ci})" title="点击查看/复制完整内容">${esc(val)}</td>`;
    }).join('');
    return `<tr><td class="dv-rn">${ri + 1}</td>${tds}</tr>`;
  }).join('');
  return { thead: th, tbody, shown: rows.length };
}

function dvRenderTableBodyOnly() {
  const t = _dvActiveTable();
  const tableEl = document.getElementById('dvGridTable');
  const cntEl = document.getElementById('dvFilterCount');
  if (!t || !tableEl) return;
  const built = _dvBuildTableRowsHtml(t);
  const thEl = tableEl.querySelector('thead tr');
  const tbEl = tableEl.querySelector('tbody');
  if (thEl) thEl.innerHTML = built.thead;
  if (tbEl) tbEl.innerHTML = built.tbody;
  if (cntEl) cntEl.textContent = dvState.filter ? `匹配 ${built.shown} / ${t.shown_rows || 0} 行` : `${t.shown_rows || built.shown} 行`;
  dvState.selectedCell = null;
  dvRenderCellInspector();
}

function _dvRenderTableView(container) {
  const t = _dvActiveTable();
  if (!t || !Array.isArray(t.headers) || !t.headers.length) {
    container.innerHTML = '<div class="dv-notice">未解析到表格列，可切换到「源码」查看原始内容。</div>';
    return;
  }
  const built = _dvBuildTableRowsHtml(t);
  let sheetTabs = '';
  if (dvState.sheets && dvState.sheets.length > 1) {
    sheetTabs = `<div class="dv-sheet-tabs">${dvState.sheets.map((s, idx) =>
      `<button type="button" class="dv-sheet-tab${idx === dvState.activeSheet ? ' active' : ''}" onclick="dvSelectSheet(${idx})">${esc(s.name || ('Sheet' + (idx + 1)))}<span class="dv-sheet-cnt">${s.total_rows || 0}</span></button>`
    ).join('')}</div>`;
  }
  const chips = [];
  const fmtLbl = (t.format || dvState.lang || 'table').toUpperCase();
  chips.push(`<span class="dv-chip">${esc(fmtLbl)}</span>`);
  const rowDesc = (t.total_rows > t.shown_rows) ? `${t.shown_rows} / ${t.total_rows} 行` : `${t.shown_rows} 行`;
  const colDesc = (t.total_cols > t.shown_cols) ? `${t.shown_cols} / ${t.total_cols} 列` : `${t.shown_cols} 列`;
  chips.push(`<span class="dv-chip">${esc(rowDesc)} · ${esc(colDesc)}</span>`);
  if (t.encoding && t.encoding !== 'utf-8') chips.push(`<span class="dv-chip">${esc(t.encoding.toUpperCase())}</span>`);
  if (t.delimiter && t.format !== 'xlsx' && t.format !== 'json' && t.format !== 'jsonl') {
    const dl = t.delimiter === '\t' ? 'TAB' : (t.delimiter === ',' ? '逗号' : t.delimiter);
    chips.push(`<span class="dv-chip">分隔: ${esc(dl)}</span>`);
  }
  if (t.table_path) chips.push(`<span class="dv-chip dv-chip-accent">路径: ${esc(t.table_path)}</span>`);
  if (t.has_header === false) chips.push('<span class="dv-chip">自动列名</span>');

  let notice = '';
  if (t.truncated_rows || t.truncated_cols || t.file_truncated) {
    const reasons = [];
    if (t.truncated_rows) reasons.push(`仅预览前 ${t.shown_rows} 行（共 ${t.total_rows}${t.file_truncated ? '+' : ''} 行）`);
    if (t.truncated_cols) reasons.push(`仅预览前 ${t.shown_cols} 列（共 ${t.total_cols} 列）`);
    if (t.file_truncated && !t.truncated_rows) reasons.push('源文件超过 2 MB，已截断扫描');
    notice = `<div class="dv-notice">${esc(reasons.join('；'))}</div>`;
  }

  container.innerHTML = `
    <div class="dv-wrap">
      ${sheetTabs}
      <div class="dv-toolbar">
        <div class="dv-chips">${chips.join('')}</div>
        <div class="dv-actions">
          <input type="text" class="dv-filter" placeholder="筛选行…" value="${esc(dvState.filter)}" oninput="dvOnFilterInput(this.value)">
          <span class="dv-cnt" id="dvFilterCount">${dvState.filter ? `匹配 ${built.shown} / ${t.shown_rows} 行` : `${t.shown_rows} 行`}</span>
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="dvCopyTable(',')">CSV</button>
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="dvCopyTable('\\t')">TSV</button>
        </div>
      </div>
      ${notice}
      <div class="dv-table-scroll">
        <table class="dv-table" id="dvGridTable">
          <thead><tr>${built.thead}</tr></thead>
          <tbody>${built.tbody}</tbody>
        </table>
      </div>
      <div class="dv-inspector" id="dvCellInspector" style="display:none"></div>
    </div>`;
}

function _dvBuildJsonTreeHtml(data, filterStr, maxDepth) {
  let nodeCount = 0;
  let hitCap = false;
  const q = (filterStr || '').trim().toLowerCase();

  const matches = (key, val) => {
    if (!q) return true;
    if (key != null && String(key).toLowerCase().includes(q)) return true;
    if (val === null || typeof val !== 'object') return String(val).toLowerCase().includes(q);
    if (Array.isArray(val)) return val.some(it => matches(null, it));
    return Object.keys(val).some(k => matches(k, val[k]));
  };

  const renderPrim = (val) => {
    if (val === null) return '<span class="jt-null">null</span>';
    if (typeof val === 'boolean') return `<span class="jt-bool">${val ? 'true' : 'false'}</span>`;
    if (typeof val === 'number') return `<span class="jt-num">${esc(String(val))}</span>`;
    const s = String(val);
    const cls = (q && s.toLowerCase().includes(q)) ? 'jt-str jt-hit' : 'jt-str';
    const disp = s.length > 600 ? (s.slice(0, 600) + '…') : s;
    return `<span class="${cls}">"${esc(disp)}"</span>`;
  };

  const walk = (key, val, depth) => {
    if (nodeCount >= _DV_MAX_TREE_NODES) { hitCap = true; return ''; }
    nodeCount++;
    const keyHit = q && key != null && String(key).toLowerCase().includes(q);
    const keyHtml = key != null ? `<span class="jt-key${keyHit ? ' jt-hit' : ''}">"${esc(String(key))}"</span><span class="jt-punc">: </span>` : '';
    if (val === null || typeof val !== 'object') {
      return `<div class="jt-leaf">${keyHtml}${renderPrim(val)}</div>`;
    }
    const isArr = Array.isArray(val);
    const keys = isArr ? null : Object.keys(val);
    const count = isArr ? val.length : keys.length;
    if (count === 0) {
      return `<div class="jt-leaf">${keyHtml}<span class="jt-punc">${isArr ? '[]' : '{}'}</span></div>`;
    }
    const openAttr = (depth < maxDepth) ? ' open' : '';
    const sumTag = isArr ? `<span class="jt-punc">[</span><span class="jt-meta">${count} items</span><span class="jt-punc">]</span>`
      : `<span class="jt-punc">{</span><span class="jt-meta">${count} keys</span><span class="jt-punc">}</span>`;
    const children = [];
    if (isArr) {
      for (let i = 0; i < val.length; i++) {
        if (q && !matches(String(i), val[i])) continue;
        const ch = walk(null, val[i], depth + 1);
        if (ch) children.push(`<div class="jt-arr-item"><span class="jt-idx">${i}</span>${ch}</div>`);
        if (hitCap) break;
      }
    } else {
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (q && !matches(k, val[k])) continue;
        const ch = walk(k, val[k], depth + 1);
        if (ch) children.push(ch);
        if (hitCap) break;
      }
    }
    if (q && !keyHit && !children.length) return '';
    return `<details class="jt-node"${openAttr}><summary>${keyHtml}${sumTag}</summary><div class="jt-children">${children.join('')}</div></details>`;
  };

  const html = walk(null, data, 0);
  const capNote = hitCap ? `<div class="dv-notice" style="margin-top:8px">节点超过 ${_DV_MAX_TREE_NODES} 个，已省略其余分支；可使用搜索筛选或切换到「美化 / 源码」。</div>` : '';
  return (html || '<div class="dv-notice">未找到匹配的键或值</div>') + capNote;
}

function dvRenderJsonTreeOnly() {
  const treeEl = document.getElementById('dvJsonTreeBox');
  if (!treeEl || dvState.jsonData == null) return;
  treeEl.innerHTML = _dvBuildJsonTreeHtml(dvState.jsonData, dvState.jsonFilter, dvState.jsonExpandDepth);
}

function _dvRenderJsonTreeView(container) {
  const meta = dvState.jsonMeta || {};
  const chips = [];
  if (meta.root_type === 'object') chips.push(`<span class="dv-chip">Object · ${meta.total_keys || 0} keys</span>`);
  else if (meta.root_type === 'array') chips.push(`<span class="dv-chip">Array · ${meta.total_items || 0} items</span>`);
  else if (meta.root_type === 'jsonl') chips.push(`<span class="dv-chip">JSONL · ${meta.shown_items || 0} / ${meta.total_items || 0} 行</span>`);
  else chips.push(`<span class="dv-chip">JSON</span>`);
  if (meta.table_path) chips.push(`<span class="dv-chip dv-chip-accent">可转表: ${esc(meta.table_path)}</span>`);
  const warn = (!meta.valid && meta.error) ? `<div class="dv-notice warn">${esc(meta.error)}</div>` : '';
  container.innerHTML = `
    <div class="dv-wrap">
      <div class="dv-toolbar">
        <div class="dv-chips">${chips.join('')}</div>
        <div class="dv-actions">
          <input type="text" class="dv-filter" placeholder="搜键名或值…" value="${esc(dvState.jsonFilter)}" oninput="dvOnJsonFilterInput(this.value)">
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="dvSetJsonExpand(99)">展开</button>
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="dvSetJsonExpand(1)">折叠</button>
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="dvCopyJson()">复制</button>
        </div>
      </div>
      ${warn}
      <div class="jt-root" id="dvJsonTreeBox">${_dvBuildJsonTreeHtml(dvState.jsonData, dvState.jsonFilter, dvState.jsonExpandDepth)}</div>
    </div>`;
}

/* Split highlighted HTML into safe per-line fragments preserving open <span> tags across newlines */
function _dvSplitHighlightedLines(html) {
  const rawLines = String(html || '').split('\n');
  const out = [];
  const stack = [];
  const tagRe = /<span class="([^"]+)">|<\/span>/g;
  for (let i = 0; i < rawLines.length; i++) {
    const ln = rawLines[i];
    const prefix = stack.map(c => `<span class="${c}">`).join('');
    tagRe.lastIndex = 0;
    let m;
    while ((m = tagRe.exec(ln)) !== null) {
      if (m[1]) stack.push(m[1]);
      else stack.pop();
    }
    const suffix = '</span>'.repeat(stack.length);
    out.push(prefix + ln + suffix);
  }
  return out;
}

function dvToggleCodeWrap() {
  dvState.codeWrap = !dvState.codeWrap;
  dvRenderActive();
}

function dvToggleHtmlBg() {
  dvState.htmlDarkBg = !dvState.htmlDarkBg;
  dvRenderActive();
}

function dvJumpToLine(val) {
  const n = parseInt(val, 10);
  if (!n || n < 1) return;
  dvState.lineStart = n;
  dvState.lineEnd = n;
  const rows = document.querySelectorAll('#dvCodeRoot .cv-line');
  rows.forEach(el => el.classList.remove('active'));
  const target = document.querySelector(`#dvCodeRoot .cv-line[data-ln="${n}"]`);
  if (target) {
    target.classList.add('active');
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function dvSelectCodeLine(n) {
  dvState.lineStart = n;
  dvState.lineEnd = n;
  document.querySelectorAll('#dvCodeRoot .cv-line.active').forEach(el => el.classList.remove('active'));
  const el = document.querySelector(`#dvCodeRoot .cv-line[data-ln="${n}"]`);
  if (el) el.classList.add('active');
}

function _dvRenderCodeReader(container, langOverride, warnHtml) {
  const lang = langOverride || dvState.lang || 'text';
  const raw = dvState.rawText || '';
  const totalLines = raw ? raw.replace(/\r\n/g, '\n').split('\n').length : 0;
  const hlLines = _dvSplitHighlightedLines(highlightCode(raw.replace(/\r\n/g, '\n'), lang));
  const ls = dvState.lineStart || 0;
  const le = dvState.lineEnd || ls;
  const linesHtml = hlLines.map((h, i) => {
    const ln = i + 1;
    const active = ls > 0 && ln >= ls && ln <= le;
    return `<div class="cv-line${active ? ' active' : ''}" data-ln="${ln}"><span class="cv-ln" onclick="dvSelectCodeLine(${ln})">${ln}</span><span class="cv-txt">${h || ' '}</span></div>`;
  }).join('');
  const anchorChip = ls > 0 ? `<span class="dv-chip dv-chip-accent">L${ls}${le > ls ? '-L' + le : ''}</span>` : '';
  container.innerHTML = `
    <div class="dv-wrap">
      <div class="dv-toolbar">
        <div class="dv-chips">
          <span class="dv-chip">${esc(lang.toUpperCase())}</span>
          <span class="dv-chip">${totalLines} 行</span>
          ${anchorChip}
        </div>
        <div class="dv-actions">
          <input type="number" min="1" max="${Math.max(1, totalLines)}" class="dv-filter cv-jump" placeholder="跳转行…" value="${ls > 0 ? ls : ''}" onkeydown="if(event.key==='Enter'){event.preventDefault();dvJumpToLine(this.value);}" onchange="dvJumpToLine(this.value)">
          <button type="button" class="btn btn-sm${dvState.codeWrap ? ' btn-active' : ''}" style="height:24px;padding:0 8px" onclick="dvToggleCodeWrap()">${dvState.codeWrap ? '滚动' : '换行'}</button>
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="copyRightReader()">复制</button>
        </div>
      </div>
      ${warnHtml || ''}
      <div class="cv-root${dvState.codeWrap ? ' is-wrap' : ''}" id="dvCodeRoot">${linesHtml}</div>
    </div>`;
  if (ls > 0) {
    requestAnimationFrame(() => {
      const target = document.querySelector(`#dvCodeRoot .cv-line[data-ln="${ls}"]`);
      if (target) target.scrollIntoView({ block: 'center' });
    });
  }
}

function _dvRenderHtmlPreview(container) {
  const isSvg = (dvState.lang || '').toLowerCase() === 'svg';
  const raw = dvState.rawText || '';
  const bg = dvState.htmlDarkBg ? '#18181b' : '#ffffff';
  const fg = dvState.htmlDarkBg ? '#e4e4e7' : '#18181b';
  let doc = raw;
  if (isSvg) {
    doc = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;min-height:100vh;background:${bg};color:${fg};display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box}svg{max-width:100%;max-height:92vh;height:auto}</style></head><body>${raw}</body></html>`;
  } else if (!/<meta[^>]+charset/i.test(raw)) {
    if (/<head[^>]*>/i.test(raw)) doc = raw.replace(/<head[^>]*>/i, (m) => m + '<meta charset="utf-8">');
    else doc = `<!doctype html><html><head><meta charset="utf-8"></head><body>${raw}</body></html>`;
  }
  const truncWarn = dvState.truncated ? '<div class="dv-notice warn">文件超过 512 KB，预览内容可能不完整；可切到「高亮 / 源码」检查。</div>' : '';
  container.innerHTML = `
    <div class="dv-wrap">
      <div class="dv-toolbar">
        <div class="dv-chips">
          <span class="dv-chip">${isSvg ? 'SVG' : 'HTML'}</span>
          <span class="dv-chip dv-chip-accent">沙箱预览（已禁用脚本）</span>
        </div>
        <div class="dv-actions">
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="dvToggleHtmlBg()">${dvState.htmlDarkBg ? '白底' : '深底'}</button>
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="copyRightReader()">复制</button>
        </div>
      </div>
      ${truncWarn}
      <iframe id="dvHtmlFrame" class="dv-html-frame" style="background:${bg}" sandbox="" referrerpolicy="no-referrer" title="${isSvg ? 'SVG 沙箱预览' : 'HTML 沙箱预览'}"></iframe>
    </div>`;
  const frame = document.getElementById('dvHtmlFrame');
  if (frame) frame.srcdoc = doc;
}

function _dvRenderImagePreview(container) {
  const url = dvState.imageUrl || '';
  const name = dvState.imageName || 'image';
  const path = dvState.imagePath || '';
  const mime = dvState.mime || '';
  const bgCls = dvState.imgBg === 'dark' ? 'bg-dark' : (dvState.imgBg === 'light' ? 'bg-light' : 'bg-checker');
  const fitCls = dvState.imgFit ? 'is-fit' : 'is-actual';
  const dlUrl = url ? (url + (url.includes('?') ? '&' : '?') + 'download=1') : '';
  const uSafe = esc(url.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
  const nSafe = esc(name.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
  const pSafe = esc(path.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
  const mSafe = esc(mime.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
  container.innerHTML = `
    <div class="dv-wrap">
      <div class="dv-toolbar">
        <div class="dv-chips">
          <span class="dv-chip">IMG</span>
          ${mime ? `<span class="dv-chip">${esc(mime)}</span>` : ''}
          <span class="dv-chip dv-chip-accent" id="dvImgDims">加载中...</span>
        </div>
        <div class="dv-actions">
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="dvToggleImgFit()">${dvState.imgFit ? '1:1' : '适配'}</button>
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="dvCycleImgBg()">${dvState.imgBg === 'dark' ? '深底' : (dvState.imgBg === 'light' ? '白底' : '棋盘')}</button>
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="openImgLightbox('${uSafe}','${nSafe}','${pSafe}','${mSafe}')">放大</button>
          <button type="button" class="btn btn-sm" style="height:24px;padding:0 8px" onclick="copyImageFromUrl('${uSafe}','${mSafe}')">复制</button>
          ${dlUrl ? `<a class="btn btn-sm" style="height:24px;padding:0 8px;display:inline-flex;align-items:center" href="${esc(dlUrl)}" download="${esc(name)}">下载</a>` : ''}
        </div>
      </div>
      <div class="dv-img-stage ${bgCls}">
        <img id="dvImgEl" class="${fitCls}" src="${esc(url)}" alt="${esc(name)}" onclick="openImgLightbox('${uSafe}','${nSafe}','${pSafe}','${mSafe}')">
      </div>
    </div>`;
  const imgEl = document.getElementById('dvImgEl');
  const dimsEl = document.getElementById('dvImgDims');
  if (imgEl) {
    imgEl.onload = () => {
      if (dimsEl) dimsEl.textContent = `${imgEl.naturalWidth} × ${imgEl.naturalHeight} px`;
    };
    imgEl.onerror = () => {
      if (dimsEl) dimsEl.textContent = '加载失败';
      const st = imgEl.parentElement;
      if (st) st.innerHTML = `<div class="dv-notice warn" style="margin:12px">无法加载图片，请确认文件存在且位于工作区或产物目录内。</div>`;
    };
  }
}
function dvToggleImgFit() {
  dvState.imgFit = !dvState.imgFit;
  dvRenderActive();
}
function dvCycleImgBg() {
  const order = ['checker', 'dark', 'light'];
  dvState.imgBg = order[(order.indexOf(dvState.imgBg || 'checker') + 1) % order.length];
  dvRenderActive();
}

function dvRenderActive() {
  const renEl = document.getElementById('rpRendered');
  const rawEl = document.getElementById('rpRaw');
  if (!renEl) return;
  const v = dvState.view;
  if (v === 'raw') {
    renEl.style.display = 'none';
    if (rawEl) { rawEl.textContent = dvState.rawText; rawEl.style.display = 'block'; }
    return;
  }
  if (rawEl) rawEl.style.display = 'none';
  renEl.style.display = 'block';
  if (v === 'image') {
    _dvRenderImagePreview(renEl);
  } else if (v === 'table') {
    _dvRenderTableView(renEl);
  } else if (v === 'tree') {
    _dvRenderJsonTreeView(renEl);
  } else if (v === 'pretty') {
    const meta = dvState.jsonMeta || {};
    const warn = (!meta.valid && meta.error) ? `<div class="dv-notice warn" style="margin-bottom:4px">${esc(meta.error)}</div>` : '';
    _dvRenderCodeReader(renEl, 'json', warn);
  } else if (v === 'html_preview') {
    _dvRenderHtmlPreview(renEl);
  } else if (v === 'code') {
    _dvRenderCodeReader(renEl, dvState.lang || 'text', '');
  } else if (v === 'markdown') {
    renEl.innerHTML = renderMarkdownRich(dvState.rawText, true);
  } else {
    renEl.innerHTML = `<pre class="term wrap">${esc(dvState.rawText)}</pre>`;
  }
}

function mountDataViewer(opts) {
  const ft = opts.file_type || 'text';
  const rawText = opts.content || '';
  const tbl = opts.table || null;
  const sheets = (tbl && Array.isArray(tbl.sheets) && tbl.sheets.length) ? tbl.sheets : null;
  let jsonData = null;
  const meta = opts.json_meta || null;
  if (ft === 'json' && (!meta || meta.valid !== false) && !opts.truncated) {
    try { jsonData = JSON.parse(rawText); } catch (_) { jsonData = null; }
  } else if (ft === 'jsonl' && Array.isArray(opts.jsonl_items) && opts.jsonl_items.length) {
    jsonData = opts.jsonl_items;
  }

  let initialView = 'text';
  if (ft === 'image') initialView = 'image';
  else if (ft === 'markdown') initialView = 'markdown';
  else if (ft === 'html') initialView = (opts.lineStart > 0) ? 'code' : 'html_preview';
  else if (ft === 'table' && (tbl || sheets)) initialView = 'table';
  else if (ft === 'json') initialView = jsonData != null ? 'tree' : (tbl ? 'table' : 'pretty');
  else if (ft === 'jsonl') initialView = tbl ? 'table' : (jsonData != null ? 'tree' : 'raw');
  else if (ft === 'code') initialView = 'code';

  dvState = {
    fileType: ft,
    lang: opts.lang || 'text',
    table: tbl,
    sheets,
    activeSheet: 0,
    view: initialView,
    filter: '',
    sortCol: -1,
    sortDir: 0,
    jsonData,
    jsonMeta: meta,
    jsonFilter: '',
    jsonExpandDepth: 2,
    rawText,
    selectedCell: null,
    codeWrap: false,
    htmlDarkBg: false,
    lineStart: Number(opts.lineStart) || 0,
    lineEnd: Number(opts.lineEnd) || Number(opts.lineStart) || 0,
    imageUrl: opts.image_url || '',
    imageName: opts.title || 'image',
    imagePath: opts.path || '',
    mime: opts.mime || '',
    imgFit: true,
    imgBg: 'checker',
    truncated: !!opts.truncated,
  };
  _dvRenderModeBar();
  dvRenderActive();
}
