// Profiles in an interpreter already have a widget name, format and context.
// Preserve explicit envelopes (including existing catalog declarations) exactly.
export function expandAuthoringProfile(declaration, name, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || ['payload','format','target'].some(key => Object.hasOwn(value,key))) return value;
  return {
    format:declaration.format, context:declaration.context, target:{kind:'widget', name},
    payload:{...declaration.profileDefaults, annotationKey:'x-fullmeta-ui-' + name, ...value},
  };
}

/** The interpreting schema chooses authoring tools; the host supplies document commands. */
export function declaredSchemaAuthoringTools(presentation, { widgetCatalog, commands } = {}) {
  const entries = presentation?.tools || [];
  if (!Array.isArray(entries)) throw new Error('Schema authoring tools must be a table.');
  const ids = new Set();
  const tools = [];
  for (const tool of entries) {
    tools.push(tool);
    if (tool?.sections !== undefined) {
      if (!Array.isArray(tool.sections)) throw new Error('Authoring tool sections must be an array.');
      for (const section of tool.sections) tools.push({...section, group:tool.group, parent:tool.id});
    }
  }
  const checked = tools.map(entry => {
    if (!entry || typeof entry !== 'object' || !/^[a-z][a-z0-9-]*$/.test(entry.id || '')
      || typeof entry.label !== 'string' || !entry.label || typeof entry.group !== 'string' || !entry.group
      || ids.has(entry.id)) throw new Error('Each authoring tool needs a unique command ID, label and group.');
    ids.add(entry.id);
    if (commands && (!Object.hasOwn(commands, entry.id) || typeof commands[entry.id] !== 'function')) throw new Error(`Unknown schema authoring command ${entry.id}.`);
    if (commands && (commands[entry.id].widget !== entry.widget || commands[entry.id].entry !== entry.entry)) {
      throw new Error(`Authoring command ${entry.id} does not implement the declared widget entry.`);
    }
    if (entry.widget !== undefined || entry.entry !== undefined) {
      const widget = widgetCatalog?.widgets.find(widget => widget.id === entry.widget);
      if (!widget || !widget.exports.includes(entry.entry)
        || !widget.authoring?.tools?.some(tool => tool.entry === entry.entry)) {
        throw new Error(`Authoring tool ${entry.id} must name an authoring entry in widget ${entry.widget}.`);
      }
    }
    return { ...entry };
  });
  // Keep one visible entry per tool. Accept existing command IDs for dialog
  // restoration and for agents that already know the specific operation.
  if (!commands) return entries.map(entry => ({...entry}));
  if (ids.has('bulk-schema-authoring')) {
    for (const id of ['bulk-constraints','nested-structure']) {
      if (!ids.has(id) && typeof commands[id] === 'function') checked.push({id, label:id, group:'Compatibility'});
    }
  }
  if (ids.has('local-definitions') && !ids.has('definition-worksheet') && commands['definition-worksheet'])
    checked.push({id:'definition-worksheet',label:'Definition worksheet',group:'Compatibility'});
  if (ids.has('runtime-storage') && !ids.has('project-integration') && commands['project-integration'])
    checked.push({id:'project-integration',label:'Storage',group:'Compatibility'});
  return checked;
}

/** Shared discovery for the Settings pane and the agent interface. */
export function authoringChoices(tools, presentation, model) {
  const inferred = model?.['x-fullmeta-ui-tree']?.infer === true;
  const combined = tools.some(t => t.id === 'bulk-schema-authoring');
  const choices = tools.filter(t => {
    if (t.parent || t.group === 'Compatibility') return false;
    if (combined && ['bulk-constraints','nested-structure'].includes(t.id)) return false;
    if (t.id === 'advanced-structure') return inferred;
    if (t.id === 'tree-annotations') return !inferred && !!model?.['x-fullmeta-ui-tree']?.children?.length;
    if (t.id === 'generated-overlays') return !!model?.['x-fullmeta-ui-generated']?.fields?.length;
    if (['project-integration','runtime-storage','runtime-programs','runtime-capabilities','runtime-routes'].includes(t.id))
      return !!model?.properties?.application?.const;
    return true;
  });
  for (const resource of presentation?.documentWidgets || []) {
    if (!resource.group || resource.widget === 'source') continue;
    const missing = resource.path.reduce((node,key)=>node?.[key],model) === undefined;
    choices.push({id:resource.id, label:resource.label, group:resource.group,
      resource:true, create:missing, path:resource.path});
  }
  return choices;
}

export function describedAuthoringTools(choices, advanced = false) {
  return choices.filter(tool => (tool.group === 'Advanced') === advanced)
    .map(({id, label, group, sections, resource, create, path}) => ({
      id, label, group, ...(sections?.length ? {sections} : {}), ...(resource ? {create, path} : {}),
    }));
}
