import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {solveWave} from '../scalar/engine.mjs';
import {angles,channel,phaseDegrees,spectrum,unwrap,wavelength} from '../scalar/observables.js';
import {plotData} from '../scalar/analysis-plot.js';
import {csvLines} from '../scalar/view.js';

const read=f=>JSON.parse(readFileSync(new URL('../scalar/'+f+'.json',import.meta.url)));
const solve=overrides=>solveWave(read('scenarios/maxwell'),{...read('examples/planar-optics'),...overrides});
const close=(a,b,eps=1e-8)=>assert.ok(Math.abs(a-b)<eps,a+' vs '+b);

test('Polar angles use each real port and the azimuth follows atan2',()=>{
  const s=solve({exit:'bar',layers:[]}).samples[0];
  const o=s.orders.find(o=>o.m===0&&o.n===0);
  const a=angles(s,o);
  close(a.thetaR,20);
  close(a.thetaT,Math.asin(Math.sin(20*Math.PI/180)/1.5)*180/Math.PI);
  close(a.phi,35);close(wavelength(s),1000);
  const closed=s.orders.find(o=>!o.reflectedOpen&&o.transmittedOpen);
  assert.equal(angles(s,closed).thetaR,null);
  assert.ok(Number.isFinite(angles(s,closed).thetaT));
});

test('Normal incidence has zero polar angle and no unique azimuth',()=>{
  const s=solve({angleDeg:0}).samples[0];
  const o=s.orders.find(o=>!o.m&&!o.n);
  assert.deepEqual(angles(s,o),{thetaR:0,thetaT:0,phi:null});
});
for(const input of ['s','p'])test('Output channels and flux-normalized conversion for '+input,()=>{
  const result=solve({polarization:input}),s=result.samples[0],col=input==='s'?0:1;
  const o=s.orders.find(o=>!o.m&&o.n===1);
  const [header,...rows]=csvLines(result).map(r=>r.split(','));
  const row=rows.find(r=>r[1]==='0'&&r[2]==='1');
  assert.equal(row.length,header.length);
  const value=k=>Number(row[header.indexOf(k)]);
  for(const side of ['R','T']){
    const co=channel(s,o,side,input),cross=channel(s,o,side,input==='s'?'p':'s');
    assert.deepEqual(cross.pair,o['jones'+side][1-col][col]);
    close(cross.power+co.power,o[side]);
    close(value(side+'_cross'),cross.power);
    close(value(side.toLowerCase()+'_'+input+'_phase_deg'),co.phase);
  }
});
const sample=(f,angle,open=true)=>{
  const t=angle*Math.PI/180,pair=[Math.cos(t),Math.sin(t)];
  return {frequencyHz:f,kIn:1,kOut:1,orders:[{m:0,kx:0,r:pair,t:pair,reflectedOpen:open,transmittedOpen:open,R:.4,T:.6}]};
};
test('Unwrap stops at zero amplitude and port cutoffs',()=>{
  assert.equal(phaseDegrees([1e-14,0]),null);
  assert.equal(unwrap(-170,170),190);
  const samples=[sample(1,170),sample(2,-170),sample(3,-150,false),sample(4,-135)];
  const rows=spectrum(samples,'0');
  close(rows[1].T.unwrapped,190);
  assert.equal(rows[2].T.unwrapped,null);
  close(rows[3].T.unwrapped,-135);
});
test('Increasing wavelength reverses sample positions without changing phase reference',()=>{
  const samples=[sample(1e14,170),sample(2e14,-170),sample(3e14,-150)];
  const points=plotData(samples,0,{quantity:'phase',order:'0',lambda:true,unwrap:true});
  assert.ok(points[0].x<points[1].x&&points[1].x<points[2].x);
  assert.equal(points[2].current,true);
  close(points[0].T,210);
});
test('CSV restarts phase unwrapping per evaluation',()=>{
  const base=solve({}),samples=[sample(1,170),sample(2,-170)];
  const runs=[{x:1,samples},{x:2,samples:[sample(1,-170)]}];
  const [head,...rows]=csvLines({...base,samples,runs,axis:'Angle (deg)',mode:'Parameter sweep'}).map(r=>r.split(','));
  const k=head.indexOf('t_unwrapped_deg');
  close(+rows[1][k],190);close(+rows[2][k],-170);
});
