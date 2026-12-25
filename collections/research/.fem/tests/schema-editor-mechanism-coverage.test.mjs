import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createApplicationPackage } from '../package.js';
import { createModelDocument } from '../js/project-factory.js';
import { compileDeclarativeValidation } from '@fullmeta/module/validation-program/widget.js';
import { resolveSchemaNode, validateSchemaFragment, validateJsonSchema, validateModelRules } from '@fullmeta/core/model-rust/js/api.js';

import { runtimeSchema } from '@fullmeta/module/annotations/schema-runtime.js';
const schema = runtimeSchema(JSON.parse(await readFile(new URL('../fem.schema.json', import.meta.url), 'utf8')));
const root = schema.properties.model.properties;
const geometry = root.geometry.properties.features.items;
const widget = declaration => declaration['x-fullmeta-ui-behavior']?.payload?.widget;
const reference = declaration => declaration['x-fullmeta-modelReference'];

test('geometry declarations cover each primitive and recursive construction branch', () => {
  const expected = {
    polygon: { title: 'Convex Polygon', dimensions: [2], required: ['id', 'name', 'type', 'vertices'] },
    polygonPrism: { title: 'Convex Polygon Prism', dimensions: [3], required: ['id', 'name', 'type', 'vertices', 'z', 'height'] },
    rectangle: { title: 'Rectangle', dimensions: [2], required: ['id', 'name', 'type', 'position', 'size'] },
    circle: { title: 'Circle', dimensions: [2], required: ['id', 'name', 'type', 'center', 'radius'] },
    box: { title: 'Box', dimensions: [3], required: ['id', 'name', 'type', 'position', 'size'] },
    cylinder: { title: 'Cylinder', dimensions: [3], required: ['id', 'name', 'type', 'base', 'axis', 'radius', 'height'] },
    union: { title: 'Union', dimensions: [2, 3], required: ['id', 'name', 'type', 'features'] },
    intersection: { title: 'Intersection', dimensions: [2, 3], required: ['id', 'name', 'type', 'features'] },
    lineSegment: { title: 'Line segment', dimensions: [2, 3], required: ['id', 'name', 'type', 'start', 'end'] },
    circleCurve: { title: 'Circular curve', dimensions: [2, 3], required: ['id', 'name', 'type', 'center', 'radius'] },
    diskSurface: { title: 'Disk surface', dimensions: [3], required: ['id', 'name', 'type', 'center', 'radius'] },
    planeRectangle: { title: 'Plane rectangle', dimensions: [3], required: ['id', 'name', 'type', 'origin', 'uVector', 'vVector'] },
  };
  const branches = geometry.oneOf;
  assert.equal(branches.length, Object.keys(expected).length);
  assert.deepEqual(Object.fromEntries(branches.map(branch => {
    const type = branch.properties.type.const;
    return [type, {
      title: branch.title,
      dimensions: branch['x-fullmeta-geometryDimensions'],
      required: branch.required,
    }];
  })), expected);

  for (const type of ['union', 'intersection']) {
    const branch = branches.find(item => item.properties.type.const === type);
    const childFeatures = branch.properties.features;
    assert.equal(childFeatures.type, 'array');
    assert.equal(childFeatures.items.$ref, '#/properties/model/properties/geometry/properties/features/items');
    assert.deepEqual(widget(childFeatures), { type: 'tree', settings: { heading: true, role: 'children' } });
  }

  const diskSurfaceRule = geometry.allOf.find(rule => rule.if?.properties?.type?.const === 'diskSurface');
  assert.ok(diskSurfaceRule, 'disk surfaces have a conditional schema rule');
  assert.deepEqual(diskSurfaceRule.then.required, ['normal']);
});

test('selection geometry addresses declare keyed choices and the conditional coordinate control', () => {
  const selection = root.selections.items;
  const address = selection.properties.addresses;
  const addressItem = address.items;
  const membership = addressItem.properties.membership;
  const addressWidget = widget(address);

  assert.equal(addressWidget.type, 'keyedChoiceMatrix');
  assert.equal(addressWidget.settings.valueMapProperty, 'membership');
  assert.equal(addressWidget.settings.choiceKeyProperty, 'id');
  assert.equal(addressWidget.settings.choiceSetProperty, 'entity');
  assert.deepEqual(addressWidget.settings.choiceSource, {
    path: ['geometry', 'features'],
    scope: 'model',
    schemaFilter: {
      annotationKeys: ['x-fullmeta-geometryDimensions', 'x-fullmeta-geometryDimension'],
      valuePath: ['scenario', 'dimension'],
    },
  });
  assert.deepEqual(reference(membership), {
    keyReference: true,
    onDelete: 'remove',
    scope: 'root',
    targetPath: ['model', 'geometry', 'features'],
    targetProperty: 'id',
  });
  assert.deepEqual(addressWidget.settings.choiceSetsByValue, {
    boundary: ['outside', 'inside', 'boundary'],
    domain: ['outside', 'inside'],
    edge: ['outside', 'inside', 'boundary'],
    point: ['outside', 'inside', 'boundary'],
  });

  const coordinate = selection.properties.coordinateExpression;
  assert.equal(widget(coordinate).type, 'valueControl');
  assert.deepEqual(widget(coordinate).settings.hiddenWhenSiblingPropertyEquals, {
    property: 'entity', value: 'domain',
  });
  assert.deepEqual(coordinate['x-fullmeta-ui-behavior'].payload.presentation.clearWithProperties,
    ['coordinateExpression']);
});

