import { directionState, validFieldReference, vectorPhaseAt } from './vector-phase.js';
import { absorbedPercent } from './field-map.js';

const modes = [
  { key: 'te', label: 'TE', color: '#f07876' },
  { key: 'tm', label: 'TM', color: '#66b9f4', style: 'dashed' },
];
const quantities = {
  transmission: 'Transmission (%)',
  reflection: 'Reflection (%)',
  angle: 'Diffraction angle (°)',
  phase: 'Transmission phase (°)',
  vectorPhase: 'Phase (°)',
  jonesMatrix: 'Jones matrix',
  highTransmissionCount: 'Cells with T ≥ 90%',
  balance: '100 × (1 − R − T)',
  absorption: 'Absorption (%)',
};
const layerColors = ['#f07876', '#66b9f4', '#d6aa66', '#8fd18a', '#c79bf2', '#f2a65a', '#5fd3c6', '#e889c0'];
const phaseFloor = 1e-12;
const transmissionThreshold = 0.9;
const wavelengthLabel = 'Wavelength (µm)';
const parameterLabel = axis => axis.unit === '1' ? axis.symbol : `${axis.symbol} (${axis.unit})`;
const sameValues = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b)
  && a.length === b.length && a.every((value, i) => value === b[i]));
const vectorSpectrum = spectrum => Number.isInteger(spectrum?.transmittedOrderY);
export const studyOrder = spectrum => vectorSpectrum(spectrum)
  ? [spectrum.transmittedOrder, spectrum.transmittedOrderY].join(',') : spectrum?.transmittedOrder;
export const orderLabel = order => typeof order === 'string' ? `(${order})` : String(order);
const orderText = order => `${typeof order === 'string' ? '(m, n)' : 'm'} = ${orderLabel(order)}`;
const resultOrders = result => result?.orderPairs?.map(pair => pair.join(',')) ?? result?.orders;
const propagationLabels = {
  propagating: 'Propagating',
  grazing: 'Grazing cutoff',
  evanescent: 'Evanescent',
};
export const propagationLabel = state => Object.hasOwn(propagationLabels, state) ? propagationLabels[state] : '';

const close = (a, b, tolerance = 1e-10) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));

export function polarizationSymmetryCheck(spectrum, result, model, selectedOrder) {
  const axis = spectrum?.parameterSweep;
  if (!vectorSpectrum(spectrum) || !axis?.secondAxis) return null;
  const fail = reason => ({ eligible: false, reason });
  const geometry = model?.customGeometry;
  const layers = geometry?.layers;
  const expression = value => value?.expression?.replace(/\s+/g, '');
  const periodX = expression(geometry?.periodUm), periodY = expression(geometry?.periodYUm);
  if (!axis.symbol || !axis.secondAxis.symbol || axis.symbol === axis.secondAxis.symbol) {
    return fail('Choose two different dimension parameters for the horizontal and vertical axes.');
  }
  if (!Array.isArray(layers) || !layers.some(layer => layer.type === 'rectangular2d')
      || layers.some(layer => layer.type !== 'uniform' && (layer.type !== 'rectangular2d'
        || expression(layer.fillX) !== `${axis.symbol}/${periodX}`
        || expression(layer.fillY) !== `${axis.secondAxis.symbol}/${periodY}`))) {
    return fail('The model must use isotropic rectangular2d layers with the scanned dimensions assigned to x/y fill fractions.');
  }
  if (axis.unit !== axis.secondAxis.unit || !sameValues(axis.values, axis.secondAxis.values)) {
    return fail('The wx and wy sweep values must be the same so each point has a swapped counterpart.');
  }
  if (!result?.samples || result.samples.length !== axis.values.length ** 2) return fail('Run the full wx/wy sweep first.');
  const orders = result.orderPairs || [];
  const orderSet = new Set(orders.map(([m, n]) => `${m},${n}`));
  if (orders.some(([m, n]) => !orderSet.has(`${n},${m}`))) {
    return fail('Use equal x/y Fourier truncation orders so the retained harmonics are rotation symmetric.');
  }
  const pair = typeof selectedOrder === 'string' ? selectedOrder.split(',').map(Number) : [0, 0];
  if (pair.length !== 2 || !pair.every(Number.isInteger)) return fail('Select a valid vector diffraction order.');
  const orderIndex = orders.findIndex(([m, n]) => m === pair[0] && n === pair[1]);
  const swappedOrderIndex = orders.findIndex(([m, n]) => m === pair[1] && n === pair[0]);
  if (orderIndex < 0 || swappedOrderIndex < 0) return fail('The selected order and its swapped (n, m) order must be retained.');
  const refs = result.samples.map(sample => sample.fieldReference);
  if (refs.some(reference => !reference)) return fail('Run Study again to save the incident and exit reference planes.');
  if (refs.some(reference => !close(reference.periodXUm, reference.periodYUm))) {
    return fail('A square lattice (periodX = periodY) is required for 90° rotational symmetry.');
  }
  if (refs.some(reference => !close(reference.incidentAngleDeg, 0))) {
    return fail('Normal incidence is required for this TE/TM polarization exchange check.');
  }
  if (refs.some(reference => Math.abs(wrapDegrees(reference.incidentAzimuthDeg)) > 1e-8)) {
    return fail('Set the azimuth to 0° so TM and TE correspond to horizontal and vertical fields.');
  }
  if (result.samples.some(sample => !sample.te || !sample.tm)) return fail('Run both TE and TM polarizations.');
  let maxTransmissionDifference = 0, maxPhaseDifferenceDeg = 0, maxFieldMismatchPercent = 0, phaseComparisons = 0;
  const count = axis.values.length;
  for (let i = 0; i < count; i++) for (let j = 0; j < count; j++) {
    const direct = result.samples[i * count + j];
    const swapped = result.samples[j * count + i];
    const teT = direct.te.transmitted[orderIndex], tmT = swapped.tm.transmitted[swappedOrderIndex];
    if (!Number.isFinite(teT) || !Number.isFinite(tmT)) return fail('The selected order is missing finite TE/TM efficiency data.');
    maxTransmissionDifference = Math.max(maxTransmissionDifference, Math.abs(teT - tmT));
    const teField = direct.te.transmittedElectricXy?.[orderIndex];
    const tmField = swapped.tm.transmittedElectricXy?.[swappedOrderIndex];
    if (!teField || !tmField) return fail('The selected order is missing complex transmitted field components.');
    const fieldScale = Math.max(
      Math.hypot(Math.hypot(...teField[0]), Math.hypot(...teField[1])),
      Math.hypot(Math.hypot(...tmField[0]), Math.hypot(...tmField[1])),
      phaseFloor,
    );
    for (const [a, b] of [[teField[0], tmField[1]], [teField[1], tmField[0]]]) {
      const ma = Math.hypot(...a), mb = Math.hypot(...b);
      maxFieldMismatchPercent = Math.max(maxFieldMismatchPercent, 100 * Math.hypot(a[0] - b[0], a[1] - b[1]) / fieldScale);
      if (ma > phaseFloor && mb > phaseFloor) {
        const delta = Math.atan2(a[1] * b[0] - a[0] * b[1], a[0] * b[0] + a[1] * b[1]) * 180 / Math.PI;
        maxPhaseDifferenceDeg = Math.max(maxPhaseDifferenceDeg, Math.abs(wrapDegrees(delta)));
        phaseComparisons++;
      }
    }
  }
  if (!phaseComparisons) return fail('The selected order has no nonzero field components for a phase comparison.');
  const transmissionTolerance = 1e-6;
  const fieldTolerancePercent = 1e-4;
  const phaseToleranceDeg = 1e-3;
  return {
    eligible: true,
    passed: maxTransmissionDifference <= transmissionTolerance && maxFieldMismatchPercent <= fieldTolerancePercent
      && maxPhaseDifferenceDeg <= phaseToleranceDeg,
    maxTransmissionDifferencePercent: 100 * maxTransmissionDifference,
    maxFieldMismatchPercent,
    maxPhaseDifferenceDeg,
    transmissionTolerancePercent: 100 * transmissionTolerance,
    fieldTolerancePercent,
    phaseToleranceDeg,
    comparison: `TE (vertical field) at (${axis.symbol}, ${axis.secondAxis.symbol}), order (${pair.join(', ')}) ↔ TM (horizontal field) at (${axis.secondAxis.symbol}, ${axis.symbol}), order (${pair[1]}, ${pair[0]})`,
  };
}

