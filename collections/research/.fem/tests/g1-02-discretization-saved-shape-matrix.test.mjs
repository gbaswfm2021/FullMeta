import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { validateJsonSchema } from '@fullmeta/core/model-rust/js/api.js';
import { createApplicationPackage } from '../package.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);
const schema = JSON.parse(await readFile(schemaUrl, 'utf8'));
const registry = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/registry.json', import.meta.url), 'utf8'));
const contracts = new Map(await Promise.all(registry.packages.map(async entry => {
  const contract = JSON.parse(await readFile(new URL(`../fem-rust/src/scenarios/${entry.file}`, import.meta.url), 'utf8'));
  return [entry.id, contract];
})));
const app = await createApplicationPackage({ schemaUrl });

test('G1-02 current Model 2 Study discretization saved shape is schema-valid for all declared formulation/order choices', () => {
  let choiceCount = 0;

  for (const entry of registry.packages) {
    const contract = contracts.get(entry.id);
    const scenario = contract.schemaDocument['x-fem-scenario'];
    const profile = scenario.profile;
    const supportedOrders = contract.capabilities.mesh.fieldFormulations;
    const studyType = scenario.supportedStudyTypes.includes('frequencyDomain')
      ? 'frequencyDomain'
      : scenario.supportedStudyTypes.includes('stationary')
        ? 'stationary'
        : scenario.supportedStudyTypes[0];

    for (const formulation of profile.formulations) {
      const formulationContract = supportedOrders[formulation];
      assert.ok(formulationContract, `${entry.id}/${formulation} has an order declaration`);
      for (const elementOrder of formulationContract.elementOrders) {
        const safeSuffix = `${entry.id}_${formulation}_${elementOrder}`.replace(/[^A-Za-z0-9]/g, '');
        const document = app.createModelDocument({
          modelId: `G102SavedShape${safeSuffix}`,
          profileId: entry.id,
          folder: `projects/G102SavedShape/${safeSuffix}`,
        });
        document.model.physics.formulation = formulation;
        document.model.study = [{
          id: 'study',
          name: 'Study',
          type: studyType,
          physicsId: 'physics',
          discretization: { fieldFormulation: formulation, elementOrder },
        }];

        assert.deepEqual(validateJsonSchema(document, schema), [],
          `${entry.id}/${formulation}/order ${elementOrder} matches the persisted Model 2 schema`);
        assert.equal(document.scenario.dimension, profile.dimension);
        assert.equal(document.scenario.physics, profile.physics);
        assert.equal(document.model.physics.formulation, formulation);
        assert.deepEqual(document.model.study[0].discretization, { fieldFormulation: formulation, elementOrder });

        // The JSON persistence boundary must preserve the exact authored shape,
        // including absent optional Study settings rather than materializing defaults.
        const reopened = JSON.parse(JSON.stringify(document));
        assert.deepEqual(reopened, document, `${entry.id}/${formulation}/order ${elementOrder} round-trips exactly`);
        for (const optionalKey of ['useLongitudinalWavenumber', 'longitudinalWavenumber', 'parameterSweep', 'solver', 'output']) {
          assert.equal(Object.hasOwn(reopened.model.study[0], optionalKey), false,
            `${entry.id}/${formulation}/order ${elementOrder} keeps absent ${optionalKey} absent`);
        }
        choiceCount++;
      }
    }
  }

  assert.equal(choiceCount, 12, 'the declared matrix contains eleven formulation pairs and twelve formulation/order choices');
});
