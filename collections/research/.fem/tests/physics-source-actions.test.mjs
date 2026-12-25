import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {composeScenarioContracts} from '../js/scenario-discovery.js';
import {addPhysicsCondition, conditionSpecsFromMenu, guardPhysicsRoot, preparePhysicsCondition} from '../js/physics-tree.js';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const registry = read('../fem-rust/src/scenarios/registry.json');
const packages = () => registry.packages.map(entry => ({
  registry: entry,
  contract: read('../fem-rust/src/scenarios/' + entry.file),
}));

test('domain source menu actions dispatch to their declared condition types in every scenario', () => {
  const loaded = packages();
  for (const entry of loaded) {
    const actions = entry.contract.schemaDocument['x-fem-physics'].conditionActions;
    const domain = actions.find(action => action.conditionType === 'domainSource');
    const additional = actions.find(action => action.conditionType === 'additionalDomainSource');
    assert.equal(domain?.action, 'add-domain-source', entry.registry.id);
    assert.equal(additional?.action, 'add-additional-domain-source', entry.registry.id);
    assert.notEqual(domain.action, additional.action, entry.registry.id);
  }

  const {schema} = composeScenarioContracts(read('../fem.schema.json'), loaded);
  const menu = schema['x-fullmeta-ui-tree'].actionMenus.find(rule =>
    rule.when?.scope === 'item' && JSON.stringify(rule.when.path) === JSON.stringify(['model', 'physics']));
  const sourceActions = menu.entries.filter(entry =>
    ['domainSource', 'additionalDomainSource'].includes(entry.conditionType));
  assert.deepEqual(sourceActions.map(entry => [entry.action, entry.conditionType]), [
    ['add-domain-source', 'domainSource'],
    ['add-additional-domain-source', 'additionalDomainSource'],
  ]);
  const specs = conditionSpecsFromMenu(menu.entries);
  for (const entry of loaded) {
    const profile = entry.contract.schemaDocument['x-fem-physics'];
    const formulation = entry.contract.schemaDocument['x-fem-scenario'].profile.formulations[0];
    const model = {scenario:{profileId:entry.registry.id},model:{physics:{id:'physics1',formulation},
      selections:[{id:'domain1',entity:'domain'}],mesh:{periodicPairs:[]}}};
    const target = {itemPath:['model','physics']};
    target.femPhysicsGuard = guardPhysicsRoot(model,target);
    for (const type of ['domainSource','additionalDomainSource']) {
      const spec = specs.get(type === 'domainSource' ? 'add-domain-source' : 'add-additional-domain-source');
      assert.equal(spec.conditionType,type,entry.registry.id);
      const result = addPhysicsCondition({model,target,spec,profile,makeId:prefix=>prefix});
      const created = result.document.model.physics[result.path[2]];
      assert.equal(created.type,type,entry.registry.id);
      assert.equal(created.name,spec.itemName,entry.registry.id);
    }
  }
});

test('both domain source actions require a domain selection in every scenario', () => {
  const loaded = packages();
  const {schema} = composeScenarioContracts(read('../fem.schema.json'), loaded);
  const menu = schema['x-fullmeta-ui-tree'].actionMenus.find(rule =>
    rule.when?.scope === 'item' && JSON.stringify(rule.when.path) === JSON.stringify(['model', 'physics']));
  const specs = conditionSpecsFromMenu(menu.entries);
  for (const entry of loaded) {
    const profile = entry.contract.schemaDocument['x-fem-physics'];
    const formulations = entry.contract.schemaDocument['x-fem-scenario'].profile.formulations;
    for (const formulation of formulations) {
      const model = {scenario:{profileId:entry.registry.id},model:{physics:{id:'physics1',formulation},
        selections:[{id:'boundary1',entity:'boundary'}],mesh:{periodicPairs:[]}}};
      const baseline = structuredClone(model);
      const target = {itemPath:['model','physics']};
      target.femPhysicsGuard = guardPhysicsRoot(model,target);
      for (const [action,type] of [['add-domain-source','domainSource'],['add-additional-domain-source','additionalDomainSource']]) {
        const label = `${entry.registry.id}/${formulation}/${action}`;
        const spec = specs.get(action);
        assert.equal(spec.conditionType,type,label);
        const unavailable = preparePhysicsCondition({model,target,spec,profile,makeId:prefix=>prefix});
        assert.equal(unavailable.condition,undefined,`${label} must be unavailable without a domain`);
        assert.equal(unavailable.reason,'Add a domain selection before adding this source.',`${label} reason`);
        assert.deepEqual(model,baseline,`${label} unavailable planning is non-mutating`);

        model.model.selections.push({id:'domain1',entity:'domain'});
        const withDomain = structuredClone(model);
        const added = addPhysicsCondition({model,target,spec,profile,makeId:prefix=>prefix});
        const created = added.document.model.physics[added.path[2]];
        assert.equal(created.type,type,`${label} inserted condition type`);
        assert.equal(created.selectionId,'domain1',`${label} inserted domain reference`);
        assert.deepEqual(model,withDomain,`${label} insertion is non-mutating`);
        model.model.selections.pop();
      }
    }
  }
});