function outgoingAngle(direction) {
  return directionState(direction) === 'grazing' ? 90 : direction?.polarAngleDeg;
}

function orderEfficiency(sample, polarization, side, index) {
  const value = sample?.[polarization]?.[side]?.[index];
  return value !== undefined && directionState(sample?.orderDirections?.[side]?.[index]) === 'grazing' ? 0 : value;
}

function efficiency(sample, polarization, side, index, scope) {
  if (scope === 'total') return sample?.[polarization]?.[side === 'reflected' ? 'reflectance' : 'transmittance'];
  return orderEfficiency(sample, polarization, side, index);
}

function highTransmission(value) {
  return Number.isFinite(value) && value >= transmissionThreshold;
}

function jonesMatrixAt(result, sampleIndex, orderIndex, referenceAt) {
  const sample = result?.samples?.[sampleIndex];
  const pair = result?.orderPairs?.[orderIndex];
  if (!sample?.te || !sample?.tm || !pair) return null;
  const coefficient = polarization => vectorPhaseAt(sample, polarization, 'transmitted', orderIndex, pair,
    sample.fieldReference ? undefined : referenceAt?.(sampleIndex));
  const te = coefficient('te'), tm = coefficient('tm');
  if (!te || !tm) return null;
  const direction = sample.orderDirections?.transmitted?.[orderIndex];
  const zUm = te.zUm;
  return {
    order: pair,
    state: propagationLabel(directionState(direction)),
    reference: `Exit plane (z = ${displayNumber(zUm)} µm)`,
    rows: [
      { output: 's', te: te.s, tm: tm.s },
      { output: 'p', te: te.p, tm: tm.p },
    ],
  };
}

function transmissionThresholdCount(result, orderIndex, order) {
  if (orderIndex < 0 || !Array.isArray(result?.samples)) return null;
  const modes = ['te', 'tm'].filter(key => result.samples.some(sample => sample?.[key]));
  if (!modes.length) return null;
  const qualifies = (sample, key, metric) => highTransmission(efficiency(sample, key, 'transmitted', orderIndex, metric));
  const metrics = [
    { key: 'order', label: `Selected order ${orderLabel(order)}` },
    { key: 'total', label: 'Total transmission (all orders)' },
  ].map(metric => ({
    label: metric.label,
    te: modes.includes('te') ? result.samples.filter(sample => qualifies(sample, 'te', metric.key)).length : null,
    tm: modes.includes('tm') ? result.samples.filter(sample => qualifies(sample, 'tm', metric.key)).length : null,
    both: modes.length === 2
      ? result.samples.filter(sample => qualifies(sample, 'te', metric.key) && qualifies(sample, 'tm', metric.key)).length : null,
  }));
  return { thresholdPercent: 100 * transmissionThreshold, total: result.samples.length, metrics, order };
}

