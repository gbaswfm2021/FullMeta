import { visitSchemaNodes } from './document.js';

export function assertWorkspaceUrl(url, workspaceUrl) {
  if (url.protocol !== workspaceUrl.protocol || url.origin !== workspaceUrl.origin || url.username || url.password
    || !url.pathname.startsWith(workspaceUrl.pathname)
    || url.search || /%2f|%5c/i.test(url.pathname)) {
    throw new Error('Schema imports must stay inside FullMeta.');
  }
}

/** Read one JSON file without following references. Paths are confined to FullMeta. */
export async function loadWorkspaceJson(url, workspaceUrl) {
  url = canonicalWorkspaceSchemaUrl(url,workspaceUrl);
  assertWorkspaceUrl(url, workspaceUrl);
  let document;
  if (url.protocol === 'file:') {
    const { readFile, lstat, realpath } = await import('node:fs/promises');
    const { fileURLToPath } = await import('node:url');
    const { relative, isAbsolute, sep } = await import('node:path');
    const path = fileURLToPath(url), info = await lstat(path);
    const inside = relative(await realpath(fileURLToPath(workspaceUrl)), await realpath(path));
    if (!info.isFile() || info.isSymbolicLink() || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      throw new Error('Schema imports must be regular files inside FullMeta.');
    }
    document = JSON.parse(await readFile(url, 'utf8'));
  } else {
    const read = () => fetch(url, { cache: 'no-store', redirect: 'error' });
    let response = await read();
    // Concurrent opens can briefly conflict on the same interpreter resource.
    // Only repeat an idempotent GET, never a document save or program request.
    if (response.status === 409) {
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, 100));
      response = await read();
    }
    if (!response.ok) throw new Error(`Could not load schema ${url.pathname} (${response.status}).`);
    document = await response.json();
  }
  return document;
}

/** Load a local graph of ordinary JSON Schema documents. */
export async function loadOrdinarySchemaDocuments(rootUrl, workspaceUrl, { readJson = loadWorkspaceJson, onReference } = {}) {
  if (typeof readJson !== 'function') throw new Error('Schema reader must be a function.');
  const sources = [], byPath = new Map(), byId = new Map();
  const rootLocation = canonicalWorkspaceSchemaUrl(rootUrl,workspaceUrl); rootLocation.hash = '';
  const rootDirectory = new URL('./', rootLocation);
  let identifierBase;
  async function load(url) {
    url = canonicalWorkspaceSchemaUrl(url,workspaceUrl); url.hash = '';
    assertWorkspaceUrl(url, workspaceUrl);
    if (byPath.has(url.href)) return byPath.get(url.href);
    if (sources.length >= 4096) throw new Error('Too many schema documents.');
    const source = await readJson(url, workspaceUrl);
    // An authoring observer sees original spellings, including in recursive imports.
    // Only the private runtime graph receives canonical $ref values.
    const document = onReference ? structuredClone(source) : source;
    if (!document || typeof document !== 'object' || Array.isArray(document) || typeof document.$id !== 'string') throw new Error('Each schema document requires a string $id.');
    const id = new URL(document.$id);
    if (!['http:', 'https:'].includes(id.protocol) || id.search || id.hash) throw new Error('Schema $id must be an absolute HTTP(S) document identifier.');
    identifierBase ||= new URL('./', id);
    if (byId.has(id.href)) throw new Error(`Duplicate schema identifier ${id.href}.`);
    byPath.set(url.href, document); byId.set(id.href, { url, source });
    sources.push({ document, url });
    const references = [];
    visitSchemaNodes(document, (owner, path) => {
      if (owner !== document && typeof owner.$id === 'string') throw new Error('Nested schema identifiers are unsupported.');
      if (typeof owner.$ref === 'string') references.push({ owner, path, reference: owner.$ref });
    });
    for (const { owner, path, reference } of references) {
      if (reference.includes('\\') || reference.startsWith('//')) throw new Error(`Unsupported schema reference ${reference}.`);
      let targetId, fragment;
      const logicalTarget = new URL(reference, id);
      const logicalFragment = logicalTarget.hash; logicalTarget.hash = '';
      if (!logicalTarget.search && logicalTarget.href === id.href) {
        // A canonical self-reference remains local even if the physical file was renamed.
        targetId = id.href;
        fragment = logicalFragment;
      } else if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(reference) && !reference.startsWith('/')) {
        // Local imports follow the declaring file, independently of its canonical $id.
        const location = new URL(reference, url);
        fragment = location.hash; location.hash = '';
        const imported = await load(location);
        targetId = new URL(imported.$id).href;
      } else {
        // Absolute identifiers retain the established logical-ID directory mapping.
        const identifier = new URL(reference, id);
        fragment = identifier.hash; identifier.hash = '';
        if (identifier.search) throw new Error(`Unsupported schema reference ${reference}.`);
        if (!byId.has(identifier.href)) {
          if (identifier.origin !== identifierBase.origin || !identifier.pathname.startsWith(identifierBase.pathname)) throw new Error(`Unsupported schema reference ${reference}.`);
          const imported = await load(new URL(identifier.pathname.slice(identifierBase.pathname.length), rootDirectory));
          targetId = new URL(imported.$id).href;
        } else targetId = identifier.href;
      }
      if (onReference) {
        const target = byId.get(targetId);
        onReference({ sourceUrl: url, imported: url.href !== rootLocation.href, path, reference, targetUrl: target.url,
          targetDocument: target.source, fragment: fragment || '#' });
      }
      owner.$ref = targetId === id.href && url.href === rootLocation.href ? fragment || '#' : targetId + fragment;
    }
    return document;
  }
  await load(rootUrl);
  return sources;
}
import {canonicalWorkspaceSchemaUrl} from './paths.js';


