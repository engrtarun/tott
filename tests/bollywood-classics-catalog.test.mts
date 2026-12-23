import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  BOLLYWOOD_CLASSICS,
  BOLLYWOOD_CLASSICS_TAG,
  isBollywoodClassic,
  withBollywoodClassicsTag,
} from "../lib/bollywood-classics.ts";
import { RAIL_TAGS, normalizeRailTags } from "../lib/upcoming-schedule.ts";

const root = path.resolve(import.meta.dirname, "..");
const catalog = JSON.parse(
  fs.readFileSync(path.join(root, "data/youtube-movies.json"), "utf8"),
) as Array<Record<string, unknown>>;
const queue = JSON.parse(
  fs.readFileSync(path.join(root, "data/runtime/upcoming-queue.json"), "utf8"),
) as { items: Array<Record<string, unknown>> };

type Row = { id?: unknown; title?: unknown; year?: unknown; status?: unknown; poster?: unknown; tags?: unknown; language?: unknown };
const rows = [...(queue.items as Row[]), ...(catalog as Row[])];

function findRow(title: string, year: number): Row | undefined {
  return rows.find(
    (row) =>
      String(row.title).trim().toLowerCase() === title.toLowerCase() &&
      Number(row.year) === year,
  );
}

test("Bollywood Classics tag is whitelisted for Next on ToTT queue rows", () => {
  assert.ok((RAIL_TAGS as readonly string[]).includes(BOLLYWOOD_CLASSICS_TAG));
  assert.deepEqual(normalizeRailTags(["bollywood classics"]), [BOLLYWOOD_CLASSICS_TAG]);
});

test("every curated classic exists in the catalog/queue with its exact spelling and year", () => {
  for (const classic of BOLLYWOOD_CLASSICS) {
    const row = findRow(classic.title, classic.year);
    assert.ok(row, `missing classic ${classic.title} (${classic.year}) in catalog/queue`);
    assert.equal(String(row.title).trim(), classic.title, `spelling mismatch for ${classic.title}`);
    assert.equal(Number(row.year), classic.year, `year mismatch for ${classic.title}`);
    assert.ok(String(row.poster || "").trim().length > 0, `missing poster for ${classic.title}`);
    assert.ok(
      isBollywoodClassic({ title: row.title, year: row.year }),
      `${classic.title} (${classic.year}) should match the classics list`,
    );
  }
});

test("curated list has unique title+year pairs and no malformed titles", () => {
  const keys = BOLLYWOOD_CLASSICS.map((entry) => `${entry.title}|${entry.year}`);
  assert.equal(new Set(keys).size, keys.length, "duplicate classic entries");
  for (const entry of BOLLYWOOD_CLASSICS) {
    assert.ok(entry.title.trim() === entry.title && entry.title.length > 1);
    assert.ok(!/[()]/.test(entry.title), `unclean title: ${entry.title}`);
    assert.ok(entry.year >= 1930 && entry.year <= 2009, `${entry.title} year ${entry.year}`);
  }
});

test("withBollywoodClassicsTag tags existing rows without mutating or duplicating", () => {
  const taggedTitles: string[] = [];
  for (const classic of BOLLYWOOD_CLASSICS) {
    const row = findRow(classic.title, classic.year)!;
    const originalTags = Array.isArray(row.tags) ? [...(row.tags as string[])] : [];
    const tagged = withBollywoodClassicsTag({
      id: String(row.id),
      title: String(row.title),
      year: String(row.year),
      tags: originalTags,
    });
    assert.ok(tagged.tags?.includes(BOLLYWOOD_CLASSICS_TAG), `not tagged: ${classic.title}`);
    // Applying twice keeps a single tag.
    const twice = withBollywoodClassicsTag(tagged);
    assert.deepEqual(twice.tags, tagged.tags, `duplicate tag for ${classic.title}`);
    assert.equal(tagged.tags?.filter((tag) => tag === BOLLYWOOD_CLASSICS_TAG).length, 1);
    const before = originalTags.filter((tag) => tag !== BOLLYWOOD_CLASSICS_TAG);
    assert.deepEqual(
      (tagged.tags ?? []).filter((tag) => tag !== BOLLYWOOD_CLASSICS_TAG),
      before,
      `existing tags changed for ${classic.title}`,
    );
    taggedTitles.push(classic.title);
  }
  assert.equal(taggedTitles.length, 11);
});

test("withBollywoodClassicsTag does not mutate the input row", () => {
  const source = { title: "Sholay", year: 1975, tags: ["Hindi"] };
  const tagged = withBollywoodClassicsTag(source);
  assert.deepEqual(source.tags, ["Hindi"]);
  assert.deepEqual(tagged.tags, ["Hindi", BOLLYWOOD_CLASSICS_TAG]);
});

test("non-classic rows are left untouched", () => {
  const untouched = withBollywoodClassicsTag({
    title: "Sangdil Sanam ( )",
    year: "1994",
    tags: ["Hindi"],
  });
  assert.deepEqual(untouched.tags, ["Hindi"]);
  assert.equal(isBollywoodClassic({ title: "Sholay", year: 2006 }), false, "year must match");
  assert.equal(isBollywoodClassic({ title: "Chup Chup Ke", year: 2006 }), false);
  assert.equal(isBollywoodClassic({ title: "", year: 1975 }), false);
  assert.equal(isBollywoodClassic({ title: "Sholay", year: "not-a-year" }), false);
});

test("every classic copy already in the static catalog carries the rail tag", () => {
  const staticClassics = (catalog as Row[]).filter(
    (movie) => Array.isArray(movie.tags) && (movie.tags as string[]).includes(BOLLYWOOD_CLASSICS_TAG),
  );
  assert.deepEqual(
    staticClassics.map((movie) => String(movie.title)),
    ["Hera Pheri"],
  );
});
