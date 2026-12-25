import React from '@fullmeta/module/shared/react/react-runtime.js';
import {mountReactComponent} from '@fullmeta/module/shared/react/mount.js';
import {requestFieldResultSelection} from './result-selection.js';

const summaries=new WeakMap();
const histories=new WeakMap();
function StudyHistory({view}){
  if(view.loading)return <p role="status">Reading the selected Study's saved run…</p>;
  if(view.loadError)return <p role="alert">{view.loadError}</p>;
  return <>{view.active?<p>Observed run {view.active.runId} · worker {view.active.liveness}</p>:null}{view.empty?<p>{view.message}</p>:<dl>
    <dt>Run</dt><dd>{view.runId}</dd><dt>State</dt><dd>{view.state}</dd><dt>Started</dt><dd>{view.startedAt}</dd><dt>Finished</dt><dd>{view.completedAt}</dd><dt>{view.durationLabel}</dt><dd>{view.durationSeconds===null?'Unavailable':`${view.durationSeconds} s`}</dd>{view.error?<><dt>Diagnostic</dt><dd>{view.error}</dd></>:null}
  </dl>}</>;
}
export function renderStudyHistory(host,view){
  if(!host)return;const mount=histories.get(host);if(mount?.inspect().mounted)mount.update({view});else histories.set(host,mountReactComponent(host,StudyHistory,{view}));
}
function FieldStatus({context}){
  const state=context.fieldPlotState,selected=context.selectedPath&&context.valueAt(context.selectedPath),ready=state?.actionId===selected?.id&&state.isCurrent;
  const transient=ready&&state.data.transient,eigenfrequency=ready&&state.data.eigenfrequency,propagationMode=ready&&state.data.propagationMode,studyCases=transient||eigenfrequency||propagationMode,cases=state?.resolved?.availableCases||[],times=state?.resolved?.availableTimes||[],modes=state?.resolved?.availableModes||[];
  const studies=(context.model?.model?.study||[]).filter(item=>typeof item?.id==='string');
  const change=selection=>{requestFieldResultSelection(context.model,selected.id,selection);context.loadResultAction(selected).catch(error=>context.showResultMessage(error.message));};
  return <section aria-label="Field source"><p role="status">{ready?`${state.resolved.studyName||state.data.studyId} · run ${state.data.runId} · ${state.data.stationary?'Stationary':context.fieldPointLabel(state)} · ${state.data.nodes.length} nodes · ${state.data.cells.length} elements`:context.fieldPlotLoadStatus?.message||'Select a saved field result to inspect its source.'}</p>
    {ready && (state.data.solver || state.data.solverMetadata || state.data.discretization || Number.isSafeInteger(state.data.unknowns) || Number.isFinite(state.data.linearSolveResidual) || Number.isFinite(state.data.relativeResidual)) ? <dl>
      {state.data.solver ? <><dt>Solver</dt><dd>{state.data.solver}</dd></> : null}
      {state.data.discretization?.fieldFormulation || state.data.discretization?.elementOrder ? <><dt>Discretization</dt><dd>{[state.data.discretization.fieldFormulation,state.data.discretization.elementOrder?`order ${state.data.discretization.elementOrder}`:null].filter(Boolean).join(' · ')}</dd></> : null}
      {Number.isSafeInteger(state.data.unknowns) ? <><dt>Unknowns</dt><dd>{state.data.unknowns}</dd></> : null}
      {state.data.solverMetadata?.ordering ? <><dt>Ordering</dt><dd>{state.data.solverMetadata.ordering}</dd></> : null}
      {Number.isSafeInteger(state.data.solverMetadata?.threads) ? <><dt>Threads</dt><dd>{state.data.solverMetadata.threads}</dd></> : null}
      {state.data.solverMetadata?.constitutiveQuadrature ? <><dt>Constitutive quadrature</dt><dd>{state.data.solverMetadata.constitutiveQuadrature}</dd></> : null}
      {Number.isFinite(state.data.linearSolveResidual) ? <><dt>Linear solve residual</dt><dd>{state.data.linearSolveResidual.toExponential(3)}</dd></> : null}
      {Number.isFinite(state.data.relativeResidual) ? <><dt>Relative residual</dt><dd>{state.data.relativeResidual.toExponential(3)}</dd></> : null}
    </dl> : null}
    {ready&&studies.length>1?<label>Study <select value={state.resolved.studyId||''} onChange={event=>change({studyId:event.target.value,caseIndex:0,sampleIndex:undefined,timeSeconds:undefined,modeIndex:undefined,frequencyGHz:undefined})}>{studies.map(item=><option key={item.id} value={item.id}>{item.name||item.id}</option>)}</select></label>:null}
    {studyCases&&cases.length>1?<label>Parameter case <select value={String(state.resolved.caseIndex)} onChange={event=>change({caseIndex:Number(event.target.value),sampleIndex:undefined,timeSeconds:undefined,modeIndex:undefined})}>{cases.map(item=><option key={item.caseIndex} value={String(item.caseIndex)}>{item.label}</option>)}</select></label>:null}
    {transient&&times.length?<label>Time <select value={String(state.resolved.sampleIndex)} onChange={event=>change({sampleIndex:Number(event.target.value),timeSeconds:undefined})}>{times.map(item=><option key={item.sampleIndex} value={String(item.sampleIndex)}>{item.timeSeconds} s</option>)}</select></label>:null}
    {(eigenfrequency||propagationMode)&&modes.length?<label>Mode <select value={String(state.resolved.modeIndex)} onChange={event=>change({modeIndex:Number(event.target.value)})}>{modes.map(item=><option key={item.modeIndex} value={String(item.modeIndex)}>{item.label}</option>)}</select></label>:null}
  </section>;
}

