import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const registry = read('../fem-rust/src/scenarios/registry.json');
const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });

test('G0-03/G1-07 adding either source family leaves its domain selection reusable by the other across all profile/formulation pairs', () => {
  let pairCount = 0;
  let serial = 0;

  for (const profile of registry.packages) {
    const contract = read(`../fem-rust/src/scenarios/${profile.file}`);
    const formulations = contract.schemaDocument['x-fem-scenario'].profile.formulations;
    for (const formulation of formulations) {
      const suffix = `${profile.id}_${formulation}`.replace(/[^A-Za-z0-9]/g, '');
      const model = app.createModelDocument({
        modelId: `G003SourceSelectionReuse${suffix}`,
        profileId: profile.id,
        folder: `projects/G003SourceSelectionReuse${suffix}`,
      });
      model.model.physics.formulation = formulation;
      model.model.selections.push({ id: 'sharedDomain', name: 'Shared domain', entity: 'domain' });
      model.model.physics.domainSelectionIds = ['sharedDomain'];
      const sourceDraft = structuredClone(model);

      const planFor = current => app.treeActionPlans({
        model: current,
        dimension: current.scenario.dimension,
        makeId: prefix => `${prefix}_g003_${++serial}`,
        makeName: (_path, name) => name,
        cloneItem: item => structuredClone(item),
      });
      const actions = [
        ['add-domain-source', 'domainSource'],
        ['add-additional-domain-source', 'additionalDomainSource'],
      ];
      let current = model;
      const created = [];

      for (const [action, type] of actions) {
        const plan = planFor(current);
        const target = plan.menuTarget(['model', 'physics'], null);
        assert.notEqual(plan.actionAvailability(action, target)?.disabled, true,
          `${profile.id}/${formulation}/${action} remains eligible with the shared domain selection`);
        const outcome = plan.executeAction(action, target);
        assert.ok(outcome?.document, `${profile.id}/${formulation}/${action} dispatches after the preceding source`);
        const condition = outcome.document.model.physics[outcome.path[2]];
        assert.equal(condition.type, type);
        assert.equal(condition.selectionId, 'sharedDomain',
          `${profile.id}/${formulation}/${type} reuses the same domain target`);
        created.push(condition);
        current = outcome.document;
      }

      assert.notEqual(created[0].id, created[1].id, `${profile.id}/${formulation} sources remain separate conditions`);
      assert.deepEqual(model, sourceDraft,
        `${profile.id}/${formulation} action execution leaves the source draft unmodified`);

      const afterBoth = planFor(current);
      const physicsTarget = afterBoth.menuTarget(['model', 'physics'], null);
      assert.notEqual(afterBoth.actionAvailability('add-domain-source', physicsTarget)?.disabled, true,
        `${profile.id}/${formulation} does not mark the shared domain target consumed by either source`);
      assert.notEqual(afterBoth.actionAvailability('add-additional-domain-source', physicsTarget)?.disabled, true,
        `${profile.id}/${formulation} keeps the second source family eligible after both are present`);
      pairCount += 1;
    }
  }

  assert.equal(pairCount, 11, 'the complete selectable profile/formulation matrix is exercised');
});
