// Only aggregate durations. Never persist view content, keys or navigation history.
const viewTimings = new Map();
let activeVisit = null, slowViewTimer = 0, waitingView = '';
function recordViewTime(group, name, ms) {
  const key = group + ' · ' + name;
  if (!viewTimings.has(key)) viewTimings.set(key, []);
  const values = viewTimings.get(key);
  values.push(Math.round(ms));
  if (values.length > 100) values.shift();
}
function viewTimingRows() {
  return Array.from(viewTimings, ([name, values]) => {
    const a = values.slice().sort((x,y) => x-y);
    return [name, a.length, ...[.5,.95,.99].map(q => a[Math.ceil(a.length*q)-1])];
  });
}
function setViewNotice(message, retry = false) {
  const el = document.getElementById('viewNotice');
  el.hidden = !message;
  el.firstElementChild.textContent = message;
  el.lastElementChild.hidden = !retry;
}
function beginView(p, kind, start) {
  clearTimeout(slowViewTimer);
  setViewNotice('');
  activeVisit = null;
  waitingView = '';
  const btn = document.getElementById('sendPromptBtn');
  btn.disabled = false;
  if (!p || !['transcript','tail'].includes(kind)) return;
  const id = previewKey(p,kind);
  const cached = cachedView(p,kind);
  const visit = activeVisit = {id, start, kind, group:(p.node_id === 'local' ? '本地' : '远端') +
    (cached ? '缓存' : '首次') + (kind === 'tail' ? '终端' : '对话')};
  waitingView = id;
  btn.disabled = true;
  slowViewTimer = setTimeout(() => {
    if (activeVisit === visit && waitingView === id) setViewNotice('正在更新…' + viewAge(cached), true);
  }, 700);
}
function viewAge(entry) {
  return entry ? ' · 上次更新于 ' + new Date(entry.at).toLocaleTimeString() : '';
}
function finishView(p,kind,ok) {
  const visit = activeVisit;
  if (!visit || visit.id !== previewKey(p,kind) || activeTab !== kind) return;
  clearTimeout(slowViewTimer);
  if (!ok) {
    setViewNotice('更新失败，已保留草稿' + viewAge(cachedView(p,kind)),true);
    return;
  }
  waitingView = '';
  setViewNotice('');
  document.getElementById('sendPromptBtn').disabled = !!p.stale;
  if (visit.done) return;
  visit.done = true;
  recordViewTime(visit.group,'可操作',performance.now()-visit.start);
  requestAnimationFrame(() => {
    if (visit !== activeVisit) return;
    const now = performance.now();
    recordViewTime(visit.group,'正文',now-visit.start);
    if (visit.received) recordViewTime(visit.group,'响应后绘制',now-visit.received);
  });
}
function viewIsLocked(p) {
  return p && p.remote_key === selectedKey && !detailHidden() &&
    (p.stale || (waitingView && activeVisit?.kind === activeTab));
}
function retryView() {
  const p = currentPane();
  if (!p) return;
  viewReads.get(activeTab)?.abort();
  beginView(p, activeTab, performance.now());
  refreshActiveTab();
}
const readingPositions = new Map();
function rememberPosition() {
  const p = currentPane(), v = document.getElementById('viewerArea');
  if (!p?.instance || p.stale || detailHidden() || !v.clientHeight || waitingView ||
      !['transcript','tail'].includes(activeTab)) return;
  const id = previewKey(p,activeTab);
  readingPositions.delete(id);
  if (isViewerNearBottom()) return;
  const pos = {top:v.scrollTop};
  if (activeTab === 'transcript') {
    const card = Array.from(v.querySelectorAll('.msg-card[data-msig]')).find(c => c.offsetTop+c.offsetHeight > v.scrollTop+1);
    if (!card) return;
    pos.sig = card.dataset.msig;
    pos.mid = card.dataset.mid;
    pos.delta = card.offsetTop-v.scrollTop;
    pos.pos = Number(card.dataset.row);
    pos.preview = card.innerText.slice(0,1500);
  }
  readingPositions.set(id,pos);
  if (readingPositions.size > 12) readingPositions.delete(readingPositions.keys().next().value);
}
function savedPosition(p,kind) {
  return p.instance && !p.stale && p.status !== 'waiting_input' && readingPositions.get(previewKey(p,kind));
}
function restorePosition(p,kind,v) {
  const pos = savedPosition(p,kind);
  if (!pos) return false;
  if (kind === 'tail') v.scrollTop = pos.top;
  else {
    const cards = Array.from(v.querySelectorAll('.msg-card[data-msig]'));
    const card = cards.find(c => pos.mid && c.dataset.mid === pos.mid)
      || cards.find(c => c.dataset.msig === pos.sig && Number(c.dataset.row) === pos.pos)
      || cards.find(c => c.dataset.msig === pos.sig);
    if (!card) return false;
    v.scrollTop = Math.max(0, card.offsetTop - pos.delta);
  }
  cancelViewerScrollSettle();
  return true;
}
function cachedView(p,kind) {
  if (!p.instance || p.stale || p.status === 'waiting_input') return null;
  const entry = viewPreviews.get(previewKey(p,kind));
  return entry && performance.now()-entry.ts < 60000 ? entry : null;
}
const paneSkills = new Map();
function sameView(p) {
  const cur = currentPane();
  return cur && previewKey(cur,'') === previewKey(p,'');
}
