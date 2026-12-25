import React, { mountReactComponent } from '@fullmeta/module/ui.js';
import { StructuredValueEditor, structuredValueDraft, readStructuredValueDraft } from '@fullmeta/module/shared/structured-value-editor.js';
import { projectIntegrationDefaults } from './schema-project-integration-authoring.js';
import { catalogGraphicsRegistration, loadWidgetCatalogs, sharedWidgetCatalog } from '@fullmeta/module/shared/catalog.js';
import { CandidateField, CandidateRows, draftProperty, withDraftProperty } from '@fullmeta/module/model-editor/candidate-dialog.js';
/** @type {[string,string[]][]} */
const fields = [
  ['Task storage', ['modelFile', 'projectRootFolder', 'runsDirectory', 'resultsDirectory', 'reservedDirectories']],
  ['Runtime resources and creation', ['resourcesRoot', 'uiProfileSchema', 'uiProfileExtensionSchema', 'modelCreateRoute', 'projectCreateRoute', 'defaultProfileId']],
  ['Default Graphics scene', ['defaultScene', 'sceneLabel', 'surfaceWidget', 'inputPath', 'layerHandler']],
];
/** @type {[string,string,string[]][]} */
const groups = [
  ['externalPrograms', 'External executable registry', ['id', 'executable', 'pathType', 'allowedEntries']],
  ['resultAdapters', 'Result adapters', ['selector', 'path']], ['compatibility', 'Runtime compatibility', ['key', 'label', 'capabilityPath', 'value']],
  ['capabilityFacts', 'Capability facts', ['path', 'kind', 'value']], ['widgets', 'Registered Graphics widgets', ['id', 'kind', 'label', 'registrationFile', 'registrationSymbol', 'registrationLabel']],
  ['validationBoundaries', 'Runtime validation boundaries', ['id', 'inputs', 'declared', 'ensure']],
];
/** @type {[string,string,string[]][]} */
const profileGroups = [
  ['profiles', 'Embedded profile presentation', ['id', 'materialName', 'sweepResultQuantities']],
  ['fieldRows', 'Profile field variables', ['profileId', 'formulation', 'role', 'symbol', 'unit', 'solverFamily', 'solverAxis', 'zeroInDimensions']],
  ['materialRows', 'Profile material templates', ['profileId', 'key', 'symbol', 'label', 'unit', 'representation', 'defaultExpression', 'defaultUnit', 'optional', 'plottable', 'implementedValues', 'description']],
  ['annotationFacts', 'Profile annotation facts', ['profileIds', 'annotation', 'path', 'repeatKeys', 'kind', 'value', 'unit']],
];
const labels = { modelFile: 'Model filename', projectRootFolder: 'Task root folder', runsDirectory: 'Runs directory', resultsDirectory: 'Results directory', reservedDirectories: 'Reserved folders (comma separated)', resourcesRoot: 'Resources root', uiProfileSchema: 'UI profile schema', uiProfileExtensionSchema: 'Profile extension schema', modelCreateRoute: 'Model create route', projectCreateRoute: 'Task create route', defaultProfileId: 'Default profile', defaultScene: 'Scene ID', sceneLabel: 'Scene label', surfaceWidget: 'Surface widget', inputPath: 'Model input path (dot separated)', layerHandler: 'First layer handler' };
const choices = { pathType: ['relative', 'absolute', 'system'], role: ['primary', 'derived', 'zero'], representation: ['expression', 'quantity'], optional: ['', 'true', 'false'], plottable: ['', 'true', 'false'] };
/** @param {Record<string, any>} props */
export function ProjectIntegrationForm({ model, commands }) {
  const graphics = model.available.widgets.filter(widget => widget.graphics), profile = draftProperty(model.draft, 'profileIntegration');
  const group = (name, title, columns, node = model.draft, update = commands.change) => <CandidateRows key={name} draft={draftProperty(node, name) || structuredValueDraft([])} label={title} columns={columns.map(name => ({ name, choices: choices[name] }))} template={Object.fromEntries(columns.map(name => [name, name === 'ensure' ? true : name === 'declared' ? false : '']))} onDraftChange={value => update(withDraftProperty(node, name, value))} />;
  return <section data-jsx-widget="project-integration"><p>Connect this schema to storage, executable routes, capability facts, profile presentation and registered Graphics widgets.</p>{fields.map(([title, names]) => <fieldset key={title}><legend>{title}</legend>{names.map(name => <CandidateField key={name} draft={model.draft} name={name} label={labels[name]} choices={name === 'defaultProfileId' ? ['', ...model.defaults.profileChoices] : name === 'surfaceWidget' ? ['', ...new Set([...graphics.map(widget => widget.id), draftProperty(model.draft, name)?.value].filter(Boolean))] : undefined} onDraftChange={commands.change} />)}</fieldset>)}
    <fieldset><legend>Widget catalogs</legend><StructuredValueEditor draft={draftProperty(model.draft, 'widgetCatalogs')} label="Widget catalog paths" onDraftChange={value => commands.change(withDraftProperty(model.draft, 'widgetCatalogs', value))} /><button type="button" onClick={commands.loadCatalogs}>Load catalogs</button><select aria-label="Available catalog widgets" value={model.selectedWidget} onChange={event => commands.selectWidget(event.target.value)}><option value="">Choose widget</option>{model.available.widgets.map(widget => <option key={widget.id} value={widget.id}>{widget.label} · {widget.catalogLabel}</option>)}</select><button type="button" disabled={!graphics.some(widget => widget.id === model.selectedWidget)} onClick={commands.useWidget}>Use catalog Graphics widget</button><p role="status">{model.status}</p></fieldset>
    <CandidateField draft={model.draft} name="capabilityAnnotation" label="Capability annotation key" onDraftChange={commands.change} />{groups.map(args => args[0] === 'validationBoundaries'
      ? <details key={args[0]}><summary>Advanced runtime checks</summary>
          <p>These checks protect registration and metadata inputs. Edit task data rules in Validation requirements.</p>
          {group(...args)}
        </details>
      : group(...args))}{model.defaults.profileIntegration.source ? profileGroups.map(args => group(...args, profile, draft => commands.change(withDraftProperty(model.draft, 'profileIntegration', draft)))) : null}{model.error ? <p role="alert">{model.error}</p> : null}</section>;
}
const mounted = new WeakMap();
export function projectIntegrationInputValue(value) {
  const { applicationId, profileChoices, ...input } = structuredClone(value);
  input.widgetCatalogs = input.widgetCatalogs.map(path => { if (typeof path !== 'string') throw new Error('Widget catalog paths must be text.'); return path.trim(); }).filter(Boolean);
  input.validationBoundaries = input.validationBoundaries.map(({ id, inputs, ensure }) => ({ id, inputs, ensure }));
  for (const [key, fields] of /** @type {[string,string[]][]} */ ([['resultAdapters', ['selector', 'path']], ['widgets', ['id', 'kind', 'label', 'registrationFile', 'registrationSymbol']], ['externalPrograms', ['id', 'executable', 'allowedEntries']], ['compatibility', ['key', 'label', 'capabilityPath', 'value']], ['capabilityFacts', ['path', 'value']]])) input[key] = input[key].filter(row => fields.some(field => row[field]));
  input.profileIntegration.fieldRows = input.profileIntegration.fieldRows.filter(row => row.symbol || row.unit);
  input.profileIntegration.materialRows = input.profileIntegration.materialRows.filter(row => row.key || row.symbol || row.label);
  input.profileIntegration.annotationFacts = input.profileIntegration.annotationFacts.filter(row => row.annotation || row.path || row.value);
  return input;
}
/** @param {Element} host @param {any} documentValue @param {Function} invalidate @param {Record<string, any>} options */
export function renderProjectIntegrationForm(host, documentValue, invalidate, { schemaPath = '', widgetCatalog = sharedWidgetCatalog } = {}) {
  mounted.get(host)?.dispose(); const defaults = projectIntegrationDefaults(documentValue); if (!defaults) throw new Error('Declare a method ID before configuring task integration.');
  const schemaUrl = new URL(schemaPath, new URL('../../../', import.meta.url));
  const input = { ...defaults, validationBoundaries: defaults.validationBoundaries.map(row => ({ id: row.id, inputs: row.inputs, declared: row.declared, ensure: !row.declared && row.ensure !== false })), profileIntegration: { profiles: defaults.profileIntegration.profiles, fieldRows: defaults.profileIntegration.fieldRows, materialRows: defaults.profileIntegration.materialRows.map(row => ({ ...row, optional: row.optional === undefined ? '' : String(row.optional), plottable: row.plottable === undefined ? '' : String(row.plottable) })), annotationFacts: defaults.profileIntegration.annotationFacts } };
  let model = { defaults, draft: structuredValueDraft(input), available: widgetCatalog, selectedWidget: '', status: '', error: '' }, mount, epoch = 0;
  const render = () => mount.update({ model, commands });
  const commands = { change(draft) { epoch++; model = { ...model, draft, error: '' }; invalidate(); render(); }, selectWidget(id) { model.selectedWidget = id; render(); }, async loadCatalogs() { const version = ++epoch; try { const paths = readStructuredValueDraft(draftProperty(model.draft, 'widgetCatalogs')); const available = await loadWidgetCatalogs(/** @type {any} */ ({ schema: { 'x-fullmeta-ui-graphicsInterfaces': paths.length ? { catalogs: paths } : {} }, schemaUrl })); if (version !== epoch) return; model = { ...model, available, status: `${available.widgets.length} widgets available.`, error: '' }; } catch (error) { if (version !== epoch) return; model.error = error.message; } render(); }, useWidget() { try { const widget = model.available.widgets.find(widget => widget.id === model.selectedWidget); if (!widget?.graphics) throw new Error('Choose a Graphics widget.'); const entry = catalogGraphicsRegistration(widget, schemaUrl), node = draftProperty(model.draft, 'widgets'), values = readStructuredValueDraft(node), index = values.findIndex(value => value.id === entry.id); if (index < 0) values.push(entry); else values[index] = { ...values[index], ...entry }; commands.change(withDraftProperty(model.draft, 'widgets', structuredValueDraft(values))); } catch (error) { model.error = error.message; render(); } } };
  mount = mountReactComponent(host, ProjectIntegrationForm, { model, commands });
  const api = { read: () => projectIntegrationInputValue(readStructuredValueDraft(model.draft)), snapshot: () => structuredClone(model.draft), restore(draft) { model.draft = structuredClone(draft); render(); }, dispose() { epoch++; mount.dispose(); mounted.delete(host); } }; mounted.set(host, api); return api;
}
export function projectIntegrationFormInput(host) { const form = mounted.get(host); if (!form) throw new Error('Open task integration controls before reading them.'); return form.read(); }
export function snapshotProjectIntegrationForm(host){return mounted.get(host)?.snapshot()||null;}
export function restoreProjectIntegrationForm(host,draft){const form=mounted.get(host);if(!form)throw new Error('Open task integration controls before restoring their draft.');form.restore(draft);}
