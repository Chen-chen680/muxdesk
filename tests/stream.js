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
