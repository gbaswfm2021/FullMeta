import assert from 'node:assert/strict';
import files from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import { loadApplicationPackage } from '@fullmeta/module/application/packages.js';
import { fieldUiBehavior, legacyFieldUiView } from '@fullmeta/module/annotations/annotation-language.js';
import { treeIconForDeclaration, treeIconForPath } from '@fullmeta/module/model-editor/controllers/tree-controller-actions.js';
import { effectiveTree } from '@fullmeta/module/tree/tree-inference.js';
import { projectSchemaTree } from '@fullmeta/module/tree/tree-projection.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);
const inventoryUrl = new URL('../specification/contracts/icon-inventory.md', import.meta.url);
const scenarioRegistryUrl = new URL('../fem-rust/src/scenarios/registry.json', import.meta.url);
const profiles = ['acoustic-2d', 'acoustic-3d', 'em-2d', 'em-3d', 'elastic-2d', 'elastic-3d', 'thermal-2d', 'thermal-3d'];
const studyIconTokens = {
  frequencyDomain: 'ICON-012',
  stationary: 'ICON-009',
  transient: 'ICON-009',
  eigenfrequency: 'ICON-040',
  propagationMode: 'ICON-041',
};

function normalizeSvg(svg) {
  return svg.replace(/\r\n?/g, '\n').trim();
}

function collectPresentationIcons(value, output = []) {
  if (!value || typeof value !== 'object') return output;
  if (Array.isArray(value)) {
    for (const item of value) collectPresentationIcons(item, output);
    return output;
  }
  const icon = value.presentation?.icon;
  if (typeof icon === 'string') output.push(icon);
  for (const child of Object.values(value)) collectPresentationIcons(child, output);
  return output;
}

