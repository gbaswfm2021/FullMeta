import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stageNativeExecutable } from "../.core/runtime/stage-native-executable.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(scriptPath);
const manifest = resolve(projectRoot, "Cargo.toml");
const targetDirectory = resolve(process.env.FULLMETA_KERNEL_TARGET_DIR || resolve(projectRoot, ".build", "native"));
const cargo = process.env.CARGO || resolve(homedir(), ".cargo", "bin", process.platform === "win32" ? "cargo.exe" : "cargo");
const toolchain = process.env.FULLMETA_RUST_TOOLCHAIN || (process.platform === "win32" ? "stable-x86_64-pc-windows-gnu" : undefined);
const args = [
  ...(toolchain ? [`+${toolchain}`] : []),
  "build",
  "--manifest-path", manifest,
  "--target-dir", targetDirectory,
  "--release",
  "--offline",
  "--locked",
];

const result = spawnSync(cargo, args, {
  cwd: projectRoot,
  env: { ...process.env, CARGO_TARGET_DIR: targetDirectory },
  stdio: "inherit",
  windowsHide: true,
});
if (result.error) throw new Error(`Cargo could not start: ${result.error.message}`);
if (result.status !== 0) process.exit(result.status ?? 1);

const binary = process.platform === "win32" ? "fullmeta-kernel.exe" : "fullmeta-kernel";
const built = resolve(targetDirectory, "release", binary);
if (!process.env.FULLMETA_KERNEL_TARGET_DIR) {
  const runtime = resolve(projectRoot, ".runtime", "native", "release", binary);
  stageNativeExecutable(built, runtime);
  console.log(`Staged ${runtime}`);
} else console.log(`Built ${built}`);
