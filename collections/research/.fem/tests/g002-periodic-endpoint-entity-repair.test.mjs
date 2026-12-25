import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compileDeclarativeValidation } from '@fullmeta/module/validation-program/widget.js';
import { createModelDocument } from '../js/project-factory.js';
import { validateJsonSchema, validateModelRules } from '@fullmeta/core/model-rust/js/api.js';

const schema = JSON.parse(readFileSync(new URL('../fem.schema.json', import.meta.url), 'utf8'));
const thermal3d = JSON.parse(readFileSync(new URL('../fem-rust/src/scenarios/thermal3d.json', import.meta.url), 'utf8'));

test('G0-02 periodic upper endpoint rejects an existing domain selection and clears after entity repair', () => {
  const profile = thermal3d.schemaDocument['x-fem-scenario'].profile;
  const model = createModelDocument({
    modelId: 'G002PeriodicUpperEndpointEntityRepair',
    profileId: profile.id,
    folder: 'projects/G002PeriodicUpperEndpointEntityRepair',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'tetrahedron',
        formulation: profile.formulations[0],
        starterDefaults: thermal3d.schemaDocument['x-fem-scenario'].starterDefaults,
      },
    },
  });
  model.model.geometry.features.push({
    id: 'block', name: 'Block', type: 'box',
    position: [0, 0, 0].map(value => ({ expression: String(value), unit: 'm' })),
    size: [1, 1, 1].map(value => ({ expression: String(value), unit: 'm' })),
  });
  model.model.selections.push(
    { id: 'lower', name: 'Lower boundary', entity: 'boundary', addresses: [{ membership: { block: 'boundary' } }] },
    { id: 'upper', name: 'Upper domain selection', entity: 'domain', addresses: [{ membership: { block: 'inside' } }] },
  );
  model.model.mesh.periodicPairs.push({
    id: 'pairY', name: 'Periodic Y', lowerSelectionId: 'lower', upperSelectionId: 'upper',
    translation: [0, 1, 0].map(value => ({ expression: String(value), unit: 'm' })),
  });

  assert.deepEqual(validateJsonSchema(model, schema), [],
    'an existing but wrong-entity endpoint remains structurally editable');
  const obligation = schema['x-fullmeta-rules'].declarative.obligations
    .find(row => row.id === 'periodic_selection_boundary');
  assert.ok(obligation, 'the periodic endpoint entity contract is authored in FEM schema');
  assert.deepEqual(obligation.diagnostic, {
    message: 'A periodic endpoint must identify a boundary selection.',
    path: '/entity',
  });
  const generated = compileDeclarativeValidation([obligation], { programKey: 'x-fullmeta-rules' });
  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const diagnostics = () => validateModelRules(model, {}, isolatedSchema);
  const expected = '$.model.selections[1].entity: A periodic endpoint must identify a boundary selection.';
  assert.deepEqual(diagnostics(), [expected],
    'the existing upper selection is rejected for its entity at the selection field');

  model.model.selections[1].entity = 'boundary';
  model.model.selections[1].addresses[0].membership.block = 'boundary';
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the repaired row remains structurally valid');
  assert.deepEqual(diagnostics(), [], 'repairing entity and membership clears the isolated endpoint diagnostic');
});
