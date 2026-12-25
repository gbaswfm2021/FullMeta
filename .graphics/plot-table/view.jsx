import {tableDataIssue} from './table-data-issue.js';
import React, { useState, mountReactComponent } from '@fullmeta/module/ui.js';
import { Table } from '../table/widget.js';
import { TabularPlot } from '../plot-1d/widget.js';
import { Plot1d } from '../plot-1d/widget.js';
import { selectPlotTableView } from './runtime.js';

/** @param {Record<string, any>} props */
export function PlotTableToolbar({ tabs = [], activeTab, sourceSummary = '', freshnessText = '', saveInfo = {}, onTabSelect, onSave, saveLabel = 'Save figure', viewLabel = 'Result view' }) {
  const saveReason = saveInfo.enabled ? '' : saveInfo.reason || 'This result has no configured figure save action.';
  return <><div role="group" aria-label={viewLabel}>{tabs.map(tab => <button key={tab.id} className={`button${activeTab?.id === tab.id ? ' active' : ''}`} type="button" data-plot-table-tab={tab.id} aria-pressed={activeTab?.id === tab.id} onClick={() => onTabSelect?.(tab.id)}>{tab.label}</button>)}</div>
    <span className="result-source-summary">{sourceSummary}</span>{freshnessText ? <span className="result-freshness-warning" role="status">{freshnessText}</span> : null}
    <button className="button primary" type="button" data-plot-table-save="" data-plot-table-can-save={Boolean(saveInfo.enabled)} title={saveReason} disabled={!saveInfo.enabled} onClick={onSave}>{saveLabel}</button><span data-plot-table-save-status="">{saveInfo.label || ''}</span>{saveReason ? <span className="result-save-reason" role="status">Save unavailable: {saveReason}</span> : null}</>;
}
/** @param {Record<string, any>} props */
export function PlotTableSections({ entries = [], columnsForEntry = entry => entry.view.columns, titleForEntry = entry => entry.name || entry.view.name, resizeKeyForEntry = (_, index) => String(index), emptyMessage = 'No rows match the selected data.', TableComponent = Table }) {
  const resolvedColumns = new Map(), columnErrors = new Map();
  entries.forEach((entry, index) => {
    if (tableDataIssue(entry) || !entry.view.rows.length) return;
    try { resolvedColumns.set(index, columnsForEntry(entry)); }
    catch (error) { columnErrors.set(index, error?.message || 'Table columns are unavailable.'); }
  });
  const errors = entries.map((entry, index) => ({ entry, index, message: tableDataIssue(entry) || columnErrors.get(index) })).filter(item => item.message);
  const ready = entries.map((entry, index) => ({ entry, index })).filter(({ entry, index }) => !tableDataIssue(entry) && !columnErrors.has(index) && entry.view.rows.length);
  return <>{ready.map(({ entry, index }) => <section className="result-table-section" key={entry.id || index}><h3>{titleForEntry(entry)}</h3><TableComponent view={entry.view} columns={resolvedColumns.get(index)} resizeKey={resizeKeyForEntry(entry, index)} /></section>)}
    {errors.map(({ entry, index, message }) => <p key={"table-error-" + (entry?.id || index)} role="alert">Table error: {message}</p>)}
    {!ready.length && !errors.length ? <p role="status">{emptyMessage}</p> : null}</>;
}
/** @param {Record<string, any>} props */
export function PlotTable({ view, onCommand, onTabSelect, onSave, ...props }) {
  const model = { ...props, ...view }, [localTab, setLocalTab] = useState(null);
  const selected = selectPlotTableView({ ...model, selectedTabId: model.selectedTabId || localTab });
  const choose = id => {
    setLocalTab(id);
    if (typeof onTabSelect === 'function') onTabSelect(id);
    else onCommand?.({ type: 'widget.action', widget: 'plotTable', path: model.path || [], action: 'selectTab', args: { id } });
  };
  const save = () => {
    if (typeof onSave === 'function') onSave();
    else onCommand?.({ type: 'widget.action', widget: 'plotTable', path: model.path || [], action: 'saveFigure', args: {} });
  };
  return <section className="plot-table-view" data-jsx-widget="plot-table"><header><PlotTableToolbar {...model} {...selected} onTabSelect={choose} onSave={save} /></header>
    {selected.isPlot ? model.plotView ? <Plot1d {...model.plotView} height={model.height || 360} /> : <TabularPlot {...model} entries={selected.entries} /> : <PlotTableSections {...model} entries={selected.entries} />}
    {model.missingText ? <p role="status">{model.missingText}</p> : null}</section>;
}
const toolbarRoots = new WeakMap(), sectionRoots = new WeakMap();
/** @param {Record<string, any>} props */
export function mountPlotTableToolbar({ host, ...props }) {
  if (!host) throw new Error('The plot/table widget needs a toolbar host.');
  if (toolbarRoots.get(host)?.inspect().mounted) toolbarRoots.get(host).update(props); else toolbarRoots.set(host, mountReactComponent(host, PlotTableToolbar, props));
  return { saveButton: host.querySelector('[data-plot-table-save]'), saveStatus: host.querySelector('[data-plot-table-save-status]') };
}
/** @param {Record<string, any>} props */
export function mountPlotTableSections({ host, ...props }) {
  if (sectionRoots.get(host)?.inspect().mounted) sectionRoots.get(host).update(props); else sectionRoots.set(host, mountReactComponent(host, PlotTableSections, props));
  return sectionRoots.get(host);
}
export const mountWidget = (container, props) => mountReactComponent(container, PlotTable, props);
