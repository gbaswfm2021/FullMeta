import { readOptionalWorkspaceJson } from '@fullmeta/core/schema/extensions.js';
import { loadSchemaDocuments, loadWorkspaceJson } from '@fullmeta/module/annotations/schema-selection.js';
import { configureModelSchema } from './js/runtime/model-api.js';
import { composeScenarioContracts, loadScenarioContracts } from './js/scenario-discovery.js';

const workspaceUrl = new URL('../../', import.meta.url);
let active;
const pendingSchemaLoads = new Map();

function canonicalSchemaUrl(schemaUrl) {
  const url = new URL(schemaUrl, workspaceUrl);
  url.hash = '';
  return url;
}

// Check each import's destination before asking the shared graph loader to
// follow it. In particular, a FEM schema cannot read another application.
async function checkSchemaBoundary(schemaUrl) {
  const applicationBase = new URL('applications/fem/', workspaceUrl);
  const platformBase = new URL('platform/', workspaceUrl);
  const allowed = url => url.origin === workspaceUrl.origin
    && (url.pathname.startsWith(applicationBase.pathname) || url.pathname.startsWith(platformBase.pathname));
  const root = new URL(schemaUrl, workspaceUrl);
  root.hash = '';
  if (!allowed(root) || !root.pathname.startsWith(applicationBase.pathname)) {
    throw new Error('The selected FEM schema must stay inside the FEM method.');
  }
  const seen = new Set(), identifiers = new Set();
  let identifierBase;
  async function visit(url) {
    url = new URL(url); url.hash = '';
    if (!allowed(url)) throw new Error('FEM schema imports must stay inside the FEM method or shared platform.');
    if (seen.has(url.href)) return;
    if (seen.size >= 4096) throw new Error('Too many schema documents.');
    seen.add(url.href);
    const document = await loadWorkspaceJson(url, workspaceUrl);
    if (!document || typeof document !== 'object' || Array.isArray(document) || typeof document.$id !== 'string') {
      throw new Error('Each schema document requires a string $id.');
    }
    const id = new URL(document.$id);
    identifierBase ||= new URL('./', id);
    identifiers.add(id.href);
    const refs = [];
    function collect(value) {
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) {
        if (key === '$ref' && typeof child === 'string') refs.push(child);
        else collect(child);
      }
    }
    collect(document);
    for (const reference of refs) {
      if (reference.includes('\\') || reference.startsWith('//')) throw new Error(`Unsupported schema reference ${reference}.`);
      const logical = new URL(reference, id); logical.hash = '';
      if (!logical.search && logical.href === id.href) continue;
      let target;
      if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(reference) && !reference.startsWith('/')) {
        target = new URL(reference, url);
      } else {
        if (identifiers.has(logical.href)) continue;
        if (logical.search || logical.origin !== identifierBase.origin || !logical.pathname.startsWith(identifierBase.pathname)) {
          throw new Error(`Unsupported schema reference ${reference}.`);
        }
        target = new URL(logical.pathname.slice(identifierBase.pathname.length), new URL('./', root));
      }
      await visit(target);
    }
  }
  await visit(root);
}

export async function loadModelSchema(schemaUrl, applicationId) {
  if (applicationId !== 'fem') throw new Error('The registered method ID must be fem.');
  const rootUrl = canonicalSchemaUrl(schemaUrl);
  const key = rootUrl.href;
  const pending = pendingSchemaLoads.get(key);
  if (pending) return pending;
  const loading = loadModelSchemaOnce(rootUrl, applicationId);
  pendingSchemaLoads.set(key, loading);
  try {
    return await loading;
  } finally {
    if (pendingSchemaLoads.get(key) === loading) pendingSchemaLoads.delete(key);
  }
}

