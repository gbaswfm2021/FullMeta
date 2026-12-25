import {loadSchemaDocuments} from '@fullmeta/module/annotations/schema-selection.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSchemaDocumentPackage} from '../authoring/schema-document-package.js';
import {schemaWithRuntimeSection, runtimeSectionDraft} from '../authoring/schema-project-integration-authoring.js';
import {schemaWithRuntimeRoutes, draftOf} from '../authoring/schema-runtime-route-authoring.js';
import {schemaWithLocalDefinitions, definitionOwners} from '../authoring/schema-local-definitions.js';
import {schemaWithAuthoringBatch} from '../authoring/schema-bulk-schema-authoring.model.js';
import {schemaWithPresentation,presentationDraft} from '../authoring/schema-bulk-authoring-model.js';
import {bulkReferenceDialogDraft, bulkReferenceDialogCandidate} from '../authoring/schema-bulk-references.js';
import {bulkSchemaAuthoringDialogDraft} from '../authoring/schema-bulk-schema-authoring.js';
import {declarativeValidationDefinitions} from '@fullmeta/core/validation/declarative-schema.js';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const starter = () => {
  const model = read('../../../.method/templates/empty.schema.json');
  model.application='example';
  model.properties.application={const:'example'};
  return model;
};
const runtime='x-fullmeta-runtime';
const modelPath=['properties','model'];
const programs=[{id:'worker',pathType:'relative',executable:'save.py',allowedEntries:'--save, --inspect'}];

test('the interpreter uses catalog profiles and the generated validation contract', async t => {
  // The annotation catalog is fetched by the editor even for file-based tests.
  const root=new URL('../../../',import.meta.url);
  t.mock.method(globalThis,'fetch',async input=>{
    const url=new URL(input?.url??input,root);
    assert.ok(url.href.startsWith(root.href));
    return new Response(readFileSync(url));
  });
  const contract=read('../../core/validation/validation-program.schema.json');
  assert.deepEqual(contract.$defs,declarativeValidationDefinitions);
  const model=starter();
  const sources=await loadSchemaDocuments(new URL('method.method',root),root);
  const app=await createSchemaDocumentPackage({sources,model,modelLocation:new URL('../../../.method/templates/empty.schema.json',import.meta.url)});
  const declared=app.authoringWidgetCatalog.widgets.filter(w=>w.authoring?.schemaAuthoringProfile);
  assert.ok(declared.length);
  for(const w of declared){
    const profile=app.schemaEditorPresentation.widgets[w.id];
    assert.equal(profile.annotation,w.authoring.schemaAuthoringProfile.payload.annotationKey);
    if(w.authoringProfileContractUrl)assert.ok(profile.authoring.validationContractDocument.properties[profile.annotation]);
  }
  assert.deepEqual(await app.validateDocument({value:model}),[]);
  for(const key of ['x-fullmeta-rules','x-fullmeta-runValidation']){
    const invalid={...model,[key]:{rules:[],maximumErrors:0}};
    assert.ok((await app.validateDocument({value:invalid})).some(s=>s.includes(key+'.maximumErrors')));
    assert.deepEqual(await app.validateDocument({value:{...model,[key]:{rules:[],maximumErrors:1}}}),[]);
  }
  const menu=app.treeActionPlans({model}).menuEntries({itemPath:modelPath});
  assert.equal(menu.find(item=>item.action==='schema.addChildItem').label,'Fields and constraints…');
  assert.ok(!menu.some(item=>item.action==='schema.promoteTreeChildren'));
});

test('storage, external programs, capabilities and API routes start independently', () => {
  const source=starter(), before=structuredClone(source);
  const storage=schemaWithRuntimeSection(source,'storage',runtimeSectionDraft(source,'storage')).candidate;
  assert.deepEqual(Object.keys(storage[runtime]),['schema','storage']);
  assert.equal(storage[runtime].storage.modelFile,'example_model.json');
  const programSchema=schemaWithRuntimeSection(source,'programs',{externalPrograms:programs}).candidate;
  assert.deepEqual(Object.keys(programSchema[runtime]),['schema','externalPrograms']);
  assert.deepEqual(programSchema[runtime].externalPrograms.worker.allowedEntries,['--save','--inspect']);
  const caps=schemaWithRuntimeSection(source,'capabilities',{
    capabilityAnnotation:'x-example-capabilities',facts:{dimensions:[2,3]},compatibility:[]}).candidate;
  assert.deepEqual(caps['x-example-capabilities'],{dimensions:[2,3]});
  const route=schemaWithRuntimeRoutes(source,[{originalKey:'',draft:draftOf('inspect','/api/inspect')}]).document;
  assert.deepEqual(route[runtime].editorApi,{inspect:'/api/inspect'});
  for(const draft of [storage,programSchema,caps,route]) {
    for (const key of ['x-fullmeta-ui-modelEditor','x-fullmeta-ui-graphicsConsole','x-fullmeta-ui-graphicsInterfaces','x-fullmeta-registrationValidation','x-fullmeta-ui-generated'])
      assert.equal(Object.hasOwn(draft,key),false);
  }
  assert.deepEqual(source,before);
});

