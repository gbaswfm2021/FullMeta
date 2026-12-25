import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD_UI_BEHAVIOR_KEY as ui, fieldUiBehavior, fieldUiBehaviorIssue, legacyFieldUiView,
  writeFieldUiBehavior, fieldBehaviorPath, editFieldUiBehavior } from '@fullmeta/module/annotations.js';
import { loadExtendedSchema } from '@fullmeta/module/annotations/schema-selection.js';
import { runtimeSchema } from '@fullmeta/module/annotations/schema-runtime.js';
import { schemaWithWidget } from '../authoring/schema-ui-annotation-dialog-model.js';
import { availableEntries } from '@fullmeta/module/model-editor/schema-annotation-picker-model.js';
import { fieldWithWidgetSettingEdit } from '../authoring/schema-bulk-widget-model.js';
import { schemaWithEditedStructureFields, structureCellEditIssue } from '../authoring/schema-structure-edit.js';
import { schemaTreeAnnotationEditPaths, schemaTreeAnnotationNodes, schemaWithTreeAnnotationEdits } from '../authoring/schema-tree-annotations.js';
import { mapDraft, schemaWithObjectRules } from '../authoring/schema-object-rules.js';
import { bulkReferenceDialogDraft } from '../authoring/schema-bulk-references.js';

const body = {presentation:{showDefault:true},widget:{type:'quantity'}};
const wrapped = {payload:{...body,widget:{type:'quantity',settings:{}}}};
const versioned = {format:'fullmeta-ui-behavior/1',context:'projectEditing',target:{kind:'field'},...wrapped};
const field = (value = body) => ({type:'number',[ui]:structuredClone(value)});

test('direct, payload-only and full annotations share one runtime shape without rewriting the source',()=>{
  for(const value of [body,wrapped,versioned]){
    const declaration = field(value);
    const before = structuredClone(declaration);
    assert.deepEqual(fieldUiBehavior(declaration),versioned);
    assert.deepEqual(runtimeSchema(declaration),field(versioned));
    assert.deepEqual(writeFieldUiBehavior(legacyFieldUiView(declaration)),before);
    assert.deepEqual(declaration,before);
  }
  const schema = {$defs:{x:field()},properties:{nested:{items:field()}},default:field(),examples:[field()]};
  const runtime = runtimeSchema(schema);
  assert.equal(runtime.default,schema.default);
  assert.equal(runtime.examples,schema.examples);
  assert.deepEqual(runtime.$defs.x,field(versioned));
  assert.equal(runtimeSchema(runtime),runtime);
  assert.notEqual(runtime.$defs.x[ui].payload.widget.settings,runtime.properties.nested.items[ui].payload.widget.settings);
});

test('malformed widget options and partial envelopes cannot pass as direct declarations',()=>{
  for(const bad of [null,[],{widget:{}},{widget:{type:'text',settings:null}},{widget:{type:'text',settings:[]}},
      {presentation:false},{target:{kind:'field'},presentation:{}},{context:'projectEditing',widget:{type:'text'}},
      {payload:{},presentation:{}},{payload:{widget:{type:'text'}}}]){
    assert.ok(fieldUiBehaviorIssue(bad));
    assert.equal(fieldUiBehavior(field(bad)),null);
    assert.throws(()=>editFieldUiBehavior(field(bad),()=>{}));
  }
});

test('reverse table and settings edits retain widget configuration and remove only empty settings',()=>{
  const f = schemaWithWidget({type:'number'},'quantity');
  assert.deepEqual(f[ui],{widget:{type:'quantity'}});
  const configured = fieldWithWidgetSettingEdit(f,'','set',['unitGroup'],'length');
  assert.deepEqual(configured[ui],{widget:{type:'quantity',settings:{unitGroup:'length'}}});
  const source={type:'object',properties:{size:configured}};
  const path=['properties','size'];
  assert.match(structureCellEditIssue(source,{path},'widget'),/dedicated/);
  const result=schemaWithEditedStructureFields(source,[],[{path,column:'hidden',value:true}]).document.properties.size;
  assert.equal(result[ui].presentation.hidden,true);
  assert.deepEqual(result[ui].widget,configured[ui].widget);
  assert.deepEqual(fieldWithWidgetSettingEdit(configured,'','remove',['unitGroup']),f);
  assert.deepEqual(schemaWithWidget(f,''),{type:'number'});
});

test('picker and tree icon edits report the actual source paths for every spelling',()=>{
  for(const value of [body,wrapped,versioned]){
    const node=field(value);
    const prefix=value===body?[ui]:[ui,'payload'];
    assert.deepEqual(fieldBehaviorPath(node),prefix);
    const picker=availableEntries(node,{presentationFields:[{key:'hidden',type:'boolean'}]},false);
    assert.deepEqual(picker[0].path,[...prefix,'presentation','hidden']);
    const doc={'x-fullmeta-ui-tree':{children:[{children:[node]}]}};
    const icon={node:'0/0',field:'icon',type:'svg',value:'<svg></svg>'};
    const next=schemaWithTreeAnnotationEdits(doc,[icon]);
    assert.equal(schemaTreeAnnotationNodes(next)[1].hasIcon,true);
    assert.deepEqual(schemaTreeAnnotationEditPaths([icon],doc),[
      ['x-fullmeta-ui-tree','children',0,'children',0,...prefix,'presentation','icon']]);
    assert.deepEqual(schemaWithTreeAnnotationEdits(next,[{...icon,type:'unset'}]),doc);
  }
});

test('object map and bulk reference editors read direct widgets',()=>{
  const doc={type:'object',additionalProperties:field()};
  const map=mapDraft(doc);
  assert.equal(map.options[0].ui.type,'quantity');
  map.options[0].ui.type='valueControl';
  const next=schemaWithObjectRules(doc,[],{map});
  assert.deepEqual(next.additionalProperties[ui],{presentation:body.presentation,widget:{type:'valueControl'}});
  const refs=bulkReferenceDialogDraft({type:'object', properties:{parent:{type:'string',[ui]:{widget:{type:'referenceSelector'}}}}});
  assert.equal(refs.rows.find(r=>r.key==='parent').candidate,true);
});

test('mixed-format inheritance resolves widget settings and resource origins without editing either layer',async()=>{
  const root = new URL('https://fullmeta.test/');
  const parent = 'applications/demo/demo.schema.json';
  const local = 'projects/research/.applications/demo/demo.schema.json';
  const docs = {
    'applications/demo/catalog.json':{format:'fullmeta-application/1',id:'demo',name:'Demo',schema:parent},
    [parent]:{$id:root+parent,properties:{application:{const:'demo'},value:field(wrapped)}},
    [local]:{$id:root+local,'x-fullmeta-extends':'demo',properties:{value:{[ui]:{widget:{settings:{file:'./local.csv'}}}}}},
  };
  const before=structuredClone(docs);
  const active=await loadExtendedSchema(new URL(local,root),root,{authoring:true,readJson:async url=>docs[url.pathname.slice(1)]??null});
  const widget={type:'quantity',settings:{file:'./local.csv'}};
  assert.deepEqual(active.schema.properties.value[ui].payload.widget,widget);
  const path='/properties/value/'+ui+'/payload/widget';
  assert.equal(active.originOf(path+'/type').href,root+parent);
  assert.equal(active.originOf(path+'/settings/file').href,root+local);
  assert.deepEqual(fieldUiBehavior(active.authoring.compose(docs[local]).properties.value)?.payload.widget,widget);
  assert.deepEqual(docs,before);
});
