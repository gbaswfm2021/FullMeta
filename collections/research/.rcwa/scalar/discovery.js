import {catalogOf} from './model.js';

export async function discoverScenarios(){
  const folder=new URL('./scenarios/',import.meta.url);
  const query=new URL('/api/workspace/files',folder);
  query.searchParams.set('folder',decodeURIComponent(folder.pathname.slice(1,-1)).replace(/^applications\/rcwa\//,'collections/research/.rcwa/'));
  query.searchParams.set('extensions','*');
  query.searchParams.set('showHidden','1');
  const files=[];
  let offset=0;
  do{
    query.searchParams.set('offset',offset);
    const response=await fetch(query,{cache:'no-store'});
    if(!response.ok)throw Error('Cannot list scalar scenarios: HTTP '+response.status);
    const page=await response.json();
    files.push(...page.files.map(f=>f.name).filter(n=>/^[a-zA-Z0-9_-]+\.json$/.test(n)));
    if(page.nextOffset==null)break;
    if(!(page.nextOffset>offset))throw Error('Invalid scenario listing');
    offset=page.nextOffset;
  }while(true);
  const candidates=await Promise.all(files.sort().map(async name=>{
    try{
      const response=await fetch(new URL(name,folder),{cache:'no-store'});
      if(!response.ok)throw Error('HTTP '+response.status);
      return {name,entry:await response.json()};
    }catch(e){return {name,error:e.message};}
  }));
  const warnings=[],filesByEntry=new Map();
  for(const {name,entry,error} of candidates){
    if(error||!entry||typeof entry!=='object')warnings.push(name+': '+(error||'Expected a JSON object'));
    else filesByEntry.set(entry,name);
  }
  try{
    const catalog=catalogOf(filesByEntry.keys(),(entry,error)=>warnings.push(filesByEntry.get(entry)+': '+error.message));
    return {catalog,warnings};
  }catch(error){
    throw Error(warnings.join(' | ')||error.message);
  }
}
