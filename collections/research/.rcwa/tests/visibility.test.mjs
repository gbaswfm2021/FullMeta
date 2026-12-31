import test from 'node:test';
import assert from 'node:assert/strict';
import {conditionalFields,studyVisibility,needsVariables,parameterHint} from '../js/parameter-visibility.js';

const profile={branch:3,id:'vector-2d',catalog:[{equation:'maxwell/1',ui:{name:'Vector Maxwell',group:'optics'}}]};
const model={study:{activeWave:'Vector Maxwell',mode:'Spectrum'},optics:{period:1.5,periodY:1.23},
  layers:[{shape:'Rectangle',fill:.45,fillY:.6}],variables:[{axis:'Y fill',layer:1}]};

for(const [mode,expected] of [
  ['Spectrum',[]],
  ['Parameter sweep',['metric','analyzer','axis','layer','start','stop','count']],
  ['Optimization',['metric','analyzer','axis','layer','start','stop','count','goal','rounds']],
  ['Convergence',['metric','analyzer','stepM','maxM','tolerance']],
  ['Multi-parameter sweep',['metric','analyzer']],
  ['Multi-variable optimization',['metric','analyzer','goal','rounds']]
])test(mode+' shows only applicable study controls',()=>{
  const s={mode,points:1,axis:'Fill fraction',metric:'Total T'};
  const hidden=studyVisibility(s);
  const keys='metric analyzer stepM maxM tolerance axis layer start stop count goal rounds span targetOrder targetY'.split(' ');
  assert.deepEqual(keys.filter(k=>!hidden.includes(k)),expected);
  const wide=studyVisibility({...s,points:3,metric:'Order R',axis:'Angle (deg)'});
  assert.ok(!wide.includes('span')&&wide.includes('layer'));
  for(const k of ['targetOrder','targetY'])assert.equal(wide.includes(k),mode==='Spectrum');
});

test('Circular pillar hides Y fill without discarding its saved value',()=>{
  const m=structuredClone(model),pill=m.layers[0],path=['model','layers',0];
  assert.ok(!needsVariables(m));
  pill.shape='Circle';
  assert.deepEqual(conditionalFields(profile,m,path,pill),['fillY']);
  assert.match(parameterHint(profile,m,path,pill),/0\.5535 µm/);
  assert.ok(needsVariables(m));
  pill.shape='Rectangle';
  assert.deepEqual(conditionalFields(profile,m,path,pill),[]);
  assert.deepEqual(m,model);
});

test('Variable bounds depend on the selected axis',()=>{
  const hidden=axis=>conditionalFields(profile,model,['model','variables',0],{axis});
  assert.deepEqual(hidden('Disabled'),['layer','start','stop','count']);
  assert.deepEqual(hidden('Frequency scale'),['layer']);
  assert.deepEqual(hidden('Y fill'),[]);
});

test('Dedicated acoustic inputs follow the source, frequency count and layer',()=>{
  const hidden=(key,draft)=>conditionalFields({id:'acoustic-1d',branch:1},model,['model',key],draft);
  assert.deepEqual(hidden('source',{kind:'Plane'}),['width']);
  assert.deepEqual(hidden('source',{kind:'Gaussian'}),[]);
  assert.deepEqual(hidden('study',{points:1}),['stopHz']);
  assert.deepEqual(hidden('layers',{shape:'Strip'}),['slices','contours']);
  assert.deepEqual(hidden('layers',{shape:'Polygon'}),['fill','density','speed']);
  assert.deepEqual(hidden('layers',{shape:'Cylinder'}),['fill','contours']);
});

test('Overview and empty selection can render before any draft exists',()=>{
  assert.deepEqual(conditionalFields(profile,undefined,null,null),[]);
  assert.equal(parameterHint(profile,undefined,null,null),'');
});
