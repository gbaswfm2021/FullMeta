import React, { mountReactComponent } from '@fullmeta/module/ui.js';
import { StructuredValueEditor, structuredValueDraft, readStructuredValueDraft, validateStructuredValueDraftShape } from '@fullmeta/module/shared/structured-value-editor.js';
import { mergeGraphicsInterfacesDraft } from './draft-model.js';
export { mergeGraphicsInterfacesDraft } from './draft-model.js';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** Validate raw replay controls without requiring unfinished values to parse.
 * @param {any} value
 * @param {{source?:any}} options
 */
export function validateGraphicsInterfacesEditorState(value, { source } = {}) {
  if (value?.format !== 'fullmeta-graphics-interfaces-editor-state/1' || !object(value.source) || !object(value.mergeBase) || !object(value.model) || typeof value.model.error !== 'string') throw new Error('Unsupported Graphics interfaces editor state.');
  if (source !== undefined && JSON.stringify(value.source) !== JSON.stringify(source)) throw new Error('Graphics interfaces state belongs to a different declaration.');
  validateStructuredValueDraftShape(value.model.draft);
  if (value.model.duplicate !== null) {
    const duplicate = value.model.duplicate;
    if (!object(duplicate) || typeof duplicate.source !== 'string' || typeof duplicate.key !== 'string') throw new Error('Unsupported pending graphics widget copy state.');
    validateStructuredValueDraftShape(duplicate.draft);
  }
  return value;
}
/** @param {Record<string, any>} props */
export function GraphicsInterfacesEditor({ model, commands }) {
  const widgets = (() => { try { return readStructuredValueDraft(model.draft).widgets || {}; } catch { return {}; } })();
  return <section className="schema-graphics-interfaces-design" data-jsx-widget="graphics-interfaces"><p>Edit renderer declarations, actions and interfaces. Additional annotation data is preserved.</p><button type="button" className="schema-graphics-widget-duplicate-trigger" disabled={!Object.keys(widgets).length} onClick={commands.openDuplicate}>Duplicate graphics widget</button>
    <StructuredValueEditor draft={model.draft} label="Graphics interfaces" onDraftChange={commands.change} error={model.error} />
    {model.duplicate ? <section role="dialog" aria-modal="false" aria-label="Duplicate graphics widget" className="schema-graphics-widget-duplicate-dialog"><h3>Duplicate graphics widget</h3><label>Source widget<select aria-label="Source graphics widget" value={model.duplicate.source} onChange={event => commands.duplicateSource(event.target.value)}>{Object.keys(widgets).map(key => <option value={key} key={key}>{key}</option>)}</select></label><label>New widget ID<input aria-label="New graphics widget ID" value={model.duplicate.key} onChange={event => commands.duplicateKey(event.target.value)} /></label><StructuredValueEditor draft={model.duplicate.draft} label="Copied widget" onDraftChange={commands.duplicateDraft} /><button type="button" onClick={commands.confirmDuplicate}>Add copied widget</button><button type="button" onClick={commands.cancelDuplicate}>Cancel</button></section> : null}{model.error ? <p role="alert">{model.error}</p> : null}</section>;
}
/** @param {Record<string, any>} props */
export function mountGraphicsInterfacesDesignEditor({ container, declaration, onDraftChange, onRawDraftChange } = {}) {
  if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)) throw new Error('Choose a Graphics interfaces declaration for the structured editor.');
  const original = structuredClone(declaration); let replaySource = original, mergeBase = original, model = { draft: structuredValueDraft(declaration), error: '', duplicate: null }, mounted;
  const render = () => mounted.update({ model, commands });
  const emit = draft => {
    model = { ...model, draft, error: '' }; let value, valid = true;
    try { value = readStructuredValueDraft(draft); } catch (error) { valid = false; model.error = error.message; }
    if (mounted.inspect().mounted) render();
    onRawDraftChange?.(structuredClone(draft));
    if (valid) try { onDraftChange?.(structuredClone(value)); } catch (error) { model.error = error.message; if (mounted.inspect().mounted) render(); }
  };
  const commands = {
    change: emit,
    openDuplicate() { const widgets = readStructuredValueDraft(model.draft).widgets || {}, source = Object.keys(widgets)[0]; if (!source) return; let key = `${source}Copy`, serial = 2; while (Object.hasOwn(widgets, key)) key = `${source}Copy${serial++}`; model = { ...model, duplicate: { source, key, draft: structuredValueDraft(widgets[source]) } }; render(); onRawDraftChange?.(structuredClone(model)); },
    duplicateSource(source) { const widgets = readStructuredValueDraft(model.draft).widgets; model = { ...model, duplicate: { ...model.duplicate, source, draft: structuredValueDraft(widgets[source]) } }; render(); onRawDraftChange?.(structuredClone(model)); },
    duplicateKey(key) { model = { ...model, duplicate: { ...model.duplicate, key } }; render(); onRawDraftChange?.(structuredClone(model)); },
    duplicateDraft(draft) { model = { ...model, duplicate: { ...model.duplicate, draft } }; render(); onRawDraftChange?.(structuredClone(model)); },
    cancelDuplicate() { model = { ...model, duplicate: null }; render(); onRawDraftChange?.(structuredClone(model)); },
    confirmDuplicate() { try { const value = readStructuredValueDraft(model.draft), key = model.duplicate.key.trim(); if (!key || Object.hasOwn(value.widgets || {}, key)) throw new Error('Use a new nonblank graphics widget ID.'); const next = { ...value, widgets: { ...value.widgets, [key]: readStructuredValueDraft(model.duplicate.draft) } }; model = { ...model, duplicate: null }; emit(structuredValueDraft(next)); } catch (error) { model = { ...model, error: error.message }; render(); } },
  };
  mounted = mountReactComponent(container, GraphicsInterfacesEditor, { model, commands });
  return {
    snapshot: () => readStructuredValueDraft(model.draft), draft: () => structuredClone(model),
    restore(value) { validateGraphicsInterfacesEditorState({ format: 'fullmeta-graphics-interfaces-editor-state/1', source: replaySource, mergeBase, model: value }); model = structuredClone(value); render(); },
    snapshotState() { return { format: 'fullmeta-graphics-interfaces-editor-state/1', source: structuredClone(replaySource), mergeBase: structuredClone(mergeBase), model: structuredClone(model) }; },
    restoreState(value) { validateGraphicsInterfacesEditorState(value); replaySource = structuredClone(value.source); mergeBase = structuredClone(value.mergeBase); model = structuredClone(value.model); render(); return { restored: true, pendingDuplicate: model.duplicate !== null }; },
    commit(source = declaration) { return mergeGraphicsInterfacesDraft(mergeBase, readStructuredValueDraft(model.draft), source); }, dispose: () => mounted.dispose()
  };
}
