import { setCanvasFont } from './canvas-font.js';

const phaseColor = phase => `hsl(${360 * (phase + Math.PI) / (2 * Math.PI)} 83% 58%)`;
const unwrapColor = (phase, minimum, maximum) => {
  const fraction = maximum > minimum ? (phase - minimum) / (maximum - minimum) : 0.5;
  return `hsl(${240 * (1 - Math.max(0, Math.min(1, fraction)))} 82% 55%)`;
};
const tickLabel = value => String(Number(value.toPrecision(5)));
function tickIndices(count) {
  const ticks = Math.min(count, 5);
  return Array.from({ length: ticks }, (_, i) => Math.round(i * (count - 1) / (ticks - 1)));
}

export function drawParameterPhaseMap(canvas, context, { x, y, xLabel, yLabel, phases, unwrapped = false }) {
  const { width, height } = canvas.getBoundingClientRect();
  const top = 18, bottom = height - 60;
  const plotWidth = Math.min(width - 181, 1.65 * (bottom - top));
  if (!context || plotWidth < 30 || bottom - top < 35) return;
  const left = Math.max(76, (width - plotWidth - 29) / 2);
  const right = left + plotWidth;
  const ratio = canvas.ownerDocument.defaultView?.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const cellWidth = (right - left) / x.length;
  const cellHeight = (bottom - top) / y.length;
  const column = i => x[0] < x.at(-1) ? i : x.length - 1 - i;
  const row = i => y[0] < y.at(-1) ? y.length - 1 - i : i;
  const finitePhases = phases.filter(Number.isFinite);
  let phaseMinimum = finitePhases.length ? Math.min(...finitePhases) : -Math.PI;
  let phaseMaximum = finitePhases.length ? Math.max(...finitePhases) : Math.PI;
  if (phaseMinimum === phaseMaximum) { phaseMinimum -= 0.5; phaseMaximum += 0.5; }
  const color = phase => Number.isFinite(phase)
    ? unwrapped ? unwrapColor(phase, phaseMinimum, phaseMaximum) : phaseColor(phase)
    : '#626a76';
  context.save();
  context.fillStyle = '#0c141e';
  context.fillRect(0, 0, width, height);
  for (const [i] of x.entries()) {
    for (const [j] of y.entries()) {
      const phase = phases[i * y.length + j];
      context.fillStyle = color(phase);
      const x1 = Math.round(left + column(i) * cellWidth), y1 = Math.round(top + row(j) * cellHeight);
      context.fillRect(x1, y1, Math.round(left + (column(i) + 1) * cellWidth) - x1,
        Math.round(top + (row(j) + 1) * cellHeight) - y1);
    }
  }
  context.strokeStyle = '#a9b6c8';
  context.strokeRect(left, top, right - left, bottom - top);
  const barX = right + 22, barWidth = 15;
  for (let i = top; i < bottom; i++) {
    const fraction = (i - top) / (bottom - top - 1);
    context.fillStyle = unwrapped
      ? unwrapColor(phaseMaximum - fraction * (phaseMaximum - phaseMinimum), phaseMinimum, phaseMaximum)
      : phaseColor(Math.PI * (1 - 2 * fraction));
    context.fillRect(barX, i, barWidth, 1);
  }
  context.fillStyle = '#c8d3e1';
  setCanvasFont(context, '12px system-ui');
  context.textAlign = 'center';
  context.textBaseline = 'top';
  for (const i of tickIndices(x.length)) context.fillText(tickLabel(x[i]), left + (column(i) + 0.5) * cellWidth, bottom + 8);
  context.fillText(xLabel, (left + right) / 2, bottom + 31, right - left);
  context.textBaseline = 'middle';
  context.textAlign = 'right';
  for (const j of tickIndices(y.length)) context.fillText(tickLabel(y[j]), left - 7, top + (row(j) + 0.5) * cellHeight);
  context.textAlign = 'left';
  const colorTicks = unwrapped ? [[0, phaseMaximum.toPrecision(4)], [0.5, ((phaseMaximum + phaseMinimum) / 2).toPrecision(4)], [1, phaseMinimum.toPrecision(4)]] : [[0, 'π'], [0.25, 'π/2'], [0.5, '0'], [0.75, '−π/2'], [1, '−π']];
  for (const [fraction, text] of colorTicks) {
    context.fillText(text, barX + barWidth + 6, top + fraction * (bottom - top));
  }
  context.textBaseline = 'top';
  context.fillText(unwrapped ? 'Unwrapped phase (rad)' : 'Phase (rad)', barX, bottom + 8);
  context.fillStyle = '#626a76';
  context.fillRect(barX, bottom + 31, 10, 10);
  context.fillStyle = '#c8d3e1';
  context.fillText('Undefined', barX + 14, bottom + 29);
  context.translate(left - 60, (top + bottom) / 2);
  context.rotate(-Math.PI / 2);
  context.textAlign = 'center';
  context.fillText(yLabel, 0, 0, bottom - top);
  context.restore();
}