test('selection reference declarations distinguish integration, material and mesh targets', () => {
  const refs = {
    integration: reference(root.integrationOperators.items.properties.selectionId),
    material: reference(root.materials.items.properties.selectionId),
    meshSize: reference(root.mesh.properties.meshSizeControls.items.properties.selectionId),
    periodicLower: reference(root.mesh.properties.periodicPairs.items.properties.lowerSelectionId),
    periodicUpper: reference(root.mesh.properties.periodicPairs.items.properties.upperSelectionId),
    periodicPairIds: reference(root.mesh.properties.periodicPairIds),
  };
  for (const [name, value] of Object.entries(refs)) assert.ok(value, `${name} reference declaration`);

  assert.deepEqual(refs.integration.targetPath, ['model', 'selections']);
  assert.deepEqual(refs.integration.targetSchema.oneOf.map(option => [
    option.properties.entity.const,
    option['x-fullmeta-role'],
  ]), [
    ['domain', 'domainIntegration'],
    ['boundary', 'boundaryIntegration'],
    ['edge', 'edgeIntegration'],
    ['point', 'pointEvaluation'],
  ]);
  assert.equal(refs.material.targetLabel, 'domain selection');
  assert.equal(refs.material.targetSchema.properties.entity.const, 'domain');
  assert.deepEqual(refs.meshSize.targetSchema.oneOf.map(option => option.properties.entity.const),
    ['domain', 'boundary', 'edge']);
  for (const key of ['periodicLower', 'periodicUpper']) {
    assert.equal(refs[key].targetLabel, 'boundary selection');
    assert.equal(refs[key].targetSchema.properties.entity.const, 'boundary');
  }
  assert.deepEqual(refs.periodicPairIds.targetPath, ['model', 'mesh', 'periodicPairs']);
});

test('geometry commands cover collection, nested group and leaf insertion scopes', async () => {
  const app = await createApplicationPackage({schemaUrl:new URL('../fem.schema.json',import.meta.url)});
  const path = ['model','geometry','features'];
  for (const dimension of [2,3]) {
    const expected = dimension === 2 ? ['rectangle','polygon','circle'] : ['box','polygon-prism','cylinder'];
    expected.push('union','intersection','circle-curve','line-segment');
    if (dimension === 3) expected.push('disk-surface','plane-rectangle');
    const features = [{type:'union',name:'Group',features:[{type:expected[0],name:'Leaf'}]}];
    const model = {scenario:{dimension},model:{geometry:{features}}};
    const plan = app.treeActionPlans({model,dimension,makeId:x=>x+'1',makeName:(_,name)=>name});
    const child = [...path,0,'features'];
    for (const [itemPath,destination,after] of [
      [['model','geometry'],path,null], [[...path,0],child,null], [[...child,0],child,0],
    ]) {
      const target = plan.menuTarget(itemPath,null);
      const commands = plan.menuEntries(target).map(entry=>entry.action);
      assert.deepEqual(commands.filter(k=>k.startsWith('add-')),expected.map(k=>'add-'+k));
      if (destination === child) {
        assert.ok(commands.includes('fem.duplicate-array-item'));
        assert.ok(commands.includes('fem.delete-array-item'));
      }
      for (const type of expected) {
        const insertion = plan.insertionForAction('add-'+type,target);
        assert.deepEqual(insertion.arrayPath,destination);
        assert.equal(insertion.afterIndex,after);
        if (type === 'line-segment') assert.equal(insertion.item.start.length,dimension);
        if (type === 'circle-curve') assert.equal('normal' in insertion.item,dimension === 3);
      }
    }
  }
});

test('disk-surface conditional schema and isolated normal rule reject then repair', async () => {
  const scenario = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal3d.json', import.meta.url), 'utf8'));
  const profile = scenario.schemaDocument['x-fem-scenario'].profile;
  const model = createModelDocument({
    modelId: 'SchemaMechanismDisk',
    profileId: profile.id,
    folder: 'projects/schema-mechanism-coverage',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'tetrahedron',
        formulation: profile.formulations[0],
        starterDefaults: scenario.schemaDocument['x-fem-scenario'].starterDefaults,
      },
    },
  });
  const disk = {
    id: 'disk',
    name: 'Disk surface',
    type: 'diskSurface',
    center: [0, 0, 0].map(value => ({ expression: String(value), unit: 'm' })),
    radius: { expression: '1', unit: 'm' },
  };
  model.model.geometry.features.push(disk);

  assert.deepEqual(validateJsonSchema(model, schema), [
    '$.model.geometry.features[0].normal: is required.',
  ], 'the diskSurface conditional requires its normal');

  disk.normal = [0, 0, 0];
  assert.deepEqual(validateJsonSchema(model, schema), [], 'a three-component numeric normal satisfies JSON Schema');

  const ruleProgram = schema['x-fullmeta-rules'];
  const obligation = ruleProgram.declarative.obligations.find(row => row.id === 'geometry_normal_nonzero');
  assert.ok(obligation, 'the nonzero-normal predicate is authored');
  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: ruleProgram.version,
      maximumErrors: ruleProgram.maximumErrors,
      rules: compileDeclarativeValidation([obligation], { programKey: 'x-fullmeta-rules' }),
    },
  };
  const diagnostics = () => validateModelRules(model, {}, isolatedSchema);
  assert.deepEqual(diagnostics(), [
    '$.model.geometry.features[0].normal: A geometry normal must be nonzero.',
  ], 'the isolated semantic rule rejects a zero normal at its exact field');

  disk.normal = [0, 0, 1];
  assert.deepEqual(validateJsonSchema(model, schema), []);
  assert.deepEqual(diagnostics(), [], 'repairing the normal clears the isolated diagnostic');
});

