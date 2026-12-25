import { setCanvasFont } from './canvas-font.js';


const phaseColor = phase => `hsl(${360 * (phase + Math.PI) / (2 * Math.PI)} 83% 58%)`;
const unwrapColor = (phase, minimum, maximum) => {
  const fraction = maximum > minimum ? (phase - minimum) / (maximum - minimum) : 0.5;
  return `hsl(${240 * (1 - Math.max(0, Math.min(1, fraction)))} 82% 55%)`;
};
const tickLabel = value => String(Number(value.toPrecision(5)));
function tickIndices(count, space, spacing) {
  const ticks = Math.min(count, 5, Math.max(2, Math.floor(space / spacing)));
  return Array.from({ length: ticks }, (_, i) => Math.round(i * (count - 1) / (ticks - 1)));
}

// Index zero can be at either end of the screen. Use the same pixel boundaries for painting and picking.
function gridAxis(values, start, end, vertical, ratio) {
  const count = values.length;
  const reversed = (values[0] < values.at(-1)) === vertical;
  const screenIndex = i => reversed ? count - 1 - i : i;
  const edges = Array.from({ length: count + 1 }, (_, i) =>
    Math.round((start + i * (end - start) / count) * ratio) / ratio);
  return {
    start: i => edges[screenIndex(i)],
    size: i => edges[screenIndex(i) + 1] - edges[screenIndex(i)],
    center: i => (edges[screenIndex(i)] + edges[screenIndex(i) + 1]) / 2,
    pick(position) {
      const edge = edges.findIndex(value => value > position);
      return edge > 0 ? screenIndex(edge - 1) : -1;
    },
  };
}

function colorScale(values, scale) {
  if (scale === 'wrapped') return {
    color: phaseColor, at: fraction => Math.PI * (1 - 2 * fraction),
    labels: ['π', 'π/2', '0', '−π/2', '−π'],
  };
  const finite = values.filter(Number.isFinite);
  let min = finite.length ? Math.min(...finite) : 0;
  let max = finite.length ? Math.max(...finite) : 1;
  // Do not amplify floating-point noise in a uniform response.
  if (max - min < 1e-6) {
    if (scale === 'power') { min = 0; max = 100; }
    else { min -= 0.5; max += 0.5; }
  }
  const at = fraction => max - (max - min) * fraction;
  return {
    color: value => unwrapColor(value, min, max),
    at, labels: [0, 0.25, 0.5, 0.75, 1].map(fraction => tickLabel(at(fraction))),
  };
}

export function mapCellText(map, index = map.sampleIndex) {
  const value = map.values[index];
  const coordinate = number => Number(number.toPrecision(12));
  const i = Math.floor(index / map.y.length), j = index % map.y.length;
  const reading = Number.isFinite(value) ? `${Number(value.toPrecision(7))} ${map.unit}` : 'Undefined';
  return `${map.xLabel} = ${coordinate(map.x[i])} · ${map.yLabel} = ${coordinate(map.y[j])} · ${reading}`;
}

