import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { createApplicationPackage } from '../package.js';
import { commitCheckedFieldEdit } from '../js/field-view-state.js';
import { fieldColorRange } from '../ui/field-surfaces.js';
import { Widget as FieldCuts } from '../ui/widgets/field-cuts/widget.js';
import { graphicsConsoleIssues, graphicsLayerInput, graphicsSceneInputs } from '@fullmeta/graphics/graphics-console/widget.js';
import { drawColorbar } from '@fullmeta/graphics/colorbar/widget.js';
import { drawPlot2d } from '@fullmeta/graphics/plot-2d/widget.js';
import { fieldColor } from '@fullmeta/module/shared/plots/field-color.js';

test('Study action refreshes the selected result after native progress settles', async () => {
  const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
  const binding = app.actionBindings.find(item => item.execution.operation === 'fem.studyRun');
  const receipt = { runId: 'completed-study' };
  const stopped = new Error('Study stopped');
  let busy = false;
  let failure;
  const refreshes = [];
  const services = {
    async nativeOperation() {
      busy = true;
      await settle();
      busy = false;
      if (failure) throw failure;
      return receipt;
    },
    operation: { busy: () => busy },
    result: { reloadActive: async () => refreshes.push({ busy, failure }) },
    resolveInputs: () => ({}),
  };
  const run = app.actions(services, [binding])[binding.id];
  assert.equal(await run(), receipt);
  failure = stopped;
  await assert.rejects(run(), error => error === stopped);
  assert.deepEqual(refreshes, [{ busy: false, failure: undefined }, { busy: false, failure: stopped }]);
});

test('checked field edits commit only the selected presentation setting', () => {
  const action = {
    id: 'pressure', type: 'field', name: 'Pressure',
    quantity: { type: 'fieldComponent', component: 'p', part: 'real' },
    filters: { frequency: 3000 },
  };
  const model = {model: {results: [action]}};
  const selectedPath = ['model', 'results', 0];
  const commits = [];
  const context = {
    model, selectedPath, currentTab: 'settings', isResultPath: () => true, valueAt: () => action,
    fieldPlotState: {isCurrent: true, actionId: action.id, data: {dimension: 3}},
    updateFieldPlotRecipe(id, changes) { commits.push({id, changes}); },
  };
  const edit = {model, selectedPath, path: ['quantity']};
  const quantity = {...action.quantity, part: 'magnitude'};
  assert.equal(commitCheckedFieldEdit(context, {...edit, draft: {...action, quantity}}).statusKind, 'good');
  assert.deepEqual(commits.pop(), {id: action.id, changes: {quantity}});
  assert.equal(commitCheckedFieldEdit(context, {...edit, draft: {...action, quantity, name: 'Unapplied name'}}), null);
  assert.equal(commitCheckedFieldEdit(context, {...edit, draft: {...action, quantity, filters: {frequency: 4000}}}), null);
  assert.equal(commitCheckedFieldEdit(context, {...edit, model: structuredClone(model), draft: {...action, quantity}}), null);
  assert.deepEqual(commits, []);

  const coordinate = {expression: '0.25', unit: 'mm'};
  const positions = {x: {mode: 'explicitValues', coordinate}};
  const cutEdit = {...edit, path: ['cutPlanePositions']};
  assert.equal(commitCheckedFieldEdit(context, {...cutEdit, draft: {...action, cutPlanePositions: positions}}).statusKind, 'good');
  assert.deepEqual(commits.pop(), {id: action.id, changes: {cutPlanePositions: positions}});
  action.cutPlanePositions = positions;
  const changedX = {x: {...positions.x, coordinate: {...coordinate, expression: '0.5'}}};
  const expressionEdit = {...cutEdit, path: ['cutPlanePositions', 'x', 'coordinate', 'expression']};
  assert.equal(commitCheckedFieldEdit(context, {...expressionEdit, draft: {...action, cutPlanePositions: changedX}}).statusKind, 'good');
  assert.deepEqual(commits.pop(), {id: action.id, changes: {cutPlanePositions: changedX}});
  const changedXY = {...changedX, y: {mode: 'midPlane'}};
  assert.equal(commitCheckedFieldEdit(context, {...expressionEdit, draft: {...action, cutPlanePositions: changedXY}}), null);
  context.updateFieldPlotRecipe = () => { throw new Error('X cut plane is outside the field range.'); };
  assert.deepEqual(commitCheckedFieldEdit(context, {...expressionEdit, draft: {...action, cutPlanePositions: changedX}}), {
    status: 'X cut plane is outside the field range.', statusKind: 'error',
  });
  assert.deepEqual(commits, []);
});

