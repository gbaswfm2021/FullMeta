import React from '../../shared/react/react-runtime.js';
import { mountReactComponent } from '../../shared/react/mount.js';
import { documentValueAtPath } from './registry.js';

/** @param {Record<string, any>} props */
export function DocumentResources({ view, onCommand, widgets = [], sourceDocument, open, create }) {
  const model = view || { widgets, sourceDocument };
  return <div className="document-widget-index" data-jsx-widget="document-resources">{(model.widgets || []).filter(widget => widget.widget !== 'source').map(widget => {
    const declared = documentValueAtPath(model.sourceDocument ?? model.value, widget.path) !== undefined;
    const act = () => onCommand ? onCommand({ type: 'widget.action', widget: 'documentResources', path: widget.path, action: declared ? 'open' : 'create', args: { id: widget.id } }) : declared ? open?.(widget) : create?.(widget);
    return <div className="document-widget-card" key={widget.id}><strong>{widget.label}</strong><span>{declared ? `Widget → ${widget.widget === 'structured' ? 'Structured UI settings' : widget.label}` : 'Declaration is not present'}</span>
      <button className="button" type="button" disabled={declared ? !onCommand && typeof open !== 'function' : typeof widget.initialValue === 'undefined' || !onCommand && typeof create !== 'function'} onClick={act}>{declared ? 'Open' : 'Create'}</button></div>;
  })}</div>;
}
const roots = new WeakMap();
export function mountDocumentWidgetIndex(container, props) {
  const mounted = roots.get(container);
  if (mounted?.inspect().mounted) mounted.update(props); else roots.set(container, mountReactComponent(container, DocumentResources, props));
}
export const mountWidget = (container, props) => mountReactComponent(container, DocumentResources, props);
