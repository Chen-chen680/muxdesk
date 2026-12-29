// Run actual composer functions with a controllable transport. No browser dependency.
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const src = ['02_panes_and_views.js', '03_controls.js', '23_composer.js', '07_multi_layout.js']
  .map(f => fs.readFileSync('ai_panel/web_assets/js/' + f, 'utf8')).join('\n');
function section(start, end) {
  const i = src.indexOf(start), j = src.indexOf(end, i + 1);
  assert(i >= 0 && j > i, start);
  return src.slice(i, j);
}
const noop = () => {};
let calls = 0, ack, request, saved = '{}';
function setup(key) {
  const el = {id:'sendText', value:'', addEventListener(_, cb) {this.input = cb;}};
  const nodes = { sendText: el, queueSend: {checked:true}, whenIdle: {checked:false}, mlInput_0:{value:''} };
  const c = {
    document:{getElementById:id=>nodes[id]}, window:{addEventListener:noop}, sendTa:el,
    currentPane:()=>({remote_key:c.selectedKey,pane_id:'%1',node_id:c.selectedKey.split('::')[0]}),
    selectedKey:key, activeTab:'transcript', fetchTranscript:noop, handleSmartSlash:noop,
    fetchQueue:noop, fetchPanes:noop, closeAc:noop, closeModals:noop, renderList:noop, toast:noop,
    pushPromptHistory:noop, setMdPreview:noop, autoSizeComposer:noop, updateAutocomplete:noop,
    clearPasteChips:noop, renderImgAttachStrip:noop, clearTimeout, setTimeout,
    expandPasteTokens:(_,t)=>t, localStorage:{getItem:()=>saved,setItem:(_,s)=>saved=s},
    apiCmd:(_,args)=>{calls++;request=args;return new Promise(resolve=>{ack=resolve;});},
    _mlActiveLayout:()=>({slots:[{key:c.selectedKey}]}), _mlFindPane:()=>c.currentPane(),
    mlCloseAc:noop, _mlOptList:()=>[], _saveMlOptMap:noop, _mlSyncOptDom:noop,
    mlRefreshSlot:noop, mlRenderAllImgStripsForKey:noop, mlRuntime:[{}],
  };
  vm.runInNewContext([
    section("const _DRAFT_KEY =", "function updateMobileBackBadge"),
    section("async function sendDirectCommand", "let activeSkillCat"),
    section("async function sendPrompt(){", "function retryOptimisticSend"),
    section("sendTa.addEventListener('input'", "function renderImgAttachStrip"),
    section("async function mlSendFromSlot", "async function mlQuickKey"),
  ].join('\n'), c);
  return {c, el, nodes};
}
(async () => {
  const a='local::%1', b='remote::%1';
  for (const k of [a,b]) {
    const {c,el,nodes}=setup(k);
    el.value='字'.repeat(18000);
    await c.sendPrompt();
    assert.equal(setup(k).c.loadComposerDraft(k),el.value);
    await c.sendDirectCommand('/status');
    assert(el.value.endsWith('/status'));
    nodes.mlMode_0={value:'draft'};
    nodes.mlInput_0.value='private split';
    await c.mlSendFromSlot(0);
    assert.equal(setup(k).c.loadComposerDraft(k),'private split');
    assert.equal(calls,0);
    c.localStorage.setItem=()=>{throw Error('quota');};
    el.value='unsaved';
    await c.sendPrompt();
    assert.equal(el.value,'unsaved');
  }
  const {c,el,nodes}=setup(a);
  nodes.queueSend.checked=false;
  el.value='original'; el.input();
  const first=c.sendPrompt();
  c.selectedKey=b;
  el.value='other'; el.input();
  ack({ok:true}); await first;
  assert.equal(el.value,'other');
  assert.equal(c.loadComposerDraft(a),'');
  c.getCurPendingImgs().push({id:1,path:'/img',status:'ready'});
  const second=c.sendPrompt();
  el.value='new'; el.input();
  c.getCurPendingImgs().push({id:2,path:'/second',status:'ready'});
  ack({ok:true}); await second;
  assert.equal(el.value,'new');
  assert.deepEqual(Array.from(c.getCurPendingImgs(),i=>i.id),[2]);
  const third=c.mlSendFromSlot(0);
  c.saveComposerDraft(b,'edited in split',null);
  ack({ok:true}); await third;
  assert.equal(nodes.mlInput_0.value,'edited in split');
  el.value='final'; el.input();
  const last=c.sendPrompt();
  ack({ok:true}); await last;
  await new Promise(resolve=>setTimeout(resolve,220));
  assert.equal(setup(b).c.loadComposerDraft(b),'');
  nodes.mlMode_0={value:'when_idle'};
  nodes.mlInput_0.value='send later';
  const queued=c.mlSendFromSlot(0);
  assert.equal(request.mode,'when_idle');
  assert.equal(request.queue,true);
  ack({ok:true,queued:true}); await queued;
  assert.equal(nodes.mlInput_0.value,'');
  nodes.whenIdle.checked=true;
  el.value='queue main'; el.input();
  const mainQueued=c.sendPrompt();
  assert.equal(request.mode,'when_idle');
  assert.equal(request.queue,true);
  ack({ok:false,error:'unsupported'}); await mainQueued;
  assert.equal(el.value,'queue main');
  console.log('Composer OK: local/remote drafts, quota, delayed replies, images, split panes and stale timers');
})().catch(e=>{console.error(e); process.exitCode=1;});
