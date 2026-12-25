import {listPaths,projectSettings,resolveFile,summary,combineDetails,stopping} from './study-list.js';
import {RunTable,BestPanel,SelectorPanel,SourcePanel} from './panels.js';
import {evaluateDesign} from './numerical.js';
import {convergence} from './convergence.js';
import {sections,settingsFor} from './tree.js';
import {stable} from './fem-result-common.js';
import React from '@fullmeta/module/shared/react/react-runtime.js';
import { mountReactComponent } from '@fullmeta/module/shared/react/mount.js';
import { createSchemaProjectPackage } from '@fullmeta/module';
import { createOptimizerProject } from './project-factory.js';
import { createOptimizer, restoreOptimizer } from './optimizer.js';
import { splitFemPath, femGlobalObjectives, validateFemBinding, optimizerConfiguration, studySettings } from './fem-contract.js';
import { activeModelSchema, activateModelSchema, loadModelSchema } from './schema-documents.js';
import { mountEmbeddedEditor } from '@fullmeta/module/runtime/embedded-editor.js';
import { openFemSessionDialog } from './ui/fem-session-dialog.js';
import { runFemEvaluation, readFemArtifact, readFemBytes } from './fem-auto.js';
import { archiveFemGeometry } from './mesh-archive.js';
import { checkAutomaticResume } from './automatic-resume.js';
import { checkedCasePrefix, evaluateRemainingCases } from './automatic-case-plan.js';
import { aggregateGradient, aggregateCaseValues, individualCase } from './fem-cases.js';
import { sameTransportValue, writeCheckedDocument } from './checked-document-write.js';
import { scopedOptimizer } from './scoped-optimizer.js';

const workspace = new URL('../../', import.meta.url);
const runFormat = 'fullmeta-optimization-run/1';
const h = React.createElement;
const same = (a, b) => stable(a) === stable(b);

function ObservationFields({ onChange }) {
  const [index, setIndex] = React.useState('');
  const [value, setValue] = React.useState('');
  return h('div', null,
    h('label', null, 'Observation evaluation number ', h('input', { type: 'number', min: 1, step: 1,
      value: index, 'aria-label': 'Observation evaluation number',
      onChange: event => { const next = event.target.value; setIndex(next); onChange('index', next); } })),
    h('label', null, ' Observed objective value ', h('input', { type: 'number', step: 'any',
      value, 'aria-label': 'Observed objective value',
      onChange: event => { const next = event.target.value; setValue(next); onChange('value', next); } })));
}

function OptimizerStatus({ sourceOnly, view, onObservationChange, onObjectiveChange }) {
  const adam = ['adam','adamw','lbfgs'].includes(view.snapshot?.config.strategy);
  const pending = view.snapshot?.pending;
  const history = view.snapshot?.history || [];
  const proposal = pending ? restoreOptimizer(view.snapshot).proposal() : null;
  const best = view.snapshot ? restoreOptimizer(view.snapshot).best() : null;
  const suggestion = proposal ? Object.entries(proposal.parameters).map(([name, value]) => `${name} = ${value}`).join(', ') : '';
  return h('section', { 'aria-label': 'Optimization run' },
    h('h3', { 'data-model-editor-panel-heading': '' }, sourceOnly?'FEM global variables':'Optimization run'),
    h('p', { role: 'status' }, view.message),
    sourceOnly ? null : h(React.Fragment,null,
    h('p', null, adam ? 'This method uses the selected FEM gradient in normalized design coordinates.'
      : view.mode === 'automatic' ? 'Automatic FEM evaluations.'
      : 'Choose Run FEM automatically for Adam, AdamW or L-BFGS. Bayesian search also accepts manual observations.'),
    h('p', null, 'Check that the selected global variable’s declared unit matches its expression; FEM does not yet verify every global-expression unit.'),
    view.source?.hasParameterSweep ? h('p', null, 'The referenced FEM study has a parameter sweep. Each recorded observation must correspond to the proposed parameter point, not an arbitrary sweep row.') : null,
    pending ? h('p', null, `Evaluation ${history.length + 1}: ${suggestion}`) : null,
    pending && view.mode !== 'automatic' ? h(ObservationFields, { key: history.length, onChange: onObservationChange }) : null,
    view.runPath ? h('p', null, `Run record: ${view.runPath}`) : null,
    best ? h('p', null, `Best observed: ${best.value} ${view.source?.objectiveUnit || ''} at ${Object.entries(best.parameters).map(([name,value])=>`${name} = ${value}`).join(', ')}`) : null,
    best?.metadata?.cases ? h('p', null, `Best design by case (${best.metadata.aggregation}): ` + best.metadata.cases.map(item =>
      `${best.metadata.caseParameter} = ${item.caseValue} ${best.metadata.caseUnit}: ${item.value} ${best.metadata.unit}`).join('; ')) : null,
    history.length ? h('table', { 'aria-label': 'Recorded objective values' },
      h('thead', null, h('tr', null, h('th', null, 'Evaluation'), h('th', null, 'Parameters'), h('th', null, 'Objective'),
        adam ? h('th', null, 'Gradient') : null)),
      h('tbody', null, history.map(item => h('tr', { key: item.index },
        h('td', null, item.index),
        h('td', null, Object.entries(item.parameters).map(([name, value]) => `${name} = ${value}`).join(', ')),
        h('td', null, item.status === 'success' ? String(item.value) : `Failed: ${item.message}`),
        adam ? h('td', null, Object.entries(item.metadata.gradient).map(([name,value]) =>
          name + ' = ' + value.toPrecision(5)).join(', ')) : null)))) : null));
}

