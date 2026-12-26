import {createSchemaBasedProject} from '@fullmeta/module/tasks.js';
import {activeModelSchema} from './schema-documents.js';
import {loadScenarios,selectSchema,identifyProfile,createDraft} from './js/profiles.js';

export async function createApplicationPackage({model,modelLocation,selectedGraph,schemaUrl}={}) {
  const {schema:declaration,url,sources}=selectedGraph
    ? {schema:selectedGraph.sources[0].document,url:schemaUrl,sources:selectedGraph.sources}
    : activeModelSchema();
  const modes=await loadScenarios(async file=>{
    const response=await fetch(new URL('./rcwa-rust/src/scenarios/'+file,import.meta.url));
    if(!response.ok) throw Error('Cannot load RCWA scenario '+file);
    return response.json();
  });
  const profiles=modes.map(({id,name,description})=>({id,name,description,status:'available'}));
  const current=model?identifyProfile(model):modes.find(p=>p.default).id;
  const profile=modes.find(p=>p.id===current);
  const schema=selectSchema(declaration,profile);
  // Use a per-document projection. Never mutate the shared resolved graph.
  const options={model:model && {...model},modelLocation:new URL(modelLocation||'draft.task',url),
    schema,url,profile,profiles,
    sources:[{...sources[0],document:schema},...sources.slice(1)]};
  const editor=profile.branch
    ? await (await import('./acoustic/editor.js')).acousticEditor(options)
    : await (await import('./optical-editor.js')).opticalEditor(options);
  const createProjectDocument=args=>createDraft(declaration,modes,createSchemaBasedProject,
    {...args,profileId:args.profileId??current});
  return {...editor,manifest:{...editor.manifest,name:'RCWA'},
    launcher:{profiles,defaultProfileId:current,separateProfiles:true},
    scenarioMetadata:{profiles},createProjectDocument,
    createModelDocument:({modelId,profileId,folder})=>createProjectDocument({projectId:modelId,profileId,folder})};
}