test('constant derived fields do not amplify floating-point noise into a color gradient', () => {
  const base=1.3461538461538463;
  const values=[base-8e-16,base-2e-16,base,base+2e-16,base+8e-16];
  const surfaces=values.map(value=>({vertices:[{value}],faces:[[0]]}));
  const [minimum,maximum]=fieldColorRange(surfaces,'real');
  assert.ok(minimum<base&&maximum>base);
  assert.ok((maximum-minimum)/base>=0.019);
  assert.deepEqual(fieldColorRange([{vertices:[{value:293.15}],faces:[[0]]}],'real'),[293.15,294.15]);
  assert.deepEqual(fieldColorRange([{vertices:[{value:5}],faces:[[0]]}],'real'),[5,6]);
  assert.deepEqual(fieldColorRange([{vertices:[{value:0}],faces:[[0]]}],'real'),[-1,1]);
});

test('field ranges weight repeated triangle-corner occurrences and share palette/range with the colorbar', () => {
  // Sixty-seven triangles provide exactly 201 finite corner occurrences with
  // the declared sorted values 0..200. These are the reference endpoints for
  // the magnitude and signed percentile policies.
  const referenceValues = Array.from({length: 201}, (_, value) => value);
  const referenceSurface = {
    vertices: referenceValues.map(value => ({value})),
    faces: Array.from({length: 67}, (_, triangle) => [triangle * 3, triangle * 3 + 1, triangle * 3 + 2]),
  };
  assert.deepEqual(fieldColorRange([referenceSurface], 'magnitude'), [0, 197]);
  assert.deepEqual(fieldColorRange([referenceSurface], 'real'), [4, 196]);
  assert.deepEqual(fieldColorRange([referenceSurface], 'imaginary'), [4, 196]);

  // One -100 shared corner has valence 80; all 160 other corners have valence
  // one. The rendered-corner multiset is 80 copies of -100 plus 0..159. Its
  // 98th-percentile index is therefore 154. Deduplicating nodes first would
  // incorrectly give [2,155], so this fixture catches that regression directly.
  const unequalValence = {
    vertices: [{value: -100}, ...Array.from({length: 160}, (_, value) => ({value}))],
    faces: Array.from({length: 80}, (_, triangle) => [0, 1 + triangle * 2, 2 + triangle * 2]),
  };
  const weightedRange = fieldColorRange([unequalValence], 'real');
  assert.deepEqual(weightedRange, [-100, 154]);
  const deduplicated = unequalValence.vertices.map(vertex => vertex.value).sort((a, b) => a - b);
  const deduplicatedRange = [deduplicated[Math.floor(.02 * (deduplicated.length - 1))], deduplicated[Math.floor(.98 * (deduplicated.length - 1))]];
  assert.deepEqual(deduplicatedRange, [2, 155]);
  assert.notDeepEqual(weightedRange, deduplicatedRange);

  const drawableUnequalValence = {
    ...unequalValence,
    vertices: unequalValence.vertices.map((vertex, index) => ({
      ...vertex,
      position: index === 0 ? [0, 0] : [Math.ceil(index / 2), index % 2 === 1 ? 0 : 1],
    })),
  };

  const fills = [], gradients = [];
  let fillStyle;
  const context = {
    canvas: {getBoundingClientRect: () => ({width: 640, height: 480})},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() { fills.push(fillStyle); },
    createLinearGradient() {
      const gradient = {stops: [], addColorStop(position, color) { this.stops.push([position, color]); }};
      gradients.push(gradient);
      return gradient;
    },
    fillRect() {}, strokeRect() {}, fillText() {}, save() {}, restore() {}, translate() {}, rotate() {},
    measureText: value => ({width: String(value).length * 6}),
  };
  Object.defineProperty(context, 'fillStyle', {get: () => fillStyle, set: value => { fillStyle = value; }});
  const project = ([x, y]) => [x, y, 0];
  const firstFace = drawableUnequalValence.faces[0];
  const firstMean = firstFace.reduce((sum, index) => sum + drawableUnequalValence.vertices[index].value, 0) / 3;
  drawPlot2d({context, project, data: {surfaces: [drawableUnequalValence], range: weightedRange, opacity: .88}, color: fieldColor});
  drawColorbar({context, width: 640, height: 480, range: weightedRange, label: 'Pressure', units: 'Pa', color: fieldColor});
  assert.equal(fills[0], fieldColor(firstMean, weightedRange, .88));
  assert.equal(gradients.length, 1);
  assert.equal(gradients[0].stops.length, 21);
  assert.deepEqual(gradients[0].stops[10], [.5, fieldColor((weightedRange[0] + weightedRange[1]) / 2, weightedRange)]);
  assert.deepEqual(gradients[0].stops[0], [0, fieldColor(weightedRange[0], weightedRange)]);
  assert.deepEqual(gradients[0].stops.at(-1), [1, fieldColor(weightedRange[1], weightedRange)]);
});

