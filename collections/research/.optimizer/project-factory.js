import { createSchemaBasedProject } from '@fullmeta/module/model-editor/schema-project-initializer.js';

/** Create a single-case project; the optional multi-case draft remains available in the editor. */
export function createOptimizerProject(schema, { modelId, folder }) {
  const parts = typeof folder === 'string' ? folder.split('/') : [];
  if (typeof modelId !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(modelId)
      || !parts.length
      || parts.some(part => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part) || part.endsWith('.'))
) {
    throw new Error('Choose a valid optimizer model ID and a task folder in the workspace.');
  }
  const project = createSchemaBasedProject(schema, {
    projectId: modelId,
    schemaReference: `${'../'.repeat(parts.length)}applications/optimizer/optimizer.schema.json`,
    makeId: base => `${base}-${crypto.randomUUID()}`,
    makeName: (_path, base) => base,
  });
  // The schema default is an editable template when the optional control is
  // enabled, not a valid setting until the user names a FEM parameter.
  project.model.cases={};
  project.model.results={display:'Each design and best',scale:'Linear',ylabel:'Objective',historyFile:''};
  return project;
}
