// Shared recorder for the loader. Only the current document, resources and
// read results are portable. Never export cookies, headers or command input.
const offline = globalThis.__fullmetaOffline === true;
const reads = new Map(), commands = new Set();
const nativeFetch = globalThis.fetch.bind(globalThis);
const keyOf = url => url.pathname + url.search;

async function fingerprint(body) {
  const bytes = new TextEncoder().encode(body);
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).join('.');
}

const schemaPaths = new Set();
const initialPath = new URL(location.href).searchParams.get('model');
const interpreter=new URL(location.href).searchParams.get('interpreter');
const previousFetch = globalThis.fetch;
let recordingFetch;
export function recordDocument(initial,{recordReads=true}={}) {
  if (offline || !initialPath || !initial?.result) return;
  const {folder,file} = initial.result;
  const key = '/api/model?' + new URLSearchParams({folder,file,...(interpreter?{interpreter}:{})});
  reads.set(key, Promise.resolve(new Blob([JSON.stringify(initial.result)], {type:'application/json'})));
  // Only replay workspace files read from this document's own resource tree.
  // A referenced result can itself name further inputs or receipts.
  let references;
  function includeReference(value){
    if(typeof value==='string'){
      if(value.includes('/') && value.length<2048)references.add(value);
    }else if(value && typeof value==='object'){
      for(const key in value)includeReference(value[key]);
    }
  }
  function referenced(path){
    if(!path || !path.startsWith(folder+'/') || path.split('/').some(part=>part.startsWith('.')))return false;
    if(!references){references=new Set();includeReference(initial.result.model)}
    if(references.has(path))return true;
    // Match a recorded path after the containing tree has moved.
    const relative=path.slice(folder.length+1);
    return relative.includes('/') && [...references].some(ref=>ref.endsWith('/'+relative));
  }
  const binding=initial.result.binding;
  for(const path of [...(binding?.schemas||[]),...(binding?.parents||[])]) {
    schemaPaths.add(new URL('/'+path,location.origin).pathname);
  }
  // Standalone schema resources and imports may live beside the document.
  if (initial.resolved?.schemaUrl) schemaPaths.add(initial.resolved.schemaUrl.pathname);
  for (const source of initial.resolved?.sources || []) {
    schemaPaths.add(source.url.pathname);
  }
  if(!recordReads)return;
  globalThis.fetch = recordingFetch = async function(input, init) {
    const response = await nativeFetch(input,init);
    const url = new URL(response.url || location.href);
    if (!response.ok || url.origin !== location.origin) return response;
    const method = init?.method || input?.method || 'GET';
    const key = keyOf(url);
    if(method==='GET' && url.pathname==='/api/workspace/file' && referenced(url.searchParams.get('path'))){
      const blob=await response.clone().blob();
      reads.set(key,Promise.resolve(blob));
      if(url.searchParams.get('path').endsWith('.json')){
        try{includeReference(JSON.parse(JSON.parse(await blob.text()).text))}catch{ /* plain text */ }
      }
    }
    if (method === 'GET' && /^\/api\/(model|model-editor\/info|model\/runs|applications|scoped-applications|kernel\/artifact)$/.test(url.pathname)) {
      reads.set(key, response.clone().blob().catch(()=>null));
    }
    // Replay existing read responses by exact input. Never dispatch a command offline.
    if (method === 'POST' && typeof init?.body === 'string' &&
        ['/api/model/action/resolve','/api/kernel/command/run'].includes(url.pathname)) {
      try {
        const spec=JSON.parse(init.body);
        const id=key+'#'+await fingerprint(init.body);
        if(url.pathname==='/api/model/action/resolve' || spec.entry==='preview'){
          reads.set(id,response.clone().blob().catch(()=>null));
        } else if(spec.expectedOutputs?.length && (await response.clone().json()).success){
          commands.add(key+' '+await fingerprint(init.body));
        }
      } catch { /* Non-replayable operation. */ }
    }
    return response;
  };
}

