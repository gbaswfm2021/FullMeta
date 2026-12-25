import {readWithRetry} from './checked-document-write.js';

// Preserve receipt-identified mesh artifacts before another FEM run replaces
// the shared cache. Each file is stored in a separate bounded JSON document.
const KINDS = ['cache', 'gmshLog', 'map', 'mesh', 'msh', 'report', 'source'];
export const MAX_MESH_ARCHIVE_BYTES = 4 * 1024 * 1024;
const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  value => value.toString(16).padStart(2, '0')).join('');
const validWorkspacePath = value => typeof value === 'string' && value.length > 0
  && !/[\\:?#\u0000-\u001f]/.test(value)
  && value.split('/').every(part => part && part !== '.' && part !== '..');

function base64(bytes) {
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(chunks.join(''));
}

function receiptEntries(receipt, runDirectory) {
  if (!validWorkspacePath(runDirectory) || !runDirectory.includes('/')) throw new Error('Invalid FEM run directory.');
  const geometry = receipt?.geometry, files = geometry?.files;
  if (!/^[a-f0-9]{64}$/.test(geometry?.geometryHash || '') || !files || typeof files !== 'object'
    || Array.isArray(files) || Object.keys(files).length !== KINDS.length || KINDS.some(kind => !Object.hasOwn(files, kind))) {
    throw new Error('The FEM receipt does not identify the complete supported mesh artifacts.');
  }
  const parent = runDirectory.slice(0, runDirectory.lastIndexOf('/')), seen = new Set();
  const entries = KINDS.map(kind => {
    const file = files[kind], match = typeof file?.path === 'string'
      ? /^\.\.\/mesh\/([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(file.path) : null;
    const mapped=kind==='mesh'&&file?.path==='mapped-0.mesh';
    if ((!match&&!mapped) || seen.has(file.path) || !Number.isSafeInteger(file.bytes) || file.bytes < 1
      || file.bytes > MAX_MESH_ARCHIVE_BYTES || !/^[a-f0-9]{64}$/.test(file.sha256 || '')) {
      throw new Error('A FEM mesh artifact has an invalid path, size, or digest, or exceeds the archive limit.');
    }
    seen.add(file.path);
    const sourcePath = mapped?runDirectory+'/mapped-0.mesh':parent + '/mesh/' + match[1];
    return {kind,file,sourcePath};
  });
  return {geometry,entries};
}

/** Check the archive index against the exact run receipt and candidate. */
export function checkFemGeometryArchive({archive, receipt, runDirectory, candidateName, expectedPrefix}) {
  const {geometry,entries} = receiptEntries(receipt,runDirectory);
  const match = /^bo-([a-f0-9]{32}-e[1-9][0-9]*(?:-c[1-9][0-9]*)?)\.json$/.exec(candidateName || '');
  if (!match || !validWorkspacePath(expectedPrefix)
    || expectedPrefix.split('/').at(-1) !== 'optimizer-geometry-' + match[1]
    || archive?.format !== 'fullmeta-optimizer-geometry-archive/1'
    || archive.geometryHash !== geometry.geometryHash || !Array.isArray(archive.files)
    || archive.files.length !== KINDS.length) throw new Error('The FEM geometry archive is incomplete.');
  const returned = new Map(), paths = new Set();
  for (const item of archive.files) {
    if (!item || !KINDS.includes(item.kind) || returned.has(item.kind) || !validWorkspacePath(item.path)
      || paths.has(item.path) || !/^[a-f0-9]{64}$/.test(item.documentHash || '')
      || item.path !== expectedPrefix + '-' + item.kind + '.json') {
      throw new Error('The FEM geometry archive index is invalid.');
    }
    returned.set(item.kind,item); paths.add(item.path);
  }
  const folders = new Set(archive.files.map(item => item.path.slice(0,item.path.lastIndexOf('/'))));
  if (folders.size !== 1) throw new Error('The FEM geometry archive paths do not share one task folder.');
  for (const {kind,file,sourcePath} of entries) {
    const item = returned.get(kind);
    if (!item || item.sourcePath !== sourcePath || item.bytes !== file.bytes || item.sha256 !== file.sha256)
      throw new Error('The FEM geometry archive does not match its run receipt.');
  }
  return true;
}

export async function archiveFemGeometry({receipt, runDirectory, prefix, readBytes, writeDocument, readDocument}) {
  if (!validWorkspacePath(prefix)
    || !/^optimizer-geometry-[a-f0-9]{32}-e[1-9][0-9]*(?:-c[1-9][0-9]*)?$/.test(prefix.split('/').at(-1))
    || typeof readBytes !== 'function' || typeof writeDocument !== 'function' || typeof readDocument !== 'function') {
    throw new Error('Invalid FEM geometry archive context.');
  }
  // Validate all receipt entries before creating any archive document.
  const {geometry,entries} = receiptEntries(receipt,runDirectory), archived = [];
  try {
    for (const {kind,file,sourcePath} of entries) {
      const bytes = await readWithRetry(() => readBytes(sourcePath, {maxBytes: MAX_MESH_ARCHIVE_BYTES}));
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== file.bytes || await digest(bytes) !== file.sha256) {
        throw new Error('A FEM mesh artifact changed or does not match its run receipt: ' + kind + '.');
      }
      const path = prefix + '-' + kind + '.json';
      const value = {format:'fullmeta-optimizer-mesh-artifact/1', geometryHash:geometry.geometryHash,
        kind, sourcePath, bytes:file.bytes, sha256:file.sha256, encoding:'base64', data:base64(bytes)};
      const saved = await writeDocument(path, value);
      const stored = await readWithRetry(() => readDocument(path));
      if (!/^[a-f0-9]{64}$/.test(saved?.contentHash || '') || stored?.contentHash !== saved.contentHash
        || !stored.model || Object.keys(value).some(key => stored.model[key] !== value[key])) {
        throw new Error('The FEM mesh archive could not be verified after saving: ' + kind + '.');
      }
      const connectivity=kind==='mesh' ? await digest(new TextEncoder().encode(
        new TextDecoder().decode(bytes).split(/\r?\n/).filter(line=>!line.startsWith('V,')).join('\n')
      )) : undefined;
      archived.push({...(connectivity?{connectivity}:{}),kind, path, documentHash:saved.contentHash, sourcePath, bytes:file.bytes, sha256:file.sha256});
    }
  } catch (error) {
    throw new Error('FEM mesh archive incomplete at ' + prefix + '; ' + archived.length
      + ' file(s) were verified and partial files may remain. ' + error.message, {cause:error});
  }
  return {format:'fullmeta-optimizer-geometry-archive/1', geometryHash:geometry.geometryHash, files:archived};
}
