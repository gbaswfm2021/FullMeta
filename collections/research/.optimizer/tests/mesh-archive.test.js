import test from 'node:test';
import assert from 'node:assert/strict';
import {archiveFemGeometry, MAX_MESH_ARCHIVE_BYTES} from '../mesh-archive.js';

const kinds = ['cache', 'gmshLog', 'map', 'mesh', 'msh', 'report', 'source'];
async function makeHarness() {
  const data = new Map(), saved = new Map(), files = {};
  for (const [i, kind] of kinds.entries()) {
    // Include non-UTF-8 bytes to exercise binary-safe preservation.
    const bytes = new Uint8Array([0, 255, i, 128, 10]);
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      value => value.toString(16).padStart(2, '0')).join('');
    const name = 'mesh-' + kind + '.bin';
    files[kind] = {path:'../mesh/' + name, bytes:bytes.length, sha256};
    data.set('projects/example/fem_runs/mesh/' + name, bytes);
  }
  const args = {receipt:{geometry:{geometryHash:'a'.repeat(64),files}},
    runDirectory:'projects/example/fem_runs/study-1',
    prefix:'projects/example/optimizer-geometry-' + 'b'.repeat(32) + '-e1',
    readBytes:async path => data.get(path),
    writeDocument:async (path, value) => { saved.set(path, structuredClone(value)); return {contentHash:'c'.repeat(64)}; },
    readDocument:async path => ({model:structuredClone(saved.get(path)),contentHash:'c'.repeat(64)})};
  return {args, data, saved};
}

test('preserves and rereads every receipt-identified geometry artifact', async () => {
  const {args,saved} = await makeHarness();
  const result = await archiveFemGeometry(args);
  assert.equal(result.files.length, kinds.length);
  for (const entry of result.files) {
    const doc = saved.get(entry.path);
    assert.equal(doc.sha256, args.receipt.geometry.files[entry.kind].sha256);
    assert.deepEqual(Uint8Array.from(atob(doc.data), c => c.charCodeAt(0)), new Uint8Array([0,255,kinds.indexOf(entry.kind),128,10]));
  }
});

test('rejects cache changes, unsafe paths, and oversized artifacts', async () => {
  for (const fault of ['digest','path','oversize','missing']) {
    const {args,data} = await makeHarness();
    if (fault === 'digest') data.set('projects/example/fem_runs/mesh/mesh-cache.bin', new Uint8Array([1,2,3,4,5]));
    if (fault === 'path') args.receipt.geometry.files.cache.path = '../mesh/../outside';
    if (fault === 'oversize') args.receipt.geometry.files.cache.bytes = MAX_MESH_ARCHIVE_BYTES + 1;
    if (fault === 'missing') delete args.receipt.geometry.files.cache;
    await assert.rejects(archiveFemGeometry(args), /mesh|artifact/i);
  }
});

test('prevalidates late metadata failures before creating any documents', async () => {
  const {args,saved} = await makeHarness();
  args.receipt.geometry.files.source.bytes = MAX_MESH_ARCHIVE_BYTES + 1;
  await assert.rejects(archiveFemGeometry(args), /archive limit/);
  assert.equal(saved.size, 0);
});

test('reports a deterministic prefix and partial archive after a late I/O failure', async () => {
  const {args,data,saved} = await makeHarness();
  data.set('projects/example/fem_runs/mesh/mesh-source.bin', new Uint8Array([1,2,3,4,5]));
  await assert.rejects(archiveFemGeometry(args), /optimizer-geometry-.*-e1; 6 file\(s\) were verified/);
  assert.equal(saved.size, 6);
});

test('rejects an archive that does not round-trip through the document service', async () => {
  const {args} = await makeHarness();
  args.readDocument = async () => ({model:{},contentHash:'c'.repeat(64)});
  await assert.rejects(archiveFemGeometry(args), /verified after saving/);
});
