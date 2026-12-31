// Drafts and execution snapshots share the same view, never the same mutable model.
function flowDefinition(task, copy=false) {
  const key=id=>task.steps[id-1].key||'s'+id;
  const graph={title:task.title,project:task.project,parallel:task.parallel,nodes:[],edges:[]};
  for (const s of task.steps) {
    const n={key:key(s.id),label:s.label||'步骤 '+s.id,prompt:s.prompt,timeout:s.timeout||120,
      gate:!!(s.gate||s.approved_by),review:!!s.review,writes:!!s.writes,x:s.x,y:s.y};
    if (!copy) Object.assign(n,s);
    graph.nodes.push(n);
    for (const id of s.after) graph.edges.push({from:key(id),to:n.key,
      share:s.inputs?.find(i=>i.step===id)?.share||'none'});
  }
  if (copy) graph.title=(graph.title.slice(0,155)+' · 副本');
  return graph;
}

function flowTemplate(project, diamond) {
  const graph={project:project||'默认项目',title:diamond?'开发与验证':'新工作流',parallel:2,nodes:[],edges:[]};
  if (!diamond) {
    graph.nodes.push({key:'a',label:'步骤 1',prompt:'',timeout:120});
    return graph;
  }
  graph.nodes=[
    {key:'a',label:'实现需求',prompt:'',writes:true},
    {key:'b',label:'回归测试',prompt:'核实上游代码版本后运行回归测试，列出命令、测试结果与未覆盖范围。无法核实请报告阻塞。',review:true},
    {key:'c',label:'独立审查',prompt:'只读审查同一版本的变更，报告风险、证据及审查结论。无法核实请报告阻塞。',review:true},
    {key:'d',label:'汇总交付',prompt:'根据测试与审查结论汇总交付清单及遗留风险。禁止执行提交、发布和部署。',gate:true}
  ].map(s=>({timeout:120,...s}));
  graph.edges=['ab','ac','bd','cd'].map(([from,to])=>({from,to,share:'summary'}));
  return graph;
}

