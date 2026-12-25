import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {composeScenarioContracts} from '../../js/scenario-discovery.js';
import {validateModelRules} from '../../js/runtime/model-api.js';
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const base=read('../../fem.schema.json'),registry=read('../src/scenarios/registry.json');
test('elastic-only contracts validate transient material scope and declared bounds',()=>{
  for(const name of ['elastic2d','elastic3d']){
    const contract=read(`../src/scenarios/${name}.json`),meta=contract.schemaDocument['x-fem-scenario'];
    const {schema}=composeScenarioContracts(base,[{registry:registry.packages.find(row=>row.id===contract.id),contract}]);
    const native=structuredClone(schema);native['x-fullmeta-rules'].rules=[...base['x-fullmeta-rules'].rules,...contract.schemaContributions['x-fullmeta-rules'].rules];
    for(const active of [schema,native]){
      const doc={scenario:{profileId:contract.id,physics:'elasticity',dimension:meta.profile.dimension},model:{parameters:[],variables:[],pointwiseVariables:[],selections:[],
        materials:[{id:'material',density:{expression:'1+t/t+x/x',unit:'kg/m^3'},youngModulus:{expression:'2',unit:'Pa'},poissonRatio:'0.3',densityLossFactor:'0'}],
        physics:{id:'physics',type:'elasticity',formulation:meta.profile.formulations[0],frequency:{expression:'1',unit:'Hz'}},study:[{id:'study',type:'transient',physicsId:'physics'}]}};
      const errors=()=>validateModelRules(doc,{},active).map(String).filter(value=>value.includes(`${contract.id}: transient material`));
      assert.deepEqual(errors(),[],name);
      const m=doc.model.materials[0];m.density.expression='missingSymbol';assert.ok(errors().some(value=>value.includes('missingSymbol')),name);
      m.density.expression='freq/freq';assert.deepEqual(errors(),[],`${name} shared harmonic scope`);
      m.density.expression='-1';assert.ok(errors().some(value=>value.includes('density')),name);m.density.expression='1';
      m.youngModulus.expression='-1';assert.ok(errors().some(value=>value.includes('youngModulus')),name);m.youngModulus.expression='1';
      m.poissonRatio='0.6';assert.ok(errors().some(value=>value.includes('poissonRatio')),name);m.poissonRatio='0.3';
      m.densityLossFactor='0.1';assert.deepEqual(errors(),[],`${name} shared harmonic loss`);m.densityLossFactor='0';
      delete m.density;assert.ok(errors().some(value=>value.includes('required')),name);
      doc.model.study[0].type='frequencyDomain';assert.deepEqual(errors(),[],`${name} harmonic scope`);
    }
  }
});
