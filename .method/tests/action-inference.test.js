import test from 'node:test';
import assert from 'node:assert/strict';
import {createSchemaTreeActionPlans} from '@fullmeta/module/tree/tree-declarations.js';
import {validateUiTreeAnnotation} from '@fullmeta/module/tree/tree-schema.js';
import {schemaItemTemplateFactory} from '@fullmeta/module/tasks.js';
import {schemaWithAuthoringOperation} from '../authoring/schema-structure-authoring.js';

const key = 'x-fullmeta-ui-tree';
const object = properties => ({type:'object',properties});
const array = items => ({type:'array',items});
const project = fields => ({...object({model:object(fields)}),[key]:{infer:true,inferActions:true}});
const kind = (type,props={}) => ({...object({type:{const:type},id:{type:'string'},name:{type:'string'},...props}),
  required:['type','id','name',...Object.keys(props)]});
const plans = (schema,model,extra={}) => createSchemaTreeActionPlans({
  schema,model,makeId:x=>x+'1',makeName:(_path,x)=>x+' 1',cloneItem:x=>({...x,id:'copy'}),
  itemFactories:{schemaItemTemplate:h=>schemaItemTemplateFactory(schema,{},h)},...extra,
});
const actions = (p,target) => p.menuEntries(target).map(entry=>entry.action);
const path = ['model','records'];

test('one declaration drives the label, default item, fresh values and row commands',()=>{
  const field = kind('samplePoint',{data:{type:'array',default:[1,2]}});
  const schema=project({records:array(field)}), model={model:{records:[{name:'A',id:'a'}]}};
  const before=structuredClone(schema),p=plans(schema,model);
  assert.deepEqual(validateUiTreeAnnotation(schema[key]),[]);
  const list=p.menuTarget(null,path);
  assert.deepEqual(actions(p,list),['add-sample-point']);
  const instance=p.insertionForAction('add-sample-point',list);
  assert.deepEqual(instance,{arrayPath:path,afterIndex:null,
    item:{type:'samplePoint',id:'samplePoint1',name:'Sample Point 1',data:[1,2]}});
  instance.item.data.push(3);
  assert.deepEqual(p.defaultArrayItem(path).data,[1,2]);
  const row=p.menuTarget([...path,0],path);
  assert.deepEqual(actions(p,row),['rename','add-duplicate','delete']);
  assert.equal(p.insertionForAction('add-duplicate',row).item.id,'copy');
  assert.deepEqual(schema,before);
});

test('recursive references insert inside groups and after leaves at the original path',()=>{
  const ref={$ref:'#/$defs/entry'};
  const schema=project({box:object({records:{...array(ref),'x-fullmeta-tree':'transparent'}})});
  schema.$defs={entry:{oneOf:[kind('folder',{children:array(ref)}),kind('note')]}};
  const m={model:{box:{records:[{type:'folder',name:'F',children:[{type:'note',name:'N'}]}]}}};
  const p=plans(schema,m),root=['model','box'],records=[...root,'records'],child=[...records,0,'children'];
  assert.deepEqual(p.insertionForAction('add-folder',p.menuTarget(root,null)).arrayPath,records);
  const group=p.menuTarget([...records,0],records),leaf=p.menuTarget([...child,0],child);
  assert.deepEqual(p.insertionForAction('add-note',group).arrayPath,child);
  const after=p.insertionForAction('add-folder',leaf);
  assert.deepEqual(after.arrayPath,child);
  assert.deepEqual(after.item.children,[]);
  assert.equal(after.afterIndex,0);
  assert.equal(p.defaultArrayItem(records),null);
  assert.equal(p.menuTarget([...child,0,'unknown',0],null),null);
});

test('inline factories share visibility with insertion, including across profile switches',()=>{
  const schema=project({records:array(kind('entry'))});
  schema[key].actionMenus=[{when:{scope:'collection',path},entries:[
    {action:'add-fast',label:'Add fast',factory:'custom',variant:'fast',
      visibleWhen:{source:'capabilities',path:['fast'],equals:true}},
  ]}];
  for(const fast of [true,false,true]){
    const p=plans(schema,{model:{records:[]}},{capabilities:{fast},itemFactories:{custom:h=>({mode:h.variant})}});
    const target=p.menuTarget(null,path);
    assert.deepEqual(actions(p,target),fast?['add-fast']:[]);
    assert.deepEqual(p.insertionForAction('add-fast',target)?.item,fast?{mode:'fast'}:undefined);
    assert.equal(p.insertionForAction('add-entry',target),null);
  }
});

