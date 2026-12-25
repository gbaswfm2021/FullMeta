/** Link browser modules before publishing sibling JSX outputs. No bundle is served. */
import { access, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parseFrontendModule } from './frontend-source-parser.mjs';
import { combineWidgetCatalogs, assertWidgetModuleExports } from '@fullmeta/module/shared/catalog.js';

const ignored = new Set(['node_modules', 'vendor', 'target', 'backup', 'dist', '.git', '.build', '.runtime', '.scratch', '.runtime-build']);
const exists = async file => { try { await access(file); return true; } catch { return false; } };
async function modules(directory) {
  if (!await exists(directory)) return [];
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name) || entry.isSymbolicLink()) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await modules(file));
    else if (/\.(?:js|mjs|jsx)$/.test(entry.name)) result.push(file);
  }
  return result;
}

/** Check dynamic catalog interfaces against the same pending modules the browser will receive. */
export async function checkFrontendWidgetCatalogs({ root, outputFiles = new Map() }) {
  const platform = path.join(root, 'components/module/generated/widgets.json');
  const catalogFiles = await exists(platform) ? [platform] : [];
  const sources = new Map(await Promise.all(catalogFiles.map(async file => [file,
    { url: pathToFileURL(file), document: JSON.parse(await readFile(file, 'utf8')) }])));
  const cache = new Map();
  async function exported(file, visiting = new Set()) {
    if (cache.has(file)) return cache.get(file);
    if (file.endsWith('.json')) return new Set(['default']);
    if (visiting.has(file)) return new Set();
    visiting.add(file);
    const content = outputFiles.has(file) ? Buffer.from(outputFiles.get(file)).toString('utf8') : await readFile(file, 'utf8');
    const names = new Set(), ast = parseFrontendModule(content);
    const pattern = node => {
      if (!node) return;
      if (node.type === 'Identifier') names.add(node.name);
      else if (node.type === 'ObjectPattern') node.properties.forEach(property => pattern(property.value || property.argument));
      else if (node.type === 'ArrayPattern') node.elements.forEach(pattern);
      else if (node.type === 'RestElement') pattern(node.argument);
      else if (node.type === 'AssignmentPattern') pattern(node.left);
    };
    for (const node of ast.body) {
      if (node.type === 'ExportDefaultDeclaration') names.add('default');
      if (node.type === 'ExportNamedDeclaration') {
        pattern(node.declaration?.id);
        node.declaration?.declarations?.forEach(declaration => pattern(declaration.id));
        node.specifiers.forEach(specifier => names.add(specifier.exported.name || specifier.exported.value));
      }
      if (node.type === 'ExportAllDeclaration' && node.source.value.startsWith('.')) {
        if (node.exported) names.add(node.exported.name || node.exported.value);
        else for (const name of await exported(node.source.value.startsWith('@fullmeta/')?path.join(root,'components',node.source.value.slice(10)):path.resolve(path.dirname(file), node.source.value), visiting))
          if (name !== 'default') names.add(name);
      }
    }
    visiting.delete(file); cache.set(file, names); return names;
  }
  let widgets = 0;
  const rootUrl = pathToFileURL(root + path.sep);
  for (const [file, source] of sources) {
    const combined = combineWidgetCatalogs(file !== platform && sources.has(platform) ? [sources.get(platform), source] : [source], { rootUrl });
    for (const widget of combined.widgets.filter(entry => entry.catalogUrl === source.url.href)) {
      const moduleFile = fileURLToPath(widget.moduleUrl);
      try { assertWidgetModuleExports(widget, await exported(moduleFile)); }
      catch (error) { throw new Error(`${path.relative(root, file).replaceAll('\\', '/')}: ${error.message}`); }
      widgets++;
    }
  }
  return { status: 'passed', catalogs: sources.size, widgets };
}