test('authored address-membership rule maps to its generated path and can be repaired with an unrelated rule present', async () => {
  const obligation = schema['x-fullmeta-rules'].declarative.obligations
    .find(row => row.id === 'nondomain_each_address_boundary');
  assert.ok(obligation, 'the exact semantic rule is authored in the FEM schema');
  assert.deepEqual(obligation.scope, {
    nested: [{ path: '/addresses/*' }],
    path: '/model/selections/*',
    source: 'root',
    when: {
      other: { literal: ['boundary', 'edge', 'point'] },
      subject: { field: '/entity' },
      type: 'memberOf',
    },
  });
  assert.deepEqual(obligation.constraint, {
    other: { field: '/membership/*' },
    subject: { literal: 'boundary' },
    type: 'memberOf',
  });
  assert.deepEqual(obligation.diagnostic, {
    message: 'Each non-domain address must include boundary membership.',
    path: '/membership',
  });

  const generated = compileDeclarativeValidation([obligation], { programKey: 'x-fullmeta-rules' });
  assert.equal(generated.length, 1);
  assert.deepEqual(generated[0].forEach, { from: 'root', path: '/model/selections/*' });
  const findGeneratedLoop = rules => {
    for (const rule of rules || []) {
      if (rule.forEach?.path === '/addresses/*') return rule;
      const nested = findGeneratedLoop([...(rule.rules || []), ...(rule.then || [])]);
      if (nested) return nested;
    }
    return null;
  };
  const generatedSelectionLoop = findGeneratedLoop(generated);
  assert.ok(generatedSelectionLoop, 'the authored nested address scope becomes a generated address loop');
  assert.ok(generatedSelectionLoop.rules.some(rule => rule.assert?.op === 'all'),
    'the generated constraint checks membership entries');
  assert.equal(generatedSelectionLoop.rules.find(rule => rule.assert)?.message,
    obligation.diagnostic.message, 'the authored diagnostic is retained by generated validation');

  const scenario = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal3d.json', import.meta.url), 'utf8'));
  const profile = scenario.schemaDocument['x-fem-scenario'].profile;
  const model = createModelDocument({
    modelId: 'SchemaAddressRuleRepair', profileId: profile.id, folder: 'projects/schema-address-rule-repair',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'tetrahedron',
        formulation: profile.formulations[0],
        starterDefaults: scenario.schemaDocument['x-fem-scenario'].starterDefaults,
      },
    },
  });
  model.model.geometry.features.push({
    id: 'block', name: 'Block', type: 'box',
    position: [0, 0, 0].map(value => ({ expression: String(value), unit: 'm' })),
    size: [1, 1, 1].map(value => ({ expression: String(value), unit: 'm' })),
  });
  model.model.selections.push(
    { id: 'bad_boundary', name: 'Malformed boundary', entity: 'boundary', addresses: [{ membership: { block: 'inside' } }] },
    { id: 'bad_domain', name: 'Independent malformed domain', entity: 'domain', addresses: [{ membership: { block: 'boundary' } }] },
  );

  assert.deepEqual(validateJsonSchema(model, schema), [], 'both semantic errors are structurally well-formed inputs');
  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const selectedRuleDiagnostics = () => validateModelRules(model, {}, isolatedSchema);
  const allRuleDiagnostics = () => validateModelRules(model, {}, schema);
  const targetDiagnostic = '$.model.selections[0].addresses[0].membership: Each non-domain address must include boundary membership.';
  const unrelatedDiagnostic = '$.model.selections[1].addresses: A domain address cannot use boundary membership.';
  assert.deepEqual(selectedRuleDiagnostics(), [targetDiagnostic], 'the isolated generated rule identifies only the malformed address');
  assert.deepEqual(allRuleDiagnostics(), [unrelatedDiagnostic, targetDiagnostic], 'the full authored program exposes both independent errors');

  model.model.selections[0].addresses[0].membership.block = 'boundary';
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the repaired membership remains a valid saved shape');
  assert.deepEqual(selectedRuleDiagnostics(), [], 'correcting the selected address clears its generated diagnostic');
  assert.deepEqual(allRuleDiagnostics(), [unrelatedDiagnostic], 'the correction applies while the independent domain error remains visible');
});

