import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {composeScenarioContracts} from '../../js/scenario-discovery.js';
import {validateModelRules} from '../../js/runtime/model-api.js';
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const base=read('../../fem.schema.json'),registry=read('../src/scenarios/registry.json');
test('elastic-only contracts validate transient boundary vector expressions',()=>{
  for(const name of ['elastic2d','elastic3d']){
    const contract=read(`../src/scenarios/${name}.json`),meta=contract.schemaDocument['x-fem-scenario'];
    const entry={registry:registry.packages.find(row=>row.id===contract.id),contract};
    const {schema}=composeScenarioContracts(base,[entry]);
    const native=structuredClone(schema);native['x-fullmeta-rules'].rules=[...base['x-fullmeta-rules'].rules,...contract.schemaContributions['x-fullmeta-rules'].rules];
    for(const active of [schema,native])for(const form of meta.profile.formulations){
      const doc={scenario:{profileId:contract.id,physics:'elasticity',dimension:meta.profile.dimension},model:{parameters:[],materials:[],variables:[],pointwiseVariables:[],selections:[],
        physics:{id:'physics',type:'elasticity',formulation:form,frequency:{expression:'1',unit:'Hz'},wall:{id:'wall',type:'dirichlet',selectionId:'wall',value:{expression:'0',unit:'m'},
          fieldValues:Array.from({length:meta.profile.dimension},()=>({expression:'t/t+x/x',unit:'m'}))}},study:[{id:'study',type:'transient',physicsId:'physics'}]}};
      const errors=()=>validateModelRules(doc,{},active).map(String).filter(value=>value.includes('transient dirichlet vector component'));
      assert.deepEqual(errors(),[],`${name}/${form}`);
      doc.model.physics.wall.fieldValues[0].expression='missingSymbol';
      assert.ok(errors().some(value=>value.includes('missingSymbol')),`${name}/${form}`);
      doc.model.physics.wall.fieldValues[0].expression='i';assert.ok(errors().length>0,`${name}/${form} must be real`);
      doc.model.study.push({id:'harmonic',type:'frequencyDomain',physicsId:'physics'});
      doc.model.physics.wall.fieldValues[0].expression='freq/freq+i';
      const mixed=validateModelRules(doc,{},active).map(String).filter(value=>value.includes('mixed dirichlet vector component'));
      assert.deepEqual(mixed,[],`${name}/${form} retains harmonic vector expression`);
    }
  }
});
