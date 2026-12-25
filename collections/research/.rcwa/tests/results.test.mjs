import test from 'node:test';
import assert from 'node:assert/strict';
import { resultExplorerView, resultPlot } from '../js/result-explorer.js';
import { drawParameterMap, mapCellText } from '../js/phase-map.js';
import { unitLibraryData, unitLibraryFile } from '../js/unit-library.js';

const reference = {
  incidentIndex: 1, exitIndex: 1, incidentAngleDeg: 0, incidentAzimuthDeg: 0,
  periodXUm: 0.5, periodYUm: 0.5, exitZUm: 1,
};
const complex = degrees => [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
const fields = (s, p) => ({
  transmittedElectricXy: [[complex(p), complex(s)]],
  reflectedElectricXy: [[complex(-p), complex(-s)]],
});
const mode = (power, s, p) => ({
  ...fields(s, p), transmitted: [power], reflected: [0.01],
  transmittance: power + 0.02, reflectance: 0.03, powerBalance: power + 0.05,
});

function grid() {
  const samples = [0.9, 0.89, 0.92, 0.91, 0.95, 0.8].map((power, i) => ({
    te: mode(power, 170 + 15 * i, 40 + i), tm: mode(0.94 - i * 0.01, 20 + i, 70 + i),
    wavelengthUm: 0.81, fieldReference: reference,
    phaseReference: { te: fields(160, 30), tm: fields(5, 10) },
  }));
  const spectrum = {
    transmittedOrder: 0, transmittedOrderY: 0, samples: samples.map(() => [0.81]),
    parameterSweep: { symbol: 'w', unit: 'nm', values: [300, 200], wavelengthUm: 0.81,
      secondAxis: { symbol: 'd', unit: 'nm', values: [100, 150, 200] } },
  };
  const result = { orderPairs: [[0, 0]], samples };
  const view = draft => resultExplorerView(spectrum, result, draft);
  const plot = draft => resultPlot(spectrum, result, view({ ...draft, gridView: 'slice' }).selection);
  return { spectrum, result, view, plot };
}

test('wavelength spectra distinguish total power from selected order and export losses', async () => {
  const { spectrum, result, view, plot } = grid();
  delete spectrum.parameterSweep;
  spectrum.samples.forEach((row, i) => { row[0] = result.samples[i].wavelengthUm = 0.5 + i / 100; });
  const draft = { quantity: 'transmission', polarization: 'te', scope: 'total' };
  assert.equal(view(draft).selection.scope, 'total');
  assert.equal(plot(draft).series[0].points[0][1], 92);
  assert.equal(plot({ ...draft, scope: 'order' }).series[0].points[0][1], 90);
  assert.equal(plot({ ...draft, quantity: 'reflection' }).series[0].points[0][1], 3);
  const { blob } = unitLibraryFile(unitLibraryData(spectrum, result), 'csv');
  const [header, first] = (await blob.text()).split(/\r?\n/);
  const columns = header.replaceAll('"', '').split(',');
  const numbers = first.split(',').map(Number);
  assert.equal(numbers[columns.indexOf('te_totalR')], 0.03);
  assert.ok(Math.abs(numbers[columns.indexOf('te_oneMinusRT')] - 0.05) < 1e-12);
});

test('vector lines use outgoing s and p phases and break at wraps', () => {
  const { plot } = grid();
  const selection = { quantity: 'vectorPhase', horizontal: 'secondParameter', sliceIndex: 0 };
  const angles = series => series.map(({ label, points }) => [label, ...points.map(([, y]) => Math.round(y))]);
  assert.deepEqual(angles(plot(selection).series), [['s', 170], ['s', -175, -160], ['p', 40, 41, 42]]);
  assert.deepEqual(angles(plot({ ...selection, phaseMode: 'relative' }).series),
    [['s', 10, 25, 40], ['p', 10, 11, 12]]);
  assert.deepEqual(angles(plot({ ...selection, phaseSide: 'reflected', phaseMode: 'relative' }).series),
    [['s', -10, -25, -40], ['p', -10, -11, -12]]);
});

test('isolated phase samples get visible markers only when the host requests them', async () => {
  const { drawPlot1d } = await import('../js/result-plot.js');
  const { plot } = grid();
  const data = plot({ quantity: 'vectorPhase', horizontal: 'secondParameter', sliceIndex: 0 });
  const marks = [];
  const context = new Proxy({ arc: (x, y) => marks.push([x, y]) }, {
    get: (target, key) => target[key] ?? (() => {}),
  });
  const canvas = { getBoundingClientRect: () => ({ width: 640, height: 400 }), getContext: () => context };
  const previous = globalThis.window;
  try {
    globalThis.window = { devicePixelRatio: 1 };
    drawPlot1d({ canvas, data });
    assert.equal(marks.length, 0);
    drawPlot1d({ canvas, data, showIsolatedPoints: true });
    assert.equal(marks.length, 1);
    assert.ok(marks[0].every(Number.isFinite));
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('archived vector wavelength runs can use the saved project reference', () => {
  const { spectrum, result } = grid();
  delete spectrum.parameterSweep;
  result.samples.forEach((sample, i) => {
    delete sample.fieldReference;
    sample.wavelengthUm = spectrum.samples[i][0] = 0.8 + i * 0.01;
  });
  const draft = { quantity: 'vectorPhase', phaseMode: 'relative', polarization: 'tm' };
  const legacy = () => reference;
  const { selection } = resultExplorerView(spectrum, result, draft, '', legacy);
  const cut = resultPlot(spectrum, result, selection, legacy);
  assert.deepEqual(cut.series.find(series => series.label === 'p').points.map(([, value]) => Math.round(value)),
    [60, 61, 62, 63, 64, 65]);
  assert.deepEqual(resultPlot(spectrum, result, selection).series, []);
});

test('vector lines respect propagation boundaries, zero amplitudes and missing backgrounds', () => {
  const { plot, result } = grid();
  const selection = { quantity: 'vectorPhase', horizontal: 'secondParameter', sliceIndex: 0 };
  const sample = result.samples[1];
  const direction = { kxOverK0: 2, kyOverK0: 0, kzOverK0: [0, -Math.sqrt(3)], state: 'evanescent' };
  sample.orderDirections = { transmitted: [direction], reflected: [direction] };
  sample.te.transmittedElectricXy[0][0] = [1e-13, 0];
  delete sample.phaseReference;
  const lines = plot(selection).series;
  assert.deepEqual(lines.filter(s => s.label === 's').map(s => s.points.length), [1, 1, 1]);
  assert.deepEqual(lines.filter(s => s.label === 'p').flatMap(s => s.points.map(([x]) => x)), [100, 200]);
  assert.ok(plot({ ...selection, phaseMode: 'relative' }).series.every(s => s.points.every(([x]) => x !== 150)));
});

test('the selected complex field, phase map and line cut agree on a non-square grid', () => {
  const { view, plot } = grid();
  const draft = { quantity: 'vectorPhase', phaseMode: 'relative', polarization: 'tm',
    horizontal: 'secondParameter', sliceIndex: 1, pointIndex: 0 };
  const { selection, vectorPhase, parameterMap } = view(draft);
  assert.equal(selection.component, 'p');
  assert.equal(parameterMap.sampleIndex, 3);
  const phase = vectorPhase.relativePhase.p;
  assert.equal(Math.round(phase), 63);
  assert.ok(Math.abs(parameterMap.values[3] * 180 / Math.PI - phase) < 1e-10);
  assert.deepEqual(plot(draft).series.find(s => s.label === 'p').points[0], [100, phase]);
  assert.equal(view({ ...draft, horizontal: 'parameter', sliceIndex: 0, pointIndex: 1 }).parameterMap.sampleIndex, 3);
});

test('power maps, line cuts and threshold markers use the same order scope', () => {
  const { view, plot } = grid();
  for (const quantity of ['reflection', 'transmission']) {
    for (const scope of ['order', 'total']) {
      const draft = { quantity, scope, markers: 'both', sliceIndex: 2 };
      const { parameterMap: map } = view(draft);
      assert.deepEqual(plot(draft).series[0].points, [[300, map.values[2]], [200, map.values[5]]]);
      if (quantity === 'reflection') {
        assert.equal(map.marked, null);
        assert.equal(map.values[0], scope === 'order' ? 1 : 3);
      } else {
        assert.equal(map.values[0], scope === 'order' ? 90 : 92);
        const counts = view({ quantity: 'highTransmissionCount', scope });
        assert.deepEqual(map.marked, counts.parameterMap.marked);
        const metric = counts.highTransmissionCount.metrics[scope === 'order' ? 0 : 1];
        assert.equal(map.marked.filter(Boolean).length, metric.both);
        assert.equal(map.marked[0], true);
        assert.equal(map.marked[1], scope === 'total');
      }
    }
  }
});

test('single-mode count maps and grazing orders have no spurious threshold hits', () => {
  const { result, view } = grid();
  for (const sample of result.samples) sample.tm = null;
  const cutoff = { state: 'grazing', kxOverK0: 1, kyOverK0: 0, kzOverK0: [0, 0] };
  result.samples[0].orderDirections = { transmitted: [cutoff], reflected: [cutoff] };
  const { parameterMap, highTransmissionCount } = view({ quantity: 'highTransmissionCount' });
  assert.equal(parameterMap.values[0], 0);
  assert.equal(parameterMap.marked[0], false);
  assert.equal(parameterMap.marked.filter(Boolean).length, highTransmissionCount.metrics[0].te);
  assert.equal(highTransmissionCount.metrics[0].both, null);
  assert.equal(view({ quantity: 'transmission', scope: 'total' }).parameterMap.values[0], 92);
});

test('scalar phase maps retain undefined cells and normal wavelength studies stay in line mode', () => {
  const { spectrum, result, view } = grid();
  delete spectrum.transmittedOrderY;
  delete result.orderPairs;
  result.orders = [0];
  result.samples.forEach((sample, index) => {
    sample.te.transmittedAmplitudes = [complex(45)];
    sample.te.transmittedPropagating = [index !== 0];
  });
  const map = view({ quantity: 'phase', markers: 'current' }).parameterMap;
  assert.equal(map.values[0], null);
  assert.equal(map.values[1], Math.PI / 4);
  assert.match(mapCellText(map, 0), /Undefined/);
  delete spectrum.parameterSweep;
  assert.equal(view({ quantity: 'transmission', gridView: 'map' }).parameterMap, null);
  assert.equal(view({ quantity: 'phase' }).selection.map, false);
});

test('canvas selection and hover follow painted cells at fractional pixel ratios and detach cleanly', () => {
  const { view } = grid();
  const map = view({ quantity: 'transmission', markers: 'both' }).parameterMap;
  const bounds = { left: 16, top: 24, width: 590, height: 340 };
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => bounds, ownerDocument: { defaultView: { devicePixelRatio: 1.25 } },
  });
  const cells = [], picks = [];
  const context = new Proxy({ fillRect: (...rect) => cells.push(rect) }, {
    get: (target, key) => target[key] ?? (() => {}),
  });
  const detach = drawParameterMap(canvas, context, map, (i, j) => picks.push([i, j]));
  const click = (x, y) => canvas.dispatchEvent(Object.assign(new Event('click'),
    { clientX: bounds.left + x, clientY: bounds.top + y }));
  const [x, y, w, h] = cells[1];
  assert.ok(x > cells[4][0] && y > cells[3][1]);
  click(0, 0);
  click(x + w / 2, y + h / 2);
  click(x - w / 2, y - h * 1.5);
  assert.match(canvas.graphicsTooltipAt(x + w / 2, y + h / 2), /w \(nm\) = 300 · d \(nm\) = 100 · 90 %/);
  assert.equal(canvas.graphicsTooltipAt(0, 0), null);
  detach();
  click(x + w / 2, y + h / 2);
  assert.deepEqual(picks, [[0, 0], [1, 2]]);
  assert.equal(canvas.graphicsTooltipAt, null);
});
