import {loadSchemaDocuments} from '@fullmeta/module/annotations/schema-selection.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createModelSaveSnapshot } from '@fullmeta/core/document/edit-transactions.js';
import { loadOrdinarySchemaDocuments } from '@fullmeta/module/annotations/schema-selection.js';
import { createSchemaDocumentPackage } from '../authoring/schema-document-package.js';
import { hasExternalReferences, readSchemaReferences } from '../authoring/schema-references.js';

const root = new URL('https://workspace.test/FullMeta/');
const location = new URL('schemas/root.json', root);
const identifier = 'https://schemas.test/identity/root.json';

// URLs on disk deliberately differ from the logical identifiers.
function memory(files) {
  const reads = [];
  return {
    reads,
    readJson(url) {
      assert.ok(url.href.startsWith(root.href));
      const file = url.href.slice(root.href.length);
      reads.push(file);
      return files[file] ?? null;
    },
  };
}

test('graphics-console opens independently, previews both targets and saves the local draft alone', async t => {
  const rootUrl = new URL('../../../', import.meta.url);
  const folder = 'components/graphics/graphics-console';
  const file = 'fullmeta-ui-graphics-console-1.schema.json';
  const modelLocation = new URL(folder + '/' + file, rootUrl);
  const target = 'components/graphics/selection-highlight/fullmeta-ui-selection-highlight-1.schema.json';
  const original = JSON.parse(readFileSync(modelLocation));
  const imported = JSON.parse(readFileSync(new URL(target, rootUrl)));
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input?.url ?? input, rootUrl);
    assert.ok(url.href.startsWith(rootUrl.href));
    return existsSync(url) ? new Response(readFileSync(url)) : new Response('', {status:404});
  });
  const sources=await loadSchemaDocuments(new URL('method.method',rootUrl),rootUrl);
  const open = model => createSchemaDocumentPackage({sources, model, modelLocation, rootUrl });
  const app = await open(structuredClone(original));
  const { model } = app.prepareModelForEditor(original);
  assert.equal(app.referenceView.available(model), true);
  assert.deepEqual(await app.validateDocument({value:model}), []);
  assert.deepEqual(app.schemaSourceFiles(model), [{file: folder + '/' + file, value:model}]);
  const rows = await app.referenceView.read(model);
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.sourceFile === folder + '/' + file && row.targetFile === target));
  assert.deepEqual(rows.find(row => row.sourcePointer === '#/properties/focusModes/additionalProperties').node, imported);
  assert.deepEqual(rows.find(row => row.sourcePointer === '#/$defs/binding').node, imported.$defs.binding);
  assert.deepEqual(model, original);
  model.title = 'Local title edit';
  const writes = [];
  const requestJson = async (route, options) => {
    assert.equal(route, '/api/program/document/save');
    writes.push(JSON.parse(options.body));
  };
  const save = {folder, file, requestJson, expectedHash:'a'.repeat(64)};
  await app.saveDocument({...save, value:createModelSaveSnapshot(model).model});
  assert.deepEqual(writes, [{file:folder + '/' + file, value:{...original, title:model.title}, expectedHash:save.expectedHash}]);
  const reopened = await open(writes[0].value);
  assert.deepEqual(await reopened.validateDocument({value:writes[0].value}), []);
  await assert.rejects(app.saveDocument({...save, value:model, folder:target.slice(0, target.lastIndexOf('/')),
    file:target.split('/').at(-1)}), /read-only/);
  model.$defs.binding.$ref += 'Missing';
  assert.match((await app.validateDocument({value:model}))[0], /bindingMissing/);
  await assert.rejects(app.saveDocument({...save, value:model}), /bindingMissing/);
  assert.equal(writes.length, 1);
});

test('nested files use their physical folder, preserve spelling, handle cycles and share one read', async () => {
  const draft = { $id:identifier, properties:{
    first:{ $ref:'../shared/common.json' },
    second:{ $ref:'../shared/common.json#/$defs/a~1b~0%20c' },
  }};
  const files = {
    'shared/common.json': { $id:'https://other.test/common.json',
      $defs:{'a/b~ c':false}, properties:{ link:{ $ref:'./nested/leaf.json' }} },
    'shared/nested/leaf.json': { $id:'https://third.test/leaf.json', $ref:'../../schemas/root.json#/properties/first' },
  };
  const before = structuredClone({draft, files});
  const source = memory(files);
  const rows = await readSchemaReferences(draft, location, root, source);
  assert.equal(rows.length, 4);
  assert.equal(rows.find(row => row.sourcePointer === '#/properties/second').node, false);
  assert.equal(rows.find(row => row.sourcePointer === '#/properties/first').node.properties.link.$ref, './nested/leaf.json');
  const backReference = rows.find(row => row.targetFile === 'schemas/root.json');
  assert.equal(backReference.node.$ref, '../shared/common.json');
  assert.notEqual(backReference.node, draft.properties.first);
  assert.deepEqual(source.reads, ['shared/common.json','shared/nested/leaf.json']);
  assert.deepEqual({draft, files}, before);
  delete files['shared/common.json'].$defs['a/b~ c'];
  await assert.rejects(readSchemaReferences(draft, location, root, source), /Unresolved schema/);
});

