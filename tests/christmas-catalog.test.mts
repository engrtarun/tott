import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const movies = JSON.parse(
  fs.readFileSync(path.join(root, "data/youtube-movies.json"), "utf8"),
) as Array<Record<string, unknown>>;

const christmas = movies.filter((m) =>
  Array.isArray(m.tags) && (m.tags as string[]).includes("Christmas"),
);

// The strip is curated at 25 titles: 20 Christmas films plus 5 winter/holiday
// themed dubs so the rail is full during the season.
const EXPECTED_CHRISTMAS = 25;

test("Ho Ho Ho! Christmas has exactly 25 titles", () => {
  assert.equal(
    christmas.length,
    EXPECTED_CHRISTMAS,
    `expected ${EXPECTED_CHRISTMAS} Christmas titles, got ${christmas.length}`,
  );
});

test("every Christmas title is a playable 11-char YouTube id", () => {
  for (const movie of christmas) {
    assert.match(String(movie.id), /^[A-Za-z0-9_-]{11}$/, `bad id for ${movie.title}`);
  }
  assert.equal(new Set(christmas.map((m) => m.id)).size, christmas.length, "duplicate Christmas ids");
});

test("every Christmas title is Hindi and 1080P tagged", () => {
  for (const movie of christmas) {
    const tags = movie.tags as string[];
    assert.ok(tags.includes("Hindi Dubbed"), `${movie.title} missing Hindi Dubbed tag`);
    assert.ok(tags.some((t) => t.toLowerCase() === "1080p"), `${movie.title} missing 1080P tag`);
  }
});

test("Christmas posters exist and are real image files", () => {
  for (const movie of christmas) {
    const poster = String(movie.poster || "");
    assert.match(poster, /^\/posters\/(christmas|Korean)\/[\w.-]+\.(jpe?g|png|webp)$/, `${movie.title} poster: ${poster}`);
    const file = path.join(root, "public", poster.replace(/^\//, ""));
    assert.ok(fs.existsSync(file), `missing poster for ${movie.title}: ${poster}`);
    assert.ok(fs.statSync(file).size > 5000, `poster too small for ${movie.title}: ${poster}`);
  }
});

/** Width/height straight from the JPEG SOF marker. */
function jpegSize(file: string): { width: number; height: number } {
  const buf = fs.readFileSync(file);
  for (let i = 0; i < buf.length - 9; i++) {
    if (buf[i] === 0xff && (buf[i + 1] === 0xc0 || buf[i + 1] === 0xc2)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
  }
  return { width: 0, height: 0 };
}

test("Christmas posters are 9:16 vertical artwork", () => {
  for (const movie of christmas) {
    const file = path.join(root, "public", String(movie.poster).replace(/^\//, ""));
    const { width, height } = jpegSize(file);
    assert.equal(width * 16, height * 9, `${movie.title} poster is ${width}x${height}, not 9:16`);
  }
});

test("Christmas entries carry the metadata the detail page renders", () => {
  for (const movie of christmas) {
    assert.ok(String(movie.title).trim().length > 1, `missing title: ${movie.id}`);
    assert.ok(Number(movie.year) >= 1960, `bad year for ${movie.title}`);
    assert.match(String(movie.runtime), /^\d+m$/, `bad runtime for ${movie.title}`);
    assert.ok(String(movie.description).trim().length > 20, `short description for ${movie.title}`);
    assert.ok(["1080P", "1080p"].includes(String(movie.quality)), `bad quality for ${movie.title}`);
  }
});