function parseInventory(markdown) {
  const icons = new Map();
  for (const match of markdown.matchAll(/^### (ICON-\d{3})\s*\r?\n+```svg\s*\r?\n([\s\S]*?)\r?\n```/gm)) {
    assert.equal(icons.has(match[1]), false, `${match[1]} is declared more than once`);
    icons.set(match[1], normalizeSvg(match[2]));
  }
  return icons;
}

test('every FEM schema presentation icon has an exact catalog payload', async () => {
  const [schemaText, inventoryText] = await Promise.all([
    files.readFile(schemaUrl, 'utf8'),
    files.readFile(inventoryUrl, 'utf8'),
  ]);
  const schema = JSON.parse(schemaText);
  const inventory = parseInventory(inventoryText);
  const catalogPayloads = new Set(inventory.values());
  const schemaIcons = new Set(collectPresentationIcons(schema).map(normalizeSvg));

  assert.equal(inventory.size, 41);
  for (const icon of schemaIcons) {
    assert.ok(catalogPayloads.has(icon), `Schema presentation icon is missing from the inventory: ${icon}`);
  }
  const unboundTokens = [...inventory]
    .filter(([, svg]) => !schemaIcons.has(svg))
    .map(([token]) => token)
    .sort();
  // The family-specific Acoustic and Electromagnetic icons are reserved for
  // distinct Physics rows when those are exposed. The current shared Physics
  // row intentionally uses ICON-032 for every profile.
  // The inferred tree exposes the three definition collections directly.
  assert.deepEqual(unboundTokens, ['ICON-001', 'ICON-008', 'ICON-037']);
});

test('each concrete Study variant uses its declared inventory icon', async () => {
  const [schemaText, inventoryText] = await Promise.all([
    files.readFile(schemaUrl, 'utf8'),
    files.readFile(inventoryUrl, 'utf8'),
  ]);
  const schema = JSON.parse(schemaText);
  const inventory = parseInventory(inventoryText);
  const studyIcons = Object.fromEntries(
    schema.properties.model.properties.study.items.allOf.map((variant) => [
      variant.if.properties.type.const,
      normalizeSvg(fieldUiBehavior(variant.then).payload.presentation.icon),
    ]),
  );
  const expectedTokens = {
    frequencyDomain: 'ICON-012',
    stationary: 'ICON-009',
    transient: 'ICON-009',
    eigenfrequency: 'ICON-040',
    propagationMode: 'ICON-041',
  };

  assert.deepEqual(Object.keys(studyIcons).sort(), Object.keys(expectedTokens).sort());
  for (const [studyType, token] of Object.entries(expectedTokens)) {
    assert.equal(studyIcons[studyType], inventory.get(token), `${studyType} must use ${token}`);
  }
});

test('all registered profile Tree icon routes resolve to their inventory SVGs', async (t) => {
  const readFile = files.readFile;
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/api/applications')) return Response.json({
      format: 'fullmeta-application-discovery/1',
      applications: [JSON.parse(await readFile(new URL('../catalog.json', import.meta.url), 'utf8'))],
    });
    if (url.protocol === 'file:') return new Response(await readFile(url));
    throw new Error(`Unexpected request ${url.href}`);
  });
  syncBuiltinESMExports();

  const [inventoryText] = await Promise.all([readFile(inventoryUrl, 'utf8')]);
  const inventory = parseInventory(inventoryText);
  const tokenFor = new Map([...inventory].map(([token, svg]) => [normalizeSvg(svg), token]));
  const scenarioRegistry = JSON.parse(await readFile(scenarioRegistryUrl, 'utf8'));
  const scenarioContracts = new Map(await Promise.all(scenarioRegistry.packages.map(async (entry) => {
    const scenarioUrl = new URL(`../fem-rust/src/scenarios/${entry.file}`, import.meta.url);
    return [entry.id, JSON.parse(await readFile(scenarioUrl, 'utf8'))];
  })));
  const propagationProfiles = new Set(['acoustic-2d', 'em-2d', 'elastic-2d']);

  const app = await loadApplicationPackage('fem', { schemaUrl });
  const paths = [
    [[], 'ICON-036'],
    [['model', 'parameters'], 'ICON-020'],
    [['model', 'variables'], 'ICON-024'],
    [['model', 'pointwiseVariables'], 'ICON-021'],
    [['model', 'geometry', 'features'], 'ICON-013'],
    [['model', 'selections'], 'ICON-002'],
    [['model', 'selections', 0], 'ICON-002'],
    [['model', 'integrationOperators'], 'ICON-010'],
    [['model', 'integrationOperators', 0], 'ICON-010'],
    [['model', 'materials'], 'ICON-019'],
    [['model', 'materials', 0], 'ICON-019'],
    [['model', 'physics'], 'ICON-032'],
    [['model', 'physics', 'dirichlet'], 'ICON-028'],
    [['model', 'physics', 'neumann'], 'ICON-030'],
    [['model', 'physics', 'impedance'], 'ICON-029'],
    [['model', 'physics', 'periodicCondition'], 'ICON-031'],
    [['model', 'physics', 'domainSource'], 'ICON-038'],
    [['model', 'physics', 'additionalDomainSource'], 'ICON-039'],
    [['model', 'mesh', 'meshSizeControls', 0], 'ICON-016'],
    [['model', 'mesh', 'periodicPairs', 0], 'ICON-017'],
    [['model', 'mesh'], 'ICON-018'],
    [['model', 'study'], 'ICON-023'],
    [['model', 'study', 0], null],
    [['model', 'study', 0, 'parameterSweep'], 'ICON-025'],
    [['model', 'results'], 'ICON-022'],
    [['model', 'results', 0], 'ICON-011'],
    [['model', 'results', 1], 'ICON-034'],
    [['model', 'results', 2], 'ICON-033'],
    [['model', 'geometry', 'features', 2], 'ICON-027'],
    [['model', 'geometry', 'features', 3], 'ICON-004'],
    [['model', 'geometry', 'features', 4], 'ICON-003'],
    [['model', 'geometry', 'features', 5], 'ICON-006'],
    [['model', 'geometry', 'features', 6], 'ICON-015'],
    [['model', 'geometry', 'features', 7], 'ICON-005'],
    [['model', 'geometry', 'features', 8], 'ICON-007'],
    [['model', 'geometry', 'features', 9], 'ICON-026'],
    [['model', 'geometry', 'features', 0], 'ICON-035'],
    [['model', 'geometry', 'features', 0, 'features'], 'ICON-013'],
    [['model', 'geometry', 'features', 1], 'ICON-014'],
    [['model', 'geometry', 'features', 1, 'features'], 'ICON-013'],
  ];
  const iconFreePaths = [
    ['model', 'parameters', 0],
    ['model', 'variables', 0],
    ['model', 'pointwiseVariables', 0],
  ];

  for (const profileId of profiles) {
    const model = app.createModelDocument({ profileId, modelId: `Icon_${profileId.replaceAll('-', '_')}`, folder: 'projects/icon-inventory-acceptance' });
    model.model.geometry.features.push(
      { id: 'union', name: 'Union', type: 'union', features: [{ id: 'union-box', name: 'Box', type: 'box' }] },
      { id: 'intersection', name: 'Intersection', type: 'intersection', features: [{ id: 'intersection-box', name: 'Box', type: 'box' }] },
      ...[
        ['rectangle', 'Rectangle'], ['circle', 'Circle'], ['box', 'Box'], ['cylinder', 'Cylinder'],
        ['lineSegment', 'Line'], ['circleCurve', 'Circular curve'], ['diskSurface', 'Disk'],
        ['planeRectangle', 'Planar rectangle'],
      ].map(([type, name]) => ({ id: `feature_${type}`, name, type })),
    );
    model.model.parameters.push({ id: 'parameter', name: 'Parameter', symbol: 'p', value: { expression: '1', unit: 'm' } });
    model.model.variables.push({ id: 'variable', name: 'Variable', symbol: 'v', expression: '1' });
    model.model.pointwiseVariables.push({ id: 'pointwise', name: 'Pointwise', symbol: 'w', expression: 'x' });
    model.model.selections.push({ id: 'selection', name: 'Selection', entity: 'domain', addresses: [] });
    model.model.integrationOperators.push({ id: 'integral', name: 'Integral', type: 'integration' });
    model.model.materials.push({ id: 'material', name: 'Material', selectionId: 'selection' });
    for (const [key, type] of [
      ['dirichlet', 'dirichlet'], ['neumann', 'neumann'], ['impedance', 'impedance'],
      ['periodicCondition', 'periodicCondition'], ['domainSource', 'domainSource'],
      ['additionalDomainSource', 'additionalDomainSource'],
    ]) model.model.physics[key] = { id: key, name: key, type };
    model.model.mesh.meshSizeControls.push({
      id: 'meshSize', name: 'Mesh size', selectionId: 'domain',
      size: { expression: '1', unit: 'mm' },
    });
    model.model.mesh.periodicPairs.push({
      id: 'periodicY', name: 'Periodic Y', lowerSelectionId: 'lower', upperSelectionId: 'upper',
      translation: [
        { expression: '0', unit: 'm' },
        { expression: '1', unit: 'm' },
        { expression: '0', unit: 'm' },
      ],
    });
    const thermal = profileId.startsWith('thermal-');
    model.model.study.push({ id: 'study', name: 'Study', type: thermal ? 'stationary' : 'frequencyDomain' });
    if (!thermal) model.model.study[0].parameterSweep = { id: 'sweep', name: 'Parameter sweep', type: 'parameterSweep', parameters: [] };
    const scenario = scenarioContracts.get(profileId);
    assert.ok(scenario, `${profileId} must have a registered scenario contract`);
    const supportedStudyTypes = Object.keys(
      scenario.capabilities?.study?.preparationByStudyTypeByProfile?.[profileId] ?? {},
    );
    assert.ok(supportedStudyTypes.includes('transient'), `${profileId} scenario contract declares transient`);
    assert.ok(supportedStudyTypes.includes('eigenfrequency'), `${profileId} scenario contract declares eigenfrequency`);
    assert.equal(
      supportedStudyTypes.includes('propagationMode'),
      propagationProfiles.has(profileId),
      `${profileId} propagation-mode route matches the supported 2D profile contracts`,
    );
    const studyVariantPaths = [];
    for (const studyType of supportedStudyTypes) {
      assert.ok(studyIconTokens[studyType], `${profileId} ${studyType} has an expected inventory token`);
      const index = model.model.study.length;
      model.model.study.push({ id: `study_${studyType}`, name: `${studyType} study`, type: studyType });
      studyVariantPaths.push([['model', 'study', index], studyIconTokens[studyType]]);
    }
    model.model.results.push(
      { id: 'field', name: 'Field', type: 'field' },
      { id: 'sweep-result', name: 'Sweep result', type: 'sweep' },
      { id: 'sweep-plot', name: 'Sweep plot', type: 'plot.sweep' },
    );

    const schemaForPath = (path) => app.modelEditorSchema.modelEditorSchemaForPath(model, path);
    const descriptor = app.treeDescriptorForModel(model, effectiveTree(app.modelSchema));
    const projection = projectSchemaTree(model, descriptor, {
      schemaForPath,
      resolveSchema: node => app.modelEditorSchema.resolveModelEditorSchema(node),
      collapsedByDefault: false,
    });
    assert.deepEqual(projection.nodes.filter(n => n.kind === 'collectionLink').map(n => n.path),
      ['parameters', 'variables', 'pointwiseVariables'].map(key => ['model', key]),
      `${profileId} tree exposes the three definition collections at their model paths`);
    const context = {
      activeApplicationPackage: app,
      isRecord: (value) => value !== null && typeof value === 'object' && !Array.isArray(value),
      legacyFieldUiView,
      resolveModelEditorSchema: (value) => app.modelEditorSchema.resolveModelEditorSchema(value),
      applicationSchemaApi: () => app.modelEditorSchema,
      valueAt: (path) => path.reduce((value, key) => value?.[key], model),
    };
    context.treeIconForDeclaration = (declaration) => treeIconForDeclaration(context, declaration);
    context.treeIconForPath = (path, resolver) => treeIconForPath(context, path, resolver);

    for (const [path, token] of [...paths, ...studyVariantPaths]) {
      if (path.at(-1) === 'parameterSweep' && thermal) continue;
      const actual = context.treeIconForPath(path, schemaForPath);
      assert.equal(typeof actual, 'string', `${profileId} ${path.join('.')} must resolve an SVG`);
      const actualToken = tokenFor.get(normalizeSvg(actual));
      assert.ok(actualToken, `${profileId} ${path.join('.')} SVG must exist in the inventory`);
      if (token) assert.equal(actualToken, token, `${profileId} ${path.join('.')} must use ${token}`);
      else assert.equal(actualToken, thermal ? 'ICON-009' : 'ICON-012', `${profileId} Study variant icon`);
    }
    for (const path of iconFreePaths) {
      assert.equal(context.treeIconForPath(path, schemaForPath), null,
        `${profileId} definition item ${path.at(-1)} intentionally has no item glyph; its collection owns the icon`);
    }
  }
});

