import assert from "node:assert/strict";
import test from "node:test";
import { catalogPosterFallback, videoIdFromCatalogId, youtubeIdFromUrl } from "../lib/video-id.ts";

// Regression: the catalog used to parse ids with id.split("_")[0]. YouTube ids
// regularly contain an underscore of their own, so those titles lost three
// characters and silently refused to play.
test("a plain YouTube id is returned untouched", () => {
  assert.equal(videoIdFromCatalogId("5DIVobt06Eg"), "5DIVobt06Eg");
  assert.equal(videoIdFromCatalogId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
});

test("ids that contain an underscore keep all 11 characters", () => {
  for (const id of ["e_z2zH5mS5k", "_wZj-hP1I-8", "PDQ_KyLajlM", "B_ozWtII-fY", "e-3dmgNJm_8"]) {
    assert.equal(videoIdFromCatalogId(id), id);
  }
});

test("the legacy _<number> duplicate suffix is stripped", () => {
  assert.equal(videoIdFromCatalogId("ePO5M5DE01I_1"), "ePO5M5DE01I");
  assert.equal(videoIdFromCatalogId("J1r5hG9Z91E_2"), "J1r5hG9Z91E");
});

test("non-YouTube placeholder ids are left for the player guard to reject", () => {
  // "stree", "pathaan2-upcoming": these pages show a disabled Watch Online button.
  for (const id of ["stree", "pathaan2-upcoming", ""]) {
    assert.equal(/^[\w-]{11}$/.test(videoIdFromCatalogId(id)), false);
  }
});

test("poster fallbacks use the real video id", () => {
  assert.equal(catalogPosterFallback("e_z2zH5mS5k"), "https://img.youtube.com/vi/e_z2zH5mS5k/maxresdefault.jpg");
  assert.equal(catalogPosterFallback("ePO5M5DE01I_1", "hqdefault"), "https://img.youtube.com/vi/ePO5M5DE01I/hqdefault.jpg");
});

test("youtubeIdFromUrl parses watch/short/embed links and bare ids", () => {
  assert.equal(youtubeIdFromUrl("https://www.youtube.com/watch?v=J1r5hG9Z91E"), "J1r5hG9Z91E");
  assert.equal(youtubeIdFromUrl("https://youtu.be/J1r5hG9Z91E?t=5"), "J1r5hG9Z91E");
  assert.equal(youtubeIdFromUrl("https://www.youtube.com/embed/e_z2zH5mS5k"), "e_z2zH5mS5k");
  assert.equal(youtubeIdFromUrl("https://www.youtube.com/shorts/_wZj-hP1I-8"), "_wZj-hP1I-8");
  assert.equal(youtubeIdFromUrl("J1r5hG9Z91E"), "J1r5hG9Z91E");
  assert.equal(youtubeIdFromUrl("https://example.com/watch?v=J1r5hG9Z91E"), "");
  assert.equal(youtubeIdFromUrl(""), "");
  assert.equal(youtubeIdFromUrl(undefined), "");
});