test('a FEM profile seeds the checked cut midpoint in its geometry display unit and preserves saved coordinates', async t => {
  const baseSchema = new URL('../fem.schema.json', import.meta.url);
  const alternateSchema = new URL(`../temporary-gx17-${randomUUID()}.schema.json`, import.meta.url);
  const schema = JSON.parse(readFileSync(baseSchema, 'utf8'));
  const profileOverride = { geometryDisplayUnit: 'mm' };
  schema['x-fullmeta-ui-profiles'] = { 'acoustic-3d': profileOverride };
  writeFileSync(alternateSchema, JSON.stringify(schema), { flag: 'wx' });
  t.after(() => unlinkSync(alternateSchema));

  const app = await createApplicationPackage({ schemaUrl: alternateSchema });
  const folder = 'projects/Gx17UnitTest';
  const model = app.createModelDocument({ modelId: 'Gx17UnitTest', profileId: 'acoustic-3d', folder });
  const action = {
    id: 'pressure', type: 'field', name: 'Pressure',
    quantity: { type: 'fieldComponent', component: 'p', part: 'real' },
    cutPlanePositions: { y: { mode: 'midPlane' }, z: { mode: 'midPlane' } },
  };
  model.model.results = [action];
  assert.equal(model.model.units, 'm');
  assert.equal(Object.hasOwn(app.uiProfiles['acoustic-3d'], 'geometryDisplayUnit'), false);

  const source = { scope: 'engine', path: ['fieldCutPlanes'] };
  const raw = {
    dimension: 3, frequencyHz: 3000,
    nodes: [[0, 0, 0], [.002, 0, 0], [0, .004, 0], [0, 0, .006]],
    tetrahedra: [[0, 1, 2, 3]], fields: { p: { unit: 'Pa', real: [1, 2, 3, 4] } },
  };
  const resolved = { modelFreshness: 'current', runId: 'spec-run', studyId: 'study', path: 'output/pressure.json' };
  const prepare = (model, action) => app.resultPresentation.prepareField({ model, action, raw, resolved });
  const state = prepare(model, action);
  const selectedPath = ['model', 'results', 0];
  let redraws = 0;
  const context = {
    $: () => null, model, selectedPath, currentTab: 'settings', fieldPlotState: state,
    isResultPath: () => true, valueAt: () => model.model.results[0],
    drawPreview: () => { redraws += 1; },
    updateFieldPlotRecipe(id, changes) {
      assert.equal(id, action.id);
      model.model.results[0] = { ...this.valueAt(), ...changes };
      app.renderResultSettings(context);
    },
  };
  app.renderResultSettings(context);
  const choiceRecords = () => app.engineChoiceRecords({ source, model, settingsDraft: context.valueAt() });
  assert.deepEqual(choiceRecords(), ['x', 'y', 'z'].map((axis, index) => ({ axis, midpoint: index + 1, unit: 'mm', available: true })));
  const path = ['cutPlanePositions'];
  const widget = FieldCuts({
    value: action.cutPlanePositions, path, context: { choiceRecords }, ui: { choiceSource: source },
    onCommand(command) {
      const draft = { ...context.valueAt(), cutPlanePositions: JSON.parse(command.value) };
      assert.equal(app.settingsFieldChange({ model, selectedPath, draft, path: command.path }).statusKind, 'good');
    },
  });
  const [, [xRows]] = widget.props.children;
  const [xMode] = xRows.props.children;
  const [, xControl] = xMode.props.children;
  assert.equal(xControl.props.children.props['aria-label'], 'X position mode');
  xControl.props.children.props.onChange({ target: { value: 'explicitValues' } });
  const seeded = context.valueAt().cutPlanePositions;
  assert.deepEqual(seeded.x, { mode: 'explicitValues', coordinate: { expression: '1', unit: 'mm' } });
  assert.equal(state.cutPlanes.x.coordinate, .001);
  assert.equal(redraws, 1);

  const commitCoordinateMember = (member, value) => {
    const draft = structuredClone(context.valueAt());
    draft.cutPlanePositions.x.coordinate[member] = value;
    const editPath = [...path, 'x', 'coordinate', member];
    assert.equal(app.settingsFieldChange({ model, selectedPath, draft, path: editPath }).statusKind, 'good');
  };
  commitCoordinateMember('expression', '0.00025 + 0.00025');
  commitCoordinateMember('unit', 'm');
  assert.equal(redraws, 3);
  assert.deepEqual(state.action.cutPlanePositions, {
    ...action.cutPlanePositions,
    x: { mode: 'explicitValues', coordinate: { expression: '0.00025 + 0.00025', unit: 'm' } },
  });
  assert.equal(state.cutPlanes.x.coordinate, .0005);
  assert.equal(state.resolved.runId, 'spec-run');
  assert.equal(state.data.runId, 'spec-run');

  let saved;
  await app.saveDocument({
    folder, file: 'fem_model.json', value: model, expectedHash: 'a'.repeat(64),
    async requestJson(url, request) {
      assert.equal(url, '/api/model/save');
      saved = JSON.parse(request.body).model;
      return {};
    },
  });
  assert.deepEqual(saved, model);
  assert.deepEqual(prepare(saved, saved.model.results[0]).cutPlanes, state.cutPlanes);

  const ordinary = await createApplicationPackage({ schemaUrl: baseSchema });
  const defaultModel = ordinary.createModelDocument({ modelId: 'Gx17Default', profileId: 'acoustic-3d', folder });
  assert.ok(ordinary.engineChoiceRecords({ source, model: defaultModel, settingsDraft: action }).every(record => record.unit === 'm'));
  profileOverride.geometryDisplayUnit = 's';
  writeFileSync(alternateSchema, JSON.stringify(schema));
  await assert.rejects(createApplicationPackage({ schemaUrl: alternateSchema }), /acoustic-3d geometryDisplayUnit must be m, mm, um, or nm/);
});

