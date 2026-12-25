import React, { useState } from '@fullmeta/module/ui.js';
import { renderOwnedView } from '@fullmeta/module/ui.js';
/** @param {Record<string, any>} props */
export function SchemaToolButtons({ tools = [], onTool }) { return <>{tools.map(tool => <button type="button" className="button" key={tool.id} data-schema-authoring-tool={tool.id} onClick={() => onTool(tool.id)}>{tool.label}</button>)}</>; }
/** @param {Record<string, any>} props */
export function SchemaOptionList({ options = [] }) { return <>{options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</>; }
export function renderSchemaOptionList(select, options, preferredValue = select.value) { renderOwnedView(select, <SchemaOptionList options={options} />); select.value = options.some(([value]) => value === preferredValue) ? preferredValue : options[0]?.[0] || ''; }
/** @param {Record<string, any>} props */
export function SchemaAuthoringPreview({ getResult }) { const [fullOpen, setFullOpen] = useState(false); return <><p id="schema-authoring-preview-summary" className="schema-authoring-preview-summary" /><details id="schema-authoring-code-detail" className="schema-authoring-preview-detail"><summary>Generated code for this operation</summary><pre id="schema-authoring-code" /></details><details id="schema-authoring-tree-detail" className="schema-authoring-preview-detail"><summary>Task tree preview</summary><pre id="schema-authoring-tree" /></details><details id="schema-authoring-full-code-detail" className="schema-authoring-preview-detail" open={fullOpen} onToggle={event => setFullOpen(event.currentTarget.open)}><summary>Complete schema code</summary><pre id="schema-authoring-full-code" aria-label="Complete generated schema code">{fullOpen && getResult()?.document ? JSON.stringify(getResult().document, null, 2) : ''}</pre></details></>; }
/** @param {Record<string, any>} props */
export function SchemaTduvMetrics({ metrics = [], error }) { return error ? <p role="status">Counters unavailable: {error}</p> : <>{metrics.map(([label, value]) => <div className="schema-tduv-metric" key={label}><span>{label}</span><strong>{String(value)}</strong></div>)}</>; }