function validAxis(axis) {
  if (!axis || typeof axis.symbol !== 'string' || !axis.symbol || typeof axis.unit !== 'string'
      || !Array.isArray(axis.values) || axis.values.length < 2 || !axis.values.every(Number.isFinite)) return false;
  const ascending = axis.values.at(-1) > axis.values[0];
  return axis.values.every((value, i) => i === 0 || (ascending ? value > axis.values[i - 1] : value < axis.values[i - 1]));
}

export function validParameterAxis(spectrum) {
  const axis = spectrum.parameterSweep;
  if (axis === undefined) return true;
  if (!validAxis(axis)) return false;
  const second = axis.secondAxis;
  const wavelengths = axis.wavelengthsUm;
  if (second !== undefined && (!validAxis(second) || second.symbol === axis.symbol || wavelengths !== undefined)) return false;
  if (wavelengths === undefined) {
    return Number.isFinite(axis.wavelengthUm) && axis.wavelengthUm > 0
      && axis.values.length * (second?.values.length ?? 1) === spectrum.samples.length
      && spectrum.samples.every(row => row[0] === axis.wavelengthUm);
  }
  return axis.wavelengthUm === undefined && Array.isArray(wavelengths) && wavelengths.length > 1
    && wavelengths.every((value, i) => Number.isFinite(value) && value > (i ? wavelengths[i - 1] : 0))
    && spectrum.samples.length === axis.values.length * wavelengths.length
    && spectrum.samples.every((row, i) => row[0] === wavelengths[i % wavelengths.length]);
}

export function validateDiffractionResult(result, spectrum) {
  const vector = vectorSpectrum(spectrum);
  const validOrders = vector
    ? result?.transmittedOrderY === spectrum.transmittedOrderY && Array.isArray(result.orderPairs)
      && result.orderPairs.every((pair, i, orders) => Array.isArray(pair) && pair.length === 2
        && pair.every(Number.isInteger) && (!i || pair[0] > orders[i - 1][0]
          || pair[0] === orders[i - 1][0] && pair[1] > orders[i - 1][1]))
    : result?.orderPairs === undefined && result?.transmittedOrderY === undefined && Array.isArray(result?.orders)
      && result.orders.every((order, i) => Number.isInteger(order) && (!i || order === result.orders[i - 1] + 1));
  if (result?.format !== 'fullmeta-rcwa-spectrum/1'
      || !validOrders || result.transmittedOrder !== spectrum.transmittedOrder
      || !resultOrders(result).includes(studyOrder(spectrum))
      || !Array.isArray(result.samples) || result.samples.length !== spectrum.samples.length) {
    throw new Error('The diffraction data does not match the spectrum.');
  }
  const axis = spectrum.parameterSweep, fullAxis = result.parameterSweep;
  if ((fullAxis !== undefined && !fullAxis)
      || axis?.symbol !== fullAxis?.symbol || axis?.unit !== fullAxis?.unit || axis?.wavelengthUm !== fullAxis?.wavelengthUm
      || axis?.secondAxis?.symbol !== fullAxis?.secondAxis?.symbol || axis?.secondAxis?.unit !== fullAxis?.secondAxis?.unit
      || !sameValues(axis?.secondAxis?.values, fullAxis?.secondAxis?.values)
      || !sameValues(axis?.values, fullAxis?.values) || !sameValues(axis?.wavelengthsUm, fullAxis?.wavelengthsUm)) {
    throw new Error('The diffraction data has a different sweep axis.');
  }
  const orderCount = resultOrders(result).length;
  const validArray = (values, validItem) => Array.isArray(values)
    && values.length === orderCount && values.every(validItem);
  const validAmplitude = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
  const validElectric = value => Array.isArray(value) && value.length === 2 && value.every(validAmplitude);
  const optionalArray = (values, validItem) => values === undefined || validArray(values, validItem);
  const validFlag = value => typeof value === 'boolean';
  const validAngle = value => value === null || Number.isFinite(value);
  const validDirection = value => value && Number.isFinite(value.kxOverK0) && Number.isFinite(value.kyOverK0)
    && validAmplitude(value.kzOverK0) && validAngle(value.polarAngleDeg) && validAngle(value.azimuthDeg)
    && (value.state === undefined || !!propagationLabel(value.state));
  for (const [i, sample] of result.samples.entries()) {
    if (sample?.wavelengthUm !== spectrum.samples[i][0]) throw new Error('The diffraction wavelengths do not match the spectrum.');
    if (sample.fieldReference !== undefined && !validFieldReference(sample.fieldReference)) {
      throw new Error('The result contains an invalid electric-field reference.');
    }
    if (sample.orderDirections !== undefined && (!validArray(sample.orderDirections?.reflected, validDirection)
        || !validArray(sample.orderDirections?.transmitted, validDirection))) {
      throw new Error('The result contains invalid diffraction directions.');
    }
    for (const { key } of modes) {
      const data = sample[key];
      if (data === null) continue;
      if (!validArray(data?.reflected, Number.isFinite) || !validArray(data.transmitted, Number.isFinite)
          || ![data.reflectance, data.transmittance, data.powerBalance].every(Number.isFinite)
          || !optionalArray(data.transmittedAmplitudes, validAmplitude) || !optionalArray(data.reflectedAmplitudes, validAmplitude)
          || (vector && (!validArray(data.transmittedElectricXy, validElectric) || !validArray(data.reflectedElectricXy, validElectric)))
          || !optionalArray(data.reflectedSp, validAmplitude) || !optionalArray(data.transmittedSp, validAmplitude)
          || !optionalArray(data.transmittedPropagating, validFlag) || !optionalArray(data.reflectedPropagating, validFlag)) {
        throw new Error('The result contains invalid diffraction data.');
      }
    }
    if (sample.phaseReference !== undefined) {
      for (const { key } of modes) {
        const data = sample.phaseReference[key];
        if (data === undefined) continue;
        if (!optionalArray(data.transmittedAmplitudes, validAmplitude)
            || !optionalArray(data.reflectedAmplitudes, validAmplitude)
            || !optionalArray(data.transmittedElectricXy, validElectric)
            || !optionalArray(data.reflectedElectricXy, validElectric)) {
          throw new Error('The result contains invalid no-column phase reference data.');
        }
      }
    }
  }
  return result;
}

