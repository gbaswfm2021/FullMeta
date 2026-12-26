import test from 'node:test';
import assert from 'node:assert/strict';
import { convergenceView, convergenceResult, validConvergence } from '../js/convergence.js';

const setup = {
  fourierOrder: 10, fourierOrderY: 10, transmittedOrder: 0, transmittedOrderY: 0,
  wavelengthStartUm: 0.74, wavelengthEndUm: 0.76,
};
test('convergence settings respect 625 harmonics and automatic window size', () => {
  const check = draft => convergenceView(setup, true, draft, false);
  const { configuration } = check({ autoStop: true });
  assert.equal(configuration.autoStop, true);
  assert.equal(configuration.wavelengthUm, 0.75);
  assert.deepEqual(configuration.truncations.at(-1), [12, 12]);
  assert.match(check({ truncations: '12,12\n13,13' }).issue, /625/);
  assert.match(check({ autoStop: true, truncations: '8,8\n9,9' }).issue, /three/);
  assert.equal(check({ truncations: '8,8\n9,9' }).issue, '');
  assert.equal(check({ truncations: Array.from({length: 13}, (_,i) => [i,i].join(',')).join('\n') }).issue, '');
});
test('a stable selected curve cannot override an unconverged joint verdict', () => {
  const spectrum = { samples: [[0.75]], transmittedOrder: 0, transmittedOrderY: 0, convergence: {
    wavelengthUm: 0.75, targetOrder: [0,0], reflectionState: 'propagating', transmissionState: 'propagating',
    tolerancePercentagePoints: 0.1, status: 'unconverged', worstSpanPercentagePoints: 2,
    cases: [10,11,12].map(m => ({ truncation: [m,m], harmonics: (2*m+1)**2,
      te: { transmission: 0.8, reflection: 0.1 }, tm: { transmission: m/100, reflection: 0.5 } })),
  }};
  assert.ok(validConvergence(spectrum));
  const view = convergenceResult(spectrum);
  assert.ok(view.maxReached);
  assert.match(view.assessment, /Not converged.*2 percentage points/);
  delete spectrum.convergence.status;
  assert.ok(validConvergence(spectrum));
  assert.equal(convergenceResult(spectrum).assessment, undefined);
});
