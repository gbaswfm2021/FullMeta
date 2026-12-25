// Stable addresses refer to model objects and generated instances, never
// to the order of panels in the scene. No raw markup is stored in JSON.
export function objectKey(o){
  return [encodeURIComponent(o.id),o._caseIndex??'',o._rowIndex??'',o.caseValue??o._series??''].join(':');
}
const primitives='text,path,polyline,line,circle,ellipse,rect,polygon,image';
const identity=()=>new DOMMatrix();
const matrix=a=>Array.isArray(a)&&a.length===6&&a.every(Number.isFinite)?new DOMMatrix(a):identity();
const array=m=>[m.a,m.b,m.c,m.d,m.e,m.f].map(v=>+v.toFixed(8));
const color=v=>typeof v==='string'&&/^(none|#[\da-f]{3,8}|[a-z]+)$/i.test(v);
function applyObject(el,edit){
  if(edit.hidden)el.setAttribute('display','none');
  if(edit.matrix)el.setAttribute('transform',matrix(edit.matrix).toString()+' '+(el.getAttribute('transform')||''));
  if(typeof edit.text==='string'&&el.localName==='text')el.textContent=edit.text;
  for(const prop of ['stroke','fill'])if(color(edit[prop]))el.setAttribute(prop,edit[prop]);
  for(const prop of ['opacity','stroke-width','font-size'])if(Number.isFinite(edit[prop]))el.setAttribute(prop,edit[prop]);
  if(edit.order>0)el.parentNode.append(el);
  if(edit.order<0)el.parentNode.prepend(el);
}
export function composeGraphics(svg,m){
  const edits=m.page[0].graphicsOverrides||[];
  for(const el of svg.querySelectorAll('[id]')){
    const match=/^ps([PLDXYT])(\d+)(s0a0)?$/.exec(el.id);
    if(!match)continue;
    const [,role,i]=match;
    const o=m[role==='L'?'layers':role==='D'?'decorations':'panels'][i];
    el.dataset.object=role+'/'+objectKey(o);
    el.dataset.role??=({P:'panel',T:'title',L:o.kind,D:o.kind,X:'x-axis',Y:'y-axis'})[role];
    const name=role==='P'?'Panel '+(+i+1)+' · '+(o.title||o.name||o.symbol):role==='L'||role==='D'?o.label||o.name:el.dataset.role;
    el.setAttribute('aria-label',name||el.dataset.role);
    if(role==='P')el.dataset.panel=o.symbol;
  }
  const byKey=new Map(),counts=new Map();
  for(const el of svg.querySelectorAll(primitives)){
    if(el.closest('defs,clipPath'))continue;
    const owner=el.closest('[data-object]');
    if(!owner)continue;
    const prefix=owner.dataset.object+'/'+el.localName;
    const n=counts.get(prefix)||0;
    counts.set(prefix,n+1);
    const key=owner===el?owner.dataset.object:prefix+'/'+(el.dataset.part??n);
    el.dataset.graphic=key;
    byKey.set(key,el);
  }
  // Copies share their source geometry, but have independent overrides.
  for(const edit of edits){
    if(!edit.source||byKey.has(edit.key))continue;
    const src=byKey.get(edit.source);
    if(!src)continue;
    const copy=src.cloneNode(true);
    copy.removeAttribute('id');
    copy.removeAttribute('data-object');
    copy.dataset.graphic=edit.key;
    src.parentNode.append(copy);
    byKey.set(edit.key,copy);
  }
  let missing=0;
  for(const edit of edits){
    const el=byKey.get(edit.key);
    if(el)applyObject(el,edit);else missing++;
  }
  if(missing)svg.dataset.unmatched=missing;
}

// The SVG itself is the hit-test surface. Store transforms in the local
// parent space, even when a selection spans multiple translated legends.
export function graphicsEditor({commit,getModel,editor,button,field,gen,note,message}){
  let selected=new Set(),svg,objects;
  const edits=()=>getModel().page[0].graphicsOverrides||[];
  const existing=k=>edits().find(o=>o.key===k)||{key:k};
  const keys=()=>[...selected].filter(k=>objects.has(k));
  function change(fn){
    const next=structuredClone(getModel());
    const pg=next.page[0],map=new Map((pg.graphicsOverrides||[]).map(o=>[o.key,o]));
    fn(map);
    if(map.size)pg.graphicsOverrides=[...map.values()];else delete pg.graphicsOverrides;
    commit(next);
  }
  function update(fn){
    const ids=keys();
    if(ids.length)change(map=>ids.forEach(k=>{
      const o=map.get(k)||{key:k};
      fn(o,objects.get(k));
      map.set(k,o);
    }));
  }
  function bounds(el){
    const b=el.getBoundingClientRect(),inv=DOMMatrix.fromMatrix(svg.getScreenCTM()).inverse();
    const a=inv.transformPoint({x:b.left,y:b.top}),c=inv.transformPoint({x:b.right,y:b.bottom});
    return {x:a.x,y:a.y,w:c.x-a.x,h:c.y-a.y};
  }
  function paint(){
    svg.querySelectorAll('[data-selection]').forEach(el=>el.remove());
    for(const k of keys()){
      const b=bounds(objects.get(k));
      const rect=document.createElementNS(svg.namespaceURI,'rect');
      for(const [a,v] of Object.entries({'data-selection':'',x:b.x-1,y:b.y-1,width:b.w+2,height:b.h+2,fill:'none',stroke:'#057ced','stroke-width':.8,'stroke-dasharray':'3 2','pointer-events':'none'}))rect.setAttribute(a,v);
      svg.append(rect);
    }
  }
  function local(el,op){
    const parent=DOMMatrix.fromMatrix(svg.getScreenCTM()).inverse().multiply(el.parentNode.getScreenCTM());
    return parent.inverse().multiply(op).multiply(parent);
  }
  function transform(op){
    update((o,el)=>o.matrix=array(local(el,op).multiply(matrix(o.matrix))));
  }
  function arrange(mode){
    const items=keys().map(k=>({k,...bounds(objects.get(k))}));
    const axis=mode.endsWith('Y')?'y':'x',size=axis==='x'?'w':'h';
    items.sort((a,b)=>a[axis]-b[axis]);
    const first=items[0][axis],last=items.at(-1);
    const gap=(last[axis]+last[size]-first-items.reduce((s,a)=>s+a[size],0))/(items.length-1);
    let next=first;
    const moves=new Map();
    for(const item of items){
      const delta=next-item[axis];
      moves.set(item.k,identity().translate(axis==='x'?delta:0,axis==='y'?delta:0));
      if(mode.startsWith('Space'))next+=item[size]+gap;
    }
    update((o,el)=>o.matrix=array(local(el,moves.get(o.key)).multiply(matrix(o.matrix))));
  }
  function render(){
    if(!svg)return;
    paint();
    editor.replaceChildren();
    const ids=keys(),el=objects.get(ids[0]);
    note.textContent='Click an object to edit it. Drag to move. Shift-click to select several. Arrow keys nudge by one point.';
    const actions=gen('div',{className:'psactions'});
    editor.append(actions);
    const action=(name,fn)=>actions.append(button(name,fn));
    if(edits().length)action('Reset all graphics',()=>change(map=>{map.clear();selected.clear()}));
    if(!el){editor.append(gen('p',{textContent:'Select a text label, shape, curve or image in the figure.'}));return}
    const inputs={};
    function input(name,prop,value,type='text'){
      const e=gen('input',{type,value,step:'any'});
      inputs[prop]=e;
      editor.append(field(name,e));
      return e;
    }
    if(ids.length===1&&el.localName==='text')input('Text','text',el.textContent);
    if(ids.every(k=>objects.get(k).localName==='text'))input('Font size','font-size',el.getAttribute('font-size')||'','number');
    for(const [name,prop] of [['Fill','fill'],['Stroke','stroke'],['Stroke width','stroke-width'],['Opacity','opacity']]){
      input(name,prop,ids.length===1?el.getAttribute(prop)||'':'',prop==='opacity'||prop==='stroke-width'?'number':'text');
    }
    input('Move X (pt)','dx',0,'number');input('Move Y (pt)','dy',0,'number');
    input('Rotation (°)','angle',0,'number');input('Scale X','sx',1,'number');input('Scale Y','sy',1,'number');
    function apply(){
      const props={};
      for(const [k,e] of Object.entries(inputs)){
        if(e.value===e.defaultValue||!e.value&&k!=='text')continue;
        if(['fill','stroke'].includes(k)&&!color(e.value))return message('Enter a hex colour, colour name or none.');
        if(['stroke-width','font-size','opacity'].includes(k)&&(+e.value<0||k==='opacity'&&+e.value>1))return message('Check size and opacity.');
        if(!['dx','dy','angle','sx','sy'].includes(k))props[k]=e.type==='number'?+e.value:e.value;
      }
      const {dx,dy,angle,sx,sy}=inputs;
      if(!+sx.value||!+sy.value)return message('Scale cannot be zero.');
      const boxes=ids.map(k=>bounds(objects.get(k)));
      const cx=(Math.min(...boxes.map(b=>b.x))+Math.max(...boxes.map(b=>b.x+b.w)))/2;
      const cy=(Math.min(...boxes.map(b=>b.y))+Math.max(...boxes.map(b=>b.y+b.h)))/2;
      const op=identity().translate(+dx.value,+dy.value).translate(cx,cy).rotate(+angle.value).scale(+sx.value,+sy.value).translate(-cx,-cy);
      update((o,node)=>{
        Object.assign(o,props);
        if(!op.isIdentity)o.matrix=array(local(node,op).multiply(matrix(o.matrix)));
      });
    }
    for(const e of Object.values(inputs))e.defaultValue=e.value;
    action('Apply graphics',apply);
    if(ids.length===1){
      for(const [name,selector] of [['Select layer','g[data-object]'],['Select panel','g[data-role="panel"]']]){
        const group=el.closest(selector);
        if(group&&group.querySelectorAll('[data-graphic]').length>1&&!(name==='Select layer'&&group.dataset.role==='panel')){
          action(name,()=>{selected=new Set([...group.querySelectorAll('[data-graphic]:not([display=none])')].map(n=>n.dataset.graphic));render()});
        }
      }
    }
    action('Reset selection',()=>change(map=>ids.forEach(k=>map.delete(k))));
    action('Duplicate',()=>change(map=>{
      selected=new Set(ids.map(k=>{
        const o=existing(k),key='copy/'+crypto.randomUUID();
        map.set(key,{...o,key,source:o.source||k,group:undefined,matrix:array(identity().translate(5,5).multiply(matrix(o.matrix)))});
        return key;
      }));
    }));
    action('Delete',()=>update(o=>{o.hidden=true;selected.delete(o.key)}));
    action('To front',()=>update(o=>o.order=1));
    action('To back',()=>update(o=>o.order=-1));
    if(ids.length>1){
      action('Group',()=>{const group=crypto.randomUUID();update(o=>o.group=group)});
      action('Ungroup',()=>update(o=>delete o.group));
      for(const mode of ['Align X','Align Y','Space X','Space Y'])action(mode,()=>arrange(mode));
    }
    actions.prepend(gen('strong',{textContent:ids.length===1?el.localName:ids.length+' objects'}));
  }
  function mount(element){
    svg=element;
    objects=new Map([...svg.querySelectorAll('[data-graphic]')].map(el=>[el.dataset.graphic,el]));
    svg.style.touchAction='none';
    svg.onpointerdown=e=>{
      if(e.button)return;
      const target=e.target.closest('[data-graphic]');
      if(!target){selected.clear();render();return}
      e.preventDefault();
      const k=target.dataset.graphic,group=existing(k).group;
      if(!e.shiftKey&&!selected.has(k))selected.clear();
      const remove=e.shiftKey&&selected.has(k);
      for(const id of group?edits().filter(o=>o.group===group).map(o=>o.key):[k]){
        if(remove)selected.delete(id);else selected.add(id);
      }
      render();
      if(remove)return;
      const inv=DOMMatrix.fromMatrix(svg.getScreenCTM()).inverse();
      const start=inv.transformPoint({x:e.clientX,y:e.clientY});
      const old=keys().map(id=>objects.get(id)).map(el=>[el,el.getAttribute('transform')||'']);
      let op;
      if(e.isTrusted)svg.setPointerCapture(e.pointerId);
      svg.onpointermove=q=>{
        const pt=inv.transformPoint({x:q.clientX,y:q.clientY});
        op=identity().translate(pt.x-start.x,pt.y-start.y);
        for(const [el,t] of old)el.setAttribute('transform',local(el,op).toString()+' '+t);
        paint();
      };
      svg.onpointerup=svg.onpointercancel=q=>{
        svg.onpointermove=svg.onpointerup=svg.onpointercancel=null;
        for(const [el,t] of old)el.setAttribute('transform',t);
        if(op&&q.type==='pointerup'&&Math.hypot(op.e,op.f)>.1)transform(op);
        else paint();
      };
    };
    svg.ondblclick=()=>editor.querySelector('[aria-label="Text"]')?.select();
    render();
  }
  function key(e){
    if(e.target.closest('input,select,textarea'))return;
    if(e.key==='Escape'){selected.clear();render()}
    if(e.key.startsWith('Arrow')&&keys().length){
      e.preventDefault();
      const d=e.shiftKey?10:1;
      transform(identity().translate(d*((e.key==='ArrowRight')-(e.key==='ArrowLeft')),d*((e.key==='ArrowDown')-(e.key==='ArrowUp'))));
    }
  }
  return {mount,key,render,clear(){svg=null;selected.clear()}};
}
