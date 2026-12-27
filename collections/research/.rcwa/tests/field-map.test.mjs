import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldMapResult, fieldMapView } from '../js/field-map.js';
import { resultExplorerView, resultPlot } from '../js/result-explorer.js';

const setup = { wavelengthStartUm: 0.5, wavelengthEndUm: 0.7, layers: [{ thicknessUm: 0.3 }, { thicknessUm: 0.05 }] };

test('field map settings default to the stack and reject invalid planes', () => {
  const view = (draft, vector = false) => fieldMapView(setup, vector, draft, false);
  assert.deepEqual(view({}).configuration, { wavelengthUm: 0.6, xPoints: 101, zPoints: 201, zStartUm: -0.3, zEndUm: 0.65 });
  assert.equal(view({ yUm: '0.1' }, true).configuration.yUm, 0.1);
  for (const draft of [{ wavelengthUm: '' }, { xPoints: '1' }, { xPoints: '401', zPoints: '801' },
    { zStartUm: '1' }, { zEndUm: '' }]) {
    const { configuration, issue } = view(draft);
    assert.equal(configuration, null);
    assert.ok(issue);
  }
  assert.ok(view({ yUm: '' }, true).issue);
});

const grid = scale => ({ intensity: [1, 2, 3, 4].map(v => v * scale),
  components: [{ name: 'Ey', real: [3, 0, -3, 0], imag: [4, 0, 4, 1] }] });
const result = () => ({
  absorptionLayers: ['Grating', 'Film'],
  samples: [{ wavelengthUm: 0.6, te: { layerAbsorption: [-(2 ** -50), 0.25], reflectance: 0.35, transmittance: 0.4, powerBalance: 0.75,
    reflected: [0.35], transmitted: [0.4] } }],
  orders: [0],
  fieldMap: { wavelengthUm: 0.6, xUm: [-0.1, 0.1], zUm: [0, 0.1], interfacesUm: [0, 0.3, 0.35], te: grid(1), tm: null },
});

test('field map results offer only solved polarizations and derive component magnitudes', () => {
  const view = fieldMapResult(result(), { fieldPolarization: 'tm', fieldQuantity: 'Ey:abs' });
  assert.deepEqual(view.polarizations, ['te']);
  assert.deepEqual(view.plot.values, [5, 0, 5, 1]);
  assert.deepEqual(view.rows, [{ layer: 'Grating', percent: '0' }, { layer: 'Film', percent: '25' }]);
  assert.deepEqual(fieldMapResult(result(), { fieldQuantity: 'Ey:re' }).plot.values, [3, 0, -3, 0]);
  assert.equal(fieldMapResult(result(), { fieldQuantity: 'Ez:re' }).quantity, 'intensity');
  const broken = result();
  broken.fieldMap.te.intensity.pop();
  assert.equal(fieldMapResult(broken), null);
  assert.equal(fieldMapResult({ samples: [] }), null);
});

test('absorption per layer is plotted by name and older results ask for a new run', () => {
  const data = result();
  const spectrum = { transmittedOrder: 0, samples: [[0.6, 0.4, null, null]] };
  const view = resultExplorerView(spectrum, data, { quantity: 'absorption' });
  assert.deepEqual(view.absorption.rows.map(row => [row.layer, Number(row.percent)]), [['Grating', 0], ['Film', 25]]);
  assert.equal(Number(view.absorption.total), 25);
  const plot = resultPlot(spectrum, data, view.selection);
  assert.deepEqual(plot.series.map(({ label, points }) => [label, points]), [['Grating', [[0.6, -100 * 2 ** -50]]], ['Film', [[0.6, 25]]]]);
  delete data.absorptionLayers;
  assert.deepEqual(resultPlot(spectrum, data, view.selection).series, []);
  assert.match(resultExplorerView(spectrum, data, { quantity: 'absorption' }).note, /Run Study/);
});

test('every result page opens before the first study has run', () => {
  for (const quantity of ['transmission', 'reflection', 'angle', 'phase', 'balance', 'absorption']) {
    const view = resultExplorerView(undefined, undefined, { quantity });
    assert.equal(view.available, false);
    assert.equal(view.hasResult, false);
  }
});
