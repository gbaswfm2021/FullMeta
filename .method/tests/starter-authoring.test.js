import {loadWidgetTools} from '@fullmeta/module/runtime/tools.js';
await loadWidgetTools('modelEditor');
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {authoringChoices, declaredSchemaAuthoringTools, describedAuthoringTools, expandAuthoringProfile} from '../authoring/schema-authoring-tools.js';
import {schemaWithAuthoringBatch} from '../authoring/schema-bulk-schema-authoring.model.js';
import {createSchemaBasedProject, schemaAuthoringReadiness} from '@fullmeta/module/tasks.js';
import {createSchemaProjectPackage} from '@fullmeta/module/model-editor/schema-project-package.js';
import {projectSchemaDeclarations} from '../authoring/schema-declaration-projection.js';
import {effectiveTree} from '@fullmeta/module/tree/tree-inference.js';
import {projectSchemaTree} from '@fullmeta/module/tree/tree-projection.js';
import {schemaWithValidationRuleDrafts} from '../authoring/schema-bulk-validation.js';
import {validationProgramDraft} from '@fullmeta/module/validation-program/draft-model.js';
import {sourceProgramFormat} from '@fullmeta/core/validation/program-contract.js';
import {createDeclarativeObligation, programWithDeclarativeObligations, withRuntimeRules} from '@fullmeta/core/validation/declarative-rules.js';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const authoring = read('../../../method.method')['x-fullmeta-ui-schemaAuthoring'];
const reference = '../.applications/sample/sample.schema.json';
const location = new URL('../../../projects/sample/test.json', import.meta.url);

// Mimic the workspace's application ID and required list, without writing any files.
function starter() {
  const schema = read('../../../.method/templates/empty.schema.json');
  schema.$id = 'https://fullmeta.local/projects/.applications/sample/sample.schema.json';
  schema.application = 'sample';
  schema.properties.application = {const:'sample', title:'Method'};
  schema.required = ['application'];
  return schema;
}
const create = schema => createSchemaBasedProject(schema, {projectId:'test',schemaReference:reference});
const field = '#/properties/model/properties/';
const gain = {op:'add',path:field+'gain',value:{type:'number',default:1},required:true};
const rows = [
  {op:'add',path:'#/$defs/Peak',value:{type:'object',title:'Peak',properties:{
    name:{type:'string'},width:{type:'number',exclusiveMinimum:0,default:1}},required:['name','width']}},
  {op:'add',path:field+'peaks',value:{type:'array',items:{$ref:'#/$defs/Peak'},default:[]},required:true},
  gain, {op:'set',path:field+'gain/minimum',value:0},
];

test('an empty or scalar-only starter is editable before adding a runtime', () => {
  const empty = starter();
  for (const s of [empty, schemaWithAuthoringBatch(empty,[gain]).document]) {
    assert.deepEqual(schemaAuthoringReadiness(s).filter(item => !item.ready).map(item => item.id),['runtime']);
    assert.deepEqual(effectiveTree(s).children.map(n => n.path),[['model']]);
    assert.equal(projectSchemaDeclarations(s,'sample.schema.json',{}).length,1);
    assert.deepEqual(s.required,['application']);
  }
  assert.deepEqual(create(empty).model,{});
  assert.deepEqual(create(schemaWithAuthoringBatch(empty,[gain]).document).model,{gain:1});
  const explicit = starter();
  explicit['x-fullmeta-ui-tree'] = {children:[{role:'objectRoot',path:['model']}]};
  assert.equal(effectiveTree(explicit),explicit['x-fullmeta-ui-tree']);
  assert.equal(Object.hasOwn(create(explicit),'model'),false);
});

test('one batch adds definitions and constraints atomically, without crossing the selected target', () => {
  const s = starter(), before = structuredClone(s);
  const {document,changes} = schemaWithAuthoringBatch(s,rows);
  assert.equal(changes.length,4);
  assert.equal(document.properties.model.properties.gain.minimum,0);
  assert.deepEqual(create(document).model,{peaks:[],gain:1});
  assert.throws(() => schemaWithAuthoringBatch(s,rows,{targetPath:['properties','model']}),/another declaration/);
  assert.throws(() => schemaWithAuthoringBatch(s,[...rows,gain]));
  assert.deepEqual(s,before);
  assert.deepEqual(document['x-fullmeta-ui-tree'],{infer:true,inferActions:true});
  assert.deepEqual(effectiveTree(document).children.map(n => n.path),[['model'],['model','peaks']]);
});

