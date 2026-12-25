import React, { renderToStaticMarkup } from '@fullmeta/module/ui.js';

/** @param {Record<string, any>} props */
export function PlotLegend({ series = [] }) {
  return <>{series.map((entry, index) => <span key={index}><i className="legend-swatch" aria-hidden="true"
    style={{ color: entry.color, borderColor: entry.color, borderTopStyle: ['dashed', 'dotted'].includes(entry.style) ? entry.style : 'solid' }} />{entry.label || 'Series'}</span>)}</>;
}
export function renderPlotLegend(series) { return renderToStaticMarkup(<PlotLegend series={series} />); }
