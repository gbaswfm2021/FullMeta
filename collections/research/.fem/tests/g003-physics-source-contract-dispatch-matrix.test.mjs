import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const registry = read('../fem-rust/src/scenarios/registry.json');
const contracts = registry.packages.map(entry => ({
  entry,
  physics: read(`../fem-rust/src/scenarios/${entry.file}`).schemaDocument['x-fem-physics'],
  scenario: read(`../fem-rust/src/scenarios/${entry.file}`).schemaDocument['x-fem-scenario'],
}));
const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
const sourceTypes = ['domainSource', 'additionalDomainSource'];

test('G0-03/G1-07 composed source actions preserve contract defaults for all 11 profile/formulation pairs', () => {
  let pairCount = 0;
  let dispatchCount = 0;

  for (const { entry, physics, scenario } of contracts) {
    for (const formulation of scenario.profile.formulations) {
      const suffix = `${entry.id}_${formulation}`.replace(/[^A-Za-z0-9]/g, '');
      const model = app.createModelDocument({
        modelId: `G003SourceDispatch${suffix}`,
        profileId: entry.id,
        folder: `projects/G003SourceDispatch${suffix}`,
      });
      model.model.physics.formulation = formulation;
      model.model.selections.push({
        id: 'domainSelection', name: 'Domain selection', entity: 'domain',
      });
      model.model.physics.domainSelectionIds = ['domainSelection'];
      let nextId = 0;
      const plan = app.treeActionPlans({
        model,
        dimension: model.scenario.dimension,
        makeId: prefix => `${prefix}_g003_${++nextId}`,
        makeName: (_path, name) => name,
        cloneItem: item => structuredClone(item),
      });
      const target = plan.menuTarget(['model', 'physics'], null);
      const beforeActions = structuredClone(model);

      for (const type of sourceTypes) {
        const declaration = physics.conditionActions.find(action => action.conditionType === type);
        assert.ok(declaration, `${entry.id}/${formulation}/${type} has a scenario-owned action declaration`);
        const defaults = physics.boundaryDefaultsByFormulation?.[formulation]?.[type];
        assert.ok(defaults && typeof defaults === 'object',
          `${entry.id}/${formulation}/${type} declares formulation defaults`);
        const availability = plan.actionAvailability(declaration.action, target);
        assert.notEqual(availability?.disabled, true,
          `${entry.id}/${formulation}/${declaration.action} is available with a domain selection`);

        const outcome = plan.executeAction(declaration.action, target);
        assert.ok(outcome?.document, `${entry.id}/${formulation}/${declaration.action} dispatches through the composed planner`);
        assert.deepEqual(outcome.path.slice(0, 2), ['model', 'physics']);
        const condition = outcome.document.model.physics[outcome.path[2]];
        const expected = {
          type,
          selectionId: 'domainSelection',
          ...structuredClone(defaults),
        };
        assert.deepEqual(
          { ...condition, id: undefined, name: undefined },
          { id: undefined, name: undefined, ...expected },
          `${entry.id}/${formulation}/${type} dispatch preserves its JSON contract defaults and units`,
        );
        assert.equal(condition.name, declaration.itemName,
          `${entry.id}/${formulation}/${type} uses the declared Tree item name`);
        assert.deepEqual(model, beforeActions,
          `${entry.id}/${formulation}/${type} action returns a draft without mutating the source`);
        dispatchCount += 1;
      }
      pairCount += 1;
    }
  }

  assert.equal(pairCount, 11, 'every declared profile/formulation pair was exercised');
  assert.equal(dispatchCount, 22, 'both source action families were dispatched for each pair');
});
