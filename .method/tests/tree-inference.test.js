import test from 'node:test';
import assert from 'node:assert/strict';
import {effectiveTree} from '@fullmeta/module/tree/tree-inference.js';
import {resolveTreeDescriptor} from '@fullmeta/module/tree/tree-declarations.js';
import {projectSchemaTree, visibleTreeItems} from '@fullmeta/module/tree/tree-projection.js';
import {validateUiTreeAnnotation} from '@fullmeta/module/tree/tree-schema.js';
import {genericProjectEditingIssue} from '@fullmeta/module/tasks.js';
import {projectSchemaDeclarations} from '../authoring/schema-declaration-projection.js';

const obj = properties => ({type:'object',properties});
const list = items => ({type:'array',items});
const example = () => ({
  ...obj({model:obj({
    quantity:obj({expression:{type:'string'},unit:{type:'string'}}),
    tags:list({type:'string'}),
    options:{...obj({}),'x-fullmeta-tree':'settings'},
    internal:{...obj({}),'x-fullmeta-tree':'hidden'},
    samples:obj({points:{...list(obj({id:{type:'string'}})),'x-fullmeta-tree':'transparent'}}),
    trials:list(obj({sweep:obj({})})),
  })}),
  'x-fullmeta-ui-tree':{infer:true},
});
test('infer nodes and preserve actual paths and declarations',()=>{
  const schema=example(), before=structuredClone(schema);
  const data={model:{samples:{points:[{id:'a'}]},trials:[{id:'t',sweep:{}}]}};
  const tree=effectiveTree(schema);
  assert.deepEqual(tree.children.map(c=>c.title),['Samples','Trials']);
  assert.equal(genericProjectEditingIssue(schema),'');
  const projection=projectSchemaTree(data,tree,{collapsedByDefault:false});
  assert.deepEqual(visibleTreeItems(projection).map(x=>x.path.join('.')),
    ['model.samples','model.samples.points.0','model.trials.0','model.trials.0.sweep']);
  assert.deepEqual(projectSchemaDeclarations(schema,'demo.json').map(x=>x.binding),tree.children.map(x=>x.path));
  assert.deepEqual(schema,before);
  assert.deepEqual(validateUiTreeAnnotation(schema['x-fullmeta-ui-tree']),[]);
});
test('keep explicit methods and menu metadata intact',()=>{
  const descriptor={children:[{title:'Group',children:[]}]};
  assert.equal(effectiveTree({'x-fullmeta-ui-tree':descriptor}),descriptor);
  const s=example();
  s['x-fullmeta-ui-tree'].actionMenus=[{entries:[]}];
  s.properties.model.properties.trials['x-fullmeta-tree-when']={source:'editorOptions',path:['enable'],notEquals:false};
  const out=resolveTreeDescriptor(effectiveTree(s),{editorOptions:{enable:false}});
  assert.equal(out.children.length,1);
  assert.deepEqual(out.actionMenus,s['x-fullmeta-ui-tree'].actionMenus);
});
test('definitions use existing table bindings, object maps retain entries, and references terminate',()=>{
  const s=example();
  s['x-fullmeta-ui-modelEditor']={definitionCollections:{constants:{}}};
  s.$defs={group:obj({child:{$ref:'#/$defs/group'}})};
  s.properties.model=obj({constants:list(obj({expression:{},unit:{},id:{}})),group:{$ref:'#/$defs/group'},library:{...obj({}),additionalProperties:obj({})}});
  const [constants,group,library]=effectiveTree(s).children;
  assert.equal(constants.role,'collectionLink');
  assert.equal(group.children.length,1);
  assert.equal(library.children[0].role,'objectEntries');
});

import {schemaWithAuthoringOperation} from '../authoring/schema-structure-authoring.js';
test('authoring creates source fields without a second tree',()=>{
  const s=example(), path=['properties','model'];
  for(const operation of ['object-node','collection','settings-field']){
    const {document}=schemaWithAuthoringOperation(s,path,{operation,binding:['model'],key:'extra',title:'Extra'});
    assert.equal(document['x-fullmeta-ui-tree'].children,undefined);
    assert.equal(effectiveTree(document).children.some(n=>n.title==='Extra'),operation!=='settings-field');
  }
});
test('renderer retains display order, conditional fields, and optional children',()=>{
  const schema=example();
  const owner=schema.properties.model;
  owner['x-fullmeta-ui-behavior']={payload:{presentation:{propertyOrder:['trials','samples']}}};
  owner.properties.samples['x-fullmeta-tree-when']={source:'editorOptions',path:['samples'],notEquals:false};
  const model={model:{samples:{points:[]},trials:[{id:'first'},{id:'second',sweep:{}}]}};
  for(const samples of [false,true]){
    const desc=resolveTreeDescriptor(schema['x-fullmeta-ui-tree'],{model,editorOptions:{samples}});
    const view=projectSchemaTree(model,desc,{schemaForPath:p=>p.length?{}:schema,collapsedByDefault:false});
    assert.equal(view.nodes.length,samples?2:1);
    assert.equal(view.nodes[0].label,'Trials');
    assert.deepEqual(view.nodes[0].children.map(n=>n.kind),['item','group']);
  }
});
