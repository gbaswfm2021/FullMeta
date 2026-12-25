import assert from 'node:assert/strict';
import { createNativeProgressProjection } from './native-progress.js';

const realNow = Date.now;
let now = 1000;
Date.now = () => now;
try {
  const project = createNativeProgressProjection({ message:'/message', completed:'/completedPoints', total:'/totalPoints' });
  assert.equal(project({state:'running',completedPoints:0,totalPoints:1}).progress, 0);
  const sample = (t, extra={}) => project({state:'running',event:'time-sample',caseIndex:0,timeSeconds:t,timeStartSeconds:2,timeEndSeconds:12,...extra});
  assert.equal(sample(2).progress, 0);
  now += 10000;
  const quarter=sample(4.5);
  assert.equal(quarter.progress,25);
  assert.equal(quarter.remainingSeconds,30);
  assert.equal(sample(12).progress,99.9);
  assert.equal(project({state:'success',completedPoints:1,totalPoints:1}).progress,100);
  const other=createNativeProgressProjection({completed:'/completedPoints',total:'/totalPoints'});
  assert.equal(other({completedPoints:1,totalPoints:2}).progress,50);
  assert.equal(other({event:'time-sample',caseIndex:1,timeSeconds:3,timeStartSeconds:2,timeEndSeconds:6}).progress,62.5);
  assert.equal(other({event:'time-sample',caseIndex:1,timeSeconds:4,timeStartSeconds:2,timeEndSeconds:6}).remainingSeconds,null);
} finally { Date.now = realNow; }
console.log('transient progress projection passed');
