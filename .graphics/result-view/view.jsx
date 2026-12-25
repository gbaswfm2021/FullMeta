import React, { useRef, useState, mountReactComponent } from '@fullmeta/module/ui.js';
import { LayeredScene } from '../scene-view/widget.js';
import { resolveResultView } from './runtime.js';

/** @param {Record<string, any>} props */
export function ResultView({ view, onCommand, widgets = {}, components = {}, inputs = {}, ...props }) {
  const model = { ...props, ...view }, [localTab, setLocalTab] = useState(null), viewportStates = useRef(new Map());
  const selected = resolveResultView({ ...model, widgets, selectedTabId: model.selectedTabId || localTab });
  const choose = id => { setLocalTab(id); onCommand?.({ type: 'widget.action', widget: 'resultView', path: model.path || [], action: 'selectTab', args: { id } }); };
  if (selected.isSpatial) {
    const layers = [{ id: 'surface', renderer: selected.surfaceRenderer, options: { data: model.surface, scene: model.surface || { primitives: [] } } }, ...selected.contentLayers.map(({ layer, renderer }) => ({ id: layer.id, renderer, visible: model.visibility?.[layer.id] ?? layer.defaultVisible !== false, options: { data: inputs[layer.input], scene: inputs[layer.input], ...model.layerOptions?.[layer.id] } }))];
    return <section className="result-view result-view-layered" data-jsx-widget="result-view"><LayeredScene layers={layers} {...model.canvas} view={{ label: model.label || model.scene.label }} /></section>;
  }
  const Component = components[selected.contentWidgetId] || selected.contentRenderer.Component;
  const activeInput = inputs[selected.activeTab.input];
  let activeView = activeInput;
  if (selected.contentWidgetId === 'plot2d' && activeInput && typeof activeInput === 'object') {
    const raster = activeInput.data || activeInput.value || activeInput;
    const bounds = {
      x: { minimum: Number(raster.xAxis?.minimum), maximum: Number(raster.xAxis?.maximum) },
      y: { minimum: Number(raster.yAxis?.minimum), maximum: Number(raster.yAxis?.maximum) },
    };
    const sceneKey = model.scene?.id || model.label || 'result-view';
    const stateKey = `${sceneKey}:${selected.activeTab.id}`;
    const originalInteraction = activeInput.interaction || {};
    const interaction = {
      ...originalInteraction,
      id: originalInteraction.id || `result-view:${stateKey}`,
      frame: originalInteraction.frame || sceneKey,
      viewState: viewportStates.current.get(stateKey),
      onChange: state => {
        viewportStates.current.set(stateKey, {
          x: { ...state.xAxis }, y: { ...state.yAxis }, base: bounds,
        });
        originalInteraction.onChange?.(state);
      },
    };
    activeView = { ...activeInput, interaction };
  }
  return <section className="result-view result-view-tabs" data-jsx-widget="result-view"><div role="tablist" aria-label={model.label || 'Result view'}>{selected.tabs.map(tab => <button type="button" role="tab" key={tab.id} aria-selected={selected.activeTab.id === tab.id} onClick={() => choose(tab.id)}>{tab.label || tab.id}</button>)}</div>
    <div role="tabpanel">{Component ? <Component key={selected.activeTab.id} view={activeView} onCommand={onCommand} /> : <p role="status">Renderer {selected.contentWidgetId} has no React component capability.</p>}</div></section>;
}
export const mountWidget = (container, props) => mountReactComponent(container, ResultView, props);
