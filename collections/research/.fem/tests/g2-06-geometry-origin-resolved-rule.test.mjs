import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createModelDocument } from '../js/project-factory.js';
import { compileDeclarativeValidation } from '@fullmeta/module/validation-program/widget.js';
import { validateJsonSchema, validateModelRules } from '@fullmeta/core/model-rust/js/api.js';

import { runtimeSchema } from '@fullmeta/module/annotations/schema-runtime.js';
const schema = runtimeSchema(JSON.parse(await readFile(new URL('../fem.schema.json', import.meta.url), 'utf8')));

test('authored plane-origin quantity rule diagnoses and repairs an unresolved coordinate', async () => {
  const obligations = schema['x-fullmeta-rules'].declarative.obligations;
  const obligation = obligations.find(row => row.id === 'geometry_origin_resolved');
  const parameterObligation = obligations.find(row => row.id === 'parameter_values_resolve');
  assert.ok(obligation, 'the FEM schema authors the plane-origin resolution rule');
  assert.ok(parameterObligation, 'the FEM schema authors the prerequisite parameter-symbol rule');
  assert.deepEqual(obligation.scope, {
    childrenPath: '/features/*',
    nested: [{ path: '/origin/*' }],
    path: '/model/geometry/features/*',
    source: 'root',
    when: {
      type: 'memberOf',
      subject: { field: '/type' },
      other: { literal: ['planeRectangle'] },
    },
  });
  assert.deepEqual(obligation.diagnostic, {
    message: 'Geometry origin components must resolve.',
    path: '',
  });

  const generated = compileDeclarativeValidation([parameterObligation, obligation], { programKey: 'x-fullmeta-rules' });
  const generatedOriginRule = generated.find(rule => JSON.stringify(rule).includes(obligation.diagnostic.message));
  assert.ok(generatedOriginRule, 'the declared origin rule compiles');
  assert.deepEqual(generatedOriginRule.forEachTree, { from: 'root', path: '/model/geometry/features/*' });

  const scenario = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal3d.json', import.meta.url), 'utf8'));
  const contract = scenario.schemaDocument['x-fem-scenario'];
  const profile = contract.profile;
  const model = createModelDocument({
    modelId: 'SchemaPlaneOriginRule',
    profileId: profile.id,
    folder: 'projects/schema_plane_origin_rule',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'tetrahedron',
        formulation: profile.formulations[0],
        starterDefaults: contract.starterDefaults,
      },
    },
  });
  const q = expression => ({ expression, unit: 'm' });
  model.model.geometry.features.push({
    id: 'plane', name: 'Construction plane', type: 'planeRectangle',
    origin: [q('0'), q('0'), q('0')],
    uVector: [q('1'), q('0'), q('0')],
    vVector: [q('0'), q('1'), q('0')],
  });
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the baseline plane is schema-valid');

  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const diagnostics = () => validateModelRules(model, {}, isolatedSchema);
  assert.deepEqual(diagnostics(), [], 'the resolved plane origin passes the authored rule');

  model.model.geometry.features[0].origin[0] = q('missingOriginSymbol');
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the unresolved expression remains structurally editable');
  const expected = '$.model.geometry.features[0].origin[0]: Geometry origin components must resolve.: unknown symbol “missingOriginSymbol”.';
  assert.deepEqual(diagnostics(), [expected], 'the isolated generated rule reports the exact origin diagnostic');

  model.model.geometry.features[0].origin[0] = q('0.25');
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the repaired origin remains schema-valid');
  assert.deepEqual(diagnostics(), [], 'repair clears the authored-rule diagnostic');
});
