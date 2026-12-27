import {readFileSync} from 'node:fs';
import {solveScalar} from './engine.mjs';
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const rows=[];
for(const [scenario,example] of Object.entries(read('examples/index.json'))){
  const s=read('scenarios/'+scenario+'.json'), task=read('examples/'+example+'.json');
  const result=solveScalar(s,task);
  for(const {frequencyHz,R,T,absorption} of result.samples){
    rows.push({scenario,field:s.field,frequencyHz,R:R.toFixed(9),T:T.toFixed(9),
      '1-R-T':absorption.toExponential(3)});
  }
}
console.table(rows);
