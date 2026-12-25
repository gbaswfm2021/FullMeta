// SVG diagram for directed graphs. Nodes have id, label, optional subtitle,
// color, fill and inside. Edges have from, to, optional weight, color and dash.
// The caller owns semantics and receives its original objects on activation.
const NS='http://www.w3.org/2000/svg';
let instance=0;
function draw(parent,tag,attrs={},text){
  const el=document.createElementNS(NS,tag);
  for(const [name,value] of Object.entries(attrs))el.setAttribute(name,String(value));
  if(text!==undefined)el.textContent=text;
  parent.append(el);return el;
}
// Keep immediate children together. Consumers sit above the folder, providers below.
function folderLayout(model){
  const {nodes,edges,by}=model;
  const incoming=new Set(),outgoing=new Set(),internal=new Set();
  for(const e of edges){
    const a=by.get(e.a),b=by.get(e.b);
    if(a.inside&&b.inside)internal.add(b);
    if(a.inside&&!b.inside)outgoing.add(b);
    if(!a.inside&&b.inside)incoming.add(a);
  }
  const cols=Math.max(4,Math.ceil(Math.sqrt(nodes.length*1.45))),dx=206,dy=126;
  const width=cols*dx+64,rows=[];
  const neighbors=new Map(nodes.map(n=>[n,[]]));
  for(const e of edges){
    const a=by.get(e.a),b=by.get(e.b);
    neighbors.get(a).push(b);neighbors.get(b).push(a);
  }
  function place(items){
    while(items.length)rows.push(items.splice(0,cols));
  }
  const outside=nodes.filter(n=>!n.inside);
  place(outside.filter(n=>!outgoing.has(n)).sort((a,b)=>incoming.has(a)-incoming.has(b)));
  const first=rows.length;
  const children=nodes.filter(n=>n.inside);
  if(children.length&&children.every(n=>Number.isInteger(n.level))){
    // Keep the same arrow direction as folder diagrams, with providers below.
    const levels=new Map();
    for(const n of children){
      if(!levels.has(n.level))levels.set(n.level,[]);
      levels.get(n.level).push(n);
    }
    for(const level of [...levels.keys()].sort((a,b)=>b-a))place(levels.get(level));
  }else{
    place(children.filter(n=>!internal.has(n)));
    place(children.filter(n=>internal.has(n)));
  }
  if(!children.length)rows.push([]);
  const end=rows.length;
  place(outside.filter(n=>outgoing.has(n)));
  // Order each row by its neighbors, using free slots for disconnected files.
  const column=(row,j)=>Math.floor((cols-row.length)/2)+j;
  rows.forEach(row=>row.forEach((n,j)=>n.col=column(row,j)));
  for(let pass=0;pass<4;pass++)for(const row of rows){
    for(const n of row){
      const links=neighbors.get(n);
      n.center=links.length?links.reduce((v,m)=>v+m.col,0)/links.length:n.col;
    }
    row.sort((a,b)=>a.center-b.center);
    row.forEach((n,j)=>n.col=column(row,j));
  }
  rows.forEach((row,i)=>row.forEach((n,j)=>{
    n.x=32+(n.col+.5)*dx;
    n.y=82+i*dy;n.row=i;n.ports=[[],[]];
  }));
  model.frame={x:24,y:first*dy+10,width:width-48,height:(end-first)*dy+6};
  for(const e of edges){
    const a=by.get(e.a),b=by.get(e.b);
    e.down=b.row>a.row||b.row===a.row&&b.x>a.x;
    a.ports[+e.down].push(e);
    b.ports[b.row===a.row?+e.down:+!e.down].push(e);
  }
  for(const n of nodes)for(const group of n.ports){
    const other=e=>by.get(e.a===n.path?e.b:e.a);
    group.sort((a,b)=>other(a).x-other(b).x);
    group.forEach((e,i)=>{e[e.a===n.path?'start':'end']=n.x+126*((i+1)/(group.length+1)-.5)});
  }
  // Reserve separate tracks for overlapping segments in each gap.
  const tracks=new Map();
  function track(key,x,y){
    if(!tracks.has(key))tracks.set(key,[]);
    const lanes=tracks.get(key),lo=Math.min(x,y),hi=Math.max(x,y);
    let slot=lanes.findIndex(ranges=>ranges.every(([l,h])=>hi+5<l||lo>h+5));
    if(slot<0)slot=lanes.length;
    (lanes[slot]??=[]).push([lo,hi]);
    return (slot%2?-1:1)*Math.min(18,Math.ceil(slot/2)*4);
  }
  edges.forEach(e=>{
    const a=by.get(e.a),b=by.get(e.b),d=e.down?1:-1,same=a.row===b.row;
    const x=e.start,y=e.end,sy=a.y+d*26,ty=b.y+(same?d:-d)*29;
    if(a===b){e.path='M'+(a.x+78)+' '+(a.y+12)+'h16 v-24 h-15';return}
    const long=Math.abs(a.row-b.row)>1;
    const gutter=a.x+(a.x<b.x?1:-1)*dx/2;
    const lane=long?gutter+track('v'+gutter,sy,ty):y;
    const m=a.y+d*60+track(a.row+d/2,x,lane);
    e.path='M'+x+' '+sy+' V'+m;
    if(long){
      const t=b.y-d*60+track(b.row-d/2,lane,y);
      e.path+=' H'+lane+' V'+t;
    }
    e.path+=' H'+y+' V'+ty;
  });
  return [width,rows.length*dy+38];
}


