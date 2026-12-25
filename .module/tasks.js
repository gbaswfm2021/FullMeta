import {installComponents} from './runtime/component-imports.js';
import { validateInheritedDraft, moduleRegistration } from '@fullmeta/core/components.js';
import { loadSchemaSelection, loadWorkspaceJson } from './annotations/schema-selection.js';
import { applicationModuleUrl } from '@fullmeta/core/components.js';
import { createSchemaBasedProject } from './application/task-initializer.js';
export {documentPolicy} from './runtime/document-policy.js';

async function loadApplicationPackage(...args) {
  const packages = await import('./application/packages.js');
  return packages.loadApplicationPackage(...args);
}

let applicationModuleRetrySequence=0;
async function loadWithRetry(loadPackage, applicationId, options) {
  try {
    return await loadPackage(applicationId, options);
  } catch (error) {
    // Browsers cache a failed module-map entry by URL. Reusing the same URL
    // can therefore repeat the failure even after the transient network error
    // has cleared; the loader gives the retry a fresh module URL. Validation
    // and package-contract errors still surface immediately.
    if (!/Failed to fetch dynamically imported module/i.test(String(error?.message || error))) throw error;
    await new Promise(resolve => setTimeout(resolve, 120));
    const retryKey = `${Date.now()}-${++applicationModuleRetrySequence}`;
    return loadPackage(applicationId, { ...options, __fullmetaModuleRetryKey: retryKey });
  }
}

// The caller owns cancellation, selection and caching. Never cache a stale registration here.
export async function loadTaskMethod(registration,{workspaceUrl,fetch=globalThis.fetch,loadPackage=loadApplicationPackage,current=()=>true}) {
  const path=registration.documentPath;
  const parts=path.split('/'),file=parts.pop();
  const response=await fetch('/api/model?'+new URLSearchParams({folder:parts.join('/')||'.',file}));
  const {binding,model,error}=await response.json();
  if(!response.ok||!binding||binding.error)throw Error(error||binding?.error||'Cannot open method.');
  if(!current())return;
  installComponents(binding.dependencies);
  const adapter=moduleRegistration(registration,workspaceUrl);
  const schemaUrl=applicationModuleUrl(adapter.schema);
  const graph=await loadSchemaSelection(schemaUrl,workspaceUrl,{
    documents:true,binding:{...binding,schemas:[path,...binding.parents]},
    readJson:(url,root)=>url.href===schemaUrl.href?model:loadWorkspaceJson(url,root)
  });
  return loadWithRetry(loadPackage, registration.id,{
    schemaUrl,localRegistration:adapter,resolved:{...graph,schemaUrl}
  });
}

export async function createTaskDraft(registration,applicationPackage,{workspaceUrl,projectId,profileId,folder}) {
  const schema = applicationPackage.modelSchema ??
    await loadWorkspaceJson(new URL(registration.documentPath,workspaceUrl),workspaceUrl);
  const model = typeof applicationPackage.createModelDocument === 'function'
    ? applicationPackage.createModelDocument({modelId:projectId,profileId,folder})
    : createSchemaBasedProject(schema,{projectId,schemaReference:registration.id,makeId:base=>`${base}-${globalThis.crypto.randomUUID()}`,makeName:(_path,base)=>base});
  if (model.metadata && typeof model.metadata === 'object' && !schema.properties?.metadata?.properties?.id?.const) model.metadata.id=projectId;
  await validateInheritedDraft(applicationPackage, model);
  return model;
}

export {initializeDeclaration, declarationIdentity, initializeData} from './application/document-providers.js';
export {genericProjectEditingIssue, genericProjectCreationIssue, schemaAuthoringReadiness, defaultProjectConsole,
  schemaItemTemplateFactory, createSchemaBasedProject} from './model-editor/schema-project-initializer.js';