test('G1-06 intentional icon-free definition item rows stay glyph-free in every registered profile', async (t) => {
  const readFile = files.readFile;
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/api/applications')) return Response.json({
      format: 'fullmeta-application-discovery/1',
      applications: [JSON.parse(await readFile(new URL('../catalog.json', import.meta.url), 'utf8'))],
    });
    if (url.protocol === 'file:') return new Response(await readFile(url));
    throw new Error(`Unexpected request ${url.href}`);
  });
  syncBuiltinESMExports();

  const [inventoryText] = await Promise.all([readFile(inventoryUrl, 'utf8')]);
  const inventory = parseInventory(inventoryText);
  const app = await loadApplicationPackage('fem', { schemaUrl });
  const roles = [
    {
      label: 'Parameter',
      collectionPath: ['model', 'parameters'],
      itemPath: ['model', 'parameters', 0],
      token: 'ICON-020',
      item: { id: 'parameter', name: 'Parameter', symbol: 'p', value: { expression: '1', unit: 'm' } },
      collection: model => model.model.parameters,
    },
    {
      label: 'Global variable',
      collectionPath: ['model', 'variables'],
      itemPath: ['model', 'variables', 0],
      token: 'ICON-024',
      item: { id: 'variable', name: 'Variable', symbol: 'v', expression: '1', unit: '1' },
      collection: model => model.model.variables,
    },
    {
      label: 'Pointwise variable',
      collectionPath: ['model', 'pointwiseVariables'],
      itemPath: ['model', 'pointwiseVariables', 0],
      token: 'ICON-021',
      item: { id: 'pointwise', name: 'Pointwise', symbol: 'w', expression: 'x', unit: 'm' },
      collection: model => model.model.pointwiseVariables,
    },
  ];

  for (const profileId of profiles) {
    const model = app.createModelDocument({ profileId, modelId: `G1_06_icon_free_${profileId.replaceAll('-', '_')}`, folder: 'projects/G1_06_icon_free' });
    const schemaForPath = path => app.modelEditorSchema.modelEditorSchemaForPath(model, path);
    const context = {
      activeApplicationPackage: app,
      isRecord: value => value !== null && typeof value === 'object' && !Array.isArray(value),
      legacyFieldUiView,
      resolveModelEditorSchema: value => app.modelEditorSchema.resolveModelEditorSchema(value),
      applicationSchemaApi: () => app.modelEditorSchema,
      valueAt: path => path.reduce((value, key) => value?.[key], model),
    };
    context.treeIconForDeclaration = declaration => treeIconForDeclaration(context, declaration);
    context.treeIconForPath = path => treeIconForPath(context, path, schemaForPath);

    for (const role of roles) {
      role.collection(model).push(structuredClone(role.item));
      assert.equal(
        normalizeSvg(context.treeIconForPath(role.collectionPath)),
        inventory.get(role.token),
        `${profileId} ${role.label} collection retains ${role.token}`,
      );
      assert.equal(
        context.treeIconForPath(role.itemPath),
        null,
        `${profileId} ${role.label} item row intentionally has no glyph; its collection owns the icon`,
      );
    }
  }
});
