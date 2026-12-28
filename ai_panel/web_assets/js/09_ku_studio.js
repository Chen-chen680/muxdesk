/* ---- Feishu-style WYSIWYG Document Studio for ku-doc (zero external deps) ---- */
const _KU_LANG_OPTS = ['text', 'python', 'bash', 'javascript', 'typescript', 'json', 'yaml', 'sql', 'go', 'cpp', 'java', 'html', 'css', 'markdown'];
const _KU_CALLOUT_META = {
  NOTE: { ico: 'ℹ', label: '说明' },
  TIP: { ico: '💡', label: '提示' },
  IMPORTANT: { ico: '📌', label: '重点' },
  WARNING: { ico: '⚠', label: '注意' },
  CAUTION: { ico: '🚨', label: '警示' },
};
const _KU_SLASH_ITEMS = [
  { id: 'p', ico: '¶', title: '正文', desc: '普通段落文本', keys: 'text paragraph zhengwen p' },
  { id: 'h1', ico: 'H1', title: '一级标题', desc: '大节标题 (# )', keys: 'h1 heading1 title biaoti1' },
  { id: 'h2', ico: 'H2', title: '二级标题', desc: '章节标题 (## )', keys: 'h2 heading2 biaoti2' },
  { id: 'h3', ico: 'H3', title: '三级标题', desc: '小节标题 (### )', keys: 'h3 heading3 biaoti3' },
  { id: 'ul', ico: '•', title: '无序列表', desc: '项目符号列表 (- )', keys: 'ul bullet list liebiao wuxu' },
  { id: 'ol', ico: '1.', title: '有序列表', desc: '编号列表 (1. )', keys: 'ol number ordered list youxu' },
  { id: 'task', ico: '☐', title: '待办清单', desc: '可勾选任务项 ([] )', keys: 'todo task checkbox daiban qingdan' },
  { id: 'quote', ico: '❝', title: '引用块', desc: '引述或摘录 (> )', keys: 'quote blockquote yinyong' },
  { id: 'callout', ico: '💡', title: '提示卡片', desc: '飞书风格高亮提示框', keys: 'callout note tip info tishi kapian' },
  { id: 'warn', ico: '⚠', title: '警示卡片', desc: '风险与注意事项提醒', keys: 'warn warning caution jingshi zhuyi' },
  { id: 'code', ico: '</>', title: '代码块', desc: '带语言选择的代码块 (```)', keys: 'code block daima fence' },
  { id: 'table', ico: '⊞', title: '表格', desc: '可增删行列的富文本表格', keys: 'table grid biaoge' },
  { id: 'hr', ico: '―', title: '分隔线', desc: '水平分割线 (---)', keys: 'hr divider line fengexian' },
  { id: 'image', ico: '🖼', title: '图片', desc: '插入图片 URL 与说明', keys: 'img image picture tupian' },
  { id: 'link', ico: '🔗', title: '链接', desc: '插入超链接', keys: 'link url lianjie' },
  { id: 'math', ico: '∑', title: '数学公式', desc: 'LaTeX 行内/块级公式', keys: 'math latex formula gongshi' },
];

let kuStudioState = {
  bound: false,
  docDirty: false,
  syncTimer: 0,
  histTimer: 0,
  undoStack: [],
  redoStack: [],
  maxHist: 80,
  slashOpen: false,
  slashIdx: 0,
  slashItems: [],
  slashRange: null,
  slashQuery: '',
  hoverBlock: null,
  menuBlock: null,
  activeTableCell: null,
  activeLinkEl: null,
  modalMode: '',
  modalTarget: null,
  savedRange: null,
  docFindMatches: [],
  docFindIdx: -1,
};

function _kuIsSafeUrl(u) {
  const s = String(u || '').trim();
  if (!s) return false;
  if (/^(?:javascript|vbscript):/i.test(s)) return false;
  if (/^data:(?!image\/(?:png|jpe?g|gif|webp|bmp|avif);base64,)/i.test(s)) return false;
  return true;
}
function _kuFormatMdUrl(url, title) {
  const raw = String(url || '').trim();
  let uPart = raw;
  if (raw.includes(' ') || raw.includes('\t')) {
    uPart = `<${raw}>`;
  } else {
    let opens = 0, closes = 0;
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === '(') opens++;
      else if (raw[i] === ')') closes++;
    }
    if (opens !== closes) uPart = `<${raw}>`;
  }
  const t = String(title || '').replace(/"/g, '\\"').trim();
  return t ? `${uPart} "${t}"` : uPart;
}
function _kuEscapePipe(txt) {
  let out = '', tickLen = 0;
  const s = String(txt || '').replace(/\r?\n/g, ' ');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '`') {
      let run = 1;
      while (i + run < s.length && s[i + run] === '`') run++;
      if (tickLen === 0) tickLen = run;
      else if (tickLen === run) tickLen = 0;
      out += '`'.repeat(run);
      i += run - 1;
      continue;
    }
    if (ch === '|' && tickLen === 0) {
      out += (i > 0 && s[i - 1] === '\\') ? '|' : '\\|';
      continue;
    }
    out += ch;
  }
  return out.trim();
}
function _kuMakeCodeBlockHtml(codeStr, lang) {
  const normLang = String(lang || 'text').trim().toLowerCase() || 'text';
  const opts = _KU_LANG_OPTS.includes(normLang) ? _KU_LANG_OPTS : [normLang].concat(_KU_LANG_OPTS);
  const optHtml = opts.map(l => `<option value="${esc(l)}"${l === normLang ? ' selected' : ''}>${esc(l)}</option>`).join('');
  return `<div class="kw-code" contenteditable="false" data-lang="${esc(normLang)}">`
    + `<div class="kw-code-hdr"><select class="kw-code-lang" title="选择语言">${optHtml}</select>`
    + `<div class="kw-code-acts"><button type="button" class="kw-code-btn" data-act="copy">复制</button>`
    + `<button type="button" class="kw-code-btn" data-act="del">删除</button></div></div>`
    + `<pre class="kw-code-pre" contenteditable="true" spellcheck="false">${esc(codeStr || '')}</pre></div>`;
}
function _kuMakeImgCardHtml(alt, rawSrc, title) {
  const cleanSrc = String(rawSrc || '').trim();
  const disp = String(alt || title || '').trim();
  const renderUrl = (typeof buildWorkspaceImgUrl === 'function' ? buildWorkspaceImgUrl(cleanSrc, null, false) : '') || (_kuIsSafeUrl(cleanSrc) ? cleanSrc : '');
  const titleAttr = title ? ` data-title="${esc(title)}" title="${esc(title)}"` : ' data-title=""';
  const imgTag = renderUrl
    ? `<img src="${esc(renderUrl)}" alt="${esc(disp)}" referrerpolicy="no-referrer" loading="lazy" onerror="this.parentElement.classList.add('is-err')">`
    : '';
  const errCls = renderUrl ? '' : ' is-err';
  return `<span class="kw-img-card${errCls}" contenteditable="false" data-src="${esc(cleanSrc)}" data-alt="${esc(alt || '')}"${titleAttr}>`
    + imgTag
    + `<span class="kw-img-fallback">🖼 图片加载失败：${esc(disp || cleanSrc)}</span>`
    + `<span class="kw-img-tools"><button type="button" data-img-act="edit">编辑</button>`
    + `<button type="button" data-img-act="open">新窗口</button>`
    + `<button type="button" data-img-act="del">删除</button></span>`
    + `<span class="kw-img-cap">${esc(disp)}</span></span>`;
}
function _kuMakeMathBlockHtml(tex) {
  const clean = String(tex || '').trim();
  const ren = (typeof renderLatex === 'function' && clean) ? renderLatex(clean, true) : esc(clean || '公式');
  return `<div class="kw-math" contenteditable="false" data-tex="${esc(clean)}" title="点击编辑 LaTeX 公式">${ren}</div>`;
}
function _kuMakeTableHtml(headers, rows, aligns) {
  const cols = Math.max(1, headers.length);
  const al = (ci) => (aligns && aligns[ci]) ? aligns[ci] : 'left';
  const th = headers.map((h, ci) => `<th contenteditable="true" data-align="${al(ci)}" style="text-align:${al(ci)}">${h}</th>`).join('');
  const tb = rows.map(r => '<tr>' + Array.from({ length: cols }, (_, ci) =>
    `<td contenteditable="true" data-align="${al(ci)}" style="text-align:${al(ci)}">${r[ci] || ''}</td>`
  ).join('') + '</tr>').join('');
  return `<div class="kw-table-wrap" contenteditable="false"><table class="kw-table"><thead><tr>${th}</tr></thead><tbody>${tb}</tbody></table></div>`;
}
function _kuInlineMdToHtml(s) {
  const stashArr = [];
  const stash = (h) => {
    const id = stashArr.length;
    stashArr.push(h);
    return '\x00KW' + id + '\x00';
  };
  let t = String(s || '');
  // 1. Inline code
  t = t.replace(/`([^`]+)`/g, (_, c) => stash(`<code>${esc(c)}</code>`));
  // 2. Images (reuses balanced-paren scanner from 01_core.js)
  if (typeof _replaceMdBalanced === 'function') {
    t = _replaceMdBalanced(t, true, (alt, rawSrc, ttl) => stash(_kuMakeImgCardHtml(alt, rawSrc, ttl)));
  }
  // 3. Inline LaTeX
  t = t.replace(/\\\((.+?)\\\)/g, (_, tex) => {
    const r = typeof renderLatex === 'function' ? renderLatex(tex, false) : esc(tex);
    return stash(`<span class="kw-math-in" contenteditable="false" data-tex="${esc(tex)}" title="点击编辑公式">${r}</span>`);
  });
  t = t.replace(/(^|[^\w\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_, pre, tex) => {
    const r = typeof renderLatex === 'function' ? renderLatex(tex, false) : esc(tex);
    return pre + stash(`<span class="kw-math-in" contenteditable="false" data-tex="${esc(tex)}" title="点击编辑公式">${r}</span>`);
  });
  // 4. Links (balanced parens & optional title)
  if (typeof _replaceMdBalanced === 'function') {
    t = _replaceMdBalanced(t, false, (label, rawUrl, ttl) => {
      const u = String(rawUrl || '').trim();
      if (!_kuIsSafeUrl(u)) return null;
      const tAttr = ttl ? ` data-title="${esc(ttl)}" title="${esc(ttl)}"` : ' data-title=""';
      return stash(`<a href="${esc(u)}" data-href="${esc(u)}"${tAttr} target="_blank" rel="noopener noreferrer">${esc(label)}</a>`);
    });
  }
  t = esc(t);
  t = t.replace(/\*\*((?:(?!\*\*).)+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  t = t.replace(/(^|[^\*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  t = t.replace(/\x00KW(\d+)\x00/g, (_, id) => stashArr[Number(id)]);
  return t;
}
function kuMdToWysiwygHtml(src) {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isTableSep = (ln) => /^\s*\|?(?:\s*:?-{1,}:?\s*\|)+\s*:?-{1,}:?\s*\|?\s*$/.test(ln) && ln.includes('|');
  const splitCells = (ln) => {
    let s = String(ln || '').trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '', tickLen = 0;
    for (let k = 0; k < s.length; k++) {
      const ch = s[k];
      if (ch === '\\' && k + 1 < s.length && s[k + 1] === '|') { cur += '|'; k++; continue; }
      if (ch === '`') {
        let run = 1;
        while (k + run < s.length && s[k + run] === '`') run++;
        if (tickLen === 0) tickLen = run;
        else if (tickLen === run) tickLen = 0;
        cur += '`'.repeat(run);
        k += run - 1;
        continue;
      }
      if (ch === '|' && tickLen === 0) { cells.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  };
  const parseAligns = (ln) => splitCells(ln).map(c => {
    const l = c.startsWith(':'), r = c.endsWith(':');
    if (l && r) return 'center';
    if (r) return 'right';
    return 'left';
  });
  const parseListBlock = (startIdx) => {
    const rootIndent = (lines[startIdx].match(/^(\s*)/) || ['', ''])[1].length;
    const isOrd = /^\s*\d+[.)]\s+/.test(lines[startIdx]);
    const isTaskLine = (ln) => /^\s*[-*•+]\s+\[([ xX])\]\s+/.test(ln);
    const firstTask = !isOrd && isTaskLine(lines[startIdx]);
    const startNum = isOrd ? (parseInt((lines[startIdx].match(/^\s*(\d+)[.)]\s+/) || ['', '1'])[1], 10) || 1) : 1;
    const items = [];
    let idx = startIdx;
    while (idx < lines.length) {
      const ln = lines[idx];
      if (!ln.trim()) break;
      const ind = (ln.match(/^(\s*)/) || ['', ''])[1].length;
      const isBullet = /^\s*[-*•+]\s+/.test(ln);
      const isNum = /^\s*\d+[.)]\s+/.test(ln);
      if (ind >= rootIndent + 2 && (isBullet || isNum) && items.length) {
        const nested = parseListBlock(idx);
        items[items.length - 1] = items[items.length - 1].replace(/<\/li>$/, nested.html + '</li>');
        idx = nested.nextIdx;
        continue;
      }
      if (ind < rootIndent) break;
      if (isOrd ? !isNum : !isBullet) break;
      if (!isOrd && isTaskLine(ln) !== firstTask && ind === rootIndent) break;
      if (firstTask) {
        const tm = ln.match(/^\s*[-*•+]\s+\[([ xX])\]\s+(.*)$/);
        const done = tm && tm[1].toLowerCase() === 'x';
        const body = tm ? tm[2] : '';
        items.push(`<li class="kw-task" data-checked="${done ? '1' : '0'}"><input type="checkbox" class="kw-chk" contenteditable="false"${done ? ' checked' : ''}><span class="kw-task-body">${_kuInlineMdToHtml(body) || '<br>'}</span></li>`);
      } else {
        const body = isOrd ? ln.replace(/^\s*\d+[.)]\s+/, '') : ln.replace(/^\s*[-*•+]\s+/, '');
        items.push(`<li>${_kuInlineMdToHtml(body) || '<br>'}</li>`);
      }
      idx++;
    }
    if (firstTask) return { html: `<ul class="kw-tasks">${items.join('')}</ul>`, nextIdx: idx };
    if (isOrd) return { html: `<ol${startNum !== 1 ? ` start="${startNum}"` : ''}>${items.join('')}</ol>`, nextIdx: idx };
    return { html: `<ul>${items.join('')}</ul>`, nextIdx: idx };
  };

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) { i++; continue; }

    // Display math \[ ... \] or $$ ... $$
    if (trimmed.startsWith('\\[')) {
      if (trimmed.endsWith('\\]') && trimmed.length >= 4) {
        out.push(_kuMakeMathBlockHtml(trimmed.slice(2, -2)));
        i++; continue;
      }
      const buf = [trimmed.slice(2)]; i++;
      while (i < lines.length) {
        const lt = lines[i].trim();
        if (lt.endsWith('\\]')) { buf.push(lt.slice(0, -2)); i++; break; }
        if (lt === '\\]') { i++; break; }
        buf.push(lines[i]); i++;
      }
      out.push(_kuMakeMathBlockHtml(buf.join('\n')));
      continue;
    }
    if (trimmed.startsWith('$$')) {
      if (trimmed.endsWith('$$') && trimmed.length >= 4) {
        out.push(_kuMakeMathBlockHtml(trimmed.slice(2, -2)));
        i++; continue;
      }
      const buf = [trimmed.slice(2)]; i++;
      while (i < lines.length) {
        const lt = lines[i].trim();
        if (lt.endsWith('$$')) { buf.push(lt.slice(0, -2)); i++; break; }
        if (lt === '$$') { i++; break; }
        buf.push(lines[i]); i++;
      }
      out.push(_kuMakeMathBlockHtml(buf.join('\n')));
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fm = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (fm) {
      const fenceChar = fm[1][0];
      const fenceLen = fm[1].length;
      const lang = (fm[2] || '').trim() || 'text';
      const buf = [];
      i++;
      while (i < lines.length) {
        const cl = lines[i].trim();
        if (cl.startsWith(fenceChar.repeat(fenceLen)) && /^[`~]+\s*$/.test(cl)) { i++; break; }
        buf.push(lines[i]); i++;
      }
      out.push(_kuMakeCodeBlockHtml(buf.join('\n'), lang));
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      out.push('<hr class="kw-hr" contenteditable="false">');
      i++; continue;
    }

    // Heading
    const hm = raw.match(/^(#{1,6})\s+(.*)$/);
    if (hm) {
      const lvl = hm[1].length;
      out.push(`<h${lvl}>${_kuInlineMdToHtml(hm[2]) || '<br>'}</h${lvl}>`);
      i++; continue;
    }

    // Table
    if (raw.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = splitCells(raw).map(_kuInlineMdToHtml);
      const aligns = parseAligns(lines[i + 1]);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitCells(lines[i]).map(_kuInlineMdToHtml));
        i++;
      }
      out.push(_kuMakeTableHtml(headers, rows, aligns));
      continue;
    }

    // Blockquote / Callout
    if (/^\s*>\s?/.test(raw)) {
      const qbuf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qbuf.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const cm = qbuf[0] && qbuf[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i);
      if (cm) {
        const kind = cm[1].toUpperCase();
        const meta = _KU_CALLOUT_META[kind] || _KU_CALLOUT_META.NOTE;
        const bodyLines = qbuf.slice(1);
        out.push(`<div class="kw-callout" data-callout="${kind}"><span class="kw-callout-ico" contenteditable="false">${meta.ico}</span><div class="kw-callout-body">${bodyLines.map(_kuInlineMdToHtml).join('<br>') || '<br>'}</div></div>`);
      } else {
        out.push(`<blockquote>${qbuf.map(_kuInlineMdToHtml).join('<br>') || '<br>'}</blockquote>`);
      }
      continue;
    }

    // Lists
    if (/^\s*[-*•+]\s+/.test(raw) || /^\s*\d+[.)]\s+/.test(raw)) {
      const res = parseListBlock(i);
      out.push(res.html);
      i = res.nextIdx;
      continue;
    }

    // Paragraph (gather contiguous prose lines)
    const pbuf = [raw];
    i++;
    while (i < lines.length) {
      const nxt = lines[i];
      const nt = nxt.trim();
      if (!nt) break;
      if (/^(#{1,6}\s|`{3,}|~{3,}|>\s?|\$\$|\\\[|[-*•+]\s|\d+[.)]\s|(-{3,}|\*{3,}|_{3,})$)/.test(nt)) break;
      if (nxt.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) break;
      pbuf.push(nxt);
      i++;
    }
    out.push(`<p>${pbuf.map(_kuInlineMdToHtml).join('<br>')}</p>`);
  }
  return out.length ? out.join('') : '<p><br></p>';
}

