import test from 'node:test';
import assert from 'node:assert/strict';
import {embeddedNativeAction} from '@fullmeta/module/runtime/embedded-native-action.js';

function fakeSession({unsaved=false,changed=false,wrongOperation=false}={}) {
  const identity={id:'fem.studyRun',version:1,digest:'d'.repeat(64)};
  const terminal={type:'complete',runId:'study-1',operationContract:identity};
  const document={path:'projects/demo/candidate.json',applicationId:'fem'};
  const model={application:'fem',model:{study:[{id:'one'}]}};
  let completed=false;
  return {
    inspect(){return {document,selection:{path:['model','study',0]},transactions:{unsaved},
      nativeOperations:{actions:[{id:'fem.runStudy',execution:{operation:'fem.studyRun'},apiContract:{operationContract:identity}}],
        last:completed?{state:'success',operationId:'op-1',action:wrongOperation?'other':'fem.studyRun',identity,result:terminal}:null}};},
    snapshot(){return {state:{document:{...document,contentHash:'a'.repeat(64),model:completed&&changed?{...model,changed:true}:model}}};},
    async dispatch(command,args,options){assert.equal(command,'application.action');assert.equal(args.id,'fem.runStudy');assert.equal(options.expectedRevision,4);completed=true;return {revision:5,result:terminal};},
  };
}

test('returns a native result together with its actual operation and document identity',async()=>{
  const result=await embeddedNativeAction(fakeSession(),{action:'fem.runStudy',expectedRevision:4});
  assert.equal(result.operationId,'op-1');assert.equal(result.terminal.runId,'study-1');
  assert.equal(result.document.path,'projects/demo/candidate.json');assert.equal(result.revision,5);
});

test('refuses dirty documents and results whose context changed',async()=>{
  await assert.rejects(embeddedNativeAction(fakeSession({unsaved:true}),{action:'fem.runStudy',expectedRevision:4}),/settled/i);
  await assert.rejects(embeddedNativeAction(fakeSession({changed:true}),{action:'fem.runStudy',expectedRevision:4}),/context/i);
  await assert.rejects(embeddedNativeAction(fakeSession({wrongOperation:true}),{action:'fem.runStudy',expectedRevision:4}),/context/i);
  await assert.rejects(embeddedNativeAction(fakeSession(),{action:'missing',expectedRevision:4}),/settled/i);
});
