// Application-owned, ephemeral field-result selection; no project JSON is changed.
const pending=new WeakMap();

export function requestFieldResultSelection(model,actionId,selection) {
  if(!model||typeof model!=='object'||typeof actionId!=='string'||!actionId)throw new Error('Field result selection requires an active model and action.');
  let actions=pending.get(model);if(!actions){actions=new Map();pending.set(model,actions);}
  actions.set(actionId,{...selection});
}

export function takeFieldResultSelection(model,actionId) {
  if(!model||typeof model!=='object')return undefined;
  const actions=pending.get(model),selection=actions?.get(actionId);
  if(selection)actions.delete(actionId);
  return selection;
}
