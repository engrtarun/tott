import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const movies = JSON.parse(
  fs.readFileSync(path.join(root, "data/youtube-movies.json"), "utf8"),
) as Array<Record<string, unknown>>;

const boldAnimated = movies.filter(
  (m) => Array.isArray(m.tags) && (m.tags as string[]).includes("Bold Animated"),
);

const EXPECTED = 20;
const isVideoId = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{11}$/.test(v);

test("Bold Animated Movies has exactly 20 Hindi animated films", () => {
  assert.equal(
    boldAnimated.length,
    EXPECTED,
    `expected ${EXPECTED} Bold Animated films, got ${boldAnimated.length}`,
  );
  for (const movie of boldAnimated) {
    const tags = movie.tags as string[];
    assert.ok(tags.includes("Hindi"), `${movie.title} missing Hindi tag`);
    assert.ok(tags.includes("Animated"), `${movie.title} missing Animated tag`);
    assert.equal(movie.quality, "HD", `${movie.title} quality is ${movie.quality}`);
  }
});

test("every Bold Animated film has a playable full movie and a distinct trailer", () => {
  for (const movie of boldAnimated) {
    assert.ok(isVideoId(movie.id), `bad full-movie id for ${movie.title}: ${movie.id}`);
    assert.ok(
      isVideoId(movie.trailerId),
      `bad trailer id for ${movie.title}: ${movie.trailerId}`,
    );
    assert.notEqual(movie.trailerId, movie.id, `${movie.title} uses its full movie as trailer`);
  }
});

test("Bold Animated ids and trailers are unique across the whole catalog", () => {
  const seenMovieIds = new Map<string, string>();
  for (const movie of movies) {
    const id = String(movie.id);
    assert.ok(
      !seenMovieIds.has(id),
      `duplicate catalog movie id ${id} (${movie.title} / ${seenMovieIds.get(id)})`,
    );
    seenMovieIds.set(id, String(movie.title));
  }

  const otherTrailers = new Set<string>();
  for (const movie of movies) {
    if ((movie.tags as string[]).includes("Bold Animated")) continue;
    if (movie.trailerId) otherTrailers.add(String(movie.trailerId));
  }

  const boldMovieIds = new Set(boldAnimated.map((m) => String(m.id)));
  const seenTrailers = new Map<string, string>();
  for (const movie of boldAnimated) {
    const trailer = String(movie.trailerId);
    assert.ok(!seenTrailers.has(trailer), `duplicate Bold Animated trailer ${trailer}`);
    assert.ok(
      !otherTrailers.has(trailer),
      `${movie.title} reuses a trailer owned by another catalog row (${trailer})`,
    );
    assert.ok(
      !boldMovieIds.has(trailer),
      `${movie.title} trailer id equals a Bold Animated movie id (${trailer})`,
    );
    assert.ok(
      !otherTrailers.has(String(movie.id)),
      `${movie.title} movie id equals another row's trailer id (${movie.id})`,
    );
    seenTrailers.set(trailer, String(movie.title));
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

test("Bold Animated posters exist and are 9:16 artwork", () => {
  for (const movie of boldAnimated) {
    const poster = String(movie.poster || "");
    assert.match(
      poster,
      /^\/posters\/bold-animated\/[\w.-]+\.(jpe?g|png|webp)$/,
      `${movie.title} poster path: ${poster}`,
    );
    const file = path.join(root, "public", poster.replace(/^\//, ""));
    assert.ok(fs.existsSync(file), `missing poster for ${movie.title}: ${poster}`);
    assert.ok(fs.statSync(file).size > 5000, `poster too small for ${movie.title}: ${poster}`);
    const { width, height } = jpegSize(file);
    assert.equal(width * 16, height * 9, `${movie.title} poster is ${width}x${height}, not 9:16`);
  }
});

test("Bold Animated entries carry the metadata the detail page renders", () => {
  for (const movie of boldAnimated) {
    assert.ok(String(movie.title).trim().length > 1, `missing title: ${movie.id}`);
    assert.ok(Number(movie.year) >= 1940, `bad year for ${movie.title}`);
    assert.match(String(movie.runtime), /^\d+m$/, `bad runtime for ${movie.title}`);
    assert.ok(String(movie.description).trim().length > 20, `short description for ${movie.title}`);
    assert.ok(String(movie.genre).trim().length > 1, `missing genre for ${movie.title}`);
    assert.ok(String(movie.tagline).trim().length > 1, `missing tagline for ${movie.title}`);
    assert.ok(String(movie.studio).trim().length > 1, `missing studio for ${movie.title}`);
  }
});
