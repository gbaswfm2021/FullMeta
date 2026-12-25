export function serializableEditorValue(value) {
  const ancestors = new Set();
  function visit(node, path) {
    if (node === null || typeof node === 'string' || typeof node === 'boolean') return;
    if (typeof node === 'number' && Number.isFinite(node)) return;
    if (!node || typeof node !== 'object') throw new Error(`${path}: editor state must contain only JSON data.`);
    if (ancestors.has(node)) throw new Error(`${path}: circular editor state is not serializable.`);
    if (!Array.isArray(node) && ![Object.prototype, null].includes(Object.getPrototypeOf(node)))
      throw new Error(`${path}: functions, DOM nodes and resource objects belong outside editor state.`);
    ancestors.add(node);
    for (const [key, child] of Object.entries(node)) visit(child, `${path}/${key}`);
    ancestors.delete(node);
  }
  visit(value, '#'); return structuredClone(value);
}