test('defaults, examples and annotations are data, while schema properties can have keyword names', async () => {
  const literal = { $id:'literal', $ref:'./do-not-fetch.json' };
  const draft = { $id:identifier, const:literal, examples:[literal], default:literal, 'x-custom':literal,
    properties:{ $ref:{ type:'string' }, self:{ $ref:identifier+'#/properties/$ref' } } };
  const source = memory({'schemas/target.json':{$id:'https://schemas.test/target.json',type:'number'}});
  assert.equal(hasExternalReferences(draft), false);
  assert.deepEqual(await readSchemaReferences(draft, location, root, source), []);
  assert.deepEqual(source.reads, []);
  draft.properties.default = { anyOf:[{ $ref:'./target.json' }] };
  assert.equal(hasExternalReferences(draft), true);
  const [row] = await readSchemaReferences(draft, location, root, source);
  assert.equal(row.sourcePointer, '#/properties/default/anyOf/0');
  assert.equal(row.node.type, 'number');
  const normalized = await loadOrdinarySchemaDocuments(location, root, {
    readJson:url => url.href === location.href ? structuredClone(draft) : source.readJson(url),
  });
  assert.deepEqual(normalized[0].document.default, literal);
  assert.equal(normalized[0].document.properties.default.anyOf[0].$ref, row.node.$id);
});

test('reject out-of-workspace, remote, missing, duplicate and non-schema targets', async () => {
  const source = memory({
    'schemas/other.json':{ $id:'https://other.test/other.json', title:'Data' },
    'schemas/conflict.json':{ $id:identifier },
    'schemas/dangling.json':{ $id:'https://other.test/dangling.json', $ref:'#/$defs/gone' },
  });
  const inspect = ref => readSchemaReferences({$id:identifier,$ref:ref}, location, root, source);
  for (const ref of ['../../outside.json','https://unrelated.test/schema.json','//other.test/x','./bad%2fx.json','other.json?v=1']) {
    await assert.rejects(inspect(ref), /inside FullMeta|Unsupported schema/);
  }
  assert.deepEqual(source.reads, []);
  await assert.rejects(inspect('missing.json'));
  await assert.rejects(inspect('other.json#/title'), /Unresolved schema/);
  await assert.rejects(inspect('conflict.json'), /Duplicate schema/);
  await assert.rejects(inspect('dangling.json'), /gone/);
});

test('a method extension can inspect references relative to each declaring layer', async () => {
  const local = new URL('projects/demo/.applications/sample/sample.schema.json', root);
  const source = memory({
    'applications/sample/catalog.json':{format:'fullmeta-application/1',id:'sample',name:'Sample'},
    'applications/sample/sample.schema.json':{$id:'https://schemas.test/base.json',
      properties:{ application:{const:'sample'}, parent:{ $ref:'./common.json' } }},
    'applications/sample/common.json':{ $id:'https://schemas.test/global/common.json', type:'integer' },
    'projects/demo/.applications/sample/common.json':{ $id:'https://schemas.test/local/common.json', type:'boolean' },
  });
  const draft = { $id:identifier, 'x-fullmeta-extends':'sample', properties:{child:{$ref:'./common.json'}} };
  const rows = await readSchemaReferences(draft, local, root, source);
  assert.deepEqual(rows.map(row => [row.sourcePointer,row.node.type]), [
    ['#/properties/parent','integer'], ['#/properties/child','boolean'],
  ]);
  assert.equal(draft.properties.child.$ref, './common.json');
  const dependency = source.readJson(new URL('applications/sample/common.json', root));
  dependency.$ref = '#/$defs/missing';
  await assert.rejects(readSchemaReferences(draft, local, root, source), /missing.*applications\/sample\/common/);
});
