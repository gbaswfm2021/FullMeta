import test from 'node:test';
import assert from 'node:assert/strict';
import {checkedScalarCsv} from '../fem-result-common.js';
import {validateExpressions} from '../objectives.js';
import {evaluateDesign} from '../numerical.js';
import {listPaths,stopping,combineDetails} from '../study-list.js';
import {settingsFor,plotData} from '../tree.js';
const base={objective:'abs(z)^2',objectiveUnit:'1',direction:'minimize',reduction:'Mean',limits:[{expression:'abs(z)-par_x',relation:'<=',limit:1,weight:2}]};
test('complex expressions, worst sample and signed penalties',()=>{
 for(const direction of ['maximize','minimize']){
 const r=checkedScalarCsv('z_re,z_im\n3,4\n0,1\n',{...base,direction},{parameters:{x:2}});
 assert.ok(Math.abs(r.rawValue-13)<1e-12);assert.equal(r.constraints[0].violation,2);assert.equal(r.feasible,false);
 assert.ok(Math.abs(r.value-(direction==='maximize'?5:21))<1e-12);
 }
});
test('check modal indices and unknown inputs before solves',()=>{
 const s={type:'eigenfrequency',eigenfrequency:{modeCount:3}},a={variables:[],objective:'x',reduction:'Index',sampleIndex:4};
 assert.throws(()=>validateExpressions(a,[],s),/Unknown/);
 assert.throws(()=>validateExpressions(a,[{symbol:'x'}],s),/one-based/);
});
const cfg={variables:[{name:'p',lower:.01,upper:100,scale:'log'}],strategy:'adam',gradientMethod:'numerical',differenceStep:.001,verifyGradient:true};
const point={parameters:{p:.1},index:1};
test('log step and independent verification use five calls',async()=>{
 const xs=[];
 const r=await evaluateDesign(cfg,point,async({parameters:{p}})=>{
   xs.push(p);return {result:{value:Math.log(p)},evidence:{}};
 });
 assert.equal(xs.length,5);assert.ok(Math.abs(xs[0]*xs[1]-.01)<1e-12);
 assert.ok(Math.abs(r.result.gradient.p-10)<1e-9);assert.ok(r.result.gradientCheck.p<1e-9);
 assert.equal(r.evidence.verification.probes.length,2);
});
test('verification rejects faulty adjoint',async()=>{
 await assert.rejects(evaluateDesign({...cfg,gradientMethod:'adjoint'},point,async({parameters:{p}})=>({result:{value:p,gradient:{p:-1}},evidence:{}})),/Gradient check failed/);
});
test('reject changed mesh topology',async()=>{
 await assert.rejects(evaluateDesign(cfg,point,async({parameters:{p}})=>({result:{value:p},evidence:{geometryArchive:{files:[{kind:'mesh',connectivity:String(p)}]}}})),/connectivity/);
});
test('list rejects duplicates and traversal',()=>{
 const f='projects/Example';
 assert.deepEqual(listPaths('./a.json;./b.json',f),[f+'/a.json',f+'/b.json']);
 assert.throws(()=>listPaths('./a.json,projects/Example/a.json',f));assert.throws(()=>listPaths('./../a.json',f));
});
test('only feasible designs satisfy a target',()=>{
 const a={direction:'minimize',targetValue:1,patience:1},r={status:'success',index:1,value:.5,metadata:{feasible:false}};
 assert.equal(stopping(a,[r]),'');assert.match(stopping(a,[{...r,metadata:{}}]),/target/);
 assert.match(stopping(a,[{...r,value:2,metadata:{}},r]),/improvement/);
});
test('case feasibility and raw data are independent of penalty score',()=>{
 const data=combineDetails({...base,evaluationCases:{aggregation:'mean'}},[1,3].map(x=>({candidatePath:String(x),constraints:[{violation:x}],feasible:false,rawValue:x})),a=>(a[0]+a[1])/2);
 assert.equal(data.rawValue,2);assert.equal(data.constraints[0].violation,3);assert.equal(data.feasible,false);
 assert.deepEqual(plotData([{history:[{status:'success',index:1,value:10,metadata:data}]}],{quantity:'Raw objective'}).series[0].points,[[1,2]]);
});
test('Bayesian configuration omits derivative settings',()=>{
 const a=settingsFor({problem:{},study:{...cfg,strategy:'bayesian'},design:{},cases:{}});
 assert.ok(!a.verifyGradient&&!a.gradientMethod&&!a.differenceStep);
});
