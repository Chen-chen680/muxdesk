// Exercise the real memory panel code with delayed API responses and a fake clock.
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const source = ['08_memory.js', '13_memory_audit.js']
  .map(name => fs.readFileSync('ai_panel/web_assets/js/' + name, 'utf8')).join('\n');
let timer, reply, url, saved, pane = 'a';
const posts = [];
const input = {value: '', addEventListener(_, fn){this.input = fn;}, focus() {}};
const strip = {hidden:true, buttons:[], appendChild(btn){this.buttons.push(btn);},
  set textContent(text){this.buttons=[];}};
const toggle = {};
const nodes = {sendText:input, memSuggestions:strip, memSuggestEnabled:toggle, memListBody:{}};
const app = {
  document:{getElementById:id=>nodes[id], createElement:()=>({})},
  localStorage:{getItem:()=>null, setItem:(_,v)=>{saved=v;}},
  setTimeout:fn=>{timer=fn;}, clearTimeout:()=>{timer=null;}, URLSearchParams,
  currentPane:()=>({remote_key:pane, cwd:'/workspace/' + pane, node_id:'n'}),
  apiGet:path=>{url=path;return new Promise(r=>{reply=r;});},
  apiPostJson:(path,body)=>{posts.push({path,body});return {ok:true};},
  esc:s=>String(s).replaceAll('<','&lt;'), toast:()=>{}, saveComposerDraft:()=>{},
  autoSizeComposer:()=>{},
};
vm.runInNewContext(source,app);
const row = {id:'m1', version:2, title:'构建指南', content:'run make', scope:'project',
  source_ref:{valid_when:'Linux'}, quality:80, score:0.9};
const response = {ok:true, items:[{...row,review_due:true}, row, {...row,id:'m2'}, {...row,id:'m3'}]};
(async()=>{
  input.value = '请构建 private-draft-contents';
  input.input();
  const old = timer();
  assert.equal(new URLSearchParams(url.split('?')[1]).get('q'),'构建');
  assert(!url.includes('private-draft-contents'));
  assert(url.includes('scope=current'));
  pane = 'b';
  reply(response);
  await old;
  assert(strip.hidden && posts.length===0);
  input.input();
  const stale = timer();
  input.value = '部署';
  input.input();
  reply(response);
  await stale;
  assert(strip.hidden && posts.length===0);
  const ready = timer();
  reply(response);
  await ready;
  assert.equal(strip.buttons.length,2);
  assert(posts.every(p=>p.path==='/api/memories/hit'));
  assert.equal(input.value,'部署');
  strip.buttons[0].onclick();
  assert(input.value.includes('role="reference_only"') && input.value.includes('Linux'));
  assert.equal(posts.at(-1).body.event,'adopted');
  assert(strip.hidden && !posts.some(p=>p.path==='/api/command'));
  toggle.checked=false;
  toggle.onchange();
  input.value='构建';
  input.input();
  assert.equal(saved,'off');
  assert.equal(timer,null);
  const text = {}, button = {};
  nodes.memReview_m1={hidden:true, querySelector:name=>name==='textarea'?text:button};
  vm.runInNewContext('memState.items = [{id:"m1",version:2,content:"candidate",source_ref:{conflict_with:"m0"}}]',app);
  const compare = app.memCompare('m1');
  reply({ok:true, items:[{...row,id:'m0',version:7,content:'<previous>'}]});
  await compare;
  assert(nodes.memReview_m1.innerHTML.includes('&lt;previous>'));
  text.value = 'merged';
  app.loadMemoryPanel=()=>{};
  await button.onclick();
  const body = posts.at(-1).body;
  assert.equal(body.action,'merge');
  assert.equal(body.supersedes_version,7);
  assert.equal(body.version,2);
  assert.equal(body.content,'merged');
  console.log('Memory UI OK: private draft, stale replies, explicit insert, opt-out and versioned merge');
})().catch(e=>{console.error(e);process.exitCode=1;});
