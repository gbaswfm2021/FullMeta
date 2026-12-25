import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {composeScenarioContracts} from '../../js/scenario-discovery.js';
import {validateModelRules} from '../../js/runtime/model-api.js';
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const base=read('../../fem.schema.json'),registry=read('../src/scenarios/registry.json');
test('wave boundary quantities have real space-time scope for transient studies',()=>{
  for(const name of ['acoustic2d','acoustic3d','em2d','em3d']){
    const contract=read(`../src/scenarios/${name}.json`),meta=contract.schemaDocument['x-fem-scenario'];
    const form=meta.profile.formulations[0],defaults=contract.schemaDocument['x-fem-physics'].boundaryDefaultsByFormulation[form];
    const entry={registry:registry.packages.find(row=>row.id===contract.id),contract};
    const {schema}=composeScenarioContracts(base,[entry]);
    const native=structuredClone(schema);native['x-fullmeta-rules'].rules=[...base['x-fullmeta-rules'].rules,...contract.schemaContributions['x-fullmeta-rules'].rules];
    for(const active of [schema,native]){
      const doc={scenario:{profileId:contract.id,physics:meta.profile.physics,dimension:meta.profile.dimension},model:{parameters:[],materials:[],variables:[],pointwiseVariables:[],selections:[],
        physics:{id:'physics',type:meta.profile.physics,formulation:form,frequency:{expression:'1',unit:'Hz'},wall:{id:'wall',type:'dirichlet',selectionId:'wall',value:{...defaults.dirichlet.value,expression:'t/t+x/x'}}},
        study:[{id:'study',type:'frequencyDomain',physicsId:'physics'}]}};
      const errors=()=>validateModelRules(doc,{},active).map(String).filter(value=>value.includes('Boundary value must match'));
      assert.ok(errors().some(value=>value.includes('unknown symbol')),name);
      doc.model.study[0].type='transient';assert.deepEqual(errors(),[],name);
      doc.model.physics.wall.value.expression='missingSymbol';assert.ok(errors().some(value=>value.includes('missingSymbol')),name);
      doc.model.physics.wall.value.expression='i';assert.ok(errors().length>0,`${name}: transient field must be real`);
      doc.model.study.push({id:'harmonic',type:'frequencyDomain',physicsId:'physics'});
      doc.model.physics.wall.value.expression='freq/freq+i';
      assert.deepEqual(errors(),[],`${name}: mixed model retains harmonic boundary expression`);
    }
  }
});
