#!/usr/bin/env node
/**
 * Starts the local qwen-reverse bridge with the venv created by
 * `npm run qwen:setup`.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const python =
  process.env.PYTHON ||
  path.join(root, ".qwen", process.platform === "win32" ? "venv/Scripts/python.exe" : "venv/bin/python");

if (!existsSync(python)) {
  console.error("qwen-reverse is not installed yet.\nRun: npm run qwen:setup");
  process.exit(1);
}

const child = spawn(python, [path.join(root, "scripts", "qwen-bridge.py")], {
  stdio: "inherit",
  env: process.env,
});

child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
