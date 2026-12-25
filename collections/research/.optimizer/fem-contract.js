import {validateExpressions} from './objectives.js';
import { validateEvaluationCases } from './fem-cases.js';

/** Read-only checks of the FEM document referenced by an optimization study. */
export function splitFemPath(path) {
  if (typeof path !== 'string' || !(path.endsWith('.json')||/\.(?:module|method|task)$/i.test(path))
    || path.startsWith('/') || /[\\:?#\u0000-\u001f]/.test(path)
    || path.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('Choose an existing FEM JSON file inside FullMeta.');
  }
  const parts = path.split('/'), file = parts.pop();
  return { folder: parts.join('/')||'.', file };
}

/** List declared scalar objectives without depending on FEM plot definitions. */
export function femGlobalObjectives(fem,studyId) {
  if (!fem || fem.application !== 'fem' || !fem.model) throw new Error('The selected document is not a FEM model.');
  const modes = new Set((fem.model.study||[]).filter(s=>!studyId||s.id===studyId).map(s=>s.type));
  const extra=[];
  if(modes.has('eigenfrequency'))extra.push({symbol:'frequency_Hz',unit:'Hz'},{symbol:'decay_per_s',unit:'1/s'});
  if(modes.has('propagationMode'))extra.push({symbol:'wavenumber',unit:'1/m'});
  const globals = extra.length ? extra : fem.model.variables;
  if (!Array.isArray(globals)) throw new Error('The FEM model does not expose a global-variable list.');
  const symbols = new Set();
  return globals.map(item => {
    if (typeof item?.symbol !== 'string' || !item.symbol.trim() || typeof item.unit !== 'string' || !item.unit.trim()) {
      throw new Error('Each FEM global variable needs a symbol and a unit.');
    }
    if (symbols.has(item.symbol)) throw new Error(`The FEM global-variable symbol ${item.symbol} is not unique.`);
    symbols.add(item.symbol);
    return { symbol: item.symbol, unit: item.unit, description: typeof item.description === 'string' ? item.description : '' };
  });
}

export function validateFemBinding(settings, fem) {
  if (!settings || !fem || fem.application !== 'fem' || !fem.model) throw new Error('The selected document is not a FEM model.');
  if (!Array.isArray(settings.variables) || !settings.variables.length) throw new Error('Select at least one design parameter.');
  const parameters = fem.model.parameters, studies = fem.model.study, globals = femGlobalObjectives(fem,settings.studyId);
  if (!Array.isArray(parameters) || !Array.isArray(studies)) throw new Error('The FEM document does not expose the expected parameters and studies.');
  const studyMatches = studies.filter(item => item?.id === settings.studyId);
  if (studyMatches.length !== 1) throw new Error('The FEM study ID must identify exactly one study.');
  for (const variable of settings.variables) {
    const matches = parameters.filter(item => item?.symbol === variable.name);
    if (matches.length !== 1) throw new Error(`The FEM parameter ${variable.name} must identify exactly one parameter.`);
    if (typeof variable.unit !== 'string' || variable.unit !== matches[0].unit) throw new Error(`The unit for ${variable.name} must match the FEM parameter unit (${matches[0].unit}).`);
  }
  const matches = globals.filter(item => item?.symbol === settings.objective);
  validateExpressions(settings,globals,studyMatches[0]);
  if (matches.length && settings.objectiveUnit !== matches[0].unit) throw new Error(`The objective unit must match the FEM global variable unit (${matches[0].unit}).`);
  if (['adam','adamw','lbfgs'].includes(settings.strategy)) {
    const study = studyMatches[0];
    {
      const names=new Set(settings.designNames??settings.variables.map(v=>v.name));
      const refers=(value,name)=>typeof value==='string'?value.split(/[^a-zA-Z0-9_]+/).includes(name):
        value&&typeof value==='object'&&Object.entries(value).some(([k,v])=>!['name','description','id','type','unit'].includes(k)&&refers(v,name));
      const inputs=[fem.model.geometry,fem.model.mesh,fem.model.selections];
      for(const name of names){
        const affected=new Set([name]);
        for(let pass=0;pass<parameters.length;pass++)
          for(const p of parameters)if([...affected].some(n=>refers(p.expression,n)))affected.add(p.symbol);
        if([...affected].some(n=>refers(inputs,n))){
          if(settings.gradientMethod!=='numerical')throw Error('Geometry changes require numerical gradients and a reference mesh map.');
          const map=study.meshMotion;
          if(!map?.reference?.split(',').some(item=>item.split('=')[0].trim()===name)
             || ![...affected].some(n=>refers([map.x,map.y,map.z],n)))
            throw Error('Define a fixed-connectivity mesh map in FEM for '+name+'.');
        }
      }
    }
    if (settings.gradientMethod!=='numerical' && (!matches.length || settings.reduction==="RMS" || settings.limits?.length || study.meshMotion || (settings.component && !['Real','Require real'].includes(settings.component)) || !['thermal-2d','thermal-3d'].includes(fem.scenario?.profileId)
        || study.type !== 'stationary' || study.parameterSweep || (study.discretization?.elementOrder ?? 1) !== 1))
      throw new Error('Adjoint needs a direct, unconstrained FEM global and an unswept stationary thermal P1 study with fixed geometry and boundary data.');
  }
  const evaluationCases = validateEvaluationCases(settings, fem);
  return {
    profileId: fem.scenario?.profileId || null,
    studyId: settings.studyId,
    objective: settings.objective,
    objectiveUnit: settings.objectiveUnit,
    parameters: settings.variables.map(({ name, unit }) => ({ name, unit })),
    hasParameterSweep: Boolean(studyMatches[0].parameterSweep),
    ...(evaluationCases ? { evaluationCases } : {}),
  };
}

export function optimizerConfiguration(settings) {
  return {
    variables: settings.variables.map(({ name, lower, upper, scale }) => ({ name, lower, upper, scale })),
    budget: settings.budget, initialPoints: settings.initialPoints, seed: settings.seed,
    ...(settings.strategy==='bayesian' && settings.candidates!==undefined?{candidates:settings.candidates}:{}),
    ...(settings.strategy === 'lbfgs' ? {memory: settings.memory ?? 6} : {}),
    ...(settings.strategy==='adamw'?{weightDecay:settings.weightDecay??0.01}:{}),
    ...(['adam','adamw'].includes(settings.strategy) ? {learningRate: settings.learningRate ?? 0.08} : {}),
    direction: settings.direction, strategy: settings.strategy,
  };
}

/** The manually entered observation is not part of the study definition. */
export function studySettings(settings) {
  const { manualObjectiveValue, manualEvaluationIndex, ...study } = settings;
  return structuredClone(study);
}