function complexPhase(amplitude) {
  if (!amplitude || Math.hypot(...amplitude) <= phaseFloor) return null;
  return Math.atan2(amplitude[1], amplitude[0]) * 180 / Math.PI;
}

function wrapDegrees(value) {
  return ((value + 180) % 360 + 360) % 360 - 180;
}

function phase(data, index, side = 'transmitted', reference = undefined, relative = false) {
  if (data?.[side + 'Propagating']?.[index] !== true) return null;
  const absolute = complexPhase(data?.[side + 'Amplitudes']?.[index]);
  if (absolute === null || !relative) return absolute;
  const referencePhase = complexPhase(reference?.[side + 'Amplitudes']?.[index]);
  return referencePhase === null ? null : wrapDegrees(absolute - referencePhase);
}

// Project both fields onto the same outgoing basis before subtracting their phases.
function vectorPhases(result, sampleIndex, polarization, side, orderIndex, relative, referenceAt) {
  const sample = result?.samples[sampleIndex];
  const pair = result?.orderPairs?.[orderIndex];
  const legacy = sample && !sample.fieldReference ? referenceAt?.(sampleIndex) : undefined;
  const field = vectorPhaseAt(sample, polarization, side, orderIndex, pair, legacy);
  if (!field) return null;
  const background = relative && sample.phaseReference?.[polarization];
  const reference = background
    ? vectorPhaseAt({ ...sample, [polarization]: background }, polarization, side, orderIndex, pair, legacy)
    : null;
  const angle = key => {
    const value = field[key]?.phase;
    if (!Number.isFinite(value)) return null;
    if (!relative) return value;
    const base = reference?.[key]?.phase;
    return Number.isFinite(base) ? wrapDegrees(value - base) : null;
  };
  return { field, s: angle('s'), p: angle('p') };
}

function selectedPhase(result, sampleIndex, polarization, orderIndex, selection, referenceAt) {
  const sample = result?.samples[sampleIndex];
  const side = selection.phaseSide === 'reflected' ? 'reflected' : 'transmitted';
  const relative = selection.phaseMode === 'relative';
  if (selection.quantity === 'vectorPhase') {
    return vectorPhases(result, sampleIndex, polarization, side, orderIndex, relative, referenceAt)?.[selection.component] ?? null;
  }
  if (directionState(sample?.orderDirections?.[side]?.[orderIndex]) === 'grazing') return null;
  return phase(sample?.[polarization], orderIndex, side,
    sample?.phaseReference?.[polarization], relative);
}

function unwrapPhaseMap(values, nx, ny) {
  const result = values.slice();
  const unwrapLine = indices => {
    let previous;
    for (const index of indices) {
      const value = result[index];
      if (!Number.isFinite(value)) { previous = undefined; continue; }
      if (Number.isFinite(previous)) {
        let delta = value - previous;
        while (delta > Math.PI) delta -= 2 * Math.PI;
        while (delta < -Math.PI) delta += 2 * Math.PI;
        result[index] = previous + delta;
      }
      previous = result[index];
    }
  };
  for (let j = 0; j < ny; j++) unwrapLine(Array.from({ length: nx }, (_, i) => i * ny + j));
  for (let i = 0; i < nx; i++) unwrapLine(Array.from({ length: ny }, (_, j) => i * ny + j));
  return result;
}

function splitSeries(points, maxJump = Infinity) {
  const segments = [];
  let segment = [];
  for (const point of points) {
    const value = point[1];
    const last = segment.at(-1);
    if (!Number.isFinite(value) || (last && (Math.abs(last[1] - value) > maxJump || last[2] !== point[2]))) {
      if (segment.length) segments.push(segment);
      segment = [];
    }
    if (Number.isFinite(value)) segment.push(point);
  }
  if (segment.length) segments.push(segment);
  return segments;
}

export function parameterPhaseMap(spectrum, result, selection, referenceAt) {
  const axis = spectrum?.parameterSweep;
  if (!axis?.secondAxis || !selection || !['phase', 'vectorPhase'].includes(selection.quantity)) return null;
  const orderIndex = resultOrders(result)?.indexOf(selection.order) ?? -1;
  const { polarization, phaseSide, component } = selection;
  const vector = selection.quantity === 'vectorPhase';
  const phases = result?.samples.map((sample, index) => {
    const value = selectedPhase(result, index, polarization, orderIndex, selection, referenceAt);
    return Number.isFinite(value) ? value * Math.PI / 180 : null;
  }) ?? [];
  const unwrapped = selection.phaseUnwrap === '2d';
  const mappedPhases = unwrapped
    ? unwrapPhaseMap(phases, axis.values.length, axis.secondAxis.values.length) : phases;
  const field = vector ? `${component} electric-field` : polarization === 'tm' ? 'Hy' : 'Ey';
  const side = phaseSide === 'reflected' ? 'Reflection' : 'Transmission';
  const title = `${side} ${field} phase · ${orderText(selection.order)}${polarization ? ` · ${polarization.toUpperCase()} incidence` : ''} · λ = ${axis.wavelengthUm} µm`;
  const referenceLabel = selection.phaseMode === 'relative' ? 'relative to no-column reference' : 'absolute';
  const unwrapLabel = unwrapped ? '2D unwrapped' : 'wrapped';
  const displayedTitle = `${title} - ${referenceLabel} - ${unwrapLabel}`;
  return { title: displayedTitle, x: axis.values, y: axis.secondAxis.values, xLabel: parameterLabel(axis),
    yLabel: parameterLabel(axis.secondAxis), phases: mappedPhases, unwrapped };
}

