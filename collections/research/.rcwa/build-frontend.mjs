/** Build the RCWAn application against the installed FullMeta frontend tools. */
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from '../../.development/node_modules/esbuild/lib/main.js';
import { discoverFrontendSources, assertFrontendOutputOwnership } from '../../.development/frontend/build-frontend.mjs';
import { checkFrontendTypes } from '../../.development/frontend/check-frontend-types.mjs';
import { linkFrontendModules } from '../../.development/frontend/frontend-module-graph.mjs';
import { parseFrontendModule } from '../../.development/frontend/frontend-source-parser.mjs';
import { combineWidgetCatalogs, assertWidgetModuleExports } from '@fullmeta/module/shared/catalog.js';

const rootUrl = new URL('../../', import.meta.url);
const root = fileURLToPath(rootUrl);
const config = {
  sharedSourceRoots: ['applications/rcwa/ui'],
  typecheckRoots: ['applications/rcwa/ui', 'applications/rcwa/js'],
  linkRoots: ['applications/rcwa/ui', 'applications/rcwa/js'],
  linkEntryPoints: ['applications/rcwa/package.js'],
  nodeBridgeModules: [
    'components/core/document/state.js',
    'components/core/schema/reader.js',
    'components/core/core-rust/js/api.js',
    'components/core/model-rust/js/api.js',
  ],
};
const sources = await discoverFrontendSources(root, config);
await assertFrontendOutputOwnership(sources);
const outputFiles = new Map();
for (const source of sources) {
  const output = source.slice(0, -4) + '.js';
  const basename = path.basename(output);
  const compiled = await transform(await readFile(source, 'utf8'), {
    loader: 'jsx', sourcefile: path.basename(source), format: 'esm', target: 'es2022',
    jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment',
    sourcemap: 'external', sourcesContent: true, legalComments: 'inline',
  });
  const map = JSON.parse(compiled.map);
  map.file = basename;
  map.mappings = `;${map.mappings}`;
  const banner = `// Generated from ${path.basename(source)} by scripts/build-frontend.mjs.`;
  outputFiles.set(output, `${banner}\n${compiled.code}\n//# sourceMappingURL=${basename}.map\n`);
  outputFiles.set(`${output}.map`, JSON.stringify(map));
}

const schemaUrl = new URL('./rcwa.schema.json', import.meta.url);
const schema = JSON.parse(await readFile(schemaUrl, 'utf8'));
const catalogSources = await Promise.all(schema['x-fullmeta-ui-graphicsInterfaces'].catalogs.map(async reference => {
  const url = new URL(reference, schemaUrl);
  return { url, document: JSON.parse(await readFile(url, 'utf8')) };
}));
const { widgets } = combineWidgetCatalogs(catalogSources, { rootUrl });
const appUrl = new URL('./', import.meta.url).href;
for (const widget of widgets.filter(entry => entry.catalogUrl.startsWith(appUrl))) {
  const output = outputFiles.get(fileURLToPath(widget.moduleUrl));
  if (!output) throw new Error(`Widget ${widget.id} has no compiled RCWA entry.`);
  const names = parseFrontendModule(output).body.filter(node => node.type === 'ExportNamedDeclaration')
    .flatMap(node => node.specifiers.map(specifier => specifier.exported.name));
  assertWidgetModuleExports(widget, new Set(names));
}
const { checkedFiles } = await checkFrontendTypes({ root, config, outputFiles, sources });
const { modules } = await linkFrontendModules({ root, config, outputFiles, sources });
for (const [file, content] of outputFiles) {
  const previous = await readFile(file, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (previous === content) continue;
  const temp = `${file}.${process.pid}.pending`;
  await writeFile(temp, content);
  await rename(temp, file);
}
console.log(`RCWA frontend ready: ${checkedFiles} checked JSX sources, ${modules} linked modules, catalog bindings verified.`);
