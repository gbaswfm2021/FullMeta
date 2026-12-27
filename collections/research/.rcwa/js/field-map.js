import { setCanvasFont } from './canvas-font.js';

const number = value => String(Number(value.toPrecision(8)));
/** An absorbed fraction in percent; rounding noise of a lossless layer reads as zero. */
export const absorbedPercent = value => Math.abs(value) < 1e-10 ? '0' : String(Number((100 * value).toPrecision(6)));
const maxPoints = 160000;
const largest = values => values.reduce((a, b) => (b > a ? b : a), -Infinity);
const integer = text => /^\s*\d+\s*$/.test(text) ? Number(text) : NaN;

/** Study → Field map: an x-z monitor over one period at a single wavelength (at y in a 2D cell). */
export function fieldMapView(setup, vector, draft, disabled) {
  const mid = setup.wavelengthStartUm + (setup.wavelengthEndUm - setup.wavelengthStartUm) / 2;
  const depth = Array.isArray(setup.layers)
    ? setup.layers.reduce((total, layer) => total + Number(layer?.thicknessUm), 0) : NaN;
  const margin = Number.isFinite(mid) ? mid / 2 : 0.25;
  const fields = {
    wavelengthUm: Number.isFinite(mid) ? number(mid) : '',
    xPoints: '101',
    zPoints: '201',
    zStartUm: number(-margin),
    zEndUm: Number.isFinite(depth) ? number(depth + margin) : '',
    yUm: '0',
    ...draft,
  };
  const configuration = {
    wavelengthUm: Number(fields.wavelengthUm),
    xPoints: integer(fields.xPoints),
    zPoints: integer(fields.zPoints),
    zStartUm: Number(fields.zStartUm),
    zEndUm: Number(fields.zEndUm),
    ...(vector ? { yUm: Number(fields.yUm) } : {}),
  };
  const issue = validate(configuration, fields);
  return { fields, vector, disabled, configuration: issue ? null : configuration, issue };
}

function validate({ wavelengthUm, xPoints, zPoints, zStartUm, zEndUm, yUm }, fields) {
  if (!fields.wavelengthUm.trim() || !Number.isFinite(wavelengthUm) || wavelengthUm <= 0) return 'Enter a positive wavelength.';
  if (!(xPoints >= 2 && xPoints <= 401) || !(zPoints >= 2 && zPoints <= 801)) return 'Use 2 to 401 x points and 2 to 801 z points.';
  if (xPoints * zPoints > maxPoints) return `Use at most ${maxPoints} monitor points in all.`;
  if (!fields.zStartUm.trim() || !fields.zEndUm.trim() || !Number.isFinite(zStartUm) || !Number.isFinite(zEndUm)
      || zStartUm >= zEndUm) return 'Enter a z range with start below end.';
  if (yUm !== undefined && (!fields.yUm.trim() || !Number.isFinite(yUm))) return 'Enter the y position of the monitor plane.';
  return '';
}

const finiteArray = (values, length) => Array.isArray(values) && values.length === length && values.every(Number.isFinite);

/** The field map of a completed field-map run (result.json), or null. */
export function fieldMapResult(result, draft = {}) {
  const map = result?.fieldMap;
  const nx = map?.xUm?.length, nz = map?.zUm?.length;
  if (!map || !finiteArray(map.xUm, nx) || !finiteArray(map.zUm, nz) || !Array.isArray(map.interfacesUm)) return null;
  const polarizations = ['te', 'tm'].filter(key => map[key] && finiteArray(map[key].intensity, nx * nz));
  if (!polarizations.length) return null;
  const polarization = polarizations.includes(draft.fieldPolarization) ? draft.fieldPolarization : polarizations[0];
  const grid = map[polarization];
  const components = (grid.components || []).filter(c => finiteArray(c.real, nx * nz) && finiteArray(c.imag, nx * nz));
  const quantities = [{ key: 'intensity', label: '|E|² / |E₀|²' },
    ...components.flatMap(c => [{ key: `${c.name}:re`, label: `Re ${c.name}` }, { key: `${c.name}:abs`, label: `|${c.name}|` }])];
  const quantity = quantities.some(q => q.key === draft.fieldQuantity) ? draft.fieldQuantity : 'intensity';
  const [name, part] = quantity.split(':');
  const component = components.find(c => c.name === name);
  const values = quantity === 'intensity' ? grid.intensity
    : part === 're' ? component.real : component.real.map((re, i) => Math.hypot(re, component.imag[i]));
  const label = quantities.find(q => q.key === quantity).label;
  const peak = largest(grid.intensity);
  const sample = result.samples?.[0];
  const names = result.absorptionLayers || [];
  const absorption = sample?.[polarization]?.layerAbsorption;
  const rows = Array.isArray(absorption) && absorption.length === names.length
    ? names.map((layer, i) => ({ layer, percent: absorbedPercent(absorption[i]) })) : [];
  const where = map.yUm === undefined ? '' : ` · y = ${number(map.yUm)} µm`;
  return {
    polarizations, polarization, quantities, quantity, rows,
    summary: `λ = ${number(map.wavelengthUm)} µm${where} · ${nx} × ${nz} points · peak |E|²/|E₀|² = ${number(peak)}`,
    plot: {
      title: `${label} · ${polarization.toUpperCase()} · λ = ${number(map.wavelengthUm)} µm${where}`,
      x: map.xUm, z: map.zUm, values, interfaces: map.interfacesUm, label, diverging: part === 're',
    },
  };
}