function parameterResultMap(spectrum, result, selection, referenceAt, sampleIndex, orderIndex, polarizations) {
  const { quantity, polarization, scope, order, markers } = selection;
  const axis = spectrum.parameterSweep;
  const phase = parameterPhaseMap(spectrum, result, selection, referenceAt);
  const counts = quantity === 'highTransmissionCount';
  const side = quantity === 'reflection' ? 'reflected' : 'transmitted';
  const keys = counts ? polarizations.map(mode => mode.key) : [polarization];
  const mode = keys.length === 2 ? 'min(TE, TM)' : keys[0]?.toUpperCase();
  const label = side === 'reflected' ? 'R' : 'T';
  const metric = scope === 'total' ? 'all orders' : orderText(order);
  // Keep the native sample order. The second parameter varies fastest, even on descending grids.
  const values = phase?.phases ?? result.samples.map(sample => {
    const powers = keys.map(key => efficiency(sample, key, side, orderIndex, scope));
    return powers.length && powers.every(Number.isFinite) ? 100 * Math.min(...powers) : null;
  });
  const marked = markers === 'off' ? null : result.samples.map(sample =>
    (markers === 'both' ? ['te', 'tm'] : [polarization]).every(key =>
      highTransmission(efficiency(sample, key, 'transmitted', orderIndex, scope))));
  return {
    title: phase?.title ?? `${label} (%) · ${mode} · ${metric} · λ = ${axis.wavelengthUm} µm`,
    x: axis.values, y: axis.secondAxis.values, xLabel: parameterLabel(axis), yLabel: parameterLabel(axis.secondAxis),
    scale: phase ? phase.unwrapped ? 'unwrapped' : 'wrapped' : 'power',
    unit: phase ? 'rad' : '%', values, marked, sampleIndex,
  };
}

function sweepAxis(slice) {
  const axis = { label: slice.label };
  if (slice.samples.length === 1 && slice.label === wavelengthLabel) {
    const wavelength = slice.samples[0].x;
    return { ...axis, minimum: wavelength * 0.99, maximum: wavelength * 1.01 };
  }
  return axis;
}

function vectorPhasePlot(slice, result, index, order, selection, referenceAt) {
  const { phaseSide = 'transmitted', polarization } = selection;
  const side = phaseSide === 'reflected' ? 'Reflection' : 'Transmission';
  const incidence = polarization ? ` · ${polarization.toUpperCase()} incidence` : '';
  const title = `${side} s/p phase · ${orderText(order)}${incidence}`;
  const relative = selection.phaseMode === 'relative';
  const coefficients = slice.samples.map(({ x, index: i }) => [x,
    vectorPhases(result, i, polarization, phaseSide, index, relative, referenceAt)]);
  const series = [
    { key: 's', label: 's', color: '#f07876' },
    { key: 'p', label: 'p', color: '#66b9f4', style: 'dashed' },
  ].flatMap(({ key, ...style }) => {
    const points = coefficients.map(([x, data]) => [x, data?.[key], data?.field.state]);
    return splitSeries(points, 180).map(segment => ({
      ...style,
      points: segment.map(([x, value]) => [x, value]),
    }));
  });
  return {
    title: slice.exact ? `${title} · ${slice.exact}` : title,
    series,
    xAxis: sweepAxis(slice),
    yAxes: { left: { label: relative ? 'Relative phase (°)' : 'Absolute phase (°)', minimum: -180, maximum: 180 } },
  };
}

function spectrumSlice(spectrum, { horizontal, sliceIndex } = {}) {
  const axis = spectrum?.parameterSweep;
  const second = axis?.secondAxis;
  if (second) {
    const alongX = horizontal !== 'secondParameter';
    const [moving, fixed] = alongX ? [axis, second] : [second, axis];
    const selected = Number.isInteger(sliceIndex) && sliceIndex >= 0 && sliceIndex < fixed.values.length
      ? sliceIndex : Math.floor(fixed.values.length / 2);
    const samples = moving.values.map((x, i) => ({
      x, index: alongX ? i * second.values.length + selected : selected * second.values.length + i,
    }));
    return { label: parameterLabel(moving), fixed: fixed.values, fixedLabel: parameterLabel(fixed), selected,
      exact: `${parameterLabel(fixed)} = ${fixed.values[selected]}`, samples };
  }
  const wavelengths = axis?.wavelengthsUm;
  const scanParameter = !!axis && (!wavelengths || horizontal === 'parameter');
  const label = scanParameter ? parameterLabel(axis) : wavelengthLabel;
  const values = scanParameter ? axis.values : wavelengths || spectrum?.samples.map(row => row[0]) || [];
  const fixed = wavelengths && (scanParameter ? wavelengths : axis.values);
  const fixedLabel = !fixed ? '' : scanParameter ? wavelengthLabel : parameterLabel(axis);
  const selected = Number.isInteger(sliceIndex) && sliceIndex >= 0 && sliceIndex < fixed?.length
    ? sliceIndex : Math.floor((fixed?.length || 0) / 2);
  const samples = values.map((x, i) => ({
    x, index: !wavelengths ? i : scanParameter ? i * wavelengths.length + selected : selected * wavelengths.length + i,
  }));
  const exact = !fixed ? '' : scanParameter ? `λ = ${fixed[selected]} µm`
    : `${axis.symbol} = ${fixed[selected]}${axis.unit === '1' ? '' : ` ${axis.unit}`}`;
  return { label, fixed, fixedLabel, selected, exact, samples };
}

