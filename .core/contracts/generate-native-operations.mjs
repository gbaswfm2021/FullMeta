/** Derive browser metadata, schemas and declarations from exact authoritative JSON bytes. */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const nativeOperationOutputs = Object.freeze(['components/core/runtime/native-operations.generated.js', 'components/module/runtime/native-operations.d.ts', 'components/core/contracts/native-operation-tools.generated.schema.json']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const literal = value => JSON.stringify(value);
function typeFor(schema) {
  if (schema === false) return 'never'; if (schema === true || !object(schema)) return 'NativeJson';
  if (schema.$ref) { const match = /^#\/\$defs\/([^/]+)$/.exec(schema.$ref); if (!match) throw new Error(`Unsupported nonlocal native type reference ${schema.$ref}.`); return `NativeOperationDefinitions[${literal(match[1].replace(/~1/g, '/').replace(/~0/g, '~'))}]`; }
  if (Object.hasOwn(schema, 'const')) return literal(schema.const);
  if (schema.enum) return schema.enum.map(literal).join(' | ') || 'never';
  const alternatives = schema.oneOf || schema.anyOf;
  if (alternatives) return `(${alternatives.map(typeFor).join(' | ')})`;
  const own = { ...schema }; delete own.allOf;
  if (schema.allOf) return `(${[...schema.allOf.map(typeFor), typeFor(own)].join(' & ')})`;
  if (Array.isArray(schema.type)) return schema.type.map(type => typeFor({ ...schema, type })).join(' | ');
  if (schema.type === 'null') return 'null'; if (schema.type === 'boolean') return 'boolean'; if (['number', 'integer'].includes(schema.type)) return 'number'; if (schema.type === 'string') return 'string';
  if (schema.type === 'array') return `Array<${typeFor(schema.items || true)}>`;
  if (schema.type === 'object' || schema.properties) { const properties = Object.entries(schema.properties || {}).map(([key, value]) => `${literal(key)}${schema.required?.includes(key) ? '' : '?'}: ${typeFor(value)};`), own = `{ ${properties.join(' ')} }`; return schema.additionalProperties === false ? own : `(${own} & { [key: string]: ${object(schema.additionalProperties) ? typeFor(schema.additionalProperties) : 'NativeJson'} })`; }
  return 'NativeJson';
}
export function compileNativeOperationArtifacts(bytes) {
  const text = Buffer.from(bytes).toString('utf8'), authority = JSON.parse(text);
  if (authority.format !== 'fullmeta-native-operations/1' || !object(authority.operations)) throw new Error('Native operations require the versioned authoritative operation map.');
  const digest = createHash('sha256').update(bytes).digest('hex'), definitions = authority.$defs || {}, schemas = {}, generatedDefs = { ...definitions };
  const checkReferences = node => { if (!node || typeof node !== 'object') return; if (typeof node.$ref === 'string') { const match = /^#\/\$defs\/([^/]+)$/.exec(node.$ref), key = match?.[1]?.replace(/~1/g, '/').replace(/~0/g, '~'); if (!match || !Object.hasOwn(definitions, key)) throw new Error(`Native schema reference ${node.$ref} does not resolve in the authoritative definitions.`); } for (const value of Object.values(node)) if (Array.isArray(value)) value.forEach(checkReferences); else if (value && typeof value === 'object') checkReferences(value); };
  checkReferences(authority);
  for (const [id, descriptor] of Object.entries(authority.operations)) {
    if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(id) || !Number.isInteger(descriptor.version) || descriptor.version < 1 || !descriptor.program || !descriptor.entry || !['json-stdio', 'ndjson-stdio'].includes(descriptor.protocol) || !object(descriptor.inputSchema)) throw new Error(`Invalid native operation descriptor ${id}.`);
    schemas[id] = {};
    for (const [phase, key] of [['input', 'inputSchema'], ['result', 'resultSchema'], ['event', 'eventSchema']]) if (descriptor[key] !== undefined) {
      if (typeof descriptor[key] !== 'boolean' && !object(descriptor[key])) throw new Error(`${id}.${key} must be a JSON Schema.`);
      const schema = descriptor[key];
      schemas[id][phase] = typeof schema === 'boolean' ? schema : { $schema: authority.$schema, ...schema, $defs: { ...definitions, ...schema.$defs } };
      generatedDefs[`${id}.${phase}`] = schema;
    }
    generatedDefs[`${id}.toolInput`] = { type: 'object', properties: { input: descriptor.inputSchema, expectedRevision: { type: 'integer', minimum: 0 } }, required: ['input'], additionalProperties: false };
  }
  const banner = '// Generated from .core/contracts/native-operations.json; do not edit.\n';
  const module = `${banner}export const nativeOperationsDigest = ${literal(digest)};\nexport const nativeOperationsSnapshot = ${JSON.stringify(authority, null, 2)};\nexport const nativeOperationSchemas = ${JSON.stringify(schemas, null, 2)};\n`;
  const map = key => Object.entries(authority.operations).map(([id, value]) => `  ${literal(id)}: ${value[key] === undefined ? 'never' : typeFor(value[key])};`).join('\n');
  const types = `${banner}export type NativeJson = null | boolean | number | string | NativeJson[] | { [key: string]: NativeJson };\nexport type NativeOperationId = ${Object.keys(authority.operations).map(literal).join(' | ') || 'never'};\nexport type NativeOperationDefinitions = {\n${Object.entries(definitions).map(([key, value]) => `  ${literal(key)}: ${typeFor(value)};`).join('\n')}\n};\nexport interface NativeOperationInputMap {\n${map('inputSchema')}\n}\nexport interface NativeOperationResultMap {\n${map('resultSchema')}\n}\nexport interface NativeOperationEventMap {\n${map('eventSchema')}\n}\nexport interface NativeOperationVersionMap {\n${Object.entries(authority.operations).map(([id, value]) => `  ${literal(id)}: ${literal(value.version)};`).join('\n')}\n}\nexport interface NativeOperationBinding<I extends NativeOperationId = NativeOperationId> { id: I; version: NativeOperationVersionMap[I]; digest?: string; }\nexport const nativeOperationsDigest: ${literal(digest)};\n`;
  const schema = { $schema: authority.$schema, $id: 'https://fullmeta.local/contracts/native-operation-tools.generated.schema.json', 'x-fullmeta-schema': '../../method/method.schema.json', title: 'Generated native operation tool inputs', $comment: `Source exact-byte SHA256 ${digest}. Input schemas are descriptors, not executable authorization.`, $defs: generatedDefs };
  return { digest, authority, outputContents: [module, types, JSON.stringify(schema, null, 2) + '\n'] };
}
export async function generateNativeOperationArtifacts({ root = workspace, source = 'components/core/contracts/native-operations.json', optional = false, write = false } = {}) {
  let bytes; try { bytes = await readFile(path.resolve(root, source)); } catch (error) { if (optional && error.code === 'ENOENT') return null; throw error; }
  const compiled = compileNativeOperationArtifacts(bytes), outputs = new Map(nativeOperationOutputs.map((file, index) => [path.resolve(root, file), compiled.outputContents[index]]));
  if (write) for (const [file, content] of outputs) { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, content); }
  return { ...compiled, outputs };
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) { const result = await generateNativeOperationArtifacts({ write: true }); console.log(`Generated native operation declarations/schemas: ${result.digest}`); }
