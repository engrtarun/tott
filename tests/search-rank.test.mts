import assert from "node:assert/strict";
import test from "node:test";
import { normalize, pickBest, scoreHaystack, tokenize } from "../lib/search-rank.ts";

// --- normalize ---------------------------------------------------------------

test("normalize lowercases, strips punctuation and collapses whitespace", () => {
  assert.equal(normalize("  Hera Pheri!!  "), "hera pheri");
  assert.equal(normalize("Spider-Man: No Way Home"), "spider man no way home");
  assert.equal(normalize(null), "");
  assert.equal(normalize(undefined), "");
});

test("normalize removes diacritics so 'Amélie' matches 'amelie'", () => {
  assert.equal(normalize("Amélie"), "amelie");
});

// --- scoreHaystack ordering ---------------------------------------------------

test("match strength: exact > prefix > word boundary > contains", () => {
  const q = "stree";
  const tokens = tokenize(q);
  const exact = scoreHaystack("stree", q, tokens);
  const prefix = scoreHaystack("stree 2", q, tokens);
  const word = scoreHaystack("the stree returns", q, tokens);
  const contains = scoreHaystack("beststreet", q, tokens);

  assert.equal(exact, 100);
  assert.ok(exact > prefix, "exact beats prefix");
  assert.ok(prefix > word, "prefix beats word boundary");
  assert.ok(word > contains, "word boundary beats contains");
  assert.ok(contains > 0, "contains still matches");
});

test("multi-word queries match regardless of token order", () => {
  const haystack = normalize("Akshay Kumar, Sunil Shetty, Paresh Rawal");
  const forward = scoreHaystack(haystack, normalize("akshay kumar"), tokenize(normalize("akshay kumar")));
  const reversed = scoreHaystack(haystack, normalize("kumar akshay"), tokenize(normalize("kumar akshay")));
  // Both orders must hit; the in-order prefix naturally scores higher.
  assert.ok(forward > 0);
  assert.ok(reversed > 0);
  assert.ok(forward >= reversed);
});

test("half-token matches still surface as weak hits", () => {
  const haystack = normalize("Priyadarshan");
  const partial = scoreHaystack(haystack, normalize("priyadarshan unknown"), tokenize(normalize("priyadarshan unknown")));
  assert.equal(partial, 35);
});

test("no overlap scores zero", () => {
  assert.equal(scoreHaystack(normalize("Hera Pheri"), "xyz", tokenize("xyz")), 0);
  assert.equal(scoreHaystack("", "abc", tokenize("abc")), 0);
});

// --- pickBest weighting -------------------------------------------------------

test("title match outranks the same match inside tags", () => {
  const q = normalize("comedy");
  const tokens = tokenize(q);
  const titleWin = pickBest(q, tokens, [
    { value: "Comedy", field: "title" },
    { value: ["Comedy"], field: "tag" },
  ]);
  const tagWin = pickBest(q, tokens, [{ value: ["Comedy"], field: "tag" }]);

  assert.equal(titleWin.matchedOn, "title");
  assert.equal(titleWin.score, 100);
  assert.equal(tagWin.matchedOn, "tag");
  assert.ok(titleWin.score > tagWin.score);
});

test("cast match is weighted below a title match", () => {
  const q = normalize("akshay kumar");
  const tokens = tokenize(q);
  const cast = pickBest(q, tokens, [
    { value: "Akshay Kumar, Sunil Shetty", field: "stars" },
  ]);
  assert.equal(cast.matchedOn, "stars");
  assert.ok(cast.score > 0);
  assert.ok(cast.score < 100, "cast never outranks an exact title hit");
});

test("no matching field returns zero and defaults to title", () => {
  const q = normalize("zzzz");
  const result = pickBest(q, tokenize(q), [
    { value: "Hera Pheri", field: "title" },
    { value: ["Comedy", "Hindi"], field: "tag" },
  ]);
  assert.equal(result.score, 0);
  assert.equal(result.matchedOn, "title");
});

test("array fields are joined before matching", () => {
  const q = normalize("cult classic");
  const result = pickBest(q, tokenize(q), [{ value: ["1080p", "Comedy", "Cult Classic"], field: "tag" }]);
  assert.ok(result.score > 0);
  assert.equal(result.matchedOn, "tag");
});
