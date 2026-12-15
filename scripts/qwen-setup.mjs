#!/usr/bin/env node
/**
 * One-time setup for the local qwen-reverse image bridge.
 *
 *   npm run qwen:setup
 *
 * Creates .qwen/venv (ignored by git) and installs the pinned package there so
 * the system Python stays clean.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const venv = path.join(root, ".qwen", "venv");
const venvPython = path.join(
  venv,
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
);
const systemPython =
  process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const version = process.env.QWEN_REVERSE_VERSION || "0.1.6";

function run(command, args, label) {
  console.log(`\n> ${label}`);
  const result = spawnSync(command, args, {
    stdio: "inherit",
    cwd: root,
    env: process.env,
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!existsSync(venvPython)) {
  run(systemPython, ["-m", "venv", venv], "Creating .qwen/venv");
}
run(venvPython, ["-m", "pip", "install", "--upgrade", "pip"], "Updating pip");
run(
  venvPython,
  ["-m", "pip", "install", `qwen-reverse==${version}`],
  `Installing qwen-reverse ${version}`,
);
// The bundled FastAPI app registers multipart form routes but the package does
// not declare python-multipart, so importing it fails without this.
run(
  venvPython,
  ["-m", "pip", "install", "python-multipart>=0.0.9"],
  "Installing python-multipart",
);

console.log("\nDone. Start the bridge with: npm run qwen:bridge");
