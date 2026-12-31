// Layout is a view of the DAG. Only stable keys participate in dependencies.
function flowLayers(graph) {
  const pending=new Set(graph.nodes.map(n=>n.key)), layers=[];
  while (pending.size) {
    const level=[...pending].filter(k=>!graph.edges.some(e=>e.to===k&&pending.has(e.from))).sort();
    if (!level.length) return null;
    layers.push(level);
    level.forEach(k=>pending.delete(k));
  }
  return layers;
}

function flowBoard(view, graph, config) {
  const {list, selected, link, pick, move, connect, editable, labels}=config;
  const layers=flowLayers(graph), nodes=new Map(graph.nodes.map(s=>[s.key,s]));
  const width=190, height=134, gap=236, pitch=164;
  const maxRows=Math.max(...layers.map(a=>a.length));
  const pos=new Map(), cards=new Map();
  let w=0,h=0,scale=1;
  const top=view.scrollTop, left=view.scrollLeft;
  view.replaceChildren();
  view.classList.toggle('is-list',list);
  const area=uxAdd(view,'div','','wf-area');
  const plane=uxAdd(area,'div','','wf-plane');
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  if (!list) plane.append(svg);

  function lines() {
    w=h=0;
    for (const {x,y} of pos.values()) {
      w=Math.max(w,x+width+36);
      h=Math.max(h,y+height+36);
    }
    area.style.width=w*scale+'px';
    area.style.height=h*scale+'px';
    plane.style.width=w+'px';
    plane.style.height=h+'px';
    plane.style.transform='scale('+scale+')';
    svg.setAttribute('width',w);
    svg.setAttribute('height',h);
    svg.innerHTML='<defs><marker id="wf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill="var(--accent)"/></marker></defs>';
    for (const edge of graph.edges) {
      const a=pos.get(edge.from), b=pos.get(edge.to);
      const x=a.x+width, y=a.y+height/2, X=b.x-5, Y=b.y+height/2;
      const mid=Math.max(24,Math.abs(X-x)*.45);
      const path=document.createElementNS(svg.namespaceURI,'path');
      path.setAttribute('d',`M${x} ${y} C${x+mid} ${y} ${X-mid} ${Y} ${X} ${Y}`);
      path.setAttribute('marker-end','url(#wf-arrow)');
      path.classList.toggle('shared',edge.share!=='none');
      path.classList.toggle('lit',[edge.from,edge.to].includes(selected));
      svg.append(path);
    }
  }

  function drag(handle,card,key) {
    handle.onpointerdown=e=>{
      if (e.button!==0) return;
      const origin=pos.get(key);
      handle.setPointerCapture(e.pointerId);
      const bound=v=>Math.max(0,Math.min(16000,Math.round(v)));
      handle.onpointermove=ev=>{
        const x=bound(origin.x+(ev.clientX-e.clientX)/scale);
        const y=bound(origin.y+(ev.clientY-e.clientY)/scale);
        pos.set(key,{x,y});
        card.style.left=x+'px';
        card.style.top=y+'px';
        lines();
      };
      handle.onlostpointercapture=()=>{
        handle.onpointermove=null;
        if (origin!==pos.get(key)) move(key,pos.get(key));
      };
    };
  }

  layers.forEach((level,i)=>{
    const row=list?uxAdd(plane,'section'):plane;
    if (list) uxAdd(row,'strong',`阶段 ${i+1}`+(level.length>1?' · '+level.length+' 步可并行':''),'wf-kicker');
    level.forEach((key,j)=>{
      const step=nodes.get(key);
      const card=uxAdd(row,'div','','wf-card');
      card.dataset.key=key;
      card.classList.toggle('selected',selected===key);
      card.classList.toggle('linking',key===link);
      const hit=uxBtn(card,'',()=>pick(key),'wf-select');
      hit.setAttribute('aria-pressed',String(selected===key));
      const state=uxAdd(hit,'span','','wf-state');
      const title=uxAdd(hit,'strong');
      const target=uxAdd(hit,'span');
      const info=uxAdd(hit,'span');
      cards.set(key,{card,state,title,target,info});
      if (list) return;
      const x=step.x??(32+i*gap), y=step.y??(32+j*pitch+(maxRows-level.length)*pitch/2);
      pos.set(key,{x,y});
      Object.assign(card.style,{left:x+'px',top:y+'px',width:width+'px',height:height+'px'});
      if (editable) {
        const grip=uxAdd(card,'span','⠿','wf-grip');
        grip.title='拖动调整位置';
        drag(grip,card,key);
        const outlet=uxBtn(card,link===key?'×':'+',()=>connect(key),'wf-out');
        outlet.title='从「'+step.label+'」连线到另一步';
        outlet.setAttribute('aria-label',outlet.title);
      }
    });
  });

  function update(s) {
    const {card,state,title,target,info}=cards.get(s.key);
    const last=s.runs?.[s.runs.length-1];
    const duration=last?.start?Math.max(0,Math.round((last.end||Date.now()/1000)-last.start))+'s':'';
    const status=editable?'draft':s.state;
    card.dataset.state=status;
    state.textContent=(status==='done'?'✓ ':status==='running'?'◉ ':config.blocked(s)?'! ':'○ ')+
      (editable?(s.target?'已绑定':'待配置'):labels[status])+' '+duration;
    title.textContent=s.label||'未命名步骤';
    target.textContent=s.target?[s.node,s.session||s.target,s.tool].filter(Boolean).join(' · '):'未选择 AI 会话';
    const deps=graph.edges.filter(e=>e.to===s.key);
    const waiting=deps.map(e=>nodes.get(e.from)).filter(p=>p.state!=='done');
    info.textContent=(!editable && s.state==='pending' && waiting.length)?
      '等待 '+waiting.map(p=>p.label).join('、'):
      (!editable&&s.reason)||[s.gate?'需批准':'',s.review?'需核对':'',s.writes?'写入':'',
        deps.length?'前置 '+deps.length:'起点'].filter(Boolean).join(' · ');
    for (const field of [title,target,info]) field.title=field.textContent;
  }
  graph.nodes.forEach(update);
  function zoom(value) {
    if (list) return 1;
    scale=value==='fit'?Math.min(1,(view.clientWidth-6)/w,(view.clientHeight-6)/h):Math.max(.12,Math.min(2,value));
    lines();
    if (value==='fit') view.scrollTo(0,0);
    return scale;
  }
  zoom(config.scale);
  view.scrollTo(left,top);
  return {update,zoom,focus(key) {
    cards.get(key)?.card.scrollIntoView({block:'nearest',inline:'nearest'});
  }};
}
