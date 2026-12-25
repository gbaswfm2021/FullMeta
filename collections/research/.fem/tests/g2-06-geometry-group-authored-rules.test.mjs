import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { compileDeclarativeValidation } from '@fullmeta/module/validation-program/widget.js';
import { validateJsonSchema, validateModelRules } from '@fullmeta/core/model-rust/js/api.js';
import { createApplicationPackage } from '../package.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);
const app = await createApplicationPackage({ schemaUrl });
const schema = JSON.parse(await readFile(schemaUrl, 'utf8'));
const profiles = ['acoustic-2d', 'acoustic-3d', 'em-2d', 'em-3d', 'elastic-2d', 'elastic-3d', 'thermal-2d', 'thermal-3d'];

function isolatedRules(ids) {
  const obligations = ids.map(id => {
    const obligation = schema['x-fullmeta-rules'].declarative.obligations.find(rule => rule.id === id);
    assert.ok(obligation, `${id} is authored in the FEM schema`);
    return obligation;
  });
  const generated = compileDeclarativeValidation(obligations, { programKey: 'x-fullmeta-rules' });
  assert.equal(generated.length, ids.length, 'each authored rule generates one validator');
  return {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
}

const groupRules = isolatedRules(['geometry_group_children', 'geometry_group_domain_children']);

function feature(type, id, dimension) {
  const q = (expression, unit = 'm') => ({ expression, unit });
  if (type === 'rectangle') return {
    id, name: id, type,
    position: [q('0'), q('0')], size: [q('1'), q('1')],
  };
  if (type === 'box') return {
    id, name: id, type,
    position: [q('0'), q('0'), q('0')], size: [q('1'), q('1'), q('1')],
  };
  if (type === 'lineSegment') return {
    id, name: id, type,
    start: [q('0'), q('0')], end: [q('1'), q('0')],
  };
  throw new Error(`unsupported test feature ${type} in ${dimension}D`);
}

test('G2-06 schema-authored geometry-group diagnostics are semantic and clear on targeted repair', () => {
  for (const [index, profileId] of profiles.entries()) {
    const model = app.createModelDocument({
      modelId: `G206GeometryGroupRules${index}`,
      profileId,
      folder: `projects/G206GeometryGroupRules/${profileId}`,
    });
    const dimension = model.scenario.dimension;
    const primitiveType = dimension === 2 ? 'rectangle' : 'box';
    const oneChildGroup = {
      id: 'group', name: 'Group', type: 'union',
      features: [feature(primitiveType, 'firstDomain', dimension)],
    };
    model.model.geometry.features.push(oneChildGroup);

    assert.deepEqual(validateJsonSchema(model, schema), [], `${profileId}: deficient child count is structurally editable`);
    const minCountDiagnostic = `$.model.geometry.features[0].features: A geometry union or intersection must contain at least two features.`;
    assert.deepEqual(validateModelRules(model, {}, groupRules), [minCountDiagnostic], `${profileId}: minimum-child rule is isolated`);

    oneChildGroup.features.push(feature(primitiveType, 'secondDomain', dimension));
    assert.deepEqual(validateJsonSchema(model, schema), [], `${profileId}: adding a domain feature retains schema-valid row shapes`);
    assert.deepEqual(validateModelRules(model, {}, groupRules), [], `${profileId}: targeted minimum-child repair clears the semantic diagnostic`);
  }

  const model = app.createModelDocument({
    modelId: 'G206GeometryConstructionChild', profileId: 'acoustic-2d', folder: 'projects/G206GeometryConstructionChild',
  });
  const group = {
    id: 'group', name: 'Group', type: 'union',
    features: [feature('lineSegment', 'constructionEdge', 2), feature('rectangle', 'domain', 2)],
  };
  model.model.geometry.features.push(group);
  assert.deepEqual(validateJsonSchema(model, schema), [], 'construction children remain editable schema data');
  const constructionDiagnostic = `$.model.geometry.features[0].features[0].type: Construction geometry cannot be a child of a domain group.`;
  assert.deepEqual(validateModelRules(model, {}, groupRules), [constructionDiagnostic], 'the group rule flags only the construction child');

  group.features[0] = feature('rectangle', 'replacementDomain', 2);
  assert.deepEqual(validateJsonSchema(model, schema), [], 'replacing the offending child preserves valid geometry data');
  assert.deepEqual(validateModelRules(model, {}, groupRules), [], 'the targeted construction-child repair clears its semantic diagnostic');
});
