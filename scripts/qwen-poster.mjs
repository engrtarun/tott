#!/usr/bin/env node
/**
 * Turns 16:9 YouTube thumbnails into real 2:3 card posters or 9:16 artwork.
 *
 *   npm run ai:serve                                   # once, in another shell
 *   npm run ai:poster -- --ids jay1pk4JuWE
 *   npm run ai:poster -- --limit 5 --style preserve
 *   npm run ai:poster -- --limit 5 --ratio 9:16        # two passes, vertical
 *   npm run ai:poster -- --limit 5 --via bridge        # legacy qwen path
 *
 * The thumbnail is sent as a reference image, so the model only extends the top
 * and bottom canvas. Actors, costumes, title lettering and the studio logo stay
 * as they are — no crop, no letterbox, no blur bars.
 *
 * Generator, in order:
 *   1. Workers AI (npm run ai:serve) — FLUX.2 [klein], no captcha, free tier.
 *   2. The qwen-reverse bridge, only when explicitly asked or when the AI
 *      service is not running and QWEN_IMAGE_URL is configured.
 *
 * Both refuse to invent a poster: a reference-image request without a capable
 * provider fails loudly instead of quietly generating something else.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = path.join(root, "data", "youtube-movies.json");
const OUT_DIR = path.join(root, "public", "artwork", "posters");
const AI_URL = (process.env.WORKERS_AI_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
const BRIDGE = (process.env.QWEN_IMAGE_URL || "http://127.0.0.1:8090").replace(/\/+$/, "");
const TOKEN = (process.env.QWEN_IMAGE_TOKEN || "").trim();

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const ONLY = value("--ids", "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);
const LIMIT = Math.max(1, Number(value("--limit", "1")) || 1);
const FORCE = flag("--force");
const DRY = flag("--dry-run");
const STYLE = value("--style", "clean");
const VIA = value("--via", "auto");
const RATIO = (() => {
  const raw = value("--ratio", "2:3");
  return ["2:3", "3:4", "9:16", "16:9", "1:1"].includes(raw) ? raw : "2:3";
})();
const SIZES = {
  "2:3": [1024, 1536],
  "3:4": [1152, 1536],
  "9:16": [864, 1536],
  "16:9": [1536, 864],
  "1:1": [1024, 1024],
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function promptFor(item, style, ratio = "2:3") {
  const year = item.year ? ` (${item.year})` : "";
  const shape = ratio === "9:16" ? "9:16 vertical" : ratio === "3:4" ? "3:4 vertical" : "2:3 vertical";
  const shared =
    "No crop, no letterbox, no blurred bars, no black bars, no border, no watermark, no new text, no numbers, no extra people or limbs.";

  if (style === "preserve") {
    return [
      `Extend this exact thumbnail of "${item.title}"${year} into a ${shape} poster by outpainting only the top and bottom background.`,
      "Keep every original element exactly as it is: studio logo, presenter line, title lettering, badges, cast, faces, poses and clothes, with the same spelling and position.",
      "Continue the scene naturally with matching sky, trees, ground or set so the poster is full-bleed and seamless.",
      shared,
    ].join(" ");
  }

  if (style === "standard") {
    return [
      `Extend this exact thumbnail of "${item.title}"${year} into a ${shape} movie poster.`,
      "Outpaint only the top and bottom background naturally — sky, ground, bokeh or cinematic set — so the frame is full-bleed.",
      "Keep the original actors, faces, poses, clothes, title lettering, studio logo and every text element exactly as they are, in the same position.",
      "Seamless continuation, matching grain and lighting, no visible seam.",
      "No crop, no letterbox, no blurred bars, no black bars, no border, no watermark, no extra text, no spelling changes.",
    ].join(" ");
  }

  // "clean": deliberately drops the tiny presenter strip / view counter.
  // Asking the model to reproduce those is what makes it misspell them.
  return [
    `Extend this exact thumbnail of "${item.title}"${year} into a ${shape} poster by outpainting only the top and bottom background.`,
    "Keep the movie title lettering and the studio logo exactly as they are, in the same place, with the same spelling.",
    "Keep the cast, faces, poses and clothes unchanged.",
    "Continue the scene naturally with matching sky, trees, ground or set so the poster is full-bleed.",
    "Do not reproduce small presenter name strips, view counters or badges; leave that space as clean background.",
    shared,
  ].join(" ");
}

const asDataUrl = ({ buffer, contentType }) =>
  `data:${contentType};base64,${buffer.toString("base64")}`;

const YOUTUBE_ID = /^[\w-]{11}$/;

/** A slide that already points at a generated poster must not be redone. */
function isGenerated(poster) {
  return /^\/api\/artwork\/posters\//.test(poster || "") || /^\/artwork\/posters\//.test(poster || "");
}

async function referenceFor(videoId) {
  for (const size of ["maxresdefault", "hqdefault"]) {
    const url = `https://i.ytimg.com/vi/${videoId}/${size}.jpg`;
    try {
      const response = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(15_000) });
      if (response.ok) return url;
    } catch {
      // try the next size
    }
  }
  return "";
}

