import test from 'node:test';
import assert from 'node:assert/strict';
import { checkedFrequencyObjective } from '../fem-frequency-result.js';

const settings = { studyId: 'study', objective: 'pressure', objectiveUnit: 'kPa',
  variables: [{ name: 'freq', unit: 'kHz' }] };
const modelPath = 'projects/example/optimizer-evaluation.json', modelHash = 'a'.repeat(64);
const model = { application: 'fem', scenario:{profileId:'acoustic-2d'}, model: { parameters: [{ symbol: 'freq', unit: 'kHz' }],
  variables: [{ symbol: 'pressure', unit: 'kPa' }], study: [{ id: 'study', type: 'frequencyDomain' }] } };
const runId = 'study-123', runDirectory = `projects/example/fem_runs/${runId}`;
const terminal = { type: 'complete', state: 'success', totalPoints: 1, completedPoints: 1, runId, runDirectory,
  csv: 'output/study.csv', operationContract: { id: 'fem.studyRun', version: 1, digest: 'b'.repeat(64) },
  outputFiles: [`${runDirectory}/run.json`, `${runDirectory}/request.json`, `${runDirectory}/output/study.csv`] };
const receipt = { schema: 'fullmeta-run/1', kind: 'study', state: 'completed', runId,
  operationId: 'op-1', operationContract: terminal.operationContract,
  model: { file: modelPath, sha256: modelHash, snapshot: model }, study: { id: 'study',snapshot:model.model.study[0] },
  artifacts: { csv: 'output/study.csv' }, progress: { totalPoints: 1, completedPoints: 1 } };
const request = { schema:'fem-solver-request/1',solver:'acoustic-2d',modelFile:'model.json',studyId: 'study',sweepCsv:'study.csv', frequencyCases: [{ frequencyHz: 3000,
  parameterOverrides:model.model.parameters,caseOverrides:{modelFile:'case-work/case-0001/model.json'},
  globalParameters: { freq: 3000 }, globalParameterDimensions: { freq: [0, 0, -1, 0, 0] } }] };
const proposal = { parameters: { freq: 3 } };
const args = { terminal, receipt, request, runModel:structuredClone(model), csv: 'frequency_Hz,pressure\n3000,2500\n', model, modelPath, modelHash, confirmedModelHash: modelHash, settings, proposal, operationId: 'op-1' };

test('reads a checked global variable without a plot and converts SI to the declared unit', () => {
  const result = checkedFrequencyObjective(args);
  assert.equal(result.valueSI, 2500);
  assert.equal(result.value, 2.5);
  assert.equal(result.csvPath, `${runDirectory}/output/study.csv`);
});

test('rejects stale or unrelated run receipts and artifacts', () => {
  assert.throws(() => checkedFrequencyObjective({ ...args, receipt: { ...receipt, runId: 'other' } }), /receipt/i);
  assert.throws(() => checkedFrequencyObjective({ ...args, terminal: { ...terminal, outputFiles: terminal.outputFiles.slice(0, 2) } }), /artifacts/i);
  assert.throws(() => checkedFrequencyObjective({ ...args, modelHash: 'c'.repeat(64) }), /receipt/i);
  assert.equal(checkedFrequencyObjective({ ...args, receipt: {...receipt, model: {...receipt.model, sha256:'c'.repeat(64)}} }).nativeModelHash, 'c'.repeat(64));
  assert.throws(() => checkedFrequencyObjective({ ...args, receipt: { ...receipt, operationId: 'different' } }), /receipt/i);
  assert.throws(() => checkedFrequencyObjective({ ...args, operationId: 'different' }), /receipt/i);
  assert.throws(() => checkedFrequencyObjective({ ...args, terminal: { ...terminal, operationId: 'different' } }), /identity/i);
});

test('requires the actual single requested case and matching parameter units', () => {
  assert.throws(() => checkedFrequencyObjective({ ...args, proposal: { parameters: { freq: 3.1 } } }), /parameter freq/i);
  assert.throws(() => checkedFrequencyObjective({ ...args, request: { ...request, frequencyCases: [request.frequencyCases[0], request.frequencyCases[0]] } }), /exactly one case/i);
  assert.throws(() => checkedFrequencyObjective({ ...args, csv: 'frequency_Hz,pressure\n3100,2500\n' }), /frequency/i);
  assert.throws(() => checkedFrequencyObjective({ ...args, csv: 'frequency_Hz,pressure\n3000,2500\n3000,2600\n' }), /exactly one row/i);
});

test('does not silently optimize a complex or missing global variable', () => {
  assert.throws(() => checkedFrequencyObjective({ ...args, csv: 'frequency_Hz,pressure_re,pressure_im\n3000,2500,3\n' }), /complex/i);
  assert.throws(() => checkedFrequencyObjective({ ...args, csv: 'frequency_Hz,other\n3000,2500\n' }), /unambiguous/i);
  assert.equal(checkedFrequencyObjective({ ...args, csv: 'frequency_Hz,pressure_re,pressure_im\n3000,2500,0\n' }).value, 2.5);
});

test('checks exactly one frequency column with the FEM CSV rounding allowance',()=>{
  const lowRequest={...request,frequencyCases:[{...request.frequencyCases[0],frequencyHz:1.00004e-8}]};
  assert.equal(checkedFrequencyObjective({...args,request:lowRequest,csv:'frequency_Hz,pressure\n0.000000010000,2500\n'}).value,2.5);
  assert.throws(()=>checkedFrequencyObjective({...args,csv:'frequency_Hz,frequency_GHz,pressure\n3000,2,2500\n'}),/frequency/i);
  assert.throws(()=>checkedFrequencyObjective({...args,request:lowRequest,csv:'frequency_Hz,pressure\n0.000000010001,2500\n'}),/frequency/i);
});
