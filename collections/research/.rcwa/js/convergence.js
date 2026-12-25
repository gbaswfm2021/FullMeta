import { orderLabel, propagationLabel } from './result-explorer.js';

const maxHarmonics = 625;
const harmonics = ([mx, my]) => (2 * mx + 1) * (2 * my + 1);
const validOrder = value => Number.isInteger(value) && Math.abs(value) <= 100;
const validTruncation = value => validOrder(value) && value >= 0;
const number = value => String(Number(value.toPrecision(8)));

function defaultTruncations(setup, vector) {
  if (!validTruncation(setup.fourierOrder) || (vector && !validTruncation(setup.fourierOrderY))) return '';
  const target = [setup.transmittedOrder, vector ? setup.transmittedOrderY : 0];
  const current = [setup.fourierOrder, vector ? setup.fourierOrderY : 0];
  const candidates = [-2, -1, 0, 1, 2].map(delta => current.map((value, i) =>
    i === 1 && !vector ? 0 : Math.min(100, Math.max(Math.abs(target[i]), value + delta))));
  const rows = candidates.filter((row, i) => (!vector || harmonics(row) <= maxHarmonics) &&
    (i === 0 || row.some((value, j) => value !== candidates[i - 1][j])));
  return rows.map(row => vector ? row.join(', ') : String(row[0])).join('\n');
}

export function convergenceView(setup, vector, draft, disabled) {
  const mid = setup.wavelengthStartUm + (setup.wavelengthEndUm - setup.wavelengthStartUm) / 2;
  const fields = {
    wavelengthUm: Number.isFinite(mid) ? number(mid) : '',
    m: String(setup.transmittedOrder ?? ''),
    n: String(setup.transmittedOrderY ?? ''),
    truncations: defaultTruncations(setup, vector),
    tolerance: '0.1',
    autoStop: false,
    ...draft,
  };
  const wavelengthUm = Number(fields.wavelengthUm);
  const tolerancePercentagePoints = Number(fields.tolerance);
  const targetOrder = [fields.m.trim() ? Number(fields.m) : NaN, vector && fields.n.trim() ? Number(fields.n) : vector ? NaN : 0];
  const rows = fields.truncations.split('\n').map(row => row.trim()).filter(Boolean);
  const truncations = rows.map(row => {
    const shape = vector ? /^\d+\s*[, ]\s*\d+$/ : /^\d+$/;
    if (!shape.test(row)) return [];
    const values = row.split(/[,\s]+/).map(Number);
    return vector ? values : [values[0], 0];
  });
  const issue = validate(wavelengthUm, tolerancePercentagePoints, targetOrder, truncations, vector)
    || (fields.autoStop && truncations.length < 3 ? 'Automatic stopping requires at least three truncations.' : '');
  const configuration = issue ? null : { wavelengthUm, targetOrder, truncations, tolerancePercentagePoints, autoStop: fields.autoStop };
  return { fields, vector, disabled, configuration, issue };
}

function validate(wavelength, tolerance, target, truncations, vector) {
  if (!Number.isFinite(wavelength) || wavelength <= 0) return 'Enter a positive wavelength.';
  if (!target.every(validOrder)) return 'Enter an integer target order between −100 and 100.';
  if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 100) return 'Enter a tolerance above 0 and at most 100 percentage points.';
  if (truncations.length < 2 || truncations.length > 16 || truncations.some(row => row.length !== 2 || !row.every(validTruncation))) {
    return vector ? 'Enter 2 to 16 lines with Mₓ, Mᵧ from 0 to 100.' : 'Enter 2 to 16 lines with one M from 0 to 100.';
  }
  if (vector && truncations.some(row => harmonics(row) > maxHarmonics)) return 'A row exceeds the 625-harmonic limit.';
  if (truncations.some(row => row.some((value, i) => value < Math.abs(target[i])))) {
    return 'Every truncation must retain the target diffraction order.';
  }
  if (truncations.some((row, i) => i > 0 &&
    (row.some((value, j) => value < truncations[i - 1][j]) || harmonics(row) === harmonics(truncations[i - 1])))) {
    return 'Increase at least one truncation order per row.';
  }
  return '';
}