test('preserve read-only fields, collection limits, and explicit guarded commands',()=>{
  const schema=project({records:{...array(kind('record')),minItems:1},
    hidden:{...array(kind('record')),'x-fullmeta-tree':'settings'},
    fixed:{...array(kind('record')),readOnly:true}});
  schema[key].inferActions={delete:'guard.remove',duplicate:'guard.copy'};
  const model={model:{records:[{name:'a'}],hidden:[],fixed:[]}},p=plans(schema,model);
  assert.equal(p.menuTarget(null,['model','fixed']),null);
  assert.equal(p.menuTarget(null,['model','hidden']),null);
  const target=p.menuTarget([...path,0],path);
  assert.deepEqual(actions(p,target),['rename','guard.copy']);
  model.model.records.push({name:'b'});
  assert.deepEqual(actions(p,target),['rename','guard.copy','guard.remove']);
});

test('guided authoring creates item kinds without stored menus or insertion records',()=>{
  let schema=project({});
  const create=(loc,binding,options)=>schemaWithAuthoringOperation(schema,loc,{...options,binding}).document;
  const loc=['properties','model'];
  schema=create(loc,['model'],{operation:'collection',title:'Records',key:'records'});
  for(const type of ['sample','baseline']){
    schema=create([...loc,'properties','records'],path,{operation:'collection-item-kind',token:type,
      identity:'id-name',title:type[0].toUpperCase()+type.slice(1)});
  }
  assert.deepEqual(schema[key],{infer:true,inferActions:true});
  const p=plans(schema,{model:{records:[]}});
  const target=p.menuTarget(null,path);
  assert.deepEqual(actions(p,target),['add-sample','add-baseline']);
  assert.equal(p.insertionForAction('add-baseline',target).item.type,'baseline');
});

test('legacy schemas keep their explicit menu and independent insertion record',()=>{
  const schema=project({records:array(kind('record'))});
  delete schema[key].inferActions;
  const when={scope:'collection',path};
  schema[key].actionMenus=[{when,entries:[{action:'add-old',label:'Old'}]}];
  schema[key].insertions=[{when,action:'add-old',destination:{kind:'array',from:'arrayPath'},template:{name:'Saved'}}];
  const p=plans(schema,{model:{records:[]}}),target=p.menuTarget(null,path);
  assert.deepEqual(actions(p,target),['add-old']);
  assert.deepEqual(p.insertionForAction('add-old',target).item,{name:'Saved'});
  assert.equal(p.insertionForAction('add-record',target),null);
});


test('a collection menu owns creation, visibility and the destination without a second path',()=>{
  const schema=project({records:array(kind('record'))}), model={model:{records:[]}};
  const when={scope:'collection',path}, cond={source:'capabilities',path:['canAdd'],equals:true};
  schema[key]={children:[{role:'collection',path}],actionMenus:[{when,entries:[
    {action:'add',label:'Add',visibleWhen:cond,template:{id:{$generate:'id',base:'sample'},type:'record'}},
    {catalog:'examples',factory:'preset'}
  ]}]};
  const before=structuredClone(schema);
  const make=canAdd=>plans(schema,model,{capabilities:{canAdd},
    catalogs:{examples:[{action:'preset-a',label:'A',code:'a'}]},
    itemFactories:{preset:({catalogEntry})=>({name:catalogEntry.code})}});
  const p=make(true),target=p.menuTarget(null,path);
  assert.deepEqual(actions(p,target),['add','preset-a']);
  assert.deepEqual(p.insertionForAction('add',target),{arrayPath:path,afterIndex:null,item:{id:'sample1',type:'record'}});
  assert.deepEqual(p.insertionForAction('preset-a',target).item,{name:'a'});
  assert.equal(make(false).insertionForAction('add',target),null);
  assert.equal(p.insertionForAction('add',{arrayPath:['model','other']}),null);
  assert.deepEqual(schema,before);
  schema[key].insertions=[{action:'add',when,destination:{kind:'array',from:'arrayPath'},template:{id:'explicit'}}];
  assert.equal(make(true).insertionForAction('add',target).item.id,'explicit');
});

test('authoring a collection kind in an explicit tree stores the factory on its menu',()=>{
  let schema=project({});
  delete schema[key].inferActions;
  const loc=['properties','model'];
  schema=schemaWithAuthoringOperation(schema,loc,{operation:'collection',binding:['model'],title:'Records',key:'records'}).document;
  schema=schemaWithAuthoringOperation(schema,[...loc,'properties','records'],{binding:path,
    operation:'collection-item-kind',token:'sample',identity:'id-name',title:'Sample'}).document;
  const entry=schema[key].actionMenus.flatMap(m=>m.entries).find(e=>e.action==='add-sample');
  assert.equal(entry.factory,'schemaItemTemplate');
  assert.equal(schema[key].insertions,undefined);
  const p=plans(schema,{model:{records:[]}},{itemFactories:{schemaItemTemplate:h=>
    schemaItemTemplateFactory(schema,{schemaAtPath:()=>schema.properties.model.properties.records},h)}});
  assert.equal(p.insertionForAction('add-sample',p.menuTarget(null,path)).item.type,'sample');
});
