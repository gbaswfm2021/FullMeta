import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {materialPropertyDescriptors} from '../../js/material-properties.js';
import {materialTreeItem} from '../../js/material-tree.js';
import {composeScenarioContracts} from '../../js/scenario-discovery.js';

for(const name of ['thermal2d','thermal3d']) test(`${name} exposes capacity without inventing a solver value`,async()=>{
  const data=JSON.parse(await readFile(new URL(`../src/scenarios/${name}.json`,import.meta.url),'utf8'));
  const profile=data.schemaDocument['x-fem-scenario'];
  const descriptor=materialPropertyDescriptors(profile,{properties:{}}).find(item=>item.key==='volumetricHeatCapacity');
  assert.equal(descriptor.default.expression,'');
  assert.equal(descriptor.default.unit,'W*s/(m^3*K)');
  const model={model:{materials:[],selections:[{id:'domain',entity:'domain'}]}};
  const material=materialTreeItem({model,destinationPath:'',makeId:()=> 'material',makeName:()=> 'Material',profile});
  assert.equal(Object.hasOwn(material,'volumetricHeatCapacity'),false);
  assert.equal(material.thermalConductivity.expression,'1');
});

test('material Study scopes must declare valid distinct kinds',async()=>{
  const base=JSON.parse(await readFile(new URL('../../fem.schema.json',import.meta.url),'utf8'));
  const registry=JSON.parse(await readFile(new URL('../src/scenarios/registry.json',import.meta.url),'utf8'));
  const contract=JSON.parse(await readFile(new URL('../src/scenarios/thermal2d.json',import.meta.url),'utf8'));
  const entry={registry:registry.packages.find(row=>row.id==='thermal-2d'),contract};
  const property=contract.schemaDocument['x-fem-scenario'].materials.properties.find(value=>value.key==='volumetricHeatCapacity');
  assert.doesNotThrow(()=>composeScenarioContracts(base,[entry]));
  property.studyTypes=['transient','transient'];
  assert.throws(()=>composeScenarioContracts(base,[entry]),/invalid studyTypes/);
});
