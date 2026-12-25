/** Build watcher only; Rust continues serving the visible app on its existing origin. */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildFrontend, frontendFingerprint, frontendRoot } from './build-frontend.mjs';

export async function watchFrontend({ root = frontendRoot, intervalMs = 700, mode = 'development', onBuild = () => {}, signal } = {}) {
  let config = JSON.parse(await readFile(new URL('./frontend.config.json', import.meta.url), 'utf8'));
  const manifestFile = path.resolve(root, config.manifestOutput);
  let stopped = false, building = false, lastAttempt = null, timer;
  const publishWatching = async () => {
    try { const manifest = JSON.parse(await readFile(manifestFile, 'utf8')); manifest.watching = !stopped;
      manifest.watchMode = 'build-reload-replay'; await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n'); }
    catch { /* A compiler failure remains on stdout; no successful revision is fabricated. */ }
  };
  const tick = async () => {
    if (stopped || building) return;
    building = true;
    try {
      config = JSON.parse(await readFile(new URL('./frontend.config.json', import.meta.url), 'utf8'));
      const { revision } = await frontendFingerprint(root, config);
      if (revision === lastAttempt) return;
      lastAttempt = revision;
      try { const result = await buildFrontend({ root, config, mode }); await publishWatching(); await onBuild(result); }
      catch (error) { await publishWatching(); console.error(`Frontend watch: ${error.message}`); await onBuild({ status: 'error', error: error.message }); }
    } finally { building = false; }
  };
  const stop = async () => { stopped = true; clearInterval(timer); await publishWatching(); };
  signal?.addEventListener('abort', () => { void stop(); }, { once: true });
  if (signal?.aborted) stopped = true;
  await tick();
  if (!stopped) timer = setInterval(() => { void tick().catch(error => console.error(error.message)); }, intervalMs);
  return { stop, check: tick };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const watcher = await watchFrontend({ mode: process.argv.includes('--production') ? 'production' : 'development' });
  console.log('Watching frontend sources. Rust host remains at http://127.0.0.1:8765/. Browser watch/replay opt-in uses frontend-build.json; this is full reload, not state-preserving HMR.');
  const stop = async () => { await watcher.stop(); process.exitCode = 0; };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
