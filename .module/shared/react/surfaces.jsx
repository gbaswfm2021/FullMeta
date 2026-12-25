/** Generic JSX presentation. Validation, model mutations and operations stay in host commands. */
import React, { useLayoutEffect, useRef } from './react-runtime.js';
import { mountReactComponent } from './mount.js';

/** Intentional transition adapter: the host retains ownership of legacy child controls. */
/** @param {Record<string, any>} props */
export function LegacyHost({ node, nodes, className = '', as: Tag = 'div', label }) {
  const reference = useRef(null);
  useLayoutEffect(() => {
    const host = reference.current, children = nodes || (node ? [node] : []);
    for (const child of children) if (child && child.parentNode !== host) host.append(child);
    return () => { for (const child of children) if (child?.parentNode === host) host.removeChild(child); };
  }, [node, nodes]);
  return <Tag ref={reference} className={className} aria-label={label} data-legacy-host="true" />;
}

/** @param {Record<string, any>} props */
function Field({ field, onChange }) {
  const generatedId = React.useId();
  const id = field.id || `${generatedId}-${field.key}`, label = field.label || field.key;
  const common = { id, disabled: field.disabled || field.readOnly, readOnly: field.readOnly, 'aria-label': label,title:field.reason||undefined,'aria-description':field.reason||undefined,
    'aria-invalid': field.error ? true : undefined, 'data-setting-key': field.key,
    ...(field.path ? { 'data-source-path': JSON.stringify(field.path) } : {}) };
  /** @param {any} value @param {any} [rawValue] */
  const emit = (value,rawValue) => onChange?.({ key: field.key, path: field.path, value,...(rawValue===undefined?{}:{rawValue}) });
  const choiceValue = choice => choice !== null && typeof choice === 'object' && Object.hasOwn(choice, 'value') ? choice.value : choice;
  const actualValue = Object.hasOwn(field, 'rawValue') ? field.rawValue : field.value;
  const selectedChoice = field.choices?.findIndex(choice => JSON.stringify(choiceValue(choice)) === JSON.stringify(actualValue));
  let control;
  if (field.type === 'boolean' && !field.choices) control = <input {...common} type="checkbox" checked={Boolean(field.value)} onChange={event => emit(event.target.checked)} />;
  else if (field.choices) control = <select {...common} value={selectedChoice < 0 ? '' : String(selectedChoice)}
    onChange={event => emit(structuredClone(choiceValue(field.choices[Number(event.target.value)])))}>
    {selectedChoice < 0 ? <option value="">Choose a value</option> : null}
    {field.choices.map((choice, index) => <option key={String(index)} value={String(index)}>{choice?.label ?? String(choiceValue(choice))}</option>)}
  </select>;
  else if (field.multiline || field.type === 'json') control = <textarea {...common} rows={field.rows || 3} value={actualValue ?? ''}
    onChange={event => emit(event.target.value)} spellCheck={false} />;
  else control = <input {...common} type="text" inputMode={field.type === 'number'||field.type==='integer'?'decimal':undefined}
    value={actualValue ?? ''} min={field.minimum} max={field.maximum} step={field.type === 'integer' ? 1 : field.step || 'any'}
    placeholder={field.placeholder} onChange={event=>{const raw=event.target.value,numeric=field.type==='number'||field.type==='integer';emit(numeric&&raw.trim()&&Number.isFinite(Number(raw))?Number(raw):raw,numeric?raw:undefined);}} />;
  return <label className={`jsx-setting-field${field.error ? ' has-error' : ''}`} htmlFor={id}>
    <span>{label}</span>{control}{field.help ? <small>{field.help}</small> : null}
    {field.error ? <small role="alert">{field.error}</small> : null}
  </label>;
}

export function SettingsFields({ fields = [], onChange }) {
  return <div className="jsx-settings-fields" data-jsx-surface="settings-fields">{fields.filter(field => !field.hidden).map(field => <Field key={field.id || field.key} field={field} onChange={onChange} />)}</div>;
}

/** Hosts typed JSX fields or an explicit legacy-control bridge under one state shell. */
export function SettingsPanel({ title = 'Settings', titleId, description, fields, onChange, content, actions = [], onAction, state }) {
  return <section className="jsx-settings-panel" data-jsx-surface="settings" data-draft-state={state?.draft || 'saved'}>
    <header className="editor-head"><h2 id={titleId}>{title}</h2>{description ? <p>{description}</p> : null}</header>
    {state?.message ? <p className="jsx-surface-state" role="status">{state.message}</p> : null}
    {fields ? <SettingsFields fields={fields} onChange={onChange} /> : null}
    {content ? <LegacyHost node={content} className="jsx-settings-legacy" /> : null}
    {actions.length ? <SurfaceActions actions={actions} onAction={onAction} /> : null}
  </section>;
}

export function SurfaceActions({ actions = [], onAction }) {
  return <div className="jsx-surface-actions">{actions.map(action => <button key={action.id} type="button"
    className={action.primary ? 'button primary' : 'button'} disabled={Boolean(action.disabled)}
    title={action.description || action.label} data-action-id={action.id} onClick={event => onAction?.(action.id, event)}>{action.label}</button>)}</div>;
}

export function DialogFrame({ title, description, content, actions = [], onAction, onClose, status, preview, className = '' }) {
  return <div className={`schema-bulk-content jsx-dialog-frame ${className}`} data-jsx-surface="dialog">
    <header className="schema-validation-dialog-head"><div><h2>{title}</h2>{description ? <p>{description}</p> : null}</div>
      <button type="button" className="button" aria-label="Close dialog" onClick={onClose}>×</button></header>
    {content ? <LegacyHost node={content} className="schema-bulk-body" /> : null}
    {status ? <p className="schema-validation-dialog-status" role="status">{status}</p> : null}
    {preview !== undefined ? <details className="schema-bulk-preview" open><summary>Generated candidate</summary><pre>{typeof preview === 'string' ? preview : JSON.stringify(preview, null, 2)}</pre></details> : null}
    <footer className="schema-validation-dialog-actions"><SurfaceActions actions={actions} onAction={onAction} /></footer>
  </div>;
}

export function GraphicsControls({ controls = [], onChange, onAction, operation, serviceMode = 'live' }) {
  return <div className="jsx-graphics-controls" data-jsx-surface="graphics-controls" data-service-mode={serviceMode}>
    {controls.map(control => control.kind === 'action'
      ? <button key={control.id} className="button" type="button" disabled={control.disabled} title={control.description || control.label}
        data-action-id={control.id} onClick={event => onAction?.(control.id, event)}>{control.label}</button>
      : <Field key={control.id || control.key} field={{ ...control, key: control.key || control.id }} onChange={onChange} />)}
    {operation ? <output aria-live="polite">{operation.message || operation.status}{Number.isFinite(operation.progress) ? ` · ${Math.round(operation.progress * 100)}%` : ''}</output> : null}
  </div>;
}

export const mountSettingsPanel = (container, props) => mountReactComponent(container, SettingsPanel, props, { identifierPrefix: 'fullmeta-settings-' });
export const mountSettingsFields = (container, props) => mountReactComponent(container, SettingsFields, props, { identifierPrefix: 'fullmeta-fields-' });
export const mountDialogFrame = (container, props) => mountReactComponent(container, DialogFrame, props, { identifierPrefix: 'fullmeta-dialog-' });
export const mountGraphicsControls = (container, props) => mountReactComponent(container, GraphicsControls, props, { identifierPrefix: 'fullmeta-graphics-' });
