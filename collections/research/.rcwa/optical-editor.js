import { setCanvasFont } from "./js/canvas-font.js";
import { createSchemaProjectPackage } from '@fullmeta/module';
import { drawPlot1d } from './js/result-plot.js';
import { createSchemaTreeActionPlans } from '@fullmeta/module';
import { modelEditorActionBindings } from '@fullmeta/module';
import { drawCustomStack, drawGrating, drawIllumination, drawPeriodicCell, filmStack } from './ui/geometry-preview.js';
import { mountRcwaPanels } from './ui/editor-panels.js';

import { createDefinition, evaluateModelInputs, nextDefinitionSymbol, reservedNames, resolveDefinitions, withExpressionFields } from './js/definition-inputs.js';
import { assignedMaterials, migrateMaterials, resolveMaterials } from './js/material-regions.js';
import { orderLabel, resultExplorerView, resultPlot, studyOrder, validParameterAxis, validateDiffractionResult } from './js/result-explorer.js';
import { drawParameterMap, mapCellText } from './js/phase-map.js';
import { angleSweepView, defaultAngleSweep, emptySweep, sweepConfiguration, sweepView } from './js/parameter-sweep.js';
import { convergenceResult, convergenceView, validConvergence } from './js/convergence.js';
import { validFieldReference } from './js/vector-phase.js';
import { drawFieldMap, fieldMapResult, fieldMapView } from './js/field-map.js';

const workspace = new URL('../../', import.meta.url);
const documentInputs = { model: 'document.model', folder: 'document.folder', file: 'document.file' };
const wavelengthStudy = { id: 'rcwa-spectrum', name: 'RCWA spectrum' };
const parameterStudy = { id: 'rcwa-parameter-sweep', name: 'RCWA parameter sweep' };
const combinedStudy = { id: 'rcwa-parameter-wavelength-sweep', name: 'RCWA parameter × wavelength sweep' };
const convergenceStudy = 'rcwa-convergence';
const fieldMapStudy = 'rcwa-field-map';
const studyLabels = {
  [wavelengthStudy.id]: 'Wavelength sweep',
  [parameterStudy.id]: 'Fixed-wavelength parameter sweep',
  [combinedStudy.id]: 'Parameter × wavelength sweep',
  [convergenceStudy]: 'Fourier convergence',
  [fieldMapStudy]: 'Field map',
  'rcwa-two-parameter-sweep': 'Two-parameter sweep',
  'rcwa-angle-sweep': 'Incidence angle sweep',
};
const studyType = run => Object.hasOwn(studyLabels, run.study?.id) ? run.study.id : wavelengthStudy.id;
const sections = ['geometry', 'materials', 'excitation', 'study'];
const studySections = ['study', 'customStudy', 'setup'];
const resultQuantities = new Map([
  ['transmissionSpectrum', 'transmission'],
  ['reflectionSpectrum', 'reflection'],
  ['diffractionAngles', 'angle'],
  ['transmissionPhase', 'phase'],
  ['vectorPhase', 'vectorPhase'],
  ['jonesMatrix', 'jonesMatrix'],
  ['highTransmissionCount', 'highTransmissionCount'],
  ['powerBalance', 'balance'],
  ['layerAbsorption', 'absorption'],
]);
const convergencePath = path => path?.[0] === 'model' && path[1] === 'results' && path[2] === 'fourierConvergence';
const fieldMapPath = path => path?.[0] === 'model' && path[1] === 'results' && path[2] === 'fieldMap';
// The run a results page shows when it is opened: its own study type, when one has been run.
const pageStudy = path => convergencePath(path) ? convergenceStudy : fieldMapPath(path) ? fieldMapStudy : null;
import { opticalProfile as projectProfile } from './js/profiles.js';

function profileSettings(node, path, profile) {
  if (!node?.properties || path?.[0] !== 'model') return node;
  const vector = profile.id === 'optical-2d';
  const properties = { ...node.properties };
  let required = node.required;
  const label = (key, title, description) => {
    if (properties[key]) properties[key] = { ...properties[key], title, description };
  };
  switch (path[1]) {
    case 'customGeometry':
      if (path.length !== 2) return node;
      if (vector) required = [...new Set([...(required || []), 'periodYUm'])];
      else {
        delete properties.periodYUm;
        label('periodUm', 'Grating period along x (µm)', 'The structure is invariant along y.');
      }
      break;
    case 'excitation':
      if (path.length !== 2) return node;
      if (!vector) delete properties.azimuthAngleDeg;
      else label('incidenceAngleDeg', 'Signed inclination from +z, θ (°)',
        'Positive θ tilts toward φ and negative θ tilts toward the opposite azimuth. At θ = 0°, φ sets the transverse polarization axes.');
      break;
    case 'customStudy':
      if (path.length !== 2) return node;
      label('fourierOrder', vector ? 'X Fourier truncation Mₓ' : 'Fourier truncation M',
        'Keep spatial harmonics from −M to +M in this direction.');
      label('transmittedOrder', vector ? 'Default result order m (x)' : 'Default result order m',
        'Initial order shown in Results. The solver calculates all retained orders.');
      if (vector) {
        label('fourierOrderY', 'Y Fourier truncation Mᵧ', 'Keep spatial harmonics from −Mᵧ to +Mᵧ along y.');
        label('transmittedOrderY', 'Default result order n (y)',
          'Initial y order shown in Results. The solver calculates all retained orders.');
        properties.convolution = { ...properties.convolution, enum: ['full', 'li', 'nvf'] };
      } else {
        delete properties.fourierOrderY;
        delete properties.transmittedOrderY;
      }
      break;
    case 'materialLibrary':
      if (path.length !== 3) return node;
      label('refractiveIndexReal', 'Constant n', 'Used for the constant optical model only.');
      label('refractiveIndexImag', 'Constant k', 'Used for the constant model only. Both exterior media require k = 0.');
      break;
    default:
      return node;
  }
  return { ...node, properties, ...(required ? { required } : {}) };
}

