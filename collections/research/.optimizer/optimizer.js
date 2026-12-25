import {lbfgs} from './lbfgs.js';
/**
 * Deterministic, sequential bounded optimization.
 *
 * This module knows nothing about a particular solver. The caller proposes an
 * evaluation using ask(), evaluates it with a registered application, and
 * supplies the scalar and (for gradient methods) metadata.gradient via tell(). Dimensions are
 * normalized internally; the caller sees physical parameter values.
 */
const VERSION = 'fullmeta-bayesian-optimizer/1';
const LENGTH_SCALES = [0.08, 0.16, 0.32, 0.64, 1.28];
const JITTER = 1e-8;

function configuration(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('An optimization configuration is required.');
  const { variables, budget, initialPoints, seed = 1, direction = 'minimize', strategy = 'bayesian', candidates = 512 } = input;
  if (!Array.isArray(variables) || variables.length < 1 || variables.length > 12) throw new Error('Choose between 1 and 12 design variables.');
  const names = new Set();
  const cleanVariables = variables.map(variable => {
    if (!variable || typeof variable !== 'object' || Array.isArray(variable)) throw new Error('Each design variable must be an object.');
    const { name, lower, upper, scale = 'linear' } = variable;
    if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name) || names.has(name)) throw new Error('Variable names must be unique identifiers.');
    if (!Number.isFinite(lower) || !Number.isFinite(upper) || !(lower < upper)) throw new Error(`The bounds for ${name} must be finite and increasing.`);
    if (!['linear', 'log'].includes(scale) || (scale === 'log' && lower <= 0)) throw new Error(`The scale for ${name} is invalid.`);
    names.add(name);
    return { name, lower, upper, scale };
  });
  if (!Number.isInteger(budget) || budget < 1 || budget > 500) throw new Error('The evaluation budget must be an integer from 1 to 500.');
  const initial = initialPoints === undefined ? Math.min(budget, Math.max(3, 2 * variables.length + 1)) : initialPoints;
  if (!Number.isInteger(initial) || initial < 1 || initial > budget) throw new Error('Initial points must be an integer between 1 and the evaluation budget.');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('The seed must be a 32-bit unsigned integer.');
  if (!['minimize', 'maximize'].includes(direction)) throw new Error('Choose minimize or maximize.');
  if (!['bayesian', 'adam', 'adamw', 'lbfgs'].includes(strategy)) throw new Error('Choose Bayesian, Adam, AdamW or L-BFGS search.');
  if (!Number.isInteger(candidates) || candidates < 16 || candidates > 4096) throw new Error('Candidate count must be an integer from 16 to 4096.');
  const learningRate = input.learningRate ?? 0.08;
  if (['adam','adamw'].includes(strategy) && !(Number.isFinite(learningRate) && learningRate > 0 && learningRate <= 1))
    throw new Error('Adam learning rate must be positive and at most 1.');
  const weightDecay=input.weightDecay??0.01;
  if(strategy==='adamw'&&(!Number.isFinite(weightDecay)||weightDecay<0||learningRate*weightDecay>1))
    throw Error('AdamW requires nonnegative finite weight decay with learning rate times weight decay at most one.');
  const memory=input.memory ?? 6;
  if(strategy==='lbfgs'&&(!Number.isInteger(memory)||memory<1||memory>50))throw new Error('Choose 1 to 50 curvature pairs.');
  return { ...(strategy==='adamw'?{weightDecay}:{}), ...(strategy==='lbfgs'?{memory}:{}), ...(['adam','adamw'].includes(strategy) ? {learningRate} : {}), variables: cleanVariables, budget, initialPoints: initial, seed, direction, strategy, candidates };
}

// A small specified PRNG makes design sequences reproducible without a library.
function random(state) {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let value = state.rng;
  value = Math.imul(value ^ value >>> 15, value | 1);
  value ^= value + Math.imul(value ^ value >>> 7, value | 61);
  return ((value ^ value >>> 14) >>> 0) / 4294967296;
}

function latinHypercube(state, count, dimension) {
  const rows = Array.from({ length: count }, () => Array(dimension));
  for (let column = 0; column < dimension; column++) {
    const levels = Array.from({ length: count }, (_, i) => i);
    for (let i = count - 1; i > 0; i--) {
      const j = Math.floor(random(state) * (i + 1));
      [levels[i], levels[j]] = [levels[j], levels[i]];
    }
    for (let i = 0; i < count; i++) rows[i][column] = (levels[i] + random(state)) / count;
  }
  return rows;
}

