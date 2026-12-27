import {acousticIncidence} from '../js/geometry-diagram.js';
import {createSchemaProjectPackage} from '@fullmeta/module';
export async function acousticEditor({model,modelLocation,sources,schema,profile}) {
  const base=await createSchemaProjectPackage({model,modelLocation,sources});
  const two=profile.id==='acoustic-2d';
  const workerUrl=new URL('../'+profile.engine,import.meta.url);
  const [{issues},{draw},{mountResults}]=await Promise.all(two ?
    [import('./2d/js/solver.js'),import('./2d/ui/preview.js'),import('./2d/ui/results.js')] :
    [import('./1d/js/solver.js'),import('./1d/ui/preview.js'),import('./1d/ui/results.js')]);
  const validate=value=>{
    const structural=base.validateDocument({value});
    return structural.length?structural:issues(value.model);
  };
  let preview,panel,worker,key,index=0,samples=[],status='';
  function refresh(){
    if(!preview?.model) return;
    const data={model:preview.model.model,samples,index,status};
    const source=preview.selectedPath?.[1]==='source'?preview.settingsDraft??data.model.source:data.model.source;
    if(!acousticIncidence(preview,source,two))draw(preview,data);
    panel?.update(data);
  }
  function stop(){worker?.terminate();worker=null;}
  function calculate(){
    stop();
    const doc=preview.model;
    key=JSON.stringify(doc);
    samples=[];index=0;
    status=validate(doc)[0];
    if(status) return refresh();
    status='Computing…';
    const job=worker=new Worker(workerUrl,{type:'module'});
    job.onmessage=({data})=>{
      if(job!==worker) return;
      if(data.slice) status='Computing · Slice '+data.slice+' / '+data.count;
      else if(data.done) status='Computing '+data.done+' / '+doc.model.study.points;
      else {
        stop();
        samples=data.samples||[];
        index=Math.floor(samples.length/2);
        status=data.error||'';
      }
      refresh();
    };
    job.onerror=e=>{if(job===worker){stop();status=e.message||'Could not load the solver';refresh();}};
    job.postMessage({profileId:profile.id,model:doc.model});
    refresh();
  }
  return {...base,creationTransport:'runtime',fieldOverview:false,

    rootLabel:d=>d?.metadata?.name||'Acoustic RCWA',
    modelEditorUi:{...base.modelEditorUi,...schema['x-fullmeta-ui-modelEditor'],projectRootFolder:'.'},
    modelEditorSchema:{...base.modelEditorSchema,validateFullMetaModel:validate,validateFullMetaModelWithRules:validate},
    validateDocument:({value})=>validate(value),
    renderPreview(args){
      preview=args;
      if(!args.model) { stop(); key=null; return; }
      if(key!==JSON.stringify(args.model)) calculate(); else refresh();
    },
    mountEditorPanels({settingsView}){
      panel=mountResults(settingsView,i=>{index=i;refresh();},()=>{
        if(worker){stop();status='Stopped';refresh();}else calculate();
      });
      refresh();
      return ()=>{stop();panel.dispose();panel=null;preview=null;key=null;};
    }
  };
}
