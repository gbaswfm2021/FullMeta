import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {compileDeclarativeValidation} from '@fullmeta/core/validation/declarative-rules.js';
const read=p=>JSON.parse(readFileSync(p,'utf8'));
export function sync(section,{scenarioRoot=fileURLToPath(new URL('../',import.meta.url)),check=true}={}){
 const dir=join(scenarioRoot,'src','scenarios');
 const common=section==='thermal'?read(join(scenarioRoot,'validation','thermal-common.json')).rows:[];
 for(const row of read(join(dir,'registry.json')).packages){
  if(!/^[a-z0-9_-]+\.json$/.test(row.file))throw Error('Invalid scenario path');
  const file=join(dir,row.file),pkg=read(file);
  const key=section==='order'?'x-fullmeta-metadataValidation':'x-fullmeta-rules';
  const program=pkg.schemaContributions[key],records=program.declarative.obligations;
  const before=JSON.stringify(records);
  if(section==='order')for(const r of records){
   if(!r.id.startsWith('formulation_order_'))continue;
   const orders=pkg.capabilities.mesh.fieldFormulations[r.id.slice('formulation_order_'.length)]?.elementOrders;
   if(orders)r.constraint.other.literal=orders;
  }
  if(section==='boundary')for(const [field,kinds] of Object.entries(pkg.boundaryInputs||{})){
   for(const [kind,settings] of Object.entries(kinds)){
    const n=settings?.prescribed?.vector?.components;
    if(!Number.isInteger(n))continue;
    const rule=records.find(r=>r.id==='boundary_vector_count_'+pkg.id.replaceAll('-','_')+'_'+field+'_'+kind);
    if(!rule||rule.constraint.type!=='countRange'||rule.constraint.minimum!==rule.constraint.maximum)continue;
    if(rule.constraint.minimum!==n||rule.constraint.maximum!==n){
     rule.constraint.minimum=rule.constraint.maximum=n;
     rule.diagnostic.message=rule.diagnostic.message.replace(/exactly \d+ components/,'exactly '+n+' components');
    }
   }
  }
  if(section==='thermal'&&records.some(r=>r.id==='thermal_study_type')){
   for(const {obligation} of common){
    const i=records.findIndex(r=>r.id===obligation.id);
    if(i<0)throw Error('Missing shared obligation '+obligation.id);
    records[i]=obligation;
   }
  }
  if(section==='transient'){
   for(const scope of ['global','pointwise']){
    const id=scope+'_definition_expressions_transient';
    if(!records.some(x=>x.id===id&&x.constraint&&x.when))throw Error('Missing transient expression scope for '+id);
   }
  }
  const changed=before!==JSON.stringify(records)&&!equal(JSON.parse(before),records);
  if(changed&&check)throw Error('Validation stale: '+file);
  if(changed){
   const original=JSON.parse(before);
   for(let i=0;i<records.length;i++){
    if(equal(records[i],original[i]))continue;
    const compile=r=>compileDeclarativeValidation([r],{programKey:key})[0];
    const prior=compile(original[i]);
    const index=program.rules.findIndex(r=>equal(r,prior));
    if(index<0)throw Error('Cannot identify compiled rule '+records[i].id);
    program.rules[index]=compile(records[i]);
   }
   writeFileSync(file,JSON.stringify(pkg,null,2)+'\n');
  }
 }
}
