/** Resolve FullMeta paths against their declaring document or workspace root. */
export function resolveFullMetaPath(reference, declaringFile, workspaceRoot) {
  if (typeof reference !== 'string' || !reference || reference.includes('\\') || /[?#%:]/.test(reference) || reference.startsWith('/'))
    throw new Error('Invalid FullMeta path.');
  const root = new URL('./', workspaceRoot);
  const declaring = new URL(declaringFile, root);
  if (declaring.origin !== root.origin || !declaring.pathname.startsWith(root.pathname)) throw new Error('Declaring file is outside FullMeta.');
  const relative = reference.startsWith('./') || reference.startsWith('../');
  const result = new URL(reference, relative ? declaring : root);
  if (result.origin !== root.origin || !result.pathname.startsWith(root.pathname)) throw new Error('Path is outside FullMeta.');
  return result;
}

/** A model may select global applications or .applications packages in an ancestor. */
export function resolveScopedApplication(reference, modelFile, workspaceRoot) {
  const root = new URL('./', workspaceRoot);
  const model = new URL(modelFile, root);
  const application = resolveFullMetaPath(reference, model, root);
  const modelPath = model.pathname.slice(root.pathname.length);
  const appPath = application.pathname.slice(root.pathname.length);
  const global = /^applications\/[a-z][a-z0-9-]{0,47}\/catalog\.json$/.test(appPath);
  const match = /^(?:(.+)\/)?\.applications\/([a-z][a-z0-9-]{0,47})\/catalog\.json$/.exec(appPath);
  const folder = modelPath.slice(0, modelPath.lastIndexOf('/'));
  const owner = match?.[1] || '';
  if (!global && !(match && (!owner || folder === owner || folder.startsWith(owner + '/'))))
    throw new Error('Method must be global or belong to the model folder or an ancestor.');
  return application;
}
