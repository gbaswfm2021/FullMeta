import {inspectExpression,evaluateComplexAst} from '@fullmeta/core/core-rust/js/api.js';

export function validateExpressions(settings,globals,study){
  const symbols=new Set([...globals.map(g=>g.symbol),...settings.variables.map(v=>'par_'+v.name),'pi','i']);
  if(study.type==='transient')symbols.add('t');
  if(study.type==='frequencyDomain')symbols.add('frequency_Hz');
  if(settings.evaluationCases)symbols.add('par_'+settings.evaluationCases.parameter);
  for(const text of [settings.objective,...(settings.limits??[]).map(l=>l.expression)]){
    if(!text?.trim())throw Error('Enter an objective or constraint expression.');
    const expr=inspectExpression(text);
    for(const name of expr.symbols)if(!symbols.has(name))throw Error('Unknown objective or constraint input '+name+' for study '+study.id+'.');
  }
  for(const rule of settings.limits??[]){
    if(!['<=','>=','='].includes(rule.relation)||!Number.isFinite(rule.limit)||!Number.isFinite(rule.weight)||rule.weight<=0)
      throw Error('Each constraint requires a relation, finite limit and positive penalty weight.');
  }
  const count=study[study.type]?.modeCount??study.time?.outputTimes?.length??(['stationary','frequencyDomain'].includes(study.type)&&!study.parameterSweep?1:undefined);
  if(settings.reduction==='Index'&&(!Number.isSafeInteger(settings.sampleIndex)||settings.sampleIndex<1||settings.sampleIndex>count))
    throw Error('Select a valid one-based sample number.');
  if(count>1&&(settings.reduction??'Single')==='Single')throw Error('Choose how to reduce the '+count+' samples to one objective.');
}

function compile(text,headers,parameters){
  const {tree,symbols}=inspectExpression(text);
  const bindings=symbols.map(key=>{
    if(key==='pi')return [key,()=>[Math.PI,0]];
    if(key==='i')return [key,()=>[0,1]];
    if(key.startsWith('par_')&&Object.hasOwn(parameters,key.slice(4)))return [key,()=>[parameters[key.slice(4)],0]];
    if(key==='frequency_Hz'&&!headers.includes(key)&&headers.includes('frequency_GHz'))return [key,r=>[r.frequency_GHz*1e9,0]];
    const direct=headers.includes(key),re=headers.includes(key+'_re'),im=headers.includes(key+'_im');
    if((direct&&(re||im))||(!direct&&!(re&&im)))throw Error('The FEM CSV does not contain one unambiguous global variable '+key+'.');
    return [key,direct?r=>[r[key],0]:r=>[r[key+'_re'],r[key+'_im']]];
  });
  return row=>{
    if(bindings.length===1&&text===bindings[0][0])return bindings[0][1](row);
    const result=evaluateComplexAst(tree,Object.fromEntries(bindings.map(([k,f])=>[k,f(row)])));
    return [result.re,result.im];
  };
}
export function responses(rows,headers,settings,proposal){
  const parameters=proposal?.parameters??{};
  const fn=compile(settings.objective,headers,parameters);
  const values=rows.map(row=>{
    const [re,im]=fn(row);
    if(!Number.isFinite(re)||!Number.isFinite(im))throw Error('Invalid FEM sample.');
    switch(settings.component??'Require real'){
      case 'Real':return re;
      case 'Imaginary':return im;
      case 'Magnitude':return Math.hypot(re,im);
      case 'Require real':if(!im)return re;
        throw Error('A complex global variable needs an explicitly real FEM expression or a selected component.');
      default:throw Error('Unknown complex component.');
    }
  });
  const constraints=(settings.limits??[]).map(rule=>{
    const evaluate=compile(rule.expression,headers,parameters);
    let violation=0;
    for(const row of rows){
      const [re,im]=evaluate(row);
      if(!Number.isFinite(re)||!Number.isFinite(im)||Math.abs(im)>1e-12*Math.max(1,Math.abs(re)))throw Error('Constraints require finite real values.');
      const d=re-rule.limit;
      violation=Math.max(violation,rule.relation==='<='?d:rule.relation==='>='?-d:Math.abs(d));
    }
    return {...rule,violation,penalty:rule.weight*violation**2};
  });
  return {values,constraints};
}

export function applyPenalty(scalar,constraints,direction){
  if(!constraints.length)return scalar;
  const penalty=constraints.reduce((s,c)=>s+c.penalty,0);
  const value=scalar.value+(direction==='maximize'?-1:1)*penalty;
  if(!Number.isFinite(value))throw Error('Constraint penalty overflow.');
  return {...scalar,rawValue:scalar.value,value,penalty,constraints,feasible:constraints.every(c=>c.violation===0)};
}