const magma = [[0, 0, 4], [59, 15, 112], [140, 41, 129], [222, 73, 104], [254, 159, 109], [252, 253, 191]];
const balance = [[33, 102, 172], [146, 197, 222], [247, 247, 247], [244, 165, 130], [178, 24, 43]];
function colorAt(stops, fraction) {
  const t = Math.max(0, Math.min(1, fraction)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(t));
  const f = t - i;
  return stops[i].map((value, c) => Math.round(value + f * (stops[i + 1][c] - value)));
}
const tickLabel = value => String(Number(value.toPrecision(4)));
/** Round tick values (1, 2 or 5 times a power of ten) covering [low, high]. */
function ticks(low, high) {
  const rough = (high - low) / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map(f => f * power).find(value => value >= rough) ?? 10 * power;
  const values = [];
  for (let value = Math.ceil(low / step - 1e-9) * step; value <= high + 1e-9 * step; value += step) {
    values.push(Math.abs(value) < 1e-12 * step ? 0 : value);
  }
  return values;
}

/** Draws a field map: x across, z down (into the stack), with dashed lines at the layer boundaries. */
export function drawFieldMap(canvas, context, { x, z, values, interfaces, label, diverging }) {
  const { width, height } = canvas.getBoundingClientRect();
  const ratio = canvas.ownerDocument.defaultView?.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  if (!context) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.fillStyle = '#0c141e';
  context.fillRect(0, 0, width, height);
  const spanX = x.at(-1) - x[0], spanZ = z.at(-1) - z[0];
  const top = 18, bottom = height - 54, availableWidth = width - 200;
  if (availableWidth < 40 || bottom - top < 40) return;
  // Keep the physical aspect ratio within a factor of two; past that, stretch.
  let scaleX = availableWidth / spanX, scaleZ = (bottom - top) / spanZ;
  const scale = Math.min(scaleX, scaleZ);
  scaleX = Math.min(scaleX, 2 * scale);
  scaleZ = Math.min(scaleZ, 2 * scale);
  const plotWidth = spanX * scaleX, plotHeight = spanZ * scaleZ;
  const left = Math.max(70, (width - plotWidth - 120) / 2), right = left + plotWidth, lower = top + plotHeight;
  const finite = values.filter(Number.isFinite);
  let low = diverging ? -largest(finite.map(Math.abs)) : 0;
  let high = diverging ? -low : largest(finite);
  if (!(high > low)) { low = diverging ? -1 : 0; high = 1; }
  const stops = diverging ? balance : magma;
  const image = canvas.ownerDocument.createElement('canvas');
  image.width = x.length;
  image.height = z.length;
  const pixels = image.getContext('2d');
  const data = pixels.createImageData(x.length, z.length);
  values.forEach((value, i) => {
    const [r, g, b] = colorAt(stops, (value - low) / (high - low));
    data.data.set([r, g, b, 255], 4 * i);
  });
  pixels.putImageData(data, 0, 0);
  context.save();
  context.imageSmoothingEnabled = true;
  context.drawImage(image, left, top, plotWidth, plotHeight);
  context.setLineDash([5, 4]);
  context.strokeStyle = 'rgba(200, 211, 225, 0.75)';
  for (const depth of interfaces) {
    if (depth < z[0] || depth > z.at(-1)) continue;
    const y = top + (depth - z[0]) * scaleZ;
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
  }
  context.setLineDash([]);
  context.strokeStyle = '#a9b6c8';
  context.strokeRect(left, top, plotWidth, plotHeight);
  const barX = right + 24, barWidth = 14;
  for (let i = 0; i < plotHeight; i++) {
    const [r, g, b] = colorAt(stops, 1 - i / Math.max(1, plotHeight - 1));
    context.fillStyle = `rgb(${r} ${g} ${b})`;
    context.fillRect(barX, top + i, barWidth, 1);
  }
  context.fillStyle = '#c8d3e1';
  setCanvasFont(context, '12px system-ui');
  context.textAlign = 'center';
  context.textBaseline = 'top';
  for (const value of ticks(x[0], x.at(-1))) context.fillText(tickLabel(value), left + (value - x[0]) * scaleX, lower + 6);
  context.fillText('x (µm)', (left + right) / 2, lower + 26);
  context.textAlign = 'right';
  context.textBaseline = 'middle';
  for (const value of ticks(z[0], z.at(-1))) context.fillText(tickLabel(value), left - 6, top + (value - z[0]) * scaleZ);
  context.textAlign = 'left';
  context.fillText(tickLabel(high), barX + barWidth + 5, top);
  context.fillText(tickLabel((low + high) / 2), barX + barWidth + 5, top + plotHeight / 2);
  context.fillText(tickLabel(low), barX + barWidth + 5, lower);
  context.textBaseline = 'top';
  context.fillText(label, barX - 10, lower + 26);
  context.translate(left - 50, top + plotHeight / 2);
  context.rotate(-Math.PI / 2);
  context.textAlign = 'center';
  context.fillText('z (µm), into the stack', 0, 0);
  context.restore();
}
