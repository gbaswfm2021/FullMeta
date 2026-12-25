const workspace = new URL('../../', import.meta.url);
const expected = new URL('applications/optimizer/optimizer.schema.json', workspace);
let active;

/** Load only this application's schema; no other application is modified. */
export async function loadModelSchema(schemaUrl, applicationId) {
  const url = new URL(schemaUrl, workspace);
  if (applicationId !== 'optimizer' || url.origin !== expected.origin || url.pathname !== expected.pathname || url.search || url.hash) {
    throw new Error('Select the registered Optimizer schema.');
  }
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not load the optimizer schema (${response.status}).`);
  const schema = await response.json();
  if (schema?.properties?.application?.const !== applicationId || schema?.['x-fullmeta-runtime']?.schema !== 'fullmeta-model-runtime/1') {
    throw new Error('The optimizer schema identity or runtime declaration is invalid.');
  }
  active = { schema, url };
  return active;
}

export async function activateModelSchema(model, modelLocation) {
  if (model?.application !== 'optimizer' || typeof model['x-fullmeta-schema'] !== 'string') throw new Error('Open an Optimizer task.');
  return loadModelSchema(new URL(model['x-fullmeta-schema'], modelLocation), model.application);
}

export function activeModelSchema() {
  if (!active) throw new Error('Load the optimizer schema first.');
  return active;
}
