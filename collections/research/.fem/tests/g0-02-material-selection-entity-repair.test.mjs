import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createModelDocument } from '../js/project-factory.js';
import { compileDeclarativeValidation } from '@fullmeta/module/validation-program/widget.js';
import { validateJsonSchema, validateModelRules } from '@fullmeta/core/model-rust/js/api.js';

const schema = JSON.parse(await readFile(new URL('../fem.schema.json', import.meta.url), 'utf8'));
const contract = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal3d.json', import.meta.url), 'utf8'));

test('G0-02 material target rejects an existing boundary selection and repairs to a domain', () => {
  const scenario = contract.schemaDocument['x-fem-scenario'];
  const profile = scenario.profile;
  const model = createModelDocument({
    modelId: 'G002MaterialSelectionEntityRepair',
    profileId: profile.id,
    folder: 'projects/G002MaterialSelectionEntityRepair',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'tetrahedron',
        formulation: profile.formulations[0],
        starterDefaults: scenario.starterDefaults,
      },
    },
  });
  model.model.geometry.features.push({
    id: 'solid', name: 'Solid', type: 'box',
    position: [0, 0, 0].map(value => ({ expression: String(value), unit: 'm' })),
    size: [1, 1, 1].map(value => ({ expression: String(value), unit: 'm' })),
  });
  model.model.selections.push(
    { id: 'volume', name: 'Volume', entity: 'domain', addresses: [{ membership: { solid: 'inside' } }] },
    { id: 'wall', name: 'Wall', entity: 'boundary', addresses: [{ membership: { solid: 'boundary' } }] },
  );
  model.model.physics.domainSelectionIds = ['volume'];
  const material = { id: 'material', name: 'Material', selectionId: 'wall' };
  for (const property of scenario.materials.properties) material[property.key] = structuredClone(property.default);
  model.model.materials.push(material);

  assert.deepEqual(validateJsonSchema(model, schema), [], 'the bad target is structurally editable');
  const obligation = schema['x-fullmeta-rules'].declarative.obligations
    .find(row => row.id === 'material_selection_domain');
  assert.ok(obligation, 'the material entity-kind constraint is authored in FEM schema');
  const generated = compileDeclarativeValidation([obligation], { programKey: 'x-fullmeta-rules' });
  assert.equal(generated.length, 1);
  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const diagnostics = () => validateModelRules(model, {}, isolatedSchema);

  assert.deepEqual(diagnostics(), [
    '$.model.selections[1].entity: A material target must be a domain selection.',
  ], 'an existing boundary target gets one exact entity diagnostic');

  model.model.materials[0].selectionId = 'volume';
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the repaired target remains structurally valid');
  assert.deepEqual(diagnostics(), [], 'choosing the existing domain target clears the entity diagnostic');
});