test('checked Study CSV uses the registered result plan to convert solver columns', async () => {
  const url = '/api/kernel/artifact?path=projects/elastic_cube/study.csv';
  const column = 'max_uz_magnitude_m';
  const app = await createApplicationPackage({
    schemaUrl: new URL('../fem.schema.json', import.meta.url),
    resolveArtifact(artifact, options) {
      assert.equal(artifact, url);
      assert.deepEqual(options, {responseType: 'text'});
      return `frequency_Hz,${column}\n1,0.02\n1,0.04\n`;
    },
  });
  const model = app.createModelDocument({profileId: 'elastic-3d', modelId: 'elasticCube', folder: 'projects/elastic_cube'});
  model.model.study = [{id: 'study', name: 'Load sweep', type: 'frequencyDomain', physicsId: 'physics'}];
  const dataset = {
    id: 'elasticStudy', source: {type: 'study', studyId: 'study'}, xColumn: 'loadScale', url,
    tabularMetadata: {
      columns: [{key: 'loadScale', unit: '1'}],
      coordinates: [1, 2].map(loadScale => ({frequencyHz: 1, values: {loadScale}})),
    },
  };
  const action = {type: 'plot.sweep', datasets: [dataset], series: [{id: 'response', column, unit: 'mm'}]};
  const presentation = app.resultPresentation;
  const source = {scope: 'engine', path: ['studyResultSeries']};
  assert.deepEqual(app.engineChoiceRecords({source, model, settingsDraft: action}), [
    {symbol: column, unit: 'm', description: 'Solver output'},
  ]);
  const em = app.createModelDocument({profileId: 'em-2d', modelId: 'emSection', folder: 'projects/em_section'});
  em.model.study = [{id: 'study', name: 'Hz study', type: 'frequencyDomain', physicsId: 'physics', discretization: {fieldFormulation: 'Hz'}}];
  assert.deepEqual(app.engineChoiceRecords({source, model: em, settingsDraft: action}), [
    {symbol: 'max_field_magnitude', unit: 'A/m', description: 'Solver output'},
  ]);
  em.model.study[0].discretization.fieldFormulation = 'fullPolarization';
  assert.deepEqual(app.engineChoiceRecords({source, model: em, settingsDraft: action}), [
    {symbol: 'max_field_magnitude', unit: 'V/m', description: 'Solver output'},
  ]);
  const entry = await presentation.prepareDataset(dataset, action, model);
  assert.deepEqual(entry.view.rows.map(row => [row.loadScale, row[column]]), [[1, .02], [2, .04]]);
  assert.deepEqual(presentation.tableColumns(action, entry).map(({key, unit}) => [key, unit]), [
    ['loadScale', '1'], [column, 'mm'],
  ]);
  const plot = presentation.renderPlot({canvas: {}, ready: [entry], action, renderer: ({data}) => data});
  assert.deepEqual(plot.series[0].points, [[1, 20], [2, 40]]);
  await assert.rejects(
    presentation.prepareDataset(dataset, {...action, series: [{...action.series[0], unit: 's'}]}, model),
    /max_uz_magnitude_m: source and display units are incompatible/,
  );
});

