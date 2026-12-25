// Only verified sources enter the active document's import map.
const installed=new Map();
export function installComponents(graph){
 if(!graph)return;
 const {entries,modules,sources}=graph, imports=Object.create(null);
 const key=path=>'@resource/'+path;
 for(const [path,text] of Object.entries(sources)){
   // Native module URLs preserve sibling paths in installed components.
   if(/^\.[^/]+\//.test(path)){
     const url=globalThis.__fullmetaOffline
       ? import.meta.resolve('@fullmeta/'+path.slice(1))
       : new URL('/components/'+path.slice(1),location.origin).href;
     installed.set(key(path),url);
     imports[key(path)]=url;
     continue;
   }
   const info=Object.values(modules).find(v=>v.entry===path);
   const parent=info?.parent && modules[info.parent]?.entry;
   const relative=name=>{
     if(name==='@fullmeta/parent'&&parent)return key(parent);
     const target=decodeURIComponent(new URL(name,new URL(path,'https://component.invalid/')).pathname.slice(1));
     if(!Object.hasOwn(sources,target))throw Error('Undeclared module '+target);
     return key(target);
   };
   const source=text.replace(/(\bfrom\s*['"])(\/components\/)/g,(_,q,path)=>q+location.origin+path).replace(/\b((?:from|import)\s*(?:\(\s*)?)(['"])(\.{1,2}\/[^'"\n]+|@fullmeta\/parent)\2/g,
       (_,pre,q,s)=>pre+q+relative(s)+q)
       +(parent?'\nexport * from '+JSON.stringify(key(parent))+';':'');
   if(!installed.has(key(path))){
     const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
     installed.set(key(path),url);imports[key(path)]=url;
   }
 }
 for(const [name,file] of Object.entries(entries)){
   if(!file)continue;
   const id='@fullmeta/'+name,url=installed.get(key(modules[file].entry));
   // A nearer approved module wins. Extensions inherit omitted modules
   // from their parent. Never expose an unverified local directory.
   let layer=file;
   while(layer){
     const folder=layer.replace(/(^|\/)([^/]+)\.(?:module|method|task)$/, '$1.$2/');
     if(!folder.startsWith('.')) {
       for(const path of Object.keys(sources)){
         if(path.startsWith(folder)) imports[id+'/'+path.slice(folder.length)]??=installed.get(key(path));
       }
     }
     layer=modules[layer]?.parent;
   }
   if(installed.has(id)&&installed.get(id)!==url)throw Error('Conflicting component '+name+'. Open this document in its own tab.');
   if(!installed.has(id)){installed.set(id,url);imports[id]=url;}
 }
 if(!Object.keys(imports).length)return;
 const script=document.createElement('script');
 script.type='importmap';
 script.textContent=JSON.stringify({imports});
 document.head.append(script);
}