export function mountDiagram(stage,{label='Diagram',filename='diagram',onClear=()=>{},onNode=()=>{},onEdge=()=>{},onContext}={}){
  const prefix='diagram-'+(++instance)+'-';
  stage.classList.add('archStage');
  stage.replaceChildren();
  const style=document.createElement('style');
  style.textContent=`
    .archStage .archZoom{display:flex;align-items:center;flex-wrap:wrap}
    .archStage .archZoom button{font-size:12px;padding:6px 9px;color:#ace3f7;cursor:pointer}
    .archZoom{position:absolute;right:9px;bottom:8px;gap:5px}
    .archStage{position:relative;flex:1;min-height:110px;border-radius:12px;border:1px solid #263c51;background:#0c1521}
    .archStage svg{position:absolute;inset:0;cursor:grab;pointer-events:auto;touch-action:none;user-select:none}
    .archStage svg:active{cursor:grabbing}
    .archStage [data-action]{cursor:pointer;outline:none}
    .archStage [data-action]:is(:hover,:focus-visible){opacity:1}
    .archStage [data-action]:is(:hover,:focus-visible) rect{stroke:white;stroke-width:2}
    .archStage [data-link]:is(:hover,:focus-visible) path:first-of-type{stroke-width:3.5}
    .archStage [data-link][data-hover]:hover path:first-of-type{
      stroke:var(--hover-stroke);marker-end:var(--hover-arrow);opacity:1!important;stroke-width:4
    }
  `;
  stage.append(style);
  const svg=draw(stage,'svg',{role:'group','aria-label':label,'font-family':'system-ui, sans-serif',width:'100%',height:'100%'});
  let dimensions,drag;
  function add(parent,tag,text,fn){
    const el=document.createElement(tag);el.textContent=text;
    if(fn){el.type='button';el.onclick=fn}
    parent.append(el);return el;
  }
  const controls=add(stage,'div','');controls.className='archZoom';
  const zoomButton=(label,fn,title)=>{const b=add(controls,'button',label,fn);b.title=title;b.setAttribute('aria-label',title)};
  zoomButton('−',()=>zoom(1.22),'Zoom out');zoomButton('+',()=>zoom(1/1.22),'Zoom in');
  zoomButton('Fit',fit,'Fit diagram');
  let box;
  function update(){
    svg.setAttribute('viewBox',box.join(' '));
  }
  function fit(){box=[0,0,...dimensions];update()}
  function position(x,y){return new DOMPoint(x,y).matrixTransform(svg.getScreenCTM().inverse())}
  function zoom(scale,point){
    if(!box)return;
    const [x,y,w,h]=box;
    const {x:cx,y:cy}=point||{x:x+w/2,y:y+h/2};
    scale=Math.min(dimensions[0]*3/w,Math.max(dimensions[0]/24/w,scale));
    box=[cx+(x-cx)*scale,cy+(y-cy)*scale,w*scale,h*scale];update();
  }
  svg.onwheel=e=>{e.preventDefault();zoom(e.deltaY>0?1.15:1/1.15,position(e.clientX,e.clientY))};
  svg.onpointerdown=e=>{
    if(e.button!==0||e.target.closest('[data-action]'))return;
    drag={p:position(e.clientX,e.clientY),x:e.clientX,y:e.clientY};
    svg.setPointerCapture(e.pointerId);
  };
  svg.onpointermove=e=>{
    if(!drag)return;
    const p=position(e.clientX,e.clientY);
    box[0]+=drag.p.x-p.x;box[1]+=drag.p.y-p.y;update();
  };
  svg.onpointerup=e=>{
    if(drag&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4)onClear();
    drag=null;
  };
  svg.onpointercancel=()=>{drag=null};
  function download(){
    const copy=svg.cloneNode(true);
    copy.setAttribute('width',dimensions[0]);copy.setAttribute('height',dimensions[1]);
    copy.setAttribute('viewBox',[0,0,...dimensions].join(' '));
    copy.querySelectorAll('[opacity]').forEach(n=>n.removeAttribute('opacity'));
    copy.querySelectorAll('[data-hit]').forEach(n=>n.remove());
    const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)],{type:'image/svg+xml'}));
    const a=document.createElement('a');a.download=filename+'.svg';a.href=url;a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function action(g,label,handler){
    g.setAttribute('tabindex','0');g.setAttribute('role','button');g.setAttribute('aria-label',label);
    g.dataset.action='true';g.onclick=handler;
    g.onkeydown=e=>{
      if(['Enter',' '].includes(e.key)){e.preventDefault();handler()}
    };

  }

  function render({nodes:input,edges:links,frame,empty='No nodes'}){
    const nodes=input.map(n=>({...n,path:n.id}));
    const by=new Map(nodes.map(n=>[n.id,n]));
    const edges=links.map(e=>({...e,a:e.from,b:e.to}));
    if(by.size!==nodes.length||edges.some(e=>!by.has(e.a)||!by.has(e.b)))throw Error('Diagram requires unique nodes and known endpoints.');
    const graph={nodes,edges,by};
    if(!frame)for(const node of nodes)node.inside=true;
    dimensions=frame||nodes.length?folderLayout(graph):[440,124];
    fit();svg.replaceChildren();
    draw(svg,'rect',{width:dimensions[0],height:dimensions[1],fill:'#0c1521',rx:12});
    if(frame){
      const r=graph.frame;
      draw(svg,'rect',{...r,rx:14,stroke:'#cb9d47',fill:'#29241f','data-folder':frame.id});
      if(frame.title)draw(svg,'text',{x:r.x+14,y:r.y+20,fill:'#ffda8d','font-size':14,'font-weight':600},frame.title);
    }
    if(frame?!nodes.some(n=>n.inside):!nodes.length)draw(svg,'text',{x:38,y:(graph.frame?.y||0)+64,fill:'#b9cfe7'},empty);
    const defs=draw(svg,'defs'),markers=new Map();
    function arrow(color){
      if(!markers.has(color)){
        const id=prefix+markers.size;markers.set(color,id);
        const m=draw(defs,'marker',{id,viewBox:'0 0 10 10',markerWidth:10,markerHeight:10,markerUnits:'userSpaceOnUse',refX:9,refY:5,orient:'auto'});
        draw(m,'path',{d:'M0 0 L10 5 L0 10 Z',fill:color});
      }
      return 'url(#'+markers.get(color)+')';
    }
    for(const [i,e] of edges.entries()){
      const color=e.color||'#76baff',d=e.path;
      const g=e.g=draw(svg,'g',{'data-link':e.type||'link'});
      if(e.hoverColor){
        g.dataset.hover='true';
        g.style.setProperty('--hover-stroke',e.hoverColor);
        g.style.setProperty('--hover-arrow',arrow(e.hoverColor));
      }
      const title=e.title||e.a+' → '+e.b;
      draw(g,'title',{},title);
      e.line=draw(g,'path',{d,fill:'none',stroke:color,'stroke-width':1.8,'stroke-linecap':'round','stroke-dasharray':e.dash||'none','marker-end':arrow(color)});
      draw(g,'path',{d,fill:'none',stroke:'transparent','stroke-width':13,'data-hit':1});
      if(e.weight!=null)e.line.style.opacity=Math.min(1,.40+.07*Math.log2(1+Math.max(0,e.weight)));
      const opacity=e.line.style.opacity;
      e.highlight=active=>{
        const stroke=active&&e.highlightColor||color;
        e.line.setAttribute('stroke',stroke);
        e.line.setAttribute('marker-end',arrow(stroke));
        e.line.style.opacity=active?'1':opacity;
      };
      action(g,title,()=>onEdge(links[i]));
    }
    for(const [i,n] of nodes.entries()){
      const g=n.g=draw(svg,'g',{transform:'translate('+n.x+' '+n.y+')','data-node':n.id});
      const title=n.label||n.id,sub=n.subtitle,display=n.display||title;
      draw(g,'title',{},n.tooltip||title);
      n.rect=draw(g,'rect',{x:-79,y:-26,width:158,height:52,rx:9,fill:n.fill||'#10323e',stroke:n.color||'#53d7cd'});
      const text=draw(g,'text',{x:0,y:sub?-3:0,'dominant-baseline':sub?'auto':'central',fill:'#f2f7ff','text-anchor':'middle','font-size':14,'font-weight':620},display.length>26?display.slice(0,15)+'…'+display.slice(-9):display);
      if(text.getComputedTextLength()>143){text.setAttribute('textLength',143);text.setAttribute('lengthAdjust','spacingAndGlyphs')}
      if(sub)draw(g,'text',{x:0,y:15,fill:n.color||'#53d7cd','text-anchor':'middle','font-size':11},sub.length>22?sub.slice(0,21)+'…':sub);

      action(g,title,()=>onNode(input[i]));
      if(onContext)g.oncontextmenu=ev=>onContext(input[i],ev);
    }
    return graph;
  }
  return {render,download,box:()=>box.slice(),restore(value){box=value.slice();update()},
    center(x,y){box[0]=x-box[2]/2;box[1]=y-box[3]/2;update()},
    dispose(){stage.replaceChildren();stage.classList.remove('archStage')}};
}