test('FEM result scenes map to the host loadResult action and expose both plot views', async () => {
  const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
  const calls = [];
  const loadResultAction = async selection => { calls.push(selection); };
  const actions = app.selectionActions({ loadResultAction });

  assert.deepEqual(Object.keys(actions), ['loadResult']);
  assert.equal(actions.loadResult, loadResultAction);

  const designerWidgets = app.modelSchema['x-fullmeta-ui-graphicsInterfaces'].widgets;
  assert.deepEqual(graphicsConsoleIssues(app.graphicsConsole, designerWidgets), []);
  assert.equal(designerWidgets.geometry.kind, app.graphicsWidgets.geometry.kind);

  const field = app.graphicsConsole.scenes.field;
  const globalPlot = app.graphicsConsole.scenes.globalPlot;
  assert.equal(field.onSelect, 'loadResult');
  assert.equal(globalPlot.onSelect, 'loadResult');
  assert.deepEqual(globalPlot.tabs.map(tab => tab.id), ['plot', 'table']);

  const checkedMesh = { path: 'selected-run/mesh' };
  const previewMesh = { path: 'structural-preview/mesh' };
  const runtime = { previewMesh, fieldPlotState: { resolved: { meshArtifact: checkedMesh } } };
  const structure = app.graphicsConsole.scenes.structure;
  for (const role of ['mesh', 'edges']) {
    assert.equal(graphicsLayerInput(field, role, graphicsSceneInputs(field, { runtime })), checkedMesh);
    assert.equal(graphicsLayerInput(structure, role, graphicsSceneInputs(structure, { runtime })), previewMesh);
  }

  await actions[field.onSelect]({ scene: 'field', recipeId: 'field-result' });
  await actions[globalPlot.onSelect]({ scene: 'globalPlot', recipeId: 'global-result' });
  assert.deepEqual(calls, [
    { scene: 'field', recipeId: 'field-result' },
    { scene: 'globalPlot', recipeId: 'global-result' },
  ]);
});

