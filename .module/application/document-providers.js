import { documentPolicy, bindDocumentPolicy } from '../runtime/document-policy.js';
import { resolveSchemaReference } from '../runtime/schema-access.js';
import { createSchemaBasedProject, genericProjectCreationIssue } from './task-initializer.js';
import {toolActions} from '../model-editor/tools.js';

const root = new URL('../../../',import.meta.url);
export function relativeReference(folder, path) {
  if(/\.(?:module|method|task)$/i.test(path))return path.split("/").pop().replace(/\.[^.]+$/,'');
  const parts=value=>String(value||'.').replaceAll('\\','/').split('/').filter(x=>x && x!=='.');
  const from=parts(folder), to=parts(path);
  if(!to.length || to.includes('..') || from.includes('..'))throw Error('Choose paths inside FullMeta.');
  let n=0;
  while(n<from.length && from[n]===to[n]) n++;
  return [...Array(from.length-n).fill('..'),...to.slice(n)].join('/');
}

export function initializeData(schema, path, {modelId,folder}) {
  return createSchemaBasedProject(schema, {
    projectId:modelId, schemaReference:relativeReference(folder,path),
    makeId:base=>base+'-'+crypto.randomUUID(), makeName:(_path,base)=>base
  });
}

export const declarationIdentity = Object.freeze({
  pattern:'[a-z][a-z0-9\\-]{0,47}', maxLength:48,
  initial:value=>/^[a-z][a-z0-9-]{0,47}$/.test(value?.application||'')?value.application:''
});

export function initializeDeclaration(_schema,path,{modelId,application=modelId,folder,file}) {
  const value=toolActions.createDeclarationTemplate();
  value['x-fullmeta-schema']=relativeReference(folder,path);
  value.$id='https://fullmeta.local/'+[folder==='.'?'':folder,file].filter(Boolean).join('/');
  value.title='Untitled schema';
  value.application=application;
  value.properties.application={const:application,title:'Method'};
  value.required=['application'];
  return value;
}

// Only these registered implementations can supply code. A document selects
// capabilities by reference to an interpreter, never by naming a module.
const fields=Object.freeze({
  open:async options=>(await import('../model-editor/widget.js')).createSchemaProjectPackage(options),
  initialize:initializeData, creationIssue:genericProjectCreationIssue
});
const declarations=Object.freeze({
  async open(options) {
    const {loadSchemaSelection}=await import('../annotations/schema-selection.js');
    const {loadNativeOperationRegistry}=await import('@fullmeta/core/runtime/native-operations.js');
    const binding=options.documentBinding;
    const url=new URL(binding?.modules?.[options.documentStoragePath]||options.modelLocation,root);
    const parentBinding=binding && {...binding,schemas:[options.documentStoragePath,...binding.parents]};
    const authored=Object.hasOwn(options.model,'x-fullmeta-extends')
      ? (await loadSchemaSelection(url,root,{binding:parentBinding})).extension : null;
    await loadNativeOperationRegistry(authored?.schema??options.model,authored?.originOf('/x-fullmeta-runtime/operationRegistry')??url);
    return (await import('../model-editor/widget.js')).createSchemaDocumentPackage({...options,resourceUrl:url,parentBinding});
  },
  initialize:initializeDeclaration, identity:declarationIdentity
});
const runtime=Object.freeze({registered:true});
export function documentProvider(schema) {
  if(documentPolicy(schema).author)return declarations;
  return schema['x-fullmeta-runtime'] ? runtime : fields;
}

export async function createDocumentFile({requestJson,folder,file,value}) {
  const path=[folder==='.'?'':folder,file].filter(Boolean).join('/');
  return requestJson('/api/program/document/create',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({file:path,value})
  });
}

// A creation form has no open document, panels or active runtime yet.
export function creationForm(schema, schemaUrl) {
  const service=documentProvider(schema);
  if(service.registered)throw Error('This interpreter needs its registered runtime.');
  if(!documentPolicy(schema).allowNew)throw Error('This interpreter does not allow New.');
  if(schema.type!=='object' && !schema.properties)throw Error('Choose an object schema to create a document.');
  const issue=service.creationIssue?.(schema);
  if(issue)throw Error(issue);
  const path=decodeURIComponent(schemaUrl.pathname.slice(root.pathname.length));
  const folder=path.split('/').slice(0,-1).join('/')||'.';
  return bindDocumentPolicy({
    requiresServerCompatibility:false,creationTransport:'document',creationIdentity:service.identity,modelSchema:schema,
    modelEditorUi:{projectRootFolder:folder,newModel:{endpoint:'/api/program/document/create',
      description:schema['x-fullmeta-ui-modelEditor']?.newModel?.description||schema.title||''}},
    createModelDocument(args) {
      const value=service.initialize(schema,path,args);
      const url=new URL([args.folder==='.'?'':args.folder,args.file].filter(Boolean).join('/'),root);
      if(!/\.(?:module|method|task)$/i.test(path) && resolveSchemaReference(value,url,root).href!==schemaUrl.href)throw Error('Invalid interpreting schema reference.');
      return value;
    },
    createDocument:createDocumentFile
  },schema);
}

export async function createFromProvider(pkg,args) {
  const spec=pkg.modelEditorUi.newModel;
  const endpoint=spec?.api?pkg.editorApi?.[spec.api]:spec?.endpoint;
  if(!pkg.capabilities.allowNew||!endpoint||typeof pkg.createModelDocument!=='function')throw Error('This interpreter does not provide New.');
  const {modelId,profileId,folder,file,requestJson}=args;
  const model=await pkg.createModelDocument({modelId,profileId,folder,file});
  if(pkg.capabilities.directCreation){
    const result=await pkg.createDocument({requestJson,endpoint,folder,file,value:model});
    const parts=result.file.split('/');
    return {folder:result.folder||parts.slice(0,-1).join('/')||'.',file:parts.at(-1)};
  }
  return requestJson(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({modelId,folder,file,model})});
}
