import { nativeValue } from '../../../tests/helpers/browser-dom.js';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import React from '@fullmeta/module/shared/react/react-runtime.js';
import { mountWidget as mountReferenceSelector } from '@fullmeta/module/widgets/reference-selector/widget.js';
import { createApplicationPackage } from '../package.js';

const schema = JSON.parse(await readFile(new URL('../fem.schema.json', import.meta.url), 'utf8'));
const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const materialReference = schema.properties.model.properties.materials.items.properties.selectionId;

test('G2-06 mounted material reference retains a wrong-entity target and offers only repairable domains', () => {
  const model = {
    scenario: { profileId: 'acoustic-3d', dimension: 3, physics: 'acoustics' },
    model: {
      selections: [
        { id: 'volume', name: 'Volume', entity: 'domain', addresses: [] },
        { id: 'wall', name: 'Wall', entity: 'boundary', addresses: [] },
      ],
      materials: [{ id: 'material', name: 'Material', selectionId: 'wall' }],
    },
  };
  const reference = materialReference['x-fullmeta-modelReference'];
  assert.deepEqual(reference.targetSchema, {
    properties: { entity: { const: 'domain' } }, required: ['entity'], type: 'object',
  });
  const options = app.referenceOptions({
    reference,
    currentValue: 'wall',
    fieldLabel: 'domain selection',
    fieldUi: {},
    model,
    settingsDraft: { id: 'material', selectionId: 'wall' },
    formatChoiceLabel: (_template, item) => item.name,
    formatItemLabel: item => item.name,
  });
  assert.deepEqual(options.map(option => option.value), ['', 'volume', 'wall']);
  assert.equal(options[1].label, 'Volume');
  assert.equal(options[2].label, 'Unknown (wall)');
  assert.equal(options[2].unavailable, true,
    'the valid but ineligible boundary target remains visible as an unavailable saved value');

  const path = ['model', 'materials', 0, 'selectionId'];
  const table = document.createElement('table');
  const container = table.createTBody();
  document.body.append(table);
  const commands = [];
  let mounted;
  try {
    React.act(() => {
      mounted = mountReferenceSelector(container, {
        label: 'domain selection',
        value: 'wall',
        path,
        schema: materialReference,
        options,
        onCommand: command => commands.push(command),
      });
    });
    const select = container.querySelector('select[aria-label="domain selection"]');
    assert.ok(select);
    assert.equal(select.value, 'wall');
    assert.deepEqual([...select.options].map(option => option.textContent), [
      'Choose domain selection…', 'Volume', 'Unknown (wall)',
    ]);

    React.act(() => nativeValue(select, 'volume'));
    assert.deepEqual(commands, [{
      type: 'field.change',
      path,
      value: 'volume',
      rawValue: 'volume',
      valueType: 'string',
    }]);
  } finally {
    if (mounted) React.act(() => mounted.dispose());
    table.remove();
  }
});
