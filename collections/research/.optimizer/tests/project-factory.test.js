import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateJsonSchema } from '@fullmeta/core/model-rust/js/api.js';
import { draftWithOptionalField } from '@fullmeta/module/runtime/field-commands.js';
import { createOptimizerProject } from '../project-factory.js';

const schema = JSON.parse(await readFile(new URL('../optimizer.schema.json', import.meta.url), 'utf8'));

test('new optimizer tasks start valid and single-case; multi-case remains editable', () => {
  const project = createOptimizerProject(schema, { modelId: 'Example', folder: 'projects/Example' });
  assert.deepEqual(validateJsonSchema(project, schema), []);
  assert.equal(Object.hasOwn(project.model.cases, 'evaluationCases'), false);
  const template = schema.properties.model.properties.cases.properties.evaluationCases.default;
  const draft = draftWithOptionalField(project.model, { path: ['cases','evaluationCases'], present: true },
    { defaultAtPath: () => structuredClone(template) });
  assert.deepEqual(draft.cases.evaluationCases.values, [1, 5]);
  assert.ok(validateJsonSchema({ ...project, model: draft }, schema).length > 0);
  draft.cases.evaluationCases.parameter = 'core';
  assert.deepEqual(validateJsonSchema({ ...project, model: draft }, schema), []);
  assert.equal(Object.hasOwn(project.model.cases, 'evaluationCases'), false);
});

test('an optimizer model can be created in an existing nested task folder', () => {
  const project = createOptimizerProject(schema, { modelId: 'Working', folder: 'projects/paper/Study' });
  assert.deepEqual(validateJsonSchema(project, schema), []);
  assert.equal(project['x-fullmeta-schema'], '../../../applications/optimizer/optimizer.schema.json');
  assert.throws(() => createOptimizerProject(schema, { modelId: 'Working', folder: 'projects/paper/../escape' }), /project folder/);
  assert.throws(() => createOptimizerProject(schema, { modelId: 'Working', folder: 'projects/Other' }), /project folder/);
});