export async function linkFrontendModules({ root, config, outputFiles = new Map(), sources = [] }) {
  const widgetCatalogs = await checkFrontendWidgetCatalogs({ root, outputFiles });
  const generated = new Map([...outputFiles].filter(([file]) => /\.(?:js|mjs)$/.test(file)));
  const roots = (config.linkRoots || ['js', 'ui']).map(file => path.resolve(root, file));
  const applications = config.applicationUiRoot ? path.resolve(root, config.applicationUiRoot) : null;
  if (applications && await exists(applications)) for (const entry of await readdir(applications, { withFileTypes: true }))
    if (entry.isDirectory() && !entry.isSymbolicLink()) roots.push(path.join(applications, entry.name, 'ui'), path.join(applications, entry.name, 'js'));
  const discovered = (await Promise.all(roots.map(modules))).flat();
  for (const file of config.linkEntryPoints || ['loader.js', 'workspace/js/launcher.js']) {
    const target = path.resolve(root, file); if (await exists(target)) discovered.push(target);
  }
  if (applications && await exists(applications)) for (const entry of await readdir(applications, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    for (const name of ['package.js', 'schema-documents.js']) {
      const file = path.join(applications, entry.name, name); if (await exists(file)) discovered.push(file);
    }
  }
  // Link the exact compiled entry a browser imports, rather than a second JSX instance.
  const compiled = new Map(sources.map(source => [source, source.slice(0, -4) + '.js']));
  const nodeOnly = new Set((config.nodeOnlyModules || ['js/runtime/external-program-registry.js']).map(file => path.resolve(root, file)));
  const nodeBridges = new Set((config.nodeBridgeModules || ['js/document/state.js', 'js/schema/reader.js',
    'core-rust/js/api.js', 'model-rust/js/api.js']).map(file => path.resolve(root, file)));
  const entries = [...new Set([...discovered.map(file => compiled.get(file) || file), ...generated.keys()])].filter(file => !nodeOnly.has(file)&&!/[.]test[.][cm]?jsx?$/.test(file)).sort();
  const contents = entries.map((file, index) => `import * as module${index} from ${JSON.stringify(file)}; export { module${index} };`).join('\n');
  const base = await exists(path.join(root,'module.module')) ? root : path.dirname(root);
  const linked = await build({ stdin: { contents, resolveDir: root, sourcefile: 'fullmeta-module-graph.mjs' },
    absWorkingDir: root, outfile: path.join(root, '.scratch', 'frontend-link-check.js'), bundle: true, write: false,
    format: 'esm', platform: 'browser', target: config.target || 'es2022', logLevel: 'silent', metafile: true,
    plugins: [{ name: 'fullmeta-compiled-siblings', setup(builder) {
      // The existing schema/WASM adapters have guarded Node branches. They are
      // linked as external builtins; no browser-only dependency is hidden here.
      builder.onResolve({ filter: /^node:/ }, args => {
        if (args.kind === 'dynamic-import' && nodeBridges.has(args.importer)) return { path: args.path, external: true };
        return { errors: [{ text: `Browser module ${args.importer} cannot import Node builtin ${args.path}. Keep Node adapters separate or declare a reviewed guarded bridge.` }] };
      });
      builder.onResolve({ filter: /.*/ }, async args => {
        if(args.path.startsWith('@fullmeta/') && args.path.slice(10).includes('/')){
          const file=path.resolve(root,'components',args.path.slice(10));
          return generated.has(file)?{path:file,namespace:'fullmeta-generated'}:{path:file};
        }
        if(/^@fullmeta\/[A-Za-z0-9_-]+$/.test(args.path)){
          const name=args.path.split('/')[1];
          const doc=JSON.parse(await readFile(path.join(base,name+(await exists(path.join(base,name+'.module'))?'.module':'.method')),'utf8'));
          const entry=doc['x-fullmeta-exports']?.default;
          if(typeof entry!=='string'||! /^(?:[\w-]+\/)*[\w.-]+\.js$/.test(entry))throw Error('Invalid module entry');
          return {path:path.join(root,'components',name,entry)};
        }
        if (!args.path.startsWith('.') && !path.isAbsolute(args.path)) return;
        const pathname = args.path.split(/[?#]/, 1)[0];
        const local=pathname.startsWith('/components/');
        const file = local ? path.join(base,pathname.slice(1)) : path.resolve(args.resolveDir || root, pathname);
        if (generated.has(file)) return { path: file, namespace: 'fullmeta-generated' };
        if (local || pathname !== args.path) return { path: file };
      });
      builder.onLoad({ filter: /.*/, namespace: 'fullmeta-generated' }, args => ({
        contents: Buffer.from(generated.get(args.path)).toString('utf8'), loader: 'js', resolveDir: path.dirname(args.path),
      }));
    } }] });
  return { status: 'passed', entries: entries.length, modules: Object.keys(linked.metafile.inputs).length, widgetCatalogs,
    note: 'All discovered module graphs linked in memory; no validation bundle is published.' };
}
