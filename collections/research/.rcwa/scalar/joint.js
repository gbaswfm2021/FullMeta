import {channel} from './observables.js';

// Absolute power (fraction), wrapped phase (degrees), absolute complex field.
const presets={Preview:[.01,5,.05],Standard:[.005,1,.01],Research:[.001,.2,.002]};
export function policy(s){
  const name=s.criterion??'Power only';
  if(name==='Power only')return null;
  if(name!=='Custom'&&!Object.hasOwn(presets,name))throw Error('Unknown convergence criterion');
  const [power,phase,field]=name==='Custom'?[s.tolerance,s.phaseTolerance??1,s.fieldTolerance??.01]:presets[name];
  const floor=s.phaseFloor??1e-6;
  if(![power,phase,field,floor].every(x=>Number.isFinite(x)&&x>0)||power>1||phase>180||floor<1e-12)
    throw Error('Check power, phase, complex field tolerances and phase floor');
  return {name,power,phase,field,floor,steps:3};
}

export function compareSteps(previous,current,powerDelta,s,limits,analyzer){
  const side=s.metric.at(-1);
  let phaseDelta=0,fieldDelta=0,undefinedCount=0,closedCount=0;
  const get=sample=>{
    const order=sample.orders.find(o=>o.m===s.targetOrder&&(o.n===undefined||o.n===s.targetY));
    if(!order)throw Error('Missing convergence order');
    return channel(sample,order,side,analyzer==='Both'?sample.polarization:analyzer);
  };
  if(!current.length||previous.length!==current.length)throw Error('Inconsistent frequency grid');
  current.forEach((sample,i)=>{
    if(previous[i].frequencyHz!==sample.frequencyHz)throw Error('Frequency changed between truncations');
    const a=get(previous[i]),b=get(sample);
    if(a.amplitude===null||b.amplitude===null){closedCount++;return;}
    const [x,y]=a.pair,[u,v]=b.pair;
    if(![x,y,u,v].every(Number.isFinite))throw Error('Nonfinite complex coefficient');
    fieldDelta=Math.max(fieldDelta,Math.hypot(u-x,v-y));
    if(Math.min(a.amplitude,b.amplitude)<limits.floor){undefinedCount++;return;}
    const d=Math.abs(b.phase-a.phase);
    phaseDelta=Math.max(phaseDelta,Math.min(d,360-d));
  });
  const valid=!closedCount&&!undefinedCount;
  return {phaseDelta:valid?phaseDelta:null,fieldDelta:closedCount?null:fieldDelta,undefinedCount,closedCount,
    passed:valid&&powerDelta<=limits.power&&fieldDelta<=limits.field&&phaseDelta<=limits.phase};
}
