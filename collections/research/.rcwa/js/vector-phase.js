const deg = Math.PI / 180;
const angularTolerance = 1e-14;
const longitudinalTolerance = 32 * Number.EPSILON;
const phaseFloor = 1e-12;

export function validFieldReference(reference) {
  if (!reference) return false;
  const { incidentIndex, exitIndex, incidentAngleDeg, incidentAzimuthDeg, periodXUm, periodYUm, exitZUm } = reference;
  return [incidentIndex, exitIndex, periodXUm, periodYUm].every(value => Number.isFinite(value) && value > 0)
    && Number.isFinite(incidentAngleDeg) && Math.abs(incidentAngleDeg) < 90
    && Number.isFinite(incidentAzimuthDeg) && Number.isFinite(exitZUm) && exitZUm >= 0;
}

export function directionState(direction) {
  if (!direction) return null;
  if (direction.state) return direction.state;
  // Older artifacts have a wavevector without a discrete propagation state.
  const transverse = Math.hypot(direction.kxOverK0, direction.kyOverK0);
  const longitudinal = Math.hypot(...direction.kzOverK0);
  if (longitudinal <= transverse * Math.sqrt(longitudinalTolerance)) return 'grazing';
  return direction.kzOverK0[1] ? 'evanescent' : 'propagating';
}

function legacyWavevector(wavelength, [m, n], reference, index, outward) {
  const transverse = reference.incidentIndex * Math.sin(reference.incidentAngleDeg * deg);
  const phi = reference.incidentAzimuthDeg * deg;
  const kxOverK0 = transverse * Math.cos(phi) - m * wavelength / reference.periodXUm;
  const kyOverK0 = transverse * Math.sin(phi) - n * wavelength / reference.periodYUm;
  const transverseSquared = kxOverK0 * kxOverK0 + kyOverK0 * kyOverK0;
  const indexSquared = index * index;
  const zSquared = indexSquared - transverseSquared;
  let kzOverK0 = [0, 0];
  if (Math.abs(zSquared) > longitudinalTolerance * Math.max(indexSquared, transverseSquared)) {
    kzOverK0 = zSquared > 0 ? [outward * Math.sqrt(zSquared), 0] : [0, -outward * Math.sqrt(-zSquared)];
  }
  return { kxOverK0, kyOverK0, kzOverK0 };
}

function coefficient(complex) {
  if (!complex || !complex.every(Number.isFinite)) return null;
  const [real, imaginary] = complex;
  const magnitude = Math.hypot(real, imaginary);
  const phase = magnitude > phaseFloor ? Math.atan2(imaginary, real) / deg : null;
  return { real, imaginary, magnitude, phase };
}

export function vectorPhaseAt(sample, polarization, side, orderIndex, orderPair, legacyReference) {
  const field = sample?.[polarization]?.[side + 'ElectricXy']?.[orderIndex];
  if (!field || !orderPair) return null;
  const reference = sample.fieldReference ?? legacyReference;
  if (!reference) return null;
  const reflected = side === 'reflected';
  const outward = reflected ? -1 : 1;
  const index = reflected ? reference.incidentIndex : reference.exitIndex;
  const zUm = reflected ? 0 : reference.exitZUm;
  const direction = sample.orderDirections?.[side]?.[orderIndex]
    ?? legacyWavevector(sample.wavelengthUm, orderPair, reference, index, outward);
  const state = directionState(direction);
  const { kxOverK0, kyOverK0, kzOverK0 } = direction;
  const transverse = Math.hypot(kxOverK0, kyOverK0);
  const phi = reference.incidentAzimuthDeg * deg;
  const [ux, uy] = transverse > angularTolerance
    ? [kxOverK0 / transverse, kyOverK0 / transverse] : [Math.cos(phi), Math.sin(phi)];
  const [ex, ey] = field;
  const s = coefficient(ex.map((x, i) => -uy * x + ux * ey[i]));
  const [pReal, pImaginary] = ex.map((x, i) => ux * x + uy * ey[i]);
  // The tangential projection of the outgoing p basis is (k_z,out / n k0) * u.
  // Use the analytic continuation of this basis for evanescent orders.
  const [realKz, imaginaryKz] = kzOverK0;
  let p = null;
  if (state === 'propagating') {
    const scale = index / (outward * realKz);
    p = coefficient([scale * pReal, scale * pImaginary]);
  } else if (state === 'evanescent') {
    const scale = index / (outward * imaginaryKz);
    p = coefficient([scale * pImaginary, -scale * pReal]);
  }
  return { zUm, state, s, p };
}