async function aiAvailable() {
  try {
    const response = await fetch(`${AI_URL}/health`, { signal: AbortSignal.timeout(3_000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function generateViaAi(prompt, reference, ratio = "2:3") {
  const [width, height] = SIZES[ratio] || SIZES["2:3"];
  const response = await fetch(`${AI_URL}/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, image: reference, width, height }),
    signal: AbortSignal.timeout(480_000),
  });
  if (!response.ok) {
    const text = await response.text();
    const error = new Error(`Workers AI ${response.status}: ${text.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }
  return {
    buffer: Buffer.from(await response.arrayBuffer()),
    contentType: (response.headers.get("content-type") || "image/jpeg").split(";")[0],
  };
}

const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

async function generateViaBridge(prompt, reference, ratio = "2:3") {
  const [width, height] = SIZES[ratio] || SIZES["2:3"];
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;

  const response = await fetch(`${BRIDGE}/v1/images/generations`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      prompt,
      image: reference,
      n: 1,
      size: `${width}x${height}`,
      aspect_ratio: ratio,
      response_format: "url",
    }),
    signal: AbortSignal.timeout(480_000),
  });

  const raw = await response.text();
  if (!response.ok) {
    const error = new Error(`Bridge ${response.status}: ${raw.slice(0, 300)}`);
    error.status = response.status;
    throw error;
  }

  const body = JSON.parse(raw);
  const first = body?.data?.[0] ?? {};
  if (typeof first.b64_json === "string" && first.b64_json) {
    return { buffer: Buffer.from(first.b64_json, "base64"), contentType: "image/jpeg" };
  }
  if (typeof first.url === "string" && first.url) {
    const download = await fetch(first.url, { signal: AbortSignal.timeout(120_000) });
    if (!download.ok) throw new Error(`Image download failed: HTTP ${download.status}`);
    const contentType = (download.headers.get("content-type") || "image/jpeg").split(";")[0];
    return { buffer: Buffer.from(await download.arrayBuffer()), contentType };
  }
  throw new Error("Bridge returned no image");
}

function dimensions(buffer) {
  if (buffer.length > 24 && buffer[0] === 0x89 && buffer[1] === 0x50) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer.length > 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buffer[offset + 1];
      const length = buffer.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
      }
      offset += 2 + length;
    }
  }
  return { width: 0, height: 0 };
}

async function main() {
  const catalog = JSON.parse(await readFile(CATALOG, "utf8"));
  const movies = Array.isArray(catalog) ? catalog : catalog.movies || catalog.items || [];
  if (!Array.isArray(movies) || movies.length === 0) throw new Error("catalog has no entries");

  const targets = movies
    .filter((movie) => (ONLY.length ? ONLY.includes(movie.id) : true))
    .filter((movie) => (FORCE ? true : !isGenerated(movie.poster)))
    .filter((movie) => YOUTUBE_ID.test(movie.id))
    .slice(0, ONLY.length ? ONLY.length : LIMIT);

  if (targets.length === 0) {
    console.log("Nothing to do: no YouTube-id entries matched (use --force or --ids).");
    return;
  }

  const useAi = VIA !== "bridge" && (await aiAvailable());
  if (VIA === "ai" && !useAi) {
    throw new Error(`Workers AI service is not answering on ${AI_URL} — start it with npm run ai:serve`);
  }
  const generate = useAi ? generateViaAi : generateViaBridge;
  /**
   * 9:16 runs two passes (16:9 -> 3:4 -> 9:16), matching the app. The 3:4
   * intermediate goes back in as a data URL and is never written to disk.
   */
  const renderPoster = async (movie, reference) => {
    if (RATIO !== "9:16") return generate(promptFor(movie, STYLE, RATIO), reference, RATIO);
    const middle = await generate(promptFor(movie, STYLE, "3:4"), reference, "3:4");
    return generate(promptFor(movie, STYLE, "9:16"), asDataUrl(middle), "9:16");
  };
  console.log(
    useAi
      ? `generator: Workers AI FLUX.2 (${AI_URL}), style: ${STYLE}, ratio: ${RATIO}${RATIO === "9:16" ? " (two passes)" : ""}`
      : `generator: Qwen bridge (${BRIDGE}), style: ${STYLE}, ratio: ${RATIO}${RATIO === "9:16" ? " (two passes)" : ""}`,
  );

  await mkdir(OUT_DIR, { recursive: true });
  const saveCatalog = async () => {
    await writeFile(CATALOG, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
  };

  let done = 0;
  for (const movie of targets) {
    console.log(`\n${movie.id} — ${movie.title}`);
    const reference = await referenceFor(movie.id);
    if (!reference) {
      console.log("  skipped: no YouTube thumbnail");
      continue;
    }
    console.log(`  reference: ${reference}`);
    if (DRY) {
      console.log(`  dry run: would outpaint to ${RATIO}${RATIO === "9:16" ? " via 3:4" : ""}`);
      continue;
    }

    let lastError = null;
    for (const delay of [0, 20, 45]) {
      if (delay) await sleep(delay);
      try {
        const { buffer, contentType } = await renderPoster(movie, reference);
        if (buffer.length === 0) throw new Error("empty image");
        const ext = EXT[contentType] || "jpg";
        const file = path.join(OUT_DIR, `${movie.id}.${ext}`);
        await writeFile(file, buffer);
        const { width, height } = dimensions(buffer);
        movie.poster = `/artwork/posters/${movie.id}.${ext}`;
        await saveCatalog();
        done += 1;
        console.log(
          `  saved ${path.relative(root, file)} — ${width}x${height}, ` +
            `${Math.round(buffer.length / 1024)} KB`,
        );
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        const retryable = !error.status || error.status >= 500 || [402, 408, 429].includes(error.status);
        if (!retryable) break;
        console.log(`  retrying after: ${error.message}`);
      }
    }
    if (lastError) {
      console.error(`  failed: ${lastError.message}`);
      if (lastError.status === 400 && !useAi) {
        console.error("  The bridge refused image input — set QWEN_TOKEN and restart the bridge.");
      }
    }
    await sleep(2500);
  }

  if (!DRY) {
    await saveCatalog();
    console.log(`\nDone: ${done}/${targets.length} posters. Updated ${path.relative(root, CATALOG)}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
