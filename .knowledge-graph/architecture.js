import {functionLabel} from './implementation.js';
// The diagram is a projection of the shared index. No continuous simulation.
import {mountDiagram} from '@fullmeta/graphics/diagram/widget.js';
const leaf=p=>p.split('/').pop(), stem=p=>leaf(p).replace(/\.(?:module|method|task)$/i,'');
const short=(text,n)=>text.length>n?text.slice(0,n-1)+'…':text;
const folderKinds={
  pins:['Pins','#9daec2','4 4'],crossing:['Folder links','#f8c576',''],cycle:['Circular','#ff737e','']
};
// One projection for the overview, one selected component or one directed link.
// Only expand the selected endpoints. Keep the original file pairs for drill-down.
function declarationView(data,flags,focus,target){
  const {components,levels,cycles}=data.overview;
  const groups=new Map(components.map(n=>[n.path,n]));
  const owners=new Map(components.flatMap(n=>n.members.map(p=>[p,n.path])));
  const original=new Map(data.nodes.map(n=>[n.path,n]));
  const owner=p=>owners.get(p)||p;
  const expand=p=>focus&&(p===focus||p===target);
  const id=p=>expand(owner(p))?p:owner(p);
  const key=(a,b)=>JSON.stringify([a,b]);
  const loops=new Map(cycles.map(([a,b,path])=>[key(a,b),path]));
  const visible=new Set(),arrows=new Map();
  if(!focus){
    for(const n of data.nodes)if(n.inside)visible.add(owner(n.path));
  }else if(!target){
    for(const path of groups.get(focus)?.members||[])visible.add(path);
  }
  for(const [src,dst,type,cycle,,sites] of data.edges){
    const left=owner(src),right=owner(dst);
    if(!flags[type])continue;
    if(target?(left!==focus||right!==target):focus&&left!==focus&&right!==focus)continue;
    // A component can also consume another component directly. Only show
    // its own document when inspecting that link or an explicit registration.
    if(!target&&groups.has(focus)&&src===focus&&right!==focus)continue;
    const a=id(src),b=id(dst);
    if(a===b)continue;
    const loop=type==='crossing'?(left===right?cycle:loops.get(key(left,right))||[]):[];
    if(loop.length&&!flags.cycle)continue;
    visible.add(a);visible.add(b);
    const k=key(a,b);
    if(!arrows.has(k))arrows.set(k,{a,b,type,cycle:loop,proof:new Map()});
    const edge=arrows.get(k);
    if(type==='crossing'){edge.type=type;edge.cycle=loop}
    for(const [s,t,note] of sites){
      const pair=key(s,t);
      if(!edge.proof.has(pair))edge.proof.set(pair,[s,t,new Set()]);
      edge.proof.get(pair)[2].add(note);
    }
  }
  // Keep both endpoints at component resolution. Merge coincident arrows.
  if(!focus && flags.boundary)for(const [a,b,pairs] of data.boundaryLinks||[]){
    const k=key(a,b);
    for(const path of [a,b]){
      visible.add(path);
      if(!groups.has(path)&&!original.has(path))original.set(path,{path,title:stem(path),external:true});
    }
    if(!arrows.has(k))arrows.set(k,{a,b,type:'crossing',cycle:[],proof:new Map()});
    const edge=arrows.get(k);
    edge.boundary=pairs.map(([s,t])=>[s,t,'Direct import outside public entries']);
    for(const [s,t,note] of edge.boundary){
      const pair=key(s,t);
      if(!edge.proof.has(pair))edge.proof.set(pair,[s,t,new Set()]);
      edge.proof.get(pair)[2].add(note);
    }
  }
  const nodes=[...visible].sort().map(path=>{
    const originalNode=original.get(path);
    const n=(!expand(path)&&groups.get(path))||originalNode||groups.get(path);
    const inside=focus?!!expand(owner(path)):n.inside;
    const level=focus?originalNode?.level:levels[path];
    const document=expand(path)&&groups.has(path);
    return {...n,title:document?leaf(path):n.title,inside,external:!inside,level:inside?level:undefined};
  });
  const edges=[...arrows.values()].map(({a,b,type,cycle,proof,boundary})=>{
    const sites=[...proof.values()].map(([s,t,notes])=>[s,t,[...notes].join(' + ')]);
    return {a,b,type,cycle,boundary,count:sites.length,sites,notes:[...new Set(sites.map(s=>s[2]))],calls:[]};
  });
  return {nodes,edges,by:new Map(nodes.map(n=>[n.path,n]))};
}

