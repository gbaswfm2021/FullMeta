export function functionLabel(id,name){
  return id.endsWith(':module')||name==='Module initialization'||name.endsWith('()')?name:name+'()';
}

// Adapt the file and call indexes to the same nodes and arrows as folder focus.
// A folder import map already represents the full set grouped by endpoint.
const flowPage=raw=>raw.flow?.length?null:raw.page;
const leaf=p=>p.split('/').pop();
export function implementation(raw,mode,focus,pair,offset){
  if(mode==='members'){
    // A promoted diagram gets fresh objects, independent of the preview SVG.
    const nodes=pair.nodes.map(n=>({...n})),edges=pair.edges.map(e=>({...e}));
    return {mode,detail:true,caption:pair.title,focus,folder:focus,forward:[],nodes,edges,
      by:new Map(nodes.map(n=>[n.path,n])),summary:nodes.length+' nodes · '+edges.length+' links · Select a link for file pairs'};
  }
  const nodes=new Map(),edges=new Map();
  const incoming=raw.incomingTotal,outgoing=raw.outgoingTotal;
  function node(path,title,inside=false,sub='',kind='file'){
    if(!nodes.has(path))nodes.set(path,{path,title:title||leaf(path),inside,external:!inside,sub,kind});
    const n=nodes.get(path);
    if(inside){n.inside=true;n.external=false}
    return n;
  }
  const fn=(p,title,inside=false)=>node(p,functionLabel(p,title),inside,leaf(p.split(':')[0]),'function');
  function link(a,b,note,call){
    const key=JSON.stringify([a,b]);
    if(!edges.has(key))edges.set(key,{a,b,type:'crossing',cycle:[],notes:[],calls:[]});
    const edge=edges.get(key);
    if(note)edge.notes.push(note);
    if(call)edge.calls.push(call);
  }
  let caption=focus,summary='',source=raw.source,forward=raw.forward||[];
  if(mode==='pairs'){
    caption=pair.title;
    for(const [a,b,k] of pair.sites){
      node(a,null,true,a.split('/').at(-2));node(b,null,false,b.split('/').at(-2));
      link(a,b,k);
    }
    for(const call of pair.calls){
      const [a,,,b]=call;
      link(a.split(':')[0],b.split(':')[0],null,call);
    }
    summary='File pairs · Select a link for resolved calls';
  }else if(mode==='calls'){
    caption=pair.title;
    for(const [a,x,line,b,y] of pair.calls){
      fn(a,x,true);fn(b,y);link(a,b,'Line '+line);
    }
    summary='Resolved calls · Line numbers refer to the caller';
  }else if(mode==='functions'&&raw.active){
    caption='Function · '+functionLabel(focus,raw.labels[focus]);
    fn(focus,raw.labels[focus],true);
    if(raw.sites){
      for(const [a,x,line,b,y] of raw.sites){
        fn(a,x);fn(b,y);link(a,b,'Line '+line,[a,x,line,b,y]);
      }
    }else{
      for(const [p,rel] of raw.incoming){fn(p,raw.labels[p]);link(p,focus,rel)}
      for(const [p,rel] of raw.outgoing){fn(p,raw.labels[p]);link(focus,p,rel)}
    }
    summary='Called by '+incoming+' · Calls '+outgoing+' · '+raw.missing+' unresolved sites · Lines refer to the caller';
  }else if(mode==='functions'&&source){
    caption=source;
    for(const [id,name,line] of raw.definitions)fn(id,name,true).sub='Line '+line;
    for(const [a,x,ap,b,y,bp,line,count] of raw.calls){
      const start=nodes.has(a)?a:ap,end=nodes.has(b)?b:bp;
      if(start===ap)node(ap,null,false,ap===source?'Other definitions':ap.split('/').at(-2));
      if(end===bp)node(bp,null,false,bp===source?'Other definitions':bp.split('/').at(-2));
      link(start,end,'Line '+line+(count>1?' · '+count+' sites':''),[a,x,line,b,y]);
    }
    summary='Definitions '+(raw.definitions.length?offset+1:0)+'–'+(offset+raw.definitions.length)+(raw.page?' of '+raw.page.total:'')+' · External calls grouped by file';
  }else{
    const flow=raw.folder&&raw.flow?.length;
    if(flow){
      for(const [side,external,local,sites] of raw.flow){
        const inside=focus+'/'+local;
        node(inside,local,true);node(external);
        const [a,b]=side==='in'?[external,inside]:[inside,external];
        link(a,b,sites.length+' imports');edges.get(JSON.stringify([a,b])).sites=sites.map(([x,y])=>[x,y,'import']);
      }
      summary='Imports across folder · Select a link for file pairs';
    }else{
      node(focus,null,true);
      for(const [p,rel] of raw.incoming){node(p,null,false,rel);link(p,focus,rel)}
      for(const [p,rel] of raw.outgoing){node(p,null,false,rel);link(focus,p,rel)}
      summary='Incoming '+incoming+' · Outgoing '+outgoing;
    }
  }
  return {active:raw.active,detail:true,mode,focus,caption,summary,source,forward,warning:raw.warning,folder:focus,
    indexed:raw.indexed,dir:raw.folder,page:flowPage(raw),
    nodes:[...nodes.values()],edges:[...edges.values()],by:nodes};
}

