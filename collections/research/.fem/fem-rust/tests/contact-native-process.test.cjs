'use strict';
// Real native model preflight and Study preparation, with no meshing/solve.
// Build the dev executable first; environment variables may select a candidate
// executable and the matching three platform DLLs without staging anything.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crate = path.resolve(__dirname, '..');
const root = path.resolve(crate, '../../..');
const executable = process.env.FULLMETA_FEM_TEST_EXE || path.join(crate,'target/debug/fullmeta-fem.exe');
const dll = process.env.FULLMETA_TEST_DLL_DIR || path.join(crate,'target/dll-build/x86_64-pc-windows-gnu/release');
const env = {...process.env, FULLMETA_ROOT:root,
  FULLMETA_MODEL_SCHEMA_FILE:path.join(root,'applications/fem/fem.schema.json'),
  FULLMETA_SCHEMA_ORIGIN:path.join(root,'applications/fem/fem.schema.json'),
  FULLMETA_CORE_DLL:path.join(dll,'fullmeta_core.dll'),
  FULLMETA_MODEL_DLL:path.join(dll,'fullmeta_model.dll'),
  FULLMETA_CONTRACTS_DLL:path.join(dll,'fullmeta_operation_contracts.dll'),
  FULLMETA_PREFLIGHT_MODEL_SHA256:''};
const load = f => JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures',f),'utf8'));
const invoke = (args, input) => spawnSync(executable,args,{input:JSON.stringify(input),env,encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});
test('spawned native preflight and preparation preserve explicitly authored contact',()=>{
  const model=load('finite-strain-contact-preflight-model.json');
  const valid=invoke(['--preflight','-','--runtime','fullmeta-fem.exe'],model);
  assert.equal(valid.status,0,`${valid.error??''} ${valid.stderr} ${valid.stdout}`);
  assert.equal(JSON.parse(valid.stdout).valid,true);
  const unsupported=invoke(['--preflight','-','--runtime','fullmeta-fem.exe'],load('unsupported-contact-preflight-model.json'));
  assert.equal(unsupported.status,1,`${unsupported.error??''} ${unsupported.stderr} ${unsupported.stdout}`);
  const report=JSON.parse(unsupported.stdout);
  assert.equal(report.valid,false);
  assert.deepEqual(report.structureErrors,[]);
  assert.ok(report.errors.some(e=>/contact is not supported/i.test(e)),JSON.stringify(report));
  const result=invoke(['--prepare-study'],{model,studyId:'study',meshFile:'mesh.msh'});
  assert.equal(result.status,0,`${result.error??''} ${result.stderr} ${result.stdout}`);
  const prepared=JSON.parse(result.stdout);
  assert.equal(prepared.request.solver,'finite-strain-3d');
  assert.equal(prepared.request.studyType,'stationary');
  assert.equal(prepared.request.studyId,'study');
  assert.deepEqual(prepared.study.rigidSphereContact,model.model.study[0].rigidSphereContact);

  const quadratic=structuredClone(model);
  quadratic.model.study[0].discretization.elementOrder=2;
  const quadraticValid=invoke(['--preflight','-','--runtime','fullmeta-fem.exe'],quadratic);
  assert.equal(quadraticValid.status,0,`${quadraticValid.error??''} ${quadraticValid.stderr} ${quadraticValid.stdout}`);
  assert.equal(JSON.parse(quadraticValid.stdout).valid,true);
  const quadraticPrepared=invoke(['--prepare-study'],{model:quadratic,studyId:'study',meshFile:'mesh.msh'});
  assert.equal(quadraticPrepared.status,0,`${quadraticPrepared.error??''} ${quadraticPrepared.stderr} ${quadraticPrepared.stdout}`);
  assert.equal(JSON.parse(quadraticPrepared.stdout).request.elementOrder,2);
});