function _kuSerializeInline(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.nodeValue || '';
  if (node.nodeType !== 1) return '';
  const tag = node.tagName.toUpperCase();
  if (tag === 'BR') return '\n';
  if (tag === 'INPUT') return '';
  if (node.classList && node.classList.contains('kw-img-card')) {
    const src = node.getAttribute('data-src') || '';
    const alt = node.getAttribute('data-alt') || '';
    const ttl = node.getAttribute('data-title') || '';
    if (!src) return '';
    return `![${alt}](${_kuFormatMdUrl(src, ttl)})`;
  }
  if (node.classList && node.classList.contains('kw-math-in')) {
    const tex = node.getAttribute('data-tex') || '';
    return tex ? `$${tex}$` : '';
  }
  if (tag === 'CODE') {
    const txt = node.textContent || '';
    if (!txt) return '';
    const ticks = txt.match(/`+/g);
    const maxLen = ticks ? Math.max.apply(null, ticks.map(x => x.length)) : 0;
    const fence = '`'.repeat(maxLen + 1);
    const pad = (txt.startsWith('`') || txt.endsWith('`')) ? ' ' : '';
    return fence + pad + txt + pad + fence;
  }
  if (tag === 'A') {
    const href = node.getAttribute('data-href') || node.getAttribute('href') || '';
    const ttl = node.getAttribute('data-title') || '';
    const label = Array.from(node.childNodes).map(_kuSerializeInline).join('');
    if (!href) return label;
    return `[${label || href}](${_kuFormatMdUrl(href, ttl)})`;
  }
  if (tag === 'STRONG' || tag === 'B') {
    const inner = Array.from(node.childNodes).map(_kuSerializeInline).join('');
    return inner ? `**${inner}**` : '';
  }
  if (tag === 'EM' || tag === 'I') {
    const inner = Array.from(node.childNodes).map(_kuSerializeInline).join('');
    return inner ? `*${inner}*` : '';
  }
  if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
    const inner = Array.from(node.childNodes).map(_kuSerializeInline).join('');
    return inner ? `~~${inner}~~` : '';
  }
  if (tag === 'IMG') {
    const src = node.getAttribute('data-src') || node.getAttribute('src') || '';
    const alt = node.getAttribute('alt') || '';
    if (!src || /^data:/i.test(src)) return '';
    return `![${alt}](${_kuFormatMdUrl(src, '')})`;
  }
  return Array.from(node.childNodes).map(_kuSerializeInline).join('');
}
function _kuSerializeList(listEl, depth) {
  const indent = '  '.repeat(depth || 0);
  const tag = listEl.tagName.toUpperCase();
  const isOrd = tag === 'OL';
  let num = isOrd ? (parseInt(listEl.getAttribute('start') || '1', 10) || 1) : 1;
  const lines = [];
  Array.from(listEl.children).forEach(li => {
    if (li.tagName.toUpperCase() !== 'LI') return;
    const isTask = li.classList && li.classList.contains('kw-task');
    const nested = [];
    let body = '';
    if (isTask) {
      const chk = li.querySelector(':scope > .kw-chk');
      const done = (chk && chk.checked) || li.getAttribute('data-checked') === '1';
      const span = li.querySelector(':scope > .kw-task-body');
      body = (span ? Array.from(span.childNodes).map(_kuSerializeInline).join('') : '').replace(/\n+$/g, '').trim();
      lines.push(`${indent}- [${done ? 'x' : ' '}] ${body}`);
      Array.from(li.children).forEach(ch => {
        if (ch.tagName === 'UL' || ch.tagName === 'OL') nested.push(_kuSerializeList(ch, (depth || 0) + 1));
      });
    } else {
      Array.from(li.childNodes).forEach(ch => {
        if (ch.nodeType === 1 && (ch.tagName === 'UL' || ch.tagName === 'OL')) nested.push(_kuSerializeList(ch, (depth || 0) + 1));
        else body += _kuSerializeInline(ch);
      });
      const prefix = isOrd ? `${num++}. ` : '- ';
      lines.push(`${indent}${prefix}${body.replace(/\n+$/g, '').trim()}`);
    }
    nested.forEach(n => { if (n) lines.push(n); });
  });
  return lines.join('\n');
}
function kuWysiwygToMd(rootEl) {
  if (!rootEl) return '';
  const blocks = [];
  Array.from(rootEl.childNodes).forEach(node => {
    if (node.nodeType === 3) {
      const t = (node.nodeValue || '').trim();
      if (t) blocks.push(t);
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toUpperCase();
    if (tag === 'HR' || node.classList.contains('kw-hr')) {
      blocks.push('---');
      return;
    }
    if (node.classList.contains('kw-code')) {
      const langSel = node.querySelector('.kw-code-lang');
      const lang = (langSel ? langSel.value : (node.getAttribute('data-lang') || 'text')) || 'text';
      const pre = node.querySelector('.kw-code-pre');
      const code = pre ? (pre.textContent || '') : '';
      const ticks = code.match(/`+/g);
      const maxLen = ticks ? Math.max.apply(null, ticks.map(x => x.length)) : 0;
      const fence = '`'.repeat(Math.max(3, maxLen + 1));
      blocks.push(`${fence}${lang === 'text' ? '' : lang}\n${code.replace(/\n$/, '')}\n${fence}`);
      return;
    }
    if (node.classList.contains('kw-math')) {
      const tex = (node.getAttribute('data-tex') || '').trim();
      if (tex) blocks.push(`$$\n${tex}\n$$`);
      return;
    }
    if (node.classList.contains('kw-callout')) {
      const kind = (node.getAttribute('data-callout') || 'NOTE').toUpperCase();
      const bodyEl = node.querySelector('.kw-callout-body');
      const txt = (bodyEl ? Array.from(bodyEl.childNodes).map(_kuSerializeInline).join('') : '').replace(/\n$/, '');
      const ls = [`> [!${kind}]`].concat(txt.split('\n').map(l => `> ${l}`));
      blocks.push(ls.join('\n'));
      return;
    }
    if (node.classList.contains('kw-table-wrap') || tag === 'TABLE') {
      const tbl = tag === 'TABLE' ? node : node.querySelector('table');
      if (!tbl) return;
      const headRow = tbl.querySelector('thead tr') || tbl.querySelector('tr');
      if (!headRow) return;
      const thCells = Array.from(headRow.children);
      const headers = thCells.map(c => _kuEscapePipe(Array.from(c.childNodes).map(_kuSerializeInline).join('')));
      const seps = thCells.map(c => {
        const al = (c.getAttribute('data-align') || c.style.textAlign || 'left').toLowerCase();
        if (al === 'center') return ':---:';
        if (al === 'right') return '---:';
        return '---';
      });
      const bodyRows = Array.from(tbl.querySelectorAll('tbody tr'));
      const lines = [`| ${headers.join(' | ')} |`, `| ${seps.join(' | ')} |`];
      bodyRows.forEach(tr => {
        const tds = Array.from(tr.children);
        const vals = headers.map((_, ci) => _kuEscapePipe(tds[ci] ? Array.from(tds[ci].childNodes).map(_kuSerializeInline).join('') : ''));
        lines.push(`| ${vals.join(' | ')} |`);
      });
      blocks.push(lines.join('\n'));
      return;
    }
    if (/^H[1-6]$/.test(tag)) {
      const lvl = parseInt(tag[1], 10);
      const txt = Array.from(node.childNodes).map(_kuSerializeInline).join('').replace(/\n+/g, ' ').trim();
      blocks.push(`${'#'.repeat(lvl)} ${txt}`);
      return;
    }
    if (tag === 'BLOCKQUOTE') {
      const txt = Array.from(node.childNodes).map(_kuSerializeInline).join('').replace(/\n$/, '');
      blocks.push(txt.split('\n').map(l => `> ${l}`).join('\n'));
      return;
    }
    if (tag === 'UL' || tag === 'OL') {
      const s = _kuSerializeList(node, 0);
      if (s) blocks.push(s);
      return;
    }
    if (node.classList.contains('kw-img-card')) {
      blocks.push(_kuSerializeInline(node));
      return;
    }
    const pTxt = Array.from(node.childNodes).map(_kuSerializeInline).join('').replace(/\n+$/g, '');
    if (pTxt.trim() !== '') blocks.push(pTxt);
  });
  return blocks.join('\n\n').replace(/\u200B/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

/* ---- Studio State, Sync & History ---- */
function _kuCanvas() { return document.getElementById('rpKuCanvas'); }
function _kuTa() { return document.getElementById('rpKuTextarea'); }
function kuStudioUpdateHistoryBtns() {
  const u = document.getElementById('rpKuUndoBtn');
  const r = document.getElementById('rpKuRedoBtn');
  const inDoc = typeof kuEditorState !== 'undefined' && kuEditorState.tab === 'doc';
  if (u) u.disabled = inDoc ? (kuStudioState.undoStack.length <= 1) : false;
  if (r) r.disabled = inDoc ? (kuStudioState.redoStack.length === 0) : false;
}
function kuStudioResetHistory(md) {
  kuStudioState.undoStack = [String(md || '')];
  kuStudioState.redoStack = [];
  kuStudioState.docDirty = false;
  kuStudioUpdateHistoryBtns();
}
function _kuPushHistory(md) {
  const s = String(md || '');
  const st = kuStudioState.undoStack;
  if (st.length && st[st.length - 1] === s) return;
  st.push(s);
  if (st.length > kuStudioState.maxHist) st.shift();
  kuStudioState.redoStack = [];
  kuStudioUpdateHistoryBtns();
}
function _kuSyncFromCanvasNow(pushHist) {
  const cv = _kuCanvas();
  const ta = _kuTa();
  if (!cv) return '';
  const md = kuWysiwygToMd(cv);
  if (ta) ta.value = md;
  if (typeof kuEditorState !== 'undefined') {
    if (kuEditorState.mode === 'append') {
      kuEditorState.appendDraft = md;
      kuEditorState.dirty = md.trim().length > 0;
    } else {
      kuEditorState.coverDraft = md;
      kuEditorState.dirty = md !== kuEditorState.baseText;
    }
    const stEl = document.getElementById('rpKuEditStatus');
    if (stEl) {
      stEl.className = 'rp-ku-status' + (kuEditorState.dirty ? ' dirty' : '');
      stEl.textContent = kuEditorState.busy ? '保存中…' : (!kuEditorState.canEdit ? '只读（无编辑权限）' : (kuEditorState.dirty ? '有未保存改动' : '无未保存改动'));
    }
  }
  if (typeof _kuUpdateStats === 'function') _kuUpdateStats(md);
  if (typeof kuEditorState !== 'undefined' && kuEditorState.tocOpen) kuStudioBuildToc();
  if (pushHist) _kuPushHistory(md);
  if (typeof kuEditorState !== 'undefined') {
    if (kuEditorState.draftTimer) clearTimeout(kuEditorState.draftTimer);
    kuEditorState.draftTimer = setTimeout(() => { if (typeof kuAutoSaveDraft === 'function') kuAutoSaveDraft(); }, 600);
  }
  return md;
}
function _kuMarkCanvasMutated(immediate) {
  kuStudioState.docDirty = true;
  if (kuStudioState.syncTimer) clearTimeout(kuStudioState.syncTimer);
  if (immediate) {
    kuStudioState.syncTimer = 0;
    _kuSyncFromCanvasNow(true);
  } else {
    kuStudioState.syncTimer = setTimeout(() => {
      kuStudioState.syncTimer = 0;
      _kuSyncFromCanvasNow(false);
    }, 120);
    if (kuStudioState.histTimer) clearTimeout(kuStudioState.histTimer);
    kuStudioState.histTimer = setTimeout(() => {
      kuStudioState.histTimer = 0;
      const cv = _kuCanvas();
      if (cv) _kuPushHistory(kuWysiwygToMd(cv));
    }, 420);
  }
}
function kuStudioGetMd() {
  if (typeof kuEditorState === 'undefined') return '';
  if (kuEditorState.tab === 'doc') {
    if (!kuStudioState.docDirty) {
      return kuEditorState.mode === 'append' ? (kuEditorState.appendDraft || '') : (kuEditorState.coverDraft || '');
    }
    return _kuSyncFromCanvasNow(false);
  }
  const ta = _kuTa();
  return ta ? ta.value : '';
}
function kuStudioRenderFromMd(md) {
  kuBindStudioOnce();
  const cv = _kuCanvas();
  if (!cv) return;
  cv.innerHTML = kuMdToWysiwygHtml(md || '');
  kuStudioState.docDirty = false;
  if (typeof kuEditorState !== 'undefined') {
    const dt = document.getElementById('rpKuDocTitle');
    if (dt) dt.textContent = kuEditorState.title || '';
  }
  kuStudioHideOverlays();
  kuStudioUpdateHistoryBtns();
}
function kuStudioUndo() {
  if (typeof kuEditorState === 'undefined') return;
  if (kuEditorState.tab !== 'doc') { document.execCommand('undo'); return; }
  if (kuStudioState.undoStack.length <= 1) return;
  const cur = kuStudioState.undoStack.pop();
  kuStudioState.redoStack.push(cur);
  const prev = kuStudioState.undoStack[kuStudioState.undoStack.length - 1];
  const cv = _kuCanvas();
  if (cv) {
    cv.innerHTML = kuMdToWysiwygHtml(prev);
    kuStudioState.docDirty = true;
    _kuSyncFromCanvasNow(false);
  }
  kuStudioUpdateHistoryBtns();
}
function kuStudioRedo() {
  if (typeof kuEditorState === 'undefined') return;
  if (kuEditorState.tab !== 'doc') { document.execCommand('redo'); return; }
  if (!kuStudioState.redoStack.length) return;
  const nxt = kuStudioState.redoStack.pop();
  kuStudioState.undoStack.push(nxt);
  const cv = _kuCanvas();
  if (cv) {
    cv.innerHTML = kuMdToWysiwygHtml(nxt);
    kuStudioState.docDirty = true;
    _kuSyncFromCanvasNow(false);
  }
  kuStudioUpdateHistoryBtns();
}
function kuStudioHideOverlays() {
  ['kuSlashMenu', 'kuBubbleBar', 'kuBlockHandle', 'kuBlockMenu', 'kuTableBar', 'kuLinkPop'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  kuStudioState.slashOpen = false;
  kuStudioState.slashRange = null;
}

/* ---- Selection / Block helpers ---- */
function _kuCurrentTopBlock() {
  const cv = _kuCanvas();
  const sel = window.getSelection();
  if (!cv || !sel || !sel.rangeCount) return null;
  let node = sel.anchorNode;
  if (!node || !cv.contains(node)) return null;
  while (node && node !== cv && node.parentNode !== cv) node = node.parentNode;
  return (node && node !== cv) ? node : null;
}
function _kuPlaceCaretAt(el, toEnd) {
  if (!el) return;
  const sel = window.getSelection();
  const r = document.createRange();
  r.selectNodeContents(el);
  r.collapse(!toEnd);
  sel.removeAllRanges();
  sel.addRange(r);
}
function _kuSyncBlockSel() {
  const selEl = document.getElementById('rpKuBlockSel');
  if (!selEl) return;
  const blk = _kuCurrentTopBlock();
  if (!blk) { selEl.value = 'p'; return; }
  const tag = blk.tagName.toUpperCase();
  if (tag === 'H1') selEl.value = 'h1';
  else if (tag === 'H2') selEl.value = 'h2';
  else if (tag === 'H3') selEl.value = 'h3';
  else if (tag === 'BLOCKQUOTE') selEl.value = 'quote';
  else if (blk.classList.contains('kw-callout')) selEl.value = 'callout';
  else if (blk.classList.contains('kw-code')) selEl.value = 'code';
  else selEl.value = 'p';
}
function _kuCreateElementFromHtml(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  return tmp.firstElementChild;
}
function _kuInsertBlockAfter(refBlock, html, focusSel) {
  const cv = _kuCanvas();
  if (!cv) return null;
  const el = _kuCreateElementFromHtml(html);
  if (!el) return null;
  if (refBlock && refBlock.parentNode === cv) refBlock.after(el);
  else cv.appendChild(el);
  const fTarget = focusSel ? el.querySelector(focusSel) : el;
  if (fTarget) _kuPlaceCaretAt(fTarget, true);
  return el;
}
function _kuEnsureTrailingP(el) {
  const cv = _kuCanvas();
  if (!cv || !el) return;
  if (!el.nextElementSibling) {
    const p = document.createElement('p');
    p.innerHTML = '<br>';
    cv.appendChild(p);
  }
}

/* ---- Toolbar Formatting (dispatches cleanly between Doc WYSIWYG and Source) ---- */
function kuFmtInline(kind) {
  if (typeof kuEditorState !== 'undefined' && kuEditorState.tab !== 'doc') {
    const map = { bold: ['**', '**'], italic: ['*', '*'], strike: ['~~', '~~'], code: ['`', '`'] };
    const pair = map[kind];
    if (pair && typeof kuWrapSel === 'function') kuWrapSel(pair[0], pair[1]);
    return;
  }
  const cv = _kuCanvas();
  if (!cv) return;
  if (kind === 'code') {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (!cv.contains(range.commonAncestorContainer)) return;
    const txt = range.toString();
    if (!txt) {
      const code = document.createElement('code');
      code.textContent = 'code';
      range.insertNode(code);
      _kuPlaceCaretAt(code, true);
    } else {
      const par = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
      if (par && par.tagName === 'CODE' && par !== cv) {
        const tn = document.createTextNode(par.textContent || '');
        par.replaceWith(tn);
        const nr = document.createRange();
        nr.selectNodeContents(tn);
        sel.removeAllRanges();
        sel.addRange(nr);
      } else {
        const code = document.createElement('code');
        code.textContent = txt;
        range.deleteContents();
        range.insertNode(code);
        const nr = document.createRange();
        nr.selectNodeContents(code);
        sel.removeAllRanges();
        sel.addRange(nr);
      }
    }
    _kuMarkCanvasMutated(true);
    return;
  }
  const cmdMap = { bold: 'bold', italic: 'italic', strike: 'strikeThrough' };
  const cmd = cmdMap[kind];
  if (cmd) {
    cv.focus();
    document.execCommand(cmd, false, null);
    _kuMarkCanvasMutated(true);
  }
}
function kuClearFormatting() {
  const cv = _kuCanvas();
  if (!cv) return;
  cv.focus();
  document.execCommand('removeFormat', false, null);
  const sel = window.getSelection();
  if (sel && sel.rangeCount) {
    const par = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    if (par && par.tagName === 'CODE' && cv.contains(par)) {
      par.replaceWith(document.createTextNode(par.textContent || ''));
    }
  }
  _kuMarkCanvasMutated(true);
}
function kuApplyBlockType(type, targetBlock) {
  if (typeof kuEditorState !== 'undefined' && kuEditorState.tab !== 'doc') {
    const pfx = { p: '', h1: '# ', h2: '## ', h3: '### ', quote: '> ', callout: '> [!NOTE]\n> ' };
    if (type === 'code' && typeof kuInsertCodeBlock === 'function') { kuInsertCodeBlock(); return; }
    if (pfx[type] && typeof kuPrefixLine === 'function') kuPrefixLine(pfx[type]);
    return;
  }
  const cv = _kuCanvas();
  if (!cv) return;
  const blk = targetBlock || _kuCurrentTopBlock();
  if (!blk) return;
  _kuPushHistory(kuWysiwygToMd(cv));
  if (type === 'code') {
    const txt = blk.textContent || '';
    const el = _kuCreateElementFromHtml(_kuMakeCodeBlockHtml(txt, 'text'));
    blk.replaceWith(el);
    _kuEnsureTrailingP(el);
    _kuPlaceCaretAt(el.querySelector('.kw-code-pre'), true);
  } else if (type === 'callout') {
    const txt = blk.textContent || '';
    const el = _kuCreateElementFromHtml(`<div class="kw-callout" data-callout="NOTE"><span class="kw-callout-ico" contenteditable="false">ℹ</span><div class="kw-callout-body">${esc(txt) || '<br>'}</div></div>`);
    blk.replaceWith(el);
    _kuEnsureTrailingP(el);
    _kuPlaceCaretAt(el.querySelector('.kw-callout-body'), true);
  } else {
    const tagMap = { p: 'P', h1: 'H1', h2: 'H2', h3: 'H3', quote: 'BLOCKQUOTE' };
    const newTag = tagMap[type] || 'P';
    const next = document.createElement(newTag);
    if (blk.classList.contains('kw-callout')) {
      const b = blk.querySelector('.kw-callout-body');
      next.innerHTML = (b ? b.innerHTML : '') || '<br>';
    } else if (blk.tagName === 'UL' || blk.tagName === 'OL') {
      const li = blk.querySelector('li');
      next.innerHTML = (li ? (li.querySelector('.kw-task-body') ? li.querySelector('.kw-task-body').innerHTML : li.innerHTML) : '') || '<br>';
    } else if (blk.classList.contains('kw-code')) {
      const pre = blk.querySelector('.kw-code-pre');
      next.textContent = pre ? (pre.textContent || '') : '';
    } else {
      next.innerHTML = blk.innerHTML || '<br>';
    }
    blk.replaceWith(next);
    _kuPlaceCaretAt(next, true);
  }
  _kuMarkCanvasMutated(true);
  _kuSyncBlockSel();
}
function kuFmtList(kind, targetBlock) {
  if (typeof kuEditorState !== 'undefined' && kuEditorState.tab !== 'doc') {
    const pfx = { ul: '- ', ol: '1. ', task: '- [ ] ' }[kind];
    if (pfx && typeof kuPrefixLine === 'function') kuPrefixLine(pfx);
    return;
  }
  const cv = _kuCanvas();
  if (!cv) return;
  const blk = targetBlock || _kuCurrentTopBlock();
  if (!blk) return;
  _kuPushHistory(kuWysiwygToMd(cv));
  if (kind === 'task') {
    if (blk.classList && blk.classList.contains('kw-tasks')) {
      const items = Array.from(blk.querySelectorAll(':scope > .kw-task .kw-task-body'));
      const p = document.createElement('p');
      p.innerHTML = items.map(x => x.innerHTML).join('<br>') || '<br>';
      blk.replaceWith(p);
      _kuPlaceCaretAt(p, true);
    } else {
      const inner = (blk.innerHTML || '').trim() || '<br>';
      const ul = _kuCreateElementFromHtml(`<ul class="kw-tasks"><li class="kw-task" data-checked="0"><input type="checkbox" class="kw-chk" contenteditable="false"><span class="kw-task-body">${inner}</span></li></ul>`);
      blk.replaceWith(ul);
      _kuPlaceCaretAt(ul.querySelector('.kw-task-body'), true);
    }
    _kuMarkCanvasMutated(true);
    return;
  }
  cv.focus();
  document.execCommand(kind === 'ol' ? 'insertOrderedList' : 'insertUnorderedList', false, null);
  _kuMarkCanvasMutated(true);
}
function kuStudioInsertTable() {
  if (typeof kuEditorState !== 'undefined' && kuEditorState.tab !== 'doc') { if (typeof kuInsertTable === 'function') kuInsertTable(); return; }
  const cv = _kuCanvas(); if (!cv) return;
  _kuPushHistory(kuWysiwygToMd(cv));
  const blk = _kuCurrentTopBlock();
  const html = _kuMakeTableHtml(['列 1', '列 2', '列 3'], [['', '', ''], ['', '', '']], ['left', 'left', 'left']);
  const el = _kuInsertBlockAfter(blk, html, 'th');
  if (el) _kuEnsureTrailingP(el);
  _kuMarkCanvasMutated(true);
}
function kuStudioInsertCodeBlock(lang) {
  if (typeof kuEditorState !== 'undefined' && kuEditorState.tab !== 'doc') { if (typeof kuInsertCodeBlock === 'function') kuInsertCodeBlock(); return; }
  const cv = _kuCanvas(); if (!cv) return;
  _kuPushHistory(kuWysiwygToMd(cv));
  const blk = _kuCurrentTopBlock();
  const el = _kuInsertBlockAfter(blk, _kuMakeCodeBlockHtml('', lang || 'text'), '.kw-code-pre');
  if (el) _kuEnsureTrailingP(el);
  _kuMarkCanvasMutated(true);
}
function kuStudioInsertCallout(kind) {
  if (typeof kuEditorState !== 'undefined' && kuEditorState.tab !== 'doc') {
    if (typeof kuPrefixLine === 'function') kuPrefixLine(`> [!${kind || 'NOTE'}]\n> `);
    return;
  }
  const cv = _kuCanvas(); if (!cv) return;
  _kuPushHistory(kuWysiwygToMd(cv));
  const k = _KU_CALLOUT_META[kind] ? kind : 'NOTE';
  const blk = _kuCurrentTopBlock();
  const el = _kuInsertBlockAfter(blk, `<div class="kw-callout" data-callout="${k}"><span class="kw-callout-ico" contenteditable="false">${_KU_CALLOUT_META[k].ico}</span><div class="kw-callout-body"><br></div></div>`, '.kw-callout-body');
  if (el) _kuEnsureTrailingP(el);
  _kuMarkCanvasMutated(true);
}
function kuStudioInsertHr() {
  if (typeof kuEditorState !== 'undefined' && kuEditorState.tab !== 'doc') { if (typeof kuInsertHr === 'function') kuInsertHr(); return; }
  const cv = _kuCanvas(); if (!cv) return;
  _kuPushHistory(kuWysiwygToMd(cv));
  const blk = _kuCurrentTopBlock();
  const el = _kuInsertBlockAfter(blk, '<hr class="kw-hr" contenteditable="false">', null);
  const p = _kuInsertBlockAfter(el, '<p><br></p>', null);
  if (p) _kuPlaceCaretAt(p, false);
  _kuMarkCanvasMutated(true);
}

/* ---- Inline Link / Image / Math Modal (replaces window.prompt) ---- */
function kuOpenInsertModal(mode, targetEl) {
  if (typeof kuEditorState !== 'undefined' && kuEditorState.tab !== 'doc') {
    if (mode === 'link' && typeof kuInsertLink === 'function') { kuInsertLink(); return; }
    if (mode === 'image' && typeof kuInsertImage === 'function') { kuInsertImage(); return; }
    if (mode === 'math') {
      const ta = _kuTa();
      if (ta && typeof mdApplyToEl === 'function') {
        const s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
        mdApplyToEl(ta, s, e, '\n$$\nE = mc^2\n$$\n', s + 4, s + 12, () => { if (typeof onKuEditorInput === 'function') onKuEditorInput(); });
      }
      return;
    }
  }
  const sel = window.getSelection();
  kuStudioState.savedRange = (sel && sel.rangeCount) ? sel.getRangeAt(0).cloneRange() : null;
  kuStudioState.modalMode = mode;
  kuStudioState.modalTarget = targetEl || null;
  const bg = document.getElementById('kuInsertModal');
  const titleEl = document.getElementById('kuInsTitle');
  const bodyEl = document.getElementById('kuInsBody');
  if (!bg || !titleEl || !bodyEl) return;
  const selText = (kuStudioState.savedRange ? kuStudioState.savedRange.toString() : '').trim();
  if (mode === 'link') {
    const isEdit = !!(targetEl && targetEl.tagName === 'A');
    titleEl.textContent = isEdit ? '编辑链接' : '插入链接';
    const curUrl = isEdit ? (targetEl.getAttribute('data-href') || targetEl.getAttribute('href') || '') : (/^https?:\/\//i.test(selText) ? selText : 'https://');
    const curTxt = isEdit ? (targetEl.textContent || '') : (/^https?:\/\//i.test(selText) ? '链接文字' : selText);
    const curTtl = isEdit ? (targetEl.getAttribute('data-title') || '') : '';
    bodyEl.innerHTML = `<label>链接地址 (URL)<input class="input" id="kuInsUrl" value="${esc(curUrl)}" placeholder="https://example.com"></label>`
      + `<label>显示文字<input class="input" id="kuInsTxt" value="${esc(curTxt)}" placeholder="输入链接文字"></label>`
      + `<label>提示标题（可选）<input class="input" id="kuInsTtl" value="${esc(curTtl)}" placeholder="悬停提示"></label>`;
  } else if (mode === 'image') {
    const isEdit = !!(targetEl && targetEl.classList && targetEl.classList.contains('kw-img-card'));
    titleEl.textContent = isEdit ? '编辑图片' : '插入图片';
    const curUrl = isEdit ? (targetEl.getAttribute('data-src') || '') : (/^https?:\/\//i.test(selText) ? selText : '');
    const curAlt = isEdit ? (targetEl.getAttribute('data-alt') || '') : (/^https?:\/\//i.test(selText) ? '' : selText);
    const curTtl = isEdit ? (targetEl.getAttribute('data-title') || '') : '';
    bodyEl.innerHTML = `<label>图片地址 (URL)<input class="input" id="kuInsUrl" value="${esc(curUrl)}" placeholder="https://... 或工作区相对路径"></label>`
      + `<label>图片说明 (Alt)<input class="input" id="kuInsTxt" value="${esc(curAlt)}" placeholder="图片标题/描述"></label>`
      + `<label>悬停标题（可选）<input class="input" id="kuInsTtl" value="${esc(curTtl)}" placeholder="可选"></label>`;
  } else if (mode === 'math') {
    const isEdit = !!(targetEl && (targetEl.classList.contains('kw-math') || targetEl.classList.contains('kw-math-in')));
    const isBlock = isEdit ? targetEl.classList.contains('kw-math') : true;
    const curTex = isEdit ? (targetEl.getAttribute('data-tex') || '') : (selText || 'E = mc^2');
    titleEl.textContent = isEdit ? '编辑 LaTeX 公式' : '插入 LaTeX 公式';
    bodyEl.innerHTML = `<label>LaTeX 表达式<textarea class="input" id="kuInsTex" rows="3" spellcheck="false" style="font-family:ui-monospace,Menlo,monospace">${esc(curTex)}</textarea></label>`
      + `<label style="flex-direction:row;align-items:center;gap:6px"><input type="checkbox" id="kuInsMathBlock"${isBlock ? ' checked' : ''}><span>作为独立公式块（取消勾选则为行内公式）</span></label>`;
  }
  kuStudioHideOverlays();
  bg.style.display = 'flex';
  setTimeout(() => {
    const first = bodyEl.querySelector('input,textarea');
    if (first) { first.focus(); if (first.select) first.select(); }
    bodyEl.querySelectorAll('input').forEach(inp => {
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); kuSubmitInsertModal(); }
        if (e.key === 'Escape') { e.preventDefault(); kuCloseInsertModal(); }
      });
    });
  }, 15);
}
function kuCloseInsertModal() {
  const bg = document.getElementById('kuInsertModal');
  if (bg) bg.style.display = 'none';
  kuStudioState.modalMode = '';
  kuStudioState.modalTarget = null;
}
function kuOnInsertModalBackdrop(ev) {
  if (ev && ev.target === ev.currentTarget) kuCloseInsertModal();
}
function kuSubmitInsertModal() {
  const cv = _kuCanvas();
  const mode = kuStudioState.modalMode;
  const target = kuStudioState.modalTarget;
  if (!cv) { kuCloseInsertModal(); return; }
  _kuPushHistory(kuWysiwygToMd(cv));
  const restoreRange = () => {
    if (!kuStudioState.savedRange) return null;
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(kuStudioState.savedRange);
    return kuStudioState.savedRange;
  };
  if (mode === 'link') {
    const url = ((document.getElementById('kuInsUrl') || {}).value || '').trim();
    const txt = ((document.getElementById('kuInsTxt') || {}).value || '').trim() || url;
    const ttl = ((document.getElementById('kuInsTtl') || {}).value || '').trim();
    if (!url || !_kuIsSafeUrl(url)) { if (typeof toast === 'function') toast('请输入有效的链接地址', true); return; }
    if (target && target.tagName === 'A') {
      target.href = url;
      target.setAttribute('data-href', url);
      target.setAttribute('data-title', ttl);
      if (ttl) target.title = ttl; else target.removeAttribute('title');
      target.textContent = txt;
    } else {
      const r = restoreRange();
      const a = document.createElement('a');
      a.href = url; a.setAttribute('data-href', url); a.setAttribute('data-title', ttl);
      if (ttl) a.title = ttl;
      a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = txt;
      if (r && cv.contains(r.commonAncestorContainer)) {
        r.deleteContents();
        r.insertNode(a);
        const sp = document.createTextNode('\u200B');
        a.after(sp);
        _kuPlaceCaretAt(sp, true);
      } else {
        const p = document.createElement('p');
        p.appendChild(a);
        cv.appendChild(p);
      }
    }
  } else if (mode === 'image') {
    const url = ((document.getElementById('kuInsUrl') || {}).value || '').trim();
    const alt = ((document.getElementById('kuInsTxt') || {}).value || '').trim();
    const ttl = ((document.getElementById('kuInsTtl') || {}).value || '').trim();
    if (!url || !_kuIsSafeUrl(url)) { if (typeof toast === 'function') toast('请输入有效的图片地址', true); return; }
    const cardEl = _kuCreateElementFromHtml(_kuMakeImgCardHtml(alt, url, ttl));
    if (target && target.classList.contains('kw-img-card')) {
      target.replaceWith(cardEl);
    } else {
      const blk = _kuCurrentTopBlock() || cv.lastElementChild;
      const p = document.createElement('p');
      p.appendChild(cardEl);
      if (blk && blk.parentNode === cv) blk.after(p); else cv.appendChild(p);
      _kuEnsureTrailingP(p);
    }
  } else if (mode === 'math') {
    const tex = ((document.getElementById('kuInsTex') || {}).value || '').trim();
    const isBlock = !!(document.getElementById('kuInsMathBlock') || {}).checked;
    if (!tex) { kuCloseInsertModal(); return; }
    if (target && (target.classList.contains('kw-math') || target.classList.contains('kw-math-in'))) {
      if (isBlock) target.replaceWith(_kuCreateElementFromHtml(_kuMakeMathBlockHtml(tex)));
      else {
        const r = typeof renderLatex === 'function' ? renderLatex(tex, false) : esc(tex);
        target.replaceWith(_kuCreateElementFromHtml(`<span class="kw-math-in" contenteditable="false" data-tex="${esc(tex)}" title="点击编辑公式">${r}</span>`));
      }
    } else if (isBlock) {
      const blk = _kuCurrentTopBlock();
      const el = _kuInsertBlockAfter(blk, _kuMakeMathBlockHtml(tex), null);
      if (el) _kuEnsureTrailingP(el);
    } else {
      const r = restoreRange();
      const ren = typeof renderLatex === 'function' ? renderLatex(tex, false) : esc(tex);
      const sp = _kuCreateElementFromHtml(`<span class="kw-math-in" contenteditable="false" data-tex="${esc(tex)}" title="点击编辑公式">${ren}</span>`);
      if (r && cv.contains(r.commonAncestorContainer)) {
        r.deleteContents();
        r.insertNode(sp);
      } else {
        cv.appendChild(sp);
      }
    }
  }
  kuCloseInsertModal();
  _kuMarkCanvasMutated(true);
}

/* ---- Slash Command Palette (`/`) ---- */
function _kuOpenSlash(query, range, rect) {
  const menu = document.getElementById('kuSlashMenu');
  if (!menu) return;
  const q = String(query || '').toLowerCase();
  const items = _KU_SLASH_ITEMS.filter(it => !q || it.title.toLowerCase().includes(q) || it.desc.toLowerCase().includes(q) || it.keys.includes(q));
  kuStudioState.slashItems = items;
  kuStudioState.slashQuery = q;
  kuStudioState.slashRange = range;
  kuStudioState.slashOpen = true;
  if (kuStudioState.slashIdx >= items.length) kuStudioState.slashIdx = 0;
  if (!items.length) {
    menu.innerHTML = '<div class="kw-slash-hdr">无匹配块类型</div>';
  } else {
    menu.innerHTML = '<div class="kw-slash-hdr">插入内容块</div>' + items.map((it, idx) =>
      `<button type="button" class="kw-slash-it${idx === kuStudioState.slashIdx ? ' active' : ''}" onmousedown="event.preventDefault()" onclick="kuApplySlashItem(${idx})">`
      + `<span class="kw-slash-ico">${esc(it.ico)}</span>`
      + `<span class="kw-slash-meta"><span class="kw-slash-t">${esc(it.title)}</span><span class="kw-slash-d">${esc(it.desc)}</span></span></button>`
    ).join('');
  }
  menu.style.display = 'flex';
  const mh = Math.min(310, menu.scrollHeight || 260);
  const top = (rect.bottom + mh + 12 > window.innerHeight && rect.top > mh) ? (rect.top - mh - 6) : (rect.bottom + 6);
  const left = Math.max(10, Math.min(window.innerWidth - 270, rect.left));
  menu.style.top = Math.round(top) + 'px';
  menu.style.left = Math.round(left) + 'px';
}
function _kuCloseSlash() {
  const menu = document.getElementById('kuSlashMenu');
  if (menu) menu.style.display = 'none';
  kuStudioState.slashOpen = false;
  kuStudioState.slashRange = null;
}
function _kuCheckSlashTrigger() {
  const cv = _kuCanvas();
  const sel = window.getSelection();
  if (!cv || !sel || !sel.rangeCount || !sel.isCollapsed) { _kuCloseSlash(); return; }
  const range = sel.getRangeAt(0);
  if (!cv.contains(range.startContainer) || range.startContainer.nodeType !== 3) { _kuCloseSlash(); return; }
  const par = range.startContainer.parentElement;
  if (par && par.closest('.kw-code-pre,.kw-table')) { _kuCloseSlash(); return; }
  const before = range.startContainer.nodeValue.slice(0, range.startOffset);
  const mt = before.match(/(?:^|\s)\/([^\s/]{0,20})$/);
  if (!mt) { _kuCloseSlash(); return; }
  const slashLen = mt[1].length + 1;
  const sRange = document.createRange();
  sRange.setStart(range.startContainer, range.startOffset - slashLen);
  sRange.setEnd(range.startContainer, range.startOffset);
  const rect = range.getBoundingClientRect();
  const fallback = (par || cv).getBoundingClientRect();
  _kuOpenSlash(mt[1], sRange, (rect && rect.height) ? rect : fallback);
}
function kuApplySlashItem(idx) {
  const item = kuStudioState.slashItems[idx];
  if (!item) { _kuCloseSlash(); return; }
  const cv = _kuCanvas();
  if (kuStudioState.slashRange) {
    try {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(kuStudioState.slashRange);
      kuStudioState.slashRange.deleteContents();
    } catch (_) {}
  }
  _kuCloseSlash();
  if (!cv) return;
  const id = item.id;
  if (id === 'p' || id === 'h1' || id === 'h2' || id === 'h3' || id === 'quote') kuApplyBlockType(id);
  else if (id === 'ul' || id === 'ol' || id === 'task') kuFmtList(id);
  else if (id === 'callout') kuStudioInsertCallout('NOTE');
  else if (id === 'warn') kuStudioInsertCallout('WARNING');
  else if (id === 'code') kuStudioInsertCodeBlock('text');
  else if (id === 'table') kuStudioInsertTable();
  else if (id === 'hr') kuStudioInsertHr();
  else if (id === 'image') kuOpenInsertModal('image');
  else if (id === 'link') kuOpenInsertModal('link');
  else if (id === 'math') kuOpenInsertModal('math');
}

/* ---- Live Markdown Input Rules (Typora / Feishu shortcuts) ---- */
function _kuTryBlockShortcutOnSpace(ev) {
  const cv = _kuCanvas();
  const sel = window.getSelection();
  if (!cv || !sel || !sel.rangeCount || !sel.isCollapsed) return false;
  const node = sel.anchorNode;
  if (!node || node.nodeType !== 3 || !cv.contains(node)) return false;
  const par = node.parentElement;
  if (par && par.closest('.kw-code-pre,.kw-table')) return false;
  const blk = _kuCurrentTopBlock();
  if (!blk || blk.tagName !== 'P') return false;
  const before = (node.nodeValue || '').slice(0, sel.anchorOffset);
  if (before !== (blk.textContent || '').trimEnd().slice(0, before.length)) return false;
  const exactBefore = (blk.textContent || '').slice(0, (blk.textContent || '').length);
  const bTrim = before;
  let action = null;
  if (/^#{1,4}$/.test(bTrim)) action = () => kuApplyBlockType('h' + bTrim.length, blk);
  else if (bTrim === '-' || bTrim === '*' || bTrim === '+') action = () => kuFmtList('ul', blk);
  else if (/^1\.$/.test(bTrim)) action = () => kuFmtList('ol', blk);
  else if (bTrim === '[]' || bTrim === '[ ]' || bTrim === '[x]' || bTrim === '[X]') {
    const done = /x/i.test(bTrim);
    action = () => {
      const rest = exactBefore.slice(before.length);
      const ul = _kuCreateElementFromHtml(`<ul class="kw-tasks"><li class="kw-task" data-checked="${done ? '1' : '0'}"><input type="checkbox" class="kw-chk" contenteditable="false"${done ? ' checked' : ''}><span class="kw-task-body">${esc(rest) || '<br>'}</span></li></ul>`);
      blk.replaceWith(ul);
      _kuPlaceCaretAt(ul.querySelector('.kw-task-body'), false);
    };
  } else if (bTrim === '>') action = () => kuApplyBlockType('quote', blk);
  if (!action) return false;
  ev.preventDefault();
  _kuPushHistory(kuWysiwygToMd(cv));
  // Strip shortcut trigger text first
  const r = document.createRange();
  r.setStart(node, 0);
  r.setEnd(node, sel.anchorOffset);
  r.deleteContents();
  action();
  _kuMarkCanvasMutated(true);
  return true;
}
function _kuTryInlineShortcut() {
  const cv = _kuCanvas();
  const sel = window.getSelection();
  if (!cv || !sel || !sel.rangeCount || !sel.isCollapsed) return;
  const node = sel.anchorNode;
  if (!node || node.nodeType !== 3 || !cv.contains(node)) return;
  if (node.parentElement && node.parentElement.closest('.kw-code-pre,code')) return;
  const before = (node.nodeValue || '').slice(0, sel.anchorOffset);
  const rules = [
    { re: /\*\*([^*\n]+)\*\*$/, tag: 'strong' },
    { re: /~~([^~\n]+)~~$/, tag: 'del' },
    { re: /`([^`\n]+)`$/, tag: 'code' },
    { re: /(?:^|[^*])\*([^*\n]+)\*$/, tag: 'em', lead: true },
  ];
  for (let i = 0; i < rules.length; i++) {
    const ru = rules[i];
    const m = before.match(ru.re);
    if (!m) continue;
    const fullLen = ru.lead && m[0].length > m[1].length + 2 ? m[0].length - 1 : m[0].length;
    const start = sel.anchorOffset - fullLen;
    if (start < 0) continue;
    const r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, sel.anchorOffset);
    r.deleteContents();
    const el = document.createElement(ru.tag);
    el.textContent = m[1];
    r.insertNode(el);
    const tail = document.createTextNode('\u200B');
    el.after(tail);
    _kuPlaceCaretAt(tail, true);
    _kuMarkCanvasMutated(true);
    return;
  }
}

/* ---- Table Floating Toolbar & Operations ---- */
function _kuPositionTableBar(cell) {
  const bar = document.getElementById('kuTableBar');
  if (!bar) return;
  if (!cell) { bar.style.display = 'none'; kuStudioState.activeTableCell = null; return; }
  const wrap = cell.closest('.kw-table-wrap');
  if (!wrap) { bar.style.display = 'none'; return; }
  kuStudioState.activeTableCell = cell;
  const rect = wrap.getBoundingClientRect();
  bar.style.display = 'flex';
  const top = Math.max(48, rect.top - 34);
  const left = Math.max(10, Math.min(window.innerWidth - 420, rect.left));
  bar.style.top = Math.round(top) + 'px';
  bar.style.left = Math.round(left) + 'px';
}
function kuTableOp(op) {
  const cell = kuStudioState.activeTableCell;
  const cv = _kuCanvas();
  if (!cell || !cv) return;
  const tbl = cell.closest('table');
  const wrap = cell.closest('.kw-table-wrap');
  const tr = cell.closest('tr');
  if (!tbl || !tr) return;
  _kuPushHistory(kuWysiwygToMd(cv));
  const colIdx = Array.from(tr.children).indexOf(cell);
  const colCount = (tbl.querySelector('tr') || tr).children.length;
  const isHead = !!tr.closest('thead');
  const mkCell = (tag, al) => {
    const c = document.createElement(tag);
    c.setAttribute('contenteditable', 'true');
    c.setAttribute('data-align', al || 'left');
    c.style.textAlign = al || 'left';
    return c;
  };
  if (op === 'del_table') {
    if (wrap) wrap.remove(); else tbl.remove();
    _kuPositionTableBar(null);
  } else if (op === 'row_above' || op === 'row_below') {
    const newTr = document.createElement('tr');
    for (let i = 0; i < colCount; i++) newTr.appendChild(mkCell('td', 'left'));
    const tbody = tbl.querySelector('tbody') || tbl;
    if (isHead) tbody.prepend(newTr);
    else if (op === 'row_above') tr.before(newTr);
    else tr.after(newTr);
    _kuPlaceCaretAt(newTr.children[Math.max(0, colIdx)], false);
  } else if (op === 'del_row') {
    if (!isHead) {
      const nxt = tr.nextElementSibling || tr.previousElementSibling;
      tr.remove();
      if (nxt && nxt.children[0]) _kuPlaceCaretAt(nxt.children[0], false);
    }
  } else if (op === 'col_left' || op === 'col_right') {
    tbl.querySelectorAll('tr').forEach(row => {
      const ref = row.children[colIdx];
      const tag = row.closest('thead') ? 'th' : 'td';
      const nc = mkCell(tag, 'left');
      if (ref) { if (op === 'col_left') ref.before(nc); else ref.after(nc); }
      else row.appendChild(nc);
    });
  } else if (op === 'del_col') {
    if (colCount > 1) {
      tbl.querySelectorAll('tr').forEach(row => {
        if (row.children[colIdx]) row.children[colIdx].remove();
      });
    }
  } else if (op.startsWith('align_')) {
    const al = op.slice(6);
    tbl.querySelectorAll('tr').forEach(row => {
      const c = row.children[colIdx];
      if (c) { c.setAttribute('data-align', al); c.style.textAlign = al; }
    });
  }
  _kuMarkCanvasMutated(true);
}

/* ---- Block Hover Handle & Menu ---- */
function _kuShowBlockHandle(blk) {
  const h = document.getElementById('kuBlockHandle');
  if (!h || !blk) return;
  kuStudioState.hoverBlock = blk;
  const r = blk.getBoundingClientRect();
  h.style.display = 'flex';
  h.style.top = Math.round(r.top + 2) + 'px';
  h.style.left = Math.round(Math.max(4, r.left - 48)) + 'px';
}
function kuHandleAddBlockBelow() {
  const cv = _kuCanvas();
  const blk = kuStudioState.hoverBlock || (cv ? cv.lastElementChild : null);
  if (!cv) return;
  const p = document.createElement('p');
  p.textContent = '/';
  if (blk && blk.parentNode === cv) blk.after(p); else cv.appendChild(p);
  _kuPlaceCaretAt(p, true);
  _kuCheckSlashTrigger();
}
function kuToggleBlockMenu(ev) {
  if (ev) ev.stopPropagation();
  const m = document.getElementById('kuBlockMenu');
  const h = document.getElementById('kuBlockHandle');
  if (!m || !h || !kuStudioState.hoverBlock) return;
  kuStudioState.menuBlock = kuStudioState.hoverBlock;
  if (m.style.display === 'flex') { m.style.display = 'none'; return; }
  m.innerHTML = [
    ['up', '↑ 上移块'], ['down', '↓ 下移块'], ['dup', '⧉ 复制块'],
    ['sep', ''],
    ['to:p', '转为 正文'], ['to:h1', '转为 标题 1'], ['to:h2', '转为 标题 2'], ['to:h3', '转为 标题 3'],
    ['to:task', '转为 待办'], ['to:quote', '转为 引用'],
    ['sep', ''], ['del', '🗑 删除块'],
  ].map(([k, lbl]) => k === 'sep'
    ? '<div style="height:1px;background:var(--border);margin:3px 4px"></div>'
    : `<button type="button" class="${k === 'del' ? 'danger' : ''}" onclick="kuBlockMenuAct('${k}')">${lbl}</button>`
  ).join('');
  const r = h.getBoundingClientRect();
  m.style.display = 'flex';
  m.style.top = Math.round(Math.min(window.innerHeight - 280, r.bottom + 4)) + 'px';
  m.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - 170, r.left))) + 'px';
}
function kuBlockMenuAct(act) {
  const blk = kuStudioState.menuBlock;
  const m = document.getElementById('kuBlockMenu');
  if (m) m.style.display = 'none';
  const cv = _kuCanvas();
  if (!blk || !cv || blk.parentNode !== cv) return;
  _kuPushHistory(kuWysiwygToMd(cv));
  if (act === 'up' && blk.previousElementSibling) blk.previousElementSibling.before(blk);
  else if (act === 'down' && blk.nextElementSibling) blk.nextElementSibling.after(blk);
  else if (act === 'dup') blk.after(blk.cloneNode(true));
  else if (act === 'del') { blk.remove(); if (!cv.children.length) cv.innerHTML = '<p><br></p>'; }
  else if (act === 'to:task') kuFmtList('task', blk);
  else if (act.startsWith('to:')) kuApplyBlockType(act.slice(3), blk);
  _kuMarkCanvasMutated(true);
}

/* ---- Selection Bubble Toolbar & Link Popover ---- */
function _kuUpdateBubbleBar() {
  const bar = document.getElementById('kuBubbleBar');
  const cv = _kuCanvas();
  if (!bar || !cv || (typeof kuEditorState !== 'undefined' && (!kuEditorState.open || kuEditorState.tab !== 'doc'))) {
    if (bar) bar.style.display = 'none';
    return;
  }
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) { bar.style.display = 'none'; return; }
  const range = sel.getRangeAt(0);
  if (!cv.contains(range.commonAncestorContainer)) { bar.style.display = 'none'; return; }
  const par = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
  if (par && par.closest('.kw-code-pre')) { bar.style.display = 'none'; return; }
  const rect = range.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) { bar.style.display = 'none'; return; }
  bar.style.display = 'flex';
  const bw = bar.offsetWidth || 290;
  const top = rect.top > 52 ? (rect.top - 40) : (rect.bottom + 8);
  const left = Math.max(10, Math.min(window.innerWidth - bw - 10, rect.left + rect.width / 2 - bw / 2));
  bar.style.top = Math.round(top) + 'px';
  bar.style.left = Math.round(left) + 'px';
}
function _kuShowLinkPop(aEl) {
  const pop = document.getElementById('kuLinkPop');
  if (!pop || !aEl) return;
  kuStudioState.activeLinkEl = aEl;
  const url = aEl.getAttribute('data-href') || aEl.getAttribute('href') || '';
  const safeHref = _kuIsSafeUrl(url) ? esc(url) : '#';
  pop.innerHTML = `<span class="kw-linkpop-url" title="${esc(url)}">${esc(url)}</span>`
    + `<a class="btn btn-sm btn-ghost" style="height:24px;padding:0 6px;font-size:11.5px;text-decoration:none" href="${safeHref}" target="_blank" rel="noopener noreferrer">打开</a>`
    + `<button type="button" onclick="kuOpenInsertModal('link', kuStudioState.activeLinkEl)">编辑</button>`
    + `<button type="button" onclick="kuUnlinkActive()">取消</button>`;
  const r = aEl.getBoundingClientRect();
  pop.style.display = 'flex';
  pop.style.top = Math.round(Math.min(window.innerHeight - 44, r.bottom + 6)) + 'px';
  pop.style.left = Math.round(Math.max(10, Math.min(window.innerWidth - 340, r.left))) + 'px';
}
function kuUnlinkActive() {
  const a = kuStudioState.activeLinkEl;
  const pop = document.getElementById('kuLinkPop');
  if (pop) pop.style.display = 'none';
  if (!a || !a.parentNode) return;
  const cv = _kuCanvas();
  if (cv) _kuPushHistory(kuWysiwygToMd(cv));
  a.replaceWith(document.createTextNode(a.textContent || ''));
  kuStudioState.activeLinkEl = null;
  _kuMarkCanvasMutated(true);
}

/* ---- Outline (TOC) & Active Heading Tracking ---- */
function kuStudioBuildToc() {
  const panel = document.getElementById('rpKuTocPanel');
  if (!panel) return;
  if (typeof kuEditorState !== 'undefined' && kuEditorState.tab !== 'doc') {
    const ta = _kuTa();
    if (typeof kuBuildToc === 'function') kuBuildToc(ta ? ta.value : '');
    return;
  }
  const cv = _kuCanvas();
  if (!cv) return;
  const hs = Array.from(cv.querySelectorAll('h1,h2,h3'));
  if (!hs.length) {
    panel.innerHTML = '<div class="rp-ku-toc-hdr">大纲 (0)</div><div style="font-size:11px;color:var(--muted);padding:4px">暂无标题（输入 # / ## / ### 或用 / 菜单插入）</div>';
    return;
  }
  panel.innerHTML = `<div class="rp-ku-toc-hdr">大纲 (${hs.length})</div>` + hs.map((h, idx) => {
    const lvl = parseInt(h.tagName[1], 10) || 1;
    const txt = (h.textContent || '').trim() || '未命名标题';
    return `<button type="button" class="rp-ku-toc-item lvl-${lvl}" data-hidx="${idx}" onclick="kuJumpToHeading(${idx})" title="${esc(txt)}">${esc(txt)}</button>`;
  }).join('');
}
function kuJumpToHeading(idx) {
  const cv = _kuCanvas();
  if (!cv) return;
  const hs = Array.from(cv.querySelectorAll('h1,h2,h3'));
  const el = hs[idx];
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove('kw-block-pulse');
  void el.offsetWidth;
  el.classList.add('kw-block-pulse');
  document.querySelectorAll('#rpKuTocPanel .rp-ku-toc-item').forEach((b, i) => b.classList.toggle('active', i === idx));
}

/* ---- Find & Replace inside Doc WYSIWYG Canvas ---- */
function _kuDocCollectMatches(query) {
  const cv = _kuCanvas();
  const out = [];
  if (!cv || !query) return out;
  const needle = query.toLowerCase();
  const walker = document.createTreeWalker(cv, NodeFilter.SHOW_TEXT, null);
  let tn;
  while ((tn = walker.nextNode())) {
    if (!tn.nodeValue || (tn.parentElement && tn.parentElement.closest('.kw-img-tools,.kw-code-hdr,.kw-math'))) continue;
    const hay = tn.nodeValue.toLowerCase();
    let pos = 0;
    while (out.length < 3000) {
      const idx = hay.indexOf(needle, pos);
      if (idx === -1) break;
      out.push({ node: tn, start: idx, len: query.length });
      pos = idx + Math.max(1, needle.length);
    }
  }
  return out;
}
function _kuDocSelectMatch(m) {
  if (!m || !m.node || !m.node.isConnected) return;
  try {
    const r = document.createRange();
    r.setStart(m.node, m.start);
    r.setEnd(m.node, Math.min(m.node.nodeValue.length, m.start + m.len));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    const el = m.node.parentElement;
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' });
  } catch (_) {}
}
function kuStudioDocUpdateFind() {
  const inp = document.getElementById('rpKuFindInp');
  const cntEl = document.getElementById('rpKuFindCnt');
  const q = inp ? inp.value : '';
  kuStudioState.docFindMatches = _kuDocCollectMatches(q);
  if (!kuStudioState.docFindMatches.length) {
    kuStudioState.docFindIdx = -1;
    if (cntEl) cntEl.textContent = '0/0';
    return;
  }
  kuStudioState.docFindIdx = 0;
  if (cntEl) cntEl.textContent = `1/${kuStudioState.docFindMatches.length}`;
}
function kuStudioDocStepFind(dir) {
  const ms = kuStudioState.docFindMatches;
  if (!ms.length) { kuStudioDocUpdateFind(); return; }
  kuStudioState.docFindIdx = (kuStudioState.docFindIdx + dir + ms.length) % ms.length;
  const cntEl = document.getElementById('rpKuFindCnt');
  if (cntEl) cntEl.textContent = `${kuStudioState.docFindIdx + 1}/${ms.length}`;
  _kuDocSelectMatch(ms[kuStudioState.docFindIdx]);
}
function kuStudioDocReplaceOne() {
  const inp = document.getElementById('rpKuFindInp');
  const repInp = document.getElementById('rpKuRepInp');
  const q = inp ? inp.value : '';
  const rep = repInp ? repInp.value : '';
  if (!q) return;
  if (!kuStudioState.docFindMatches.length) kuStudioDocUpdateFind();
  const ms = kuStudioState.docFindMatches;
  if (!ms.length) return;
  const m = ms[Math.max(0, kuStudioState.docFindIdx)];
  if (!m || !m.node || !m.node.isConnected) { kuStudioDocUpdateFind(); return; }
  const cv = _kuCanvas(); if (cv) _kuPushHistory(kuWysiwygToMd(cv));
  const v = m.node.nodeValue;
  m.node.nodeValue = v.slice(0, m.start) + rep + v.slice(m.start + m.len);
  _kuMarkCanvasMutated(true);
  kuStudioDocUpdateFind();
}
function kuStudioDocReplaceAll() {
  const inp = document.getElementById('rpKuFindInp');
  const repInp = document.getElementById('rpKuRepInp');
  const q = inp ? inp.value : '';
  const rep = repInp ? repInp.value : '';
  const cv = _kuCanvas();
  if (!q || !cv) return;
  _kuPushHistory(kuWysiwygToMd(cv));
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  let count = 0;
  const walker = document.createTreeWalker(cv, NodeFilter.SHOW_TEXT, null);
  let tn;
  while ((tn = walker.nextNode())) {
    if (!tn.nodeValue || (tn.parentElement && tn.parentElement.closest('.kw-img-tools,.kw-code-hdr,.kw-math'))) continue;
    if (re.test(tn.nodeValue)) {
      re.lastIndex = 0;
      tn.nodeValue = tn.nodeValue.replace(re, () => { count++; return rep; });
    }
  }
  if (!count) { if (typeof toast === 'function') toast('未找到匹配内容', true); return; }
  _kuMarkCanvasMutated(true);
  kuStudioDocUpdateFind();
  if (typeof toast === 'function') toast(`已替换 ${count} 处`);
}

/* ---- Smart Paste Sanitizer (Feishu / HTML / Markdown / URL) ---- */
function _kuSanitizeHtmlFragment(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const allowTags = new Set(['H1','H2','H3','H4','H5','H6','P','DIV','BR','STRONG','B','EM','I','DEL','S','STRIKE','CODE','PRE','BLOCKQUOTE','UL','OL','LI','HR','A','IMG','TABLE','THEAD','TBODY','TR','TH','TD']);
  const walk = (node) => {
    Array.from(node.childNodes).forEach(ch => {
      if (ch.nodeType === 1) {
        const tag = ch.tagName.toUpperCase();
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'META' || tag === 'LINK' || tag === 'SVG') { ch.remove(); return; }
        walk(ch);
        if (!allowTags.has(tag)) {
          while (ch.firstChild) ch.before(ch.firstChild);
          ch.remove();
          return;
        }
        Array.from(ch.attributes).forEach(attr => {
          const an = attr.name.toLowerCase();
          if (tag === 'A' && an === 'href' && _kuIsSafeUrl(attr.value)) return;
          if (tag === 'IMG' && (an === 'src' || an === 'alt')) return;
          ch.removeAttribute(attr.name);
        });
        if (tag === 'A') {
          const h = ch.getAttribute('href') || '';
          ch.setAttribute('data-href', h);
          ch.setAttribute('target', '_blank');
          ch.setAttribute('rel', 'noopener noreferrer');
        }
      }
    });
  };
  walk(doc.body);
  return doc.body.innerHTML;
}
function _kuLooksLikeMarkdown(txt) {
  const s = String(txt || '');
  const reBlk = /(^|\n)\s*(#{1,6}\s|[-*]\s+\[[ xX]\]\s|[-*]\s+\S|\d+\.\s+\S|>\s+|```|\|.*\|.*\n\|[\s:\-|]+\|)/;
  return reBlk.test(s) || /\*\*[^*\n]+\*\*/.test(s) || /!\[[^\]]*\]\([^)]+\)/.test(s);
}

/* ---- Canvas Event Binding ---- */
function kuBindStudioOnce() {
  if (kuStudioState.bound) return;
  const cv = _kuCanvas();
  const sc = document.getElementById('rpKuDocScroll');
  if (!cv) return;
  kuStudioState.bound = true;

  cv.addEventListener('input', () => {
    _kuMarkCanvasMutated(false);
    _kuCheckSlashTrigger();
    _kuTryInlineShortcut();
    _kuSyncBlockSel();
  });

  cv.addEventListener('keydown', (ev) => {
    if (ev.isComposing || ev.keyCode === 229) return;
    const mod = ev.ctrlKey || ev.metaKey;
    const k = String(ev.key || '').toLowerCase();
    // Slash menu navigation
    if (kuStudioState.slashOpen) {
      if (ev.key === 'ArrowDown') { ev.preventDefault(); kuStudioState.slashIdx = (kuStudioState.slashIdx + 1) % Math.max(1, kuStudioState.slashItems.length); _kuOpenSlash(kuStudioState.slashQuery, kuStudioState.slashRange, kuStudioState.slashRange ? kuStudioState.slashRange.getBoundingClientRect() : cv.getBoundingClientRect()); return; }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); kuStudioState.slashIdx = (kuStudioState.slashIdx - 1 + Math.max(1, kuStudioState.slashItems.length)) % Math.max(1, kuStudioState.slashItems.length); _kuOpenSlash(kuStudioState.slashQuery, kuStudioState.slashRange, kuStudioState.slashRange ? kuStudioState.slashRange.getBoundingClientRect() : cv.getBoundingClientRect()); return; }
      if (ev.key === 'Enter') { ev.preventDefault(); kuApplySlashItem(kuStudioState.slashIdx); return; }
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); _kuCloseSlash(); return; }
    }
    if (ev.key === 'Escape') {
      if (typeof kuEditorState !== 'undefined' && kuEditorState.findOpen) { ev.preventDefault(); ev.stopPropagation(); toggleKuFindBar(false); return; }
      if (typeof kuEditorState !== 'undefined' && kuEditorState.zen) { ev.preventDefault(); ev.stopPropagation(); toggleKuZenMode(false); return; }
      return;
    }
    if (mod && !ev.altKey) {
      if (k === 's') { ev.preventDefault(); saveKuDoc(!!ev.shiftKey); return; }
      if (k === 'z' && !ev.shiftKey) { ev.preventDefault(); kuStudioUndo(); return; }
      if ((k === 'z' && ev.shiftKey) || k === 'y') { ev.preventDefault(); kuStudioRedo(); return; }
      if (k === 'b') { ev.preventDefault(); kuFmtInline('bold'); return; }
      if (k === 'i') { ev.preventDefault(); kuFmtInline('italic'); return; }
      if (k === 'e') { ev.preventDefault(); kuFmtInline('code'); return; }
      if (k === 'k') { ev.preventDefault(); kuOpenInsertModal('link'); return; }
      if (k === 'f') { ev.preventDefault(); toggleKuFindBar(true); return; }
    }
    // Inside code block <pre>: Enter inserts newline, Tab inserts 2 spaces
    const inPre = ev.target && ev.target.closest && ev.target.closest('.kw-code-pre');
    if (inPre) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        document.execCommand('insertText', false, '\n');
        _kuMarkCanvasMutated(false);
      } else if (ev.key === 'Tab') {
        ev.preventDefault();
        document.execCommand('insertText', false, '  ');
        _kuMarkCanvasMutated(false);
      }
      return;
    }
    // Inside table cell: Tab / Shift+Tab navigates cells (auto-adds row at end!)
    const sel = window.getSelection();
    const cellNode = sel && sel.anchorNode ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement) : null;
    const cell = cellNode && cellNode.closest ? cellNode.closest('th,td') : null;
    if (cell && cv.contains(cell)) {
      if (ev.key === 'Tab') {
        ev.preventDefault();
        const tbl = cell.closest('table');
        const allCells = Array.from(tbl.querySelectorAll('th,td'));
        const ci = allCells.indexOf(cell);
        const nxt = allCells[ci + (ev.shiftKey ? -1 : 1)];
        if (nxt) _kuPlaceCaretAt(nxt, false);
        else if (!ev.shiftKey) {
          kuStudioState.activeTableCell = cell;
          kuTableOp('row_below');
        }
        return;
      }
    }
    // Markdown Space shortcuts
    if (ev.key === ' ' && !mod && !ev.altKey) {
      if (_kuTryBlockShortcutOnSpace(ev)) return;
    }
    // Enter shortcuts: ```code, --- hr, task-list split/exit
    if (ev.key === 'Enter' && !ev.shiftKey && !mod) {
      const blk = _kuCurrentTopBlock();
      if (blk && blk.tagName === 'P') {
        const txt = (blk.textContent || '').trim();
        const codeM = txt.match(/^```([a-zA-Z0-9_+-]*)$/);
        if (codeM) {
          ev.preventDefault();
          _kuPushHistory(kuWysiwygToMd(cv));
          const el = _kuCreateElementFromHtml(_kuMakeCodeBlockHtml('', codeM[1] || 'text'));
          blk.replaceWith(el);
          _kuEnsureTrailingP(el);
          _kuPlaceCaretAt(el.querySelector('.kw-code-pre'), false);
          _kuMarkCanvasMutated(true);
          return;
        }
        if (/^(-{3,}|\*{3,})$/.test(txt)) {
          ev.preventDefault();
          _kuPushHistory(kuWysiwygToMd(cv));
          const hr = _kuCreateElementFromHtml('<hr class="kw-hr" contenteditable="false">');
          blk.replaceWith(hr);
          const p = _kuInsertBlockAfter(hr, '<p><br></p>', null);
          if (p) _kuPlaceCaretAt(p, false);
          _kuMarkCanvasMutated(true);
          return;
        }
      }
      const taskLi = cellNode && cellNode.closest ? cellNode.closest('li.kw-task') : null;
      if (taskLi && cv.contains(taskLi)) {
        ev.preventDefault();
        const body = taskLi.querySelector('.kw-task-body');
        if (body && !(body.textContent || '').trim()) {
          const ul = taskLi.parentElement;
          const p = document.createElement('p');
          p.innerHTML = '<br>';
          ul.after(p);
          taskLi.remove();
          if (!ul.children.length) ul.remove();
          _kuPlaceCaretAt(p, false);
        } else {
          const newLi = _kuCreateElementFromHtml('<li class="kw-task" data-checked="0"><input type="checkbox" class="kw-chk" contenteditable="false"><span class="kw-task-body"><br></span></li>');
          taskLi.after(newLi);
          _kuPlaceCaretAt(newLi.querySelector('.kw-task-body'), false);
        }
        _kuMarkCanvasMutated(true);
      }
    }
  });

  cv.addEventListener('click', (ev) => {
    const t = ev.target;
    if (!t) return;
    // Task checkbox toggle
    if (t.classList.contains('kw-chk')) {
      const li = t.closest('li.kw-task');
      if (li) li.setAttribute('data-checked', t.checked ? '1' : '0');
      _kuMarkCanvasMutated(true);
      return;
    }
    // Code block controls
    if (t.classList.contains('kw-code-btn')) {
      const box = t.closest('.kw-code');
      const act = t.getAttribute('data-act');
      if (act === 'copy' && box) {
        const pre = box.querySelector('.kw-code-pre');
        if (typeof copyText === 'function') copyText(pre ? pre.textContent : '', '已复制代码');
      } else if (act === 'del' && box) {
        _kuPushHistory(kuWysiwygToMd(cv));
        box.remove();
        if (!cv.children.length) cv.innerHTML = '<p><br></p>';
        _kuMarkCanvasMutated(true);
      }
      return;
    }
    // Image card controls
    if (t.getAttribute('data-img-act')) {
      const card = t.closest('.kw-img-card');
      const act = t.getAttribute('data-img-act');
      if (!card) return;
      if (act === 'edit') kuOpenInsertModal('image', card);
      else if (act === 'open') {
        const src = card.getAttribute('data-src') || '';
        if (src && _kuIsSafeUrl(src)) window.open(src, '_blank', 'noopener,noreferrer');
      } else if (act === 'del') {
        _kuPushHistory(kuWysiwygToMd(cv));
        card.remove();
        _kuMarkCanvasMutated(true);
      }
      return;
    }
    // Math block / inline edit
    const mathEl = t.closest('.kw-math,.kw-math-in');
    if (mathEl) { kuOpenInsertModal('math', mathEl); return; }
    // Link popover
    const aEl = t.closest('a');
    if (aEl && cv.contains(aEl)) {
      ev.preventDefault();
      _kuShowLinkPop(aEl);
      return;
    }
    const lp = document.getElementById('kuLinkPop');
    if (lp) lp.style.display = 'none';
    _kuSyncBlockSel();
    const cell = t.closest('th,td');
    _kuPositionTableBar(cell && cv.contains(cell) ? cell : null);
  });

  cv.addEventListener('change', (ev) => {
    if (ev.target && ev.target.classList && ev.target.classList.contains('kw-code-lang')) {
      const box = ev.target.closest('.kw-code');
      if (box) box.setAttribute('data-lang', ev.target.value);
      _kuMarkCanvasMutated(true);
    }
  });

  cv.addEventListener('paste', (ev) => {
    const cd = ev.clipboardData;
    if (!cd) return;
    if (ev.target && ev.target.closest && ev.target.closest('.kw-code-pre')) {
      ev.preventDefault();
      document.execCommand('insertText', false, cd.getData('text/plain'));
      _kuMarkCanvasMutated(true);
      return;
    }
    const plain = cd.getData('text/plain') || '';
    const html = cd.getData('text/html') || '';
    const sel = window.getSelection();
    // Paste URL over selected text -> create link
    if (sel && !sel.isCollapsed && /^https?:\/\/\S+$/i.test(plain.trim())) {
      ev.preventDefault();
      _kuPushHistory(kuWysiwygToMd(cv));
      const r = sel.getRangeAt(0);
      const a = document.createElement('a');
      const u = plain.trim();
      a.href = u; a.setAttribute('data-href', u); a.setAttribute('data-title', '');
      a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = r.toString();
      r.deleteContents();
      r.insertNode(a);
      _kuMarkCanvasMutated(true);
      return;
    }
    if (plain && _kuLooksLikeMarkdown(plain)) {
      ev.preventDefault();
      _kuPushHistory(kuWysiwygToMd(cv));
      document.execCommand('insertHTML', false, kuMdToWysiwygHtml(plain));
      _kuMarkCanvasMutated(true);
      return;
    }
    if (html) {
      ev.preventDefault();
      _kuPushHistory(kuWysiwygToMd(cv));
      document.execCommand('insertHTML', false, _kuSanitizeHtmlFragment(html));
      _kuMarkCanvasMutated(true);
    }
  });

  cv.addEventListener('mousemove', (ev) => {
    let el = ev.target;
    while (el && el !== cv && el.parentNode !== cv) el = el.parentNode;
    if (el && el !== cv) _kuShowBlockHandle(el);
  });

  if (sc) {
    sc.addEventListener('scroll', () => {
      const h = document.getElementById('kuBlockHandle');
      if (h) h.style.display = 'none';
      const lp = document.getElementById('kuLinkPop');
      if (lp) lp.style.display = 'none';
      if (kuStudioState.activeTableCell) _kuPositionTableBar(kuStudioState.activeTableCell);
      // Track active heading in TOC
      if (typeof kuEditorState !== 'undefined' && kuEditorState.tocOpen && kuEditorState.tab === 'doc') {
        const hs = Array.from(cv.querySelectorAll('h1,h2,h3'));
        const scTop = sc.getBoundingClientRect().top + 80;
        let actIdx = 0;
        hs.forEach((h, i) => { if (h.getBoundingClientRect().top <= scTop) actIdx = i; });
        document.querySelectorAll('#rpKuTocPanel .rp-ku-toc-item').forEach((b, i) => b.classList.toggle('active', i === actIdx));
      }
    }, { passive: true });
  }

  document.addEventListener('selectionchange', () => {
    if (typeof kuEditorState === 'undefined' || !kuEditorState.open || kuEditorState.tab !== 'doc') return;
    _kuUpdateBubbleBar();
    _kuSyncBlockSel();
  });

  document.addEventListener('mousedown', (ev) => {
    const bm = document.getElementById('kuBlockMenu');
    if (bm && bm.style.display === 'flex' && !ev.target.closest('#kuBlockMenu,#kuBlockHandle')) bm.style.display = 'none';
    const sm = document.getElementById('kuSlashMenu');
    if (sm && sm.style.display === 'flex' && !ev.target.closest('#kuSlashMenu')) _kuCloseSlash();
    const lp = document.getElementById('kuLinkPop');
    if (lp && lp.style.display === 'flex' && !ev.target.closest('#kuLinkPop')) lp.style.display = 'none';
  });
}