export function renderResultSettings(context){
  const host=context.$('[data-model-editor-extension="resultSettings"]');if(!host)return;
  const action=Array.isArray(context.selectedPath)&&context.isResultPath(context.selectedPath)?context.valueAt(context.selectedPath):null;
  host.hidden=!context.isFieldResultAction(action);
  if(host.hidden)return;
  const existing=summaries.get(host);
  if(existing?.inspect().mounted)existing.update({context});else summaries.set(host,mountReactComponent(host,FieldStatus,{context}));
}

function ClearResultsDialog(){return <dialog data-model-editor-extension="clearResults" aria-labelledby="clear-results-title">
  <h2 id="clear-results-title">Clear results</h2><p id="clear-results-description"/><p id="clear-results-path"/>
  <button type="button" id="cancel-clear-results" onClick={event=>event.currentTarget.closest('dialog').close('cancel')}>Cancel</button>
  <button type="button" id="confirm-clear-results" onClick={event=>event.currentTarget.closest('dialog').close('clear')}>Clear results</button>
</dialog>;}

export function mountEditorPanels({settingsView}){
  const host=settingsView.ownerDocument.createElement('div');host.dataset.applicationPanel='fem';settingsView.append(host);
  const dialogHost=host.ownerDocument.createElement('div'),fieldHost=host.ownerDocument.createElement('div');fieldHost.dataset.modelEditorExtension='resultSettings';fieldHost.hidden=true;host.append(dialogHost,fieldHost);
  const history=host.ownerDocument.createElement('section');history.id='fem-study-history';history.dataset.modelEditorPanel='studyHistory';history.hidden=true;
  const heading=host.ownerDocument.createElement('h3');heading.dataset.modelEditorPanelHeading='';heading.textContent='Last finished run';history.append(heading);
  const historyBody=host.ownerDocument.createElement('div');historyBody.dataset.femStudyHistory='';history.append(historyBody);host.append(history);
  const mount=mountReactComponent(dialogHost,ClearResultsDialog,{});
  return ()=>{summaries.get(fieldHost)?.dispose();summaries.delete(fieldHost);histories.get(historyBody)?.dispose();histories.delete(historyBody);mount.dispose();host.remove();};
}
