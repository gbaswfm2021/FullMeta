// UI policies are inert data. Only registered packages supply operations.
// Keep authority (generated fields, program access, file writes) out of UI options.
const flags = ['detailedStatus','parentNavigation','createDerived','projectionTree','newTab','allowNew'];
const labels = ['subtitle','newTitle','idLabel','confirmLabel','noun','initialFile'];
export function documentPolicy(schema) {
  const ui = schema?.['x-fullmeta-ui'];
  const options = ui?.document === undefined ? {} : ui.document;
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw Error('Expected document options.');
  for (const [key,value] of Object.entries(options)) {
    if (flags.includes(key) && typeof value === 'boolean') continue;
    if (labels.includes(key) && typeof value === 'string' && value.trim() && value.length <= 128) continue;
    throw Error('Invalid document option ' + key);
  }
  if (options.initialFile && !/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.json$/.test(options.initialFile)) throw Error('Choose a JSON filename.');
  const author = ui?.declarationAuthoring === true;
  if (!author && (options.projectionTree || options.createDerived)) throw Error('This interpreter does not provide declaration tools.');
  return Object.freeze({
    newTitle:'New document', idLabel:'Document ID', confirmLabel:'Create document', noun:'document',
    allowNew:true, newTab:false, ...options,
    author, structuralEditing:author && ui.structuralEditing === true
  });
}

export function bindDocumentPolicy(pkg, schema) {
  const policy = documentPolicy(schema);
  const direct = pkg.creationTransport === 'document';
  pkg.capabilities = Object.freeze({
    ...policy,
    createDerived: policy.createDerived === true && typeof pkg.createSchemaProject === 'function',
    directCreation:direct,
    editComponent:pkg.fieldOverview === true && !!pkg.modelEditorUi?.componentPath,
    showFields:pkg.fieldOverview === true,
    metadataOverview:pkg.fieldOverview === false,
    changeApplication:typeof schema?.properties?.application?.const === 'string',
    editRoot:pkg.editRoot === true,
    fixedIdentity:!!schema?.properties?.metadata?.properties?.id || !direct || !!schema?.properties?.application?.const
  });
  return pkg;
}