function createWorkflow(root,labels,options,onBack) {
  const mobile=()=>matchMedia('(max-width:860px)').matches;
  const blocked=s=>['approval','unknown','failed','review','input_blocked','offline','waiting_input'].includes(s.state);
  const shares={none:'只等完成',summary:'结果摘要',artifact:'摘要与产物引用'};
  let graph,task,editable=false,dirty=false,mode='full',board,selected,link,scale=1,list=mobile();
  let busy=false,disposed=false,hidden=false,timer,seq=0,previewing=false;
  const undo=[],redo=[];
  root.className='modal wf';
  root.innerHTML=`<div class="wf-bar"><button type="button" class="btn wf-back">‹ 任务</button>
    <div class="wf-heading"></div><div class="wf-actions"></div></div>
    <div class="wf-tools"></div><div class="wf-status" role="status"></div>
    <div class="wf-body"><div class="wf-library"></div><div class="wf-view" tabindex="0"></div>
    <div class="wf-inspector"></div></div><div class="wf-preview" hidden></div>`;
  const el=name=>root.querySelector('.wf-'+name);
  const title=el('heading'),actions=el('actions'),tools=el('tools'),status=el('status');
  const view=el('view'),inspector=el('inspector'),library=el('library'),preview=el('preview');
  const find=key=>graph.nodes.find(n=>n.key===key);
  const leave=()=>!busy&&(!dirty||confirm('放弃未保存的工作流修改？'));
  el('back').onclick=()=>{ if (leave()) onBack(); };
  const hint=(msg,error=false)=>{ status.textContent=msg; status.classList.toggle('bad',error); };
  const button=(parent,label,fn,primary=false)=>uxBtn(parent,label,fn,'btn-sm'+(primary?' btn-primary':''));
  const field=(parent,label,val,limit,rows=0)=>{
    const wrap=uxAdd(parent,'label',label,'wf-field');
    const input=uxAdd(wrap,rows?'textarea':'input','','input');
    if (rows) input.rows=rows;
    input.maxLength=limit;
    input.value=val??'';
    return input;
  };
  function check(parent,label,checked,handler) {
    const wrap=uxAdd(parent,'label','','wf-check');
    const box=uxAdd(wrap,'input');
    box.type='checkbox';
    box.checked=!!checked;
    if (handler) box.onchange=()=>handler(box.checked);
    uxAdd(wrap,'span',label);
    return box;
  }
  const available=()=>allSessionPanes.filter(p=>p.instance&&p.tracked&&!p.stale&&p.can_deliver!==false&&
    !['shell','exited'].includes(p.status)&&['claude','codex','agy','agent'].includes(p.tool));
  const match=(p,n)=>p.node_id===n.node&&p.pane_id===n.target&&p.instance===n.instance;
  const binding=p=>({node:p?.node_id||'',instance:p?.instance||'',target:p?.pane_id||'',session:p?.session||'',tool:p?.tool||''});
  const paneLabel=p=>[p.node_id,p.session,p.pane_id,p.tool,['idle','done'].includes(p.status)?'空闲':'忙碌'].join(' · ');
  function selectPaneFor(parent,n,handler) {
    const select=uxAdd(parent,'select','','input');
    select.setAttribute('aria-label','选择 AI 会话');
    const panes=available();
    uxAdd(select,'option',n?.target?'失效 · '+n.node+' '+n.target+'，请重选':'选择 AI 会话').value='';
    panes.forEach((p,i)=>{
      const opt=uxAdd(select,'option',paneLabel(p));
      opt.value=String(i);
      opt.selected=!!n&&match(p,n);
    });
    if (handler) select.onchange=()=>handler(panes[select.value]);
    return ()=>panes[select.value];
  }

  function checkpoint() {
    undo.push(JSON.stringify(graph));
    if (undo.length>30) undo.shift();
    redo.length=0;
  }
  function changed() {
    dirty=true;
    hint('草稿有未保存的修改');
    el('undo').disabled=!undo.length;
    el('redo').disabled=!redo.length;
  }
  function edit(fn) {
    checkpoint();
    fn();
    render();
    changed();
  }
  function history(from,to) {
    if (!from.length) return;
    to.push(JSON.stringify(graph));
    graph=JSON.parse(from.pop());
    if (!find(selected)) selected=graph.nodes[0].key;
    link=null;
    render();
    changed();
  }
  function bind(input,obj,key,number=false) {
    let saved=false;
    input.onblur=()=>{saved=false;};
    input.oninput=()=>{
      if (!saved) checkpoint();
      saved=true;
      obj[key]=number?Number(input.value):input.value;
      if (obj.key) board.update(obj);
      changed();
    };
  }
  function add(p) {
    if (graph.nodes.length>=32) return hint('最多支持 32 步',true);
    let i=1;
    while (find('n'+i)) i++;
    edit(()=>{
      selected='n'+i;
      graph.nodes.push({key:selected,label:'新步骤 '+i,timeout:120,prompt:'',...binding(p)});
    });
    openInspector();
    board.focus(selected);
  }
  function remove(n) {
    const affected=new Set([n.key]);
    for (const level of flowLayers(graph)) for (const key of level) {
      if (graph.edges.some(e=>e.to===key&&affected.has(e.from))) affected.add(key);
    }
    affected.delete(n.key);
    const names=[...affected].map(k=>find(k).label).join('、')||'无';
    if (!confirm('删除「'+n.label+'」及相关连线？受影响的下游步骤为 '+names+'。请重新核对依赖。')) return;
    edit(()=>{
      graph.edges=graph.edges.filter(e=>e.to!==n.key&&e.from!==n.key);
      graph.nodes=graph.nodes.filter(s=>s!==n);
      selected=graph.nodes[0].key;
      link=null;
    });
  }
  function wire(from,to,enabled) {
    const edges=graph.edges.filter(e=>e.from!==from||e.to!==to);
    if (enabled) {
      if (edges.length!==graph.edges.length) return hint('该依赖已存在',true);
      edges.push({from,to,share:'none'});
      if (!flowLayers({...graph,edges})) {
        draw();
        inspect();
        return hint(find(from).label+' → '+find(to).label+' 会形成环路',true);
      }
    }
    edit(()=>{graph.edges=edges;});
  }
  function openInspector() {
    root.classList.remove('library-open');
    root.classList.add('inspecting');
    inspector.scrollTop=0;
  }
  function pick(key) {
    if (link) {
      const from=link;
      link=null;
      draw();
      return wire(from,key,true);
    }
    selected=key;
    draw();
    inspect();
    openInspector();
  }
  function draw() {
    board=flowBoard(view,graph,{list,selected,scale,link,labels,editable,blocked,pick,
      move:(key,pos)=>edit(()=>Object.assign(find(key),pos)),
      connect:key=>{
        link=link===key?null:key;
        draw();
        hint(link?'点选下游步骤，或再次点连线按钮取消':'已取消连线');
      }});
  }
  function drawTools() {
    tools.replaceChildren();
    if (editable) {
      button(tools,'会话库',()=>{
        root.classList.remove('inspecting');
        root.classList.toggle('library-open');
        fillLibrary();
      }).classList.add('wf-toggle-library');
      button(tools,'＋ 步骤',()=>add(),true);
      for (const [key,name,from,to] of [['undo','撤销',undo,redo],['redo','重做',redo,undo]]) {
        const b=button(tools,name,()=>history(from,to));
        b.classList.add('wf-'+key);
        b.disabled=!from.length;
      }
      if (task) button(tools,'另存草稿',()=>{
        if (!confirm('按当前编辑内容保存为独立草稿？将保留所选会话，启动时会重新校验。')) return;
        submit('save_draft', {fork:true});
      });
      button(tools,'自动布局',()=>edit(()=>graph.nodes.forEach(n=>{delete n.x;delete n.y;})));
    }
    button(tools,list?'全图预览':'阶段列表',()=>{
      list=!list;
      link=null;
      drawTools();
      draw();
      if (list) board.focus(selected);
      else if (mobile()) scale=board.zoom('fit');
    });
    if (!list) {
      for (const [name,delta] of [['−',-.15],['适应',0],['＋',.15]]) {
        button(tools,name,()=>{scale=board.zoom(delta?scale+delta:'fit');});
      }
      uxAdd(tools,'span','实线传结果 · 虚线只等完成','wf-legend');
    }
    if (!editable) button(tools,'刷新进度',()=>load(false,true));
    button(tools,'全屏',e=>{
      e.currentTarget.textContent=root.classList.toggle('expanded')?'还原':'全屏';
    }).textContent=root.classList.contains('expanded')?'还原':'全屏';
  }
  function fillLibrary() {
    library.replaceChildren();
    if (!editable) return;
    button(library,'收起',()=>root.classList.remove('library-open')).classList.add('wf-narrow');
    uxAdd(library,'strong','快速开始','wf-kicker');
    button(library,'开发与验证',()=>{
      if (!confirm('用四步模板替换当前草稿？可撤销。')) return;
      edit(()=>{graph=flowTemplate(graph.project,true);selected='a';link=null;});
      root.classList.remove('library-open');
    });
    uxAdd(library,'strong','从会话添加步骤','wf-kicker');
    const panes=available();
    if (!panes.length) uxAdd(library,'p','暂无可用会话');
    for (const p of panes) button(library,paneLabel(p),()=>add(p));
  }
  function editNode(n) {
    bind(field(inspector,'步骤名称',n.label,100),n,'label');
    selectPaneFor(inspector,n,p=>edit(()=>Object.assign(n,binding(p))));
    const prompt=field(inspector,'执行指令',n.prompt,12000,5);
    prompt.placeholder='填写需求、仓库、版本和预期产物。可要求返回变更摘要和版本标识。';
    bind(prompt,n,'prompt');
    const t=field(inspector,'等待回复时间（秒）',n.timeout,3);
    Object.assign(t,{type:'number',min:'5',max:'600'});
    bind(t,n,'timeout',true);
    for (const [key,label] of [['writes','会写入工作目录'],['gate','执行前人工批准'],['review','回复后人工核对']]) {
      check(inspector,label,n[key],value=>edit(()=>{n[key]=value;}));
    }
    uxAdd(inspector,'strong','前置步骤 · 可多选','wf-kicker');
    if (graph.nodes.length===1) uxAdd(inspector,'p','添加更多步骤后可设置依赖。');
    for (const other of graph.nodes) {
      if (other===n) continue;
      const edge=graph.edges.find(e=>e.from===other.key&&e.to===n.key);
      check(inspector,other.label,edge,on=>wire(other.key,n.key,on));
      if (edge) {
        const select=uxAdd(inspector,'select','','input');
        select.setAttribute('aria-label','从'+other.label+'传递');
        for (const [k,value] of Object.entries(shares)) uxAdd(select,'option',value).value=k;
        select.value=edge.share;
        select.onchange=()=>edit(()=>{edge.share=select.value;});
      }
    }
    if (graph.nodes.length>1) uxBtn(inspector,'删除此步骤',()=>remove(n),'btn-danger');
  }

  function showInput(box,run) {
    uxAdd(box,'p',[run.node,run.session,run.target,run.tool,run.cwd].filter(Boolean).join(' · '));
    for (const src of run.sources||[]) {
      uxAdd(box,'p',`来自 ${src.node} · 第 ${src.step} 步 · ${shares[src.share]} v${src.version} · ${src.run.slice(0,8)}`);
    }
    uxAdd(box,'pre',run.prompt||'旧记录未保存实际输入');
  }
  function monitor(n) {
    const runs=n.runs,last=runs[runs.length-1];
    const act=(name,extra={})=>submit(name,{step:n.id,attempt:last?.id,...extra});
    const paused=task.state==='paused', writable=(!task.workflow||mode!=='read')&&task.state!=='archived';
    uxAdd(inspector,'strong',n.label+' · '+labels[n.state]);
    uxAdd(inspector,'p',[n.node,n.session,n.target,n.tool].filter(Boolean).join(' · ')||'未绑定');
    if (n.reason) uxAdd(inspector,'p',n.reason);
    const links=uxAdd(inspector,'div','','wf-buttons');
    for (const [label,tab] of [['对话','transcript'],['终端','tail']]) {
      button(links,label,()=>{
        const pane=allSessionPanes.find(p=>match(p,n));
        if (!pane) return hint('原会话已离线或已重建',true);
        closeModals();
        activateWsSessionTab(pane.remote_key);
        switchTab(tab);
      });
    }
    if (n.preview) {
      uxAdd(inspector,'strong',n.preview.cross_node?'跨机器发送 · 请核对目的地与全部内容':'批准前核对实际指令','wf-kicker');
      showInput(inspector,n.preview);
    } else {
      uxAdd(inspector,'pre',n.prompt);
    }
    if (last?.summary) uxAdd(inspector,'pre',last.summary+(last.truncated?'\n… 结果过长，请手动核对':''));
    if (last?.rejection) uxAdd(inspector,'p','未通过 · '+last.rejection);
    if (n.confirmed_by) uxAdd(inspector,'p','核对人 · '+n.confirmed_by);
    if (writable && paused && n.state==='approval') button(inspector,'批准此输入',()=>act('approve'),true);
    if (n.state==='input_blocked') for (const src of n.inputs) {
      const parent=graph.nodes[src.step-1];
      button(inspector,'补充 '+parent.label+' 的结果',()=>pick(parent.key));
    }
    const retryable=['unknown','offline','failed','waiting_input'].includes(n.state);
    if (writable && (n.state==='done'||(paused&&(n.state==='review'||retryable)))) {
      const done=n.state==='done';
      const note=field(inspector,done?'已核对的结果摘要':'核对后填写结果摘要（必填）',n.summary||
        (last?.state==='done'&&!last.truncated?last.summary:''),4000,4);
      const artifact=field(inspector,'产物引用（路径、链接或版本号）',n.artifact,2000);
      button(inspector,done?'保存结果':'确认完成',()=>act(done?'record':'confirm',
        {summary:note.value,artifact:artifact.value}),true);
      if (n.state==='review') {
        const reason=field(inspector,'未通过原因','',1000,2);
        button(inspector,'标记未通过',()=>act('reject_result',{reason:reason.value}));
      }
    } else if (n.summary) uxAdd(inspector,'pre',[n.summary,n.artifact].filter(Boolean).join('\n'));
    if (writable && paused && (retryable||(task.workflow&&['pending','approval'].includes(n.state)))) {
      const checked=check(inspector,'已核对原会话，确认没有重复执行风险');
      const ready=()=>checked.checked||hint('请先核对原会话',true);
      if (retryable) button(inspector,'准备重试',()=>ready()&&act('retry',{checked:true}));
      const pane=selectPaneFor(inspector);
      button(inspector,'交接到所选会话',()=>{
        if (!pane()) return hint('请选择交接目标',true);
        if (ready()) act('handoff',{...binding(pane()),checked:true});
      });
    }
    for (let i=runs.length-1;i>=0;i--) {
      const run=runs[i], box=uxAdd(inspector,'details');
      uxAdd(box,'summary',`第 ${i+1} 次 · ${labels[run.state]} · ${run.start?new Date(run.start*1000).toLocaleString():'时间未知'}`);
      if (run.end) uxAdd(box,'p','结束于 '+new Date(run.end*1000).toLocaleString());
      if (run.approved_by) uxAdd(box,'p','批准人 · '+run.approved_by);
      showInput(box,run);
      if (run.summary) uxAdd(box,'pre',run.summary);
      if (run.note) uxAdd(box,'pre',[run.note,run.artifact].filter(Boolean).join('\n'));
      if (run.rejection) uxAdd(box,'p','未通过 · '+run.rejection);
    }
  }
  function inspect() {
    const top=inspector.scrollTop;
    inspector.replaceChildren();
    button(inspector,'完成查看',()=>root.classList.remove('inspecting')).classList.add('wf-narrow');
    const n=find(selected);
    if (editable) editNode(n);
    else monitor(n);
    inspector.scrollTop=top;
  }
  function progress() {
    if (editable) return;
    const count=state=>graph.nodes.filter(s=>s.state===state).length;
    title.textContent=graph.title+' · '+labels[task.state];
    hint(`完成 ${count('done')}/${graph.nodes.length}　并发占用 ${count('running')}/${graph.parallel}　待处理 ${graph.nodes.filter(blocked).length}`+
      (mode==='read'&&task.workflow?'　只读模式':''));
  }
  function controls() {
    actions.replaceChildren();
    const available=!task?.workflow||mode!=='read';
    if (editable) button(actions,'保存草稿',()=>submit('save_draft'));
    if (editable || (available&&['draft','paused'].includes(task.state))) {
      button(actions,'启动预览',()=>submit('preflight'),true);
    }
    if (task?.state==='running') button(actions,'暂停派发',()=>submit('pause'),true);
    if (task&&available&&['draft','paused','done'].includes(task.state)&&!graph.nodes.some(n=>n.state==='running')) {
      button(actions,'归档',()=>{if ((!dirty||leave())&&confirm('归档已保存的任务？')) submit('archive');});
    }
    if (!editable&&graph.nodes.some(blocked)) button(actions,'查看待办',()=>{
      const i=graph.nodes.indexOf(find(selected));
      const next=graph.nodes.slice(i+1).concat(graph.nodes.slice(0,i+1)).find(blocked);
      pick(next.key);
      board.focus(next.key);
    });
  }
  function render() {
    root.classList.toggle('editing',editable);
    title.replaceChildren();
    if (editable) {
      bind(field(title,'标题',graph.title,160),graph,'title');
      bind(field(title,'项目',graph.project,160),graph,'project');
      const limit=field(title,'并发',graph.parallel,1);
      Object.assign(limit,{type:'number',min:'1',max:'4'});
      bind(limit,graph,'parallel',true);
    }
    controls();
    drawTools();
    fillLibrary();
    draw();
    inspect();
    progress();
  }
  function showReport(report) {
    previewing=true;
    preview.hidden=false;
    for (const item of root.children) if (item!==preview) item.inert=true;
    preview.replaceChildren();
    const box=uxAdd(preview,'div','','wf-report');
    button(box,'返回查看',()=>{
      preview.hidden=true;
      for (const item of root.children) item.inert=false;
      previewing=false;
      schedule();
    });
    preview.setAttribute('aria-label','启动预览');
    uxAdd(box,'h3','启动预览 · '+graph.title);
    uxAdd(box,'p',`并发上限 ${graph.parallel} · 仅派发未完成步骤。暂停保留已发送的工作。`);
    for (const err of report.errors) uxAdd(box,'p',err,'bad');
    for (const warn of report.warnings) uxAdd(box,'p','注意 · '+warn);
    for (const level of report.layers) {
      uxAdd(box,'strong',level.length>1?'可并行':'顺序执行','wf-kicker');
      for (const key of level) {
        const n=find(key);
        uxAdd(box,'p',[n.label,n.node,n.session,n.target,n.gate?'需批准':'',n.review?'需核对':'',n.writes?'写入目录':'',labels[n.state]].filter(Boolean).join(' · '));
        uxAdd(box,'pre',n.prompt);
      }
    }
    for (const e of report.transfers) uxAdd(box,'p',find(e.source).label+' → '+find(e.destination).label+
      ' · '+shares[e.share]+(e.cross_node?' · 跨机器，发送前需批准':''));
    if (!report.errors.length) button(box,task.state==='paused'?'确认继续':'确认启动',()=>submit('start'),true);
    preview.scrollTop=0;
  }
  function accept(t,copy=false) {
    task=copy?null:t;
    graph=flowDefinition(t,copy);
    editable=copy||!!(t.workflow&&t.state==='draft'&&mode!=='read');
    dirty=copy;
    link=null;
    if (!find(selected)) selected=graph.nodes.find(n=>n.id===options.step)?.key||graph.nodes.find(blocked)?.key||graph.nodes[0].key;
    render();
  }
  function schedule() {
    clearTimeout(timer);
    if (hidden||disposed||busy||previewing||editable||!task||document.hidden) return;
    if (['running','paused'].includes(task.state)) timer=setTimeout(()=>load(),2000);
  }
  async function load(first=false,force=false) {
    if (busy||disposed||previewing) return;
    const ticket=++seq;
    clearTimeout(timer);
    try {
      const result=await apiGet('/api/tasks/detail?id='+encodeURIComponent(task?.id||options.id)+
        (!first&&!force?'&since_revision='+task.revision:''));
      if (ticket!==seq||disposed) return;
      if (!result?.ok) throw Error(result?.error||'无法获取工作流');
      const oldMode=mode;
      mode=result.mode;
      if (first) {
        accept(result.task,options.copy);
        if (editable) hint(dirty?'副本已移除会话与执行记录':'已打开草稿');
        if (options.step) {openInspector();board.focus(selected);}
      } else if (result.task || oldMode!==mode) {
        const next=result.task||task;
        if (next.revision<task.revision) return;
        if (next.state==='draft') return accept(next);
        const before=find(selected);
        const current=next.steps[before.id-1];
        const update=oldMode!==mode||next.state==='archived'||current.state!==before.state||
          current.result_version!==before.result_version||current.runs.length!==before.runs.length||
          current.instance!==before.instance||current.target!==before.target||current.node!==before.node||
          JSON.stringify(current.preview)!==JSON.stringify(before.preview);
        task=next;
        for (const n of graph.nodes) {
          delete n.reason;
          delete n.preview;
          delete n.approved_input;
          Object.assign(n,task.steps[n.id-1]);
          board.update(n);
        }
        if (update) inspect();
        controls();
        progress();
      } else {
        graph.nodes.filter(n=>n.state==='running').forEach(board.update);
        progress();
      }
    } catch (e) {
      if (ticket===seq&&!disposed) hint('刷新失败 · '+e.message,true);
    } finally {
      if (ticket===seq) schedule();
    }
  }
  async function post(action,extra={},fork=false) {
    const body={action,...(task&&!fork?{id:task.id,revision:task.revision}:{}),...extra};
    const res=await fetch('/api/tasks',{method:'POST',headers:{'Content-Type':'application/json',
      'X-Requested-With':'ai-panel'},body:JSON.stringify(body)});
    const data=await res.json();
    if (!data.ok) throw Error(data.error||'请求未完成');
    return data;
  }
  async function submit(action,extra) {
    if (busy||disposed) return;
    clearTimeout(timer);
    ++seq;
    busy=true;
    root.inert=true;
    for (const item of root.children) item.inert=false;
    root.setAttribute('aria-busy','true');
    preview.hidden=true;
    previewing=false;
    try {
      if (editable && (action==='save_draft'||action==='preflight') && (dirty||!task||action==='save_draft')) {
        const {nodes,edges,title,project,parallel}=graph;
        const saved=await post('save_draft',{title,project,parallel,edges,nodes:nodes.map(n=>{
          const {key,label,prompt,timeout,gate,review,writes,node,target,instance,x,y}=n;
          return {key,label,prompt,timeout,gate,review,writes,node,target,instance,x,y};
        })},extra?.fork);
        accept(saved.task);
        hint('草稿已保存 · 版本 '+task.revision);
        if (action==='save_draft') return;
      }
      if (action==='preflight') {
        const report=task.workflow?(await post(action)).report:
          {errors:[],warnings:[],layers:flowLayers(graph),transfers:[]};
        if (graph.nodes.some(blocked)) report.errors.push('请先处理待办步骤');
        showReport(report);
        return;
      }
      const result=await post(action,extra);
      accept(result.task);
      if (task.state==='paused'&&!graph.nodes.some(blocked)) hint('已暂停，可预览后继续。已提交的指令仍会执行。');
    } catch (e) {
      hint(e.message,true);
      toast(e.message,true);
    } finally {
      busy=false;
      root.inert=false;
      root.removeAttribute('aria-busy');
      if (previewing) preview.querySelector('button')?.focus();
      schedule();
    }
  }

  if (options.id) {hint('读取工作流…');load(true);}
  else {
    graph=flowTemplate(options.project,options.template);
    editable=dirty=true;
    selected=graph.nodes[0].key;
    render();
    hint(options.template?'请补充需求，为各步骤选择会话并核对代码版本。':'选择步骤配置会话和指令。');
  }
  return {leave,suspend(){hidden=true;clearTimeout(timer);},
    resume(){hidden=false;if (!editable&&!previewing) load(!task,true);},
    destroy(){disposed=true;++seq;clearTimeout(timer);root.replaceChildren();}};
}
