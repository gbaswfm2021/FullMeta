import {prepareFieldSurfaces,resolveCutPlanes} from '../ui/field-surfaces.js';

const settings=action=>JSON.stringify([action?.quantity,action?.cutPlanePositions,action?.deformationScale]);

export function commitCheckedFieldEdit(context, {model, selectedPath, draft, path}) {
  const state = context?.fieldPlotState;
  if (!state?.isCurrent || context.model !== model || context.currentTab !== 'settings'
    || JSON.stringify(context.selectedPath) !== JSON.stringify(selectedPath)
    || !context.isResultPath(selectedPath)) return null;
  const action = context.valueAt(selectedPath);
  if (action?.type !== 'field' || action.id !== state.actionId) return null;

  const [field, axis, group, member] = path;
  let change;
  if (field === 'quantity' && path.length === 1) {
    change = draft.quantity;
  } else if (field === 'deformationScale' && path.length === 1) {
    change = draft.deformationScale;
  } else if (field === 'cutPlanePositions' && state.data.dimension === 3) {
    const previous = action.cutPlanePositions || {};
    const next = draft.cutPlanePositions || {};
    if (path.length === 1) {
      const changed = Object.keys({...previous, ...next}).filter(key => JSON.stringify(previous[key]) !== JSON.stringify(next[key]));
      if (changed.length !== 1 || !['x', 'y', 'z'].includes(changed[0])) return null;
      change = next;
    } else if (path.length === 4 && ['x', 'y', 'z'].includes(axis)
      && group === 'coordinate' && ['expression', 'unit'].includes(member)
      && previous[axis]?.mode === 'explicitValues') {
      change = {...previous, [axis]: {...previous[axis], coordinate: {
        ...previous[axis].coordinate, [member]: next[axis].coordinate[member],
      }}};
    } else return null;
  } else return null;

  // The host's targeted recipe update refreshes Settings. Preserve any draft
  // that also contains an unrelated edit, such as a different case or name.
  const changes = {[field]: change};
  if (JSON.stringify({...action, ...changes}) !== JSON.stringify(draft)) return null;
  try {
    context.updateFieldPlotRecipe(action.id, changes);
    return {status: 'Updated the field plot. Save to keep the change.', statusKind: 'good'};
  } catch (error) {
    return {status: error.message, statusKind: 'error'};
  }
}

export function fieldComponentHasSamples(data,symbol){
  return Boolean(data?.quantities?.some(quantity=>quantity.symbol===symbol)
    ||Object.hasOwn(data?.fields||{},symbol)
    ||Object.hasOwn(data?.cellFields||{},symbol));
}
export function checkedFieldEditErrors(model,state){
  if(!state?.isCurrent)return [];
  const action=model?.model?.results?.find(action=>action.id===state.actionId);
  if(!action||settings(action)===settings(state.action)||JSON.stringify(action.filters)!==JSON.stringify(state.action.filters))return [];
  try{
    if(!fieldComponentHasSamples(state.data,action.quantity?.component))throw new Error('The selected quantity has no values in this checked sample.');
    resolveCutPlanes(state.data,action.cutPlanePositions,state.symbols);
    if(action.deformationScale)prepareFieldSurfaces(state.data,action,{symbols:state.symbols});
    return [];
  }catch(error){return [`/model/results/${model.model.results.indexOf(action)}: ${error.message}`];}
}

/** Reuse checked samples for presentation-only edits; case changes use the resolver. */
export function updateCheckedFieldView(model,state){
  if(!state?.isCurrent)return false;
  const action=model?.model?.results?.find(action=>action.id===state.actionId);
  if(!action||settings(action)===settings(state.action)||JSON.stringify(action.filters)!==JSON.stringify(state.action.filters))return false;
  const errors=checkedFieldEditErrors(model,state);if(errors.length)throw new Error(errors[0]);
  const surfaces=prepareFieldSurfaces(state.data,action,{symbols:state.symbols});
  Object.assign(state,surfaces,{action:structuredClone(action)});return true;
}