export async function createApplicationPackage(options = {}) {
  if(!options.selectedGraph) if (options.schemaUrl) await loadModelSchema(options.schemaUrl, 'optimizer');
  const { schema } = activeModelSchema();
  const modelLocation = options.modelLocation || new URL('optimizerDraft/optimization.json', workspace);
  const model = options.model || createOptimizerProject(schema, {
    modelId: 'optimizerDraft', folder: 'optimizerDraft',
  });
  const base = await createSchemaProjectPackage({ model:{...model,model:sections(model.model)}, modelLocation });
  const graph=convergence(async path=>(await readDocument(splitFemPath(path))).model,()=>{
    try{
      const project=projectIdentity(),file=localStorage.getItem(pointerKey(project.path));
      if(file?.startsWith(project.folder+'/optimizer-run-')&&/\/optimizer-run-[a-f0-9]{32}\.json$/.test(file))return file;
    }catch{}
    return '';
  },m=>services?projectSettings(m,projectIdentity().folder):settingsFor(m));
  let current=sections(model.model);
  let lookupKey,lookupId=0,loadedFem,loadedAdapter,designPanel,casePanel,listPanel,bestPanel,inList=false,sourcePanel, services, fieldCommand, settingsDraft, panel = null, locked = false, run = null, runHash = null, runPath = null, observation = {};
  let view = { message: 'Select a FEM model, check the study and run it.', snapshot: null, source: null, runPath: null };
  const panelProps = () => ({ view, onObservationChange: (key, value) => { observation[key] = value; },
    draft:()=>settingsDraft?.()?.variables?settingsDraft():current.design,select:(...args)=>useParameter(...args).catch(()=>{}),onStudy:id=>selectStudy(id).catch(()=>{}),
    onObjectiveChange: symbol => { selectObjective(symbol).catch(() => {}); } });
  const render = update => { view = { ...view, ...update }; panel?.update(panelProps()); sourcePanel?.update(panelProps());
    designPanel?.update({...panelProps(),kind:'design'});casePanel?.update({...panelProps(),kind:'cases'}); listPanel?.update({view});bestPanel?.update({view});graph.update(run); };
  const projectIdentity = () => {
    const { folder, file } = services.resolveInputs({ folder: 'document.folder', file: 'document.file' });
    if (!folder || !file) throw new Error('Open a saved optimizer task.');
    return { folder, file, path: `${folder}/${file}` };
  };
  const pointerKey = path => `fullmeta.optimizer.lastRun/${encodeURIComponent(path)}`;
  const request = (url, options) => services.network.requestJson(url, options);
  const readDocument = ({ folder, file }) => request(`/api/model?folder=${encodeURIComponent(folder)}&file=${encodeURIComponent(file)}`, { documentContext: false });
  const checkedSettings = async () => {
    services.draft.commit();
    const document = services.resolveInputs({ model: 'document.model' }).model;
    const errors = services.validation.model(document);
    if (errors.length) throw new Error(`Repair the optimizer settings: ${errors[0]}`);
    if (services.document.hasUnsavedChanges()) await services.document.save();
    return structuredClone(projectSettings(document.model,projectIdentity().folder));
  };
  const sourceFor = async settings => {
    const source = await readDocument(splitFemPath(settings.femModel));
    if(source.model?.application!=='fem'){
      const adapter=await scopedOptimizer(source.model,settings.femModel);
      return {contentHash:source.contentHash,binding:adapter.validate(settings,source.model),adapter,document:source.model};
    }
    return { contentHash: source.contentHash, binding: validateFemBinding(settings, source.model) };
  };
  const writeRun = (path, value, expectedHash) => writeCheckedDocument({path, value, expectedHash, request,
    readDocument: target => readDocument(splitFemPath(target))});
  const guarded = operation => async (...args) => {
    if (locked || services.operation.busyWithDocument()) throw new Error('Finish the current operation first.');
    locked = true;
    try { return await operation(...args); }
    catch (error) { render({ message: error.message }); services.ui.setStatus(error.message, 'error'); throw error; }
    finally { locked = false; }
  };
  function change(group,path,value,valueType='string'){
    const r=fieldCommand({type:'field.change',selectionPath:['model',group],path,value,rawValue:valueType==='json-array'?JSON.stringify(value):value,valueType});
    if(r?.valid===false)throw Error(r.error||'The setting was rejected.');
  }
  function describeSource(fem,problem){
    if(fem.application!=='fem'&&loadedAdapter){
      const parameters=loadedAdapter.parameters(fem),objectives=loadedAdapter.objectivesFor
        ?loadedAdapter.objectivesFor(fem):loadedAdapter.objectives;
      return {studies:loadedAdapter.studies,studyId:problem.studyId==='routing'?'routing':'',
        objectives,selectedObjective:objectives.some(o=>o.symbol===problem.objective)?problem.objective:'',
        parameters,compatibility:'Bayesian search using the registered method.'};
    }
    const studies=fem.model.study,study=studies.find(s=>s.id===problem.studyId);
    const objectives=study?femGlobalObjectives(fem,study.id):[];
    const selectedObjective=objectives.some(o=>o.symbol===problem.objective&&o.unit===problem.objectiveUnit)?problem.objective:'';
    let compatibility='Select a study, then choose its output.';
    if(study){
      const reasons=[];
      for(const method of ['numerical','adjoint']){
        try{validateFemBinding({...settingsFor(current),...problem,strategy:'adam',gradientMethod:method},fem);reasons.push(method);}
        catch{/* The exact reason is available via Check study. */}
      }
      compatibility=study.parameterSweep?'Use an unswept study and Evaluation cases.':
        'Gradient choices for the current inputs · '+(reasons.join(', ')||'Check the objective, bounds and mesh map.');
    }
    return {studies,studyId:study?.id??'',objectives,selectedObjective,parameters:fem.model.parameters,compatibility};
  }
  async function discover(problem,manual=false){
    const id=++lookupId;
    const folder=projectIdentity().folder;
    lookupKey=problem.femModel;
    const path=resolveFile(problem.femModel,folder);
    const doc=await readDocument(splitFemPath(path));
    if(id!==lookupId||run)return;
    const adapter=doc.model?.application==='fem'?null:await scopedOptimizer(doc.model,path);
    if(id!==lookupId||run)return;
    loadedAdapter=adapter;
    loadedFem=doc.model;
    const fields=describeSource(loadedFem,problem);
    render({...fields,objectiveSource:problem.femModel,objectiveSourceHash:doc.contentHash,
      message:'Loaded '+fields.studies.length+' studies and '+fields.parameters.length+' parameters from '+path+'.'});
    return {objectives:fields.objectives,sourceModel:path};
  }
  const loadObjectives=guarded(async()=>{
    if(run)throw Error('Finish the active run first.');
    services.draft.commit();
    return discover(services.resolveInputs({model:'document.model'}).model.model.problem,true);
  });
  async function ensureCurrent(group){
    if(run)throw Error('Reopen this task to change the study.');
    const field=group==='problem'?settingsDraft()?.femModel:current.problem.femModel;
    if(!loadedFem||field!==view.objectiveSource)throw Error('Load the current FEM inputs first.');
    const source=await readDocument(splitFemPath(resolveFile(field,projectIdentity().folder)));
    if(source.contentHash!==view.objectiveSourceHash||field!==view.objectiveSource)throw Error('The FEM model changed. Reload inputs.');
  }
  const selectStudy=guarded(async id=>{
    if(!id)return;
    await ensureCurrent('problem');
    change('problem',['studyId'],id);
    const info=describeSource(loadedFem,{...settingsDraft(),studyId:id});
    render({...info,message:'Study selected. Choose an output and apply.'});
  });
  const selectObjective=guarded(async symbol=>{
    if(!symbol)return;
    await ensureCurrent('problem');
    const item=view.objectives.find(o=>o.symbol===symbol);
    if(!item)throw Error('Select an available output.');
    change('problem',['objective'],item.symbol);change('problem',['objectiveUnit'],item.unit);
    render({...describeSource(loadedFem,{...settingsDraft(),objective:item.symbol,objectiveUnit:item.unit}),message:'Selected '+symbol+' ['+item.unit+']. Apply the settings.'});
  });
  const useParameter=guarded(async(kind,symbol,slot)=>{
    await ensureCurrent(kind);
    const p=view.parameters.find(entry=>entry.symbol===symbol);
    if(!p)throw Error('Select a declared parameter.');
    if(kind==='cases'){
      if(!settingsDraft().evaluationCases)throw Error('Enable evaluation cases first.');
      change(kind,['evaluationCases','parameter'],p.symbol);change(kind,['evaluationCases','unit'],p.unit);
    }else{
      const rows=structuredClone(settingsDraft()?.variables??current.design.variables??[]);
      const i=slot==='new'?rows.length:Number(slot);
      if(!Number.isSafeInteger(i)||i<0||i>rows.length||rows.some((r,j)=>j!==i&&r.name===symbol))throw Error('Select an unused parameter and valid row.');
      const x=Number(p.expression),center=Number.isFinite(x)?x:0,delta=Math.abs(center)*.1||1;
      rows[i]={name:symbol,unit:p.unit,lower:center-delta,upper:center+delta,scale:'linear'};
      change(kind,['variables'],rows,'json-array');
    }
    render({message:'Selected '+p.symbol+' ['+p.unit+']. Review the proposed range or case values before applying.'});
  });
  const previewStudy=guarded(async()=>{
    services.draft.commit();
    const config=projectSettings(services.resolveInputs({model:'document.model'}).model.model,projectIdentity().folder);
    const source=await readDocument(splitFemPath(config.femModel));
    const adapter=source.model?.application==='fem'?null:await scopedOptimizer(source.model,config.femModel);
    const binding=adapter?adapter.validate(config,source.model):validateFemBinding(config,source.model);
    createOptimizer(optimizerConfiguration(config));
    if(binding.hasParameterSweep)throw Error('Use Evaluation cases with an unswept FEM study.');
    const n=config.variables.length,conditions=config.evaluationCases?.values?.length??1;
    const probes=config.gradientMethod==='numerical'?2*n:0;
    const message='Input checks passed. Up to '+((1+probes)*config.budget+(config.verifyGradient?2*n:0))*conditions+(adapter?' method evaluations.':' FEM evaluations. Native checks run at solve time.');
    render({message});services.ui.setStatus(message,'good');return {binding,message};
  });
  const start = guarded(async () => {
    if (run) throw new Error('This task already has an active run. Reopen it to start another.');
    const settings = await checkedSettings(), project = projectIdentity();
    if (['adam','adamw','lbfgs'].includes(settings.strategy)) throw new Error('This method requires gradients. Choose Run FEM automatically.');
    const source = await sourceFor(settings);
    const optimizer = createOptimizer(optimizerConfiguration(settings));
    const proposal = optimizer.ask();
    const id = crypto.randomUUID().replaceAll('-', '');
    const path = `${project.folder}/optimizer-run-${id}.json`;
    const candidate = { format: runFormat, mode: 'manual', project: project.path,
      sourceModel: settings.femModel, sourceModelHash: source.contentHash, source: source.binding,
      settings: studySettings(settings), createdAt: new Date().toISOString(), snapshot: optimizer.snapshot() };
    const saved = await writeRun(path, candidate);
    run = saved.model; runHash = saved.contentHash; runPath = path;
    observation = {};
    try { localStorage.setItem(pointerKey(project.path), path); } catch { /* The saved run remains available in the project. */ }
    const persistedProposal=restoreOptimizer(run.snapshot).proposal();
    if(!sameTransportValue(proposal,persistedProposal))throw new Error('The saved proposal differs from the requested proposal.');
    render({ message: `Evaluation ${persistedProposal.index} proposed.`, snapshot: run.snapshot, source: run.source, runPath, mode:'manual' });
    services.ui.setStatus(`Proposed evaluation ${persistedProposal.index}; the FEM study has not run.`, 'good');
    return { run: runPath, proposal:persistedProposal, mode: 'manual' };
  });
  const record = guarded(async () => {
    if (!run) throw new Error('Start or resume an optimization run first.');
    if (run.mode !== 'manual') throw new Error('Manual observations cannot be added to an automatic FEM run.');
    const settings = await checkedSettings();
    if (!same(studySettings(settings), run.settings)) throw new Error('The optimization settings changed. Start a new run instead of mixing configurations.');
    if (!run.snapshot.pending) throw new Error('The optimization budget is already complete.');
    const expectedIndex = run.snapshot.history.length + 1;
    if (!/^\d+$/.test(observation.index || '') || Number(observation.index) !== expectedIndex) throw new Error(`Enter ${expectedIndex} as the observation evaluation number.`);
    if (typeof observation.value !== 'string' || !observation.value.trim() || !Number.isFinite(Number(observation.value))) throw new Error('Enter a finite observed objective value.');
    const source = await sourceFor(settings);
    if (source.contentHash !== run.sourceModelHash) throw new Error('The original FEM source changed. Start a new optimization run.');
    const optimizer = restoreOptimizer(run.snapshot);
    const accepted = optimizer.tell(Number(observation.value), { source: 'manual', objective: settings.objective, unit: settings.objectiveUnit });
    const proposal = optimizer.ask();
    const candidate = { ...run, updatedAt: new Date().toISOString(), snapshot: optimizer.snapshot() };
    const saved = await writeRun(runPath, candidate, runHash);
    run = saved.model; runHash = saved.contentHash;
    observation = {};
    const persistedProposal=restoreOptimizer(run.snapshot).proposal(), persistedAccepted=run.snapshot.history.at(-1);
    if(!sameTransportValue(proposal,persistedProposal)||!sameTransportValue(accepted,persistedAccepted))
      throw new Error('The saved observation differs from the submitted observation.');
    const message = persistedProposal ? `Recorded evaluation ${persistedAccepted.index}; evaluation ${persistedProposal.index} proposed.` : `Recorded evaluation ${persistedAccepted.index}; budget complete.`;
    render({ message, snapshot: run.snapshot }); services.ui.setStatus(message, 'good');
    return { run: runPath, accepted:persistedAccepted, proposal:persistedProposal, mode: 'manual' };
  });
  const resume = guarded(async () => {
    if (run) throw new Error('This task already has an active run.');
    const settings = await checkedSettings(), project = projectIdentity();
    let path;
    try { path = localStorage.getItem(pointerKey(project.path)) ?? localStorage.getItem(`fullmeta.bayesianoptimizer.lastRun/${encodeURIComponent(project.path)}`); } catch { path = null; }
    if (!path || !path.startsWith(`${project.folder}/optimizer-run-`)) throw new Error('No previous run is registered for this task in this browser.');
    const parts = path.split('/'), file = parts.pop();
    if (!/^optimizer-run-[a-f0-9]{32}\.json$/.test(file) || parts.join('/') !== project.folder) throw new Error('The saved run reference is invalid.');
    const stored = await readDocument({ folder: project.folder, file });
    if (stored.model?.format !== runFormat || !['manual','automatic','scoped'].includes(stored.model.mode) || stored.model.project !== project.path
      || !same(stored.model.settings, studySettings(settings))) throw new Error('The saved run does not match this task and its current settings.');
    const source = await sourceFor(settings);
    if (source.contentHash !== stored.model.sourceModelHash) throw new Error('The original FEM source changed since this run was created.');
    restoreOptimizer(stored.model.snapshot);
    run = stored.model; runHash = stored.contentHash; runPath = path;
    observation = {};
    const message=run.mode==='manual'?'Resumed the saved manual-observation run.'
      :run.status==='completed'?'Opened the completed automatic run.'
      :'Opened an unfinished automatic run. Choose Continue automatic run to resume.';
    render({message,snapshot:run.snapshot,source:run.source,runPath,mode:run.mode});
    services.ui.setStatus(message,run.mode==='automatic'&&run.status!=='completed'?'error':'good');
    return {run:runPath,snapshot:run.snapshot,mode:run.mode,status:run.status||null};
  });
  let sharedSession=null;
  const executeAutomatic = async ({settings,binding,id,project,recovery=null}) => {
    let writes=Promise.resolve(),writeError=null,dialog=null,editor=null,completed=false;
    const persist=change=>{
      writes=writes.then(async()=>{const next=change(structuredClone(run));const result=await writeRun(runPath,next,runHash);
        run=result.model;runHash=result.contentHash;return run;});
      writes.catch(error=>{writeError=error;});return writes;
    };
    const session=sharedSession??{};
    const closeDialog=async()=>{
      if(sharedSession===session)sharedSession=null;
      try{if(editor)await editor.dispose();editor=null;dialog?.dispose();dialog=null;}
      catch(error){dialog?.update({message:`${error.message} Settle the FEM editor before closing.`,canClose:true});}
    };
    const progressId=services.operation.createId(),kind='optimizer.fem';
    services.operation.start(kind,progressId);
    try {
      services.operation.beginProgress({id:progressId,kind,label:'Optimizing with FEM',message:'Opening FEM…',cancellable:false,completed:0,total:settings.budget});
      render({message:'Opening the FEM editor for automatic evaluations.',snapshot:run.snapshot,source:binding,runPath,mode:'automatic'});
      session.close=closeDialog;
      session.handlers={
        onVisibilityChange:visible=>{const index=run?.currentEvaluation?.index;
          dialog?.update({message:visible?(index?`Evaluation ${index} of ${settings.budget}: running FEM.`:'FEM editor ready.')
            :'FEM is not visible; new evaluations are paused.'});},
        onOperation:operation=>{const index=run.currentEvaluation?.index,path=run.currentEvaluation?.candidatePath;
          void persist(current=>{if(current.currentEvaluation?.index!==index||current.currentEvaluation?.candidatePath!==path
              ||operation?.action!=='fem.studyRun'||operation.document?.path!==path)
              throw new Error('The active FEM case changed while recording its operation.');
            current.currentEvaluation={...current.currentEvaluation,phase:'dispatching',operation};return current;}).catch(()=>{});}};
      dialog=session.dialog??openFemSessionDialog({onClose:()=>{void session.close();}});
      dialog.update({message:project.path+' · Opening FEM…',canClose:false});
      editor=session.editor??await mountEmbeddedEditor(dialog.container,{
        timeoutMs:120000,modelPath:settings.femModel,
        onVisibilityChange:v=>session.handlers.onVisibilityChange(v),
        onOperation:op=>session.handlers.onOperation(op)});
      if(inList)sharedSession=Object.assign(session,{dialog,editor});
      while(run.snapshot.history.length<settings.budget){
        await writes;if(writeError)throw writeError;
        const iteration=restoreOptimizer(run.snapshot);let proposal=iteration.proposal()||iteration.ask();
        if(!proposal){
          await persist(current=>({...current,status:'completed',termination:'No further feasible step',currentEvaluation:null}));
          break;
        }
        const caseValues=settings.evaluationCases?.values || [null], multiCase=Boolean(settings.evaluationCases);
        const initialCases=multiCase?checkedCasePrefix({checked:recovery,run,proposal,caseValues}):[];
        const caseStart=initialCases.length,previousOperation=caseStart?structuredClone(run.currentEvaluation.lastObservedOperation):null;
        const firstSuffix=multiCase?`-c${caseStart+1}`:'';
        const candidateName=`bo-${id}-e${proposal.index}${firstSuffix}.json`,candidatePath=`${splitFemPath(settings.femModel).folder}/${candidateName}`;
        await persist(current=>({...current,updatedAt:new Date().toISOString(),snapshot:iteration.snapshot(),
          currentEvaluation:{index:proposal.index,proposal,candidatePath,phase:'preparing',
            ...(caseStart?{currentCase:{index:caseStart+1,value:caseValues[caseStart]},completedCases:initialCases,
              operation:null,lastObservedOperation:previousOperation}:{})}}));
        recovery=null;
        const savedProposal=restoreOptimizer(run.snapshot).proposal();
        if(!sameTransportValue(proposal,savedProposal)||!sameTransportValue(savedProposal,run.currentEvaluation?.proposal))
          throw new Error('The saved FEM proposal differs from the requested proposal.');
        proposal=savedProposal;
        const message=`Evaluation ${proposal.index} of ${settings.budget}: running FEM.`;
        dialog.update({message});render({message,snapshot:run.snapshot});
        services.operation.updateProgress(progressId,{message,completed:run.snapshot.history.length,total:settings.budget,
          progress:100*run.snapshot.history.length/settings.budget});
        let caseResults;try {caseResults=await evaluateRemainingCases({caseValues,completedCases:initialCases,
          runCase:async({caseIndex,caseValue,completedCases})=>{
          const suffix=multiCase?`-c${caseIndex+1}`:'';
          const caseName=`bo-${id}-e${proposal.index}${suffix}.json`;
          const casePath=`${splitFemPath(settings.femModel).folder}/${caseName}`;
          if(multiCase){
            await persist(current=>{if(current.currentEvaluation?.index!==proposal.index)throw new Error('The active FEM evaluation changed.');
              current.currentEvaluation={...current.currentEvaluation,candidatePath:casePath,phase:'preparing',operation:null,
                currentCase:{index:caseIndex+1,value:caseValue},completedCases};return current;});
            dialog.update({message:`Evaluation ${proposal.index} of ${settings.budget}, case ${caseIndex+1} of ${caseValues.length}: running FEM.`});
          }
          if(!sameTransportValue(proposal,restoreOptimizer(run.snapshot).proposal()))
            throw new Error('The saved FEM proposal changed before dispatch.');
          const caseInput=multiCase?individualCase(settings,proposal,caseValue):{settings,proposal};
          const evaluated=await evaluateDesign(caseInput.settings,caseInput.proposal,async(trial,probe,override)=>{
          const tag=probe?crypto.randomUUID().replaceAll('-',''):id;
          const caseName='bo-'+tag+'-e'+proposal.index+suffix+'.json';
          const path=splitFemPath(settings.femModel).folder+'/'+caseName;
          if(run.currentEvaluation.candidatePath!==path)await persist(current=>({...current,currentEvaluation:{...current.currentEvaluation,
            candidatePath:path,phase:'preparing',operation:null}}));
          const archivePrefix=project.folder+'/optimizer-geometry-'+tag+'-e'+proposal.index+suffix;
          const sample=await runFemEvaluation({editor,settings:override??caseInput.settings,proposal:trial,sourceHash:run.sourceModelHash,
            candidateName:caseName,archivePrefix,readDocument:path=>readDocument(splitFemPath(path)),
            archiveGeometry:({receipt,runDirectory})=>archiveFemGeometry({receipt,runDirectory,
              prefix:archivePrefix,readBytes:readFemBytes,writeDocument:writeRun,readDocument:path=>readDocument(splitFemPath(path))}),
            onCandidate:async candidate=>{await persist(current=>{if(current.currentEvaluation?.index!==proposal.index)throw new Error('The active FEM evaluation changed.');
              current.currentEvaluation={...current.currentEvaluation,phase:'candidate-created',modelId:candidate.modelId};return current;});}});
          await writes;if(writeError)throw writeError;
          if(probe){
            const evidencePath=project.folder+'/optimizer-evaluation-'+tag+'-e'+proposal.index+suffix+'.json';
            const saved=await writeRun(evidencePath,sample.evidence);
            sample.reference={evidencePath,evidenceHash:saved.contentHash};
          }
          return sample;
          });
          if(!sameTransportValue(proposal,restoreOptimizer(run.snapshot).proposal()))
            throw new Error('The saved FEM proposal changed during the evaluation.');
          const caseEvidencePath=`${project.folder}/optimizer-evaluation-${id}-e${proposal.index}${suffix}.json`;
          const caseEvidenceSaved=await writeRun(caseEvidencePath,evaluated.evidence);
          evaluated.result.candidatePath=casePath;
          return {index:caseIndex+1,...(multiCase?{caseValue}:{}),result:evaluated.result,
            evidencePath:caseEvidencePath,evidenceHash:caseEvidenceSaved.contentHash};
          },
          onRecorded:async completedCases=>{
            if(multiCase)await persist(current=>{current.currentEvaluation={...current.currentEvaluation,phase:'case-recorded',
              completedCases};return current;});
          }});
        }catch(error){
          await writes;
          if(writeError||settings.strategy!=='bayesian'||!settings.skipInvalid||!error.designFailure||error.cancelled||!run.currentEvaluation?.operation)throw error;
          const prior=structuredClone(run.currentEvaluation),updated=restoreOptimizer(run.snapshot);
          updated.fail(error.message,{source:'fem-failed',candidatePath:prior.candidatePath,operationId:prior.operation.operationId,evaluation:prior});
          await persist(current=>({...current,updatedAt:new Date().toISOString(),snapshot:updated.snapshot(),currentEvaluation:null,
            status:updated.snapshot().history.length===settings.budget?'completed':'running'}));
          render({message:'Skipped infeasible design '+proposal.index+' · '+error.message,snapshot:run.snapshot});
          continue;
        }
        let evidencePath=caseResults[0].evidencePath,evidenceHash=caseResults[0].evidenceHash;
        let observation=caseResults[0].result,observationSource='fem';
        if(multiCase){
          const value=aggregateCaseValues(caseResults.map(item=>item.result.value),settings.evaluationCases.aggregation,settings.direction);
          evidencePath=`${project.folder}/optimizer-evaluation-${id}-e${proposal.index}.json`;
          const evidence={format:'fullmeta-optimizer-case-evaluation/1',sourceModel:settings.femModel,sourceModelHash:run.sourceModelHash,
            proposal:structuredClone(proposal),evaluationCases:structuredClone(settings.evaluationCases),cases:caseResults,value};
          const saved=await writeRun(evidencePath,evidence);evidenceHash=saved.contentHash;
          observation={...combineDetails(settings,caseResults.map(item=>item.result),aggregateCaseValues),...aggregateGradient(settings,caseResults.map(item=>item.result)),objective:settings.objective,unit:settings.objectiveUnit,value,caseCount:caseResults.length,
            aggregation:settings.evaluationCases.aggregation,caseParameter:settings.evaluationCases.parameter,
            caseUnit:settings.evaluationCases.unit,cases:caseResults.map(item=>({caseValue:item.caseValue,value:item.result.value}))};
          observationSource='fem-cases';
        }
        const updated=restoreOptimizer(run.snapshot);
        const accepted=updated.tell(observation.value,{source:observationSource,...observation,evidencePath,evidenceHash});
        const reason=stopping(settings,updated.snapshot().history);
        const done=Boolean(reason)||updated.snapshot().history.length>=settings.budget;
        await persist(current=>({...current,status:done?'completed':'running',updatedAt:new Date().toISOString(),
          snapshot:updated.snapshot(),...(reason?{termination:reason}:{}),currentEvaluation:null}));
        if(reason)break;
        render({message:`Recorded FEM evaluation ${accepted.index} of ${settings.budget}.`,snapshot:run.snapshot});
      }
      if(!run.snapshot.history.some(row=>row.status==='success'))throw Error('No feasible FEM evaluation completed.');
      completed=true;
      services.operation.finishProgress(progressId,{state:'success',message:'Optimization completed.',completed:run.snapshot.history.length,total:settings.budget,progress:100});
      render({message:'Optimization completed with checked FEM evaluations.',snapshot:run.snapshot});
      services.ui.setStatus('Optimization completed with FEM.', 'good');
      if(!inList)await closeDialog();
      return {run:runPath,mode:'automatic',snapshot:run.snapshot};
    }catch(error){
      try{await writes;}catch{/* Preserve the first persistence failure below. */}
      if(!writeError){try{await persist(current=>({...current,status:'interrupted',updatedAt:new Date().toISOString(),
        currentEvaluation:current.currentEvaluation?{...current.currentEvaluation,phase:'interrupted',message:error.message,
          ...(editor?.lastObservedOperation?{lastObservedOperation:editor.lastObservedOperation}:{})}:null}));}catch(saveError){writeError=saveError;}}
      if(inList){
        await closeDialog();
        if(editor||writeError)error.unsafe=true;
      }
      const message=writeError?`${error.message} Could not update the run record: ${writeError.message}`:error.message;
      services.operation.finishProgress(progressId,{state:'error',message});
      render({message:`Optimization stopped: ${message}`,snapshot:run.snapshot});
      dialog?.update({message:`Optimization stopped: ${message}`,canClose:true});
      throw Object.assign(new Error(message,{cause:error}),{unsafe:error.unsafe,cancelled:error.cancelled});
    }finally{
      services.operation.finish(kind,progressId);
      if(completed&&!inList&&dialog)dialog.update({message:'Optimization completed. Close the settled FEM editor.',canClose:true});
    }
  };
  const startAutomatic = guarded(async () => {
    if (run) throw new Error('This task already has an active run. Reopen it to start another.');
    return startJob(await checkedSettings(),projectIdentity());
  });
  async function executeScoped(settings,source) {
    const progressId=services.operation.createId(),kind='optimizer.scoped';
    services.operation.start(kind,progressId);
    let completed=false;
    try {
      services.operation.beginProgress({id:progressId,kind,label:'Optimizing method',message:'Evaluating routing…',
        cancellable:false,completed:run.snapshot.history.length,total:settings.budget});
      while(run.snapshot.history.length<settings.budget) {
        const optimizer=restoreOptimizer(run.snapshot);
        const proposal=optimizer.proposal()||optimizer.ask();
        if(!proposal)break;
        let saved=await writeRun(runPath,{...run,status:'running',snapshot:optimizer.snapshot(),
          currentEvaluation:{index:proposal.index,proposal},updatedAt:new Date().toISOString()},runHash);
        run=saved.model;runHash=saved.contentHash;
        const message='Evaluation '+proposal.index+' of '+settings.budget;
        render({message,snapshot:run.snapshot,source:run.source,runPath});
        const update=f=>services.operation.updateProgress(progressId,{message:message+' · '+Math.floor(f*100)+'%',
          completed:run.snapshot.history.length,total:settings.budget,
          progress:100*(run.snapshot.history.length+f)/settings.budget});
        update(0);
          const result=await source.adapter.evaluate(source.document,proposal.parameters,update,settings.objective);
        const accepted=optimizer.tell(result.value,{source:'scoped-application',...result});
        const reason=stopping(settings,optimizer.snapshot().history);
        const done=Boolean(reason)||optimizer.snapshot().history.length>=settings.budget;
        saved=await writeRun(runPath,{...run,status:done?'completed':'running',snapshot:optimizer.snapshot(),
          currentEvaluation:null,updatedAt:new Date().toISOString(),...(reason?{termination:reason}:{})},runHash);
        run=saved.model;runHash=saved.contentHash;
        render({message:'Recorded evaluation '+accepted.index+'.',snapshot:run.snapshot});
        if(done)break;
      }
      completed=true;
      services.ui.setStatus('Method optimization completed.','good');
      render({message:'Method optimization completed.',snapshot:run.snapshot});
      return {run:runPath,mode:'scoped',snapshot:run.snapshot};
    }catch(error) {
      try{const saved=await writeRun(runPath,{...run,status:'interrupted',updatedAt:new Date().toISOString()},runHash);
        run=saved.model;runHash=saved.contentHash;}catch{}
      throw error;
    }finally {
      services.operation.finishProgress(progressId,{state:completed?'success':'error',
        message:completed?'Optimization completed.':'Optimization interrupted.',
        completed:run.snapshot.history.length,total:settings.budget,
        progress:100*run.snapshot.history.length/settings.budget});
      services.operation.finish(kind,progressId);
    }
  }
  async function startScopedJob(settings,project,sourceDocument) {
    const adapter=await scopedOptimizer(sourceDocument.model,settings.femModel);
    const binding=adapter.validate(settings,sourceDocument.model);
    const snapshot=createOptimizer(optimizerConfiguration(settings)).snapshot();
    const values=new Map(adapter.parameters(sourceDocument.model).map(p=>[p.symbol,Number(p.expression)]));
    snapshot.initial[0]=settings.variables.map(v=>{
      const x=values.get(v.name),low=v.scale==='log'?Math.log(v.lower):v.lower,
        high=v.scale==='log'?Math.log(v.upper):v.upper;
      const y=v.scale==='log'?Math.log(x):x;
      return Math.max(0,Math.min(1,(y-low)/(high-low)));
    });
    runPath=project.folder+'/optimizer-run-'+crypto.randomUUID().replaceAll('-','')+'.json';
    const initial={format:runFormat,mode:'scoped',status:'running',project:project.path,sourceModel:settings.femModel,
      sourceModelHash:sourceDocument.contentHash,source:binding,settings:studySettings(settings),
      createdAt:new Date().toISOString(),snapshot,currentEvaluation:null};
    const saved=await writeRun(runPath,initial);run=saved.model;runHash=saved.contentHash;
    try{localStorage.setItem(pointerKey(project.path),runPath);}catch{}
    return executeScoped(settings,{adapter,document:sourceDocument.model});
  }
  async function startJob(settings,project){
    const sourceDocument=await readDocument(splitFemPath(settings.femModel));
    if(sourceDocument.model?.application!=='fem')return startScopedJob(settings,project,sourceDocument);
    const binding=validateFemBinding(settings,sourceDocument.model);
    const study=sourceDocument.model.model.study.find(item=>item.id===settings.studyId);
    if(study?.parameterSweep||!['stationary','frequencyDomain','transient','eigenfrequency','propagationMode'].includes(study?.type))
      throw new Error('Automatic FEM evaluations currently require an unswept FEM Study.');
    const optimizer=createOptimizer(optimizerConfiguration(settings)),id=crypto.randomUUID().replaceAll('-','');
    runPath=`${project.folder}/optimizer-run-${id}.json`;
    const initial={format:runFormat,mode:'automatic',status:'running',project:project.path,sourceModel:settings.femModel,
      sourceModelHash:sourceDocument.contentHash,source:binding,settings:studySettings(settings),createdAt:new Date().toISOString(),
      snapshot:optimizer.snapshot(),currentEvaluation:null};
    const saved=await writeRun(runPath,initial);run=saved.model;runHash=saved.contentHash;
    try{localStorage.setItem(pointerKey(project.path),runPath);}catch{/* The saved run remains in the project. */}
    return executeAutomatic({settings,binding,id,project});
  }
  const readList=guarded(async()=>{
    services.draft.commit();
    const owner=projectIdentity(),cfg=services.resolveInputs({model:'document.model'}).model.model.queue;
    const paths=listPaths(cfg?.files,owner.folder);
    if(!paths.length)throw Error('Enter the paths of the studies to inspect.');
    const rows=await Promise.all(paths.map(async path=>{
      const row={path,state:'No saved run in this browser'};
      try{
        const file=localStorage.getItem(pointerKey(path));
        if(!file)return row;
        if(splitFemPath(file).folder!==splitFemPath(path).folder||!/^optimizer-run-[a-f0-9]{32}\.json$/.test(splitFemPath(file).file))throw Error('Invalid saved run reference.');
        const stored=(await readDocument(splitFemPath(file))).model;
        if(stored.project!==path||stored.format!==runFormat)throw Error('Run does not match the selected task.');
        const data=summary(stored.snapshot),active=stored.currentEvaluation;
        const state=stored.status==='interrupted'?'Interrupted · '+(active?.message??'review this run'):
          stored.status==='running'?'Unfinished · '+(active?.phase??'between designs'):stored.termination||stored.status;
        Object.assign(row,data,{state,run:file,method:stored.settings.strategy});
      }catch(e){row.state=e.message;}
      return row;
    }));
    const batchStatus='Saved runs · '+rows.filter(row=>row.success>0).length+' of '+rows.length+' with observations';
    render({batchStatus,rows});return {batchStatus,rows};
  });
  const runList=retry=>guarded(async()=>{
    if(run)throw Error('Reopen the task before starting the study list.');
    await checkedSettings();
    const owner=projectIdentity(),cfg=services.resolveInputs({model:'document.model'}).model.model.queue;
    const paths=listPaths(cfg?.files,owner.folder);
    if(!paths.length)throw Error('List at least one saved Optimizer file.');
    const rows=paths.map(path=>({path,state:'Waiting'}));
    const report=owner.folder+'/optimizer-list-'+crypto.randomUUID().replaceAll('-','')+'.json';
    let hash;
    const save=async()=>{hash=(await writeRun(report,{format:'fullmeta-optimizer-list/1',project:owner.path,rows},hash)).contentHash;};
    inList=true;
    try{
      await save();
      try{localStorage.setItem(pointerKey(owner.path)+'/list',report);}catch{}
      for(const [i,row] of rows.entries()){
        row.state='Checking';render({rows:[...rows],report,batchStatus:'Study '+(i+1)+' of '+rows.length+' · '+row.path});
        let abort=false;
        try{
          const project={...splitFemPath(row.path),path:row.path},doc=await readDocument(project);
          if(doc.model?.application!=='optimizer')throw Error('Expected an Optimizer task.');
          const errors=services.validation.model(doc.model);
          if(errors.length)throw Error(String(errors[0]));
          const settings=projectSettings(doc.model.model,project.folder);
          row.method=settings.strategy;row.state='Running';row.projectHash=doc.contentHash;
          await save();
          if(retry){
            const previous=localStorage.getItem(pointerKey(row.path));
            if(previous){
              const ref=splitFemPath(previous);
              if(ref.folder!==project.folder||!/^optimizer-run-[a-f0-9]{32}\.json$/.test(ref.file))throw Error('Invalid previous run reference.');
              const stored=(await readDocument(ref)).model;
              if(stored.project!==project.path||stored.format!==runFormat)throw Error('Unexpected previous run identity.');
              if(stored.mode==='automatic'&&stored.status==='completed'&&sameTransportValue(stored.settings,studySettings(settings))
                &&stored.sourceModelHash===(await readDocument(splitFemPath(settings.femModel))).contentHash){
                const info=summary(stored.snapshot);
                if(info.success){
                  Object.assign(row,info,{state:'Previously completed',run:previous});await save();continue;
                }
              }
            }
          }
          await startJob(settings,project);
          Object.assign(row,summary(run.snapshot),{state:run.termination||'Completed',run:runPath});
        }catch(error){
          row.state='Failed · '+error.message;if(runPath)row.run=runPath;
          abort=error.cancelled||!cfg.continueOnError||error.unsafe;
        }finally{
          run=null;runHash=null;runPath=null;
          render({snapshot:null,rows:[...rows],runPath:null,source:null});
        }
        await save();
        if(abort)break;
      }
      const passed=rows.filter(r=>r.success>0).length;
      const batchStatus='Study list finished · '+passed+' of '+rows.length+' with successful evaluations';
      render({batchStatus,rows:[...rows]});services.ui.setStatus(batchStatus,passed===rows.length?'good':'error');
      return {report,rows};
    }finally{if(sharedSession)await sharedSession.close();inList=false;}
  });
  const continueAutomatic = guarded(async () => {
    if(!run||!['automatic','scoped'].includes(run.mode)||!['interrupted','running'].includes(run.status))
      throw new Error('Open an unfinished automatic run before continuing.');
    const settings=await checkedSettings(),project=projectIdentity();
    if(run.project!==project.path)throw new Error('The run belongs to a different task.');
    const source=await sourceFor(settings);
    if(source.contentHash!==run.sourceModelHash)throw new Error('The original FEM source changed since this run was created.');
    if(run.mode==='scoped')return executeScoped(settings,source);
    render({message:'Checking saved candidates, results and the interrupted evaluation…'});
    const checked=await checkAutomaticResume({run,runPath,settings,readDocument:path=>readDocument(splitFemPath(path)),readArtifact:readFemArtifact});
    const next={...run,status:'running',updatedAt:new Date().toISOString(),
      resumptions:[...(run.resumptions||[]),{at:new Date().toISOString(),savedStatus:run.status,
        interruption:structuredClone(run.currentEvaluation)}],
      currentEvaluation:run.currentEvaluation?{...run.currentEvaluation,phase:'resuming'}:null};
    const saved=await writeRun(runPath,next,runHash);run=saved.model;runHash=saved.contentHash;
    return executeAutomatic({settings,binding:source.binding,id:checked.id,project,recovery:checked});
  });
  const queue = {path:['model','queue']},resultsPanel={path:['model','results']};
  const selection = { path: ['model','study'] };
  const problem = { path: ['model','problem'] };
  const originalSchema=base.modelEditorSchema;
  const editorSchema={...originalSchema,resolveModelEditorSchema(...args){
    const node=originalSchema.resolveModelEditorSchema(...args);
    if(node?.properties?.sampleIndex && (settingsDraft?.()?.reduction??current.problem.reduction)!=='Index'){
      const properties={...node.properties};delete properties.sampleIndex;return {...node,properties};
    }
    if(node?.properties?.stopAtTarget&&!(settingsDraft?.()?.stopAtTarget??current.termination?.stopAtTarget)){
      const properties={...node.properties};delete properties.targetValue;return {...node,properties};
    }
    if(!node?.properties?.strategy)return node;
    const properties={...node.properties};
    const method=settingsDraft?.()?.strategy || current.study.strategy;
    if(!['adam','adamw'].includes(method))delete properties.learningRate;
    for(const [field,type] of Object.entries({weightDecay:'adamw',memory:'lbfgs',candidates:'bayesian'}))
      if(method!==type)delete properties[field];
    if(method==='bayesian'){delete properties.gradientMethod;delete properties.verifyGradient;}
    else delete properties.skipInvalid;
    if(method==='bayesian'||!(settingsDraft?.()?.verifyGradient??current.study.verifyGradient))delete properties.gradientTolerance;
    if(method==='bayesian'||(settingsDraft?.()?.gradientMethod??current.study.gradientMethod)!=='numerical')delete properties.differenceStep;
    return {...node,properties};
  }};
  return {
    ...base,
    modelEditorSchema:editorSchema,
    renderPreview(args){
      const previous=current.design?.variables?.length;
      if(args.model?.model)current=sections(args.model.model);
      if(previous!==current.design?.variables?.length)designPanel?.update({...panelProps(),kind:'design'});
      graph.preview(args);
      const problem=current.problem;
      if(!run&&!locked&&services&&problem?.femModel&&problem.femModel!==lookupKey){
        loadedFem=null;
        void discover(problem).catch(e=>{if(!run&&lookupKey===problem.femModel)render({message:e.message,studies:[],parameters:[],objectives:[],studyId:'',compatibility:''});});
      }else if(loadedFem&&!locked&&!run&&problem.femModel===lookupKey){
        try{const updated=describeSource(loadedFem,problem);if(updated.studyId!==view.studyId||updated.compatibility!==view.compatibility||updated.selectedObjective!==view.selectedObjective)render(updated);}catch{}
      }
    },
    createModelDocument: args => createOptimizerProject(schema, args),
    manifest: { ...base.manifest, name: 'Optimizer' },
    modelEditorUi: { ...base.modelEditorUi, panels: [{selector:'#optimizer-design-picker',when:{path:['model','design']}},{selector:'#optimizer-case-picker',when:{path:['model','cases']}},{ selector: '#optimizer-status', when: selection },{selector:'#optimizer-source',when:problem},{selector:'#optimizer-list',when:queue},{selector:'#optimizer-best',when:resultsPanel}] },
    actionBindings: [
      ...base.actionBindings,
      { id:'optimizer.refreshList',label:'Refresh listed runs',selector:'#optimizer-refresh-list',placement:'selection',when:queue },
      { id:'optimizer.retry',label:'Run unfinished studies',selector:'#optimizer-retry',placement:'selection',when:queue },
      { id:'optimizer.list',label:'Run study list',selector:'#optimizer-queue-run',placement:'selection',when:queue },
      {id:'optimizer.check',label:'Check study',selector:'#optimizer-check',placement:'selection',when:selection},
      { id: 'optimizer.objectives', label: 'Load model inputs', selector: '#optimizer-objectives', placement: 'selection', when: problem },
      { id: 'optimizer.start', label: 'Start optimization', selector: '#optimizer-start', placement: 'selection', when: selection },
      { id: 'optimizer.auto', label: 'Run automatically', selector: '#optimizer-auto', placement: 'selection', when: selection },
      { id: 'optimizer.record', label: 'Record observation', selector: '#optimizer-record', placement: 'selection', when: selection },
      { id: 'optimizer.resume', label: 'Resume last run', selector: '#optimizer-resume', placement: 'selection', when: selection },
      { id: 'optimizer.continue', label: 'Continue automatic run', selector: '#optimizer-continue', placement: 'selection', when: selection },
    ],
    actions(value) { services = value; return { 'document.validate': () => services.validate(), 'optimizer.check': previewStudy,'optimizer.objectives': loadObjectives, 'optimizer.start': start, 'optimizer.refreshList': readList,'optimizer.list': runList(false),'optimizer.retry':runList(true),'optimizer.auto': startAutomatic, 'optimizer.record': record, 'optimizer.resume': resume, 'optimizer.continue': continueAutomatic }; },
    createWidgetComponents({ onCommand, getSettingsDraft }) { fieldCommand = onCommand; settingsDraft = getSettingsDraft; return {}; },
    mountEditorPanels({ settingsView }) {
      const host = settingsView.ownerDocument.createElement('div');
      host.dataset.applicationPanel = 'optimizer';
      host.id = 'optimizer-status'; host.dataset.modelEditorPanel = 'optimizationStatus'; host.hidden = true;
      settingsView.append(host); panel = mountReactComponent(host, OptimizerStatus, panelProps());
      const sourceHost=host.cloneNode(false);
      sourceHost.id='optimizer-source';sourceHost.dataset.modelEditorPanel='optimizerSource';
      settingsView.append(sourceHost);
      sourcePanel=mountReactComponent(sourceHost,SourcePanel,panelProps());
      const extra=(id,component)=>{
        const element=host.cloneNode(false);element.id=id;element.dataset.modelEditorPanel=id;
        settingsView.append(element);return mountReactComponent(element,component,{view});
      };
      designPanel=extra('optimizer-design-picker',SelectorPanel);
      casePanel=extra('optimizer-case-picker',SelectorPanel);
      designPanel.update({...panelProps(),kind:'design'});casePanel.update({...panelProps(),kind:'cases'});
      listPanel=extra('optimizer-list',RunTable);bestPanel=extra('optimizer-best',BestPanel);
      return () => { designPanel?.dispose();casePanel?.dispose();listPanel?.dispose();bestPanel?.dispose();graph.clear();sourcePanel?.dispose();sourceHost.remove();panel?.dispose();panel=null;host.remove(); };
    },
  };
}