function physicalValues(point, variables) {
  return Object.fromEntries(variables.map((variable, i) => {
    if (point[i] === 0) return [variable.name, variable.lower];
    if (point[i] === 1) return [variable.name, variable.upper];
    const low = variable.scale === 'log' ? Math.log(variable.lower) : variable.lower;
    const high = variable.scale === 'log' ? Math.log(variable.upper) : variable.upper;
    const value = low * (1 - point[i]) + high * point[i];
    const physical = variable.scale === 'log' ? Math.exp(value) : value;
    return [variable.name, Math.max(variable.lower, Math.min(variable.upper, physical))];
  }));
}

// Saved decimal values may differ from a recomputed value by a few floating
// point steps after passing through a different JSON implementation. This
// comparison allows roundoff only; restore also checks names and bounds.
function samePhysicalValue(actual, expected) {
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  if (actual === expected) return true;
  const tolerance = Math.max(Number.MIN_VALUE, 2 * Number.EPSILON * Math.max(Math.abs(actual), Math.abs(expected)));
  return Math.abs(actual - expected) <= tolerance;
}

// A saved normalized coordinate can move by a floating-point step during
// JSON transport. Near zero, cancellation in the physical coordinate makes
// a tolerance based on that coordinate alone too small.
function sameStoredPhysicalValue(actual, expected, variable) {
  if (!Number.isFinite(actual) || !Number.isFinite(expected)) return false;
  if (actual === expected) return true;
  const scale = variable.scale === 'log'
    ? Math.max(Math.abs(actual), Math.abs(expected)) *
      Math.max(1, Math.abs(Math.log(variable.upper) - Math.log(variable.lower)))
    : Math.max(Math.abs(actual), Math.abs(expected), Math.abs(variable.lower), Math.abs(variable.upper));
  return Math.abs(actual - expected) <= Math.max(Number.MIN_VALUE, 8 * Number.EPSILON * scale);
}

function kernel(a, b, lengthScale) {
  let distance = 0;
  for (let i = 0; i < a.length; i++) distance += ((a[i] - b[i]) / lengthScale) ** 2;
  const r = Math.sqrt(5 * distance);
  return (1 + r + r * r / 3) * Math.exp(-r);
}

function cholesky(matrix) {
  const n = matrix.length, lower = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = matrix[i][j];
      for (let k = 0; k < j; k++) sum -= lower[i][k] * lower[j][k];
      if (i === j) {
        if (!(sum > 0) || !Number.isFinite(sum)) throw new Error('The Gaussian-process covariance is not positive definite.');
        lower[i][j] = Math.sqrt(sum);
      } else lower[i][j] = sum / lower[j][j];
    }
  }
  return lower;
}

function forward(lower, values) {
  const result = [];
  for (let i = 0; i < values.length; i++) {
    let sum = values[i];
    for (let j = 0; j < i; j++) sum -= lower[i][j] * result[j];
    result.push(sum / lower[i][i]);
  }
  return result;
}

function backward(lower, values) {
  const result = Array(values.length).fill(0);
  for (let i = values.length - 1; i >= 0; i--) {
    let sum = values[i];
    for (let j = i + 1; j < values.length; j++) sum -= lower[j][i] * result[j];
    result[i] = sum / lower[i][i];
  }
  return result;
}

function gaussianProcess(observations, direction) {
  const points = observations.map(item => item.normalized);
  const values = observations.map(item => direction === 'minimize' ? item.value : -item.value);
  // Scale before computing moments so tiny objectives do not turn into an
  // effectively constant signal, and very large finite values do not overflow.
  const magnitude = Math.max(...values.map(value => Math.abs(value)));
  const scaled = magnitude ? values.map(value => value / magnitude) : values.map(() => 0);
  const mean = scaled.reduce((sum, value) => sum + value / scaled.length, 0);
  const centered = scaled.map(value => value - mean);
  const deviation = Math.sqrt(centered.reduce((sum, value) => sum + value * value / centered.length, 0));
  const y = deviation > 0 ? centered.map(value => value / deviation) : centered;
  let selected = null;
  for (const lengthScale of LENGTH_SCALES) {
    const covariance = points.map((left, i) => points.map((right, j) => kernel(left, right, lengthScale) + (i === j ? JITTER : 0)));
    const lower = cholesky(covariance);
    const alpha = backward(lower, forward(lower, y));
    const likelihood = -0.5 * y.reduce((sum, value, i) => sum + value * alpha[i], 0)
      - lower.reduce((sum, row, i) => sum + Math.log(row[i]), 0);
    if (selected === null || likelihood > selected.likelihood) selected = { points, lower, alpha, lengthScale, likelihood, best: Math.min(...y) };
  }
  return selected;
}

function normalCdf(value) {
  // Abramowitz and Stegun 7.1.26, maximum absolute error about 7.5e-8.
  const x = Math.abs(value) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-x * x);
  return 0.5 * (1 + (value < 0 ? -erf : erf));
}