test('authored integration-selection rule maps to its generated path and repairs independently', async () => {
  const obligation = schema['x-fullmeta-rules'].declarative.obligations
    .find(row => row.id === 'integration_selection_exists');
  assert.ok(obligation, 'the integration-target rule is authored in the FEM schema');
  assert.deepEqual(obligation.scope, {
    nested: [], path: '/model/integrationOperators/*', source: 'root',
  });
  assert.deepEqual(obligation.constraint, {
    other: { path: '/model/selections/*/id', source: 'root' },
    subject: { field: '/selectionId' },
    type: 'memberOf',
  });
  assert.deepEqual(obligation.diagnostic, {
    message: 'An integration operator must reference an existing selection.',
    path: '/selectionId',
  });

  const generated = compileDeclarativeValidation([obligation], { programKey: 'x-fullmeta-rules' });
  assert.equal(generated.length, 1);
  assert.deepEqual(generated[0].forEach, { from: 'root', path: '/model/integrationOperators/*' });
  const assertion = generated[0].rules.find(rule => rule.assert);
  assert.ok(assertion, 'the generated integration-operator loop has a reference assertion');
  assert.equal(assertion.assert.op, 'all');
  assert.ok(assertion.assert.args.some(arg => arg.op === 'contains'),
    'the generated assertion checks the target ID against the selection ID collection');
  assert.equal(assertion.message, obligation.diagnostic.message);

  const scenario = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal3d.json', import.meta.url), 'utf8'));
  const profile = scenario.schemaDocument['x-fem-scenario'].profile;
  const model = createModelDocument({
    modelId: 'SchemaIntegrationRuleRepair', profileId: profile.id, folder: 'projects/schema-integration-rule-repair',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'tetrahedron',
        formulation: profile.formulations[0],
        starterDefaults: scenario.schemaDocument['x-fem-scenario'].starterDefaults,
      },
    },
  });
  model.model.geometry.features.push({
    id: 'block', name: 'Block', type: 'box',
    position: [0, 0, 0].map(value => ({ expression: String(value), unit: 'm' })),
    size: [1, 1, 1].map(value => ({ expression: String(value), unit: 'm' })),
  });
  model.model.selections.push(
    { id: 'area', name: 'Area', entity: 'domain', addresses: [{ membership: { block: 'inside' } }] },
    { id: 'bad_domain', name: 'Independent malformed domain', entity: 'domain', addresses: [{ membership: { block: 'boundary' } }] },
  );
  model.model.integrationOperators.push({ id: 'volume', name: 'Volume', selectionId: 'missingArea' });

  assert.deepEqual(validateJsonSchema(model, schema), [], 'the stale selection reference and independent semantic error are structurally valid');
  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const selectedRuleDiagnostics = () => validateModelRules(model, {}, isolatedSchema);
  const allRuleDiagnostics = () => validateModelRules(model, {}, schema);
  const targetDiagnostic = '$.model.integrationOperators[0].selectionId: An integration operator must reference an existing selection.';
  const unrelatedDiagnostic = '$.model.selections[1].addresses: A domain address cannot use boundary membership.';
  assert.deepEqual(selectedRuleDiagnostics(), [targetDiagnostic], 'the generated rule reports the missing selection at its field path');
  assert.deepEqual(allRuleDiagnostics(), [targetDiagnostic, unrelatedDiagnostic], 'full validation keeps the target and unrelated errors distinct');

  model.model.integrationOperators[0].selectionId = 'area';
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the corrected reference preserves the saved JSON shape');
  assert.deepEqual(selectedRuleDiagnostics(), [], 'repairing selectionId clears the isolated generated diagnostic');
  assert.deepEqual(allRuleDiagnostics(), [unrelatedDiagnostic], 'the reference repair succeeds while the unrelated domain error remains visible');
});