async function loadModelSchemaOnce(rootUrl, applicationId) {
  await checkSchemaBoundary(rootUrl);
  const sources = await loadSchemaDocuments(rootUrl, workspaceUrl);
  const applicationBase = new URL('applications/fem/', workspaceUrl);
  const platformBase = new URL('platform/', workspaceUrl);
  if (!sources[0]?.url.href.startsWith(applicationBase.href)
    || sources.some(source => !source.url.href.startsWith(applicationBase.href)
      && !source.url.href.startsWith(platformBase.href))) {
    throw new Error('FEM schemas and imports must stay inside the FEM method or shared platform.');
  }
  const baseSchema = sources[0]?.document;
  if (baseSchema?.properties?.application?.const !== applicationId) {
    throw new Error(`The selected schema does not declare method "${applicationId}".`);
  }
  const registryUrl = new URL('fem-rust/src/scenarios/registry.json', applicationBase);
  const packages = await loadScenarioContracts({ registryUrl, loadJson: url => loadWorkspaceJson(url, workspaceUrl) });
  const { schema, scenarioDocuments } = composeScenarioContracts(baseSchema, packages);
  const documents = [...sources.slice(1).map(source => source.document), ...scenarioDocuments];
  configureModelSchema(schema, documents);
  active = { schemaUrl: rootUrl.href, schema, sources, documents, scenarioContracts: packages };
  return active;
}

export async function activateModelSchema(model, modelLocation) {
  if (model?.application !== 'fem') throw new Error('The model does not declare method "fem".');
  const reference = model['x-fullmeta-schema'];
  if (typeof reference !== 'string' || !reference || reference.includes('\\')
    || /[:?#]/.test(reference) || reference.startsWith('/') || !reference.endsWith('.json')) {
    throw new Error('The model must specify x-fullmeta-schema as a relative JSON schema path.');
  }
  return loadModelSchema(new URL(reference, modelLocation), model.application);
}

/** Reuse the schema already activated for this model/package invocation. */
export function isActiveModelSchemaFor(model, modelLocation) {
  if (!active || model?.application !== 'fem' || typeof model?.['x-fullmeta-schema'] !== 'string'
    || !model['x-fullmeta-schema'] || model['x-fullmeta-schema'].includes('\\')
    || /[:?#]/.test(model['x-fullmeta-schema']) || model['x-fullmeta-schema'].startsWith('/')
    || !model['x-fullmeta-schema'].endsWith('.json')) return false;
  try {
    return active.schemaUrl === canonicalSchemaUrl(new URL(model['x-fullmeta-schema'], modelLocation)).href;
  } catch {
    return false;
  }
}

export function isActiveModelSchemaUrl(schemaUrl) {
  if (!active) return false;
  try {
    return active.schemaUrl === canonicalSchemaUrl(schemaUrl).href;
  } catch {
    return false;
  }
}

export function activeModelSchema() {
  if (!active) throw new Error('Load the FEM model schema before creating its package.');
  return active;
}

// The platform has already resolved the same-ID ancestry. Each registry
// contributes whole scenario contracts; only duplicate IDs across layers replace.
export async function loadInheritedSchema(extension, applicationId) {
  const { layers, schema:base, sources } = extension;
  if (applicationId !== 'fem' || base.properties?.application?.const !== applicationId ||
      layers.some(layer => layer.applicationId !== applicationId) || sources.length !== 1) {
    throw new Error('FEM inheritance requires self-contained FEM schema layers.');
  }
  const contracts = new Map();
  for (const [index,layer] of layers.entries()) {
    const registryUrl = new URL('fem-rust/src/scenarios/registry.json',layer.schemaUrl);
    const registry = await readOptionalWorkspaceJson(registryUrl,workspaceUrl);
    if (registry === null && index) continue;
    if (!registry?.packages?.length) throw new Error('Expected a nonempty FEM scenario registry.');
    const entries = await loadScenarioContracts({registryUrl,loadJson:url =>
      url.href===registryUrl.href ? registry : loadWorkspaceJson(url,workspaceUrl)});
    for (const entry of entries) contracts.set(entry.registry.id,entry);
  }
  const packages = [...contracts.values()];
  if (packages.filter(p=>p.registry.default).length>1) throw new Error('Only one FEM scenario can be the default.');
  const { schema,scenarioDocuments:documents } = composeScenarioContracts(base,packages);
  configureModelSchema(schema,documents);
  active = {schemaUrl:sources[0].url.href,schema,sources,documents,scenarioContracts:packages};
  return active;
}
