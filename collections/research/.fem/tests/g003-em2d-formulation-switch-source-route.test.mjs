import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const scenario = read('../fem-rust/src/scenarios/em2d.json').schemaDocument['x-fem-scenario'];
const physics = read('../fem-rust/src/scenarios/em2d.json').schemaDocument['x-fem-physics'];
const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G0-03/G2-08 reopening Physics after changing EM2D formulation routes current source defaults', () => {
  assert.deepEqual(scenario.profile.formulations, ['Ez', 'Hz', 'Full'],
    'the selector offers both decoupled polarizations and Full polarization');

  const model = app.createModelDocument({
    modelId: 'G003Em2dFormulationSwitch',
    profileId: 'em-2d',
    folder: 'projects/G003Em2dFormulationSwitch',
  });
  model.model.selections.push({ id: 'domain', name: 'Domain', entity: 'domain' });
  model.model.physics.domainSelectionIds = ['domain'];
  let id = 0;

  for (const formulation of scenario.profile.formulations) {
    model.model.physics.formulation = formulation;
    const plan = app.treeActionPlans({
      model,
      dimension: model.scenario.dimension,
      makeId: prefix => `${prefix}_switch_${++id}`,
      makeName: (_path, name) => name,
      cloneItem: item => structuredClone(item),
    });
    const target = plan.menuTarget(['model', 'physics'], null);
    for (const type of ['domainSource', 'additionalDomainSource']) {
      const action = type === 'domainSource' ? 'add-domain-source' : 'add-additional-domain-source';
      const expected = physics.boundaryDefaultsByFormulation[formulation][type];
      assert.notEqual(plan.actionAvailability(action, target)?.disabled, true,
        `${formulation}/${action} remains enabled for a valid domain selection`);
      const outcome = plan.executeAction(action, target);
      assert.ok(outcome.document, `${formulation}/${action} dispatches after reopening the route`);
      const condition = outcome.document.model.physics[outcome.path[2]];
      assert.equal(condition.type, type);
      assert.deepEqual(condition.values, expected.values,
        `${formulation}/${type} uses the currently selected formulation's units and defaults`);
      assert.equal(model.model.physics[condition.id], undefined,
        'dispatch returns a draft without mutating the opened model');
    }
  }
});
