#!/usr/bin/env node
// Verify every catalog channel logo is a reachable remote image URL (no local
// assets are stored in the repo).
//
// Usage: node scripts/check-live-logos.mjs

import { LIVE_CHANNELS } from "../lib/live-channels.ts";

const CONCURRENCY = 6;
const ATTEMPTS = 3;
const TIMEOUT_MS = 15_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const queue = [...LIVE_CHANNELS];
const failures = [];
let checked = 0;

async function checkOnce(channel) {
  try {
    const res = await fetch(channel.logo, {
      headers: { "user-agent": UA },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const contentType = res.headers.get("content-type") || "";
    const bytes = (await res.arrayBuffer()).byteLength;
    if (!res.ok || !contentType.startsWith("image/") || bytes === 0) {
      return `${channel.id}: HTTP ${res.status} ${contentType || "no content-type"} ${bytes}B`;
    }
    return null;
  } catch (error) {
    return `${channel.id}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

async function check(channel) {
  let failure = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    failure = await checkOnce(channel);
    if (!failure) return null;
    if (attempt < ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
  return failure;
}

await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length) {
      const channel = queue.shift();
      if (!channel) continue;
      const failure = await check(channel);
      checked += 1;
      if (failure) failures.push(failure);
    }
  }),
);

const withLogo = LIVE_CHANNELS.filter((channel) =>
  /^https:\/\/yt3\.(googleusercontent|ggpht)\.com\//.test(channel.logo || ""),
).length;

console.log(
  `Checked ${checked}/${LIVE_CHANNELS.length} remote logos: ${withLogo} catalog URLs valid, ${checked - failures.length} reachable images, ${failures.length} failed.`,
);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
}
