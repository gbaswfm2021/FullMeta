import {splitFemPath} from './fem-contract.js';
import {settingsFor} from './tree.js';
import {restoreOptimizer} from './optimizer.js';

export function resolveFile(file,folder){
  const path=file.startsWith('./')?folder+'/'+file.slice(2):file;
  splitFemPath(path);
  return path;
}
export function projectSettings(model,folder){
  const settings=settingsFor(model);
  settings.femModel=resolveFile(settings.femModel,folder);
  return settings;
}
export function summary(snapshot){
  const optimizer=restoreOptimizer(snapshot);
  const valid=snapshot.history.filter(r=>r.status==='success');
  const best=optimizer.best();
  const eligible=valid.filter(row=>row.metadata?.feasible!==false);
  const feasible=eligible.reduce((a,b)=>!a||(snapshot.config.direction==='minimize'?a.value>b.value:a.value<b.value)?b:a,null);
  return {count:snapshot.history.length,success:valid.length,initial:valid[0]?.value??null,best:best?.value??null,
    feasible:feasible?.metadata?.rawValue??feasible?.value??null,design:(feasible||best)?.parameters??{},
    firstGradient:valid[0]?.metadata?.gradient??null,model:(feasible||best)?.metadata?.candidatePath??''};
}
export function listPaths(text,folder){
  const files=(text||'').split(/[,;\n]/).map(s=>s.trim()).filter(Boolean).map(f=>resolveFile(f,folder));
  if(files.length>100||new Set(files).size!==files.length)throw Error('Choose up to 100 distinct Optimizer files.');
  return files;
}
export function stopping(settings,history){
  const valid=history.filter(r=>r.status==='success'&&r.metadata?.feasible!==false);
  const best=valid.reduce((a,b)=>!a||(settings.direction==='minimize'?a.value>b.value:a.value<b.value)?b:a,null);
  if(!best)return '';
  if(settings.targetValue!=null&&(settings.direction==='minimize'?best.value<=settings.targetValue:best.value>=settings.targetValue))return 'Objective target reached';
  if(settings.patience>0&&history.length-best.index>=settings.patience)return 'No further improvement';
  return '';
}
export function combineDetails(settings,results,aggregate){
  const details={candidatePath:results[0].candidatePath,casePaths:results.map(r=>r.candidatePath)};
  if(!settings.limits?.length)return details;
  details.constraints=settings.limits.map((_,i)=>results.map(r=>r.constraints[i]).reduce((a,b)=>a.violation>b.violation?a:b));
  details.feasible=results.every(r=>r.feasible);
  details.rawValue=aggregate(results.map(r=>r.rawValue),settings.evaluationCases.aggregation,settings.direction);
  return details;
}
