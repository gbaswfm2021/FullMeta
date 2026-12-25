import assert from 'node:assert/strict';
import test from 'node:test';
import { runtimeSchema } from '@fullmeta/module/annotations/schema-runtime.js';
import { createModelSaveSnapshot } from '@fullmeta/core/document/edit-transactions.js';
import { fieldUiBehavior, fieldUiBehaviorIssue, FIELD_UI_BEHAVIOR_KEY as ui } from '@fullmeta/module/annotations.js';
import { schemaWithValidationRuleDrafts } from '../authoring/schema-bulk-validation.js';
import { createController } from '@fullmeta/module/model-editor/controllers/document-controller.js';
import { schemaWithWidget } from '../authoring/schema-ui-annotation-dialog-model.js';
import { schemaWithEditedStructureFields } from '../authoring/schema-structure-edit.js';
import { inspectSchemaStructure } from '../authoring/schema-structure-inspector.js';
import { sourceProgramFormat } from '@fullmeta/core/validation/program-contract.js';
import { validationProgramDraft } from '@fullmeta/module/validation-program/draft-model.js';
import { discoverPrograms } from '@fullmeta/module/validation-program/program-projection.js';
import { validationProgramDiagnostics } from '@fullmeta/core/validation/semantic-validation.js';
import { createDeclarativeObligation, declarativeDocumentDiagnostics, programWithDeclarativeObligations } from '@fullmeta/core/validation/declarative-rules.js';

const key = 'x-fullmeta-rules';
const source = () => ({ [key]: { maximumErrors: 3, declarative: {
  format: sourceProgramFormat, obligations: [createDeclarativeObligation()],
} } });
const reference = () => ({ type: 'string', 'x-fullmeta-modelReference': {
  targetPath: ['items'], targetProperty: 'id', choiceLabelTemplate: '{name}',
} });

test('author, preview, save and reopen a requirement without storing compiled rules', () => {
  const schema = source();
  const before = structuredClone(schema);
  const projection = discoverPrograms([{ file: 'example.schema.json', value: schema }]);
  assert.deepEqual(projection[0].declaration.rules, runtimeSchema(schema)[key].rules);
  assert.equal(runtimeSchema(schema)[key].rules.length, 1);
  const draft = programWithDeclarativeObligations(schema[key],
    [createDeclarativeObligation({ diagnostic: { message: 'Provide a sample.' } })], { programKey: key });
  const candidate = schemaWithValidationRuleDrafts(schema, new Map([[key, validationProgramDraft(draft)]]));
  const reopened = JSON.parse(createModelSaveSnapshot(candidate).serialized);
  assert.equal(Object.hasOwn(reopened[key], 'rules'), false);
  assert.equal(reopened[key].maximumErrors, 3);
  assert.deepEqual(declarativeDocumentDiagnostics(reopened), []);
  assert.deepEqual(validationProgramDiagnostics(reopened[key], {programKey:key}).filter(d => d.severity === 'error'), []);
  assert.match(JSON.stringify(runtimeSchema(reopened)[key].rules), /Provide a sample/);
  assert.deepEqual(schema, before);
});

test('invalid requirements fail, v1 keeps its stale-output check, and native rules are preserved', () => {
  const schema = source();
  const v1 = runtimeSchema(schema);
  assert.equal(runtimeSchema(v1), v1);
  delete v1[key].rules;
  assert.equal(declarativeDocumentDiagnostics(v1)[0].code, 'stale-generated-rules');
  schema[key].declarative.obligations = [{}];
  assert.throws(() => runtimeSchema(schema));
  const legacy = { [key]: { rules: [{assert: true}] }, metadata: schema[key] };
  assert.equal(runtimeSchema(legacy), legacy);
});

test('compact fields and tree headings expand without changing defaults or example data', () => {
  const heading = { [ui]: { payload: { presentation: { hidden: true } } } };
  const schema = { properties: { name: heading }, 'x-fullmeta-ui-tree': { children: [heading] },
    default: heading, examples: [source()] };
  const parsed = runtimeSchema(schema);
  assert.equal(parsed.properties.name[ui].target.kind, 'field');
  assert.equal(parsed['x-fullmeta-ui-tree'].children[0][ui].context, 'projectEditing');
  assert.deepEqual(Object.keys(heading[ui]), ['payload']);
  assert.equal(parsed.default, heading);
  assert.equal(parsed.examples, schema.examples);
  assert.ok(fieldUiBehaviorIssue({ target: { kind: 'field' }, payload: {} }));
  const compact = schemaWithWidget({type:'number'}, 'quantity');
  assert.deepEqual(compact[ui], { widget: { type: 'quantity' } });
  const old = runtimeSchema(compact);
  assert.equal(schemaWithWidget(old, 'valueControl')[ui].format, old[ui].format);
});

test('the selector is inferred only for eligible fields and can be overridden or cleared', () => {
  const ref = reference();
  assert.equal(fieldUiBehavior(ref).payload.widget.type, 'referenceSelector');
  assert.equal(fieldUiBehavior({...ref, type:'object'}), null);
  assert.equal(fieldUiBehavior({...ref, [ui]:null}), null);
  assert.deepEqual(schemaWithWidget(ref,'referenceSelector'),ref);
  assert.equal(fieldUiBehavior(schemaWithWidget(ref, 'valueControl')).payload.widget.type, 'valueControl');
  assert.equal(fieldUiBehavior(schemaWithWidget(ref, '')).payload.widget, undefined);
  const schema = {type:'object',properties:{owner:ref}};
  assert.equal(inspectSchemaStructure(schema)[0].rows[0].widget, 'referenceSelector');
  const edited = schemaWithEditedStructureFields(schema, [], [{path:['properties','owner'],column:'hidden',value:true}]);
  assert.equal(edited.document.properties.owner[ui].widget.type,'referenceSelector');
  assert.equal(ref[ui],undefined);
});

