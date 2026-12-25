import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createModelDocument } from '../js/project-factory.js';
import { compileDeclarativeValidation } from '@fullmeta/module/validation-program/widget.js';
import { validateJsonSchema, validateModelRules } from '@fullmeta/core/model-rust/js/api.js';

import { runtimeSchema } from '@fullmeta/module/annotations/schema-runtime.js';
const schema = runtimeSchema(JSON.parse(await readFile(new URL('../fem.schema.json', import.meta.url), 'utf8')));

test('authored geometry-end quantity rule diagnoses and repairs an unresolved line endpoint', async () => {
  const obligation = schema['x-fullmeta-rules'].declarative.obligations
    .find(row => row.id === 'geometry_end_resolved');
  assert.ok(obligation, 'the FEM schema authors the line-end quantity resolution rule');
  assert.deepEqual(obligation.scope, {
    childrenPath: '/features/*',
    nested: [{ path: '/end/*' }],
    path: '/model/geometry/features/*',
    source: 'root',
    when: {
      type: 'memberOf',
      subject: { field: '/type' },
      other: { literal: ['lineSegment'] },
    },
  });
  assert.deepEqual(obligation.diagnostic, {
    message: 'Geometry end components must resolve.',
    path: '',
  });

  const parameterObligation = schema['x-fullmeta-rules'].declarative.obligations
    .find(row => row.id === 'parameter_values_resolve');
  assert.ok(parameterObligation, 'the prerequisite parameter-symbol declaration is authored in the FEM schema');
  const generated = compileDeclarativeValidation([parameterObligation, obligation], { programKey: 'x-fullmeta-rules' });
  assert.ok(generated.length >= 2);
  const generatedEndRule = generated.find(rule => JSON.stringify(rule).includes(obligation.diagnostic.message));
  assert.ok(generatedEndRule);
  assert.deepEqual(generatedEndRule.forEachTree, { from: 'root', path: '/model/geometry/features/*' });

  const scenario = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal2d.json', import.meta.url), 'utf8'));
  const contract = scenario.schemaDocument['x-fem-scenario'];
  const profile = contract.profile;
  const model = createModelDocument({
    modelId: 'SchemaGeometryEndRule',
    profileId: profile.id,
    folder: 'projects/schema_geometry_end_rule',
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
    id: 'segment', name: 'Line segment', type: 'lineSegment',
    start: [q('0'), q('0')],
    end: [q('1'), q('0')],
  });
  assert.equal(model.scenario.dimension, 2);
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the baseline line remains schema-valid');

  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const diagnostics = () => validateModelRules(model, {}, isolatedSchema);
  assert.deepEqual(diagnostics(), [], 'the resolved endpoint passes the authored rule');

  model.model.geometry.features[0].end[0] = q('missingEndSymbol');
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the unresolved expression remains structurally editable');
  const expected = '$.model.geometry.features[0].end[0]: Geometry end components must resolve.: unknown symbol “missingEndSymbol”.';
  assert.deepEqual(diagnostics(), [expected], 'the isolated generated rule reports the exact endpoint diagnostic');

  model.model.geometry.features[0].end[0] = q('0.75');
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the repaired endpoint remains schema-valid');
  assert.deepEqual(diagnostics(), [], 'repair clears the authored-rule diagnostic');
});
