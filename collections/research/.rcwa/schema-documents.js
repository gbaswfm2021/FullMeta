import { loadSchemaDocuments } from "@fullmeta/module/annotations/schema-selection.js";
import { configureModelSchema } from '@fullmeta/core/model-rust/js/api.js';

const workspaceUrl = new URL('../../', import.meta.url);
const applicationUrl = new URL('./', import.meta.url);
let active;

export async function loadModelSchema(schemaUrl, applicationId) {
  const url = new URL(schemaUrl, workspaceUrl);
  if (applicationId !== 'rcwa' || url.origin !== workspaceUrl.origin
      || !url.pathname.startsWith(applicationUrl.pathname)) {
    throw new Error('Select a schema in the RCWA method folder.');
  }
  const sources = await loadSchemaDocuments(url, workspaceUrl);
  const schema = sources[0]?.document;
  const platformPath = new URL('platform/', workspaceUrl).pathname;
  if (schema?.properties?.application?.const !== 'rcwa' || sources.some(source =>
    source.url.origin !== workspaceUrl.origin ||
    (!source.url.pathname.startsWith(applicationUrl.pathname) && !source.url.pathname.startsWith(platformPath)))) {
    throw new Error('The RCWA schema or its imports are invalid.');
  }
  configureModelSchema(schema, sources.slice(1).map(source => source.document));
  active = { schema, url, sources };
  return active;
}

export async function activateModelSchema(model, modelLocation) {
  return loadModelSchema(new URL(model['x-fullmeta-schema'], modelLocation), model.application);
}

export function activeModelSchema() {
  if (!active) throw new Error('The RCWA schema has not been loaded.');
  return active;
}