function previewSetup({ model, selectedPath, settingsDraft }) {
  const current = model?.model;
  const selection = selectedPath?.[1];
  const draft = selectedPath?.length === 2 ? settingsDraft : null;
  if (current?.setup) return selection === 'setup' && draft ? draft : current.setup;
  const keys = current?.customGeometry ? ['customGeometry', 'ports', 'excitation', 'customStudy'] : sections;
  return Object.assign({}, ...keys.map(key => key === selection && draft ? draft : current?.[key]));
}

function simulationSnapshot(project) {
  try {
    const { parameters, variables, results, ...model } = resolveMaterials(evaluateModelInputs(project?.model), true);
    const dispersive = project.model.materialLibrary?.filter(m => m.dispersion && m.dispersion !== 'constant');
    if (dispersive?.length) model.dispersion = dispersive.map(({ dispersion, nkTable, regions }) =>
      ({ dispersion, regions, ...(dispersion === 'table' ? { nkTable } : {}) }));
    const withoutNames = layers => layers.map(({ name, ...layer }) => layer);
    if (model.customGeometry) {
      model.customGeometry = { ...model.customGeometry, layers: withoutNames(model.customGeometry.layers) };
    } else if (model.layers) {
      model.layers = withoutNames(model.layers);
    }
    if (model.geometry && model.study) {
      const geometry = { ...model.geometry };
      for (const region of ['bottom', 'middle', 'top']) {
        geometry[`${region}GratingHeightUm`] ??= model.study[`${region}SliceCount`] * model.study.sliceThicknessUm;
      }
      model.geometry = geometry;
    }
    return JSON.stringify(model, (_key, value) => {
      if (typeof value === 'number') return Number(value.toPrecision(15));
      if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
      return Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]]));
    });
  } catch {
    return null;
  }
}

function archivedPhaseReference(project, spectrum) {
  const model = project?.model;
  if (!model) return undefined;
  const axis = spectrum.parameterSweep;
  const angleSweep = axis?.symbol === 'Incidence angle';
  const samplesPerCase = axis?.secondAxis?.values.length ?? axis?.wavelengthsUm?.length ?? 1;
  const parameterIndex = axis && !angleSweep ? model.parameters?.findIndex(parameter => parameter.symbol === axis.symbol) : -1;
  if (axis && !angleSweep && !(parameterIndex >= 0)) return undefined;
  const secondIndex = model.parameters?.findIndex(parameter => parameter.symbol === axis?.secondAxis?.symbol) ?? -1;
  if (axis?.secondAxis && secondIndex < 0) return undefined;
  const references = new Map();
  return sampleIndex => {
    const caseIndex = axis?.secondAxis ? sampleIndex : Math.floor(sampleIndex / samplesPerCase);
    if (!references.has(caseIndex)) {
      let reference;
      try {
        const input = structuredClone(model);
        if (parameterIndex >= 0) input.parameters[parameterIndex].expression = String(axis.values[Math.floor(sampleIndex / samplesPerCase)]);
        if (axis?.secondAxis) input.parameters[secondIndex].expression = String(axis.secondAxis.values[sampleIndex % samplesPerCase]);
        const { customGeometry, excitation, ports, geometry, materials, setup } = resolveMaterials(evaluateModelInputs(input), true);
        const media = ports ?? materials ?? setup;
        const candidate = {
          incidentIndex: media?.incidentIndex,
          exitIndex: media?.exitIndex,
          incidentAngleDeg: angleSweep ? axis.values[caseIndex] : (excitation ?? setup)?.incidenceAngleDeg,
          incidentAzimuthDeg: (excitation ?? setup)?.azimuthAngleDeg ?? 0,
          periodXUm: (customGeometry ?? geometry ?? setup)?.periodUm,
          periodYUm: customGeometry?.periodYUm,
          exitZUm: customGeometry?.layers.reduce((depth, layer) => depth + layer.thicknessUm, 0),
        };
        if (candidate.periodYUm === undefined ? Number.isFinite(candidate.periodXUm) : validFieldReference(candidate)) {
          reference = candidate;
        }
      } catch {
        // The full result can still be used when an older request lacks phase metadata.
      }
      references.set(caseIndex, reference);
    }
    return references.get(caseIndex);
  };
}