function dataUrl(blob) {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// Ask the same presentation contract used by the graphics controller for
// each saved result. Do not select nodes or start a study during export.
export async function collectResults(ctx) {
  await ctx.pendingPreview;
  const view=ctx.activeApplicationPackage?.resultPresentation;
  if(!view?.resolveBody) return;
  const model=ctx.model;
  for(const action of ctx.modelValueAtRole('result') || []){
    const selection=view.selectionForAction({action,model,stored:undefined});
    const body=view.resolveBody({folder:ctx.loadedModelFolder,file:ctx.loadedModelFile,model,action,selection});
    const resolved=await ctx.requestResultJson(ctx.editorEndpoint('resultResolve'),{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
    },'Collecting saved results');
    if(ctx.isFieldResultAction(action)){
      const plan=view.fieldResolution({action,resolved,missingMessage:'No saved field'});
      if(!plan.artifactUrl) continue;
      const raw=await ctx.requestResultJson(plan.artifactUrl,{cache:'no-store'},'Collecting field data',120000);
      // A second visit can explicitly name the selection initially chosen
      // by the resolver. Both requests refer to the same saved artifact.
      const state=view.prepareField({raw,resolved,action,resolvedAction:action,model,dimension:ctx.activeScenarioDimension()});
      const stored=view.selectionAfterLoad({stored:undefined,resolved,state});
      const selected=view.selectionForAction({action,model,stored});
      const revisit=view.resolveBody({folder:ctx.loadedModelFolder,file:ctx.loadedModelFile,model,action,selection:selected});
      const endpoint=keyOf(new URL(ctx.editorEndpoint('resultResolve'),location.href));
      const original=reads.get(endpoint+'#'+await fingerprint(JSON.stringify(body)));
      if(original) reads.set(endpoint+'#'+await fingerprint(JSON.stringify(revisit)),original);
    } else {
      for(const dataset of resolved.datasets || [])
        if(!dataset.missing) await view.prepareDataset(dataset,action,model);
    }
  }
}

// Retry only idempotent file reads, including a connection dropped mid-body.
// Prefer the static files the editor already loaded. Always recheck the model.
async function readExportFile(url, cache='force-cache'){
  for(let attempt=0; ;attempt++){
    let response;
    try{
      response=await nativeFetch(url,{cache});
      if(response.ok) return await response.blob();
      throw Error('HTTP '+response.status);
    }catch(error){
      const transient=!response || response.ok || [408,409,429,500,502,503,504].includes(response.status);
      if(!transient || attempt===2) throw Error('Cannot read '+keyOf(url)+' ('+error.message+')');
      await new Promise(resolve=>setTimeout(resolve,350*(attempt+1)));
      cache='no-store';
    }
  }
}

async function collect(path) {
  const files = Object.create(null);
  const resources = new Set(performance.getEntriesByType('resource').map(entry=>entry.name));
  const urls = [...resources].map(name=>new URL(name)).filter(url=>
    url.origin===location.origin && (/^\/(components|applications)\//.test(url.pathname) ||
    url.pathname==='/module.module' || url.pathname.includes('/.applications/') || schemaPaths.has(url.pathname) ||
     url.pathname === '/api/scoped-applications') &&
    (url.pathname === '/api/scoped-applications' || /\.(js|css|json|module|method|task|wasm|svg|png|woff2?)$/i.test(url.pathname)));
  const queue = [...urls];
  async function collectNext(){
    while(queue.length){
      const url=queue.pop();
      files[keyOf(url)]=await dataUrl(await readExportFile(url));
    }
  }
  await Promise.all(Array.from({length:2},collectNext));
  // The shared About dialog normally requests these only when opened.
  // Include just its display metadata, even if Help was never visited.
  for(const [url,fields] of [
    ['/components/module/generated/frontend-build.json',['format','revision','mode','reactVersion']]
  ]){
    try{
      const data=JSON.parse(await (await readExportFile(url,'no-store')).text());
      files[url]=await dataUrl(new Blob([JSON.stringify(data,fields)],{type:'application/json'}));
    }catch{
      // Missing optional build metadata must not prevent document export.
      files[url]=await dataUrl(new Blob(['{}'],{type:'application/json'}));
    }
  }
  let found=false;
  for(const [key,pending] of reads){
    const url=new URL(key,location.href);
    if(url.pathname==='/api/model'){
      const p=url.searchParams;
      const model=[p.get('folder'),p.get('file')].filter(s=>s && s!=='.').join('/');
      if(model!==path) continue;
      found=true;
    }
    const blob=await pending;
    if(!blob) throw Error('Incomplete read of '+keyOf(url)+'. Reload the document and try again.');
    if(url.pathname==='/api/model'){
      const current=await readExportFile(url,'no-store');
      if(JSON.parse(await current.text()).contentHash!==JSON.parse(await blob.text()).contentHash)
        throw Error('The saved file has changed. Reload before exporting.');
    }
    files[key]=await dataUrl(blob);
  }
  if(!found) throw Error('Reload the saved document before exporting.');
  return {files,commands:[...commands],path,interpreter};
}

// Single-entry ZIP32. Keep data embedded so file:// needs no sibling reads.
async function viewerZip(html) {
  const input = new TextEncoder().encode(html);
  if (input.length >= 0xffffffff) throw Error('Viewer exceeds the ZIP32 size limit.');
  const table = Uint32Array.from({length:256}, (_,n)=>{
    for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0);
    return n;
  });
  let crc = 0xffffffff;
  for(const byte of input) crc = table[(crc^byte)&255]^(crc>>>8);
  let compressor;
  try { compressor = new CompressionStream('deflate-raw'); }
  catch { /* Older browsers can still produce a stored ZIP entry. */ }
  const source = new Blob([input]);
  const payload = compressor
    ? await new Response(source.stream().pipeThrough(compressor)).blob()
    : source;
  const filename = new TextEncoder().encode('index.html');
  const now = new Date();
  const time = now.getHours()<<11 | now.getMinutes()<<5 | now.getSeconds()>>1;
  const date = (now.getFullYear()-1980)<<9 | (now.getMonth()+1)<<5 | now.getDate();
  const header = new Uint8Array(30+filename.length);
  const local = new DataView(header.buffer);
  local.setUint32(0,0x04034b50,true);
  local.setUint16(4,20,true);
  local.setUint16(8,compressor ? 8 : 0,true);
  local.setUint16(10,time,true);
  local.setUint16(12,date,true);
  local.setUint32(14,~crc,true);
  local.setUint32(18,payload.size,true);
  local.setUint32(22,input.length,true);
  local.setUint16(26,filename.length,true);
  header.set(filename,30);

  // One central directory record pointing at local offset zero.
  const directory = new Uint8Array(46+filename.length);
  const central = new DataView(directory.buffer);
  central.setUint32(0,0x02014b50,true);
  central.setUint16(4,20,true);
  directory.set(header.subarray(4,30),6);
  directory.set(filename,46);
  const end = new DataView(new ArrayBuffer(22));
  if(header.length+payload.size+directory.length+22 >= 0xffffffff)
    throw Error('Archive exceeds the ZIP32 size limit.');
  end.setUint32(0,0x06054b50,true);
  end.setUint16(8,1,true);
  end.setUint16(10,1,true);
  end.setUint32(12,directory.length,true);
  end.setUint32(16,header.length+payload.size,true);
  return new Blob([header,payload,directory,end],{type:'application/zip'});
}