function expectedImprovement(gp, point) {
  const covariance = gp.points.map(existing => kernel(existing, point, gp.lengthScale));
  const mean = covariance.reduce((sum, value, i) => sum + value * gp.alpha[i], 0);
  const projected = forward(gp.lower, covariance);
  const variance = Math.max(0, 1 - projected.reduce((sum, value) => sum + value * value, 0));
  const improvement = gp.best - mean;
  if (variance <= 1e-16) return Math.max(0, improvement);
  const deviation = Math.sqrt(variance), z = improvement / deviation;
  return Math.max(0, improvement * normalCdf(z) + deviation * Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI));
}

function sufficientlyDifferent(point, history) {
  return history.every(item => point.some((value, i) => Math.abs(value - item.normalized[i]) > 1e-9));
}

// Replay gradients from the checked history so a resumed run has no hidden moment state.
function adamStep(config, history, start) {
  const {variables, direction, learningRate} = config;
  const m = variables.map(() => 0), v = m.slice();
  let point = start.slice();
  for (const [index,item] of history.entries()) {
    if (item.status !== 'success') throw new Error('Adam requires a successful FEM gradient at each step.');
    const gradient = item.metadata?.gradient;
    if (!gradient || Object.keys(gradient).length !== variables.length)
      throw new Error('Adam needs one derivative per design variable.');
    const t = index + 1;
    point = variables.map(({name, lower, upper, scale}, i) => {
      if (!samePhysicalValue(item.normalized[i], point[i])) throw new Error('Inconsistent Adam history.');
      const jacobian = scale === 'log' ? item.parameters[name] * (Math.log(upper) - Math.log(lower)) : upper - lower;
      const g = gradient[name] * jacobian * (direction === 'minimize' ? 1 : -1);
      if (!Number.isFinite(gradient[name]) || !Number.isFinite(g * g))
        throw new Error('Invalid Adam gradient for ' + name);
      m[i] = 0.9 * m[i] + 0.1 * g;
      v[i] = 0.999 * v[i] + 0.001 * g * g;
      const step = learningRate * (m[i] / (1 - 0.9 ** t)) / (Math.sqrt(v[i] / (1 - 0.999 ** t)) + 1e-8);
      // Decoupled shrinkage in normalized coordinates, outside the moment updates.
      const keep=config.strategy==='adamw'?1-learningRate*config.weightDecay:1;
      return Math.max(0, Math.min(1, keep*item.normalized[i] - step));
    });
  }
  return point;
}


function nextPoint(state) {
  if (state.config.strategy === 'lbfgs') return lbfgs(state.config,state.history,state.initial[0]);
  if (['adam','adamw'].includes(state.config.strategy)) return adamStep(state.config, state.history, state.initial[0]);
  const count = state.history.length;
  if (count < state.config.initialPoints) return state.initial[count].slice();
  const successful = state.history.filter(item => item.status === 'success');
  const gp = state.config.strategy === 'bayesian' && successful.length >= 2 ? gaussianProcess(successful, state.config.direction) : null;
  let best = null, bestScore = -Infinity;
  const dimension = state.config.variables.length, anchors = [];
  if (gp) {
    anchors.push(Array(dimension).fill(0.5));
    for (let j = 0; j < dimension; j++) for (const edge of [0, 1]) {
      const point = Array(dimension).fill(0.5); point[j] = edge; anchors.push(point);
    }
    if (dimension <= 6) for (let mask = 0; mask < 2 ** dimension; mask++) {
      anchors.push(Array.from({ length: dimension }, (_, j) => (mask >> j) & 1));
    }
  }
  const countCandidates = gp ? state.config.candidates : 1;
  for (let i = 0; i < countCandidates + anchors.length; i++) {
    const point = i < anchors.length ? anchors[i] : state.config.variables.map(() => random(state));
    if (!sufficientlyDifferent(point, state.history)) continue;
    const score = gp ? expectedImprovement(gp, point) : 0;
    if (best === null || score > bestScore) { best = point; bestScore = score; }
  }
  if (best === null) throw new Error('Could not generate a new distinct parameter point.');
  return best;
}

function publicProposal(state, point) {
  return { index: state.history.length + 1, parameters: physicalValues(point, state.config.variables) };
}

function bestObservation(state) {
  const successful = state.history.filter(item => item.status === 'success');
  if (!successful.length) return null;
  return structuredClone(successful.reduce((best, item) =>
    (state.config.direction === 'minimize' ? item.value < best.value : item.value > best.value) ? item : best));
}

