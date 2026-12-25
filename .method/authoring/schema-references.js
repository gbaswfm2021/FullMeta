import { loadExtendedSchema, loadOrdinarySchemaDocuments, loadWorkspaceJson } from '@fullmeta/module/annotations/schema-selection.js';
import { jsonPointerFromPath, resolveJsonPointer, visitSchemaNodes } from '@fullmeta/core/schema.js';
import { canonicalWorkspaceSchemaUrl } from '@fullmeta/core/schema.js';

// No I/O during rendering. A newly typed relative reference must be visible
// even when the file was self-contained at the time it was opened.
export function hasExternalReferences(draft) {
  let external = false;
  visitSchemaNodes(draft, node => {
    const ref = node.$ref;
    if (external || typeof ref !== 'string' || !ref || ref.startsWith('#')) return;
    try {
      const target = new URL(ref, draft.$id);
      target.hash = '';
      external = target.href !== new URL(draft.$id).href;
    } catch { external = true; }
  });
  return external;
}

// Resolve the current, possibly unsaved root. The same loader and physical
// declaring-file rules are used by ordinary schemas and every extension layer.
// Reload dependencies on inspection, validation and save, never on a keystroke.
export async function readSchemaReferences(draft, schemaUrl, rootUrl, { readJson } = {}) {
  const root = canonicalWorkspaceSchemaUrl(schemaUrl, rootUrl);
  const file = url => decodeURIComponent(url.pathname.slice(rootUrl.pathname.length));
  const rows = new Map();
  function onReference({ sourceUrl, imported, path, reference, targetUrl, targetDocument, fragment }) {
    const external = sourceUrl.href !== targetUrl.href;
    // A layer's own pointers can use inherited definitions. An imported file's
    // internal pointers always resolve in that file, even for an extension.
    if (!external && !imported) return;
    const sourceFile = file(sourceUrl);
    const sourcePointer = jsonPointerFromPath(path).replaceAll('%24', '$');
    const node = resolveJsonPointer(targetDocument, fragment);
    if (typeof node !== 'boolean' && (!node || typeof node !== 'object' || Array.isArray(node))) {
      throw new Error('Unresolved schema $ref ' + reference + ' in ' + sourceFile + sourcePointer + '.');
    }
    if (!external) return;
    // A dependency shared by multiple layers can be visited in more than one graph.
    rows.set(sourceFile + sourcePointer, {
      sourceFile, sourcePointer, reference, targetFile: file(targetUrl), targetPointer: fragment,
      // A circular import must never expose a mutable part of the editor draft.
      node: targetDocument === draft ? structuredClone(node) : node,
    });
  }
  if (Object.hasOwn(draft, 'x-fullmeta-extends')) {
    await loadExtendedSchema(root, rootUrl, { rootDocument: draft, readJson, onReference });
  } else if (hasExternalReferences(draft)) {
    await loadOrdinarySchemaDocuments(root, rootUrl, {
      readJson: (url, workspace) => url.href === root.href ? draft : (readJson ?? loadWorkspaceJson)(url, workspace),
      onReference,
    });
  }
  return [...rows.values()];
}