test('authored lower periodic-endpoint rule maps to its generated path and repairs independently', async () => {
  const obligation = schema['x-fullmeta-rules'].declarative.obligations
    .find(row => row.id === 'periodic_lower_exists');
  assert.ok(obligation, 'the lower periodic-endpoint rule is authored in the FEM schema');
  assert.deepEqual(obligation.scope, {
    nested: [], path: '/model/mesh/periodicPairs/*', source: 'root',
  });
  assert.deepEqual(obligation.constraint, {
    other: { path: '/model/selections/*/id', source: 'root' },
    subject: { field: '/lowerSelectionId' },
    type: 'memberOf',
  });
  assert.deepEqual(obligation.diagnostic, {
    message: 'The lower periodic selection must exist.', path: '/lowerSelectionId',
  });

  const generated = compileDeclarativeValidation([obligation], { programKey: 'x-fullmeta-rules' });
  assert.equal(generated.length, 1);
  assert.deepEqual(generated[0].forEach, { from: 'root', path: '/model/mesh/periodicPairs/*' });
  const assertion = generated[0].rules.find(rule => rule.assert);
  assert.ok(assertion, 'the generated periodic-pair loop has a reference assertion');
  assert.ok(assertion.assert.args.some(arg => arg.op === 'contains'
    && arg.args?.[0]?.path === '/model/selections/*/id'
    && arg.args?.[1]?.path === '/lowerSelectionId'),
  'the generated assertion resolves the lower endpoint against current selection IDs');
  assert.equal(assertion.message, obligation.diagnostic.message);

  const scenario = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal3d.json', import.meta.url), 'utf8'));
  const profile = scenario.schemaDocument['x-fem-scenario'].profile;
  const model = createModelDocument({
    modelId: 'SchemaPeriodicLowerRepair', profileId: profile.id, folder: 'projects/schema-periodic-lower-repair',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'tetrahedron',
        formulation: profile.formulations[0],
        starterDefaults: scenario.schemaDocument['x-fem-scenario'].starterDefaults,
      },
    },
  });
  model.model.geometry.features.push({
    id: 'block', name: 'Block', type: 'box',
    position: [0, 0, 0].map(value => ({ expression: String(value), unit: 'm' })),
    size: [1, 1, 1].map(value => ({ expression: String(value), unit: 'm' })),
  });
  model.model.selections.push(
    { id: 'lower', name: 'Lower boundary', entity: 'boundary', addresses: [{ membership: { block: 'boundary' } }] },
    { id: 'upper', name: 'Upper boundary', entity: 'boundary', addresses: [{ membership: { block: 'boundary' } }] },
    { id: 'bad_domain', name: 'Independent malformed domain', entity: 'domain', addresses: [{ membership: { block: 'boundary' } }] },
  );
  model.model.mesh.periodicPairs.push({
    id: 'periodic_y', name: 'Periodic Y', lowerSelectionId: 'missingLower', upperSelectionId: 'upper',
    translation: [0, 1, 0].map(value => ({ expression: String(value), unit: 'm' })),
  });

  assert.deepEqual(validateJsonSchema(model, schema), [], 'the missing endpoint and independent semantic error are structurally valid');
  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const selectedRuleDiagnostics = () => validateModelRules(model, {}, isolatedSchema);
  const allRuleDiagnostics = () => validateModelRules(model, {}, schema);
  const targetDiagnostic = '$.model.mesh.periodicPairs[0].lowerSelectionId: The lower periodic selection must exist.';
  const unrelatedDiagnostic = '$.model.selections[2].addresses: A domain address cannot use boundary membership.';
  assert.deepEqual(selectedRuleDiagnostics(), [targetDiagnostic], 'the isolated rule reports only the missing lower selection');
  assert.deepEqual(allRuleDiagnostics(), [targetDiagnostic, unrelatedDiagnostic], 'full validation retains the independent domain error');

  model.model.mesh.periodicPairs[0].lowerSelectionId = 'lower';
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the corrected endpoint preserves the declared pair shape');
  assert.deepEqual(selectedRuleDiagnostics(), [], 'repairing the lower endpoint clears its isolated diagnostic');
  assert.deepEqual(allRuleDiagnostics(), [unrelatedDiagnostic], 'the endpoint repair applies while the unrelated error remains visible');
});

test('study-backed sweep plots declare the repeatable choice table and its persisted series shape', () => {
  const plotPath = '#/properties/model/properties/results/items/oneOf/2';
  const plot = root.results.items.oneOf.find(item => item.properties.type.const === 'plot.sweep');
  assert.ok(plot, 'the plot.sweep Results variant exists at the declared schema branch');
  const pointer = path => path.slice(2).split('/').reduce((value, token) => value?.[token.replaceAll('~1', '/').replaceAll('~0', '~')], schema);
  assert.equal(pointer(`${plotPath}/properties/series`), plot.properties.series);

  const studyDatasetCondition = plot.allOf.find(rule => rule.then?.properties?.series);
  assert.deepEqual(studyDatasetCondition?.if, {
    properties: {
      datasets: {
        items: {
          properties: { source: { properties: { type: { const: 'study' } }, required: ['type'] } },
          required: ['source'],
        },
        type: 'array',
      },
    },
    required: ['datasets'],
  }, 'the repeatable choice table applies when the plot dataset source is study-backed');
  const choiceDeclaration = studyDatasetCondition.then.properties.series;
  assert.equal(pointer(`${plotPath}/allOf/0/then/properties/series`), choiceDeclaration);
  const choiceWidget = widget(choiceDeclaration);
  assert.equal(choiceWidget.type, 'repeatableChoiceTable');
  assert.deepEqual(choiceWidget.settings, {
    addLabel: 'Add variable',
    choiceAssignments: { column: 'symbol', name: 'symbol', unit: 'unit' },
    choiceDescriptionTemplate: '{description}',
    choiceLabelTemplate: '{symbol} · {unit}',
    choiceSource: { path: ['studyResultSeries'], scope: 'engine', valueProperty: 'symbol' },
    choiceValueProperty: 'symbol',
    generatedIdProperty: 'id',
    generatedIdTemplate: 'series_{symbol}',
    labels: { actionsColumn: 'Actions', choiceColumn: 'Global variable' },
    removeLabel: 'Remove',
    rowDefaults: { axis: 'left' },
    siblingMirrors: { tableColumns: 'column' },
    uniqueBy: 'column',
  });

  const series = plot.properties.series;
  assert.equal(series.type, 'array');
  assert.equal(series.minItems, 1);
  assert.deepEqual(series.items.required, ['id', 'name', 'column']);
  assert.deepEqual(Object.keys(series.items.properties).sort(), ['axis', 'column', 'id', 'name', 'unit']);
  assert.equal(series.items.additionalProperties, false);
  assert.equal(resolveSchemaNode(series.items.properties.id, schema).readOnly, true);
  assert.deepEqual(series.items.properties.axis.enum, ['left', 'right']);
  assert.equal(series.items.properties.axis.default, 'left');
  assert.deepEqual(series.items.properties.column['x-fullmeta-symbolReference'], {
    scope: 'root', suffixes: ['', '_re', '_im'], targetPath: ['model', 'variables'], targetProperty: 'symbol',
  });
  assert.deepEqual(series.items['x-fullmeta-ui-behavior'].payload.presentation.propertyOrder,
    ['id', 'name', 'column', 'unit', 'axis']);

  const storedSeries = [{ id: 'series_power', name: 'power', column: 'power', unit: 'W/m^2', axis: 'left' }];
  assert.deepEqual(validateSchemaFragment(storedSeries, series, schema), [], 'the declared series row saves with its exact fields');
  assert.ok(validateSchemaFragment([{ ...storedSeries[0], extra: true }], series, schema).length > 0,
    'the persisted row rejects undeclared fields');
  assert.ok(validateSchemaFragment([{ id: 'series_power', name: 'power' }], series, schema).length > 0,
    'the persisted row requires the generated identity, name and selected column');
});

