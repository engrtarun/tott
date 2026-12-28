#!/usr/bin/env node
/**
 * Generate hero backdrops through the local qwen-reverse bridge.
 *
 *   npm run qwen:artwork -- --limit 3
 *   npm run qwen:artwork -- --ids love-and-war-movie,avengers-doomsday-movie
 *   npm run qwen:artwork -- --force --limit 1
 *
 * Images land in public/artwork/hero/<id>.<ext> and the hero document gets a
 * poster path. Start the bridge first with `npm run qwen:bridge`.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HERO_FILE = path.join(root, "data", "runtime", "hero.json");
const OUT_DIR = path.join(root, "public", "artwork", "hero");
const BRIDGE = (process.env.QWEN_IMAGE_URL || "http://127.0.0.1:8090").replace(/\/+$/, "");
const TOKEN = (process.env.QWEN_IMAGE_TOKEN || "").trim();

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const LIMIT = Math.max(1, Number(value("--limit", "3")) || 3);
const RATIO = value("--ratio", "16:9");
const ONLY = value("--ids", "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);
const FORCE = flag("--force");
const DRY = flag("--dry-run");

// qwen-reverse only understands 1:1 / 4:3 / 3:4 / 16:9 / 9:16.
const SIZE =
  RATIO === "2:3" || RATIO === "3:4"
    ? "768x1024"
    : RATIO === "1:1"
      ? "1024x1024"
      : "1792x1024";
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function promptFor(item) {
  const year = item.year ? ` (${item.year})` : "";
  const genre = item.genre ? `${item.genre}.` : "";
  return [
    `Cinematic widescreen key art for the film "${item.title}"${year}.`,
    genre,
    "Premium streaming-service backdrop, dramatic cinematic lighting, rich colour, photorealistic, 16:9 composition with the subject slightly off-centre and room for interface text on the left.",
    "No text, no titles, no logos, no watermarks, no borders.",
  ]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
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
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        return {
          width: buffer.readUInt16BE(offset + 7),
          height: buffer.readUInt16BE(offset + 5),
        };
      }
      offset += 2 + length;
    }
  }
  if (
    buffer.length > 30 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP" &&
    buffer.toString("ascii", 12, 16) === "VP8X"
  ) {
    return {
      width: 1 + buffer.readUIntLE(24, 3),
      height: 1 + buffer.readUIntLE(27, 3),
    };
  }
  return { width: 0, height: 0 };
}

async function generate(item) {
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;

  const response = await fetch(`${BRIDGE}/v1/images/generations`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      prompt: promptFor(item),
      n: 1,
      size: SIZE,
      response_format: "url",
    }),
    signal: AbortSignal.timeout(480_000),
  });

  const raw = await response.text();
  if (!response.ok) throw new Error(`Bridge ${response.status}: ${raw.slice(0, 300)}`);
  const body = JSON.parse(raw);
  const first = body?.data?.[0] ?? {};
  if (typeof first.b64_json === "string" && first.b64_json) {
    return {
      url: "",
      buffer: Buffer.from(first.b64_json, "base64"),
      contentType: "image/jpeg",
    };
  }
  const url = first.url;
  if (typeof url !== "string" || !url) throw new Error("Bridge returned no image URL");

  const download = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  if (!download.ok) throw new Error(`Image download failed: HTTP ${download.status}`);
  const contentType = (download.headers.get("content-type") || "image/png")
    .split(";")[0]
    .trim();
  const buffer = Buffer.from(await download.arrayBuffer());
  if (buffer.length === 0) throw new Error("Downloaded an empty image");
  return { url, buffer, contentType };
}

async function main() {
  const doc = JSON.parse(await readFile(HERO_FILE, "utf8"));
  if (!Array.isArray(doc.items)) throw new Error("hero.json has no items[]");

  const targets = doc.items
    .filter((item) => (ONLY.length ? ONLY.includes(item.id) : true))
    .filter((item) => FORCE || !item.poster)
    .slice(0, LIMIT);

  if (targets.length === 0) {
    console.log("Nothing to do: every selected slide already has a poster (use --force).");
    return;
  }

  await mkdir(OUT_DIR, { recursive: true });

  // Save after every image: the bytes are already on disk, so a crash or a
  // killed run must not leave the slide pointing at the old thumbnail.
  const saveDoc = async () => {
    doc.updatedAt = new Date().toISOString();
    await writeFile(HERO_FILE, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  };

  for (const item of targets) {
    console.log(`\n${item.id} — ${item.title}`);
    if (DRY) {
      console.log("  dry run: would generate");
      continue;
    }
    try {
      const { url, buffer, contentType } = await generate(item);
      const ext = EXT[contentType] || "jpg";
      const file = path.join(OUT_DIR, `${item.id}.${ext}`);
      await writeFile(file, buffer);
      const { width, height } = dimensions(buffer);
      item.poster = `/artwork/hero/${item.id}.${ext}`;
      await saveDoc();
      const source = url ? new URL(url).host : "bridge base64";
      console.log(
        `  saved ${path.relative(root, file)} — ${width}x${height}, ` +
          `${Math.round(buffer.length / 1024)} KB (source ${source})`,
      );
    } catch (error) {
      // One bad slide should not stop a batch.
      console.error(`  failed: ${error.message}`);
      console.error("  Is the bridge running? npm run qwen:bridge");
    }
    await sleep(2500);
  }

  if (!DRY) {
    await saveDoc();
    console.log(`\nUpdated ${path.relative(root, HERO_FILE)}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
