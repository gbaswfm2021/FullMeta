import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateDesign} from '../numerical.js';
import {checkedScalarCsv} from '../fem-result-common.js';
import {createOptimizer} from '../optimizer.js';
import {validateFemBinding} from '../fem-contract.js';
const variables=[{name:'wid',unit:'m',lower:1,upper:3,scale:'linear'}];
const cfg={studyId:'s',objective:'J',objectiveUnit:'1',variables,budget:6,initialPoints:2,gradientMethod:'numerical'};
for(const strategy of ['bayesian','adam','adamw','lbfgs']){
  test(strategy+' evaluates only required samples',async()=>{
    const settings={...cfg,strategy},run=createOptimizer(settings);
    let count=0;
    for(let i=0;i<2;i++){
      const p=run.ask();
      const {result}=await evaluateDesign(settings,p,async trial=>{
        count++;
        return {result:{value:(trial.parameters.wid-2)**2},evidence:{}};
      });
      if(strategy!=='bayesian')assert.ok(Math.abs(result.gradient.wid-2*(p.parameters.wid-2))<1e-3);
      run.tell(result.value,result);
    }
    assert.ok(strategy==='bayesian'?count===2:count>=5);
  });
}
test('bounded difference uses nominal value once and leaves condition unchanged',async()=>{
 const samples=[];
 const {result}=await evaluateDesign({...cfg,strategy:'adam',designNames:['wid'],variables:[...variables,{name:'load'}]},
 {parameters:{wid:1,load:2}},async({parameters:p})=>{samples.push(p);return {result:{value:3*p.wid},evidence:{}};});
 assert.equal(samples.length,2);assert.ok(samples.every(p=>p.wid>=1&&p.load===2));
 assert.ok(Math.abs(result.gradient.wid-3)<1e-10);
});
test('shape dependency through another parameter requires a map only for derivatives',()=>{
 const study={id:'s',type:'transient'},model={application:'fem',model:{parameters:[{symbol:'wid',unit:'m'},{symbol:'span',expression:'2*wid'}],
 geometry:{size:{expression:'span'}},variables:[{symbol:'J',unit:'1'}],study:[study]}};
 validateFemBinding({...cfg,strategy:'bayesian'},model);
 assert.throws(()=>validateFemBinding({...cfg,strategy:'adam'},model),/mesh map/);
 study.meshMotion={reference:'wid=1',x:'x*wid/ref_wid',y:'y',z:'z'};
 validateFemBinding({...cfg,strategy:'lbfgs'},model);
});
test('complex sample projection precedes reduction',()=>{
 const read=reduction=>checkedScalarCsv('J_re,J_im\n3,4\n0,1\n',{...cfg,component:'Magnitude',reduction,sampleIndex:2}).value;
 assert.equal(read('Mean'),3);assert.equal(read('Index'),1);assert.equal(read('Maximum'),5);
 assert.throws(()=>read('Single'),/one row/);
});
test('a changed element or region tag rejects a numerical gradient',async()=>{
 let serial=0;
 await assert.rejects(()=>evaluateDesign({...cfg,strategy:'adam'},{parameters:{wid:2}},async()=>({
  result:{value:2},evidence:{geometryArchive:{files:[{kind:'mesh',connectivity:String(++serial)}]}}
 })),/connectivity/);
});
