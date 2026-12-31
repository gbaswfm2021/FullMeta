import {vector,checkModalCapacity} from './operators.mjs';
import {policy,compareSteps} from './joint.js';
import {validateLattice} from './lattice.mjs';
import {settings,solveSettings} from './model.js';

function check(ok,message){if(!ok)throw Error(message);}
const integer=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
const mean=values=>values.reduce((a,b)=>a+b,0)/values.length;

const layerAxis=axis=>['Fill fraction','Y fill','Thickness / period'].includes(axis);
export function axisName(v){
  return v.axis+(layerAxis(v.axis)?' (layer '+v.layer+')':'');
}
export function planStudy(model,catalog){
  const {scenario,task}=settings(model,catalog);
  const s=model.study,mode=s.mode??'Spectrum';
  const maxwell=scenario.equation==='maxwell/1';
  const analyzer=maxwell?(s.analyzer??'Both'):'Both';
  if(maxwell){
    check(['Both','s','p'].includes(analyzer),'Choose a Maxwell output polarization');
    check(task.order<=48&&(mode!=='Convergence'||s.maxM<=48),'Maxwell supports M up to 48');
  }
  const planar=task.periodY!==undefined;
  if(planar)validateLattice(task,maxwell,scenario.factorization);
  checkModalCapacity(scenario,task);
  const plan={scenario,task,mode,analyzer};
  if(mode==='Spectrum')return plan;
  const convergence=mode==='Convergence',optimize=mode==='Optimization'||mode==='Multi-variable optimization';
  const multi=mode==='Multi-parameter sweep'||mode==='Multi-variable optimization';
  check(multi||convergence||optimize||mode==='Parameter sweep','Unknown study type');
  check(['Total T','Total R','Order T','Order R'].includes(s.metric),'Choose a power metric');
  const joint=convergence?policy(s):null;
  if(scenario.factorization==='mapped'&&(joint||s.metric.startsWith('Order')))
    check(s.targetOrder===0&&s.targetY===0,'Mapped Fourier reports only order (0,0)');
  if(joint||s.metric.startsWith('Order'))
    check(integer(s.targetOrder,-task.order,task.order),'Include the requested diffraction order in M');
  if(planar&&(joint||s.metric.startsWith('Order')))
    check(integer(s.targetY,-task.orderY,task.orderY),'Include the requested diffraction order n in My');
  let budget;
  if(convergence){
    if(joint)check(s.maxM>=task.order+joint.steps*s.stepM,'Joint convergence requires at least three increments');
    check(integer(s.stepM,1,48)&&integer(s.maxM,task.order+2*s.stepM,96),
      'Set the convergence limit at least two steps above the starting Fourier order M (maximum 96).');
    if(!joint)check(Number.isFinite(s.tolerance)&&s.tolerance>0&&s.tolerance<=1,'Use a power tolerance in (0, 1].');
    budget=1+Math.floor((s.maxM-task.order)/s.stepM);
    const delta=(budget-1)*s.stepM;
    const last={...task,order:task.order+delta,...(planar?{orderY:task.orderY+delta}:{})};
    if(planar)validateLattice(last,maxwell,scenario.factorization);
    checkModalCapacity(scenario,last);
  }else{
    const variables=multi?model.variables:[s];
    check(Array.isArray(variables)&&variables.length<=8,'Supply up to eight study variables');
    const axes=variables.filter(v=>v.axis!=='Disabled');
    check(axes.length>=(multi?2:1),'Enable at least two variables under Study variables');
    const targets=new Set();
    for(const v of axes){
      const {axis,layer,start,stop,count}=v;
      check(Number.isFinite(start)&&Number.isFinite(stop)&&Number.isFinite(stop-start)&&start<stop,'Set increasing, finite bounds');
      check(integer(count,multi?2:3,101),'Invalid number of grid points');
      if(layerAxis(axis)){
        check(integer(layer,1,task.layers.length),'Choose an existing layer (numbered from 1)');
        check(axis==='Thickness / period'||model.layers[layer-1].shape!=='Uniform','Uniform films have no fill fraction. Choose thickness or a patterned layer.');
        if(axis==='Y fill')check(planar&&task.layers[layer-1].shape==='Rectangle','Y fill requires a rectangular pillar');
        check(axis!=='Thickness / period'?start>=0&&stop<=1:start>0&&stop<=1e15,
          axis!=='Thickness / period'?'Fill bounds must lie in [0, 1]':'Thickness ratios must be positive and at most 1e15');
      }else if(axis==='Angle (deg)')check(start>-90&&stop<90,'Use angles strictly between -90 and 90 degrees');
      else check(axis==='Frequency scale'&&start>0,'Choose a valid variable and positive frequency scale');
      if(planar&&axis==='Angle (deg)')validateLattice({...task,angleDeg:1},maxwell,scenario.factorization);
      const target=axisName(v);
      check(!targets.has(target),'Duplicate study variable: '+target);
      targets.add(target);
    }
    plan.axes=axes.map(({axis,layer,start,stop,count})=>({axis,layer,start,stop,count}));
    if(optimize){
      check(integer(s.rounds,1,10)&&['Maximize','Minimize'].includes(s.goal),'Check refinement rounds and goal');
    }
    budget=axes.reduce((n,v)=>n*v.count,1)+(optimize?2*axes.length*s.rounds:0);
  }
  check(budget*task.frequenciesHz.length<=2048,'Reduce the grid or frequency count to at most 2048 solves');
  return {...plan,joint,budget,optimize,multi,axis:convergence?'Fourier M':plan.axes[0].axis,
    metric:s.metric+(s.metric.startsWith('Order')?(planar?' m='+s.targetOrder+' n='+s.targetY:' m='+s.targetOrder):'')+(analyzer==='Both'?'':' ('+analyzer+')')};
}

