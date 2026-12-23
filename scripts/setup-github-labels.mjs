#!/usr/bin/env node
// Idempotent GitHub label setup for any repository.
// Usage: REPO=owner/name node scripts/setup-github-labels.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const run = promisify(execFile);
const REPO = process.env.REPO || "engrtarun/tott";
const labels = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "labels.json"), "utf8"));
async function gh(args, jsonBody) {
  const opts = { maxBuffer: 8 * 1024 * 1024 };
  if (jsonBody !== undefined) opts.input = JSON.stringify(jsonBody);
  const { stdout } = await run("gh", ["api", ...args, "-H", "Content-Type: application/json"], opts);
  return stdout.trim();
}
const existing = new Set();
for (let page = 1; ; page++) {
  const batch = JSON.parse(await gh(["repos/" + REPO + "/labels?per_page=100&page=" + page]));
  batch.forEach(l => existing.add(l.name.toLowerCase()));
  if (batch.length < 100) break;
}
let created = 0;
for (const l of labels) {
  if (existing.has(l.name.toLowerCase())) continue;
  await gh(["--method", "POST", "repos/" + REPO + "/labels", "-f", "name=" + l.name, "-f", "color=" + l.color, "-f", "description=" + l.description]);
  created++;
}
console.log(JSON.stringify({ repo: REPO, labelsInTaxonomy: labels.length, created }));