function anglePlot(slice, result, index, order) {
  const angleSeries = [
    { side: 'reflected', label: 'Reflection angle', color: '#f07876' },
    { side: 'transmitted', label: 'Transmission angle', color: '#66b9f4', style: 'dashed' },
  ];
  const series = angleSeries.flatMap(({ side, ...style }) => {
    const points = slice.samples.map(({ x, index: i }) =>
      [x, outgoingAngle(result?.samples[i]?.orderDirections?.[side][index])]);
    return splitSeries(points).map(segment => ({ ...style, points: segment }));
  });
  const xAxis = sweepAxis(slice);
  if (slice.samples.length > 1) {
    const first = slice.samples[0].x, last = slice.samples.at(-1).x;
    Object.assign(xAxis, { minimum: Math.min(first, last), maximum: Math.max(first, last) });
  }
  const title = `Diffraction angle · ${orderText(order)}`;
  return {
    title: slice.exact ? `${title} · ${slice.exact}` : title,
    series, xAxis, yAxes: { left: { label: quantities.angle, minimum: 0, maximum: 90 } },
  };
}

function absorptionPlot(slice, result, polarization) {
  const names = result?.absorptionLayers || [];
  const key = modes.some(mode => mode.key === polarization) ? polarization
    : modes.find(mode => result?.samples?.some(sample => sample?.[mode.key]))?.key ?? 'te';
  const series = names.map((label, layer) => ({
    label, color: layerColors[layer % layerColors.length], style: layer >= layerColors.length ? 'dashed' : undefined,
    points: slice.samples.map(({ x, index: i }) => {
      const value = result?.samples[i]?.[key]?.layerAbsorption?.[layer];
      return [x, Number.isFinite(value) ? 100 * value : null];
    }).filter(point => Number.isFinite(point[1])),
  })).filter(item => item.points.length);
  const title = `Absorption per layer · ${key.toUpperCase()}`;
  return { title: slice.exact ? `${title} · ${slice.exact}` : title, series,
    xAxis: { label: slice.label }, yAxes: { left: { label: quantities.absorption } } };
}

export function resultPlot(spectrum, result, { order, quantity, ...selection } = {}, referenceAt = undefined) {
  const slice = spectrumSlice(spectrum, selection);
  const xAxis = sweepAxis(slice);
  if (!spectrum) return { title: 'RCWA spectrum', series: [], xAxis };
  quantity ||= 'transmission';
  order ??= studyOrder(spectrum);
  if (quantity === 'jonesMatrix' || quantity === 'highTransmissionCount') {
    return { title: quantities[quantity], series: [], xAxis };
  }
  const index = resultOrders(result)?.indexOf(order);
  if (quantity === 'absorption') return absorptionPlot(slice, result, selection.polarization);
  if (quantity === 'angle') return anglePlot(slice, result, index, order);
  if (quantity === 'vectorPhase') return vectorPhasePlot(slice, result, index, order, selection, referenceAt);
  const scale = value => Number.isFinite(value) ? 100 * value : null;
  const series = modes.flatMap(({ key, ...style }, polarization) => {
    const points = slice.samples.map(({ x, index: i }) => {
      const row = spectrum.samples[i];
      let value;
      if (quantity === 'balance') value = Number.isFinite(row[4 + polarization]) ? 1 - row[4 + polarization] : null;
      else if (quantity === 'phase') value = selectedPhase(result, i, key, index, {
        quantity, phaseSide: selection.phaseSide, phaseMode: selection.phaseMode,
      }, referenceAt);
      else if (quantity === 'reflection') value = efficiency(result?.samples[i], key, 'reflected', index, selection.scope);
      else value = efficiency(result?.samples[i], key, 'transmitted', index, selection.scope)
        ?? (selection.scope !== 'total' && order === studyOrder(spectrum) ? row[1 + polarization] : null);
      return [x, quantity === 'phase' ? value : scale(value)];
    });
    const segments = quantity === 'phase' ? splitSeries(points, 180) : [points.filter(point => Number.isFinite(point[1]))];
    return segments.filter(segment => segment.length).map(segment => ({ ...style, points: segment }));
  });
  let right;
  if (quantity === 'transmission' && !vectorSpectrum(spectrum)) {
    const pdl = slice.samples.map(({ x, index: i }) => {
      if (!result && selection.scope !== 'total' && order === spectrum.transmittedOrder) return [x, spectrum.samples[i][3]];
      const a = efficiency(result?.samples[i], 'te', 'transmitted', index, selection.scope);
      const b = efficiency(result?.samples[i], 'tm', 'transmitted', index, selection.scope);
      return [x, a > 0 && b > 0 ? 10 * Math.abs(Math.log10(a) - Math.log10(b)) : null];
    }).filter(point => Number.isFinite(point[1]));
    if (pdl.length) {
      series.push({ label: 'PDL', color: '#d6aa66', axis: 'right', points: pdl });
      right = { label: 'PDL (dB)' };
    }
  }
  const plotName = quantity === 'balance' ? 'Power balance · all orders'
    : `${quantities[quantity]} · ${selection.scope === 'total' ? 'all orders' : orderText(order)}`;
  const title = slice.exact ? `${plotName} · ${slice.exact}` : plotName;
  const left = { label: quantities[quantity] };
  if (quantity === 'phase') Object.assign(left, { minimum: -180, maximum: 180 });
  const phaseTitle = quantity === 'phase'
    ? `${title} (${selection.phaseMode === 'relative' ? 'relative to no-column reference' : 'absolute'})` : title;
  return { title: phaseTitle, series, xAxis, yAxes: { left, right } };
}