function power(sample,s,analyzer){
  const key=s.metric.at(-1);
  const channel=analyzer==='Both'?key:key+analyzer;
  if(s.metric.startsWith('Total'))return channel===key?sample[key]:sample.orders.reduce((sum,o)=>sum+o[channel],0);
  const order=sample.orders.find(o=>o.m===s.targetOrder&&(o.n===undefined||o.n===s.targetY));
  check(order,'Requested order missing');
  return order[channel];
}

// Evaluate the tensor grid, then refine each coordinate around the best joint point.
export function searchSpace(axes,goal,rounds,evaluate){
  const seen=new Set();
  let best,score;
  function visit(point){
    const key=JSON.stringify(point);
    if(seen.has(key))return;
    const value=evaluate(point);
    check(Number.isFinite(value),'Invalid objective');
    seen.add(key);
    if(!best||(goal==='Minimize'?value<score:value>score)){
      best=point;score=value;
    }
  }
  const grids=axes.map(({count,start,stop})=>{
    const grid=Array.from({length:count},(_,i)=>i===count-1?stop:start+(stop-start)*(i/(count-1)));
    check(new Set(grid).size===count,'Grid bounds too close for this point count');
    return grid;
  });
  function expand(point){
    if(point.length===axes.length)return visit(point);
    for(const x of grids[point.length])expand([...point,x]);
  }
  expand([]);
  for(let round=1;round<=rounds;round++){
    axes.forEach(({start,stop,count},j)=>{
      const center=best,step=(stop-start)/(count-1)/2**round;
      for(const sign of [-1,1]){
        const next=center.slice();
        next[j]=Math.min(stop,Math.max(start,center[j]+sign*step));
        visit(next);
      }
    });
  }
  return best;
}

export function searchGrid(s,evaluate){
  return searchSpace([s],s.goal,s.mode==='Optimization'?s.rounds:0,([x])=>evaluate(x))[0];
}

export function runStudy(model,catalog,progress=()=>{}){
  const {scenario,task,mode,budget,axis,metric,axes,multi,optimize,analyzer,joint}=planStudy(model,catalog);
  const s=model.study;
  const reuse=scenario.factorization==='mapped'&&task.frequenciesHz.length===1&&
    axes?.some(v=>v.axis==='Thickness / period'&&v.layer>1);
  const execution=reuse?{...scenario,mappedCache:new Map()}:scenario;
  const solve=task=>solveSettings({scenario:execution,task});
  if(mode==='Spectrum')return solve(task);
  const runs=[];
  function evaluate(point){
    const t=structuredClone(task),x=point[0];
    if(mode==='Convergence'){
      t.order=x;
      if(task.periodY!==undefined)t.orderY=task.orderY+x-task.order;
    }
    else axes.forEach(({axis,layer},i)=>{
      const value=point[i];
      if(axis==='Angle (deg)')t.angleDeg=value;
      if(axis==='Frequency scale')t.frequenciesHz=t.frequenciesHz.map(f=>f*value);
      if(axis==='Y fill')t.layers[layer-1].fillY=value;
      if(axis==='Fill fraction')t.layers[layer-1].fill=value;
      if(axis==='Thickness / period')t.layers[layer-1].thickness=value*t.period;
    });
    let result;
    try{result=solve(t);}catch(e){
      const labels=point.map((v,i)=>(axes?axisName(axes[i]):axis)+' = '+v);
      throw Error(labels.join(', ')+' - '+e.message);
    }
    const values=result.samples.map(v=>power(v,s,analyzer)),score=mean(values);
    const previous=runs.at(-1);
    const delta=previous&&mode==='Convergence'
      ?Math.max(...values.map((v,i)=>Math.abs(v-previous.values[i]))):null;
    const errors=joint&&previous?compareSteps(previous.samples,result.samples,delta,s,joint,analyzer):{};
    runs.push({...errors,x,orderY:t.orderY,point,score,delta,values,samples:result.samples});
    progress(runs.length,budget);
    return score;
  }
  let selected,converged=false;
  if(mode==='Convergence'){
    for(let m=task.order;m<=s.maxM;m+=s.stepM){
      evaluate([m]);
      if(joint ? runs.length>joint.steps&&runs.slice(-joint.steps).every(r=>r.passed)
        : runs.length>=3&&runs.slice(-2).every(r=>r.delta<=s.tolerance)){
        converged=true;break;
      }
    }
    selected=runs.length-1;
  }else{
    const best=searchSpace(axes,s.goal,optimize?s.rounds:0,evaluate);
    if(!multi)runs.sort((a,b)=>a.x-b.x);
    selected=optimize?runs.findIndex(r=>r.point===best):0;
  }
  return {format:(vector(scenario)||['maxwell/1','fluid/1'].includes(scenario.equation))?'vector-study/1':'scalar-study/1',field:scenario.field,orderSign:scenario.orderSign,
    rule:scenario.factorization,period:task.period,periodY:task.periodY,mode,axis,metric,axes,multi,optimize,runs,selected,converged,
    ...(joint?{joint:{...joint,m:s.targetOrder,n:task.periodY===undefined?undefined:s.targetY,
      output:scenario.equation==='maxwell/1'?(analyzer==='Both'?task.polarization:analyzer):(task.outputMode??'scalar'),
      side:s.metric.at(-1),status:converged?'Converged':runs.at(-1).closedCount?'Closed order':
        runs.at(-1).undefinedCount?'Phase undefined':'Not converged'}}:{}),
    goal:s.goal,layer:s.layer,samples:runs[selected].samples};
}
