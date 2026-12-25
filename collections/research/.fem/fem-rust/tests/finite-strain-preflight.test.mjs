import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {createModelDocument} from '../../js/project-factory.js';
import {composeScenarioContracts} from '../../js/scenario-discovery.js';
import {validateJsonSchema, validateModelReport, validateModelRules} from '@fullmeta/core/model-rust/js/api.js';

test('experimental finite-strain starter passes the composed model validation', () => {
  const app = fileURLToPath(new URL('../../', import.meta.url));
  const directory = join(app, 'fem-rust/src/scenarios');
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const registry = read(join(directory, 'registry.json'));
  const packages = registry.packages.map(entry => ({registry:entry, contract:read(join(directory, entry.file))}));
  const {schema} = composeScenarioContracts(read(join(app, 'fem.schema.json')), packages);
  const scenario = read(join(directory, 'finitestrain3d.json'));
  const metadata = scenario.schemaDocument['x-fem-scenario'];
  const profileId = scenario.id;
  const model = createModelDocument({modelId:'FiniteStrainPreflight', profileId, folder:'projects/finite_strain_preflight'}, {
    applicationId:'fem', schemaPath:'applications/fem/fem.schema.json',
    profiles:{[profileId]:{...metadata.profile, elementFamily:'tetrahedron', formulation:'displacement', starterDefaults:metadata.starterDefaults}},
  });
  const q = (expression, unit) => ({expression:String(expression), unit});
  model.model.geometry.features.push({id:'block',name:'Block',type:'box',position:[q(0,'m'),q(0,'m'),q(0,'m')],size:[q(1,'m'),q(1,'m'),q(1,'m')]});
  model.model.selections.push(
    {id:'domain',name:'Domain',entity:'domain',addresses:[{membership:{block:'inside'}}]},
    {id:'boundary',name:'Boundary',entity:'boundary',addresses:[{membership:{block:'boundary'}}]},
  );
  model.model.materials.push({id:'solid',name:'Solid',selectionId:'domain',youngModulus:q(12,'Pa'),poissonRatio:'0.25'});
  model.model.physics.domainSelectionIds=['domain'];
  model.model.physics.wall={id:'wall',name:'Fixed boundary',type:'dirichlet',selectionId:'boundary',value:q(0,'m'),fieldValues:[q(0,'m'),q(0,'m'),q(0,'m')]};
  model.model.study=[{id:'study',name:'Stationary',type:'stationary',physicsId:'physics',discretization:{fieldFormulation:'displacement',elementOrder:1},solver:{backend:'faer',ordering:'default',threads:1,constitutiveQuadrature:'standard'}}];
  writeFileSync(join(app,'fem-rust/target/finite-strain-preflight-model.json'), JSON.stringify(model, null, 2));
  assert.deepEqual(validateJsonSchema(model,schema), []);
  assert.deepEqual(validateModelRules(model,{},schema), []);
  assert.deepEqual(validateModelReport(model,{},schema), {valid:true, errors:[], structureErrors:[]});
  const quadratic = structuredClone(model);
  quadratic.model.study[0].discretization.elementOrder = 2;
  assert.equal(quadratic.model.mesh.gmsh.elementOrder, 1, 'P2 field uses straight-sided P1 geometry');
  assert.deepEqual(validateModelReport(quadratic,{},schema), {valid:true, errors:[], structureErrors:[]});
  const harmonic = structuredClone(model);
  harmonic.model.physics.frequency = q(1,'Hz');
  assert.ok(validateJsonSchema(harmonic,schema).length > 0, 'frequency is not supported');
  const transient = structuredClone(model);
  transient.model.study[0].type = 'transient';
  assert.ok(validateModelReport(transient,{},schema).errors.length > 0, 'transient is not supported');
  const traction = structuredClone(model);
  traction.model.physics.wall.type = 'neumann';
  assert.ok(validateModelReport(traction,{},schema).errors.length > 0, 'traction is not supported');
});
