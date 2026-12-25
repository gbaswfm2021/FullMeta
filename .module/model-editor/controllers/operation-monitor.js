import { resolveNativeAction } from "@fullmeta/core/runtime/native-operations.js";
import {createNativeProgressProjection} from './native-progress.js';

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const matches=(actual,expected)=>actual?.id===expected.id&&actual.version===expected.version&&actual.digest===expected.digest;

async function status(context,id){
  const headers=id?{'x-fullmeta-operation-id':id}:{};
  const response=await fetch('/api/model/operation/status',context.applicationRequestOptions({
    headers,cache:'no-store',signal:AbortSignal.timeout(8000)
  }));
  if(response.status===404&&!id)return null;
  if(!response.ok)throw Error('Cannot read operation status ('+response.status+').');
  return (await response.json()).job;
}

// Reattach only to the original operation. Network failures never resubmit a study.
async function* follow(context,id,identity,first){
  let job=first,sequence=-1;
  while(!context.allowConfirmedEditorExit&&context.operationProgress.active()?.id===id){
    if(!job){
      try{job=await status(context,id);}
      catch{
        if(context.allowConfirmedEditorExit)return;
        context.updateOperationProgress(id,{message:'Connection lost. Reconnecting to the server…'});
        sequence=-1;
        await delay(2500);continue;
      }
    }
    if(!job||job.id!==id||!matches(job.identity,identity))throw Error('The server no longer has this operation. Check saved results before starting another run.');
    if(context.allowConfirmedEditorExit)return;
    if(job.event&&job.sequence!==sequence){
      sequence=job.sequence;
      yield job.event;
    }
    if(!job.running)return;
    job=null;
    await delay(1000);
  }
}

export async function* trackedEvents(context,id,identity,events,descriptor){
  context.updateOperationProgress(id,{detachable:true});
  let ended=false;
  const terminal=descriptor.terminal;
  try{
    for await(const event of events){
      const kind=event[terminal.discriminator];
      ended=terminal.success.includes(kind)||terminal.failure.includes(kind);
      yield event;
    }
  }catch(error){
    if(!(error instanceof TypeError||error.name==='NetworkError'||error.name==='AbortError'))throw error;
  }
  if(!ended&&!context.allowConfirmedEditorExit)yield* follow(context,id,identity);
}

export async function restoreNativeOperation(context,sequence){
  if(globalThis.__fullmetaOffline||context.editorDebug?.serviceMode==='fixture')return;
  const app=context.activeApplicationPackage;
  const bindings=(app?.actionBindings||[]).filter(b=>b.execution?.workflow?.kind==='nativeOperation');
  if(!bindings.length)return;
  const job=await status(context);
  if(!job||sequence!==context.modelLoadSequence||context.operationProgress.isBusy())return;
  const binding=bindings.find(b=>b.execution.operation===job.identity.id);
  if(!binding)throw Error('The running operation is unavailable in this editor.');
  const {identity,descriptor}=resolveNativeAction(binding,app.editorApiContracts);
  if(!matches(job.identity,identity))throw Error('The running operation uses a different contract version.');
  const {id}=job,kind=identity.id,label=binding.label||kind;
  const project=createNativeProgressProjection(binding.execution.workflow.progress,'Running '+label+'…');
  context.startOperationKind(kind,id);
  context.beginOperationProgress({id,kind,label,message:'Reconnected to '+label,startedAt:job.startedAt,cancellable:true,detachable:true});
  context.lastNativeOperation={action:kind,identity,operationId:id,state:'running',diagnostics:[]};
  context.setStatus('Reconnected to '+label+'.','good');
  void (async()=>{
    let state='error',message='The operation ended without a terminal event.',last;
    try{
      const terminal=descriptor.terminal;
      for await(const event of follow(context,id,identity,job)){
        last=event;
        const view=project(event);
        context.updateOperationProgress(id,view);
        context.lastNativeOperation={...context.lastNativeOperation,event,diagnostics:event.diagnostics||[]};
        const type=event[terminal.discriminator];
        if(terminal.success.includes(type)){state='success';message=event.message||label+' completed.';}
        if(terminal.failure.includes(type)){state=event.type==='cancelled'?'cancelled':'error';message=event.message||label+' stopped.';}
      }
    }catch(error){message=error.message;}
    if(context.allowConfirmedEditorExit||context.operationProgress.active()?.id!==id)return;
    context.lastNativeOperation={...context.lastNativeOperation,state,message,...(state==='success'?{result:last}:{})};
    context.finishOperationProgress(id,{state,message});
    context.finishOperationKind(kind,id);
    context.syncModelActionAvailability();
    context.setStatus(message,state==='success'?'good':'error');
  })();
}
