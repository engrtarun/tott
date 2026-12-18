import assert from "node:assert/strict";
import test from "node:test";
import type { HeroItem } from "../lib/hero-types";
import {
  channelRank,
  pickSearchCandidates,
  shouldReplace,
  verifyCandidate,
  type VideoMeta,
} from "../lib/trailer-verifier.ts";

const item: HeroItem = {
  id: "dune-part-three-movie",
  title: "DUNE: PART THREE",
  badge: "EPIC FINALE",
  genre: "English | Hindi | Sci-Fi",
  description: "A TOTT GRAND PRESENTATION",
  certification: "U/A 16+",
  year: 2026,
  trailer: {
    youtubeId: "WTBnlP4IRRo",
    match: ["dune", "part three"],
    channels: ["Warner Bros. India", "Warner Bros. Pictures"],
    requireHindi: true,
    minPublishedAt: "2025-01-01",
  },
};

function meta(overrides: Partial<VideoMeta> = {}): VideoMeta {
  return {
    videoId: "WTBnlP4IRRo",
    title: "Dune: Part Three | Official Hindi Trailer | Warner Bros. India",
    channel: "Warner Bros. India",
    durationSeconds: 168,
    publishedAt: "2026-11-10T10:00:00.000Z",
    description: "Dune Part Three in cinemas. Hindi version.",
    defaultAudioLanguage: "hi",
    playable: true,
    embeddable: true,
    ...overrides,
  };
}

const now = new Date("2026-12-14T00:00:00.000Z");

test("accepts an official Hindi trailer for an English film", () => {
  const result = verifyCandidate(item, meta(), { now, confidence: 0.9 });
  assert.equal(result.accepted, true, result.failures.join(", "));
  assert.ok(result.score >= 90);
  assert.equal(result.signals.hindi, true);
});

test("rejects a look-alike channel", () => {
  const result = verifyCandidate(item, meta({ channel: "Bollywood Trailer Zone" }), { now });
  assert.equal(result.accepted, false);
  assert.match(result.failures.join(" "), /approved official channel/);
});

test("rejects an old trailer from the wrong release window", () => {
  const result = verifyCandidate(item, meta({ publishedAt: "2023-11-10T10:00:00.000Z" }), { now });
  assert.equal(result.accepted, false);
  assert.match(result.failures.join(" "), /release window/);
});

test("accepts an old film's archive trailer uploaded years after release", () => {
  const oldFilm: HeroItem = {
    ...item,
    id: "madhumati-movie",
    title: "MADHUMATI",
    year: 1958,
    trailer: {
      youtubeId: "BBBBBBBBBBB",
      match: ["madhumati"],
      channels: [],
      requireHindi: false,
    },
  };
  const result = verifyCandidate(
    oldFilm,
    meta({
      title: "Madhumati Official Trailer | Dilip Kumar | Vyjayanthimala | Bimal Roy",
      channel: "Shemaroo",
      publishedAt: "2015-06-01T00:00:00.000Z",
      durationSeconds: 150,
      description: "Classic Hindi film trailer.",
      defaultAudioLanguage: "hi",
    }),
    { now },
  );
  assert.equal(result.accepted, true, result.failures.join(", "));
  assert.ok(result.warnings.some((warning) => /archive upload/.test(warning)));
});

test("still rejects a pre-release trailer for an old film", () => {
  const oldFilm: HeroItem = {
    ...item,
    id: "madhumati-movie",
    title: "MADHUMATI",
    year: 1958,
    trailer: {
      youtubeId: "BBBBBBBBBBB",
      match: ["madhumati"],
      channels: [],
      requireHindi: false,
    },
  };
  const result = verifyCandidate(
    oldFilm,
    meta({
      title: "Madhumati Official Trailer",
      channel: "Shemaroo",
      publishedAt: "1950-01-01T00:00:00.000Z",
      durationSeconds: 150,
      defaultAudioLanguage: "hi",
    }),
    { now },
  );
  assert.equal(result.accepted, false);
  assert.match(result.failures.join(" "), /release window/);
});

