import React, { useState, mountReactComponent } from '@fullmeta/module/ui.js';
import { StructuredValueEditor, structuredValueDraft, readStructuredValueDraft } from '@fullmeta/module/shared/structured-value-editor.js';
import { graphicsConsoleIssues } from './contract.js';

/** @param {Record<string, any>} props */
export function GraphicsConsoleAuthoring({ definition, view, onCommand, onApply, onInspectWidget, onOpenSource, widgets = [], renderers = {} }) {
  const [draft, setDraft] = useState(() => structuredValueDraft(view?.definition || definition || view || {})), [error, setError] = useState('');
  const apply = () => { try { const next = readStructuredValueDraft(draft), issues = graphicsConsoleIssues(next, Object.keys(renderers).length ? renderers : widgets); if (issues.length) throw new Error(issues[0]); onApply?.(next); onCommand?.({ type: 'widget.action', widget: 'graphicsConsole', path: view?.path || [], action: 'applyDeclaration', args: { value: next } }); setError(''); } catch (failure) { setError(failure.message); } };
  return <section className="sd-graphics-authoring" data-jsx-widget="graphics-console-authoring"><h3>Graphics console</h3><StructuredValueEditor draft={draft} label="Graphics console" onDraftChange={setDraft} error={error} />
    <div className="sd-widget-row-actions"><button type="button" onClick={apply}>Apply console draft</button>{onOpenSource ? <button type="button" onClick={() => onOpenSource()}>Open source</button> : null}</div>
    {widgets.length ? <details><summary>Registered renderers</summary>{widgets.map(id => <button key={id} type="button" onClick={() => onInspectWidget?.(id)}>{id}</button>)}</details> : null}{error ? <p role="alert">{error}</p> : null}</section>;
}
const mounted = new WeakMap();
/** @param {Record<string, any>} props */
export function renderGraphicsConsoleAuthoring({ parent, ...props }) { if (mounted.get(parent)?.inspect().mounted) mounted.get(parent).update(props); else mounted.set(parent, mountReactComponent(parent, GraphicsConsoleAuthoring, props)); }