test('CSV source-unit widget declares optional per-column unit mappings and exact save shape', () => {
  const path = '#/properties/model/properties/results/items/oneOf/2/properties/datasets/items/properties/source/oneOf/1/properties/columnUnits';
  const source = root.results.items.oneOf.find(item => item.properties.type.const === 'plot.sweep')
    .properties.datasets.items.properties.source;
  const fileSource = source.oneOf.find(item => item.properties.type.const === 'file');
  const columnUnits = fileSource.properties.columnUnits;
  const pointer = value => path.slice(2).split('/').reduce((current, token) => current?.[token.replaceAll('~1', '/').replaceAll('~0', '~')], schema);
  assert.equal(pointer(path), columnUnits);
  assert.deepEqual(fileSource.required, ['type', 'path'], 'column-unit mapping stays optional');
  assert.deepEqual(columnUnits['x-fullmeta-ui-behavior'].payload.widget, {
    type: 'femCsvSourceUnits', settings: {},
  });
  assert.deepEqual(columnUnits['x-fullmeta-ui-behavior'].payload.presentation, {
    clearWithProperties: ['columnUnits'], optionalToggleLabel: 'Map CSV source units',
  });

  const allowedUnits = [
    '1', 'm', 'mm', 'um', 'nm', 's', 'ms', 'Hz', 'kHz', 'MHz', 'GHz', 'Pa', 'kPa', 'kg',
    'kg/m^3', 'm/s', 'm/s^2', 'Pa*s/m', 'ohm', 'S/m', 'V/m', 'A/m', 'V/m^2', 'A/m^2',
    'rad/m', 'K', 'W/(m*K)', 'W/m', 'W/m^2',
  ];
  assert.equal(columnUnits.type, 'object');
  assert.deepEqual(columnUnits.default, {});
  assert.equal(columnUnits.propertyNames.minLength, 1);
  assert.equal(columnUnits.additionalProperties.type, 'string');
  assert.deepEqual(columnUnits.additionalProperties.enum, allowedUnits);

  const validWithoutMapping = { type: 'file', path: 'measurements.csv' };
  const validMapping = { ...validWithoutMapping, columnUnits: { frequency_Hz: 'Hz', displacement_mm: 'mm' } };
  assert.deepEqual(validateJsonSchema(validWithoutMapping, fileSource), [], 'omitting the optional mapping is valid');
  assert.deepEqual(validateJsonSchema(validMapping, fileSource), [], 'the saved shape maps each CSV column to one allowed unit');
  assert.ok(validateJsonSchema({ ...validWithoutMapping, columnUnits: { frequency_Hz: 'furlong' } }, fileSource).length > 0,
    'unknown source units are rejected by the current schema');
  assert.ok(validateJsonSchema({ ...validWithoutMapping, columnUnits: { '': 'Hz' } }, fileSource).length > 0,
    'empty CSV column keys are rejected');
});

