import test from 'node:test';
import assert from 'node:assert/strict';
import { createOptimizer, restoreOptimizer } from '../optimizer.js';

const config = { variables: [{ name: 'x', lower: -2, upper: 3 }], budget: 14, initialPoints: 3, seed: 15 };
function run(settings, objective) {
  const optimizer = createOptimizer(settings);
  let next;
  while ((next = optimizer.ask())) optimizer.tell(objective(next.parameters));
  return optimizer;
}

test('minimizes and maximizes a smooth objective within the declared budget', () => {
  const minimum = run(config, ({ x }) => (x - 0.71) ** 2);
  assert.ok(minimum.best().value < 0.002, `minimum was ${minimum.best().value}`);
  assert.equal(minimum.snapshot().history.length, config.budget);
  const maximum = run({ ...config, direction: 'maximize' }, ({ x }) => 1 - (x + 0.42) ** 2);
  assert.ok(maximum.best().value > 0.998, `maximum was ${maximum.best().value}`);
  for (const result of maximum.snapshot().history) assert.ok(result.parameters.x >= -2 && result.parameters.x <= 3);
});

test('handles two parameters and logarithmic ranges', () => {
  const optimizer = run({ variables: [{ name: 'x', lower: -1, upper: 1 }, { name: 'k', lower: 0.1, upper: 100, scale: 'log' }], budget: 30, initialPoints: 5, seed: 8 },
    ({ x, k }) => (x - 0.2) ** 2 + (Math.log10(k) - 0.4) ** 2);
  assert.ok(optimizer.best().value < 0.06, `two-dimensional minimum was ${optimizer.best().value}`);
  for (const item of optimizer.snapshot().history) assert.ok(item.parameters.k >= 0.1 && item.parameters.k <= 100);
});

test('is repeatable and resumes the exact same sequence, including a pending evaluation', () => {
  const first = createOptimizer(config);
  for (let i = 0; i < 5; i++) { const point = first.ask(); first.tell((point.parameters.x - 0.3) ** 2); }
  const pending = first.ask();
  const resumed = restoreOptimizer(JSON.parse(JSON.stringify(first.snapshot())));
  assert.throws(() => resumed.ask(), /pending/);
  first.tell((pending.parameters.x - 0.3) ** 2);
  resumed.tell((pending.parameters.x - 0.3) ** 2);
  while (true) {
    const left = first.ask(), right = resumed.ask();
    assert.deepEqual(left, right);
    if (!left) break;
    const value = (left.parameters.x - 0.3) ** 2;
    first.tell(value); resumed.tell(value);
  }
  assert.deepEqual(first.snapshot(), resumed.snapshot());
  assert.deepEqual(run(config, ({ x }) => (x - 0.3) ** 2).snapshot(), first.snapshot());
});

test('counts failed evaluations, preserves diagnostics, and never fits them as observations', () => {
  const optimizer = createOptimizer({ ...config, budget: 4, initialPoints: 2 });
  optimizer.ask();
  optimizer.fail('solver did not converge', { runId: 'run-1' });
  for (let i = 0; i < 3; i++) { const point = optimizer.ask(); optimizer.tell(point.parameters.x ** 2); }
  assert.equal(optimizer.ask(), null);
  const history = optimizer.snapshot().history;
  assert.equal(history.length, 4);
  assert.equal(history[0].message, 'solver did not converge');
  assert.equal(history[0].metadata.runId, 'run-1');
  assert.equal(history.filter(item => item.status === 'success').length, 3);
});

test('rejects invalid bounds, nonfinite values, corrupted snapshots, and concurrent proposals', () => {
  assert.throws(() => createOptimizer({ ...config, variables: [{ name: 'k', lower: 0, upper: 1, scale: 'log' }] }), /scale/);
  assert.throws(() => createOptimizer({ ...config, variables: [{ name: 'x', lower: 1, upper: 1 }] }), /bounds/);
  const optimizer = createOptimizer(config);
  optimizer.ask();
  assert.throws(() => optimizer.ask(), /pending/);
  assert.throws(() => optimizer.tell(NaN), /finite/);
  optimizer.tell(1);
  const corrupted = optimizer.snapshot();
  corrupted.history[0].parameters.x += 1;
  assert.throws(() => restoreOptimizer(corrupted), /inconsistent/);
  optimizer.cancel();
  assert.throws(() => optimizer.ask(), /cancelled/);
});

test('restores a saved physical value that differs from recomputation by one floating-point step', () => {
  const optimizer = createOptimizer({
    variables: [{ name: 'driveHz', lower: 60, upper: 110 }],
    budget: 1, initialPoints: 1, seed: 1,
  });
  optimizer.ask();
  optimizer.tell(2.71973703529464);
  const saved = JSON.parse(JSON.stringify(optimizer.snapshot()));
  // Values observed after a browser-to-host JSON round trip in the acoustic run.
  saved.history[0].normalized = [0.8235948588699102];
  saved.history[0].parameters.driveHz = 101.17974294349553;
  assert.equal(restoreOptimizer(saved).best().parameters.driveHz, 101.17974294349553);

  const changed = structuredClone(saved);
  changed.history[0].parameters.driveHz += 1e-8;
  assert.throws(() => restoreOptimizer(changed), /inconsistent/);
  const extra = structuredClone(saved);
  extra.history[0].parameters.unexpected = 1;
  assert.throws(() => restoreOptimizer(extra), /inconsistent/);
  const outside = structuredClone(saved);
  outside.history[0].normalized = [1];
  outside.history[0].parameters.driveHz = 110.00000000000001;
  assert.throws(() => restoreOptimizer(outside), /inconsistent/);
});

test('retired method is rejected',()=>assert.throws(()=>createOptimizer({...config,strategy:'random'}),/Bayesian/));

test('objective rescaling does not change the Bayesian search sequence', () => {
  const settings = { ...config, seed: 42, budget: 10 };
  const normal = createOptimizer(settings), small = createOptimizer(settings), large = createOptimizer(settings);
  for (let i = 0; i < settings.budget; i++) {
    const a = normal.ask(), b = small.ask(), c = large.ask();
    assert.deepEqual(a, b);
    assert.deepEqual(a, c);
    const value = (a.parameters.x - 0.28) ** 2;
    normal.tell(value); small.tell(1e-15 * value); large.tell(1e150 * value);
  }
});

test('a result arriving after cancellation cannot alter the history', () => {
  const optimizer = createOptimizer(config);
  optimizer.ask();
  optimizer.cancel();
  assert.throws(() => optimizer.tell(3), /cancelled/);
  assert.throws(() => optimizer.fail('late failure'), /cancelled/);
  assert.equal(optimizer.snapshot().history.length, 0);
});

test('considers bounded-domain endpoints on a monotone objective', () => {
  const optimizer = run({ variables: [{ name: 'x', lower: 0, upper: 1 }], budget: 10, initialPoints: 3, seed: 12 }, ({ x }) => x);
  assert.equal(optimizer.best().parameters.x, 0);
  assert.equal(optimizer.best().value, 0);
});