export function installExport(container,editor,insert){
  const anchor=container.querySelector('#save-as');
  if (offline) return;
  // The editor capability is known only after mounting. Drop the startup
  // recording for any surface that doesn't provide the export action.
  if (!anchor && !insert) {
    if (globalThis.fetch === recordingFetch) globalThis.fetch = previousFetch;
    reads.clear();
    commands.clear();
    return;
  }
  const button=document.createElement('button');
  button.id='export-html';
  button.type='button';
  button.className='button';
  button.textContent='Export HTML (.zip)…';
  if(insert)insert(button);else anchor.after(button);
  button.onclick=async()=>{
    const path=new URL(location.href).searchParams.get('model');
    if(!path || path!==initialPath || editor?.hasUnsavedChanges?.()) return alert('Save and reload the document before exporting.');
    button.disabled=true;
    const status=document.createElement('div');
    status.style.cssText='position:fixed;bottom:24px;right:24px;background:#153453;color:white;padding:12px 20px;border-radius:6px;z-index:100000';
    status.textContent='Collecting offline files…';
    document.body.append(status);
    try{
      await editor?.collectExportResults?.();
      const view=editor?.exportView?.();
      const bundle=await collect(path);
      if(view)bundle.view=view;
      const link=document.createElement('a');
      link.download=path.split('/').pop().replace(/\.(?:json|module|method|task)$/i,'')+'.zip';
      status.textContent='Compressing offline viewer…';
      link.href=URL.createObjectURL(await viewerZip(standalone(bundle)));
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    } catch(error){alert('Export failed. '+error.message)}
    finally{button.disabled=false;status.remove()}
  };
}

