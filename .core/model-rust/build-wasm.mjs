import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const manifest = resolve(root, "Cargo.toml");
const targetDirectory = process.env.CARGO_TARGET_DIR || resolve(root, ".build/wasm");
const source = resolve(targetDirectory, "wasm32-unknown-unknown/release/fullmeta_model.wasm");
const destination = resolve(root, "wasm/fullmeta-model.wasm");
const cargo = process.env.CARGO || resolve(homedir(), ".cargo/bin", process.platform === "win32" ? "cargo.exe" : "cargo");
const toolchain = process.env.FULLMETA_RUST_TOOLCHAIN;
const options = process.argv.slice(2);
if (options.some((option) => option !== "--build-only")) throw new Error("Unknown model WASM build option.");
const buildOnly = options.includes("--build-only");
const args = [
  ...(toolchain ? [`+${toolchain}`] : []),
  "build",
  "--manifest-path", manifest,
  "--target", "wasm32-unknown-unknown",
  "--release",
  "--offline",
  "--locked",
];

const build = spawnSync(cargo, args, {
  cwd: root,
  env: { ...process.env, CARGO_TARGET_DIR: targetDirectory },
  stdio: "inherit",
});
if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

if (buildOnly) {
  console.log(`Built model WASM candidate ${source}`);
  process.exit(0);
}
mkdirSync(dirname(destination), { recursive: true });
copyFileSync(source, destination);
console.log(`Built ${destination}`);