function session(state) {
  return Object.freeze({
    ask() {
      if (state.cancelled) throw new Error('This optimization was cancelled.');
      if (state.pending) throw new Error('Complete the pending evaluation before requesting another point.');
      if (state.history.length >= state.config.budget) return null;
      state.pending = nextPoint(state);
      if (!state.pending) return null;
      return publicProposal(state, state.pending);
    },
    tell(value, metadata = {}) {
      if (state.cancelled) throw new Error('This optimization was cancelled.');
      if (!state.pending) throw new Error('There is no pending evaluation.');
      if (!Number.isFinite(value)) throw new Error('An objective value must be finite.');
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('Evaluation metadata must be an object.');
      const item = { ...publicProposal(state, state.pending), normalized: state.pending.slice(), status: 'success', value, metadata: structuredClone(metadata) };
      if (['adam','adamw'].includes(state.config.strategy)) adamStep(state.config, [...state.history,item], state.initial[0]);
      if(state.config.strategy==='lbfgs') lbfgs(state.config,[...state.history,item],state.initial[0]);
      state.history.push(item); state.pending = null;
      return structuredClone(item);
    },
    fail(message, metadata = {}) {
      if (['adam','adamw','lbfgs'].includes(state.config.strategy)) throw new Error('Retry the pending gradient evaluation with its gradient.');
      if (state.cancelled) throw new Error('This optimization was cancelled.');
      if (!state.pending) throw new Error('There is no pending evaluation.');
      if (typeof message !== 'string' || !message.trim()) throw new Error('An evaluation failure needs a message.');
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('Evaluation metadata must be an object.');
      const item = { ...publicProposal(state, state.pending), normalized: state.pending.slice(), status: 'failure', message, metadata: structuredClone(metadata) };
      state.history.push(item); state.pending = null;
      return structuredClone(item);
    },
    cancel() { state.cancelled = true; },
    proposal() { return state.pending ? publicProposal(state, state.pending) : null; },
    best() { return bestObservation(state); },
    snapshot() { return structuredClone(state); },
  });
}

export function createOptimizer(input) {
  const config = configuration(input);
  const state = { version: VERSION, config, rng: config.seed >>> 0, initial: [], history: [], pending: null, cancelled: false };
  state.initial = latinHypercube(state, config.initialPoints, config.variables.length);
  return session(state);
}

export function restoreOptimizer(snapshot) {
  const state = structuredClone(snapshot);
  if (!state || state.version !== VERSION) throw new Error('Unsupported optimizer snapshot.');
  state.config = configuration(state.config);
  const dimension = state.config.variables.length;
  const pointValid = point => Array.isArray(point) && point.length === dimension && point.every(value => Number.isFinite(value) && value >= 0 && value <= 1);
  if (!Number.isInteger(state.rng) || state.rng < 0 || state.rng > 0xffffffff
    || !Array.isArray(state.initial) || state.initial.length !== state.config.initialPoints || !state.initial.every(pointValid)
    || !Array.isArray(state.history) || state.history.length > state.config.budget
    || typeof state.cancelled !== 'boolean' || (state.pending !== null && !pointValid(state.pending))) throw new Error('The optimizer snapshot is invalid.');
  for (let i = 0; i < state.history.length; i++) {
    const item = state.history[i];
    if (!item || item.index !== i + 1 || !pointValid(item.normalized) || !['success', 'failure'].includes(item.status)
      || (item.status === 'success' && !Number.isFinite(item.value))
      || (item.status === 'failure' && (typeof item.message !== 'string' || !item.message.trim()))) throw new Error('The optimizer history is invalid.');
    const expected = physicalValues(item.normalized, state.config.variables);
    const names = Object.keys(expected);
    if (!item.parameters || typeof item.parameters !== 'object' || Array.isArray(item.parameters)
      || Object.keys(item.parameters).length !== names.length
      || state.config.variables.some(variable => {
        const value = item.parameters[variable.name];
        return !sameStoredPhysicalValue(value, expected[variable.name], variable) || value < variable.lower || value > variable.upper;
      })) throw new Error('The optimizer history has inconsistent parameter values.');
  }
  if (['adam','adamw'].includes(state.config.strategy)) {
    const expected = adamStep(state.config, state.history, state.initial[0]);
    if (state.pending?.some((v,i) => !samePhysicalValue(v,expected[i]))) throw new Error('Inconsistent pending Adam proposal.');
  }
  if(state.config.strategy==='lbfgs'){
    const next=lbfgs(state.config,state.history,state.initial[0]);
    if(state.pending&&(!next||state.pending.some((v,i)=>Math.abs(v-next[i])>1e-10)))throw new Error('Invalid L-BFGS proposal.');
  }
  if (state.pending && state.history.length >= state.config.budget) throw new Error('The optimizer snapshot exceeds its budget.');
  return session(state);
}