function view(data,state){
  if(data.overview)return declarationView(data,state.flags);
  const edges=data.edges.map(([a,b,type,cycle,count,sites])=>({a,b,type,cycle,count,sites})).filter(e=>
    state.flags[e.type]&&(!e.cycle.length||state.flags.cycle));
  const shown=new Set(edges.flatMap(e=>[e.a,e.b]));
  const nodes=data.nodes.filter(n=>n.inside||shown.has(n.path));
  return {nodes,edges,by:new Map(nodes.map(n=>[n.path,n]))};
}

// Capture only the displayed neighbors, without layout objects or SVG references.
function neighborhood(model,focus){
  const neighbors=new Map(),links=[];
  for(const e of model.edges){
    if(e.a!==focus&&e.b!==focus||e.a===e.b)continue;
    const out=e.a===focus,path=out?e.b:e.a,n=model.by.get(path);
    const {title,folder,source,kind,resource,sub,external,inside}=n;
    neighbors.set(path,{path,title,folder,source,kind,resource,sub,external,inside});
    links.push({path,out,type:e.type,cycle:e.cycle});
  }
  return {neighbors:[...neighbors.values()],links,internal:false};
}

// Expand one box only. The parent supplies both endpoints and directions.
// A file-level reference without a known call must never imply a function call.
function magnify(data,context){
  const children=new Map(data.nodes.filter(n=>n.inside).map(n=>[n.path,n]));
  const outside=new Map(),links=new Map(),used=new Set(),arrows=new Map();
  const key=(out,path)=>JSON.stringify([out,path]);
  for(const n of context.neighbors){
    const sub=n.sub??(n.inside||n.folder?'':(n.external?'↗ ':'')+(n.path.split('/').at(-2)||'Root'));
    outside.set(n.path,{...n,inside:false,sub});
    if(n.resource)outside.set(n.resource,outside.get(n.path));
  }
  for(const l of context.links)links.set(key(l.out,l.path),l);
  function connect(a,b,notes,sites,calls,type='crossing',cycle=[]){
    const id=JSON.stringify([a,b]);
    if(!arrows.has(id))arrows.set(id,{a,b,type,cycle,notes:[],sites:[],calls:[]});
    const edge=arrows.get(id);
    edge.notes.push(...notes);edge.sites.push(...sites);edge.calls.push(...calls);
    used.add(a);used.add(b);
  }
  function resolve(p,out){
    for(let path=p;path;){
      const n=outside.get(path);
      if(n&&links.has(key(out,n.path)))return n.path;
      const slash=path.lastIndexOf('/');
      if(slash<0)break;
      path=path.slice(0,slash);
    }
  }
  function record(a,b,src,dst,notes,sites,calls,type,cycle){
    const out=children.has(a);
    if(out&&children.has(b)){
      if(context.internal)connect(a,b,notes,sites,calls,type,cycle);
      return;
    }
    if(!out&&!children.has(b))return;
    const endpoint=out?dst:src,file=endpoint.split(':')[0];
    const other=resolve(endpoint,out)||resolve(file,out)||resolve(data.owners?.[file],out)||resolve(out?b:a,out);
    if(!other)return;
    const link=links.get(key(out,other));
    connect(out?a:other,out?other:b,notes,sites,calls,link.type,link.cycle);
  }
  if(data.detail){
    for(const edge of data.edges){
      if(data.active||data.mode==='files'){
        record(edge.a,edge.b,edge.a,edge.b,edge.notes,[],edge.calls,edge.type,edge.cycle);
        continue;
      }
      for(const call of edge.calls){
        const [a,,line,b]=call;
        record(edge.a,edge.b,a,b,['Line '+line],[],[call],edge.type,edge.cycle);
      }
    }
  }else{
    for(const [a,b,type,cycle,,sites] of data.edges){
      for(const site of sites){
        const [src,dst,k]=site;
        record(a,b,src,dst,[k],[site],[],type,cycle);
      }
    }
  }
  const internal=[...children.values()].filter(n=>data.active||data.mode==='files'||context.internal||used.has(n.path));
  const nodes=[...internal,...context.neighbors.map(n=>outside.get(n.path))];
  const edges=[...arrows.values()];
  for(const e of edges){
    e.notes=[...new Set(e.notes)];
    if(!e.sites.length)delete e.sites;
  }
  const unmatched=context.neighbors.filter(n=>!used.has(n.path)).length;
  const summary=(data.active||data.mode==='files'?'':internal.length+' of '+children.size+' internal items · ')+edges.length+(edges.length===1?' link':' links')+
    (unmatched?' · '+unmatched+(unmatched===1?' neighbor':' neighbors')+' without a resolved internal endpoint':'')+
    (data.page?.total>data.page?.size?' · Filtered to visible neighbors':'');
  return {...data,detail:true,forward:data.forward||[],nodes,edges,summary,by:new Map(nodes.map(n=>[n.path,n]))};
}


