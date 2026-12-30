import {operatorFile} from './operators.mjs';
import {catalogOf} from './model.js';

export async function discoverScenarios(request=fetch){
  const folder=new URL('./scenarios/',import.meta.url);
  const query=new URL('/api/workspace/files',folder);
  query.searchParams.set('folder',decodeURIComponent(folder.pathname.slice(1,-1)).replace(/^applications\/rcwa\//,'collections/research/.rcwa/'));
  query.searchParams.set('extensions','*');
  query.searchParams.set('showHidden','1');
  const files=[],operators=new Set();
  let offset=0;
  do{
    query.searchParams.set('offset',offset);
    const response=await request(query,{cache:'no-store'});
    if(!response.ok)throw Error('Cannot list scalar scenarios: HTTP '+response.status);
    const page=await response.json();
    for(const {name} of page.files){
      if(/^[a-zA-Z0-9_-]+\.json$/.test(name))files.push(name);
      if(name.endsWith('.operator.mjs'))operators.add(name);
    }
    if(page.nextOffset==null)break;
    if(!(page.nextOffset>offset))throw Error('Invalid scenario listing');
    offset=page.nextOffset;
  }while(true);
  const candidates=await Promise.all(files.sort().map(async name=>{
    try{
      const response=await request(new URL(name,folder),{cache:'no-store'});
      if(!response.ok)throw Error('HTTP '+response.status);
      const entry=await response.json(),file=operatorFile(entry);
      if(file&&(name!==entry.operator+'.json'||!operators.has(file)))
        throw Error('Missing or mismatched companion '+file);
      return {name,entry};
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
