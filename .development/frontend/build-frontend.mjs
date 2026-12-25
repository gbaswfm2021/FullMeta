/** Compile JSX beside its source while preserving the Rust host and public URLs. */
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, transform } from 'esbuild';
import { linkFrontendModules } from './frontend-module-graph.mjs';
import { checkFrontendTypes, reactRuntimeTypes } from './check-frontend-types.mjs';
import { generateNativeOperationArtifacts, nativeOperationOutputs } from '../../.core/contracts/generate-native-operations.mjs';
import { checkNativeOperationBindings } from '../../.core/contracts/check-native-operation-bindings.mjs';
import { checkSchemaInterpreters, discoverOwnedSchemas } from '../../.core/schema/schema-interpreters.mjs';

const scriptsDirectory = path.dirname(fileURLToPath(import.meta.url));
export const frontendRoot = path.resolve(scriptsDirectory, '../..');
const defaultConfig = JSON.parse(await readFile(new URL('./frontend.config.json', import.meta.url), 'utf8'));
const ignored = new Set(['node_modules', 'vendor', 'target', 'backup', 'dist', '.git', '.build', '.runtime', '.scratch', '.runtime-build', 'projects', 'runs', 'results', 'fem_runs', 'fem_results']);
const relative = (root, file) => path.relative(root, file).replaceAll('\\', '/');
const exists = async file => { try { await access(file); return true; } catch { return false; } };

function inside(root, file) {
  const value = path.relative(root, path.resolve(root, file));
  if (value === '..' || value.startsWith(`..${path.sep}`) || path.isAbsolute(value)) throw new Error('Frontend paths must stay in the workspace.');
  return path.resolve(root, file);
}

async function files(directory) {
  if (!await exists(directory)) return [];
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name) || entry.isSymbolicLink()) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await files(file));
    else if (entry.isFile()) result.push(file);
  }
  return result.sort();
}

export async function discoverFrontendSources(root = frontendRoot, config = defaultConfig) {
  const roots = (config.sharedSourceRoots || []).map(value => inside(root, value));
  const applications = config.applicationUiRoot ? inside(root, config.applicationUiRoot) : null;
  if (applications && await exists(applications)) {
    for (const entry of await readdir(applications, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.isSymbolicLink()) roots.push(path.join(applications, entry.name, 'ui'));
    }
  }
  const results = await Promise.all(roots.map(files));
  return [...new Set(results.flat().filter(file => file.endsWith('.jsx')))].sort();
}

export async function frontendWatchInputs(root = frontendRoot, config = defaultConfig) {
  const roots = (config.watchRoots || []).map(value => inside(root, value));
  const applications = config.applicationUiRoot ? inside(root, config.applicationUiRoot) : null;
  if (applications && await exists(applications)) {
    for (const entry of await readdir(applications, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        roots.push(path.join(applications, entry.name, 'ui'), path.join(applications, entry.name, 'js'), path.join(applications, entry.name, 'schema'), path.join(applications, entry.name, 'schemas'));
      }
    }
  }
  const results = [...(await Promise.all(roots.map(files))).flat(),...await discoverOwnedSchemas(root)];
  for (const file of config.watchFiles || []) {
    const target = inside(root, file); if (await exists(target)) results.push(target);
  }
  if (applications && await exists(applications)) {
    for (const entry of await readdir(applications, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const descriptor = path.join(applications, entry.name, 'catalog.json');
      if (await exists(descriptor)) results.push(descriptor);
      for (const file of await readdir(path.join(applications, entry.name), { withFileTypes: true })) {
        if (!file.isFile() || file.isSymbolicLink()) continue;
        if (['catalog.json', 'package.js', 'schema-documents.js'].includes(file.name) || file.name.endsWith('.schema.json'))
          results.push(path.join(applications, entry.name, file.name));
      }
    }
  }
  for (const schemaFile of results.filter(file => file.endsWith('.schema.json'))) {
    let schema;
    try { schema = JSON.parse(await readFile(schemaFile, 'utf8')); }
    catch (error) { throw new Error(`${relative(root, schemaFile)}: invalid watched JSON: ${error.message}`); }
    const registry = schema?.['x-fullmeta-runtime']?.operationRegistry;
    if (registry === undefined) continue;
    if (typeof registry !== 'string' || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.json$/.test(registry)) throw new Error(`${schemaFile}: operation registry must be a sibling JSON filename.`);
    results.push(path.join(path.dirname(schemaFile), registry));
  }
  const runtime = inside(root, config.runtimeOutput), manifest = inside(root, config.manifestOutput);
  const jsx = new Set(results.filter(file => file.endsWith('.jsx')));
  const generated = new Set([...jsx].map(file => file.slice(0, -4) + '.js'));
  for (const file of nativeOperationOutputs) generated.add(inside(root, file));
  return [...new Set(results.filter(file => /\.(?:jsx|js|mjs|json|css|html|ts)$/.test(file)
    && file !== runtime && file !== runtime.replace(/\.js$/, '.d.ts') && file !== manifest && !generated.has(file)))].sort();
}

export async function frontendFingerprint(root = frontendRoot, config = defaultConfig) {
  const hash = createHash('sha256');
  const inputs = await frontendWatchInputs(root, config);
  const sourceRevisions = {};
  for (const file of inputs) {
    const content = await readFile(file);
    hash.update(relative(root, file)).update('\0').update(content).update('\0');
    sourceRevisions[relative(root, file)] = createHash('sha256').update(content).digest('hex');
  }
  for (const file of ['frontend.config.json', 'frontend-react-entry.mjs', '../package-lock.json',
    'build-frontend.mjs', 'frontend-watch.mjs', 'frontend-source-parser.mjs', 'frontend-module-graph.mjs', 'check-frontend-types.mjs', '../../.core/contracts/generate-native-operations.mjs', '../../.core/contracts/check-native-operation-bindings.mjs', '../../.core/schema/schema-interpreters.mjs']) {
    hash.update(file).update(await readFile(path.join(scriptsDirectory, file))).update('\0');
  }
  return { revision: hash.digest('hex'), inputs, sourceRevisions };
}

async function writeChanged(file, value) {
  const content = Buffer.isBuffer(value) ? value : Buffer.from(value);
  if (await exists(file) && content.equals(await readFile(file))) return false;
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.frontend-tmp`;
  await writeFile(temporary, content);
  await rename(temporary, file);
  return true;
}

async function previousManifest(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; }
}

export async function assertFrontendOutputOwnership(sources) {
  for (const source of sources) {
    const output = source.slice(0, -4) + '.js';
    if (!await exists(output)) continue;
    const banner = `// Generated from ${path.basename(source)} by scripts/build-frontend.mjs.`;
    if (!(await readFile(output, 'utf8')).startsWith(banner + '\n'))
      throw new Error(`Refusing to overwrite manual JavaScript: ${output}. Move the existing .js source to .jsx explicitly before its first build; edit JSX after that.`);
  }
}

