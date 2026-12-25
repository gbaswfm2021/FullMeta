const stable = value => Array.isArray(value) ? `[${value.map(stable).join(',')}]`
  : value && typeof value === 'object' ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`
  : JSON.stringify(value);

/** Invoke a declared native action and return its checked operation context together. */
export async function embeddedNativeAction(session,{action,expectedRevision}) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision<0 || typeof action!=='string')
    throw new Error('Choose a declared native action and its current editing revision.');
  const before=session.inspect(), beforeSnapshot=session.snapshot();
  const binding=before.nativeOperations?.actions?.find(item=>item.id===action);
  const document=beforeSnapshot.state?.document;
  if (!binding?.apiContract?.operationContract || before.transactions?.unsaved || before.transactions?.settingsDirty
    || before.transactions?.jsonDirty || before.transactions?.busy || !before.document?.path
    || document?.path!==before.document.path || !/^[a-f0-9]{64}$/.test(document.contentHash || ''))
    throw new Error('Choose an available native action on a saved, settled document.');
  const result=await session.dispatch('application.action',{id:action},{expectedRevision});
  const after=session.inspect(), afterSnapshot=session.snapshot(), last=after.nativeOperations?.last;
  if (last?.state!=='success' || !last.operationId || last.action!==binding.execution?.operation
    || stable(last.result)!==stable(result.result) || stable(last.identity)!==stable(result.result?.operationContract)
    || stable(before.document)!==stable(after.document) || stable(before.selection?.path)!==stable(after.selection?.path)
    || stable(document.model)!==stable(afterSnapshot.state?.document?.model)
    || document.contentHash!==afterSnapshot.state?.document?.contentHash)
    throw new Error('The native operation result could not be tied to the same visible editor context.');
  return {terminal:result.result,operationId:last.operationId,identity:last.identity,
    document:after.document,selection:after.selection,model:afterSnapshot.state.document.model,
    modelHash:afterSnapshot.state.document.contentHash,revision:result.revision};
}
