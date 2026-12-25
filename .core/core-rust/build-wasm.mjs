import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const manifest = resolve(root, "Cargo.toml");
const targetDirectory = process.env.CARGO_TARGET_DIR || resolve(root, ".build/wasm");
const modelTargetDirectory = process.env.FULLMETA_MODEL_CARGO_TARGET_DIR ||
  (process.env.CARGO_TARGET_DIR ? targetDirectory : resolve(root, "../model-rust/.build/wasm"));
const source = resolve(targetDirectory, "wasm32-unknown-unknown/release/fullmeta_core.wasm");
const destination = resolve(root, "wasm/fullmeta-core.wasm");
const modelScript = resolve(root, "../model-rust/build-wasm.mjs");
const modelSource = resolve(modelTargetDirectory, "wasm32-unknown-unknown/release/fullmeta_model.wasm");
const modelDestination = resolve(root, "../model-rust/wasm/fullmeta-model.wasm");
const cargo = process.env.CARGO || resolve(homedir(), ".cargo/bin", process.platform === "win32" ? "cargo.exe" : "cargo");
const toolchain = process.env.FULLMETA_RUST_TOOLCHAIN;
const args = [
  ...(toolchain ? [`+${toolchain}`] : []),
  "build",
  "--manifest-path", manifest,
  "--target", "wasm32-unknown-unknown",
  "--release",
  "--offline",
  "--locked",
];

// A successful pair must use one unchanged core source tree. Exclude build
// products, which can change during compilation, from the source snapshot.
function coreSourceFingerprint() {
  const hash = createHash("sha256");
  function visit(directory, relative = "") {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!relative && ["target", ".build", "wasm", ".git"].includes(entry.name)) continue;
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) visit(path, name);
      else if (entry.isFile()) { hash.update(name); hash.update("\0"); hash.update(readFileSync(path)); hash.update("\0"); }
    }
  }
  visit(root);
  return hash.digest("hex");
}
const sourceFingerprint = coreSourceFingerprint();
const build = spawnSync(cargo, args, {
  cwd: root,
  env: { ...process.env, CARGO_TARGET_DIR: targetDirectory },
  stdio: "inherit",
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

// Build model against this same core source before publishing either module.
const modelBuild = spawnSync(process.execPath, [modelScript, "--build-only"], {
  cwd: root,
  env: { ...process.env, CARGO_TARGET_DIR: modelTargetDirectory },
  stdio: "inherit",
});
if (modelBuild.error) throw modelBuild.error;
if (modelBuild.status !== 0) process.exit(modelBuild.status ?? 1);
if (coreSourceFingerprint() !== sourceFingerprint) {
  throw new Error("Core source changed while the WASM modules were building; run the build again.");
}
mkdirSync(dirname(destination), { recursive: true });
mkdirSync(dirname(modelDestination), { recursive: true });
copyFileSync(source, destination);
copyFileSync(modelSource, modelDestination);
console.log(`Built ${destination}`);
console.log(`Built ${modelDestination}`);
