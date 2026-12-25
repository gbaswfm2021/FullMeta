/** Mount a separate, visible FullMeta editor without opening another browser tab. */
export async function mountEmbeddedEditor(container,{modelPath,timeoutMs=60000,onVisibilityChange=()=>{},onOperation=()=>{}}={}) {
  if (!(container instanceof Element) || !container.isConnected || !container.getClientRects().length
    || container.getBoundingClientRect().width<=0 || container.getBoundingClientRect().height<=0
    || getComputedStyle(container).visibility==='hidden')
    throw new Error('The embedded editor needs a visible, connected container.');
  if (typeof modelPath!=='string' || !modelPath.endsWith('.json') || /[\\?#:]/.test(modelPath)
    || modelPath.startsWith('/') || modelPath.split('/').some(part=>!part||part==='.'||part==='..'))
    throw new Error('Choose a canonical workspace JSON document.');
  const token=crypto.randomUUID().replaceAll('-',''),frame=document.createElement('iframe');
  frame.title='FullMeta method editor';frame.style.cssText='width:100%;height:100%;border:0;display:block';
  const url=new URL('../../../embedded-editor.html',import.meta.url);url.searchParams.set('model',modelPath);url.searchParams.set('session',token);
  if (!Number.isFinite(timeoutMs) || timeoutMs<=0 || typeof onVisibilityChange!=='function' || typeof onOperation!=='function')
    throw new Error('Choose a positive startup timeout and valid embedded-editor callbacks.');
  const pending=new Map(),visibilityWaiters=new Set();
  let sequence=0,closed=false,ready=false,loadCount=0,resolveReady,rejectReady,layoutVisible=true,
    intersectVisible=typeof IntersectionObserver!=='function',visible=typeof IntersectionObserver!=='function',lastObservedOperation=null;
  const opened=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
  const failAll=error=>{for(const entry of pending.values())entry.reject(error);pending.clear();};
  let observer,resizeObserver,intersectionObserver,visibilityCheck=0;
  const cleanup=()=>{window.removeEventListener('message',onMessage);observer?.disconnect();resizeObserver?.disconnect();
    intersectionObserver?.disconnect();if(visibilityCheck)cancelAnimationFrame(visibilityCheck);};
  const abort=error=>{if(closed)return;closed=true;cleanup();
    rejectReady(error);failAll(error);for(const waiter of visibilityWaiters)waiter.reject(error);visibilityWaiters.clear();};
  const updateVisibility=()=>{const next=layoutVisible&&intersectVisible;if(next===visible)return;visible=next;
    try{onVisibilityChange(visible);}catch{/* An observer callback must not break the editor session. */}
    if(visible){for(const waiter of visibilityWaiters)waiter.resolve();visibilityWaiters.clear();}};
  const checkVisibility=()=>{
    visibilityCheck=0;if(!ready||closed)return;
    const bounds=frame.getBoundingClientRect();
    let node=frame,shown=frame.isConnected&&bounds.width>0&&bounds.height>0;
    let left=Math.max(0,bounds.left),right=Math.min(innerWidth,bounds.right),top=Math.max(0,bounds.top),bottom=Math.min(innerHeight,bounds.bottom);
    while(shown&&node instanceof Element){const style=getComputedStyle(node);
      shown=!node.hidden&&style.display!=='none'&&style.visibility!=='hidden'&&Number(style.opacity)!==0;
      if(node!==frame&&/(hidden|clip|scroll|auto)/.test(`${style.overflowX} ${style.overflowY}`)){
        const clip=node.getBoundingClientRect();left=Math.max(left,clip.left);right=Math.min(right,clip.right);top=Math.max(top,clip.top);bottom=Math.min(bottom,clip.bottom);
      }
      node=node.parentElement;
    }
    layoutVisible=shown&&right>left&&bottom>top;updateVisibility();
  };
  const scheduleVisibilityCheck=()=>{if(ready&&!closed&&!visibilityCheck)visibilityCheck=requestAnimationFrame(checkVisibility);};
  const onMessage=event=>{
    const data=event.data;
    if(event.origin!==location.origin || event.source!==frame.contentWindow || data?.format!=='fullmeta-embedded-editor/1' || data.token!==token)return;
    if(data.event==='ready'){if(!ready){ready=true;scheduleVisibilityCheck();resolveReady();}return;}
    if(data.event==='failed'){abort(new Error(data.message||'The embedded editor could not open.'));return;}
    if(data.event==='operation' && pending.has(data.requestId)){
      lastObservedOperation=structuredClone(data.operation);try{onOperation(lastObservedOperation);}catch{/* Observers do not own the operation. */}return;
    }
    const entry=pending.get(data.requestId);if(!entry)return;pending.delete(data.requestId);
    if(data.error){const error=new Error(data.error.message||'Embedded editor request failed.');Object.assign(error,data.error);entry.reject(error);}
    else entry.resolve(data.value);
  };
  frame.addEventListener('load',()=>{if(++loadCount>1)abort(new Error('The embedded editor navigated away.'));});
  observer=new MutationObserver(records=>{if(ready&&!frame.isConnected){abort(new Error('The embedded editor was removed. Its native operation may still be running; reconcile it before resuming.'));return;}
    if(records.some(record=>record.type==='childList'||record.target.contains?.(frame)))scheduleVisibilityCheck();});
  observer.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style','hidden','open']});
  if(typeof ResizeObserver==='function'){resizeObserver=new ResizeObserver(scheduleVisibilityCheck);resizeObserver.observe(frame);}
  if(typeof IntersectionObserver==='function'){
    intersectionObserver=new IntersectionObserver(entries=>{const entry=entries.find(item=>item.target===frame);if(entry){intersectVisible=entry.isIntersecting;updateVisibility();}});
    intersectionObserver.observe(frame);
  }
  window.addEventListener('message',onMessage);frame.src=url.href;container.append(frame);
  const timer=setTimeout(()=>rejectReady(new Error('The embedded editor did not become ready.')),timeoutMs);
  try {await opened;} catch(error){abort(error);frame.remove();throw error;} finally {clearTimeout(timer);}
  function request(method,fields={}){
    if(closed||!ready||!frame.isConnected) return Promise.reject(new Error('The embedded editor is no longer available.'));
    checkVisibility();
    if(!visible && !['inspect','snapshot','dispose'].includes(method) && !(method==='dispatch'&&fields.command==='operation.cancel'))
      return Promise.reject(new Error('Make the embedded editor visible before starting or changing work.'));
    const requestId=`${++sequence}`;
    return new Promise((resolve,reject)=>{pending.set(requestId,{resolve,reject});
      frame.contentWindow.postMessage({format:'fullmeta-embedded-editor/1',token,requestId,method,...fields},location.origin);});
  }
  return Object.freeze({
    inspect:()=>request('inspect'),snapshot:()=>request('snapshot'),
    dispatch:(command,args,expectedRevision)=>request('dispatch',{command,args,expectedRevision}),
    nativeAction:(action,expectedRevision)=>request('nativeAction',{action,expectedRevision}),
    async dispose(){if(closed)return;await request('dispose');closed=true;cleanup();const error=new Error('The embedded editor was closed.');failAll(error);
      for(const waiter of visibilityWaiters)waiter.reject(error);visibilityWaiters.clear();frame.remove();},
    waitUntilVisible:()=>{if(ready&&!closed)checkVisibility();return closed?Promise.reject(new Error('The embedded editor is no longer available.'))
      :visible?Promise.resolve():new Promise((resolve,reject)=>visibilityWaiters.add({resolve,reject}));},
    get visible(){return visible;},get lastObservedOperation(){return lastObservedOperation&&structuredClone(lastObservedOperation);},
    get element(){return frame;},
  });
}
