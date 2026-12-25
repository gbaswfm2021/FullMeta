import {drawPlot1d as drawBase} from '@fullmeta/graphics';
import {plot1dColor} from '@fullmeta/module/shared/plots/style.js';

// FullMeta 3.0.1 plot coordinates for isolated samples. Delegate axes and lines to Graphics.
function valueRange(values, minimum, maximum) {
  const hasMinimum = Number.isFinite(Number(minimum)), hasMaximum = Number.isFinite(Number(maximum));
  const measured = values.reduce((range, value) => ({ min: Math.min(range.min, value), max: Math.max(range.max, value) }), { min: Infinity, max: -Infinity });
  let min = hasMinimum ? Number(minimum) : values.length ? measured.min : 0;
  let max = hasMaximum ? Number(maximum) : values.length ? measured.max : 1;
  if (min === max) {
    const bump = Math.max(Math.abs(min) * 0.05, 1);
    min -= bump;
    max += bump;
  } else {
    const padding = (max - min) * 0.04;
    if (!hasMinimum) min -= padding;
    if (!hasMaximum) max += padding;
  }
  return { min, max, span: max - min };
}

export function readyPlot1dSeries(series) {
  return (Array.isArray(series) ? series : []).map((entry, index) => ({
    ...entry,
    color: entry?.color || plot1dColor(index),
    points: (Array.isArray(entry?.points) ? entry.points : []).filter((point) => Array.isArray(point)
      && point.length >= 2 && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])))
      .map(([x, y]) => [Number(x), Number(y)]),
  })).filter((entry) => entry.points.length);
}

export function drawPlot1d(options) {
  const legend=drawBase(options);
  const {canvas,data:input,showIsolatedPoints}=options;
  if(!canvas || !showIsolatedPoints || !input || input.variant==='complex') return legend;
  const ready=readyPlot1dSeries(input.series);
  if(!ready.some(s=>s.points.length===1)) return legend;
  const {width,height}=canvas.getBoundingClientRect(),context=canvas.getContext('2d');
  if(!context) return legend;
  const pad = { left: 58, right: 38, top: 20, bottom: 48 }, plotWidth = Math.max(1, width - pad.left - pad.right), plotHeight = Math.max(1, height - pad.top - pad.bottom);
  const xValues = [], valuesByAxis = { left: [], right: [] };
  for (const entry of ready) {
    const axisValues = valuesByAxis[entry.axis === "right" ? "right" : "left"];
    for (const [xValue, yValue] of entry.points) { xValues.push(xValue); axisValues.push(yValue); }
  }
  const xRange = valueRange(xValues, input.xAxis?.minimum, input.xAxis?.maximum);
  const leftRange = valueRange(valuesByAxis.left, input.yAxes?.left?.minimum, input.yAxes?.left?.maximum), rightRange = valueRange(valuesByAxis.right, input.yAxes?.right?.minimum, input.yAxes?.right?.maximum);
  const x = (value) => pad.left + (value - xRange.min) / xRange.span * plotWidth;
  const y = (value, axis) => { const limits = axis === "right" ? rightRange : leftRange; return pad.top + (limits.max - value) / limits.span * plotHeight; };
  for(const entry of ready) {
    if(entry.points.length!==1) continue;
    const [[px,py]]=entry.points;
    context.beginPath();
    context.arc(x(px),y(py,entry.axis),3,0,2*Math.PI);
    context.fillStyle=entry.color;
    context.fill();
  }
  return legend;
}