test('FEM infers an omitted field dimension only from unambiguous topology', async () => {
  const app = await createApplicationPackage({ schemaUrl: new URL('../fem.schema.json', import.meta.url) });
  const model = app.createModelDocument({ profileId: 'acoustic-3d', modelId: 'dimension_test', folder: 'projects/dimension_test' });
  const adapter = app.resultAdapters.forModel(model);
  const action = { type: 'field', quantity: { type: 'fieldComponent', component: 'p', part: 'real' } };
  const artifactPath = 'output/fields/pressure.json';
  const artifact = {
    frequencyHz: 3000,
    nodes: [[0, 0, 0], [0, 1, 0], [2, 0, 0], [2, 0, 1]],
    tetrahedra: [[0, 1, 2, 3]],
    fields: { p: { unit: 'Pa', real: [0, 2, 2, 5] } },
  };
  const normalize = raw => adapter.normalizeField(raw, { action, artifactPath });
  const mixed = { ...artifact, triangles: [[0, 1, 2]] };
  const dimensionError = {
    message: `${artifactPath}: field topology and model dimension disagree or are ambiguous.`,
  };

  assert.equal(normalize(artifact).dimension, 3);
  assert.equal(Object.hasOwn(normalize(artifact), 'relativeResidual'), false);
  assert.equal(Object.hasOwn(normalize(artifact), 'solver'), false);
  const withSolveDetails = normalize({ ...artifact, solver: 'faer', relativeResidual: 2.5e-12 });
  assert.equal(withSolveDetails.solver, 'faer');
  assert.equal(withSolveDetails.relativeResidual, 2.5e-12);
  const withStructuredSolveDetails = normalize({
    ...artifact,
    solver: { backend: 'rivrs', ordering: 'metis', threads: 1, constitutiveQuadrature: 'standard', unknowns: 432, residual: 4.842112022189837e-13 },
    discretization: { fieldFormulation: 'pressure', elementOrder: 1 },
  });
  assert.equal(withStructuredSolveDetails.solver, 'rivrs');
  assert.deepEqual(withStructuredSolveDetails.solverMetadata, { ordering: 'metis', threads: 1, constitutiveQuadrature: 'standard' });
  assert.equal(withStructuredSolveDetails.unknowns, 432);
  assert.equal(withStructuredSolveDetails.linearSolveResidual, 4.842112022189837e-13);
  assert.deepEqual(withStructuredSolveDetails.discretization, { fieldFormulation: 'pressure', elementOrder: 1 });
  const withPartialSolveDetails = normalize({ ...artifact, solver: { backend: 'rivrs' } });
  assert.equal(withPartialSolveDetails.solver, 'rivrs');
  assert.equal(Object.hasOwn(withPartialSolveDetails, 'unknowns'), false);
  assert.equal(Object.hasOwn(withPartialSolveDetails, 'linearSolveResidual'), false);
  assert.throws(() => normalize(mixed), dimensionError);
  assert.throws(() => normalize({ ...artifact, tetrahedra: [] }), dimensionError);
  assert.deepEqual(normalize({ ...mixed, dimension: 3 }).cells, artifact.tetrahedra);
  assert.throws(() => normalize({ ...artifact, dimension: 2 }), dimensionError);
  assert.throws(() => normalize({ ...artifact, dimension: null }), dimensionError);

  const planarModel = app.createModelDocument({ profileId: 'acoustic-2d', modelId: 'dimension_test', folder: 'projects/dimension_test' });
  const planarAdapter = app.resultAdapters.forModel(planarModel);
  const planarArtifact = {
    frequencyHz: 3000,
    nodes: [[0, 0], [0, 1], [2, 0]],
    triangles: [[0, 1, 2]],
    fields: { p: { unit: 'Pa', real: [0, 2, 2] } },
  };
  assert.equal(planarAdapter.normalizeField(planarArtifact, { action, artifactPath }).dimension, 2);
});