// Bootstrap the same loader in an isolated, serverless document.
async function replay(fingerprint){
  globalThis.__fullmetaOffline=true;
  const {files,path,commands,interpreter,view}=JSON.parse(document.getElementById('bundle').textContent);
  const origin='https://workspace.invalid';
  globalThis.__fullmetaView=view;
  const page=origin+'/loader.html?model='+encodeURIComponent(path)+(interpreter?'&interpreter='+encodeURIComponent(interpreter):'');
  const decode=url=>Uint8Array.from(atob(url.split(',')[1]),s=>s.charCodeAt(0));
  const text=url=>new TextDecoder().decode(decode(url));
  const key=input=>{
    const url=new URL(input.url || input,page);
    return url.pathname+url.search;
  };
  globalThis.fetch=async(input,init)=>{
    const id=key(input);
    const method=init?.method || input.method || 'GET';
    const recorded=method==='POST' && typeof init?.body==='string' ? id+'#'+await fingerprint(init.body) : id;
    if((method==='GET' || recorded!==id) && Object.hasOwn(files,recorded)){
      const data=files[recorded];
      const response=new Response(decode(data),{headers:{'Content-Type':data.slice(5,data.indexOf(';'))}});
      Object.defineProperty(response,'url',{value:origin+id});
      return response;
    }
    if(method==='POST' && id.startsWith('/api/kernel/command/run?') && commands.includes(id+' '+await fingerprint(init.body)))
      return Response.json({success:true});
    console.warn('Offline: unavailable',method,id);
    return Response.json({error:'Unavailable in offline viewer'},{status:403});
  };
  const imports={'@fullmeta/':origin+'/components/'};
  for(const [id,data] of Object.entries(files)){
    if(id.endsWith(".json")) imports[origin+id]=URL.createObjectURL(new Blob([decode(data)],{type:"application/json"}));
    if(!/\.js(?:\?|$)/.test(id)) continue;
    const url=origin+id;
    const source=text(data)
      .replaceAll('"/components/module/shared/brand-icon.svg"',JSON.stringify(files['/components/module/shared/brand-icon.svg'] || ''))
      .replace(/\bimport\.meta\.url\b/g,JSON.stringify(url))
      .replace(/\b((?:from|import)\s*(?:\(\s*)?)(['"])(\.{1,2}\/[^'"\n]+|\/[^'"\n]+)\2/g,
        (_,prefix,quote,spec)=>prefix+quote+new URL(spec,url).href+quote)
      .replace(/(?<![\w$.])location\.origin\b/g,JSON.stringify(origin))
      .replace(/(?<![\w$.])location\.href\b/g,JSON.stringify(page))
      .replace(/(?<![\w$.])location\.search\b/g,JSON.stringify(new URL(page).search));
    imports[url]=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  }
  for(const [url,blob] of Object.entries(imports)){
    const base=origin+'/components/';
    if(url.startsWith(base)) imports['@fullmeta/'+url.slice(base.length)]=blob;
  }
  const map=document.createElement('script');
  map.type='importmap';
  map.textContent=JSON.stringify({imports});
  document.head.append(map);
  function asset(id){
    const data=files[id];
    if(!data || !id.endsWith('.css'))return data;
    const css=text(data).replace(/@import\s+(?:url\()?['"]([^'"]+)['"]\)?\s*;/g,(_,ref)=>{
      const child=new URL(ref,origin+id);
      return files[child.pathname]?text(files[child.pathname]):'';
    });
    return URL.createObjectURL(new Blob([css],{type:'text/css'}));
  }
  const href=Object.getOwnPropertyDescriptor(HTMLLinkElement.prototype,'href');
  Object.defineProperty(HTMLLinkElement.prototype,'href',{...href,set(value){
    href.set.call(this,asset(key(value)) || value);
  }});
  history.replaceState=()=>{};
  window.open=()=>null;
  const viewerStyle=document.createElement('style');
  viewerStyle.textContent='.app-topbar .app-file-menu:not(#view-menu):not(#help-menu),#help-menu button:not(#help-about),#schema-authoring-workflow,#model-edit-state{display:none!important}';
  document.head.append(viewerStyle);
  // Leave the editor layout intact. Stop shared action clicks before handlers
  // create progress UI, including buttons rendered after a tree selection.
  const inactive='a,#validate,[data-model-editor-selection-action],[id$="-run-study"],[id$="-clear-results"],[data-action="run-study"]';
  document.addEventListener('click',event=>{
    if(!event.target.closest(inactive)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  },true);
  document.addEventListener('keydown',event=>{
    if((event.ctrlKey||event.metaKey)&&/^[sno]$/i.test(event.key)){event.preventDefault();event.stopImmediatePropagation()}
  },true);
  await import(origin+'/components/module/runtime/loader.js');
  const brand=document.querySelector('.brand-sub');
  if(brand)brand.textContent='Offline viewer';
  const dialog=document.querySelector('#help-dialog');
  if(dialog){
    const note=document.createElement('p');
    note.id='offline-viewer-note';
    note.style.cssText='margin:0;padding:12px 18px;border-top:1px solid var(--border)';
    note.textContent='This interactive document was exported from FullMeta. Simulations and other server operations are unavailable offline.';
    dialog.append(note);
    dialog.setAttribute('aria-describedby',note.id);
  }

}

function standalone(bundle){
  const json=JSON.stringify(bundle).replaceAll('<','\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; connect-src blob:; worker-src 'none'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>FullMeta · Offline</title>
<style>html,body,#editor-host{margin:0;width:100%;height:100%;overflow:hidden;color-scheme:dark;font:13px system-ui;background:#0b1018;color:#edf4fb}</style>
</head><body><div id="editor-host">Opening offline document…</div>
<script type="application/json" id="bundle">${json}</script>
<script>(${replay.toString()})(${fingerprint.toString()}).catch(error=>{document.getElementById('editor-host').textContent=error.message;console.error(error)})</script></body></html>`;
}
