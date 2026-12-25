import {readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const kinds=new Set(['scalarSimplexP1','vectorSimplexP1','orientedTetrahedronNedelec','nonlinearTriangleP1','nonlinearSolidTetraP1','nonlinearSolidTetra','harmonicMixedP1']);
const directory=fileURLToPath(new URL('../src/scenarios/',import.meta.url));
export function scenarioIndexText(dir=directory){
 const rows=[],orders=new Set();
 for(const file of readdirSync(dir).sort()){
  if(file==='registry.json'||!file.endsWith('.json'))continue;
  const pkg=JSON.parse(readFileSync(join(dir,file),'utf8'));
  const {id,discovery={}}=pkg;
  if(pkg.contractVersion!=='fullmeta-fem-scenario/1'||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)||file!==id.replaceAll('-','')+'.json')throw Error('Expected safe scenario id and matching filename: '+file);
  const meta=pkg.schemaDocument?.['x-fem-scenario'];
  if(meta?.execution&&meta.solverModule)throw Error('execution and solverModule are mutually exclusive');
  if(meta?.execution&&!kinds.has(meta.execution.kind))throw Error('unsupported execution kind '+meta.execution.kind);
  if(discovery.order!==undefined){
   if(!Number.isSafeInteger(discovery.order)||orders.has(discovery.order))throw Error('Invalid or duplicate discovery.order');
   orders.add(discovery.order);
  }
  rows.push({id,file,default:discovery.default===true,order:discovery.order??Infinity});
 }
 if(rows.filter(r=>r.default).length!==1)throw Error('Exactly one default is required');
 return JSON.stringify({format:'fullmeta-fem-scenario-registry/1',packages:rows.sort((a,b)=>a.order-b.order).map(({order,...entry})=>entry)},null,2)+'\n';
}
export function generateScenarioIndex(dir=directory,{check=false}={}){
 const file=join(dir,'registry.json'),content=scenarioIndexText(dir);
 try{if(readFileSync(file,'utf8').trim()===content.trim())return false;}catch(e){if(e.code!=='ENOENT')throw e;}
 if(check)throw Error('Registry missing or stale');
 writeFileSync(file,content);return true;
}
