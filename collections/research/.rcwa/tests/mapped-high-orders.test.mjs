import test from 'node:test';
import assert from 'node:assert/strict';
import {mappedAxis} from '../scalar/mapped.mjs';

test('Research orders M=18..24 retain positive nonconstant modes and exact binary masks',()=>{
  for(let m=18;m<=24;m++) for(const f of [60/240,100/240]){
    const {q,even,odd}=mappedAxis(m,f,1);
    assert.equal(q.length,m+1);
    assert.equal(q[0],0);
    assert.ok(q.slice(1).every(x=>Number.isFinite(x)&&x>0));
    assert.ok(Math.abs(even[0][0]-f)<1e-12);
    for(const P of [even,odd]) for(const [i,row] of P.entries()){
      for(const [j,x] of row.entries()){
        assert.ok(Math.abs(x-P[j][i])<1e-12);
        assert.ok(Math.abs(row.reduce((a,b,k)=>a+b*P[k][j],0)-x)<1e-11);
      }
    }
  }
});
