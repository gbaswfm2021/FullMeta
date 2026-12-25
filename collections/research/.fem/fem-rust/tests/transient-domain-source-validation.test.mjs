import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {composeScenarioContracts} from '../../js/scenario-discovery.js';
import {validateModelRules} from '../../js/runtime/model-api.js';
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const base=read('../../fem.schema.json'),registry=read('../src/scenarios/registry.json');
test('Domain Source expressions use the transient real space-time scope',()=>{
  for(const name of ['acoustic2d','acoustic3d','elastic2d','elastic3d','em2d','em3d','thermal2d','thermal3d']){
    const contract=read(`../src/scenarios/${name}.json`),meta=contract.schemaDocument['x-fem-scenario'];
    const entry={registry:registry.packages.find(row=>row.id===contract.id),contract};
    const {schema}=composeScenarioContracts(base,[entry]);
    for(const form of meta.profile.formulations){
      const defaults=contract.schemaDocument['x-fem-physics'].boundaryDefaultsByFormulation[form];
      const source=(id,type)=>({id,type,selectionId:'domain',values:structuredClone(defaults[type].values)});
      const doc={scenario:{profileId:contract.id,physics:meta.profile.physics,dimension:meta.profile.dimension},model:{parameters:[],materials:[],variables:[],pointwiseVariables:[],
        selections:[{id:'domain',entity:'domain'}],physics:{id:'physics',type:meta.profile.physics,formulation:form,frequency:{expression:'1',unit:'Hz'},
          source:source('source','domainSource'),additional:source('additional','additionalDomainSource')},
        study:[{id:'study',type:meta.studyType,physicsId:'physics'}]}};
      const errors=()=>validateModelRules(doc,{},schema).map(String).filter(value=>/Domain source must use|Transient Domain Source must use|Mixed-study Domain Source must use/.test(value));
      const sources=[doc.model.physics.source,doc.model.physics.additional];
      assert.deepEqual(errors(),[],`${contract.id}/${form} both source defaults`);
      for(const [condition,other] of [sources,[...sources].reverse()]) {
        const unit=condition.values[0].unit;
        condition.values[0].unit=other.values[0].unit;
        assert.match(errors().join('\n'),new RegExp(`^\\$\\.model\\.physics\\.${condition.id}\\.values\\[0\\]:.*unit must be compatible with`));
        condition.values[0].unit=unit;
      }
      for(const condition of sources) condition.values.forEach(value=>{value.expression='t/t+x/x';});
      const steadyErrors=errors();
      for(const condition of sources) {
        assert.ok(steadyErrors.some(value=>value.includes(`.physics.${condition.id}.`)&&value.includes('unknown symbol')),`${contract.id}/${form} ${condition.type} steady`);
      }
      doc.model.study[0].type='transient';
      assert.deepEqual(errors(),[],`${contract.id}/${form} both transient sources`);
      for(const condition of sources) {
        condition.values[0].expression='missingSymbol';
        assert.ok(errors().some(value=>value.includes(`.physics.${condition.id}.`)&&value.includes('missingSymbol')),contract.id);
        condition.values[0].expression='i';
        assert.ok(errors().some(value=>value.includes(`.physics.${condition.id}.`)),`${contract.id} transient ${condition.type} must be real`);
        condition.values[0].expression='t/t+x/x';
      }
      if(meta.profile.physics!=='thermal'){
        doc.model.study.push({id:'harmonic',type:'frequencyDomain',physicsId:'physics'});
        for(const condition of sources) condition.values[0].expression='freq/freq+i';
        assert.deepEqual(errors(),[],`${contract.id}/${form} retains both source kinds in mixed models`);
      }
    }
  }
});
