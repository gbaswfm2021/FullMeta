// Shared lifecycle for registered editor widgets, including failed mounts.
const active = new WeakSet();
export async function mountSurface(container, moduleUrl, styles, className, setup) {
  const doc=container.ownerDocument;
  if(active.has(doc)) throw Error('An editor is already mounted on this page.');
  active.add(doc);
  const cleanups=[];
  let disposed=false;
  const onDispose=callback=>cleanups.push(callback);
  const dispose=()=>{
    if(disposed)return;
    disposed=true;
    try {
      for(const release of cleanups.reverse()) {
        try {release();} catch(error){console.error('Editor cleanup failed',error);}
      }
    } finally {
      container.classList.remove(className);
      container.replaceChildren();
      active.delete(doc);
    }
  };
  try {
    await Promise.all(styles.map(path=>new Promise((resolve,reject)=>{
      const link=doc.createElement('link');
      link.rel='stylesheet';link.href=path.startsWith('@fullmeta/') ? import.meta.resolve(path) : new URL(path,moduleUrl).href;
      link.onload=resolve;link.onerror=()=>reject(Error('Could not load editor stylesheet '+path));
      onDispose(()=>link.remove());
      doc.head.append(link);
    })));
    container.classList.add(className);
    const editor=await setup(onDispose);
    return Object.freeze({...editor,dispose});
  } catch(error){dispose();throw error;}
}