/** Build results are only published after every JSX source compiled successfully. */
export async function buildFrontend({ root = frontendRoot, config = defaultConfig, mode = 'development', quiet = false } = {}) {
  if (!['development', 'production'].includes(mode)) throw new Error('Frontend mode must be development or production.');
  if (config.format !== 'fullmeta-frontend-config/1') throw new Error('Unsupported frontend build configuration.');
  const manifestFile = inside(root, config.manifestOutput), previous = await previousManifest(manifestFile);
  let fingerprint;
  try {
    fingerprint = await frontendFingerprint(root, config);
    for (const file of fingerprint.inputs.filter(file => file.endsWith('.json'))) {
      try { JSON.parse(await readFile(file, 'utf8')); }
      catch (error) { throw new Error(`${relative(root, file)}: invalid watched JSON: ${error.message}`); }
    }
    const sources = await discoverFrontendSources(root, config), outputFiles = new Map();
    await assertFrontendOutputOwnership(sources);
    const nativeOperations = await generateNativeOperationArtifacts({ root, optional: true });
    if (nativeOperations) for (const [file, content] of nativeOperations.outputs) outputFiles.set(file, content);
    const schemaInterpreters=await checkSchemaInterpreters({root,pending:outputFiles});
    const nativeBindings = await checkNativeOperationBindings({ root, inputs: fingerprint.inputs, authority: nativeOperations?.authority, digest: nativeOperations?.digest });
    const runtimeOutput = inside(root, config.runtimeOutput);
    const vendor = await build({ entryPoints: [path.join(scriptsDirectory, 'frontend-react-entry.mjs')],
      absWorkingDir: scriptsDirectory, outfile: runtimeOutput, bundle: true, write: false,
      format: 'esm', platform: 'browser', target: config.target || 'es2022', sourcemap: 'external',
      sourcesContent: true, minify: mode === 'production', legalComments: 'eof',
      define: { 'process.env.NODE_ENV': JSON.stringify(mode) }, logLevel: 'silent',
      plugins: [{ name: 'fullmeta-sync-react-markup', setup(builder) {
        builder.onResolve({ filter: /^fullmeta:react-static$/ }, () => ({ path: path.join(scriptsDirectory,
          `../node_modules/react-dom/cjs/react-dom-server-legacy.browser.${mode === 'production' ? 'production' : 'development'}.js`) }));
      } }] });
    for (const file of vendor.outputFiles) {
      const content = file.path.endsWith('.js') ? `${file.text}\n//# sourceMappingURL=${path.basename(file.path)}.map\n` : file.contents;
      outputFiles.set(file.path, content);
    }
    for (const source of sources) {
      const output = source.slice(0, -4) + '.js';
      const compiled = await transform(await readFile(source, 'utf8'), {
        loader: 'jsx', sourcefile: path.basename(source), format: 'esm', target: config.target || 'es2022',
        jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment',
        sourcemap: 'external', sourcesContent: true, legalComments: 'inline', minify: mode === 'production',
      });
      outputFiles.set(output, `// Generated from ${path.basename(source)} by scripts/build-frontend.mjs.\n${compiled.code}\n//# sourceMappingURL=${path.basename(output)}.map\n`);
      // Account for the generated banner so source-map mappings retain their original line positions.
      const sourceMap = JSON.parse(compiled.map); sourceMap.mappings = `;${sourceMap.mappings}`;
      sourceMap.file = path.basename(output); outputFiles.set(`${output}.map`, JSON.stringify(sourceMap));
    }
    const notices = [];
    for (const name of ['react', 'react-dom', 'scheduler']) {
      const folder = path.join(scriptsDirectory, '../node_modules', name);
      const pkg = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8'));
      notices.push(`${name} ${pkg.version}\n${await readFile(path.join(folder, 'LICENSE'), 'utf8')}`);
    }
    outputFiles.set(runtimeOutput.replace(/\.js$/, '.LICENSE.txt'), notices.join('\n\n'));
    outputFiles.set(runtimeOutput.replace(/\.js$/, '.d.ts'), reactRuntimeTypes);
    const moduleGraph = await linkFrontendModules({ root, config, outputFiles, sources });
    const typecheck = await checkFrontendTypes({ root, config, outputFiles, sources });
    if ((await frontendFingerprint(root, config)).revision !== fingerprint.revision)
      throw new Error('Frontend sources changed during compilation. Retry the build against the settled files.');
    for (const [file, content] of outputFiles) await writeChanged(file, content);
    const packages = JSON.parse(await readFile(path.join(scriptsDirectory, '../package.json'), 'utf8')).devDependencies;
    const revision = createHash('sha256').update(fingerprint.revision).update(mode).digest('hex');
    const changes = [...new Set([...Object.keys(previous?.sourceRevisions || {}), ...Object.keys(fingerprint.sourceRevisions)])]
      .filter(file => previous?.sourceRevisions?.[file] !== fingerprint.sourceRevisions[file]).sort()
      .map(file => ({ path: file, previousRevision: previous?.sourceRevisions?.[file] || null,
        revision: fingerprint.sourceRevisions[file] || null,
        kind: file.endsWith('.schema.json') ? 'schema' : file.endsWith('.d.ts') ? 'contract'
          : file.endsWith('catalog.json') ? 'registration' : /\.(?:css|html)$/.test(file) ? 'presentation' : 'module' }));
    const manifest = { format: 'fullmeta-frontend-build/1', status: 'ready', revision, lastGoodRevision: revision,
      mode, builtAt: new Date().toISOString(), renderer: 'react-jsx', reactVersion: packages.react,
      sources: sources.map(file => relative(root, file)), outputs: [...outputFiles.keys()].map(file => relative(root, file)),
      inputRevision: fingerprint.revision, sourceRevisions: fingerprint.sourceRevisions, changes, watching: false, moduleGraph, typecheck,schemaInterpreters,
      ...(nativeOperations ? { nativeOperations: { format: nativeOperations.authority.format, digest: nativeOperations.digest, operations: Object.keys(nativeOperations.authority.operations), validation: nativeBindings } } : {}) };
    await writeChanged(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
    if (!quiet) console.log(`Frontend ready: ${sources.length} JSX source(s), shared React ${packages.react}, ${mode}, revision ${revision.slice(0, 12)}.`);
    return manifest;
  } catch (error) {
    const message = error.errors?.map(issue => `${issue.location?.file || ''}:${issue.location?.line || ''} ${issue.text}`).join('\n') || error.message;
    const manifest = { format: 'fullmeta-frontend-build/1', status: 'error',
      revision: previous?.lastGoodRevision || previous?.revision || null,
      lastGoodRevision: previous?.lastGoodRevision || (previous?.status === 'ready' ? previous.revision : null),
      inputRevision: fingerprint?.revision || null, sourceRevisions: previous?.sourceRevisions || {},
      attemptedSourceRevisions: fingerprint?.sourceRevisions || {}, mode, failedAt: new Date().toISOString(), error: message, watching: false };
    await writeChanged(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
    error.message = message; throw error;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { await buildFrontend({ mode: process.argv.includes('--production') ? 'production' : 'development' }); }
  catch (error) { console.error(`Frontend build failed; previous assets retained.\n${error.message}`); process.exitCode = 1; }
}
