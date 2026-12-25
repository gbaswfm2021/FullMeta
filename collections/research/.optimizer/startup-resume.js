import { createOptimizer } from './optimizer.js';
import { optimizerConfiguration } from './fem-contract.js';
import { stable } from './fem-result-common.js';

/** Recognize only an untouched optimizer interrupted before its first proposal. */
export function isUnstartedAutomaticRun(run, settings) {
  const snapshot=run?.snapshot;
  if(run?.currentEvaluation!==null || snapshot?.pending!==null || snapshot?.cancelled!==false
    || !Array.isArray(snapshot?.history) || snapshot.history.length!==0) return false;
  const expected=createOptimizer(optimizerConfiguration(settings)).snapshot();
  if(!Array.isArray(snapshot.initial)||snapshot.initial.length!==expected.initial.length) return false;
  const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)
    && Math.abs(a-b)<=2*Number.EPSILON*Math.max(Math.abs(a),Math.abs(b),Number.MIN_VALUE);
  if(snapshot.initial.some((row,i)=>!Array.isArray(row)||row.length!==expected.initial[i].length
    ||row.some((value,j)=>!near(value,expected.initial[i][j])))) return false;
  // Stored decimal doubles may differ by one representable step after JSON
  // transport; every other part of the initial state must match exactly.
  return stable({...snapshot,initial:expected.initial})===stable(expected);
}

/** Recognize a persisted boundary between completed and future evaluations. */
export function isBetweenAutomaticEvaluations(run, settings) {
  const snapshot=run?.snapshot;
  return run?.mode==='automatic' && ['running','interrupted'].includes(run.status)
    && run.currentEvaluation===null && snapshot?.pending===null && snapshot?.cancelled===false
    && Array.isArray(snapshot?.history) && snapshot.history.length>0
    && Number.isSafeInteger(settings?.budget) && snapshot.history.length<settings.budget;
}