export function architecture({panel,reload,selectionChanged,list,status,data,file,services,navigate,state,add,page,findFolder,onModel,check,compact=false,context=null,inspectNode,preview,dismiss,message,stopSearch}){
  state.flags??={crossing:true,pins:false,cycle:true};
  const flags=state.flags;
  if(data.declaration||data.mode==='members')flags.crossing=true;
  const kinds=(data.declaration||data.mode==='members')?{crossing:['Links','#f8c576',''],registration:['Registrations','#9daec2','5 3'],match:['ID matches','#ad99ef','3 4'],cycle:folderKinds.cycle}:folderKinds;
  if(data.declaration){flags.match??=false;flags.registration??=false}
  panel.innerHTML='<div class="archTools"></div><div class="archStage"></div>';
  const tools=panel.firstChild,stage=panel.lastChild;
  let drawing,model,request,active='',target='',selectedEdge;
  if(context&&!data.active&&data.mode!=='files'){
    const wrap=add(tools,'label',''),toggle=add(wrap,'input','');
    toggle.type='checkbox';toggle.checked=context.internal;
    add(wrap,'span','Show internal dependencies');
    toggle.onchange=()=>{
      context.internal=toggle.checked;
      state.selected=null;state.edge=null;
      render();
    };
    if(!compact)add(tools,'button','Full view',()=>navigate(data.folder,data.detail?'functions':'architecture'));
  }
  if(!compact&&context){
    if(data.active||data.mode==='files')add(tools,'button','Full view',()=>navigate(data.folder,data.mode));
    add(tools,'strong',short(data.caption||data.folder+'/',55));
  }else if(!compact&&data.detail){
    const source=data.source||data.focus;
    const caption=add(tools,'strong',short(data.caption,54));caption.title=data.caption;
    if(data.mode==='files'||data.mode==='functions'){
      const dir=source.split('/').slice(0,-1).join('/');
      if(dir)add(tools,'button','↑ Folder',()=>navigate(dir,'architecture'));
      if(data.dir){
        add(tools,'button','Expand folder',()=>navigate(source,'architecture'));
        add(tools,'button','Imports across folder',()=>navigate(source,'files',null,'import'));
      }
      if(data.mode==='functions'){
        if(source!==data.focus)add(tools,'button','↑ Definitions',()=>navigate(source,'functions'));
        add(tools,'button','File links',()=>navigate(source,'files'));
      }else if(data.indexed)add(tools,'button','Expand definitions',()=>navigate(source,'functions'));
      if(/\.(?:module|method|task)$/i.test(source)){
        const a=add(tools,'a','Open document ↗');a.href=services.documentUrl(source).href;a.target='_blank';a.rel='noopener';
      }

    }
  }else if(!compact){
    const home=file.split('/').slice(0,-1).join('/')||'.';
    const atHome=home===data.folder;
    const picker=add(tools,'button',atHome?'+ Folder focus':'× '+data.folder+'/',atHome?findFolder:()=>navigate(file,'architecture'));
    picker.title=atHome?'Search for a folder in this scope':'Return to the document folder';
    if(data.choices){
      const select=add(tools,'select','');
      select.setAttribute('aria-label','Declaration focus');
      select.style.maxWidth='min(320px,100%)';
      select.title='Show a declaration across this folder and its descendants';
      add(select,'option','+ Declaration focus').value='';
      for(const name of data.choices)add(select,'option',name).value=name;
      select.value=data.declaration||'';
      const change=name=>navigate(data.folder,'architecture',null,name?'declaration:'+name:'');
      select.onchange=()=>change(select.value);
      if(data.declaration)add(tools,'button','×',()=>change('')).title='Clear declaration focus';
    }
    if(data.hasEntries){
      const wrap=add(tools,'label',''),toggle=add(wrap,'input','');
      toggle.type='checkbox';toggle.checked=data.shared;
      add(wrap,'span','Shared code');
      wrap.title='Show files reached from multiple entries. Click one to inspect its users.';
      toggle.onchange=()=>navigate(data.folder,'architecture',null,'declaration:'+(toggle.checked?'shared:':'')+data.declaration);
    }
    if(data.overview){
      const wrap=add(tools,'label',''),toggle=add(wrap,'input','');
      toggle.type='checkbox';toggle.checked=!!flags.boundary;
      add(wrap,'span','Boundary links');
      wrap.title='Highlight imports outside public entries. Select a highlighted link for the file pairs.';
      toggle.onchange=()=>{
        flags.boundary=toggle.checked;
        state.edge=null;state.selected=null;reload();
      };
    }
    for(const [key,[label,color,dash]] of Object.entries(kinds)){
      if(key==='crossing'&&(data.declaration||data.mode==='members'))continue;
      if(key==='registration'&&!data.edges.some(e=>e[2]===key))continue;
      if(key==='match'&&!data.edges.some(e=>e[2]==='match'))continue;
      const wrap=add(tools,'label',''),input=add(wrap,'input','');
      input.type='checkbox';input.checked=flags[key];
      const sample=add(wrap,'span','');
      if(key==='registration'&&data.overview)wrap.title='Show the declaring document and its registration links when a component is expanded';
      sample.style.cssText='width:16px;border-top:2px '+(dash?'dashed':'solid')+' '+color;
      add(wrap,'span',label);
      input.onchange=()=>{
        flags[key]=input.checked;
        selectionChanged?.(true);state.selected=null;state.edge=null;render();
      };
    }
  }
  if(data.page&&(data.page.total>data.page.size||data.page.offset)){
    const {offset,size,total,more}=data.page;
    const unit=data.active||data.mode==='files'?'connections':'definitions';
    const range=offset<total?(offset+1)+'–'+Math.min(offset+size,total):'none';
    const label=add(tools,'span',total+' '+unit+' · Showing '+range);
    label.className='page-range';
    if(offset)add(tools,'button','← Previous',()=>page(Math.max(0,offset-size)));
    if(more)add(tools,'button','Next →',()=>page(offset+size));
  }
  const chart=mountDiagram(stage,{
    filename:leaf(data.scope||'')||'architecture',label:compact?'Selection details':'Architecture diagram',
    onClear:()=>select(''),onNode:n=>select(n.id),onEdge:e=>evidence(e.source),
    onContext(n,ev){
      if(!/\.(?:module|method|task)$/i.test(n.id))return;
      ev.preventDefault();select(n.id);(list.querySelector('a')||open(n.id)).click();
    }
  });
  add(tools,'button','Export SVG',chart.download);
  const label=p=>model.by.get(p)?.title||stem(p);
  function open(path){
    const a=add(list,'a','Open document ↗');a.href=services.documentUrl(path).href;a.target='_blank';a.rel='noopener';
    return a;
  }
  function highlight(){
    const neighbors=new Set([active,target]);
    for(const e of model.edges){
      const lit=selectedEdge?e===selectedEdge:!active||e.a===active||e.b===active;
      if(lit){neighbors.add(e.a);neighbors.add(e.b)}
      e.g.setAttribute('opacity',lit?1:0.11);
      e.highlight(!!active&&lit);
      e.line.setAttribute('stroke-width',lit&&active?3:1.8);
    }
    for(const n of model.nodes){
      const chosen=n.path===active||n.path===target;
      n.g.setAttribute('opacity',!active||neighbors.has(n.path)?1:0.25);
      n.rect.setAttribute('stroke',chosen?'#f6da89':n.color);
      n.rect.setAttribute('stroke-width',chosen?3:1.25);
    }
  }
  function mark(finding){
    if(!finding){highlight();return}
    const visible=new Set(model.nodes.map(n=>n.path));
    function locate(path,component){
      for(let p=path;p;){
        if(visible.has(p))return p;
        const slash=p.lastIndexOf('/');
        if(slash<0)break;
        p=p.slice(0,slash);
      }
      return visible.has(component)?component:null;
    }
    const affected=new Set(),links=new Set();
    const pair=(a,b)=>{
      if(a)affected.add(a);
      if(b)affected.add(b);
      if(a&&b)links.add(JSON.stringify([a,b]));
    };
    if(finding.error!==undefined)pair(locate(finding.title,finding.owner),null);
    else{
      pair(locate(finding.src),locate(finding.dst));
      for(const [a,b] of finding.sites)pair(locate(a,finding.src),locate(b,finding.dst));
      finding.cycle.slice(1).forEach((b,i)=>pair(locate(finding.cycle[i]),locate(b)));
    }
    for(const e of model.edges){
      const lit=links.has(JSON.stringify([e.a,e.b]));
      e.g.setAttribute('opacity',lit||!affected.size?1:0.12);
      e.line.setAttribute('stroke-width',lit?4:1.8);
    }
    for(const n of model.nodes){
      const lit=affected.has(n.path);
      n.g.setAttribute('opacity',lit||!affected.size?1:0.25);
      n.rect.setAttribute('stroke',lit?'#ffc36b':n.color);
      n.rect.setAttribute('stroke-width',lit?3:1.25);
    }
    return affected.size;
  }
  function clear(){
    request?.abort();list.replaceChildren();list.scrollTop=0;
    add(list,'button',compact?'← Detail nodes':'← All nodes',()=>select(''));
  }
  async function details(relation,focus,search,callback){
    const token=request=new AbortController();
    if(relation==='evidence'){search=JSON.stringify([focus,search]);focus=data.folder}
    const q=new URLSearchParams({document:file,level:'architecture',focus,relation,search});
    const loading=add(list,'small','Reading index…');
    try{
      const r=await fetch('/api/metadata/graph?'+q,{signal:token.signal,cache:'no-store'});
      const d=await r.json();if(token.signal.aborted)return;
      if(!r.ok)throw Error(d.error);
      loading.remove();callback(d);
    }catch(e){if(!token.signal.aborted)loading.textContent=e.message}
  }
  function files(path){
    details('files',path,'',({files})=>{
      add(list,'strong',files.length+' indexed source files');
      if(!files.length)add(list,'small','No source files in this component. Open its declaration to inspect the schema.');
      const filter=add(list,'input','');filter.type='search';filter.placeholder='Filter source files';
      const rows=add(list,'div','');
      function show(){
        rows.replaceChildren();
        const matches=files.filter(([p])=>p.toLowerCase().includes(filter.value.toLowerCase()));
        let start=0;
        function more(){
          for(const [p] of matches.slice(start,start+60)){
            const btn=add(rows,'button',leaf(p),()=>fileInfo(p));btn.title=p;
            add(btn,'small',p.split('/').slice(-3,-1).join('/'));

          }
          start+=60;
          if(start<matches.length){const b=add(rows,'button','Show more',()=>{b.remove();more()})}
        }
        more();
      }
      function fileInfo(p){
        if(!compact)preview(p,'functions');
        info.replaceChildren();add(info,'small',p);
        add(info,'button','File links',()=>navigate(p,'files'));
        add(info,'button','Functions',()=>navigate(p,'functions'));
      }
      const info=document.createElement('div');list.append(info);
      filter.oninput=show;show();
    });
  }
  function expandEntries(path,title,target){
    const {nodes,edges}=declarationView(data,flags,path,target);
    preview(path,'members',{title,nodes,edges});
  }
  function select(path,restoring=false){
    if(!restoring&&(state.edge||(state.selected||'')!==path))selectionChanged?.(!path);
    if(path)stopSearch();
    state.edge=null;
    if(!compact)dismiss();
    active=path;target='';selectedEdge=null;highlight();
    state.selected=path;clear();
    if(!path){directory();return}
    const n=model.by.get(path);
    if(!compact&&data.overview&&(n.members||!n.inside)){
      expandEntries(path,label(path));
    }else if(!compact&&data.mode==='members'){
      preview(path,'files');
    }else if(data.declaration){
      const sites=model.edges.filter(e=>e.a===path||e.b===path).flatMap(e=>e.sites);
      if(sites.length)preview(path,'pairs',{title:label(path),sites,calls:[]});
      else if(n.source)preview(path,'functions');
      else message('No indexed links for this declaration.');
    }else if(!compact){
      const lens=neighborhood(model,path);
      lens.internal=!!state.restoreInternal;delete state.restoreInternal;
      inspectNode(n,lens);
    }
    add(list,'strong',label(path));
    if(n.members)add(list,'small',n.sub);
    if(n.shared){
      add(list,'strong','Shared code · '+n.users.length+' entries');
      if(n.sibling)add(list,'small','Review direct access · This file sits beside '+label(n.sibling)+' and is also used from outside its folder.');
      for(const user of n.users){
        if(model.by.has(user))add(list,'button',label(user),()=>select(user)).title=user;
        else add(list,'small',user);
      }
    }
    if(data.detail){
      add(list,'small',path);
      add(list,'button',n.kind==='function'?'Inspect calls':'File links',()=>navigate(path,n.kind==='function'||n.source?'functions':n.folder?'architecture':'files'));
      if(n.kind==='function')add(list,'button','All definitions in file',()=>navigate(path.split(':')[0],'functions'));
      for(const e of model.edges)if((compact||n.kind!=='function')&&(e.a===path||e.b===path)){
        const name=(e.a===path?'→ '+label(e.b):'← '+label(e.a));
        const b=add(list,'button',name,()=>evidence(e));add(b,'small',e.notes.join(' · '));
      }
      return;
    }
    add(list,'small',path);if(/\.(?:module|method|task)$/i.test(path))open(path);
    add(list,'button','File links',()=>navigate(path,'files'));
    if(n.source)add(list,'button','Functions',()=>navigate(path,'functions'));
    if(n.folder||n.resource){
      const folder=n.resource||path;
      if(n.resource)add(list,'small',folder+'/');
      if(n.folder)add(list,'button','Source files',()=>files(path));
      add(list,'button','Imports across folder',()=>navigate(folder,'files',null,'import'));
      if(folder!==data.folder)add(list,'button','Focus folder',()=>navigate(folder,'architecture'));
    }
    if(check&&/\.(?:module|method|task)$/i.test(path))add(list,'button','Check component dependencies',()=>check({focus:path}));
    for(const [field,other,title] of [['a','b','Depends on'],['b','a','Used by']]){
      const links=model.edges.filter(e=>e[field]===path);
      if(!links.length)continue;
      add(list,'strong',title+' · '+links.length);
      for(const e of links)add(list,'button',label(e[other])+'  ·  '+kinds[e.type][0],()=>evidence(e)).title=e[other];
    }
    if(n.resource&&!n.members)files(path);
  }
  function evidence(e,restoring=false){
    if(!restoring&&selectedEdge!==e)selectionChanged?.(false);
    stopSearch();
    state.edge=[e.a,e.b,e.type];
    if(!compact)dismiss();
    active=e.a;target=e.b;state.selected=null;selectedEdge=e;highlight();clear();
    add(list,'strong',label(e.a)+' → '+label(e.b));add(list,'small',model.detail?(e.calls.length||data.active||data.mode==='calls'?'Function calls':'File links'):kinds[e.type][0]);
    if(e.cycle.length)add(list,'small','Cycle · '+e.cycle.map(label).join(' → '));
    for(const p of [e.a,e.b])add(list,'button',p,()=>select(p));
    const title=label(e.a)+' → '+label(e.b);
    function deeper(mode,info){
      const show=()=>navigate(e.a,mode,{title,...info});
      if(!compact)preview(e.a,mode,{title,...info});
      else add(list,'button',mode==='pairs'?'Expand file pairs':'Expand calls',show);
    }
    if(model.detail){
      for(const note of e.notes)add(list,'small',note);
      if(e.sites){
        deeper('pairs',{sites:e.sites,calls:[]});
        for(const [src,dst] of e.sites)add(list,'small',src+' → '+dst);
      }
      else if(e.calls.length)deeper('calls',{calls:e.calls});
      else if(['files','pairs'].includes(data.mode)){
        details('call-pair',e.a,e.b,({calls})=>{
          if(calls.length)deeper('calls',{calls});
          else {
            add(list,'small','No resolved function calls for this file pair.');
            if(!compact)message('This link has no resolved function calls.');
          }
        });
      }else if(!compact){
        details('function-pair',e.a,e.b,({calls})=>{
          if(calls.length)deeper('calls',{calls});
          else message('No resolved call sites for this pair.');
        });
      }
      for(const [a,x,line,b,y] of e.calls)add(list,'button',functionLabel(a,x)+' → '+functionLabel(b,y)+' · L'+line,()=>navigate(a,'functions'));
      return;
    }
    if(e.boundary){
      add(list,'strong','Boundary imports · '+e.boundary.length);
      for(const [src,dst] of e.boundary)add(list,'small',src+' → '+dst);
      deeper('pairs',{sites:e.boundary,calls:[]});
      add(list,'button','All file pairs',()=>navigate(e.a,'pairs',{title,sites:e.sites,calls:[]}));
      return;
    }
    if(data.overview){
      expandEntries(e.a,title,e.b);
      add(list,'small',e.count+' file pair'+(e.count===1?'':'s'));
      add(list,'button','File pairs',()=>navigate(e.a,'pairs',{title,sites:e.sites,calls:[]}));
      return;
    }
    if(data.declaration){
      deeper('pairs',{sites:e.sites,calls:[]});
      for(const [src,dst,note] of e.sites){
        add(list,'small',note);
        for(const p of [src,dst])add(list,'button',p,()=>navigate(p,'files')).title=p;
      }
      return;
    }
    details('evidence',e.a,e.b,({sites,calls})=>{
      if(sites.length)deeper('pairs',{sites,calls});
      else if(!compact)message('No indexed file pairs for this link.');
      add(list,'strong',sites.length+(sites.length===1?' file pair':' file pairs'));
      for(const [a,b,k] of sites){
        add(list,'small',k);
        for(const p of [a,b])add(list,'button',p,()=>navigate(p,'files')).title=p;
      }
      add(list,'strong',calls.length+(calls.length===1?' resolved call':' resolved calls'));
      for(const [a,x,line,b,y] of calls){
        add(list,'button',functionLabel(a,x)+' → '+functionLabel(b,y)+' · L'+line,()=>navigate(a,'functions')).title=a+' → '+b;
      }
    });
  }
  function directory(){
    list.replaceChildren();
    if(model.detail){
      if(data.warning)add(list,'small',data.warning);
      for(const p of model.forward)add(list,'button','Re-exports · '+p,()=>navigate(p,'functions'));
      if(data.active){
        add(list,'strong',label(data.focus));add(list,'small',data.focus);
        for(const [key,other,title] of [['b','a','Called by'],['a','b','Calls']]){
          const links=model.edges.filter(e=>e[key]===data.focus);
          add(list,'strong',title+' · '+links.length+(data.page?.more||data.page?.offset?' on this page':''));
          for(const e of links){
            const n=model.by.get(e[other]);
            const btn=add(list,'button',label(n.path),()=>select(n.path));btn.title=n.path;
            add(btn,'small',n.path);add(btn,'small',e.notes.join(' · '));
          }
        }
        return;
      }
      for(const [inside,title] of [[true,'In focus'],[false,'Connected']]){
        const group=model.nodes.filter(n=>n.inside===inside);
        if(group.length)add(list,'strong',title+' · '+group.length);
        for(const n of group){
          const btn=add(list,'button',label(n.path),()=>select(n.path));btn.title=n.path;
          add(btn,'small',n.path);
        }
      }
      return;
    }
    for(const n of model.nodes){
      const b=add(list,'button',label(n.path),()=>{select(n.path);chart.center(n.x,n.y)});
      b.title=n.path;add(b,'small',n.path);
    }
    if(!model.nodes.length)add(list,'small','No nodes in this scope');
  }
  function render(){
    model=context?magnify(data,context):data.detail?data:view(data,state);
    drawing={
      frame:data.folder?{id:data.folder,title:data.declaration||(model.detail?'':(data.folder==='.'?'FullMeta':data.folder)+'/')}:null,
      empty:context&&!context.internal?'No internal endpoint resolved. Try Show internal dependencies.':data.folder?'No indexed children':'No dependencies in this folder.',
      nodes:model.nodes.map(n=>{
      n.color=n.folder?'#f9c979':n.external?'#8aadc9':'#53d7cd';
      const title=label(n.path).length>19&&!n.inside&&!data.detail?stem(n.path):label(n.path),parent=n.path.split('/').at(-2);
      const moduleNode=data.detail&&n.kind==='function'&&n.path.endsWith(':module');
      const sub=moduleNode?'Module initialization':model.detail||n.sub?n.sub:(n.inside||n.folder)?'':(n.external?'↗ ':'')+(parent||'Root');

        return {id:n.path,label:title,inside:n.inside,level:n.level,subtitle:sub,color:n.color,
          display:moduleNode?leaf(n.path.split(':')[0]):title,tooltip:title+'\n'+n.path,
          fill:n.folder?'#423220':n.external?'#19283d':'#10323e'};
      }),
      edges:model.edges.map(e=>{
        const [,color]=kinds[e.cycle.length?'cycle':e.type];
      const title=label(e.a)+' → '+label(e.b)+' · '+(model.detail?e.notes.join(', '):kinds[e.type][0])+(e.cycle.length?' · Circular':'');
      // Use one scale across scopes. Keep declaration-only arrows visible.
      const pairs=e.count??e.sites?.length;
      const weight=pairs==null?'':pairs?' · '+pairs+' file pair'+(pairs===1?'':'s'):' · Declaration only';

        return {source:e,from:e.a,to:e.b,title:title+weight+(e.boundary?' · Boundary imports: '+e.boundary.length:''),type:e.type,cycle:e.cycle,
          color:e.boundary?'#f3a7fa':color,hoverColor:'#41f799',dash:e.boundary?'7 3':kinds[e.type][2],weight:e.boundary?null:pairs};
      })
    };
    const graph=chart.render(drawing);
    for(const n of model.nodes){
      const {g,rect,x,y}=graph.by.get(n.path);Object.assign(n,{g,rect,x,y});
    }
    graph.edges.forEach(({g,line,highlight},i)=>Object.assign(model.edges[i],{g,line,highlight}));
    status.textContent=model.summary||model.nodes.length+' nodes · '+model.edges.length+' links · Arrows point to dependencies'+(compact?'':' · Brighter arrows represent more file pairs');
    if(data.boundaryLinks)status.textContent+=' · '+data.boundaryLinks.length+' boundary links (pink dashed)';
    if(compact){highlight();onModel?.(model);return}
    if(state.box){chart.restore(state.box);delete state.box}
    const edge=state.edge&&model.edges.find(e=>e.a===state.edge[0]&&e.b===state.edge[1]&&e.type===state.edge[2]);
    if(edge)evidence(edge,true);
    else select(model.nodes.some(n=>n.path===state.selected)?state.selected:'',true);
  }
  render();
  return {
    snapshot:()=>({box:chart.box(),model:{...drawing,edges:drawing.edges.map(({source,...edge})=>edge)}}),
    mark,internal:()=>!!context?.internal,box:chart.box,reset:()=>select(''),
    cancel(){request?.abort()},
    dispose(){request?.abort();chart.dispose();panel.replaceChildren()}
  };
}

