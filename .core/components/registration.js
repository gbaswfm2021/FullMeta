import {resolveScopedApplication} from './paths.js';

/** Validate and normalize an explicitly selected folder-owned package. */
export async function scopedApplicationRegistration(reference, modelUrl, root, expectedId, fetcher=globalThis.fetch) {
  const url=resolveScopedApplication(reference,modelUrl,root);
  const response=await fetcher(url,{cache:'no-store'});
  if(!response.ok)throw new Error(`Could not load local method descriptor (${response.status}).`);
  return normalizeScopedRegistration(await response.json(), url, root, expectedId);
}

export function normalizeScopedRegistration(entry, url, root, expectedId) {
  const directory=new URL('./',url), id=directory.pathname.split('/').filter(Boolean).at(-1);
  if(entry.format!=='fullmeta-application/1'||entry.id!==id||id!==expectedId||typeof entry.name!=='string'||!entry.name.trim()||(entry.runtimePackage!==undefined&&typeof entry.runtimePackage!=='boolean'))
    throw new Error('Local method descriptor has an invalid identity or runtime.');
  const file=(value,ext)=>{
    if(typeof value!=='string'||!/^\.\/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(value)||!value.endsWith(ext))throw new Error('Local method files must be directly inside their package.');
    return new URL(value,directory).pathname.slice(new URL('./',root).pathname.length);
  };
  // A runtime without a schema loader inherits its adapter. Its hook is optional.
  // The application loader checks the schema before importing that module.
  const inherits=entry.runtimePackage===true && entry.schemaLoader===undefined;
  const draft=entry.runtimePackage!==true&&entry.schemaLoader===undefined&&entry.package===undefined;
  return {...entry,descriptorPath:url.pathname.slice(new URL('./',root).pathname.length),
    schema:file(entry.schema,'.json'),...(draft||(inherits&&entry.package===undefined)?{}:{package:file(entry.package,'.js')}),
    ...(draft||inherits?{}:{schemaLoader:file(entry.schemaLoader,'.js')})};
}

export function scopedModelSchemaUrl(reference, modelUrl, root, registration) {
  if(typeof reference!=='string'||/[\\?#:%]/.test(reference)||reference.startsWith('/'))throw new Error('Invalid model schema path.');
  const url=new URL(reference,modelUrl);
  const expected=new URL(registration.schema,root);
  if(url.href!==expected.href)throw new Error('The model schema must match its selected method package.');
  return url;
}

/** Resolve the first matching application in the model's ancestors. */
export async function nearestApplicationRegistration(applicationId,modelUrl,root,fetcher=globalThis.fetch){
 const folder=new URL('./',modelUrl).pathname.slice(new URL('./',root).pathname.length).replace(/\/$/,'')||'.';
 const endpoint=new URL('api/scoped-applications',root);endpoint.searchParams.set('folder',folder);
 const response=await fetcher(endpoint,{cache:'no-store'});
 if(response.status===404)return null;
 if(!response.ok)throw new Error(`Could not discover scoped methods (${response.status}).`);
 const result=await response.json();
 if(result.format!=='fullmeta-scoped-application-discovery/1'||!Array.isArray(result.applications))throw new Error('Invalid scoped method listing.');
 const found=result.applications.find(entry=>entry.id===applicationId);
 return found?scopedApplicationRegistration(found.descriptorPath,modelUrl,root,applicationId,fetcher):null;
}

// Schema authoring and the New dialog start with a schema, not a model.
// Only the catalog beside that schema can provide its local runtime.
export async function localSchemaRegistration(schemaUrl, root) {
  const url = new URL(schemaUrl, root);
  const path = url.pathname.slice(new URL('./', root).pathname.length);
  const match = /^(?:(.+)\/)?\.applications\/([a-z][a-z0-9-]{0,47})\/[^/]+\.json$/.exec(path);
  if (!match) return null;
  const descriptor = path.slice(0, path.lastIndexOf('/') + 1) + 'catalog.json';
  const registration = await scopedApplicationRegistration(descriptor, url, root, match[2]);
  if (new URL(registration.schema, root).href !== url.href) return null;
  return { ...registration, scopeFolder: match[1] || '' };
}
