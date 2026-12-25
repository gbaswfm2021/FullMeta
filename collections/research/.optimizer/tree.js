export const labels={bayesian:'Bayesian',adam:'Adam',adamw:'AdamW',lbfgs:'L-BFGS'};
export function sections(m){
  if(m.problem)return {constraints:{limits:[]},termination:{stopAtTarget:false,targetValue:0,patience:0},queue:{files:'',continueOnError:false},...m};
  const {femModel,studyId,objective,objectiveUnit,direction,variables,evaluationCases,
    manualEvaluationIndex,manualObjectiveValue,...study}=m;
  return {problem:{femModel,studyId,objective,objectiveUnit,direction},design:{variables},
    cases:evaluationCases?{evaluationCases}:{},study,
    results:{display:'Each design and best',scale:'Linear',ylabel:'Objective',historyFile:''}};
}
export function settingsFor(m){
  const {problem,design,cases,study,constraints,termination}=sections(m);
  const {memory,learningRate,weightDecay,candidates,...common}=study;
  const cfg={...problem,...design,...cases,...common};
  if(common.strategy==='adamw')cfg.weightDecay=weightDecay??0.01;
  if(['adam','adamw'].includes(common.strategy) && learningRate!=null)cfg.learningRate=learningRate;
  if(common.strategy==='lbfgs' && memory!=null)cfg.memory=memory;
  if(common.strategy==='bayesian' && candidates!=null)cfg.candidates=candidates;
  if(common.strategy==='bayesian'){delete cfg.gradientMethod;delete cfg.differenceStep;}
  if(cfg.gradientMethod!=='numerical')delete cfg.differenceStep;
  if(constraints?.limits?.length)cfg.limits=constraints.limits;
  if(termination?.stopAtTarget)cfg.targetValue=termination.targetValue;
  if(termination?.patience)cfg.patience=termination.patience;
  if(cfg.strategy==='bayesian'||!cfg.verifyGradient){delete cfg.verifyGradient;delete cfg.gradientTolerance;}
  if(cfg.strategy!=='bayesian'||!cfg.skipInvalid)delete cfg.skipInvalid;
  return cfg;
}
export function plotData(runs,options){
  const series=[],log=options.scale==='Log10';
  const colors={adamw:'#d19cff',adam:'#ffa162',lbfgs:'#52d9b1',bayesian:'#66baff'};
  if(options.quantity&&options.quantity!=='Objective'){
    const curves=new Map();
    for(const {history} of runs)for(const row of history){
      if(row.status!=='success')continue;
      const meta=row.metadata??{};
      const values=options.quantity==='Design variables'?row.parameters:
        options.quantity==='Constraint violations'?Object.fromEntries((meta.constraints??[]).map((c,i)=>[(i+1)+' · '+c.expression,c.violation])):
        options.quantity==='Gradient norm'?(meta.gradient?{'Gradient norm':Math.hypot(...Object.values(meta.gradient))}:{}):
        {'Raw objective':meta.rawValue??row.value};
      for(const [label,v] of Object.entries(values)){
        if(!Number.isFinite(v)||log&&v<=0)throw Error('Choose Linear for zero or negative values.');
        if(!curves.has(label))curves.set(label,{label,color:['#66baff','#ffa162','#52d9b1','#df8de9','#f9df64'][curves.size%5],points:[]});
        curves.get(label).points.push([row.index,log?Math.log10(v):v]);
      }
    }
    if(runs.length&&!curves.size)throw Error('No '+options.quantity.toLowerCase()+' in this run.');
    return {series:[...curves.values()],xAxis:{label:'Design index'},yAxes:{left:{label:log?'log10('+options.quantity+')':options.quantity}}};
  }
  for(const {strategy,history,direction,label} of runs){
    const points=[],best=[];
    let record;
    for(const row of history){
      if(row.status==='failure')continue;
      const {index:i,value:v}=row;
      if(!Number.isFinite(v)||!Number.isInteger(i)||i<1)throw Error('Invalid recorded objective or design index.');
      if(log&&v<=0)throw Error('Log10 requires positive objective values. Choose Linear.');
      if(record===undefined||(direction==='maximize'?v>record:v<record))record=v;
      points.push([i,log?Math.log10(v):v]);
      if(best.length)best.push([i,best.at(-1)[1]]);
      best.push([i,log?Math.log10(record):record]);
    }
    const name=label||labels[strategy]||'Objective',color=colors[strategy];
    if(options.display!=='Best so far')series.push({label:name+' · design',color,style:options.display==='Each design'?'solid':'dashed',points});
    if(options.display!=='Each design')series.push({label:name+' · best',color,points:best});
  }
  const y=options.ylabel||'Objective';
  return {series,xAxis:{label:'Design index'},yAxes:{left:{label:log?'log10('+y+')':y}}};
}
export function effectiveSettings(cfg){
  const defaults={adamw:{learningRate:0.08,weightDecay:0.01},adam:{learningRate:0.08},lbfgs:{memory:6},bayesian:{candidates:512}};
  return {...defaults[cfg.strategy],...cfg};
}
export function selectedRun(runs,method){
  return runs.find(row=>row.strategy===method);
}
export function asRun(snapshot){
  return {strategy:snapshot.config.strategy,direction:snapshot.config.direction,history:snapshot.history};
}

