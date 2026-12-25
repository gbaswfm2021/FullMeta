import {mountDiagram} from '@fullmeta/graphics/diagram/widget.js';
import {codeSizeReport} from './code-size.js';
import {mountQuery} from './query.js';
import {factorReport} from './factor-report.js';
import {dependencyReport} from './dependency-report.js';
import {implementation,functionLabel} from './implementation.js';
import {architecture} from './architecture.js';
// The editable document and graph focus are independent. Navigation never
// replaces the source document, its interpreter list, or the saved revision.
export async function mountPanels({root,tree,graphics,settings,fileActions,helpActions,showSettings,onDispose},{initial,services,document:source}){
  root.classList.add('knowledge-graph');
  const style=document.createElement('style');
  style.textContent=`@scope (.knowledge-graph) {
    #check,#factor{color:#8ce8d5;border-color:#35756b}
    .codeSize{width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums}
    .codeSize :is(th,td){text-align:right;padding:7px 10px;border-bottom:1px solid #27384c}
    .codeSize th{position:sticky;top:0;background:#192939;color:#b6cde0}
    .codeSize :is(th,td):first-child{text-align:left;overflow-wrap:anywhere}
    .codeSize td button{background:none;border:0;padding:2px;text-align:left;color:#89e5d9;font-size:inherit;overflow-wrap:anywhere}
    .codeSize .codeFiles button{padding-left:18px;color:#cedeeb}
    .codeSize td button:hover{text-decoration:underline}
    #magnified.audit{background:#101b29;border:1px solid #304359;border-radius:10px;overflow:hidden}
    .auditTabs{display:flex;gap:5px;align-items:center;flex-wrap:wrap;padding:9px;border-bottom:1px solid #304359}
    .auditTabs button,.auditTabs input{font-size:12px;padding:6px 8px}
    .auditTabs input{flex:1;min-width:125px}
    .auditTabs button[aria-pressed=true]{background:#15433f;border-color:#64dccc;color:#b2fff3}
    .auditRows{overflow:auto;position:relative;flex:1;min-height:0}
    .auditRows .empty{display:block;padding:20px}
    .finding{display:grid;grid-template-columns:105px minmax(0,1fr) minmax(100px,28%);width:100%;align-items:center;gap:10px;padding:10px 12px;border-radius:0;border:none;border-bottom:1px solid #27384c;background:none;text-align:left;font-size:13px;overflow-wrap:anywhere}
    .finding b{font-weight:500}.finding span{color:#ffbf75}
    .finding.reuse span{color:#73dbc9}
    .finding.unowned span{color:#cbb6ff}
    .finding[aria-pressed=true]{background:#1d3850;box-shadow:inset 3px 0 #61dcc8}
    .auditPair{border-top:1px solid #304359;margin-top:8px;padding-top:5px}
    .diagramPane,#detail{display:flex;flex-direction:column;min-width:0;min-height:0;gap:6px}
    .diagramPane{flex:1}
    .previewBar{display:flex;gap:8px;align-items:center;color:#81e5d8}
    #previewTitle,#previewStatus{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    #previewTitle{margin-right:auto}
    .previewBar button{padding:5px 10px;font-size:13px;white-space:nowrap}
    #promote{background:#133b3e;color:#a3fff2;border-color:#237b76}
    #magnified .archTools:empty{display:none}
    #previewStatus{flex-shrink:0}
    .empty{margin:auto;padding:15px}
    .archTools{display:flex;align-items:center;gap:6px 14px;flex-wrap:wrap}
    .archTools label{display:flex;align-items:center;gap:5px;cursor:pointer;color:#c6d7e9}
    .archTools input{accent-color:#5ad6c6;margin:0}
    .archTools button{font-size:12px;padding:6px 9px;color:#ace3f7;max-width:100%;overflow-wrap:anywhere}
    #results.archList strong,#results.archList a{display:block;margin:12px 0 6px;color:#92e8de;overflow-wrap:anywhere}
    #results.archList input{width:100%}
    #results.archList small{margin:4px 0}
    #results.archList button{font-size:13px;line-height:1.35;background:#142134}
    #results.archList button:hover{background:#203950}
    dialog{background:#142132;color:inherit;border:1px solid #49617c;border-radius:10px;width:min(460px,95%)}
    dialog::backdrop{background:#0009}form,label{display:grid;gap:9px}form input,textarea{width:100%;font-size:14px}output{color:#ffb09b}

    .tree div{overflow:auto;min-width:0}
    .tree small{overflow-wrap:anywhere;display:block}
    .tree button{display:block;text-align:left;width:100%;margin:3px 0;word-break:break-word}
    #detail{flex:1}
    #detail,.diagramPane{overflow:auto}
    nav,.buttons{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    :is(.workspace,dialog) :is(button,input,select,textarea,a){background:#172537;border:1px solid #334961;border-radius:5px;padding:6px 8px;color:inherit;font:inherit;min-width:0}
    :is(.workspace,dialog) :is(button,a){cursor:pointer;text-decoration:none}
    :is(.workspace,dialog) :is(button,a):hover{background:#203950;border-color:#62caba}
    :is(.workspace,dialog) button:disabled{opacity:.5;cursor:default}
    :is(.workspace,dialog) :is(small,label){color:#a5bcd5;font-size:12px}
    .workspace .archTools input{width:auto;height:auto}
    .buttons{justify-content:flex-end}
  }`;
  root.append(style);
  fileActions.insertAdjacentHTML('afterbegin','<button class="button" id="edit">Edit metadata…</button>');
  tree.innerHTML=`<strong>Architecture</strong><small id="scope"></small><select id="types" aria-label="Search type"><option value="">All types</option><option value="components">Components</option><option value="folders">Folders</option><option value="files">Files</option><option value="sources">Source files</option><option value="functions">Functions</option><option value="local" hidden>Functions in this file</option></select><input type="search" placeholder="Search names or paths" aria-label="Search names or paths"><div id="results" class="archList"></div>`;
  graphics.innerHTML=`<nav><button id="back" disabled>← Back</button><select aria-label="Relationship"><option value="">All relationships</option></select><button id="refresh">Refresh</button><button id="query">Query</button><button id="check">Check dependencies</button><button id="factor">Check factorization</button><button id="size">Code size</button></nav>
<div id="context" class="diagramPane"></div>`;
  settings.innerHTML=`<div id="detail" hidden>
        <div class="previewBar"><strong id="previewTitle"></strong><button id="promote">↑ Promote</button><button id="closeDetail" aria-label="Close detail">×</button></div>
        <div id="magnified" class="diagramPane"></div><small id="previewStatus"></small>
      </div>`;
  showSettings(false);
  root.insertAdjacentHTML('beforeend',`<dialog><form><h1>Edit metadata</h1><label>Title<input name="title" required></label><label>Description<textarea name="description" rows="4"></textarea></label><label>Tags, separated by commas<input name="tags"></label><output></output><div class="buttons"><button type="submit">Save</button><button type="button" id="cancel">Cancel</button></div></form></dialog>
`);
  const $=s=>root.querySelector(s);
  function add(parent,tag,text,action){
    const el=window.document.createElement(tag);
    el.textContent=text;if(action)el.onclick=action;parent.append(el);return el;
  }
  const file=initial.path, stack=[], filter=$('select[aria-label=Relationship]');
  let focus=file, revision=initial.result.contentHash, model=source, pending,timer;

  const views=add($('#view-menu .app-file-menu-list'),'div','');
  const names=[model['x-fullmeta-schema']].flat().map(v=>v?.name??v);
  const currentInterpreter=new URLSearchParams(location.search).get('interpreter')||names[0];
  for(const name of globalThis.__fullmetaOffline?[]:names){
    if(name===currentInterpreter)continue;
    const url=services.documentUrl(file);url.searchParams.set('interpreter',name);
    const a=add(views,'a','Open in '+name+' ↗');a.href=url.href;a.target='_blank';a.rel='noopener';
  }
  // Restore only the visible diagrams. No database, query history or source files.
  if(globalThis.__fullmetaView){
    const charts=[];
    tree.replaceChildren();
    const status=$('footer');
    graphics.querySelector('nav').remove();
    for(const [i,item] of globalThis.__fullmetaView.entries()){
      const panel=i?$('#magnified'):$('#context');
      if(i){showSettings(true);$('#detail').hidden=false;$('#previewTitle').textContent=item.title;$('#promote').remove();$('#closeDetail').remove()}
      const tools=add(panel,'div','');tools.className='archTools';
      const stage=add(panel,'div','');
      const chart=mountDiagram(stage,{label:item.title,onNode:n=>status.textContent=n.tooltip||n.label,onEdge:e=>status.textContent=e.title});
      chart.render(item.model);chart.restore(item.box);charts.push(chart);
      add(tools,'button','Export SVG',chart.download);
      add(tree,'strong',item.title);
      for(const n of item.model.nodes)add(tree,'small',n.id);
      status.textContent='Offline diagram · Select a node or link for details';
    }
    onDispose(()=>charts.forEach(chart=>chart.dispose()));
    return;
  }
  const search=$('input');
  let offset=0,lookupOffset=0,previewOffset=0,restoreOffset=0;
  const types=$('#types');
  let mode='architecture',pair=null,lookupRequest,context=null;
  function updateBack(){ $('#back').disabled=!stack.length }
  function remember(selection=false){
    stack.push({selection,lookupOffset,previewOffset,internal:lower?.internal(),context,auditState,focus,mode,offset,query:search.value,relation:filter.value,type:types.value,pair,selected:diagramState.selected,edge:diagramState.edge,box:diagram?.box()});
    updateBack();
  }
  function selectionChanged(clear){
    if(!clear)return remember(true);
    // All nodes and closing the preview end this selection sequence.
    while(stack.at(-1)?.selection)stack.pop();
    updateBack();
  }
  function navigate(path,next=mode,detail=null,relation='',start=0,lens=null){
    remember();
    if(next==='boundaries'){
      restoreCheck={focus:path,filter:detail?.filter};path=file;next='architecture';detail=null;
    }
    lookupOffset=restoreOffset=0;context=lens;pair=detail;diagramState.restoreInternal=false;diagramState.selected=null;diagramState.edge=null;
    search.value='';types.value='';
    focus=path;mode=next;offset=start;
    if(relation&&![...filter.options].some(o=>o.value===relation))add(filter,'option',relation).value=relation;
    filter.value=relation;load();
  }
  async function lookup(start=0){
    lookupOffset=start;
    lookupRequest?.abort();
    const text=search.value.trim();
    if(!text&&!types.value){diagram?.reset();return}
    const req=lookupRequest=new AbortController(),list=$('#results');
    diagram?.cancel();dismiss();
    const q=new URLSearchParams({document:file,focus,level:'lookup',search:text,relation:types.value,offset:start});
    try{
      const res=await fetch('/api/metadata/graph?'+q,{signal:req.signal,cache:'no-store'});
      if(!res.ok)throw Error('Index lookup failed');
      const result=await res.json();if(req.signal.aborted)return;
      list.replaceChildren();list.scrollTop=0;
      if(result.total)add(list,'small',result.total+' matches · Showing '+(start+1)+'–'+(start+result.items.length));
      if(start)add(list,'button','← Previous',()=>lookup(start-60));
      for(const [path,kind,id,title,source] of result.items){
        const label=kind==='functions'?functionLabel(id,title):path.split('/').pop()+(kind==='folders'?'/':'');
        const btn=add(list,'button',label,()=>navigate(id,kind==='folders'?'architecture':kind==='functions'||source?'functions':'files'));
        btn.title=id;btn.dataset.result=id;
        add(btn,'small',kind.slice(0,-1)+' · '+id);
      }
      if(!result.items.length)add(list,'small','No matches in this scope');
      if(result.more)add(list,'button','Next →',()=>lookup(start+60));
    }catch(e){if(!req.signal.aborted)list.textContent=e.message}
  }
  const factorScope=()=>mode==='architecture'?{focus,relation:filter.value}:{focus:file};
  let auditState=null,restoreCheck=null;
  async function check(state={}){
    if(!diagram)return;
    const {factor,size}=state;
    const title=size?'Code size':factor?'Factorization review':'Dependency check';
    stopSearch();diagram.reset();reveal(title);
    auditState=state;
    $('#promote').hidden=true;
    below.classList.add('audit');
    const token=previewRequest=new AbortController();
    const q=new URLSearchParams({document:file,...(size||factor?{...factorScope(),level:size?'size':'factorization'}:{focus:state.focus||file,level:'boundaries'})});
    add(below,'small','Checking indexed evidence…').className='empty';
    try{
      const res=await fetch('/api/metadata/graph?'+q,{signal:token.signal,cache:'no-store'});
      if(!res.ok)throw Error(title+' failed. Check the metadata index and try again.');
      const data=await res.json();
      if(token.signal.aborted)return;
      $('#previewTitle').textContent=title+' · '+(data.selected||data.scope||'FullMeta')+(data.declaration?' · '+data.declaration:'');
      $('#previewTitle').title=$('#previewTitle').textContent;
      below.replaceChildren();
      (size?codeSizeReport:factor?factorReport:dependencyReport)({panel:below,list:$('#results'),add,data,diagram,state,navigate});
    }catch(e){if(!token.signal.aborted)below.textContent=e.message}
  }
  $('#size').onclick=()=>check({size:true});
  $('#factor').onclick=()=>check({factor:true});
  $('#check').onclick=()=>check();
  let diagram;
  // The upper view owns navigation history. Preview requests are disposable.
  let lower,previewRequest,promotion;
  const above=$('#context'),below=$('#magnified');
  function dismiss(){
    if(auditState){diagram?.mark(null);auditState=null}
    below.classList.remove('audit');$('#promote').hidden=false;
    previewRequest?.abort();lower?.dispose();lower=null;promotion=null;
    previewOffset=0;below.replaceChildren();$('#detail').hidden=true;showSettings(false);
  }
  function stopSearch(){
    lookupRequest?.abort();clearTimeout(timer);types.value='';search.value='';
  }
  function reveal(title){
    dismiss();$('#detail').hidden=false;showSettings(true);
    $('#promote').disabled=true;$('#previewTitle').textContent=title;
    $('#previewTitle').title=title;$('#previewStatus').textContent='';
  }
  function message(text){
    reveal('Dependency details');add(below,'small',text).className='empty';
  }
  function inspectNode(n,lens){
    const start=restoreOffset;restoreOffset=0;
    preview(n.path,n.kind==='function'?'functions':'inspect',null,start,lens);
  }
  async function readGraph(mode,focus,lens,offset,signal,filter=''){
    const level=mode==='files'?'links':mode;
    const relation=lens&&mode!=='files'?'lens':filter;
    const query=new URLSearchParams({document:file,level,focus,relation,offset});
    const response=await fetch('/api/metadata/graph?'+query,{signal,cache:'no-store'});
    const data=await response.json();
    if(!response.ok)throw Error(data.error||'No indexed details for this selection.');
    return data;
  }
  async function preview(path,next,detail=null,start=0,lens=null){
    reveal(detail?.title||path);previewOffset=start;
    const token=previewRequest=new AbortController();
    const hint=add(below,'small','Reading dependencies…');hint.className='empty';
    try{
      if(next==='inspect'){
        const info=await readGraph('architecture',path,null,0,token.signal,'inspect');
        if(token.signal.aborted)return;
        next=info.mode;path=info.path;
      }
      if(detail)lens=null;
      const raw=detail?{}:await readGraph(next,path,lens,start,token.signal);
      if(token.signal.aborted)return;
      const data=next==='architecture'?raw:implementation(raw,next,path,detail,start);
      if(lens&&next==='functions'){data.owners=raw.owners}
      const title=data.caption||(data.folder?data.folder+'/':path);
      $('#previewTitle').textContent=title;$('#previewTitle').title=title;
      const list=$('#results');
      list.querySelector('[data-preview-list]')?.remove();
      const extra=add(list,'div','');extra.dataset.previewList='';
      function onModel(model){
        if(next!=='functions')return;
        extra.replaceChildren();
        if(raw.active){
          const sites=model.edges.flatMap(e=>e.calls);
          for(const [index,label,rows] of [[0,'Called by',raw.incoming],[3,'Calls',raw.outgoing]]){
            const visible=lens?sites.filter(call=>call[3-index]===path).map(call=>[call[index],'Line '+call[2],call[index+1]]):rows;
            add(extra,'strong',label+' · '+visible.length+(raw.page?.more||raw.page?.offset?' on this page':''));
            for(const [id,line,name] of visible){
              const btn=add(extra,'button',functionLabel(id,name||raw.labels[id]),()=>preview(id,'functions'));
              add(btn,'small',id+' · '+line);
            }
          }
        }else{
          add(extra,'strong','Definitions in '+path.split('/').pop());
          for(const [id,name,line] of raw.definitions)if(model.by.has(id)){
            const b=add(extra,'button',functionLabel(id,name)+' · L'+line,()=>preview(id,'functions'));b.title=id;
          }
        }
      }
      lower=architecture({panel:below,list,status:$('#previewStatus'),data,file,services,navigate,
        state:{},add,onModel,context:lens,compact:true,page:n=>preview(path,next,detail,n,lens),stopSearch:()=>{stopSearch();diagram?.cancel()}});
      promotion=()=>navigate(path,next,detail,'',start,lens);
      $('#promote').disabled=false;
    }catch(e){if(!token.signal.aborted)message(e.message)}
  }
  $('#promote').onclick=()=>promotion?.();
  $('#closeDetail').onclick=()=>diagram?.reset();


  const diagramState={};
  async function load(){
    dismiss();diagram?.dispose();diagram=null;
    lookupRequest?.abort();
    const reopen=restoreCheck;restoreCheck=null;
    $('#size').disabled=$('#factor').disabled=$('#check').disabled=true;
    types.querySelector('[value=local]').hidden=mode!=='functions';
    clearTimeout(timer);pending?.abort();pending=new AbortController();
    const {signal}=pending;
    $('footer').textContent='Reading the metadata index…';
    try{
      const data=pair?{}:await readGraph(mode,focus,context,offset,signal,mode==='files'||(mode==='architecture'&&filter.value.startsWith('declaration:'))?filter.value:'');
      if(signal.aborted)return;

      $('#scope').textContent=data.scope||file.split('/').slice(0,-1).join('/')||'FullMeta';updateBack();
      filter.hidden=mode!=='files';
      if(mode==='files'){
        const selected=filter.value;filter.length=1;
        for(const rel of data.relations)add(filter,'option',rel).value=rel;
        filter.value=selected;
      }
      if(mode==='functions'&&!data.source){
        mode='architecture';types.value='sources';focus=file;return load();
      }
      if(data.overview && diagramState.flags?.boundary){
        const report=await readGraph('factorization',focus,null,0,signal,filter.value);
        if(signal.aborted)return;
        data.boundaryLinks=report.boundaryLinks;
      }
      const view=mode==='architecture'?data:implementation(data,mode,focus,pair,offset);
      if(context&&mode==='functions'){view.owners=data.owners}
      diagram=architecture({panel:above,reload:load,selectionChanged,context,check,inspectNode,preview,dismiss,message,stopSearch,list:$('#results'),status:$('footer'),data:view,file,services,navigate,state:diagramState,add,
        page:changePage,findFolder:()=>{types.value='folders';search.focus();search.select();lookup()}});
      $('#size').disabled=$('#factor').disabled=$('#check').disabled=false;
      if(reopen)check(reopen);
      else if(search.value||types.value)lookup(lookupOffset);
    }catch(e){if(!signal.aborted)$('footer').textContent=e.message}
  }

  $('#back').onclick=()=>{
    const state=stack.pop();updateBack();if(!state)return;
    lookupOffset=state.lookupOffset;restoreOffset=state.previewOffset;
    restoreCheck=state.auditState;({focus,offset,pair,context}=state);mode=state.mode;search.value=state.query;types.value=state.type;
    diagramState.restoreInternal=state.internal;diagramState.selected=state.selected;diagramState.edge=state.edge;diagramState.box=state.box;
    if(state.relation&&![...filter.options].some(o=>o.value===state.relation))add(filter,'option',state.relation).value=state.relation;
    filter.value=state.relation;load();
  };
  function changePage(start){
    diagramState.selected=null;diagramState.edge=null;
    offset=start;load();
  }
  filter.onchange=()=>changePage(0);
  $('#refresh').onclick=()=>{restoreCheck=auditState;load()};
  types.onchange=()=>lookup();
  search.oninput=()=>{
    clearTimeout(timer);lookupRequest?.abort();
    timer=setTimeout(()=>{
      if(diagram)lookup();
      else {offset=0;load()}
    },180);
  };
  function followLink(initial=false){
    const params=new URLSearchParams(location.hash.slice(1));
    const level=params.get('level');
    const next=level==='components'||!level?'architecture':level,path=params.get('focus')||file;
    if(!['architecture','files','functions','boundaries'].includes(next))return;
    const relation=params.has('declaration')?'declaration:'+params.get('declaration'):params.get('relation')||'';
    const start=Number(params.get('offset'));
    const requested=Number.isSafeInteger(start)&&start>=0?start:0;
    if(!initial){navigate(path,next,next==='boundaries'?{filter:params.get('audit')}:null,relation,requested);return}
    if(next==='boundaries'){
      restoreCheck={focus:path,filter:params.get('audit')};mode='architecture';focus=file;return;
    }
    if(relation){add(filter,'option',relation).value=relation;filter.value=relation}
    mode=next;focus=path;offset=requested;
  }
  mountQuery({factorScope,root,helpActions,add,file,begin(dispose,snapshot){
    stopSearch();diagram?.reset();reveal('Query results');
    $('#promote').hidden=true;
    previewRequest=new AbortController();
    lower={dispose,snapshot,internal:()=>false};
    return {panel:below,status:$('#previewStatus'),signal:previewRequest.signal};
  }});
  followLink(true);
  const dialog=$('dialog'),form=$('form');
  $('#edit').onclick=()=>{
    for(const key of ['title','description','tags'])form.elements[key].value=key==='tags'?(model.tags||[]).join(', '):model[key]||'';
    $('output').textContent='';dialog.showModal();
  };
  $('#cancel').onclick=()=>dialog.close();
  form.onsubmit=async event=>{
    event.preventDefault();
    const value={...model};
    for(const key of ['title','description','tags']){
      const input=form.elements[key].value;
      if(input===(key==='tags'?(model.tags||[]).join(', '):model[key]||''))continue;
      value[key]=key==='tags'?input.split(',').map(x=>x.trim()).filter(Boolean):input.trim();
    }
    const save=form.querySelector('[type=submit]');save.disabled=true;
    try{
      const res=await fetch('/api/program/document/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({file,value,expectedHash:revision})});
      const result=await res.json();if(!res.ok)throw Error(result.error);
      revision=result.contentHash;model=value;dialog.close();$('footer').textContent='Saved '+file;
    }catch(e){$('output').textContent=e.message}finally{save.disabled=false}
  };
  const followArchitecture=()=>followLink();
  await load();
  window.addEventListener('hashchange',followArchitecture);
  onDispose(()=>{dismiss();lookupRequest?.abort();window.removeEventListener('hashchange',followArchitecture);diagram?.dispose();pending?.abort();clearTimeout(timer)});
  return {exportView(){
    if(!diagram)throw Error('Wait for the diagram to finish loading.');
    const views=[{title:$('#scope').textContent,...diagram.snapshot()}];
    const detail=lower?.snapshot?.();
    if(detail)views.push({title:$('#previewTitle').textContent,...detail});
    return views;
  }};
}