test('runtime edits retain other declarations, program options, and guards',()=>{
  const source=starter();
  source[runtime]={schema:'fullmeta-model-runtime/1',externalPrograms:{worker:{pathType:'relative',executable:'bin/worker',allowedEntries:['--inspect'],custom:true}},
    storage:{modelFile:'data.json',runsDirectory:'runs',resultsDirectory:'results',projectRootFolder:'projects',extra:true},
    compatibility:{format:{label:'Data format',value:3}},tools:{a:1}};
  for(const section of ['storage','programs','capabilities']){
    const draft=runtimeSectionDraft(source,section);
    assert.deepEqual(schemaWithRuntimeSection(source,section,draft).candidate,source);
  }
  const draft=runtimeSectionDraft(source,'programs');
  for(const executable of ['worker.py','bin/worker','bin/worker.exe']){
    draft.externalPrograms[0].executable=executable;
    const next=schemaWithRuntimeSection(source,'programs',draft).candidate;
    assert.deepEqual(next[runtime].storage,source[runtime].storage);
    assert.deepEqual(next[runtime].compatibility,source[runtime].compatibility);
    assert.equal(next[runtime].externalPrograms.worker.custom,true);
  }
  for(const path of ['/tmp/worker','bin/../worker','https://example.com/worker','']){
    draft.externalPrograms[0].executable=path;
    assert.throws(()=>schemaWithRuntimeSection(source,'programs',draft));
  }
});

test('presentation cannot replace defaults, descriptions, widgets or reference bindings',()=>{
  const source=starter(), field={type:'number',description:'Gain',default:1,
    'x-fullmeta-ui-behavior':{widget:{type:'valueControl'},presentation:{groupLabel:'Settings'}}};
  source.properties.model.properties.gain=field;
  const values={...presentationDraft(field),hidden:true,showDefault:true};
  const changed=schemaWithPresentation(source,modelPath,[{key:'gain',values}]).properties.model.properties.gain;
  assert.deepEqual(changed,{...field,'x-fullmeta-ui-behavior':{widget:{type:'valueControl'},presentation:{groupLabel:'Settings',hidden:true,showDefault:true}}});
  for(const fact of ['defaultJson','referencePath','widget','description','quantityValidation'])
    assert.throws(()=>schemaWithPresentation(source,modelPath,[{key:'gain',values:{...values,[fact]:'x'}}]),/Unsupported/);
});

test('references include scalar definitions and preserve the existing annotation key',()=>{
  const source=starter();
  const ref={scope:'root',targetPath:['model','list'],targetProperty:'id'};
  source.$defs={itemRef:{type:'string','x-fullmeta-modelReference':ref}};
  source.properties.model.properties={link:{type:'string','x-fullmeta-reference':ref},newRef:{type:'string'}};
  const state=bulkReferenceDialogDraft(source);
  assert.equal(state.rows.filter(r=>r.key==='itemRef').length,1);
  const legacy=state.rows.filter(r=>r.key==='link');
  assert.deepEqual(legacy.map(r=>r.annotationKey),['x-fullmeta-reference']);
  assert.deepEqual(state.rows.filter(r=>r.key==='newRef').map(r=>r.annotationKey),['x-fullmeta-modelReference']);
  legacy[0].values.targetLabel='Entry';
  const next=bulkReferenceDialogCandidate(source,state).candidate;
  assert.equal(next.properties.model.properties.link['x-fullmeta-reference'].targetLabel,'Entry');
  assert.deepEqual(next.$defs,source.$defs);
});

test('new definitions and array targets use the combined data editor',()=>{
  const source=starter();
  assert.deepEqual(definitionOwners(source)[0].path,[]);
  const local=schemaWithLocalDefinitions(source,[{ownerPath:[],key:'Label',shape:'object',rows:[{path:'type',type:'string',value:'string'}]}]);
  const batch=schemaWithAuthoringBatch(source,[{op:'add',path:'#/$defs/Label',value:{type:'string'}}]).document;
  assert.deepEqual(local,batch);
  source.properties.model.properties.list={type:'array'};
  const draft=bulkSchemaAuthoringDialogDraft(source,[...modelPath,'properties','list']);
  assert.equal(draft.structure.relation,'items');
  assert.equal(draft.target,'#/properties/model/properties/list');
});
