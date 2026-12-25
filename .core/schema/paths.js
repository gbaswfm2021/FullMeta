export function canonicalWorkspaceSchemaUrl(value){return new URL(value);}

/** Resolve a model's selected schema only inside its declared application package. */
export function applicationSchemaUrl(value, workspaceUrl, applicationId) {
  if (typeof applicationId !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/.test(applicationId)) {
    throw new Error('The document must declare a valid method before loading its schema.');
  }
  const root = new URL('./', workspaceUrl);
  const url = canonicalWorkspaceSchemaUrl(value, root);
  const packageRoot = new URL(`applications/${applicationId}/`, root);
  if (url.protocol !== root.protocol || url.origin !== root.origin
    || !url.pathname.startsWith(packageRoot.pathname) || url.search
    || /%2f|%5c/i.test(url.pathname)) {
    throw new Error(`The selected schema must be inside applications/${applicationId}/.`);
  }
  return url;
}

/** "absolute" means from FullMeta, rather than an operating-system drive root. */
export function schemaResourceUrl(path, { rootUrl, schemaUrl, pathType = 'absolute' }) {
  if (typeof path !== 'string' || !path || path.includes('\\') || /[:?#%]/.test(path)
    || path.startsWith('/') || !['absolute', 'relative'].includes(pathType)
    || (pathType === 'absolute' && path.split('/').includes('..'))) {
    throw new Error('Paths must use forward slashes and an absolute or relative schema path mode.');
  }
  const root = new URL('./', rootUrl);
  const url = new URL(path, pathType === 'absolute' ? root : schemaUrl);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) throw new Error('Schema paths must stay inside the FullMeta folder.');
  return url;
}
