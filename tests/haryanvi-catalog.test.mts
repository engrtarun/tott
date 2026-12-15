import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const movies = JSON.parse(
  fs.readFileSync(path.join(root, "data/youtube-movies.json"), "utf8"),
) as Array<Record<string, unknown>>;

const haryanvi = movies.filter((m) =>
  Array.isArray(m.tags) && (m.tags as string[]).includes("Haryanvi"),
);

const isVideoId = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{11}$/.test(v);

// 95 is the verified ceiling for the brief: official Rajlaxmi/Sonotek channels
// hold no more films that have both a single complete full upload and a real
// trailer. The remaining candidates either only exist as Part-1/2/3 uploads or
// have no official trailer at all, so they are deliberately left out instead of
// being padded with unverifiable rows.
const EXPECTED_HARYANVI = 95;

test("Apna Haryana has exactly 95 verified films", () => {
  assert.equal(
    haryanvi.length,
    EXPECTED_HARYANVI,
    `expected ${EXPECTED_HARYANVI} Haryanvi films, got ${haryanvi.length}`,
  );
});

test("Dhakad Chora is the first Haryanvi film with its Sonotek promo", () => {
  const first = haryanvi[0];
  assert.equal(first.id, "oclQpYNsa-o");
  assert.equal(first.trailerId, "dRKmwfj8Umk");
  assert.match(String(first.title), /dhakad chora/i);
});

test("every Haryanvi film has a playable full movie and a trailer", () => {
  for (const movie of haryanvi) {
    assert.ok(isVideoId(movie.id), `bad full-movie id: ${movie.id}`);
    assert.ok(isVideoId(movie.trailerId), `bad trailer id for ${movie.title}: ${movie.trailerId}`);
    assert.notEqual(movie.trailerId, movie.id, `${movie.title} uses the full movie as its trailer`);
  }
});

test("Haryanvi full movies and trailers are unique across the catalog", () => {
  const seenFull = new Map<string, string>();
  for (const movie of movies) {
    const id = movie.id as string;
    assert.ok(!seenFull.has(id), `duplicate movie id ${id} (${movie.title} / ${seenFull.get(id)})`);
    seenFull.set(id, String(movie.title));
  }

  // Trailers owned by the pre-existing catalog (a legacy pair of Hollywood rows
  // shares one trailer, so only the Haryanvi rows are held to strict uniqueness).
  const otherTrailers = new Set<string>();
  for (const movie of movies) {
    if ((movie.tags as string[]).includes("Haryanvi")) continue;
    if (movie.trailerId) otherTrailers.add(movie.trailerId as string);
  }

  const seenTrailer = new Map<string, string>();
  for (const movie of haryanvi) {
    const trailer = movie.trailerId as string;
    assert.ok(!seenTrailer.has(trailer), `duplicate Haryanvi trailer ${trailer} (${movie.title})`);
    assert.ok(
      !otherTrailers.has(trailer),
      `${movie.title} reuses a trailer already owned by another catalog row (${trailer})`,
    );
    seenTrailer.set(trailer, String(movie.title));
  }
});

test("Haryanvi posters exist and are real image files", () => {
  for (const movie of haryanvi) {
    const poster = movie.poster as string;
    // A generated 2:3 poster (public/artwork/posters/<id>.jpg) is just as valid
    // as a hand-uploaded one under /posters/Haryanvi.
    const generated = /^\/artwork\/posters\/[\w.-]+\.(jpe?g|png|webp)$/.test(poster || "");
    assert.ok(
      generated || poster?.startsWith("/posters/Haryanvi/"),
      `${movie.title} poster path: ${poster}`,
    );
    const file = path.join(root, "public", poster.replace(/^\//, ""));
    assert.ok(fs.existsSync(file), `missing poster file for ${movie.title}: ${poster}`);
    assert.ok(fs.statSync(file).size > 5000, `poster too small for ${movie.title}: ${poster}`);
  }
});

test("Haryanvi entries carry the metadata the detail page renders", () => {
  for (const movie of haryanvi) {
    assert.ok(String(movie.title).trim().length > 1, `missing title: ${movie.id}`);
    assert.ok(Number(movie.year) >= 1990, `bad year for ${movie.title}`);
    assert.match(String(movie.runtime), /^\d+m$/, `bad runtime for ${movie.title}`);
    assert.ok(String(movie.description).trim().length > 20, `short description for ${movie.title}`);
    assert.ok(String(movie.stars).trim().length > 2, `missing stars for ${movie.title}`);
  }
});