test('composed boundary and periodic actions apply each profile formulation availability contract', () => {
  const loaded = packages();
  const {schema} = composeScenarioContracts(read('../fem.schema.json'), loaded);
  const menu = schema['x-fullmeta-ui-tree'].actionMenus.find(rule =>
    rule.when?.scope === 'item' && JSON.stringify(rule.when.path) === JSON.stringify(['model', 'physics']));
  const specs = conditionSpecsFromMenu(menu.entries);
  const actionForType = new Map([...specs.values()].map(spec => [spec.conditionType, spec]));
  const boundaryTypes = ['dirichlet', 'neumann', 'impedance'];
  const periodicSpec = actionForType.get('periodicCondition');
  assert.ok(periodicSpec, 'composed menu declares the periodic action route');
  let formulationChecks = 0;

  for (const entry of loaded) {
    const profile = entry.contract.schemaDocument['x-fem-physics'];
    const formulations = entry.contract.schemaDocument['x-fem-scenario'].profile.formulations;
    for (const formulation of formulations) {
      const model = {scenario:{profileId:entry.registry.id},model:{
        physics:{id:'physics',formulation},selections:[],mesh:{periodicPairs:[],periodicPairIds:[]},
      }};
      const target = {itemPath:['model','physics']};
      target.femPhysicsGuard = guardPhysicsRoot(model,target);
      const label = `${entry.registry.id}/${formulation}`;

      for (const type of boundaryTypes) {
        const spec = actionForType.get(type);
        assert.ok(spec, `${type} has one composed menu route`);
        const supported = profile.supportedBoundaryTypes.includes(type);
        const unavailable = preparePhysicsCondition({model,target,spec,profile,makeId:prefix=>prefix});
        if (!supported) {
          assert.equal(unavailable.reason,`${spec.itemName} is not supported by the active profile.`,`${label}/${type} unsupported reason`);
          continue;
        }
        assert.equal(unavailable.reason,'Add an unused boundary selection before adding this condition.',`${label}/${type} missing-selection reason`);
        model.model.selections.push({id:'edgeA',entity:'boundary'});
        const added = preparePhysicsCondition({model,target,spec,profile,makeId:prefix=>prefix});
        assert.ok(profile.boundaryDefaultsByFormulation?.[formulation]?.[type],`${label}/${type} supported boundary declares formulation defaults`);
        assert.ok(added.condition,`${label}/${type} should be available with a matching boundary selection; ${added.reason || 'no preparation result'}`);
        assert.equal(added.condition.type,type,`${label}/${type} condition type`);
        assert.equal(added.condition.selectionId,'edgeA',`${label}/${type} boundary reference`);
        model.model.selections.pop();
      }

      const periodicSupported = profile.supportedFeatureTypes.includes('periodicCondition');
      const periodicUnavailable = preparePhysicsCondition({model,target,spec:periodicSpec,profile,makeId:prefix=>prefix});
      if (!periodicSupported) {
        assert.equal(periodicUnavailable.reason,`${periodicSpec.itemName} is not supported by the active profile.`,`${label}/periodic unsupported reason`);
      } else {
        assert.equal(periodicUnavailable.reason,'Enable an unused periodic pair with available boundary selections in Mesh before adding this condition.',`${label}/periodic prerequisite reason`);
        model.model.selections.push({id:'lower',entity:'boundary'},{id:'upper',entity:'boundary'});
        model.model.mesh.periodicPairs.push({id:'pairY',lowerSelectionId:'lower',upperSelectionId:'upper'});
        model.model.mesh.periodicPairIds.push('pairY');
        const added = preparePhysicsCondition({model,target,spec:periodicSpec,profile,makeId:prefix=>prefix});
        assert.deepEqual(added.condition,{id:'periodicCondition',name:periodicSpec.itemName,type:'periodicCondition',periodicPairId:'pairY'},`${label}/periodic inserted binding`);
      }
      formulationChecks += 1;
    }
  }
  assert.equal(formulationChecks,11,'all 11 selectable profile/formulation pairs are covered');
});

test('scenario composition rejects an action ID reused for different Physics condition types', () => {
  const loaded = packages();
  const em3d = loaded.find(entry => entry.registry.id === 'em-3d');
  const additional = em3d.contract.schemaDocument['x-fem-physics'].conditionActions
    .find(action => action.conditionType === 'additionalDomainSource');
  additional.action = 'add-domain-source';
  assert.throws(
    () => composeScenarioContracts(read('../fem.schema.json'), loaded),
    /cannot target both domainSource and additionalDomainSource/,
  );
});

test('runtime Physics action routes reject ambiguous IDs instead of overwriting a source type', () => {
  assert.throws(() => conditionSpecsFromMenu([
    {action:'add-source',conditionType:'domainSource',itemName:'Domain Source'},
    {action:'add-source',conditionType:'additionalDomainSource',itemName:'Additional Domain Source'},
  ]),/targets multiple condition types/);
});
