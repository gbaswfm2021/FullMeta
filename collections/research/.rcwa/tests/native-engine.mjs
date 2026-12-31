import {fileURLToPath} from 'node:url';

// The release workflow installs the engine beside its runtime libraries.
// A missing binary on a supported target must fail the parity checks.
const names={win32:'rcwa-engine.exe',linux:'rcwa-engine'};
const binary=names[process.platform];
export const nativeEngine=binary?fileURLToPath(new URL('../rcwa-rust/'+binary,import.meta.url)):null;
