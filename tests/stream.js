// Simulate a four-pane layout, two deltas, connection loss and a stale subscription.
const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const source = fs.readFileSync('ai_panel/web_assets/js/04_prefs_and_features.js','utf8');
const timers = new Map(), connections = [], refreshed = [];
let seq = 0;
const ctx = {
  document:{hidden:false}, EventSource: class {
    constructor() {connections.push(this);}
    addEventListener(name, handler) {this[name]=handler;}
    close() {this.closed=true;}
  },
  clearTimeout:id=>timers.delete(id),setTimeout:(fn,ms)=>{timers.set(++seq,{fn,ms});return seq;},
  setSseState:s=>{ctx.sseLive=s==='live';}, lastSseSig:'', sseSource:null,
  sseReconnectTimer:null, pollTimer:null, fastPollUntil:0, multiLayoutActive:true,
  _mlActiveLayout:()=>({slots:[0,1,2,3].map(n=>({key:'local::%'+n}))}),
  _mlFindPane:()=>({status:'idle'}), mlRefreshSlot:i=>refreshed.push(i),
  refreshMultiLayoutSlots:()=>refreshed.push('*'),fetchPanes(){},fetchQueue(){},fetchNodes(){},
};
vm.runInNewContext(source.slice(source.indexOf('function connectEventStream()'),
                                source.indexOf('/* ---- Text selection floating')),ctx);
ctx.connectEventStream();
const old = connections[0];
old.onopen();
const emit = (es,sig)=>es.state({data:JSON.stringify({changed_keys:['local::%2'],sig})});
emit(old,'a'); emit(old,'b');
assert.deepEqual(refreshed,[2,2]);
old.onerror();
assert.equal(old.closed,true);
assert.equal(timers.get(ctx.pollTimer).ms,2200);
timers.get(ctx.pollTimer).fn();
assert.deepEqual(refreshed,[2,2,'*']);
timers.get(ctx.sseReconnectTimer).fn();
connections[1].onopen();
emit(old,'c');
old.onerror();
emit(connections[1],'d');
assert.deepEqual(refreshed,[2,2,'*',2]);
assert.equal(ctx.sseLive,true);
assert.equal(connections.filter(c=>!c.closed).length,1);
console.log('SSE OK: four slots, fallback poll and reconnect');

// A delta only applies to its original filter and complete snapshot.
const panesSource = fs.readFileSync('ai_panel/web_assets/js/02_panes_and_views.js', 'utf8');
const nodeFilter = {value:'all'};
const diff = {
  document:{getElementById:()=>nodeFilter}, paneBaseSig:'a', paneFilter:'all', paneLoad:null,
  allSessionPanes:[{remote_key:'local::%1',status:'running'}, {remote_key:'old::%1'}],
  applyPaneList(data){diff.allSessionPanes=data.panes;}
};
vm.runInNewContext(panesSource.slice(panesSource.indexOf('function applyPaneDelta('),
                                    panesSource.indexOf('function fetchPanes(')),diff);
const update = {sig:'b',delta:{base:'a',removed:['old::%1'],upsert:[
  {remote_key:'local::%1',status:'done',node_id:'local'},{remote_key:'new::%9', node_id:'new'}
]}};
nodeFilter.value='local';
assert.equal(diff.applyPaneDelta(update),false);
nodeFilter.value='all';
diff.paneLoad={};
assert.equal(diff.applyPaneDelta(update),false);
diff.paneLoad=null;
assert.equal(diff.applyPaneDelta(update),true);
assert.equal(diff.paneBaseSig,'b');
assert.equal(diff.allSessionPanes[0].status,'done');
assert.equal(diff.allSessionPanes[1].remote_key,'new::%9');
assert.equal(diff.applyPaneDelta(update),false);
assert.equal(diff.applyPaneDelta({sig:'c',delta:{base:'b',removed:['local::%1'],upsert:[]}}),false);
assert.equal(diff.paneBaseSig,'b');
assert.equal(ctx.currentPollInterval(),15000);
console.log('SSE delta merge, stale cursor, filter change and local shell fallback OK');
