#!/usr/bin/env node
/**
 * Refreshes the hero carousel with the newest official YouTube trailer for every
 * title in data/hero-trailers.json.
 *
 * For each item it:
 *   1. searches YouTube for the configured query,
 *   2. keeps only uploads from the allow-listed official channels,
 *   3. requires every word in `match` and rejects reaction/review/etc. titles,
 *   4. prefers a real trailer over a teaser,
 *   5. verifies the video allows embedding through YouTube's oEmbed endpoint,
 *   6. writes the picked video id + metadata back to the JSON file.
 *
 * No API key and no dependencies: plain Node 18+ (global fetch).
 *
 * Usage:
 *   node scripts/update-trailers.mjs
 *   node scripts/update-trailers.mjs --dry-run
 *   node scripts/update-trailers.mjs --only mirzapur-movie
 */

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(HERE, "..", "data", "hero-trailers.json");

const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const ONLY_INDEX = args.indexOf("--only");
const ONLY = ONLY_INDEX >= 0 ? args[ONLY_INDEX + 1] : null;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

// Titles containing these words are never a clean official trailer.
const DEFAULT_EXCLUDE = [
  "reaction",
  "reacts",
  "review",
  "breakdown",
  "explained",
  "fan made",
  "fanmade",
  "fan-made",
  "fan edit",
  "parody",
  "spoof",
  "whatsapp",
  "status video",
  "full movie",
  "full film",
  "movie scene",
  "best scene",
  "interview",
  "making of",
  "behind the scenes",
  "mashup",
  "concept trailer",
  "ai trailer",
  "trailer mix",
  "public review",
  "press meet",
  "audio launch",
  "lyrical",
  "jukebox",
  "episode",
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function log(message) {
  console.log(message);
}

async function withRetry(fn, attempts = 2) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(1500 * attempt);
    }
  }
  throw lastError;
}

function extractInitialData(html) {
  const marker = "ytInitialData";
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const objectStart = html.indexOf("{", start);
  if (objectStart < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = objectStart; i < html.length; i += 1) {
    const char = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(objectStart, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function collectVideoRenderers(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (node.videoRenderer) out.push(node.videoRenderer);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const child of value) collectVideoRenderers(child, out);
    } else if (value && typeof value === "object") {
      collectVideoRenderers(value, out);
    }
  }
  return out;
}

async function searchYouTube(query) {
  const url = new URL("https://www.youtube.com/results");
  url.searchParams.set("search_query", query);
  url.searchParams.set("hl", "en");
  url.searchParams.set("gl", "US");
  url.searchParams.set("persist_hl", "1");

  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      // Skip the EU cookie interstitial if the runner resolves to the EU.
      Cookie: "CONSENT=YES+cb; SOCS=CAI",
    },
    signal: AbortSignal.timeout(45000),
  });

  if (!response.ok) throw new Error(`YouTube search failed: ${response.status}`);
  const html = await response.text();
  const data = extractInitialData(html);
  if (!data) throw new Error("YouTube returned a page without ytInitialData");

  const videos = collectVideoRenderers(data).map((video) => ({
    videoId: video.videoId ?? "",
    title: video.title?.runs?.map((run) => run.text).join("") ?? video.title?.simpleText ?? "",
    channel:
      video.ownerText?.runs?.[0]?.text ??
      video.longBylineText?.runs?.[0]?.text ??
      "",
    published: video.publishedTimeText?.simpleText ?? "",
    length: video.lengthText?.simpleText ?? "",
    isUpcoming: Boolean(video.upcomingEventData),
  }));

  // A consent/captcha/empty page has ytInitialData but no results. Retry.
  if (videos.length === 0) throw new Error("YouTube search returned no videos");
  return videos;
}

function normalize(value) {
  return value
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "");
}