test("rejects an English-only trailer when Hindi is required", () => {
  const result = verifyCandidate(
    item,
    meta({
      title: "Dune: Part Three | Official Trailer | Warner Bros. Pictures",
      channel: "Warner Bros. Pictures",
      description: "Only the English trailer.",
      defaultAudioLanguage: "en",
    }),
    { now },
  );
  assert.equal(result.accepted, false);
  assert.match(result.failures.join(" "), /Hindi/);
});

test("rejects a teaser", () => {
  const result = verifyCandidate(
    item,
    meta({ title: "Dune: Part Three | Official Teaser | Warner Bros. India" }),
    { now },
  );
  assert.equal(result.accepted, false);
  assert.match(result.failures.join(" "), /teaser/);
});

test("rejects a short clip", () => {
  const result = verifyCandidate(item, meta({ durationSeconds: 30 }), { now });
  assert.equal(result.accepted, false);
  assert.match(result.failures.join(" "), /too short/);
});

test("rejects the wrong film in the same franchise", () => {
  const result = verifyCandidate(
    item,
    meta({ title: "Dune: Part Two | Official Hindi Trailer | Warner Bros. India" }),
    { now },
  );
  assert.equal(result.accepted, false);
  assert.match(result.failures.join(" "), /part three/);
});

test("Hindi-origin title does not need a literal Hindi marker", () => {
  const hindiItem: HeroItem = {
    ...item,
    id: "love-and-war-movie",
    title: "LOVE & WAR",
    year: 2027,
    trailer: {
      youtubeId: "Tu2Akm0mWTM",
      match: ["love", "war"],
      channels: ["Bhansali Music", "Saregama Music"],
      requireHindi: false,
    },
  };
  const result = verifyCandidate(
    hindiItem,
    meta({
      videoId: "Tu2Akm0mWTM",
      title: "Love & War | Official Trailer | Sanjay Leela Bhansali",
      channel: "Bhansali Music",
      publishedAt: "2026-12-09T10:00:00.000Z",
      description: "In cinemas 21 January 2027.",
      defaultAudioLanguage: "hi",
    }),
    { now },
  );
  assert.equal(result.accepted, true, result.failures.join(", "));
});

test("hysteresis keeps a valid current trailer unless the candidate is clearly better", () => {
  assert.equal(shouldReplace(true, 105, 110), false);
  assert.equal(shouldReplace(true, 105, 118), true);
  assert.equal(shouldReplace(false, 105, 92), true);
  assert.equal(shouldReplace(false, 105, 70), false);
});

test("official channel matching tolerates collaboration bylines only", () => {
  assert.equal(channelRank("Warner Bros. India", ["Warner Bros. India"]), 0);
  assert.equal(channelRank("Warner Bros. India and 2 more", ["Warner Bros. India"]), 0);
  assert.equal(channelRank("Warner Bros India Fan Club", ["Warner Bros. India"]), -1);
});

test("search fallback prefers official channels and never re-tests the current trailer", () => {
  const videos = [
    { videoId: "WTBnlP4IRRo", channel: "Warner Bros. India" },
    { videoId: "AAAAAAAAAAA", channel: "Bollywood Trailer Zone" },
    { videoId: "BBBBBBBBBBB", channel: "Warner Bros. India" },
    { videoId: "CCCCCCCCCCC", channel: "Warner Bros. Pictures" },
  ];
  assert.deepEqual(pickSearchCandidates(item, videos), [
    { videoId: "BBBBBBBBBBB", channel: "Warner Bros. India" },
    { videoId: "CCCCCCCCCCC", channel: "Warner Bros. Pictures" },
  ]);
});

test("search fallback still returns raw results when no channel matches", () => {
  const videos = [
    { videoId: "AAAAAAAAAAA", channel: "Unknown Channel" },
    { videoId: "BBBBBBBBBBB", channel: "Another Channel" },
    { videoId: "CCCCCCCCCCC", channel: "Third Channel" },
  ];
  assert.deepEqual(pickSearchCandidates(item, videos, 2), videos.slice(0, 2));
});

test("search fallback can return an empty list when only the current trailer exists", () => {
  assert.deepEqual(
    pickSearchCandidates(item, [{ videoId: "WTBnlP4IRRo", channel: "Warner Bros. India" }]),
    [],
  );
});
