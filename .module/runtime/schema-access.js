import { canonicalWorkspaceSchemaUrl } from '@fullmeta/core/schema.js';

// Only the reference and its origin determine the URL. Package discovery
// never substitutes a different interpreter for the document's own choice.
export function resolveSchemaReference(document, url, root) {
  const path = document?.['x-fullmeta-schema'];
  if (typeof path !== 'string' || !/\.(?:json|module|method|task)$/.test(path) || path.trim() !== path ||
      path.startsWith('/') || /[\\?#:%\x00-\x1f]/.test(path)) {
    throw new Error('The document must declare a relative JSON path in x-fullmeta-schema.');
  }
  const target = canonicalWorkspaceSchemaUrl(new URL(path, url), root);
  if (target.origin !== root.origin || target.protocol !== root.protocol ||
      !target.pathname.startsWith(root.pathname) || target.username || target.password) {
    throw new Error('The interpreting schema must stay inside FullMeta.');
  }
  const parts = decodeURIComponent(target.pathname.slice(root.pathname.length)).split('/');
  if (parts.some(p => !p || (p.startsWith('.') && p !== '.applications'))) {
    throw new Error('Choose a schema in a visible FullMeta folder.');
  }
  const scope = parts.indexOf('.applications');
  if (scope >= 0) {
    const owner = parts.slice(0,scope).join('/');
    const from = decodeURIComponent(new URL(url,root).pathname.slice(root.pathname.length));
    if ((owner && !from.startsWith(owner+'/')) || scope !== parts.lastIndexOf('.applications')) {
      throw new Error('A scoped package must belong to an ancestor of this document.');
    }
  }
  return target;
}

// Ordinary project data can use registered built-in widgets, but cannot
// introduce a catalog of executable modules or a native runtime.
export function checkInterpreterResources(schema, url, root) {
  const path = decodeURIComponent(url.pathname.slice(root.pathname.length));
  if (/\.(?:module|method|task)$/i.test(path) || /^(?:components|applications)\//.test(path) || path.includes('/.applications/')) return;
  if (schema?.['x-fullmeta-ui-graphicsInterfaces']?.catalogs !== undefined ||
      schema?.['x-fullmeta-runtime'] || schema?.['x-fullmeta-ui']?.declarationAuthoring) {
    throw new Error('Runtime and custom widget capabilities require an installed package.');
  }
}
