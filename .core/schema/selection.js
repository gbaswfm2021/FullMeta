import {canonicalWorkspaceSchemaUrl} from './paths.js';
import {assertWorkspaceUrl,loadWorkspaceJson,loadOrdinarySchemaDocuments} from './reader.js';
import { loadExtendedSchema } from './extensions.js';
export { loadExtendedSchema };

// Keep ordinary editor selection cheap. Only an extension needs its ancestor
// graphs to determine the editor and the origin of its widget catalog.
export async function loadSchemaSelection(rootUrl, workspaceUrl, { readJson, binding, documents = false, runtimeSchema = value => value, withFieldBehaviors } = {}) {
  const url = canonicalWorkspaceSchemaUrl(rootUrl, workspaceUrl);
  url.hash = '';
  assertWorkspaceUrl(url, workspaceUrl);
  const schema = await (readJson ?? loadWorkspaceJson)(url, workspaceUrl);
  if (schema && Object.hasOwn(schema, 'x-fullmeta-extends')) {
    const extension = await loadExtendedSchema(url, workspaceUrl, { readJson, rootDocument: schema, binding, runtimeSchema, withFieldBehaviors });
    return { schema: extension.schema, sources: extension.sources, extension };
  }
  const sources = documents ? await loadOrdinarySchemaDocuments(url, workspaceUrl, {
    readJson: (target, root) => target.href === url.href ? schema : (readJson ?? loadWorkspaceJson)(target, root),
  }) : undefined;
  if (sources) {
    for (const entry of sources) entry.document = runtimeSchema(entry.document);
    return {schema:sources[0].document, sources};
  }
  return {schema, sources};
}

// Existing application adapters use this entry point for their own reads.
export async function loadSchemaDocuments(rootUrl, workspaceUrl, options = {}) {
  return (await loadSchemaSelection(rootUrl, workspaceUrl, { ...options, documents: true })).sources;
}