test('authored boundary-selection rule enforces entity type and repairs independently', async () => {
  const obligation = schema['x-fullmeta-rules'].declarative.obligations
    .find(row => row.id === 'boundary_selection_exists');
  assert.ok(obligation, 'the enabled boundary target rule is authored in the FEM schema');
  assert.deepEqual(obligation.scope, {
    nested: [], path: '/model/physics/*', source: 'root',
  });
  assert.equal(obligation.constraint.type, 'memberOf');
  assert.deepEqual(obligation.constraint.subject, { field: '/selectionId' });
  assert.deepEqual(obligation.constraint.other.select.from, { path: '/model/selections', source: 'root' });
  assert.deepEqual(obligation.constraint.other.select.where, {
    other: { literal: 'boundary' }, subject: { field: '/entity' }, type: 'equals',
  });
  assert.deepEqual(obligation.diagnostic, {
    message: 'An enabled boundary condition must reference an existing selection. The selection must have boundary entity.',
    path: '/selectionId',
  });

  const generated = compileDeclarativeValidation([obligation], { programKey: 'x-fullmeta-rules' });
  assert.equal(generated.length, 1);
  assert.deepEqual(generated[0].forEach, { from: 'root', path: '/model/physics/*' });
  const assertion = generated[0].rules.find(rule => rule.assert);
  assert.ok(assertion, 'the generated boundary-condition loop has a reference assertion');
  assert.ok(assertion.assert.args.some(arg => arg.op === 'contains'),
    'the generated assertion resolves selection ID membership');
  assert.equal(assertion.message, obligation.diagnostic.message);

  const scenario = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal3d.json', import.meta.url), 'utf8'));
  const profile = scenario.schemaDocument['x-fem-scenario'].profile;
  const model = createModelDocument({
    modelId: 'SchemaBoundaryRuleRepair', profileId: profile.id, folder: 'projects/schema-boundary-rule-repair',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'tetrahedron',
        formulation: profile.formulations[0],
        starterDefaults: scenario.schemaDocument['x-fem-scenario'].starterDefaults,
      },
    },
  });
  model.model.geometry.features.push({
    id: 'block', name: 'Block', type: 'box',
    position: [0, 0, 0].map(value => ({ expression: String(value), unit: 'm' })),
    size: [1, 1, 1].map(value => ({ expression: String(value), unit: 'm' })),
  });
  model.model.selections.push(
    { id: 'wall', name: 'Wall', entity: 'boundary', addresses: [{ membership: { block: 'boundary' } }] },
    { id: 'volume', name: 'Volume', entity: 'domain', addresses: [{ membership: { block: 'inside' } }] },
    { id: 'bad_domain', name: 'Independent malformed domain', entity: 'domain', addresses: [{ membership: { block: 'boundary' } }] },
  );
  model.model.physics.testBoundary = {
    id: 'testBoundary', name: 'Test boundary', type: 'dirichlet', selectionId: 'volume',
    value: { expression: '293.15', unit: 'K' },
  };

  assert.deepEqual(validateJsonSchema(model, schema), [], 'wrong-entity reference and independent semantic error are structurally valid');
  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const selectedRuleDiagnostics = () => validateModelRules(model, {}, isolatedSchema);
  const allRuleDiagnostics = () => validateModelRules(model, {}, schema);
  const targetDiagnostic = '$.model.physics.testBoundary.selectionId: An enabled boundary condition must reference an existing selection. The selection must have boundary entity.';
  const unrelatedDiagnostic = '$.model.selections[2].addresses: A domain address cannot use boundary membership.';
  assert.deepEqual(selectedRuleDiagnostics(), [targetDiagnostic], 'the isolated rule rejects an existing selection of the wrong entity');
  assert.ok(allRuleDiagnostics().includes(targetDiagnostic), 'full validation retains the typed-reference error');
  assert.ok(allRuleDiagnostics().includes(unrelatedDiagnostic), 'full validation keeps the independent domain error');

  model.model.physics.testBoundary.selectionId = 'wall';
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the corrected boundary reference remains a valid saved shape');
  assert.deepEqual(selectedRuleDiagnostics(), [], 'repairing the target clears the isolated diagnostic');
  assert.ok(!allRuleDiagnostics().includes(targetDiagnostic), 'full validation clears the repaired boundary reference');
  assert.ok(allRuleDiagnostics().includes(unrelatedDiagnostic), 'repair is possible while the unrelated semantic error remains');
});

test('authored 2D line-start coordinate rule maps to generated validation and can be isolated and repaired', async () => {
  const obligation = schema['x-fullmeta-rules'].declarative.obligations
    .find(row => row.id === 'geometry_lineSegment_start_2d_coordinate_count');
  assert.ok(obligation, 'the 2D line-start coordinate-count rule is authored in the FEM schema');
  assert.deepEqual(obligation.scope, {
    childrenPath: '/features/*', path: '/model/geometry/features/*', source: 'root', nested: [],
  });
  assert.deepEqual(obligation.when, {
    all: [
      { type: 'equals', subject: { source: 'root', path: '/scenario/dimension' }, other: { literal: 2 } },
      { type: 'equals', subject: { field: '/type' }, other: { literal: 'lineSegment' } },
    ],
  });
  assert.deepEqual(obligation.constraint, {
    type: 'countRange', subject: { field: '/start' }, minimum: 2, maximum: 2,
  });
  assert.deepEqual(obligation.diagnostic, {
    message: 'Line start must contain exactly 2 coordinates in a 2D model.', path: '/start',
  });

  const generated = compileDeclarativeValidation([obligation], { programKey: 'x-fullmeta-rules' });
  assert.equal(generated.length, 1);
  assert.deepEqual(generated[0].forEachTree, { from: 'root', path: '/model/geometry/features/*' });
  assert.deepEqual(generated[0].children, {
    from: '__obligationItem0', path: '/features/*', basePath: { var: '__obligationPath0' },
  });
  const assertion = generated[0].rules.find(rule => rule.assert);
  assert.ok(assertion, 'the compiled rule includes a coordinate-count assertion');
  assert.equal(assertion.message, obligation.diagnostic.message);
  assert.ok(assertion.assert.args.some(arg => arg.op === 'gte'));
  assert.ok(assertion.assert.args.some(arg => arg.op === 'lte'));

  const scenario = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal2d.json', import.meta.url), 'utf8'));
  const scenarioContract = scenario.schemaDocument['x-fem-scenario'];
  const profile = scenarioContract.profile;
  const model = createModelDocument({
    modelId: 'Schema2DLineCoordinateRule', profileId: profile.id, folder: 'projects/schema_2d_line_coordinate_rule',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'triangle',
        formulation: profile.formulations[0],
        starterDefaults: scenarioContract.starterDefaults,
      },
    },
  });
  const q = value => ({ expression: String(value), unit: 'm' });
  model.model.geometry.features.push({
    id: 'line', name: 'Line', type: 'lineSegment',
    start: [q(0), q(0), q(0)], end: [q(1), q(1), q(0)],
  });
  assert.equal(model.scenario.dimension, 2);
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the three-coordinate draft is structurally editable');

  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const isolatedDiagnostics = () => validateModelRules(model, {}, isolatedSchema);
  const allDiagnostics = () => validateModelRules(model, {}, schema);
  const startDiagnostic = '$.model.geometry.features[0].start: Line start must contain exactly 2 coordinates in a 2D model.';
  const endDiagnostic = '$.model.geometry.features[0].end: Line end must contain exactly 2 coordinates in a 2D model.';
  assert.deepEqual(isolatedDiagnostics(), [startDiagnostic], 'the isolated authored rule reports only the start-field error');
  assert.ok(allDiagnostics().includes(startDiagnostic), 'full validation reports the target start-field error');
  assert.ok(allDiagnostics().includes(endDiagnostic), 'full validation independently reports the malformed end field');

  model.model.geometry.features[0].start = [q(0), q(0)];
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the repaired two-coordinate start remains structurally valid');
  assert.deepEqual(isolatedDiagnostics(), [], 'repair clears the isolated start-field diagnostic');
  assert.ok(!allDiagnostics().includes(startDiagnostic), 'full validation clears the repaired start-field diagnostic');
  assert.ok(allDiagnostics().includes(endDiagnostic), 'the unrelated end-field diagnostic remains after repair');
});