function numericPreview(preview) {
  const { model, selectedPath, settingsDraft } = preview;
  let draft = model;
  if (selectedPath?.[0] === 'model' && settingsDraft) {
    draft = structuredClone(model);
    const parent = selectedPath.slice(0, -1).reduce((current, part) => current?.[part], draft);
    if (parent) parent[selectedPath.at(-1)] = settingsDraft;
  }
  const materialOwners = draft.model?.materialLibrary ? assignedMaterials(draft.model) : undefined;
  return { ...preview, settingsDraft: null, materialOwners,
    model: { ...draft, model: resolveMaterials(evaluateModelInputs(draft.model)) } };
}

function artifactUrl(services, folder, runId, name) {
  const url = new URL(services.network.endpoint('kernelArtifactRead'), location.origin);
  url.searchParams.set('path', `${folder}/rcwa_runs/${runId}/${name}`);
  return url;
}

async function fingerprint(model) {
  const bytes = new TextEncoder().encode(simulationSnapshot(model));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, value => value.toString(16).padStart(2, '0')).join('');
}

export async function opticalEditor({ model, modelLocation, schema, url, sources, profiles }) {
  const actionBindings = modelEditorActionBindings(schema['x-fullmeta-ui-modelEditor'], schema['x-fullmeta-ui-graphicsInterfaces']);
  const draftLocation = new URL('rcwa-draft/rcwa.json', workspace);
  const base = await createSchemaProjectPackage({
    model: model || { application: 'rcwa', 'x-fullmeta-schema': '../../applications/rcwa/rcwa.schema.json' },
    modelLocation: modelLocation || draftLocation, sources,
  });
  if (new URL(base.schemaPath, workspace).href !== url.href) {
    throw new Error('The RCWA task and its loaded schema do not match.');
  }
  let services, latest, preview, panelMount, studyViews = {}, convergence, resultDraft = {};
  let convergenceDraft = {};
  let fieldMapDraft = {}, fieldMapSettings;
  let angleDraft = { ...defaultAngleSweep }, angleSettings;
  const sweepDrafts = Object.fromEntries(studySections.map(section => [section, { ...emptySweep }]));
  const resultRuns = new Map();
  const cachedSpectra = new Map();
  let historyRequested = false, historyPending = false, historyError = '';
  let busy = false;
  let runRequested = false;
  let pendingResultRun;
  let detachMap;
  let studyMessage = '';
  const validate = value => {
    const issues = base.validateDocument({ value });
    if (issues.length) return issues;
    try {
      const numeric = evaluateModelInputs(value.model);
      const errors = base.validateDocument({ value: { ...value, model: numeric } });
      if (errors.length) return errors;
      if (numeric.customGeometry?.periodYUm === undefined) {
        return numeric.customStudy?.fourierOrderY !== undefined || numeric.customStudy?.transmittedOrderY !== undefined
          || numeric.excitation?.azimuthAngleDeg !== undefined
          ? ['Y diffraction settings and azimuth require a 2D-periodic stack.'] : [];
      }
      const { fourierOrder: mx, fourierOrderY: my, transmittedOrder: m, transmittedOrderY: n } = numeric.customStudy;
      if ((2*mx + 1) * (2*my + 1) > 625) return ['Use at most 625 Fourier harmonics across x and y.'];
      if (Math.abs(m) > mx || Math.abs(n) > my) return ['Select a diffraction order within the x/y Fourier truncation.'];
      const { periodUm, periodYUm, layers } = numeric.customGeometry;
      const invalidCircle = layers.find(layer => layer.type === 'circular2d'
        && layer.radiusUm > Math.min(periodUm, periodYUm) / 2);
      if (invalidCircle) return [`${invalidCircle.name}: circle radius must not exceed half the smaller lattice period.`];
      return [];
    } catch (error) {
      return [error.message];
    }
  };
  const validateStudy = value => {
    const issues = validate(value);
    if (issues.length) return issues;
    try {
      resolveMaterials(evaluateModelInputs(value.model), true);
      return [];
    } catch (error) {
      return [error.message];
    }
  };

  function display() {
    let evaluated, definitionError;
    try { if (preview?.model) evaluated = numericPreview(preview); }
    catch (error) { definitionError = error.message; }
    const setup = evaluated ? { ...previewSetup(evaluated), materialOwners: evaluated.materialOwners } : {};
    const showIllumination = preview?.selectedPath?.[0] === 'model' && preview.selectedPath[1] === 'excitation';
    const showResults = preview?.selectedPath?.[0] === 'model' && preview.selectedPath[1] === 'results';
    const showConvergence = convergencePath(preview?.selectedPath);
    const showFieldMap = fieldMapPath(preview?.selectedPath);
    const quantity = resultQuantities.get(preview?.selectedPath?.[2]) ?? 'transmission';
    if (showResults && !showConvergence && latest && !latest.diffraction) void loadDiffraction(latest);
    const diffraction = latest?.diffraction;
    const disabled = !services || runRequested || services.operation.busyWithDocument();
    const parameters = preview?.model?.model?.parameters || [];
    studyViews = Object.fromEntries(studySections.map(section => [
      section, sweepView(parameters, setup, sweepDrafts[section], disabled),
    ]));
    const profile = projectProfile(preview?.model);
    const vector = profile.id === 'optical-2d';
    convergence = convergenceView(setup, vector, convergenceDraft, disabled);
    fieldMapSettings = fieldMapView(setup, vector, fieldMapDraft, disabled);
    angleSettings = angleSweepView(setup, angleDraft, disabled);
    const selectedOrder = vector ? `(m, n) = (${setup.transmittedOrder}, ${setup.transmittedOrderY})` : `m = ${setup.transmittedOrder}`;
    const harmonics = (2 * setup.fourierOrder + 1) * (vector ? 2 * setup.fourierOrderY + 1 : 1);
    const studySummary = Number.isFinite(setup.wavelengthStartUm) && Number.isFinite(setup.wavelengthEndUm)
      ? `${profile.name} · ${setup.polarization} · ${setup.wavelengthStartUm}–${setup.wavelengthEndUm} µm · ${harmonics} harmonics${vector ? ' (max 625)' : ''} · Default result ${selectedOrder}`
      : '';
    let summary = historyError || (busy ? studyMessage
      : historyPending ? 'Loading the last completed run…' : 'No completed spectrum. Use Study → Run Study.');
    if (latest && !showConvergence) {
      const spectrum = latest.spectrum;
      const axis = spectrum.parameterSweep;
      const wdl = (quantity === 'transmission' ? [['TE', spectrum.wdlTeDb], ['TM', spectrum.wdlTmDb]] : [])
        .filter(([, value]) => Number.isFinite(value))
        .map(([label, value]) => `WDL ${label} ${value.toFixed(3)} dB`);
      const point = quantity === 'transmission' && spectrum.samples.length === 1
        ? [['TE (study order)', spectrum.samples[0][1]], ['TM (study order)', spectrum.samples[0][2]]]
          .filter(([, value]) => Number.isFinite(value))
          .map(([label, value]) => `${label} ${(100 * value).toPrecision(4)}%`)
        : [];
      summary = [
        `Study order ${orderLabel(studyOrder(spectrum))}`,
        ...(axis ? [axis.secondAxis ? `${axis.symbol} × ${axis.secondAxis.symbol} · ${axis.values.length} × ${axis.secondAxis.values.length} points` : `${axis.symbol} · ${axis.values.length} points`, axis.wavelengthsUm
          ? `${axis.wavelengthsUm.length} wavelengths per point` : `λ = ${axis.wavelengthUm} µm`]
          : [spectrum.samples.length === 1 ? `λ = ${spectrum.samples[0][0]} µm` : `${spectrum.samples.length} wavelengths`,
            `${spectrum.layerCount} solver layer${spectrum.layerCount === 1 ? '' : 's'}`, ...wdl, ...point]),
        ...(spectrum.convolution === 'nvf' ? ['NVF factorization'] : []),
        ...(spectrum.convolution === 'li' ? ['Li factorization'] : []),
        ...(preview?.model && simulationSnapshot(preview.model) !== latest.modelSnapshot ? ['Inputs have changed'] : []),
        ...(busy ? ['New study running'] : []),
      ].join(' · ');
    }
    const note = pendingResultRun ? 'Loading study results…' : historyError
      || (diffraction?.pending ? 'Loading individual diffraction orders…' : diffraction?.error);
    const fieldMap = showFieldMap ? fieldMapResult(diffraction?.data, resultDraft) : undefined;
    if (showFieldMap) {
      summary = pendingResultRun ? 'Loading the field map…' : historyError || (fieldMap
        ? simulationSnapshot(preview.model) === latest.modelSnapshot ? '' : 'Task inputs have changed since this field map.'
        : diffraction?.pending ? 'Loading the field map…' : busy ? studyMessage
          : 'Use Study → Field map to record E through the stack, then open this page.');
    }
    const results = showResults && !showConvergence && !showFieldMap
      ? resultExplorerView(latest?.spectrum, diffraction?.data, { ...resultDraft, quantity }, note, latest?.phaseReferenceAt,
        preview?.model?.model)
      : undefined;
    const comparison = showConvergence ? convergenceResult(latest?.spectrum, resultDraft) : undefined;
    if (showConvergence) {
      summary = pendingResultRun ? 'Loading convergence results…' : historyError || (comparison
        ? simulationSnapshot(preview.model) === latest.modelSnapshot ? '' : 'Task inputs have changed since this check.'
        : busy ? studyMessage : 'Use Study → Fourier convergence to compare truncations.');
    }
    panelMount?.update({
      illumination: { incidenceAngleDeg: setup.incidenceAngleDeg, azimuthAngleDeg: setup.azimuthAngleDeg,
        incidentIndex: setup.incidentIndex, polarization: setup.polarization, vector },
      films: filmStack(setup), definitionError, studies: studyViews, convergence, studyDisabled: disabled, studySummary,
      fieldMapStudy: fieldMapSettings, fieldMap,
      angle: angleSettings,
      studyStatus: busy ? studyMessage : latest?.spectrum.convergence ? 'Open Results → Fourier convergence.'
        : latest?.spectrum.fieldMap ? 'Open Results → Field map.'
        : latest ? 'Open Results to view the completed spectrum.' : '',
      results, comparison, summary, runs: [...resultRuns.values()], runId: pendingResultRun || latest?.runId,
      librarySource: !showConvergence && !showFieldMap && !pendingResultRun && diffraction?.data
        ? { spectrum: latest.spectrum, result: diffraction.data, referenceAt: latest.phaseReferenceAt } : undefined,
      href: latest ? artifactUrl(services, latest.folder, latest.runId, 'result.json').href : undefined,
    });
    detachMap?.();
    detachMap = undefined;
    if (!preview?.previewCanvas) return;
    const { previewCanvas: canvas, previewContext: context } = preview;
    const label = canvas.ownerDocument.querySelector('#preview-summary');
    const graphicsNote = canvas.ownerDocument.querySelector('#geometry-note');
    if (graphicsNote) {
      graphicsNote.textContent = showResults ? summary
        : showIllumination ? 'Angles and field directions use the incident medium.'
          : 'Geometry preview · layers are ordered from the incident side toward the exit.';
    }
    if (!showResults) {
      if (definitionError) {
        if (label) label.textContent = definitionError;
        canvas.setAttribute('aria-label', definitionError);
        if (context) context.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }
      if (showIllumination) {
        if (label) label.textContent = 'Incident plane wave';
        canvas.setAttribute('aria-label', vector ? 'Wave in the plane of incidence, with z directed into the stack'
          : 'Incident wave in the x–z plane, with x along the grating period and z directed into the stack');
        if (context) drawIllumination({ canvas, context, setup });
        return;
      }
      const geometry = evaluated?.model?.model?.customGeometry;
      if (geometry) {
        const editingLayer = preview.selectedPath?.[1] === 'customGeometry'
          && preview.selectedPath?.[2] === 'layers' && Number.isInteger(preview.selectedPath?.[3]);
        const selectedIndex = editingLayer ? preview.selectedPath[3] : -1;
        if (vector) {
          if (label) label.textContent = 'RCWA 2D · xy unit cell';
          canvas.setAttribute('aria-label', 'Top view of one period in x and y');
          if (context) drawPeriodicCell({ canvas, context, geometry, selectedIndex, materialOwners: setup.materialOwners });
          return;
        }
        if (label) label.textContent = 'RCWA 1D · grating cross-section';
        canvas.setAttribute('aria-label', 'One period of the custom layer stack in incident-to-exit order');
        if (context) drawCustomStack({ canvas, context, geometry, selectedIndex, materialOwners: setup.materialOwners });
        return;
      }
      if (label) label.textContent = '14-layer coating and tapered grating';
      canvas.setAttribute('aria-label', 'From the incident side: 14 films from f14 to f1, finite substrate, and one period of the tapered grating');
      if (context) drawGrating({ canvas, context, setup });
      return;
    }
    if (showFieldMap) {
      if (fieldMap) {
        if (label) label.textContent = fieldMap.plot.title;
        canvas.setAttribute('aria-label', `${fieldMap.plot.title}. Horizontal axis x in micrometres, vertical axis z into the stack.`);
        drawFieldMap(canvas, context, fieldMap.plot);
      } else {
        if (label) label.textContent = 'Field map';
        canvas.setAttribute('aria-label', 'No field map');
        if (context) {
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.fillStyle = '#a9b6c8';
          setCanvasFont(context, '13px system-ui');
          context.fillText(summary || 'No field map.', 20, 34);
        }
      }
      return;
    }
    if (results?.parameterMap) {
      const map = results.parameterMap;
      if (label) label.textContent = map.title;
      if (graphicsNote) graphicsNote.textContent = `${mapCellText(map)} · Hover for values, click to select a cell.`;
      canvas.setAttribute('aria-label', `${map.title}. Horizontal axis ${map.xLabel}. Vertical axis ${map.yLabel}. Values in ${map.unit}.`);
      detachMap = drawParameterMap(canvas, context, map, (x, y) => {
        const alongY = results.selection.horizontal === 'secondParameter';
        resultDraft = { ...resultDraft, pointIndex: alongY ? y : x, sliceIndex: alongY ? x : y };
        display();
      });
      return;
    }
    const plot = showConvergence
      ? comparison?.plot || { title: 'Fourier convergence', series: [], xAxis: { label: 'Retained Fourier harmonics' } }
      : resultPlot(latest?.spectrum, diffraction?.data, results.selection, latest?.phaseReferenceAt);
    const legend = [...new Set(plot.series.map(item => item.label))];
    if (label) label.textContent = [plot.title, legend.join(' / ')].filter(Boolean).join(' · ');
    canvas.setAttribute('aria-label', `${plot.title} versus ${plot.xAxis.label}`);
    drawPlot1d({ canvas, data: plot, showIsolatedPoints: true });
    if (!plot.series.length && context) {
      context.fillStyle = '#a9b6c8';
      setCanvasFont(context, '13px system-ui');
      let unavailable = 'No data for this plot and order.';
      if (!showConvergence && quantity === 'jonesMatrix') unavailable = 'The Jones matrix is shown in Results.';
      if (!showConvergence && quantity === 'highTransmissionCount') unavailable = 'The cell counts are shown in Results.';
      if (!showConvergence && quantity === 'angle' && results.hasAngles) {
        unavailable = 'This order has no real exit angle in the displayed sweep.';
      }
      if (quantity === 'vectorPhase' && results.vectorPhase) unavailable = 'No defined s/p phase for this selection.';
      const message = showConvergence ? summary : latest ? unavailable : historyError || (busy ? studyMessage
        : historyPending ? 'Loading the last completed run…' : 'Use Study → Run Study to calculate the spectrum.');
      context.fillText(message, 20, 34);
    }
  }

  async function loadDiffraction(run) {
    run.diffraction = { pending: true };
    try {
      const response = await fetch(artifactUrl(services, run.folder, run.runId, 'result.json'), { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      run.diffraction = { data: validateDiffractionResult(await response.json(), run.spectrum) };
    } catch (error) {
      run.diffraction = { error: `Could not load individual diffraction orders. ${error.message}` };
    }
    if (run === latest) display();
  }

  async function readSpectrum(folder, run, model) {
    if (!/^[A-Za-z0-9_-]+$/.test(run.runId)) throw new Error('Invalid RCWA run ID.');
    const response = await fetch(artifactUrl(services, folder, run.runId, 'spectrum.json'), { cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not open the RCWA spectrum (${response.status}).`);
    const spectrum = await response.json();
    if (spectrum.format !== 'fullmeta-rcwa-spectrum-summary/1' || !Array.isArray(spectrum.samples)
        || !spectrum.samples.length || !spectrum.samples.every(row => Array.isArray(row)
          && Number.isFinite(row[0]) && row.slice(1).every(value => value === null || Number.isFinite(value)))
        || !validParameterAxis(spectrum) || !validConvergence(spectrum)) {
      throw new Error('The RCWA spectrum file is invalid.');
    }
    let solvedProject = run.inputFingerprint && run.inputFingerprint === await fingerprint(model) ? model : null;
    let modelSnapshot = solvedProject ? simulationSnapshot(solvedProject) : null;
    if (modelSnapshot === null) {
      try {
        const request = await fetch(artifactUrl(services, folder, run.runId, 'request.json'), { cache: 'no-store' });
        if (request.ok) {
          const original = await request.json();
          if (original?.model) {
            solvedProject = prepareModel(original);
            modelSnapshot = simulationSnapshot(solvedProject);
          }
        }
      } catch {
        // The spectrum is still usable when an older input snapshot is unavailable.
      }
    }
    return { spectrum, folder, runId: run.runId, modelSnapshot,
      phaseReferenceAt: archivedPhaseReference(solvedProject, spectrum) };
  }

  async function loadLatest() {
    if (!services || historyRequested || !preview?.model || latest) return;
    const { model, folder, file } = services.resolveInputs(documentInputs);
    if (!model || !folder || !file) return;
    historyRequested = historyPending = true;
    display();
    try {
      const url = new URL(services.network.endpoint('modelRuns'), location.origin);
      url.searchParams.set('folder', folder);
      const result = await services.network.requestJson(url, { method: 'GET' });
      const completed = (result.runs || []).filter(entry => entry.application === 'rcwa'
        && entry.state === 'completed' && entry.documentFile === file);
      for (const run of completed) {
        const kind = studyType(run);
        if (!resultRuns.has(kind)) resultRuns.set(kind, { ...run, label: studyLabels[kind] });
      }
      if (completed.length && !latest && !pendingResultRun) {
        const page = pageStudy(preview?.selectedPath);
        const preferred = page ? resultRuns.get(page) : null;
        await selectResultRun((preferred || completed[0]).runId);
      }
    } catch (error) {
      historyError = `Could not load RCWA results. ${error.message}`;
    } finally {
      historyPending = false;
      display();
    }
  }

  async function selectResultRun(runId) {
    const run = [...resultRuns.values()].find(entry => entry.runId === runId);
    if (!run || runId === latest?.runId && !pendingResultRun) return;
    pendingResultRun = runId;
    historyError = '';
    display();
    try {
      const { model, folder } = services.resolveInputs(documentInputs);
      const spectrum = cachedSpectra.get(runId) || await readSpectrum(folder, run, model);
      if (pendingResultRun === runId) {
        cachedSpectra.set(runId, spectrum);
        resultDraft = {};
        latest = spectrum;
      }
    } catch (error) {
      if (pendingResultRun === runId) historyError = `Could not load RCWA results. ${error.message}`;
    } finally {
      if (pendingResultRun === runId) {
        pendingResultRun = null;
        display();
      }
    }
  }

  async function runStudy(binding, invocation) {
    if (runRequested || services.operation.busyWithDocument()) throw new Error('Finish the active editor operation first.');
    const { folder, file } = services.resolveInputs(documentInputs);
    if (!folder || !file) throw new Error('Save the RCWA task before running it.');
    const isParameterAction = binding.id === 'rcwa.runParameterSweep';
    const isConvergenceAction = binding.id === 'rcwa.runConvergence';
    const isAngleAction = binding.id === 'rcwa.runAngleSweep';
    const isFieldMapAction = binding.id === 'rcwa.runFieldMap';
    if (isParameterAction && invocation?.input && !invocation.input.parameterSweep) {
      throw new Error('The parameter sweep needs a parameterSweep configuration.');
    }
    const study = studyViews[preview?.selectedPath?.[1]];
    const parameterSweep = invocation?.input?.parameterSweep ?? (isParameterAction && study ? sweepConfiguration(study) : undefined);
    if (isParameterAction && !parameterSweep) throw new Error('Select a Study before running a parameter sweep.');
    const check = invocation?.input?.convergence ?? (isConvergenceAction && !invocation?.input ? convergence?.configuration : undefined);
    if (isConvergenceAction && !check) throw new Error(convergence?.issue || 'Provide a convergence configuration.');
    const angleSweep = invocation?.input?.angleSweep ?? (isAngleAction && !invocation?.input ? angleSettings?.configuration : undefined);
    if (isAngleAction && !angleSweep) throw new Error(angleSettings?.issue || 'Provide an incidence angle sweep configuration.');
    const fieldMapRequest = invocation?.input?.fieldMap
      ?? (isFieldMapAction && !invocation?.input ? fieldMapSettings?.configuration : undefined);
    if (isFieldMapAction && !fieldMapRequest) throw new Error(fieldMapSettings?.issue || 'Provide a field map configuration.');
    if ([check, parameterSweep, angleSweep, fieldMapRequest].filter(Boolean).length > 1) {
      throw new Error('Choose one sweep, convergence check or field map.');
    }
    runRequested = busy = true;
    studyMessage = fieldMapRequest ? 'Calculating the field map…' : check ? 'Comparing Fourier truncations…'
      : angleSweep ? 'Calculating the RCWA incidence angle sweep…'
        : parameterSweep ? 'Calculating the RCWA parameter sweep…' : 'Calculating the RCWA wavelength sweep…';
    display();
    try {
      const receipt = await services.nativeOperation(binding.execution, () => {
        const inputs = services.resolveInputs(binding.execution.inputs);
        const current = services.resolveInputs(documentInputs);
        if (current.folder !== folder || current.file !== file) {
          throw new Error('The opened document changed before native execution.');
        }
        const errors = validateStudy(inputs.model);
        if (errors.length) throw new Error(errors[0]);
        if (check) return { ...inputs, convergence: check };
        if (fieldMapRequest) return { ...inputs, fieldMap: fieldMapRequest };
        if (angleSweep) return { ...inputs, angleSweep };
        return parameterSweep ? { ...inputs, parameterSweep } : inputs;
      }, invocation);

      const kind = studyType(receipt);
      cachedSpectra.delete(resultRuns.get(kind)?.runId);
      resultRuns.set(kind, { ...receipt, label: studyLabels[kind] });
      historyError = '';
      await selectResultRun(receipt.runId);
      return receipt;
    } finally {
      runRequested = busy = false;
      display();
      services.ui.updateActionAvailability();
    }
  }

  function modelWithSections(model, inputs) {
    const properties = schema.properties.model.properties;
    const next = { ...model };
    delete next.setup;
    for (const section of sections) {
      next[section] = Object.fromEntries(Object.keys(properties[section].properties)
        .filter(field => Object.hasOwn(inputs, field)).map(field => [field, structuredClone(inputs[field])]));
    }
    return next;
  }

  function prepareModel(document) {
    const model = document?.model;
    if (!model || typeof model !== 'object' || Array.isArray(model)) return document;
    const defaults = schema.properties.model.properties.results.default;
    let current = model;
    if (!Object.hasOwn(model, 'results')) {
      current = { ...model, results: structuredClone(defaults) };
    } else if (model.results && typeof model.results === 'object' && !Array.isArray(model.results)
        && Object.keys(defaults).some(key => !Object.hasOwn(model.results, key))) {
      current = { ...model, results: { ...structuredClone(defaults), ...model.results } };
    }
    const properties = schema.properties.model.properties.setup.properties;
    if (model.setup && !model.customGeometry && !sections.some(section => Object.hasOwn(model, section))
        && Object.keys(model.setup).every(field => Object.hasOwn(properties, field))) {
      current = modelWithSections(current, model.setup);
    }
    if (current.parameters === undefined || current.variables === undefined) {
      current = { parameters: [], variables: [], ...current };
    }
    current = withExpressionFields(migrateMaterials(current));
    return current === model ? document : { ...document, model: current };
  }

  return {
    ...base,
    creationTransport: 'runtime',
    fieldOverview: false,
    nativeBindings: true,
    actionBindings: [...base.actionBindings, ...actionBindings],
    manifest: { ...base.manifest, name: 'RCWA' },
    launcher: { profiles, defaultProfileId: 'optical-1d', separateProfiles: true },
    scenarioMetadata: { profiles },
    defaultUiProfile: { ...base.defaultUiProfile,
      behavior: { ...base.defaultUiProfile.behavior, tree: { collapsedByDefault: true } } },
    modelEditorUi: { ...base.modelEditorUi, ...schema['x-fullmeta-ui-modelEditor'], projectRootFolder: '.' },
    modelEditorSchema: {
      ...base.modelEditorSchema,
      modelEditorSchemaForPath(value, path, options) {
        return profileSettings(base.modelEditorSchema.modelEditorSchemaForPath(value, path, options),
          path, projectProfile(value));
      },
      validateFullMetaModel: validateStudy,
      validateFullMetaModelWithRules: validate,
    },
    validateDocument({ value }) { return validate(value); },
    settingsFieldChange({ selectedPath }) {
      return { redrawPreview: selectedPath?.[1] === 'materialLibrary' };
    },
    editorFactories: { ...base.editorFactories, uniqueDefinitionSymbol: nextDefinitionSymbol },
    treeActionPlans(context) {
      return createSchemaTreeActionPlans({
        ...context, descriptor: schema['x-fullmeta-ui-tree'],
        itemFactories: { ...base.editorFactories, rcwaDefinition: createDefinition },
      });
    },
    editorDomain: {
      reservedParameterSymbolsForModel: reservedNames,
      reservedExpressionSymbolsForModel: reservedNames,
      resolveModelParameters(entries) {
        const model = services?.resolveInputs(documentInputs)?.model?.model || preview?.model?.model;
        return entries === model?.variables ? resolveDefinitions(model.parameters, entries) : resolveDefinitions(entries);
      },
    },
    validateProjectCreation() { return ''; },
    prepareModelForEditor(source) {
      return { model:source, profile:projectProfile(source), appliedDefault:null };
    },
    rootLabel: project => project?.metadata?.name || 'RCWA',
    renderPreview(args) {
      const page = pageStudy(args.selectedPath);
      const entered = page && page !== pageStudy(preview?.selectedPath);
      preview = args;
      const run = entered && resultRuns.get(page);
      if (run && !pendingResultRun && latest?.runId !== run.runId) void selectResultRun(run.runId);
      else display();
      void loadLatest();
    },
    mountEditorPanels({ settingsView }) {
      const headings = Object.fromEntries(schema['x-fullmeta-ui-modelEditor'].panels.map(({ selector, heading }) =>
        [selector.slice(1), heading]));
      const mount = mountRcwaPanels(settingsView, headings, {
        onSweepChange(section, changes) { sweepDrafts[section] = { ...sweepDrafts[section], ...changes }; display(); },
        onConvergenceChange(changes) { convergenceDraft = { ...convergenceDraft, ...changes }; display(); },
        onFieldMapChange(changes) { fieldMapDraft = { ...fieldMapDraft, ...changes }; display(); },
        onAngleChange(changes) { angleDraft = { ...angleDraft, ...changes }; display(); },
        onResultChange(changes) { resultDraft = { ...resultDraft, ...changes }; display(); },
        onSelectRun: selectResultRun,
      });
      panelMount = mount;
      try { display(); }
      catch (error) { panelMount = null; mount.dispose(); throw error; }
      return () => {
        detachMap?.();
        detachMap = undefined;
        panelMount = null;
        preview = null;
        mount.dispose();
      };
    },
    actions(editorServices) {
      services = editorServices;
      display();
      void loadLatest();
      return {
        ...base.actions(services),
        ...Object.fromEntries(actionBindings.map(binding => [binding.id, invocation => runStudy(binding, invocation)])),
      };
    },
  };
}
