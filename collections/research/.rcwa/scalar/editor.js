import {geometryPreview} from '../js/geometry-diagram.js';
import {createSchemaProjectPackage} from '@fullmeta/module';
import {planStudy} from './study.js';
import {draw,mount} from './view.js';
export async function scalarEditor({model,modelLocation,sources,schema,profile}){
  const catalog=profile.catalog;
  const base=await createSchemaProjectPackage({model,modelLocation,sources});
  const validate=value=>{
    const issues=base.validateDocument({value});
    if(issues.length)return issues;
    try{planStudy(value.model,catalog);return [];}catch(e){return [e.message];}
  };
  let preview,panel,worker,key,index=0,result,status='';
  const stop=()=>{worker?.terminate();worker=null;};
  function paint(){
    if(!preview?.model)return;
    const data={model:preview.model.model,result,index,status,running:!!worker};
    panel?.update(data);
    if(!geometryPreview(preview,data.model,catalog))draw(preview,data,panel?.view);
  }
  function run(){
    stop();result=null;index=0;
    const doc=preview.model;
    key=JSON.stringify(doc.model);
    status=validate(doc)[0]||'';
    if(status)return paint();
    status='Computing…';
    const job=worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module'});
    function finish(data){
      if(worker!==job)return;
      stop();result=data.result;status=data.error||'';
      index=Math.floor((result?.samples.length||0)/2);paint();
    }
    job.onmessage=({data})=>{
      if(worker!==job)return;
      if(data.done){status='Computing '+data.done+' / '+data.total+' evaluations';paint();}
      else finish(data);
    };
    job.onerror=e=>finish({error:e.message||'Could not load the scalar solver.'});
    job.postMessage({model:doc.model,catalog});
    paint();
  }
  return {...base,creationTransport:'runtime',fieldOverview:false,
    rootLabel:d=>d?.metadata?.name||'Scalar and Vector Waves 1D',
    modelEditorUi:{...base.modelEditorUi,...schema['x-fullmeta-ui-modelEditor'],projectRootFolder:'.'},
    modelEditorSchema:{...base.modelEditorSchema,validateFullMetaModel:validate,validateFullMetaModelWithRules:validate},
    validateDocument:({value})=>validate(value),
    settingsFieldChange({model,path,value,draft,selectedPath}){
      if(selectedPath?.[1]==='layers'&&['solidMedium','gapMedium'].includes(path.at(-1))&&value==='Custom'){
        const key=path.at(-1).slice(0,-6);
        if(draft[key+'N']==null||draft[key+'K']==null){
          draft[key+'N']??=1;
          draft[key+'K']??=0;
          return {refreshSettings:true,redrawPreview:true};
        }
      }
      if(selectedPath?.[1]==='study'){
        for(const [k,v] of Object.entries(schema.properties.model.properties.study.default))
          if(!Object.hasOwn(draft,k))draft[k]=v;
      }
      if(path.at(-1)==='mode'&&value?.startsWith('Multi-')&&!Object.hasOwn(model.model,'variables'))
        model.model.variables=structuredClone(schema.properties.model.properties.variables.default);
      // Only initialize a newly installed material group on explicit selection.
      if(path.at(-1)==='activeWave'){
        const group=catalog.find(s=>s.ui.name===value)?.ui.group;
        if(group&&!Object.hasOwn(model.model,group))
          model.model[group]=structuredClone(schema.properties.model.properties[group].default);
      }
      return {refreshSettings:['criterion','mode','metric'].includes(path.at(-1)),redrawPreview:true};
    },
    renderPreview(args){
      const {selectedPath:path,settingsDraft}=args;
      preview=args;
      if(args.model && path?.[0]==='model' && path.length>1 && settingsDraft!=null){
        const doc=structuredClone(args.model);
        const parent=path.slice(0,-1).reduce((node,k)=>node?.[k],doc);
        if(parent){
          parent[path.at(-1)]=structuredClone(settingsDraft);
          preview={...args,model:doc};
        }
      }
      if(!args.model){stop();key=null;return;}
      if(key!==JSON.stringify(preview.model.model))run();else paint();
    },
    mountEditorPanels({settingsView}){
      panel=mount(settingsView,i=>{index=i;paint();},()=>{
        if(worker){stop();status='Stopped';paint();}else if(preview?.model)run();
      },i=>{
        result={...result,current:i,samples:result.runs[i].samples};
        paint();
      },paint);
      paint();
      return ()=>{stop();panel.dispose();panel=null;preview=null;key=null;result=null;};
    }
  };
}