test('authored selection-membership rule rejects construction-feature IDs and repairs to a domain feature', async () => {
  const obligation = schema['x-fullmeta-rules'].declarative.obligations
    .find(row => row.id === 'selection_membership_references');
  assert.ok(obligation, 'selection membership reference validation is authored in the FEM schema');
  assert.deepEqual(obligation.scope, {
    nested: [{ path: '/addresses/*' }], path: '/model/selections/*', source: 'root',
  });
  assert.deepEqual(obligation.diagnostic, {
    message: 'Selection membership keys must reference domain geometry IDs.', path: '/membership',
  });
  assert.equal(obligation.constraint.type, 'semanticCheck');
  assert.equal(obligation.constraint.check, 'collection');

  const generated = compileDeclarativeValidation([obligation], { programKey: 'x-fullmeta-rules' });
  assert.equal(generated.length, 1);
  assert.deepEqual(generated[0].forEach, { from: 'root', path: '/model/selections/*' });
  const nested = generated[0].rules.find(rule => rule.forEach?.path === '/addresses/*');
  assert.ok(nested, 'the compiled rule traverses each selected address');
  const generatedCheck = nested.rules.find(rule => rule.check === 'collection');
  assert.equal(generatedCheck?.input?.object?.kind?.literal, 'subset');
  assert.ok(JSON.stringify(generatedCheck).includes('rectangle'));
  assert.ok(JSON.stringify(generatedCheck).includes('intersection'));

  const scenario = JSON.parse(await readFile(new URL('../fem-rust/src/scenarios/thermal2d.json', import.meta.url), 'utf8'));
  const scenarioContract = scenario.schemaDocument['x-fem-scenario'];
  const profile = scenarioContract.profile;
  const model = createModelDocument({
    modelId: 'SchemaSelectionMembershipRule', profileId: profile.id, folder: 'projects/schema_selection_membership_rule',
  }, {
    applicationId: 'fem',
    schemaPath: 'applications/fem/fem.schema.json',
    profiles: {
      [profile.id]: {
        ...profile,
        elementFamily: 'triangle',
        formulation: profile.formulations[0],
        starterDefaults: scenarioContract.starterDefaults,
      },
    },
  });
  const q = value => ({ expression: String(value), unit: 'm' });
  model.model.geometry.features.push(
    { id: 'rectangle', name: 'Domain rectangle', type: 'rectangle', position: [q(0), q(0)], size: [q(1), q(1)] },
    { id: 'curve', name: 'Construction curve', type: 'lineSegment', start: [q(0), q(0)], end: [q(1), q(1)] },
  );
  model.model.selections.push({
    id: 'boundary', name: 'Bad curve target', entity: 'boundary',
    addresses: [{ membership: { curve: 'boundary' } }],
  });
  assert.deepEqual(validateJsonSchema(model, schema), [], 'a construction-feature target remains a structurally editable model');

  const isolatedSchema = {
    ...schema,
    'x-fullmeta-rules': {
      version: schema['x-fullmeta-rules'].version,
      maximumErrors: schema['x-fullmeta-rules'].maximumErrors,
      rules: generated,
    },
  };
  const diagnostics = () => validateModelRules(model, {}, isolatedSchema);
  const expected = '$.model.selections[0].addresses[0].membership: Selection membership keys must reference domain geometry IDs.: value "curve" at row 0 is absent from the reference set.';
  assert.deepEqual(diagnostics(), [expected], 'the isolated generated rule rejects an existing non-domain feature ID');

  model.model.selections[0].addresses[0].membership = { rectangle: 'boundary' };
  assert.deepEqual(validateJsonSchema(model, schema), [], 'the corrected domain-feature target is structurally valid');
  assert.deepEqual(diagnostics(), [], 'repairing the membership key clears the authored-rule diagnostic');
});