const percentage = value => Number((100 * value).toPrecision(6)).toString();

const displayNumber = value => Number(value.toPrecision(12)).toString();
function pointAt(points, index, result, orderIndex) {
  if (Number.isInteger(index) && index >= 0 && index < points.length) return index;
  const middle = Math.floor(points.length / 2);
  if (!result || orderIndex < 0) return middle;
  const open = point => {
    const directions = result?.samples[point.index]?.orderDirections;
    return directionState(directions?.transmitted[orderIndex]) === 'propagating'
      || directionState(directions?.reflected[orderIndex]) === 'propagating';
  };
  // Start where the order has an angle. An explicitly selected cutoff point stays selected.
  let best = middle, distance = Infinity;
  for (const [i, point] of points.entries()) {
    const delta = Math.abs(i - middle);
    if (delta < distance && open(point)) {
      best = i;
      distance = delta;
    }
  }
  return best;
}

function orderDirections(sample, polarization, orderIndex, vector) {
  if (!sample?.orderDirections || orderIndex < 0 || !sample[polarization]) return [];
  const data = sample[polarization];
  const angle = value => Number.isFinite(value) ? value.toFixed(2) : '—';
  const kComponent = value => Number(value.toPrecision(6)).toString();
  return ['reflected', 'transmitted'].map(side => {
    const direction = sample.orderDirections[side][orderIndex];
    const state = directionState(direction);
    const { kxOverK0, kyOverK0, kzOverK0, azimuthDeg } = direction;
    const [realZ, imagZ] = kzOverK0;
    const kz = state === 'grazing' ? '0' : imagZ ? `${kComponent(imagZ)}i` : kComponent(realZ);
    const total = data[side][orderIndex];
    const sp = state === 'grazing' ? [0, 0] : data[side + 'Sp']?.[orderIndex]
      ?? (vector ? null : polarization === 'te' ? [total, 0] : [0, total]);
    return {
      side: side === 'reflected' ? 'Reflection' : 'Transmission',
      propagation: propagationLabel(state),
      k: `(${kComponent(kxOverK0)}, ${kComponent(kyOverK0)}, ${kz})`,
      polarAngle: angle(outgoingAngle(direction)), azimuth: angle(azimuthDeg),
      s: sp ? percentage(sp[0]) : '—', p: sp ? percentage(sp[1]) : '—',
    };
  });
}