function channelRank(channel, allowlist) {
  if (!allowlist || allowlist.length === 0) return 0;
  const normalized = normalize(channel);
  for (let index = 0; index < allowlist.length; index += 1) {
    const allowed = normalize(allowlist[index]);
    // Exact match, or a YouTube collaboration byline such as
    // "Excel Movies and 3 more" / "World Of Ramayana and T-Series".
    // "T - Series Trailer Movie" must NOT pass as "T-Series".
    if (normalized === allowed || normalized.startsWith(`${allowed}and`)) {
      return index;
    }
  }
  return -1;
}

function containsPhrase(title, phrase) {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(title);
}

function hasWord(text, word) {
  return new RegExp(`(^|[^a-z])${word}([^a-z]|$)`, "i").test(text);
}

function isExcluded(title, tokens) {
  const lower = title.toLowerCase();
  return tokens.some((token) => token && lower.includes(token.toLowerCase()));
}

function ageInDays(label) {
  if (!label) return 100000;
  const clean = label.replace(/^streamed\s+/i, "").trim();
  if (/(premiere|scheduled|upcoming|waiting)/i.test(clean)) return null;

  // YouTube uses both long ("4 months ago") and short ("4mo ago") labels.
  const match = clean.match(
    /(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|mos|month|months|y|yr|yrs|year|years)\s+ago/i,
  );
  if (!match) return null;

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const days = {
    s: 1 / 86400,
    sec: 1 / 86400,
    secs: 1 / 86400,
    second: 1 / 86400,
    seconds: 1 / 86400,
    m: 1 / 1440,
    min: 1 / 1440,
    mins: 1 / 1440,
    minute: 1 / 1440,
    minutes: 1 / 1440,
    h: 1 / 24,
    hr: 1 / 24,
    hrs: 1 / 24,
    hour: 1 / 24,
    hours: 1 / 24,
    d: 1,
    day: 1,
    days: 1,
    w: 7,
    wk: 7,
    wks: 7,
    week: 7,
    weeks: 7,
    mo: 30.44,
    mos: 30.44,
    month: 30.44,
    months: 30.44,
    y: 365.25,
    yr: 365.25,
    yrs: 365.25,
    year: 365.25,
    years: 365.25,
  };
  return amount * days[unit];
}

function titleScore(title, config) {
  const lower = title.toLowerCase();
  let score = 0;
  if (lower.includes("official trailer")) score += 100;
  if (hasWord(title, "trailer")) score += 40;
  if (lower.includes("official")) score += 10;
  for (const token of config.prefer ?? []) {
    if (lower.includes(token.toLowerCase())) score += 20;
  }
  const firstMatch = (config.match ?? [])[0];
  if (firstMatch && lower.startsWith(firstMatch.toLowerCase())) score += 5;
  if (lower.includes("teaser")) score -= 5;
  return score;
}

function pad(value, width) {
  return String(value).padEnd(width, " ");
}