test('FEM draws field overlays from the matching checked result mesh', async () => {
  const calls = [];
  let completeMesh;
  const app = await createApplicationPackage({
    schemaUrl: new URL('../fem.schema.json', import.meta.url),
    resolveArtifact(url, options) {
      calls.push({ url, options });
      return new Promise(resolve => { completeMesh = resolve; });
    },
  });
  const model = app.createModelDocument({ profileId: 'acoustic-2d', modelId: 'mesh_test', folder: 'projects/mesh_test' });
  const action = { id: 'pressure', name: 'Pressure', type: 'field', quantity: { type: 'fieldComponent', component: 'p', part: 'real' } };
  const raw = {
    dimension: 2, frequencyHz: 3000,
    nodes: [[0, 0], [1, 0], [0, 1]],
    triangles: [[0, 1, 2]],
    fields: { p: { unit: 'Pa', real: [0, 1, 2] } },
  };
  const meshPath = 'projects/mesh_test/fem_runs/spec-case.mesh';
  const meshUrl = '/api/kernel/artifact?path=' + encodeURIComponent(meshPath);
  const resolve = extra => ({
    modelFreshness: 'current', runId: 'spec-run', caseIndex: 1, path: 'output/field.json', ...extra,
  });
  const checkedArtifact = { url: meshUrl, path: meshPath, runId: 'spec-run', caseIndex: 1 };
  const matchingMesh = [
    'FULLMETA_MESH/2', 'V,0,0,0,0', 'V,1,1,0,0', 'V,2,0,1,0', 'Q,1,0,1,2,7', 'FULLMETA_MESH_DATA_END',
  ].join('\n');
  const prepare = resolved => app.resultPresentation.prepareField({ raw, resolved, action, model });
  const scene = app.graphicsConsole.scenes.field;
  const availability = fieldData => app.graphicsControlAvailability({ model, scene, inputs: { fieldData } });
  let draws = 0;
  const show = fieldPlotState => app.renderResultSettings({
    model, fieldPlotState, $: () => null, isResultPath: () => false, drawPreview: () => { draws += 1; },
  });
  function draw(fieldData, showEdges = true) {
    const fills = [], strokes = [];
    const ctx = new Proxy({
      fill() { fills.push(this.fillStyle); },
      stroke() { strokes.push(this.strokeStyle); },
      createLinearGradient: () => ({ addColorStop() {} }),
    }, { get: (target, property) => target[property] ?? (() => {}) });
    const canvas = {
      getBoundingClientRect: () => ({ width: 640, height: 480 }),
      getContext: () => ctx,
      setAttribute() {},
    };
    ctx.canvas = canvas;
    const result = app.renderPreview({
      model, previewCanvas: canvas, previewContext: ctx,
      activeApplicationPackage: app, activeGraphicsSceneId: 'field', graphicsSceneInputsFor: () => ({ fieldData }),
      graphicsVisibility: role => role === 'mesh' || role === 'edges' && showEdges,
    });
    assert.ok(result.layers.includes('field'));
    return { fills, strokes };
  }

  const fallback = prepare(resolve());
  show(fallback);
  assert.deepEqual(availability(fallback).edges, { disabled: true, reason: 'This field result has no checked mesh wires.' });
  assert.equal(availability(fallback).mesh.disabled, false);
  const fallbackDraw = draw(fallback);
  assert.ok(fallbackDraw.fills.includes('rgba(129,153,175,0.13)'));
  assert.ok(!fallbackDraw.strokes.includes('rgba(163,185,204,0.36)'));

  const matching = prepare(resolve({ meshArtifact: checkedArtifact }));
  show(matching);
  show(matching);
  assert.deepEqual(calls, [{ url: meshUrl, options: { responseType: 'text', cache: 'no-store' } }]);
  assert.deepEqual(availability(matching).edges, { disabled: true, reason: 'Loading the checked result mesh…' });
  completeMesh(matchingMesh);
  await settle();
  assert.equal(draws, 1);
  assert.deepEqual(availability(matching).edges, { disabled: false, reason: '' });
  const checkedDraw = draw(matching);
  assert.ok(checkedDraw.fills.includes('rgba(129,153,175,0.12)'));
  assert.ok(checkedDraw.strokes.includes('rgba(163,185,204,0.36)'));
  assert.ok(!draw(matching, false).strokes.includes('rgba(163,185,204,0.36)'));

  const wrongCase = prepare(resolve({ meshArtifact: { ...checkedArtifact, caseIndex: 2 } }));
  show(wrongCase);
  await settle();
  assert.equal(calls.length, 1);
  assert.match(availability(wrongCase).edges.reason, /spec-case\.mesh: mesh does not belong to this checked result run and case/);

  const late = prepare(resolve({ meshArtifact: checkedArtifact }));
  show(late);
  show(fallback);
  const drawsBeforeSettle = draws;
  completeMesh(matchingMesh);
  await settle();
  assert.equal(draws, drawsBeforeSettle);
  assert.equal(availability(fallback).edges.disabled, true);
});
