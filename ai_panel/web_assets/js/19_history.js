// One live window per selected instance. Older pages use exclusive message IDs.
let historyWindow = null, historyRequest = null;
const rowCache = new Map();
function resetHistoryWindow() {
  historyWindow = historyRequest = null;
  rowCache.clear();
  viewReads.get('history')?.abort();
}
function transcriptUrl(p, size, before = '', anchor = '', sig = '') {
  const params = new URLSearchParams({node:p.node_id, tool:p.tool, target:p.pane_id,
    cwd:p.cwd || '', paged:'1', limit:String(size)});
  if (before) params.set('before',before);
  if (anchor) params.set('anchor',anchor);
  if (sig) params.set('if_sig',sig);
  return '/api/transcript?' + params;
}
function mergeHistory(data) {
  if (!data.paged) return data;
  const old = historyWindow, first = data.messages[0];
  if (old && first && old.source_file === data.source_file) {
    const previous = new Map(old.messages.map(m => [m.mid,m]));
    data.messages = data.messages.map(m => {
      const prev = previous.get(m.mid);
      return prev && prev.text === m.text && prev.ts === m.ts && prev.tool_count === m.tool_count &&
        prev.role === m.role && JSON.stringify(prev.tools) === JSON.stringify(m.tools) ? prev : m;
    });
    const offset = old.messages.findIndex(row => row.mid === first.mid);
    if (offset > 0 && data.before) {
      const prefix = old.messages.slice(0,offset);
      const joined = prefix.concat(data.messages);
      const rows = joined.slice(-Math.min(1000,data.message_count));
      data = {...data, messages:rows, before:rows.length < data.message_count ? rows[0].mid : ''};
    }
  }
  historyWindow = data;
  return data;
}
function loadEarlier(all = false) {
  if (historyRequest) return historyRequest;
  const p = currentPane();
  if (!p || !historyWindow?.before || activeTab !== 'transcript') return Promise.resolve(false);
  const first = historyWindow.before;
  const btn = document.querySelector('#transcriptBox .chat-older');
  if (btn) { btn.disabled = true; btn.textContent = '正在读取历史…'; }
  const task = (async () => {
    const pages = [];
    let cursor = first;
    do {
      const page = await readView('history',transcriptUrl(p,all ? 80 : 24,cursor));
      if (!sameView(p) || historyRequest !== task || historyWindow?.before !== first ||
          activeTab !== 'transcript' || detailHidden()) return false;
      if (!page?.ok || !page.paged || page.before === cursor || !page.messages?.length) {
        toast(page?.error || '未能读取历史，请重试',true);
        return false;
      }
      pages.unshift(page.messages);
      cursor = page.before;
    } while (all && cursor && pages.length < 14);
    const messages = pages.flat().concat(historyWindow.messages);
    historyWindow = {...historyWindow, before:cursor, messages};
    drawTranscript(historyWindow,currentPane(),selectedKey,true,false,document.getElementById('transcriptBox'),
      document.getElementById('viewerArea'),true);
    return true;
  })().finally(() => {
    if (historyRequest === task) historyRequest = null;
    if (btn?.isConnected) { btn.disabled = false; btn.textContent = '查看更早消息'; }
  });
  historyRequest = task;
  return task;
}
function cachedMarkdown(m,p) {
  const text = m.text || '';
  if (!m.mid) return renderMarkdownRich(text,true,p);
  const row = rowCache.get(m.mid);
  const offset = codeCopyStore.length;
  if (row && row.text === text && row.offset === offset) {
    codeCopyStore.push(...row.codes);
    return row.html;
  }
  const html = renderMarkdownRich(text,true,p);
  rowCache.set(m.mid,{text,offset,html,codes:codeCopyStore.slice(offset)});
  if (rowCache.size > 128) rowCache.delete(rowCache.keys().next().value);
  return html;
}

const rowReferences = new WeakMap();
function visitReferences(row,kind,emit,parse) {
  let cache = rowReferences.get(row);
  if (!cache) { cache = {}; rowReferences.set(row,cache); }
  if (!cache[kind]) {
    cache[kind] = [];
    parse((...args) => cache[kind].push(args));
  }
  for (const args of cache[kind]) emit(...args);
}