export function resultExplorerView(spectrum, result, draft = {}, message = '', referenceAt = undefined, model = undefined) {
  const vector = vectorSpectrum(spectrum);
  const hasPhase = !vector && modes.some(({ key }) => result?.samples.some(sample =>
    sample[key]?.transmittedAmplitudes && sample[key].transmittedPropagating));
  const hasAngles = result?.samples.some(sample => sample.orderDirections);
  const quantity = Object.hasOwn(quantities, draft.quantity) ? draft.quantity : 'transmission';
  const orders = resultOrders(result) || (spectrum ? [studyOrder(spectrum)] : []);
  const order = orders.includes(draft.order) ? draft.order : studyOrder(spectrum);
  const orderIndex = orders.indexOf(order);
  const axis = spectrum?.parameterSweep;
  const grid = Boolean(axis?.secondAxis);
  const horizontal = grid ? draft.horizontal === 'secondParameter' ? 'secondParameter' : 'parameter'
    : draft.horizontal === 'parameter' ? 'parameter' : 'wavelength';
  const slice = spectrumSlice(spectrum, { horizontal, sliceIndex: draft.sliceIndex });
  const pointIndex = pointAt(slice.samples, draft.pointIndex, result, orderIndex);
  const sampleIndex = slice.samples[pointIndex]?.index;
  const sample = result?.samples[sampleIndex];
  const polarizations = modes.filter(({ key }) => sample?.[key]);
  const polarization = polarizations.some(({ key }) => key === draft.polarization)
    ? draft.polarization : polarizations[0]?.key;
  const data = sample?.[polarization];
  const phaseSide = quantity === 'vectorPhase' && draft.phaseSide === 'reflected' ? 'reflected' : 'transmitted';
  const phaseMode = draft.phaseMode === 'relative' ? 'relative' : 'absolute';
  const phaseUnwrap = draft.phaseUnwrap === '2d' ? '2d' : 'wrapped';
  const phases = quantity === 'vectorPhase'
    ? vectorPhases(result, sampleIndex, polarization, phaseSide, orderIndex, true, referenceAt) : null;
  const vectorPhase = phases?.field;
  const jonesMatrix = vector ? jonesMatrixAt(result, sampleIndex, orderIndex, referenceAt) : null;
  const highTransmissionCount = grid ? transmissionThresholdCount(result, orderIndex, order) : null;
  const phasePlot = quantity === 'phase' || quantity === 'vectorPhase';
  const powerPlot = quantity === 'transmission' || quantity === 'reflection';
  const counts = quantity === 'highTransmissionCount';
  const canChangeScope = !!data && (powerPlot || (grid && counts));
  const scope = canChangeScope && draft.scope === 'total' ? 'total' : 'order';
  const canSwitchView = grid && !!data && (phasePlot || powerPlot);
  const map = counts ? grid && !!data : canSwitchView && (draft.gridView ?? draft.phaseView) !== 'slice';
  const canMark = map && (quantity === 'transmission' || (phasePlot && phaseSide === 'transmitted'));
  let markers = 'off';
  if (counts) markers = polarizations.length === 2 ? 'both' : 'current';
  else if (canMark && draft.markers === 'current') markers = 'current';
  else if (canMark && draft.markers === 'both' && polarizations.length === 2) markers = 'both';
  const selection = {
    quantity, order, horizontal, sliceIndex: slice.selected, pointIndex, polarization, phaseSide,
    phaseMode, phaseUnwrap, map, scope, markers,
    component: ['s', 'p'].includes(draft.component) ? draft.component : polarization === 'tm' ? 'p' : 's',
  };
  const parameterMap = map
    ? parameterResultMap(spectrum, result, selection, referenceAt, sampleIndex, orderIndex, polarizations) : null;

  const rows = data ? orders.map((order, index) => {
    const label = side => propagationLabel(directionState(sample.orderDirections?.[side]?.[index]))
      || (data[side + 'Propagating']?.[index] === true ? 'Propagating'
        : data[side + 'Propagating']?.[index] === false ? 'Non-propagating' : '—');
    const transmittedState = label('transmitted');
    const angle = transmittedState === propagationLabels.grazing ? null : phase(data, index);
    const relativeAngle = transmittedState === propagationLabels.grazing ? null
      : phase(data, index, 'transmitted', sample.phaseReference?.[polarization], true);
    return {
      order, reflected: percentage(orderEfficiency(sample, polarization, 'reflected', index)),
      transmitted: percentage(orderEfficiency(sample, polarization, 'transmitted', index)),
      reflectedState: label('reflected'), transmittedState,
      relativePhase: relativeAngle === null ? '—' : relativeAngle.toFixed(2),
      phase: angle === null ? '—' : angle.toFixed(2),
    };
  }) : [];

  let note = message;
  if (!note && quantity === 'angle') note = !result ? ''
    : hasAngles ? 'Angles are measured from the outward normal. Grazing cutoff is 90° with zero normal power. Evanescent orders have no real exit angle.'
      : 'Run Study to save diffraction angles for this task.';
  if (!note && quantity === 'phase') note = !result ? ''
    : hasPhase ? 'Phase of transmitted Ey (TE) or Hy (TM) at the exit plane. Shown for propagating orders with amplitude above 10⁻¹².'
      : 'Run Study to save phase data for this task.';
  if (!note && quantity === 'vectorPhase' && result && !vectorPhase) {
    note = 'Run Study to save the electric-field reference for this result.';
  }
  if (!note && phasePlot && phaseMode === 'relative' && sample && !sample.phaseReference?.[polarization]) {
    note = 'The background reference is missing. Re-run Study with a custom patterned layer and its background material assigned.';
  }
  if (!note && ['li','nvf'].includes(spectrum?.convolution) && ['transmission', 'reflection'].includes(quantity)) {
    note = 'Check Fourier convergence near metal resonances. Compare the power at successive truncation orders.';
  }
  if (!note && quantity === 'absorption') note = !result ? ''
    : result.absorptionLayers?.length ? 'The power absorbed in each layer, from the power entering its top minus the power leaving its bottom, per unit incident power.'
      : 'Run Study to calculate the absorption in each layer.';
  if (!note && quantity === 'balance') note = 'R and T sum over all orders. The difference from one is absorption in a lossy stack and numerical residual in a lossless stack.';

  return {
    available: Boolean(spectrum),
    hasResult: Boolean(result),
    vector,
    selection, parameterMap, canChangeScope,
    grid: grid ? { x: parameterLabel(axis), y: parameterLabel(axis.secondAxis), canMark,
      canSwitchView } : null,
    symmetryCheck: vector && grid ? polarizationSymmetryCheck(spectrum, result, model, order) : null,
    highTransmissionCount,
    jonesMatrix,
    orders, note, polarizations, rows, hasAngles,
    vectorPhase: vectorPhase && {
      ...vectorPhase,
      relativePhase: { s: phases.s, p: phases.p },
      state: propagationLabel(vectorPhase.state),
      reference: phaseSide === 'reflected'
        ? 'Entrance plane (z = 0 µm)' : `Exit plane (z = ${displayNumber(vectorPhase.zUm)} µm)`,
    },
    pointLabel: slice.label,
    points: slice.samples.map(({ x }) => displayNumber(x)),
    fixedLabel: slice.fixedLabel,
    fixedPoints: slice.fixed?.map(displayNumber),
    absorption: {
      rows: (result?.absorptionLayers || []).flatMap((layer, i) => Number.isFinite(data?.layerAbsorption?.[i])
        ? [{ layer, percent: absorbedPercent(data.layerAbsorption[i]) }] : []),
      total: data ? percentage(1 - data.powerBalance) : '',
    },
    balance: data ? `Total R ${percentage(data.reflectance)}% · Total T ${percentage(data.transmittance)}% · 1 − R − T = ${(1 - data.powerBalance).toExponential(3)}` : '',
    directions: orderDirections(sample, polarization, orderIndex, vector),
  };
}

