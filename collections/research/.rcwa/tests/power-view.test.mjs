import test from 'node:test';
import assert from 'node:assert/strict';
import {orderInspector,powerLabels} from '../scalar/view.js';

test('Keep manual Jones selection across evaluations, including closed orders',()=>{
  const inspect=orderInspector(),study={activeWave:'Vector Maxwell',metric:'Order T',targetOrder:0,targetY:1};
  const orders=[{m:0,n:0},{m:0,n:1},{m:-1,n:0}];
  const first=inspect(study,true,true,orders);
  assert.equal(first.value,'(0,1)');
  first.choose('(-1,0)');
  const closed=inspect({...study},true,true,orders.slice(0,2));
  assert.equal(closed.value,'(-1,0)');
  assert.equal(closed.available,false);
  const reopened=inspect(study,true,true,orders);
  assert.equal(reopened.value,'(-1,0)');
  assert.equal(reopened.available,true);
  assert.equal(inspect({...study,targetY:0},true,true,orders).value,'(0,0)');
  assert.equal(inspect(study,true,false,orders).value,'(0,0)');
});

test('1D selection is local to a panel and wave',()=>{
  const study={activeWave:'Vector Maxwell'},orders=[{m:0},{m:1}],inspect=orderInspector();
  inspect(study,false,false,orders).choose('1');
  assert.equal(inspect(study,false,false,orders).value,'1');
  assert.equal(orderInspector()(study,false,false,orders).value,'0');
  assert.equal(inspect({activeWave:'Fluid'},false,false,orders).value,'0');
});

test('Show current run and frequency separately from score and total flux',()=>{
  const samples=[{T:.97,R:.03},{T:.96,R:.04}];
  const runs=[{score:.02,values:[.01,.03]},{score:.06,values:[.05,.07]}];
  const r={samples,runs,selected:1,current:0,metric:'Order T m=0 n=1 (p)'};
  assert.deepEqual(powerLabels(r,1),{reflected:'Total R  4.0000%',transmitted:'Total T  96.0000%',
    target:'Target Order T m=0 n=1 (p)  3.0000%',mean:'Frequency mean  2.0000%'});
  assert.match(powerLabels({...r,current:1},0).target,/5\.0000%$/);
  assert.equal(powerLabels({samples},0).target,'');
  assert.equal(powerLabels({...r,samples:[samples[0]]},0).mean,'');
});
