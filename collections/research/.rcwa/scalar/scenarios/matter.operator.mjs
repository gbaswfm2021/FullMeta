// Stationary effective-mass equation with continuous psi and (1/m*) d_n psi.
// The common engine solves div(A grad psi) + omega^2 B psi = 0.
// E = h f, A = m_e / m*, B = 2 m_e (E - V) / E^2.
export const id = 'matter';
const h = 6.62607015e-34, meV = 1.602176634e-22, electronMass = 9.1093837139e-31;

export function coefficients({mass, potential}, frequencyHz) {
  if (!Number.isFinite(mass) || mass <= 0 || !Number.isFinite(potential))
    throw Error('Expected a positive mass ratio and finite potential in meV');
  const energy = h * frequencyHz;
  return {A: [1 / mass, 0], B: [2 * electronMass * (energy - potential * meV) / energy ** 2, 0]};
}