export function drawParameterMap(canvas, context, map, onPick) {
  const { x, y, xLabel, yLabel, values, scale, marked, sampleIndex } = map;
  const { width, height } = canvas.getBoundingClientRect();
  const top = 18, bottom = Math.floor(height) - 60;
  const plotWidth = Math.min(width - 184, 1.65 * (bottom - top));
  if (!context) return;
  const ratio = canvas.ownerDocument.defaultView?.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  if (plotWidth < 30 || bottom - top < 35) return;
  const left = (width - plotWidth - 32) / 2, right = left + plotWidth;
  const column = gridAxis(x, left, right, false, ratio);
  const row = gridAxis(y, top, bottom, true, ratio);
  const colors = colorScale(values, scale);
  const missing = '#626a76';
  context.save();
  context.fillStyle = '#0c141e';
  context.fillRect(0, 0, width, height);
  for (const [i] of x.entries()) {
    for (const [j] of y.entries()) {
      const index = i * y.length + j;
      const value = values[index];
      context.fillStyle = Number.isFinite(value) ? colors.color(value) : missing;
      context.fillRect(column.start(i), row.start(j), column.size(i), row.size(j));
      if (marked?.[index]) {
        const radius = Math.min(2.5, column.size(i) / 5, row.size(j) / 5);
        context.beginPath();
        context.arc(column.center(i), row.center(j), radius, 0, Math.PI * 2);
        context.fillStyle = '#0c141e';
        context.fill();
        context.strokeStyle = '#fff';
        context.stroke();
      }
    }
  }
  context.strokeStyle = '#a9b6c8';
  context.strokeRect(left, top, right - left, bottom - top);
  const selectedX = Math.floor(sampleIndex / y.length), selectedY = sampleIndex % y.length;
  for (const [stroke, thickness] of [['#08111d', 4], ['#fff', 2]]) {
    context.lineWidth = thickness;
    context.strokeStyle = stroke;
    context.strokeRect(column.start(selectedX), row.start(selectedY), column.size(selectedX), row.size(selectedY));
  }
  const barX = right + 22, barWidth = 15;
  for (let i = top; i < bottom; i++) {
    const fraction = (i - top) / (bottom - top - 1);
    context.fillStyle = colors.color(colors.at(fraction));
    context.fillRect(barX, i, barWidth, 1);
  }
  context.fillStyle = '#c8d3e1';
  setCanvasFont(context, '12px system-ui');
  context.textAlign = 'center';
  context.textBaseline = 'top';
  for (const i of tickIndices(x.length, plotWidth, 54)) context.fillText(tickLabel(x[i]), column.center(i), bottom + 8, Math.min(52, plotWidth / 2));
  context.fillText(xLabel, (left + right) / 2, bottom + 31, right - left);
  context.textBaseline = 'middle';
  context.textAlign = 'right';
  for (const j of tickIndices(y.length, bottom - top, 22)) context.fillText(tickLabel(y[j]), left - 7, row.center(j), 44);
  context.textAlign = 'left';
  for (const [index, text] of colors.labels.entries()) {
    if (bottom - top < 90 && index % 2) continue;
    context.fillText(text, barX + barWidth + 6, top + index * (bottom - top) / 4, 62);
  }
  context.textBaseline = 'top';
  context.fillText(scale === 'power' ? 'Power (%)' : 'Phase (rad)', barX, bottom + 8, 82);
  if (values.some(value => !Number.isFinite(value))) {
    context.fillStyle = missing;
    context.fillRect(barX, bottom + 31, 10, 10);
    context.fillStyle = '#c8d3e1';
    context.fillText('Undefined', barX + 14, bottom + 29, 68);
  }
  context.translate(left - 60, (top + bottom) / 2);
  context.rotate(-Math.PI / 2);
  context.textAlign = 'center';
  context.fillText(yLabel, 0, 0, bottom - top);
  context.restore();

  const cellAt = (px, py, bounds) => {
    const i = column.pick(px * width / bounds.width);
    const j = row.pick(py * height / bounds.height);
    return i >= 0 && j >= 0 ? { i, j } : null;
  };
  const tooltip = (px, py) => {
    const cell = cellAt(px, py, canvas.getBoundingClientRect());
    return cell && mapCellText(map, cell.i * y.length + cell.j);
  };
  const pick = event => {
    const bounds = canvas.getBoundingClientRect();
    const cell = cellAt(event.clientX - bounds.left, event.clientY - bounds.top, bounds);
    if (cell) onPick(cell.i, cell.j);
  };
  canvas.graphicsTooltipAt = tooltip;
  canvas.addEventListener('click', pick);
  return () => {
    if (canvas.graphicsTooltipAt === tooltip) canvas.graphicsTooltipAt = null;
    canvas.removeEventListener('click', pick);
  };
}
