import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {composeScenarioContracts} from '../../js/scenario-discovery.js';
import {validateModelRules} from '../../js/runtime/model-api.js';
import {syncTransientOutputValidation} from '../prebuilt-tools/sync-transient-output-validation.mjs';
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
import {withRuntimeRules} from '@fullmeta/core/validation/declarative-rules.js';
const base=withRuntimeRules(read('../../fem.schema.json')),registry=read('../src/scenarios/registry.json');
test('time is available to transient global and pointwise expressions without weakening legacy-only scope',()=>{
  for(const name of ['acoustic2d','acoustic3d','em2d','em3d','thermal2d','thermal3d','elastic2d','elastic3d']){
    const contract=read(`../src/scenarios/${name}.json`),meta=contract.schemaDocument['x-fem-scenario'];
    const {schema}=composeScenarioContracts(base,[{registry:registry.packages.find(row=>row.id===contract.id),contract}]);
    const native=structuredClone(schema);native['x-fullmeta-rules'].rules=[...base['x-fullmeta-rules'].rules,...contract.schemaContributions['x-fullmeta-rules'].rules];
    const doc={scenario:{profileId:contract.id,physics:meta.profile.physics,dimension:meta.profile.dimension},model:{parameters:[],materials:[],selections:[],integrationOperators:[],
      variables:[{symbol:'clock',expression:'t',unit:'s'}],pointwiseVariables:[{symbol:'localClock',expression:'t',unit:'s'}],
      physics:{id:'physics',type:meta.profile.physics,formulation:meta.profile.formulations[0],frequency:{expression:'1',unit:'Hz'}},study:[{id:'legacy',type:meta.studyType,physicsId:'physics'}]}};
    for(const active of [schema,native]){
      const errors=()=>validateModelRules(doc,{},active).map(String).filter(value=>value.includes('definition')||value.includes('variable'));
      if(!name.startsWith('elastic'))assert(errors().some(value=>value.includes('unknown symbol')&&value.includes('t')),`${name} legacy time scope`);
      doc.model.study.push({id:'time',type:'transient',physicsId:'physics'});
      assert.deepEqual(errors(),[],`${name} transient time scope`);
      const field=meta.fields.formulations[meta.profile.formulations[0]].fieldVariables[0];
      doc.model.selections=[{id:'domain',entity:'domain'}];doc.model.integrationOperators=[{id:'dom',selectionId:'domain'}];
      doc.model.variables[0].expression=`dom(${field.symbol})`;doc.model.variables[0].unit='1';
      doc.model.pointwiseVariables[0].expression=field.symbol;doc.model.pointwiseVariables[0].unit=field.unit;
      assert.deepEqual(errors(),[],`${name} declared field and integration operator`);
      doc.model.variables[0].expression='missing_symbol';assert(errors().some(value=>value.includes('missing_symbol')));
      doc.model.variables[0].expression='t';doc.model.variables[0].unit='s';
      doc.model.pointwiseVariables[0].expression='t';doc.model.pointwiseVariables[0].unit='s';doc.model.study.pop();
    }
  }
  assert.doesNotThrow(()=>syncTransientOutputValidation());
});