export function validConvergence(spectrum) {
  const data = spectrum.convergence;
  if (data === undefined) return true;
  const vector = Number.isInteger(spectrum.transmittedOrderY);
  const order = [spectrum.transmittedOrder, spectrum.transmittedOrderY ?? 0];
  if (!data || !Array.isArray(data.targetOrder) || data.targetOrder.length !== 2
      || !order.every((value, i) => data.targetOrder[i] === value)
      || spectrum.samples.length !== 1 || spectrum.samples[0][0] !== data.wavelengthUm
      || ![data.reflectionState, data.transmissionState].every(state => propagationLabel(state))
      || !Array.isArray(data.cases)) return false;
  const truncations = data.cases.map(row => row?.truncation);
  if (truncations.some(row => !Array.isArray(row) || (!vector && row[1] !== 0))
      || validate(data.wavelengthUm, data.tolerancePercentagePoints, order, truncations, vector)) return false;
  const validMode = mode => mode === null || (mode && Number.isFinite(mode.reflection) && Number.isFinite(mode.transmission));
  return data.cases.every(row => row.harmonics === harmonics(row.truncation)
    && validMode(row.te) && validMode(row.tm) && (row.te || row.tm)
    && Boolean(row.te) === Boolean(data.cases[0].te) && Boolean(row.tm) === Boolean(data.cases[0].tm));
}

export function convergenceResult(spectrum, draft = {}) {
  const data = spectrum?.convergence;
  if (!data) return null;
  const vector = Number.isInteger(spectrum.transmittedOrderY);
  const side = draft.convergenceSide === 'reflection' ? 'reflection' : 'transmission';
  const polarizations = ['te', 'tm'].filter(key => data.cases[0][key]);
  const polarization = polarizations.includes(draft.convergencePolarization) ? draft.convergencePolarization : polarizations[0];
  const state = data[side + 'State'];
  const values = data.cases.map(row => 100 * row[polarization][side]);
  const rows = data.cases.map((row, i) => ({
    truncation: vector ? row.truncation.join(', ') : String(row.truncation[0]),
    harmonics: row.harmonics,
    efficiency: number(values[i]),
    delta: i ? number(Math.abs(values[i] - values[i - 1])) : '—',
  }));
  const status = {
    converged: 'Converged within tolerance',
    unconverged: 'Not converged within the requested truncations',
    insufficient: 'At least three truncations are needed for a verdict',
    noPropagatingOrder: 'No propagating target order',
    nonPassive: 'Power exceeds unity in the last three cases. Increase the order or change factorization',
  }[data.status];
  const assessment = status && [
    status,
    Number.isFinite(data.worstSpanPercentagePoints) ? 'Largest range over the last three cases: ' + number(data.worstSpanPercentagePoints) + ' percentage points' : '',
    data.stoppedEarly ? 'Stopped early' : '',
  ].filter(Boolean).join('. ') + '.';
  const lastDelta = Math.abs(values.at(-1) - values.at(-2));
  const sideLabel = side === 'reflection' ? 'Reflection' : 'Transmission';
  const order = orderLabel(vector ? data.targetOrder.join(',') : data.targetOrder[0]);
  const maxReached = vector ? rows.at(-1).harmonics === maxHarmonics : rows.at(-1).harmonics === 201;
  return {
    assessment, order, vector, wavelengthUm: number(data.wavelengthUm), side, sideLabel, state: propagationLabel(state),
    polarizations, polarization, rows, tolerance: data.tolerancePercentagePoints, maxReached,
    conclusion: state !== 'propagating' ? 'This order carries no normal power. Its zero efficiency cannot assess convergence.'
      : `The last change was ${number(lastDelta)} percentage points (${lastDelta <= data.tolerancePercentagePoints ? 'within' : 'above'} tolerance).`,
    plot: {
      title: `${sideLabel} convergence · order ${order} · ${polarization.toUpperCase()} · ${number(data.wavelengthUm)} µm`,
      series: [{ label: polarization.toUpperCase(), color: '#66b9f4',
        points: rows.map((row, i) => [row.harmonics, values[i]]) }],
      xAxis: { label: 'Retained Fourier harmonics' },
      yAxes: { left: { label: `${sideLabel} efficiency (%)` } },
    },
  };
}
