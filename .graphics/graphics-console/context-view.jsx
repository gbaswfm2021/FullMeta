import React, { mountReactComponent } from '@fullmeta/module/ui.js';
/** @param {Record<string, any>} props */
function Row({ title, detail }) { return <div className="sd-console-row"><div><strong>{title}</strong>{detail ? <small>{detail}</small> : null}</div></div>; }
/** @param {Record<string, any>} props */
export function GraphicsContext({ context, view }) {
  const model = view?.context || view?.value || view || context;
  if (!model) return null;
  const scene = model.scene;
  return <div className="schema-graphics-design schema-graphics-context" data-source-file={model.sourceFile} data-source-pointer={model.sourcePointer}>
    <section className="sd-console-response"><small>TREE SELECTION → CONSOLE RESPONSE</small><strong>{model.label} → {scene?.label || model.sceneId || 'No scene'}</strong>
      <span className="sd-console-rule">View rule: {model.rule?.label || 'Default scene'}</span>{model.focusId ? <span className="sd-console-focus">Highlight behavior: {model.focus?.label || model.focusId}</span> : null}</section>
    {scene ? <details className="sd-console-scene-details"><summary>Show scene details</summary><section className="sd-console-scene">
      <div className="sd-console-scene-head"><strong>{scene.label || model.sceneId}</strong><small>{scene.kind === 'tabs' ? 'Tabbed view' : 'Layered scene'}</small></div>
      {scene.surface?.widget ? <Row title="Surface" detail={scene.surface.widget} /> : null}
      {(scene.layers || []).map((layer, index) => <Row key={layer.id || index} title={layer.label || layer.id || 'Layer'} detail={[layer.input, layer.widget || Object.entries(layer.widgets || {}).map(([dimension, id]) => `${dimension}D: ${id}`).join(' / ') || layer.handler || 'Surface layer'].filter(Boolean).join(' · ')} />)}
      {(scene.tabs || []).map((tab, index) => <Row key={tab.id || index} title={tab.label || tab.id || 'Tab'} detail={[tab.input, tab.widget].filter(Boolean).join(' · ')} />)}
      {scene.inputs?.length ? <details className="sd-graphics-authoring-section"><summary>Data bindings ({scene.inputs.length})</summary>{scene.inputs.map((input, index) => <Row key={input.id || index} title={input.label || input.id || 'Input'} detail={[input.source?.scope, input.source?.path].filter(Boolean).join(' · ')} />)}</details> : null}
    </section></details> : null}
  </div>;
}
const mounted = new WeakMap();
/** @param {Record<string, any>} props */
export function mountGraphicsContextView({ container, context } = {}) {
  if (!container) throw new Error('Choose a Graphics context container.');
  if (mounted.get(container)?.inspect().mounted) mounted.get(container).update({ context }); else mounted.set(container, mountReactComponent(container, GraphicsContext, { context }));
  return context || null;
}
