import {withWorkflow} from './js/workflow.js';
import {createSchemaBasedProject} from '@fullmeta/module/tasks.js';
import {creationChoices,createFromChoice} from './js/launcher.js';
import {planarCatalog} from './scalar/model.js';
import {activeModelSchema} from './schema-documents.js';
import {loadScenarios,selectSchema,identifyProfile} from './js/profiles.js';

export async function createApplicationPackage({model,modelLocation,selectedGraph,schemaUrl}={}) {
  const {schema:declaration,url,sources}=selectedGraph
    ? {schema:selectedGraph.sources[0].document,url:schemaUrl,sources:selectedGraph.sources}
    : activeModelSchema();
  const modes=await loadScenarios(async file=>{
    const response=await fetch(new URL('./rcwa-rust/src/scenarios/'+file,import.meta.url));
    if(!response.ok) throw Error('Cannot load RCWA scenario '+file);
    return response.json();
  });
  const vector=modes.find(p=>p.id==='vector-2d');
  const scalar=modes.find(p=>p.physics==='scalar');
  if(scalar && (!model || model.scenario?.physics==='scalar'||model.model?.study?.activeWave)){
    try{
      const {discoverScenarios}=await import('./scalar/discovery.js');
      const {catalog,warnings}=await discoverScenarios();
      scalar.catalog=catalog;
      if(vector){
        try{
          vector.catalog=planarCatalog(catalog,(entry,error)=>warnings.push(entry.ui.name+' (2D): '+error.message));
        }catch(error){vector.catalogError=error.message;}
      }
      if(warnings.length){
        const message='Skipped wave definitions - '+warnings.join(' | ');
        for(const p of [scalar,vector].filter(Boolean))
          p.editor={...p.editor,overviewNote:p.editor.overviewNote+' '+message};
        console.warn(message);
      }
    }catch(error){
      scalar.catalogError=error.message;
      if(model)throw error;
    }
  }
  const profiles=modes.map(({id,name,description})=>({id,name,description,status:'available'}));
  const choices=creationChoices(modes);
  const current=model?identifyProfile(model):modes.find(p=>p.default).id;
  const profile=modes.find(p=>p.id===current);
  const schema=selectSchema(declaration,profile);
  // Use a per-document projection. Never mutate the shared resolved graph.
  const options={model:model && {...model},modelLocation:new URL(modelLocation||'draft.task',url),
    schema,url,profile,profiles,
    sources:[{...sources[0],document:schema},...sources.slice(1)]};
  const editor=profile.branch===3
    ? await (await import('./scalar/editor.js')).scalarEditor(options)
    : profile.branch
    ? await (await import('./acoustic/editor.js')).acousticEditor(options)
    : await (await import('./optical-editor.js')).opticalEditor(options);
  const createProjectDocument=args=>createFromChoice(choices,declaration,modes,createSchemaBasedProject,
    {...args,profileId:args.profileId??current});
  return {...withWorkflow(editor,profile),manifest:{...editor.manifest,name:'RCWA'},
    launcher:{profiles:choices,defaultProfileId:current,separateProfiles:true},
    scenarioMetadata:{profiles},createProjectDocument,
    createModelDocument:({modelId,profileId,folder})=>createProjectDocument({projectId:modelId,profileId,folder})};
}