test('the task reader builds the inferred tree, item template and actions from the same schema', async () => {
  const schema = schemaWithAuthoringBatch(starter(),rows).document;
  const model = create(schema);
  const app = await createSchemaProjectPackage({model,modelLocation:location,
    sources:[{document:schema,url:new URL(reference,location)}]});
  assert.deepEqual(await app.validateDocument({value:model}),[]);
  const view = projectSchemaTree(model,app.treeDescriptorForModel(model),{
    schemaForPath:path => app.modelEditorSchema.schemaAtPath(model,path),collapsedByDefault:false});
  assert.deepEqual(view.nodes.map(node => node.label),['Model','Peaks']);
  const path = ['model','peaks'];
  const plan = app.treeActionPlans({model,makeName:()=>'First peak',cloneItem:item=>structuredClone(item)});
  const target = plan.menuTarget(null,path);
  const [add] = plan.menuEntries(target);
  assert.equal(add.label,'Add Peak');
  const item = plan.insertionForAction(add.action,target).item;
  assert.deepEqual(item,{name:'First peak',width:1});
  model.model.peaks.push(item);
  assert.deepEqual(plan.menuEntries(plan.menuTarget([...path,0],path)).map(m=>m.action),['rename','add-duplicate','delete']);
  assert.deepEqual(await app.validateDocument({value:model}),[]);
  const copy = plan.insertionForAction('add-duplicate',plan.menuTarget([...path,0],path)).item;
  assert.deepEqual(copy,item);
  assert.notEqual(copy,item);
  model.model.gain = -1;
  assert.ok((await app.validateDocument({value:model})).length);
});

test('editor and agent discovery use five groups and contextual advanced tools', () => {
  const {presentation} = authoring;
  const widgetCatalog = read('../../module/generated/widgets.json');
  const tools = declaredSchemaAuthoringTools(presentation,{widgetCatalog});
  const s = starter(), choices = authoringChoices(tools,presentation,s);
  const main = describedAuthoringTools(choices);
  assert.deepEqual([...new Set(main.map(t=>t.group))],['Data structure','Field settings','Validation','Runtime','Graphics']);
  assert.deepEqual(main.filter(t=>t.group==='Validation').map(t=>t.id),['bulk-validation']);
  assert.ok(main.find(t=>t.id==='local-definitions').sections.some(t=>t.id==='definition-refactor'));
  assert.ok(main.filter(t=>t.group==='Graphics').every(t=>t.create));
  assert.ok(!choices.some(t=>t.id==='tree-annotations'||t.id==='generated-overlays'));
  s['x-fullmeta-ui-tree'] = {children:[{role:'objectRoot',path:['model']}]};
  assert.ok(describedAuthoringTools(authoringChoices(tools,presentation,s),true).some(t=>t.id==='tree-annotations'));
});

test('compact widget profiles inherit shared fields and explicit profiles keep their payload', () => {
  const sample={...authoring,profileDefaults:{placement:'primary',showHeading:true}};
  const expanded=expandAuthoringProfile(sample,'example',{showHeading:false});
  assert.equal(expanded.context,authoring.context);
  assert.deepEqual(expanded.target,{kind:'widget',name:'example'});
  assert.deepEqual(expanded.payload,{placement:'primary',showHeading:false,annotationKey:'x-fullmeta-ui-example'});
  assert.equal(expandAuthoringProfile(sample,'example',expanded),expanded);
});

test('new validation requirements store source only and compile without changing it', () => {
  const key = 'x-fullmeta-rules';
  const rule = createDeclarativeObligation({constraint:{type:'required',subject:{field:'/model/gain'}},
    diagnostic:{path:'/model/gain',message:'Gain is required.'}});
  const program = programWithDeclarativeObligations({declarative:{format:sourceProgramFormat,obligations:[]}},[rule],{programKey:key});
  const draft = schemaWithValidationRuleDrafts(starter(),new Map([[key,validationProgramDraft(program)]]));
  const saved = structuredClone(draft);
  assert.equal(draft[key].declarative.format,sourceProgramFormat);
  assert.equal(Object.hasOwn(draft[key],'rules'),false);
  assert.equal(Object.hasOwn(draft[key],'version'),false);
  assert.ok(withRuntimeRules(draft)[key].rules.length);
  assert.deepEqual(draft,saved);
  const legacy = {maximumErrors:12,version:1,rules:[]};
  assert.deepEqual(schemaWithValidationRuleDrafts({[key]:legacy},new Map([[key,validationProgramDraft(legacy)]]))[key],legacy);
});
