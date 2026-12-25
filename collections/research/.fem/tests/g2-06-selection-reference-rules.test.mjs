import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createModelDocument } from '../js/project-factory.js';
import { compileDeclarativeValidation } from '@fullmeta/module/validation-program/widget.js';
import { validateJsonSchema, validateModelRules } from '@fullmeta/core/model-rust/js/api.js';

import { runtimeSchema } from '@fullmeta/module/annotations/schema-runtime.js';
const schema = runtimeSchema(JSON.parse(await readFile(new URL('../fem.schema.json', import.meta.url), 'utf8')));

test('generic selection-reference rules isolate and repair stale FEM targets', async () => {
  const contract = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal3d.json', import.meta.url), 'utf8'));
  const profile = contract.schemaDocument['x-fem-scenario'].profile;
  const model = createModelDocument({
    modelId: 'G206SelectionReferenceRepair',
    profileId: profile.id,
    folder: 'projects/G206SelectionReferenceRepair',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'tetrahedron',
        formulation: profile.formulations[0],
        starterDefaults: contract.schemaDocument['x-fem-scenario'].starterDefaults,
      },
    },
  });
  model.model.geometry.features.push({
    id: 'block', name: 'Block', type: 'box',
    position: [0, 0, 0].map(value => ({ expression: String(value), unit: 'm' })),
    size: [1, 1, 1].map(value => ({ expression: String(value), unit: 'm' })),
  });
  model.model.selections.push(
    { id: 'volume', name: 'Volume', entity: 'domain', addresses: [{ membership: { block: 'inside' } }] },
    { id: 'wall', name: 'Wall', entity: 'boundary', addresses: [{ membership: { block: 'boundary' } }] },
  );
  model.model.physics.domainSelectionIds = ['volume'];
  model.model.materials.push({ id: 'material1', name: 'Material', selectionId: 'volume' });
  model.model.integrationOperators.push({ id: 'integration1', name: 'Integral', selectionId: 'volume' });
  model.model.mesh.meshSizeControls.push({
    id: 'meshControl1', name: 'Boundary mesh size', selectionId: 'wall',
    size: { expression: '0.01', unit: 'm' },
  });
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the baseline references use schema-valid FEM row shapes');

  const cases = [
    {
      ruleId: 'material_selection_exists', path: '/model/materials/*', rowPath: ['materials', 0],
      field: 'selectionId', validTarget: 'volume', invalidTarget: 'missingVolume',
      message: 'A material target must identify an existing selection.',
    },
    {
      ruleId: 'integration_selection_exists', path: '/model/integrationOperators/*', rowPath: ['integrationOperators', 0],
      field: 'selectionId', validTarget: 'volume', invalidTarget: 'missingIntegrationTarget',
      message: 'An integration operator must reference an existing selection.',
    },
    {
      ruleId: 'mesh_control_target_exists', path: '/model/mesh/meshSizeControls/*', rowPath: ['mesh', 'meshSizeControls', 0],
      field: 'selectionId', validTarget: 'wall', invalidTarget: 'missingMeshTarget',
      message: 'A mesh size control must reference an existing selection.',
    },
  ];

  for (const item of cases) {
    const obligation = schema['x-fullmeta-rules'].declarative.obligations.find(rule => rule.id === item.ruleId);
    assert.ok(obligation, `${item.ruleId} is authored`);
    assert.deepEqual(obligation.scope.path, item.path);
    assert.deepEqual(obligation.diagnostic, { message: item.message, path: `/${item.field}` });
    assert.deepEqual(obligation.constraint, {
      other: { path: '/model/selections/*/id', source: 'root' },
      subject: { field: `/${item.field}` },
      type: 'memberOf',
    });

    const generated = compileDeclarativeValidation([obligation], { programKey: 'x-fullmeta-rules' });
    assert.equal(generated.length, 1);
    assert.deepEqual(generated[0].forEach, { from: 'root', path: item.path });
    assert.ok(generated[0].rules.some(rule => rule.assert?.op === 'all'
      && rule.assert.args?.some(argument => argument.op === 'contains')),
    `${item.ruleId} generates selection-ID membership validation`);
    assert.equal(generated[0].rules.find(rule => rule.assert)?.message, item.message);

    const isolatedSchema = {
      ...schema,
      'x-fullmeta-rules': {
        version: schema['x-fullmeta-rules'].version,
        maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
        rules: generated,
      },
    };
    const row = item.rowPath.reduce((value, part) => value[part], model.model);
    row[item.field] = item.invalidTarget;
    const expected = `$.model.${item.rowPath.join('.').replace(/\.(\d+)$/, '[$1]')}.${item.field}: ${item.message}`;
    assert.deepEqual(validateModelRules(model, {}, isolatedSchema), [expected],
      `${item.ruleId} reports only its stale target at the declared field`);
    row[item.field] = item.validTarget;
    assert.deepEqual(validateJsonSchema(model, schema), [], `${item.ruleId} repair keeps the full document shape valid`);
    assert.deepEqual(validateModelRules(model, {}, isolatedSchema), [], `${item.ruleId} clears after reference repair`);
  }
});