test('unchanged Save skips the write and Save As sends only the authored JSON', async () => {
  const model = { ...source(), properties: { owner: reference() } };
  const original = JSON.stringify(model, null, 4);
  runtimeSchema(model);
  const noop = () => {};
  const writes = [];
  const session = {model, loadedModelSnapshot:original, loadedModelFolder:'example', loadedModelFile:'input.json',
    currentSelectionIsLoaded:()=>true, commitVisibleEditorState:noop, validateFullMetaModel:()=>[],
    createModelSaveSnapshot, operationProgress:{isBusy:()=>false}, setStatus:noop,
    updateModelPathDisplay:noop, syncModelActionAvailability:noop, openModel:noop,
    $:()=>({value:'copy.json',close:noop}), activeApplicationPackage:{ saveDocument: input=>writes.push(input) } };
  const editor = createController(session);
  Object.assign(session, {sameJsonModel:editor.sameJsonModel, stableJsonString:editor.stableJsonString});
  await editor.saveModel();
  assert.equal(writes.length,0);
  await editor.saveProjectAs();
  assert.equal(writes.length,1);
  assert.equal(writes[0].copyName, 'copy.json');
  assert.deepEqual(writes[0].value, JSON.parse(original));
});


test('a pointer scope and the program key expand for editing and compact again on save',async()=>{
  const {declarativeProgramState}=await import('@fullmeta/core/validation/declarative-rules.js');
  const {inspectSchemaDocument}=await import('@fullmeta/module/widget-design.js');
  const programKey='x-fullmeta-exportValidation';
  const program=source()[key], row=program.declarative.obligations[0];
  row.scope='/groups/*'; delete row.stage; delete row.diagnostic.path;
  const state=declarativeProgramState(program,{programKey});
  assert.equal(state.obligations[0].stage,'export');
  assert.deepEqual(state.obligations[0].scope,{source:'root',path:'/groups/*',nested:[]});
  assert.deepEqual(programWithDeclarativeObligations(program,state.obligations,{programKey}),program);
  const compiled=runtimeSchema({[programKey]:program})[programKey];
  assert.equal(compiled.declarative.obligations[0].stage,'export');
  assert.deepEqual(state.compiledRules,compiled.rules);
  assert.equal(inspectSchemaDocument({[key]:program}).V,1);
  assert.equal(inspectSchemaDocument({[key]:compiled}).V,1);
  assert.equal(Object.hasOwn(program,'rules'),false);
  row.scope='bad pointer';
  assert.throws(()=>runtimeSchema({[key]:program}));
});

test('custom stages and nested, filtered and non-root scopes stay explicit',()=>{
  const program=source()[key];
  const scope={source:'context',path:'/items/*',nested:[{path:'/members/*'}]};
  const record=createDeclarativeObligation({stage:'report',scope});
  const result=programWithDeclarativeObligations(program,[record],{programKey:key});
  assert.deepEqual(result.declarative.obligations,[record]);
  const legacy=runtimeSchema({[key]:result})[key];
  delete legacy.declarative.obligations[0].stage;
  assert.ok(declarativeDocumentDiagnostics({[key]:legacy}).length);
});

test('guided annotation edits use direct fields and keep explicit selector opt-outs', async () => {
  const { annotationDraft, setPresentation } = await import('../authoring/schema-bulk-authoring-model.js');
  const { fieldWithWidgetType } = await import('../authoring/schema-bulk-widget-model.js');
  const ref = reference();
  const before = annotationDraft(ref);
  assert.equal(before.widget, 'referenceSelector');
  setPresentation(ref, {...before, hidden:true}, before);
  assert.deepEqual(ref[ui], {widget: {type:'referenceSelector'}, presentation: {hidden:true}});
  assert.equal(fieldUiBehavior(ref).payload.widget.type, 'referenceSelector');
  assert.deepEqual(fieldWithWidgetType(reference(), '')[ui], {});
  const field = fieldWithWidgetType({type:'number'}, 'quantity');
  assert.deepEqual(field[ui], {widget: {type:'quantity'}});
  const changed = fieldWithWidgetType(runtimeSchema(field), 'valueControl');
  assert.equal(changed[ui].target.kind, 'field');
});

test('keyless compilation accepts compact declarations mixed with a single explicit stage',async()=>{
  const {compileDeclarativeValidation}=await import('@fullmeta/core/validation/declarative-rules.js');
  const item=createDeclarativeObligation({id:'a',stage:'review'});
  const row={...item,scope:''};
  delete row.stage;
  const other=createDeclarativeObligation({id:'b',stage:'review'});
  assert.deepEqual(compileDeclarativeValidation([row,other]),compileDeclarativeValidation([item,other]));
  assert.throws(()=>compileDeclarativeValidation([row,other],{programKey:'x-fullmeta-exportValidation'}));
  assert.throws(()=>compileDeclarativeValidation([{...item,stage:'model'},other]));
});
