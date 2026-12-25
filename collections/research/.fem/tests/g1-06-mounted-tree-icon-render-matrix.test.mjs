import '../../../tests/helpers/browser-dom.js';
import assert from 'node:assert/strict';
import files from 'node:fs/promises';
import test from 'node:test';
import React from '@fullmeta/module/shared/react/react-runtime.js';
import { createApplicationPackage } from '../package.js';
import { mountWidget as mountTree, projectSchemaTree } from '@fullmeta/module/tree/widget.js';
import { legacyFieldUiView } from '@fullmeta/module/annotations/annotation-language.js';
import { treeIconForDeclaration, treeIconForPath, treeIconSource } from '@fullmeta/module/model-editor/controllers/tree-controller-actions.js';

const schemaUrl = new URL('../fem.schema.json', import.meta.url);
const inventoryUrl = new URL('../specification/contracts/icon-inventory.md', import.meta.url);
const registryUrl = new URL('../fem-rust/src/scenarios/registry.json', import.meta.url);
const app = await createApplicationPackage({ schemaUrl });
const q = expression => ({ expression: String(expression), unit: 'm' });

function normalizeSvg(svg) {
  return svg.replace(/\r\n?/g, '\n').trim();
}

function inventoryMap(markdown) {
  return new Map([...markdown.matchAll(/^### (ICON-\d{3})\s*\r?\n+```svg\s*\r?\n([\s\S]*?)\r?\n```/gm)]
    .map(match => [match[1], normalizeSvg(match[2])]));
}

function rowFor(root, modelPath) {
  const pathKey = JSON.stringify(modelPath);
  return [...root.querySelectorAll('.tree-item')].find(node =>
    node.getAttribute('data-model-path') === pathKey || node.getAttribute('data-array-path') === pathKey);
}

test('G1-06 mounted Model Editor Tree rows render their declared inventory SVGs across profiles and variants', async () => {
  const [inventoryText, registryText] = await Promise.all([
    files.readFile(inventoryUrl, 'utf8'), files.readFile(registryUrl, 'utf8'),
  ]);
  const inventory = inventoryMap(inventoryText);
  const registry = JSON.parse(registryText);
  const scenarioByProfile = new Map(await Promise.all(registry.packages.map(async entry => {
    const url = new URL(`../fem-rust/src/scenarios/${entry.file}`, import.meta.url);
    return [entry.id, JSON.parse(await files.readFile(url, 'utf8'))];
  })));
  const iconRows = [
    [['model', 'selections', 0], 'ICON-002'],
    [['model', 'integrationOperators', 0], 'ICON-010'],
    [['model', 'materials', 0], 'ICON-019'],
    [['model', 'physics', 'dirichlet'], 'ICON-028'],
    [['model', 'physics', 'neumann'], 'ICON-030'],
    [['model', 'physics', 'impedance'], 'ICON-029'],
    [['model', 'physics', 'periodicCondition'], 'ICON-031'],
    [['model', 'physics', 'domainSource'], 'ICON-038'],
    [['model', 'physics', 'additionalDomainSource'], 'ICON-039'],
    [['model', 'mesh', 'meshSizeControls', 0], 'ICON-016'],
    [['model', 'mesh', 'periodicPairs', 0], 'ICON-017'],
    [['model', 'study', 0, 'parameterSweep'], 'ICON-025'],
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
    [['model', 'geometry', 'features', 1], 'ICON-014'],
  ];
  const propagationProfiles = new Set(['acoustic-2d', 'em-2d', 'elastic-2d']);
  const studyIconTokens = {
    frequencyDomain: 'ICON-012', stationary: 'ICON-009', transient: 'ICON-009',
    eigenfrequency: 'ICON-040', propagationMode: 'ICON-041',
  };

  let pathChecks = 0;
  for (const profileId of registry.packages.map(entry => entry.id)) {
    const model = app.createModelDocument({
      profileId, modelId: `MountedTreeIcon_${profileId.replaceAll('-', '_')}`,
      folder: `projects/mounted-tree-icon/${profileId}`,
    });
    const scenarioDocument = scenarioByProfile.get(profileId);
    const scenario = scenarioDocument?.schemaDocument?.['x-fem-scenario'];
    assert.ok(scenario, `${profileId} has its registered FEM scenario metadata`);
    model.model.geometry.features.push(
      { id: 'union', name: 'Union', type: 'union', features: [{ id: 'unionBox', name: 'Union box', type: 'box' }] },
      { id: 'intersection', name: 'Intersection', type: 'intersection', features: [{ id: 'intersectionRectangle', name: 'Intersection rectangle', type: 'rectangle' }] },
      ...[
        ['rectangle', 'Rectangle'], ['circle', 'Circle'], ['box', 'Box'], ['cylinder', 'Cylinder'],
        ['lineSegment', 'Line'], ['circleCurve', 'Circular curve'], ['diskSurface', 'Disk'],
        ['planeRectangle', 'Planar rectangle'],
      ].map(([type, name], index) => ({ id: `feature${index}`, name, type })),
    );
    model.model.parameters.push({ id: 'parameter', name: 'Parameter', symbol: 'p', value: { expression: '1', unit: 'm' } });
    model.model.variables.push({ id: 'variable', name: 'Variable', symbol: 'v', expression: '1', unit: '1' });
    model.model.pointwiseVariables.push({ id: 'pointwise', name: 'Pointwise', symbol: 'w', expression: 'x', unit: 'm' });
    model.model.selections.push({ id: 'selection', name: 'Selection', entity: 'domain', addresses: [] });
    model.model.integrationOperators.push({ id: 'integral', name: 'Integral', type: 'integration', selectionId: 'selection' });
    model.model.materials.push({ id: 'material', name: 'Material', selectionId: 'selection' });
    for (const [key, type] of [
      ['dirichlet', 'dirichlet'], ['neumann', 'neumann'], ['impedance', 'impedance'],
      ['periodicCondition', 'periodicCondition'], ['domainSource', 'domainSource'],
      ['additionalDomainSource', 'additionalDomainSource'],
    ]) model.model.physics[key] = { id: key, name: key, type };
    model.model.mesh.meshSizeControls.push({ id: 'meshSize', name: 'Mesh size', selectionId: 'selection', size: q(1) });
    model.model.mesh.periodicPairs.push({
      id: 'periodicY', name: 'Periodic Y', lowerSelectionId: 'lower', upperSelectionId: 'upper',
      translation: [q(0), q(1), q(0)],
    });
    const thermal = profileId.startsWith('thermal-');
    let baseStudy = model.model.study[0];
    if (!baseStudy) {
      baseStudy = { id: 'study', name: 'Study', type: thermal ? 'stationary' : 'frequencyDomain' };
      model.model.study.push(baseStudy);
    }
    if (!thermal) baseStudy.parameterSweep = { id: 'sweep', name: 'Parameter sweep', type: 'parameterSweep', parameters: [] };
    const studyTypes = Object.keys(scenarioDocument.capabilities?.study?.preparationByStudyTypeByProfile?.[profileId] ?? {});
    const studyTypeRows = [];
    for (const studyType of studyTypes) {
      assert.ok(studyIconTokens[studyType], `${profileId} ${studyType} has a declared inventory SVG`);
      if (studyType === baseStudy.type) continue;
      const studyIndex = model.model.study.length;
      model.model.study.push({ id: `study_${studyType}`, name: `${studyType} study`, type: studyType });
      studyTypeRows.push({ path: ['model', 'study', studyIndex], token: studyIconTokens[studyType], type: studyType });
    }
    model.model.results.push(
      { id: 'field', name: 'Field', type: 'field' },
      { id: 'sweepResult', name: 'Sweep result', type: 'sweep' },
      { id: 'sweepPlot', name: 'Sweep plot', type: 'plot.sweep' },
    );

    const schemaForPath = (modelPath, options) => app.modelEditorSchema.modelEditorSchemaForPath(model, modelPath, options);
    const descriptor = app.treeDescriptorForModel(model, schemaForPath([])?.['x-fullmeta-ui-tree']);
    const projection = projectSchemaTree(model, descriptor, {
      schemaForPath,
      resolveSchema: node => app.modelEditorSchema.resolveModelEditorSchema(node),
      collapsedByDefault: false,
    });
    const before = structuredClone(model);
    const iconContext = {
      activeApplicationPackage: app,
      isRecord: value => value !== null && typeof value === 'object' && !Array.isArray(value),
      legacyFieldUiView,
      resolveModelEditorSchema: node => app.modelEditorSchema.resolveModelEditorSchema(node),
      applicationSchemaApi: () => app.modelEditorSchema,
      valueAt: modelPath => modelPath.reduce((value, key) => value?.[key], model),
    };
    iconContext.treeIconForDeclaration = declaration => treeIconForDeclaration(iconContext, declaration);
    iconContext.treeIconForPath = (modelPath, resolver) => treeIconForPath(iconContext, modelPath, resolver);
    const root = document.createElement('div');
    document.body.append(root);
    let mounted;
    try {
      React.act(() => {
        mounted = mountTree(root, {
          projection,
          iconForNode: node => {
            const modelPath = node.path || node.owner?.path;
            const svg = node.projection?.iconSvg || node.iconSvg || (Array.isArray(modelPath) ? treeIconForPath(iconContext, modelPath, schemaForPath) : null);
            return treeIconSource(iconContext, svg);
          },
        });
      });
      for (const [modelPath, token] of iconRows) {
        if (modelPath.at(-1) === 'parameterSweep' && thermal) continue;
        if (modelPath[1] === 'integrationOperators' && scenario.editorOptions?.integrationOperators === false) continue;
        if (modelPath[1] === 'mesh' && modelPath[2] === 'periodicPairs' && scenario.editorOptions?.periodicPairs === false) continue;
        const row = rowFor(root, modelPath);
        assert.ok(row, `${profileId} mounted row ${JSON.stringify(modelPath)}`);
        const image = row.querySelector('.tree-item-icon');
        assert.ok(image, `${profileId} ${JSON.stringify(modelPath)} renders an icon`);
        const svg = inventory.get(token);
        assert.ok(svg, `${token} is declared in the icon inventory`);
        assert.equal(image.getAttribute('src'), `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
          `${profileId} ${JSON.stringify(modelPath)} renders exactly ${token}`);
        pathChecks++;
      }
      for (const { path: modelPath, token, type } of studyTypeRows) {
        const row = rowFor(root, modelPath);
        assert.ok(row, `${profileId} mounted Study variant ${type} at ${modelPath.join('.')}`);
        const image = row.querySelector('.tree-item-icon');
        assert.ok(image, `${profileId} ${type} Study renders an icon`);
        assert.equal(image.getAttribute('src'), `data:image/svg+xml;charset=utf-8,${encodeURIComponent(inventory.get(token))}`,
          `${profileId} ${type} Study renders ${token}`);
        pathChecks++;
      }
      assert.deepEqual(model, before, `${profileId} mounted Tree rendering does not mutate the document`);
    } finally {
      if (mounted) React.act(() => mounted.dispose());
      root.remove();
    }
    assert.equal(propagationProfiles.has(profileId), studyTypes.includes('propagationMode'),
      `${profileId} 2D/3D contract study variant inventory remains consistent`);
  }
  assert.ok(pathChecks >= 200, `rendered matrix covers all profiles/paths and Study variants; observed ${pathChecks} checks`);
});
