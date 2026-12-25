import '../../../tests/helpers/browser-dom.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createOperationProgressState } from '@fullmeta/module/model-editor/operation-progress.js';
import { createDocumentController } from '@fullmeta/module/model-editor/widget.js';

test('G5 mounted operation strip transitions from indeterminate to proportional count and settled completion', () => {
  const host = document.createElement('div');
  host.innerHTML = '<section id="operation-panel"><div id="operation-progress"><strong id="operation-progress-title"></strong><span id="operation-progress-message"></span><div><div id="operation-progress-fill"></div></div><span id="operation-progress-count"></span><span id="operation-progress-detail"></span><span id="operation-progress-time"></span><button id="stop-operation"></button></div></section>';
  document.body.append(host);
  const events = [];
  const context = {
    $: selector => host.querySelector(selector), operationProgress: createOperationProgressState(),
    restoredOperationView: null, updateBuildButtons() { events.push('buttons'); },
  };
  Object.assign(context, createDocumentController(context));
  const startedAt = Date.now() - 61_000;
  try {
    context.beginOperationProgress({ id: 'progress-21', kind: 'study', label: 'Run Study', message: 'Preparing', startedAt, cancellable: false });
    const panel = context.$('#operation-panel'), bar = context.$('#operation-progress'), fill = context.$('#operation-progress-fill');
    assert.equal(panel.hidden, false);
    assert.equal(bar.dataset.indeterminate, 'true', 'unknown total starts with the indeterminate presentation');
    assert.equal(context.$('#operation-progress-message').textContent, 'Preparing');
    assert.equal(context.$('#operation-progress-time').textContent, 'Elapsed 01:01');

    context.updateOperationProgress('progress-21', { message: 'Assembling', detail: 'Frequency 1 of 21', completed: 1, total: 21, progress: 100 / 21 });
    assert.equal(bar.dataset.indeterminate, 'false');
    assert.ok(Math.abs(Number.parseFloat(fill.style.width) - 100 / 21) < 0.001, 'one of 21 cases maps to about 4.8% proportional fill');
    assert.equal(context.$('#operation-progress-count').textContent, '1 / 21');
    assert.equal(context.$('#operation-progress-message').textContent, 'Assembling');
    assert.equal(context.$('#operation-progress-detail').textContent, 'Frequency 1 of 21');
    assert.equal(context.$('#operation-progress-time').textContent, 'Elapsed 01:01', 'stage updates preserve elapsed time from operation start');

    context.finishOperationProgress('progress-21', { message: 'Completed' });
    assert.equal(bar.dataset.state, 'success');
    assert.equal(fill.style.width, '100%');
    assert.equal(context.$('#operation-progress-message').textContent, 'Completed');
    assert.equal(context.$('#stop-operation').hidden, true);
    assert.equal(events.length, 2, 'operation start and finish refresh build availability');

    for (const state of ['error', 'cancelled']) {
      const id = `progress-${state}`;
      context.beginOperationProgress({ id, kind: 'study', label: 'Run Study', startedAt, cancellable: true });
      context.updateOperationProgress(id, { completed: 1, total: 21, progress: 100 / 21 });
      context.finishOperationProgress(id, { state, message: state });
      assert.equal(bar.dataset.state, state);
      assert.ok(Math.abs(Number.parseFloat(fill.style.width) - 100 / 21) < 0.001,
        `${state} retains its last reported partial progress instead of appearing successful`);
    }
    assert.equal(events.length, 6, 'each operation start and finish refreshes build availability');
  } finally {
    if (context.operationProgress.isBusy()) context.finishOperationProgress('progress-21', { state: 'cancelled' });
    host.remove();
  }
});
