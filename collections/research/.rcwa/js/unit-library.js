import { vectorPhaseAt } from './vector-phase.js';
import { npzParts } from './npz.js';

const modes = ['te', 'tm'];
const maxJaxCells = 256;
const finite = value => Number.isFinite(value) ? value : null;
const equal = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const geometryName = axis => axis.symbol + ({ um: 'Um', nm: 'Nm', mm: 'Mm', m: 'M', deg: 'Deg' }[axis.unit] || '');

function transmission(sample, mode, order, vector, reference) {
  const data = sample[mode];
  const total = finite(data?.transmittance), selected = finite(data?.transmitted?.[order]);
  const reflection = finite(data?.reflectance);
  const deficit = reflection === null || total === null ? null : 1 - reflection - total;
  const component = mode === 'te' ? 0 : 1;
  if (vector) {
    const coefficients = vectorPhaseAt(sample, mode, 'transmitted', order, [0, 0], reference);
    const field = mode === 'te' ? coefficients?.s : coefficients?.p;
    return { total, selected, reflection, deficit, power: finite(data?.transmittedSp?.[order]?.[component]),
      phase: field?.phase == null ? null : field.phase * Math.PI / 180 };
  }
  const amplitude = data?.transmittedAmplitudes?.[order];
  const valid = data?.transmittedPropagating?.[order] && amplitude && Math.hypot(...amplitude) > 1e-12;
  return { total, selected, reflection, deficit, power: selected, phase: valid ? Math.atan2(amplitude[1], amplitude[0]) : null };
}

export function unitLibraryData(spectrum, result, referenceAt) {
  if (!result?.samples?.length) return null;
  const vector = Array.isArray(result.orderPairs);
  const order = vector ? result.orderPairs.findIndex(([m, n]) => m === 0 && n === 0) : result.orders?.indexOf(0);
  if (order == null || order < 0) return null;
  const axis = spectrum.parameterSweep;
  const axes = axis ? [axis, axis.secondAxis].filter(Boolean) : [];
  const stride = axis?.secondAxis?.values.length ?? axis?.wavelengthsUm?.length ?? 1;
  const rows = result.samples.map((sample, index) => {
    const reference = sample.fieldReference ?? referenceAt?.(index);
    const values = axes.map((entry, dimension) => entry.values[dimension === 0 ? Math.floor(index / stride) : index % stride]);
    return {
      values, wavelengthUm: sample.wavelengthUm,
      periodXUm: finite(reference?.periodXUm), periodYUm: finite(reference?.periodYUm),
      incidenceAngleDeg: finite(reference?.incidentAngleDeg), azimuthDeg: finite(reference?.incidentAzimuthDeg),
      te: transmission(sample, 'te', order, vector, reference),
      tm: transmission(sample, 'tm', order, vector, reference),
    };
  });
  const first = rows[0];
  const jaxIssue = !axis || axis.symbol === 'Incidence angle' || axis.wavelengthsUm
    ? 'JAX JSON requires a fixed-wavelength geometry parameter sweep.'
    : !rows.every(row => equal(row.periodXUm, first.periodXUm) && row.periodXUm > 0
      && (!vector || equal(row.periodYUm, row.periodXUm)))
      ? 'JAX JSON needs a fixed pitch, with equal x and y periods for 2D.'
      : !rows.every(row => equal(row.incidenceAngleDeg, first.incidenceAngleDeg) && equal(row.azimuthDeg, first.azimuthDeg))
        ? 'JAX JSON requires the same incidence angle and azimuth at every cell.'
        : '';
  const metadata = {
    order: vector ? [0, 0] : [0], phaseReference: 'absolute at exit',
    axes: axes.map(({ symbol, unit }) => ({ symbol, unit })),
    sweepShape: axes.length === 2 ? axes.map(entry => entry.values.length)
      : axis?.wavelengthsUm ? [axis.values.length, axis.wavelengthsUm.length] : [rows.length],
    rowOrder: 'first sweep axis varies slowest',
  };
  return { axes, rows, metadata, jaxIssue };
}

export function jaxUnitLibrary(data, polarization) {
  if (data.jaxIssue) throw new Error(data.jaxIssue);
  if (!modes.includes(polarization)) throw new Error('Select TE or TM for JAX JSON.');
  const units = data.rows.flatMap((row, index) => {
    const { power, phase } = row[polarization];
    if (power === null || power <= 0 || power > 1 + 1e-8 || phase === null) return [];
    const entries = data.axes.map((axis, i) => [geometryName(axis), row.values[i]])
      .filter(([name, value]) => /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name) && Number.isFinite(value));
    return [{ id: `cell-${index + 1}`, amplitude: Math.sqrt(Math.min(power, 1)), phaseRad: phase,
      ...(entries.length ? { parameters: Object.fromEntries(entries) } : {}) }];
  });
  if (units.length < 2) throw new Error('JAX JSON needs at least two cells with finite phase and positive co-polar transmission.');
  const selected = units.length <= maxJaxCells ? units : Array.from({ length: maxJaxCells }, (_, i) =>
    units[Math.round(i * (units.length - 1) / (maxJaxCells - 1))]);
  return { format: 'fullmeta-jax-unit-library/1', wavelengthUm: data.rows[0].wavelengthUm,
    pixelPitchUm: data.rows[0].periodXUm, units: selected };
}

function columnsFor(data) {
  const columns = Object.fromEntries(data.axes.map((_, i) => [i === 0 ? 'x' : 'y', data.rows.map(row => row.values[i])]));
  for (const field of ['wavelengthUm', 'periodXUm', 'periodYUm', 'incidenceAngleDeg', 'azimuthDeg']) {
    columns[field] = data.rows.map(row => row[field]);
  }
  for (const mode of modes) {
    for (const [name, field] of [['phaseRad', 'phase'], ['copolarT', 'power'], ['orderT', 'selected'], ['totalT', 'total']]) {
      columns[`${mode}_${name}`] = data.rows.map(row => row[mode][field]);
    }
  }
  for (const mode of modes) {
    columns[`${mode}_totalR`] = data.rows.map(row => row[mode].reflection);
    columns[`${mode}_oneMinusRT`] = data.rows.map(row => row[mode].deficit);
  }
  return columns;
}

export function unitLibraryFile(data, format, polarization) {
  if (format === 'json') {
    const library = jaxUnitLibrary(data, polarization);
    return { blob: new Blob([JSON.stringify(library, null, 2) + '\n'], { type: 'application/json' }),
      count: library.units.length };
  }
  const columns = columnsFor(data);
  if (format === 'npz') {
    const metadata = new TextEncoder().encode(JSON.stringify(data.metadata));
    return { blob: new Blob(npzParts({ ...columns, metadata }), { type: 'application/zip' }), count: data.rows.length };
  }
  if (format !== 'csv') throw new Error('Choose CSV, NPZ or JAX JSON.');
  const keys = Object.keys(columns);
  const csvField = value => `"${value.replaceAll('"', '""')}"`;
  const header = keys.map((key, i) => {
    const axis = data.axes[i];
    return csvField(axis ? `${axis.symbol} [${axis.unit}]` : key);
  }).join(',');
  const csv = [header, ...data.rows.map((_, i) => keys.map(key => columns[key][i] ?? '').join(','))].join('\r\n');
  return { blob: new Blob([csv + '\r\n'], { type: 'text/csv;charset=utf-8' }), count: data.rows.length };
}