// YouTube search returns lengths like "3:33" or "1:04:12".
function durationSeconds(label) {
  const parts = String(label || "")
    .split(":")
    .map((part) => Number(part));
  if (parts.length === 0 || parts.some((part) => !Number.isFinite(part))) return 0;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

async function isEmbeddable(videoId) {
  const url =
    "https://www.youtube.com/oembed?url=" +
    encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`) +
    "&format=json";
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function pickTrailer(item) {
  const config = item.trailer ?? {};
  if (!config.query) throw new Error("missing trailer.query");
  if (!Array.isArray(config.channels) || config.channels.length === 0) {
    throw new Error("missing trailer.channels allow-list");
  }

  const videos = await withRetry(() => searchYouTube(config.query), 2);

  const candidates = videos
    .map((video) => ({
      ...video,
      channelRank: channelRank(video.channel, config.channels),
      ageDays: ageInDays(video.published),
      score: titleScore(video.title, config),
      // e.g. the site is Hindi, so a "Hindi Trailer" must beat an equally
      // official English trailer of the same film.
      preferHits: (config.prefer ?? []).filter((token) =>
        video.title.toLowerCase().includes(token.toLowerCase()),
      ).length,
    }))
    .filter((video) => {
      if (!/^[\w-]{11}$/.test(video.videoId)) return false;
      if (!video.title || !video.channel) return false;
      if (video.channelRank < 0) return false;
      if (video.ageDays === null) return false;
      if (video.isUpcoming) return false;
      if (/live/i.test(video.length)) return false;
      if (!(config.match ?? []).every((phrase) => containsPhrase(video.title, phrase))) {
        return false;
      }
      if (isExcluded(video.title, [...DEFAULT_EXCLUDE, ...(config.exclude ?? [])])) {
        return false;
      }
      return true;
    });

  const trailers = candidates.filter((video) => hasWord(video.title, "trailer"));
  const teasers = candidates.filter((video) => hasWord(video.title, "teaser"));
  const pool = trailers.length > 0 ? trailers : teasers;

  log(`  ${candidates.length} official candidate(s), ${pool.length} trailer/teaser(s)`);
  for (const video of pool.slice(0, 5)) {
    log(
      `    ${video.videoId}  rank=${video.channelRank}  age=${video.ageDays.toFixed(1)}d  ` +
        `score=${video.score}  ${pad(video.channel, 28)} ${video.title.slice(0, 80)}`,
    );
  }

  if (pool.length === 0) {
    for (const video of videos.slice(0, 3)) {
      log(
        `    rejected: ${pad(video.channel, 26)} age=${video.published || "?"} ` +
          `${video.title.slice(0, 80)}`,
      );
    }
    return null;
  }

  pool.sort(
    (a, b) =>
      b.preferHits - a.preferHits ||
      a.channelRank - b.channelRank ||
      a.ageDays - b.ageDays ||
      b.score - a.score,
  );

  for (const video of pool.slice(0, 8)) {
    if (await isEmbeddable(video.videoId)) return video;
    log(`    embed blocked: ${video.videoId}`);
  }
  return null;
}

async function main() {
  const raw = JSON.parse(await readFile(DATA_FILE, "utf8"));
  if (!Array.isArray(raw.items)) throw new Error("hero-trailers.json has no items[]");

  let changed = false;
  let attempted = 0;
  let succeeded = 0;
  let failed = 0;

  for (const item of raw.items) {
    if (ONLY && item.id !== ONLY) continue;
    attempted += 1;
    log(`\n${item.id} — ${item.title}`);

    try {
      const picked = await pickTrailer(item);
      if (!picked) {
        failed += 1;
        log(`  no official trailer found; keeping ${item.trailer.youtubeId || "(none)"}`);
        continue;
      }
      succeeded += 1;

      const previous = item.trailer;
      const next = {
        ...previous,
        youtubeId: picked.videoId,
        title: picked.title,
        channel: picked.channel,
        published: picked.published,
        durationSeconds: durationSeconds(picked.length) || previous.durationSeconds,
        verified: true,
      };
      const changedFields = [
        "youtubeId",
        "title",
        "channel",
        "published",
        "durationSeconds",
      ].filter((key) => next[key] !== previous[key]);

      if (changedFields.length === 0) {
        log(`  already current: ${picked.videoId}`);
      } else {
        log(`  picked: ${picked.videoId} — ${picked.title}`);
        log(`  channel: ${picked.channel} (${picked.published})`);
        item.trailer = next;
        changed = true;
      }
    } catch (error) {
      failed += 1;
      log(`  error: ${error.message}`);
      log(`  keeping ${item.trailer.youtubeId || "(none)"}`);
    }

    await sleep(2000);
  }

  if (changed) {
    raw.updatedAt = new Date().toISOString();
    if (DRY_RUN) {
      log("\nDry run: would update data/hero-trailers.json");
    } else {
      await writeFile(DATA_FILE, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
      log("\nUpdated data/hero-trailers.json");
    }
  } else {
    log("\nNo trailer changes.");
  }

  if (attempted > 0 && succeeded === 0 && ONLY === null) {
    log("\nEvery item failed — refusing to report success.");
    process.exitCode = 1;
  } else if (failed > 0) {
    log(`\n${failed} item(s) kept their previous trailer.`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
