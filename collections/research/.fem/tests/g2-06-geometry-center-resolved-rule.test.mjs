import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createModelDocument } from '../js/project-factory.js';
import { compileDeclarativeValidation } from '@fullmeta/module/validation-program/widget.js';
import { validateJsonSchema, validateModelRules } from '@fullmeta/core/model-rust/js/api.js';

import { runtimeSchema } from '@fullmeta/module/annotations/schema-runtime.js';
const schema = runtimeSchema(JSON.parse(await readFile(new URL('../fem.schema.json', import.meta.url), 'utf8')));

test('authored geometry-center quantity rule diagnoses and repairs an unresolved circle center', async () => {
  const obligations = schema['x-fullmeta-rules'].declarative.obligations;
  const obligation = obligations.find(row => row.id === 'geometry_center_resolved');
  const parameterObligation = obligations.find(row => row.id === 'parameter_values_resolve');
  assert.ok(obligation, 'the FEM schema authors the circle-center resolution rule');
  assert.ok(parameterObligation, 'the prerequisite parameter-symbol declaration is authored in the FEM schema');
  assert.deepEqual(obligation.scope, {
    childrenPath: '/features/*',
    nested: [{ path: '/center/*' }],
    path: '/model/geometry/features/*',
    source: 'root',
    when: {
      type: 'memberOf',
      subject: { field: '/type' },
      other: { literal: ['circle', 'circleCurve', 'diskSurface'] },
    },
  });
  assert.deepEqual(obligation.diagnostic, {
    message: 'Geometry center components must resolve.',
    path: '',
  });

  const generated = compileDeclarativeValidation([parameterObligation, obligation], { programKey: 'x-fullmeta-rules' });
  const generatedCenterRule = generated.find(rule => JSON.stringify(rule).includes(obligation.diagnostic.message));
  assert.ok(generatedCenterRule, 'the declared circle-center rule compiles');
  assert.deepEqual(generatedCenterRule.forEachTree, { from: 'root', path: '/model/geometry/features/*' });

  const scenario = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal2d.json', import.meta.url), 'utf8'));
  const contract = scenario.schemaDocument['x-fem-scenario'];
  const profile = contract.profile;
  const model = createModelDocument({
    modelId: 'SchemaGeometryCenterRule',
    profileId: profile.id,
    folder: 'projects/schema_geometry_center_rule',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'triangle',
        formulation: profile.formulations[0],
        starterDefaults: contract.starterDefaults,
      },
    },
  });
  const q = expression => ({ expression, unit: 'm' });
  model.model.geometry.features.push({
    id: 'circle', name: 'Circle', type: 'circle',
    center: [q('0.5'), q('0.5')],
    radius: q('0.25'),
  });
  assert.equal(model.scenario.dimension, 2);
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the baseline circle remains schema-valid');

  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const diagnostics = () => validateModelRules(model, {}, isolatedSchema);
  assert.deepEqual(diagnostics(), [], 'resolved center coordinates pass the authored rule');

  model.model.geometry.features[0].center[1] = q('missingCenterSymbol');
  assert.deepEqual(validateJsonSchema(model, schema), [], 'an unresolved center expression remains structurally editable');
  const expected = '$.model.geometry.features[0].center[1]: Geometry center components must resolve.: unknown symbol “missingCenterSymbol”.';
  assert.deepEqual(diagnostics(), [expected], 'the isolated generated rule reports the exact center diagnostic');

  model.model.geometry.features[0].center[1] = q('0.75');
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the repaired center remains schema-valid');
  assert.deepEqual(diagnostics(), [], 'repair clears the authored-rule diagnostic');
});
