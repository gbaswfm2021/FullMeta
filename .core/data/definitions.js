import {resolveParameterTable,inspectExpression,evaluateComplexDefinitions} from '../core-rust/js/api.js';

const constants=['i','pi','e'];
const funcs='abs acos asin atan ceil conj cos cosh exp floor im ln log log10 re sign sin sinh sqrt tan tanh pow min max'.split(' ');
export const reserved=names=>new Set([...constants,...funcs,...names,'constructor','prototype','__proto__']);
const complex=x=>typeof x==='number'?{re:x,im:0}:x;
const finite=z=>Number.isFinite(z?.re)&&Number.isFinite(z?.im);
export function resolveParameters(rows=[],names=[]){
 return resolveParameterTable(rows,[...reserved(names)],funcs);
}

// The real parameter resolver checks dimensions and returns SI values.
// Variables operate on complex numeric samples in units supplied by the caller.
export function compileDefinitions({parameters=[],variables=[]},names=[]){
 const used=reserved(names);
 for(const {symbol} of [...parameters,...variables]){
  if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(symbol)||used.has(symbol))throw Error('Invalid, reserved or duplicate symbol: '+symbol);
  used.add(symbol);
 }
 const values=resolveParameters(parameters,names);
 const base={i:{re:0,im:1},pi:complex(Math.PI),e:complex(Math.E)};
 for(const [k,v] of Object.entries(values))base[k]=complex(v.value);
 const definitions=new Map();
 for(const {symbol,expression} of variables){
  try{definitions.set(symbol,inspectExpression(expression))}
  catch(err){throw Error(symbol+': '+err.message)}
 }
 const ordered=[],active=new Set(),done=new Set();
 function visit(key){
  if(done.has(key))return;
  if(active.has(key))throw Error('Circular definition: '+key);
  const info=definitions.get(key);
  if(!info){
   if(!Object.hasOwn(base,key)&&!names.includes(key))throw Error('Unknown symbol: '+key);
   return;
  }
  active.add(key);
  for(const dep of info.symbols)visit(dep);
  active.delete(key);done.add(key);ordered.push([key,info.tree]);
 }
 for(const k of definitions.keys())visit(k);
 return sample=>{
  const symbols={...base};
  for(const k of names){
   const v=complex(sample[k]);
   if(!finite(v))throw Error('Missing or invalid sample: '+k);
   symbols[k]=v;
  }
  const result=evaluateComplexDefinitions(ordered,symbols);
  for(const [k] of ordered)if(!finite(result[k]))throw Error('Nonfinite result for '+k);
  return {...symbols,...result};
 };
}

