import React, { renderToStaticMarkup } from '@fullmeta/module/ui.js';
import { columnLabel, formatTableValue } from '@fullmeta/module/shared/tables/data.js';

/** Present the same selected numeric data used by the plot. */
/** @param {Record<string, any>} props */
export function Table({ view = { columns: [], rows: [] }, columns: selectedColumns, resizeKey = view.resizeKey || '', className = 'result-grid' }) {
  const data = view.value || view.data || view;
  const suppliedColumns = selectedColumns ?? data?.columns;
  const suppliedRows = data?.rows;
  const columns = Array.isArray(suppliedColumns) ? suppliedColumns : [];
  const rows = Array.isArray(suppliedRows) ? suppliedRows : [];
  const keys = new Set();
  let error = data?.error ?? view?.error ?? '';
  if (!error && ((suppliedColumns != null && !Array.isArray(suppliedColumns)) || (suppliedRows != null && !Array.isArray(suppliedRows))))
    error = 'Table rows and columns must be arrays.';
  if (!error) for (const column of columns) {
    if (!column || typeof column !== 'object' || Array.isArray(column) || typeof column.key !== 'string'
      || !column.key || keys.has(column.key)
      || (column.displayScale != null && (!Number.isFinite(column.displayScale) || column.displayScale <= 0))) {
      error = 'Table columns must have unique keys and positive finite display scales.';
      break;
    }
    keys.add(column.key);
  }
  if (!error && rows.some(row => !row || typeof row !== 'object' || Array.isArray(row)))
    error = 'Every table row must be an object.';
  if (!error && rows.length && !columns.length) error = 'Table rows require at least one column.';
  const message = typeof error === 'string' ? error : error?.message || 'Table data is unavailable.';
  const status = error ? { role: 'alert', label: `Table error: ${message}` }
    : !rows.length ? { role: 'status', label: 'No table data is available.' } : null;
  return <table className={className} data-column-resize-key={resizeKey}>
    <thead><tr>{columns.map(column => <th key={column.key}>{columnLabel(column)}</th>)}</tr></thead>
    <tbody>{status ? <tr><td colSpan={Math.max(1, columns.length)}><span role={status.role} aria-label={status.label}>{status.role === 'alert' ? message : 'No table data is available.'}</span></td></tr>
      : rows.map((row, index) => <tr key={index}>{columns.map(column => <td key={column.key}>{formatTableValue(column, row[column.key])}</td>)}</tr>)}</tbody>
  </table>;
}

/** Existing string consumers receive markup produced by the same JSX component. */
export function renderTabularTable(props) { return renderToStaticMarkup(<Table {...props} />); }
