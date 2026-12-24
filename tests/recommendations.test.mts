import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  BANDIT_FEEDBACK_KEY,
  BANDIT_STATE_KEY,
  DEFAULT_RELATED_LIMIT,
  buildBanditContext,
  buildMovieContent,
  heuristicSimilarity,
  historyTagsRecord,
  movieDecade,
  movieGenreTokens,
  movieRecFeatures,
  movieTagTokens,
  prefilterScore,
  rankWithBandit,
  recordBanditFeedback,
  shortlistCandidates,
  type RecMovie,
  type RelatedMovie,
} from "../lib/recommendation-core.ts";
import {
  clearRelatedMovieCache,
  getRelatedMovies,
} from "../lib/recommendations.ts";

const catalog = JSON.parse(
  readFileSync(new URL("../data/youtube-movies.json", import.meta.url), "utf8"),
) as RecMovie[];

test("catalog loads with enough metadata for recommendations", () => {
  assert.ok(catalog.length > 200);
  assert.ok(catalog.every((movie) => typeof movie.id === "string" && typeof movie.title === "string"));
  assert.ok(catalog.some((movie) => (movie.tags ?? []).length > 0));
});

test("static TF-IDF similarity picks same-genre neighbours and excludes the current movie", () => {
  clearRelatedMovieCache();
  const related = getRelatedMovies(catalog, "J1r5hG9Z91E", { limit: 8, cache: false }); // Hera Pheri (Comedy)
  assert.equal(related.length, 8);
  assert.ok(related.every((movie) => movie.id !== "J1r5hG9Z91E"));
  assert.equal(related[0].title, "Chup Chup Ke");

  const nemo = catalog.find((movie) => movie.title === "Finding Nemo")!;
  const animated = getRelatedMovies(catalog, nemo.id, { limit: 6, cache: false });
  assert.equal(animated.length, 6);
  assert.ok(animated.filter((movie) => /animat/i.test(`${movie.genre ?? ""} ${(movie.tags ?? []).join(" ")}`)).length >= 4);

  const fortress = catalog.find((movie) => movie.title === "The Fortress")!;
  const korean = getRelatedMovies(catalog, fortress.id, { limit: 6, cache: false });
  // Korean history/drama neighbours should surface first.
  assert.ok(korean.slice(0, 4).some((movie) => movie.title === "A Taxi Driver"));
  assert.ok(korean.slice(0, 4).every((movie) => /korean|history|drama/i.test(`${movie.genre ?? ""} ${(movie.tags ?? []).join(" ")}`)));
});

test("static similarity never returns duplicates, fills the limit and works with unknown metadata", () => {
  clearRelatedMovieCache();
  const related = getRelatedMovies(catalog, catalog[10].id, {
    limit: DEFAULT_RELATED_LIMIT + 8,
    cache: false,
  });
  assert.equal(related.length, DEFAULT_RELATED_LIMIT + 8);
  assert.equal(new Set(related.map((movie) => movie.id)).size, related.length);

  const sparse: RecMovie[] = [
    { id: "current", title: "Current", year: 2020 },
    { id: "a", title: "A", year: 2012 },
    { id: "b", title: "B", year: 2020 },
    { id: "c", title: "C", year: 2001 },
  ];
  const simple = getRelatedMovies(sparse, "current", { limit: 3, cache: false });
  assert.equal(simple.length, 3);
  assert.ok(simple.every((movie) => movie.id !== "current"));
  assert.ok(simple.every((movie) => movie.similarity >= 0 && movie.similarity <= 1));

  const unknown = getRelatedMovies(catalog, "does-not-exist", { limit: 4, cache: false });
  assert.equal(unknown.length, 4);
  assert.ok(unknown.every((movie) => movie.id !== "does-not-exist"));

  assert.deepEqual(getRelatedMovies([{ id: "only", title: "Only" }], "only", { cache: false }), []);
});

test("static similarity is cached per isolate and deterministic", () => {
  clearRelatedMovieCache();
  const first = getRelatedMovies(catalog, catalog[20].id, { limit: 6 });
  const second = getRelatedMovies(catalog, catalog[20].id, { limit: 6 });
  assert.equal(first, second); // same cached array
  const fresh = getRelatedMovies(catalog, catalog[20].id, { limit: 6, cache: false });
  assert.deepEqual(
    fresh.map((movie) => movie.id),
    first.map((movie) => movie.id),
  );
  assert.ok(first.every((movie) => movie.reason && movie.reason.length > 0));
});

test("feature extraction ignores resolution noise and stays slug-safe", () => {
  assert.deepEqual(movieGenreTokens({ genre: "Action, Drama & Thriller" }), [
    "action",
    "drama",
    "thriller",
  ]);
  assert.deepEqual(
    movieTagTokens({ tags: ["1080p", "4K", "Bollywood Classics", "Hindi Dubbed", "WEB-DL", "Cult Classic"] }),
    ["bollywood classics", "hindi dubbed", "cult classic"],
  );
  assert.equal(movieDecade({ year: "1997" }), 1990);
  assert.equal(movieDecade({ year: "" }), null);

  const features = movieRecFeatures({
    genre: "Comedy",
    tags: ["1080p", "Cult Classic"],
    year: 2000,
    director: "Priyadarshan",
    stars: "Akshay Kumar, Sunil Shetty",
  });
  assert.ok(features.includes("genre:comedy"));
  assert.ok(features.includes("tag:cult-classic"));
  assert.ok(features.includes("decade:2000"));
  assert.ok(features.includes("dir:priyadarshan"));
  assert.ok(features.every((feature) => !feature.includes("*") && !/\s/.test(feature)));

  const content = buildMovieContent({
    title: "Hera Pheri",
    genre: "Comedy",
    tags: ["1080p", "Cult Classic"],
    year: 2000,
  });
  assert.ok(content.includes("Hera Pheri"));
  assert.ok(content.includes("Cult Classic") || content.includes("cult classic"));
  assert.ok(!content.includes("1080p"));
});

test("prefilter and heuristic similarity reward matching genre/tags/people", () => {
  const a: RecMovie = {
    id: "a",
    title: "A",
    genre: "Comedy, Drama",
    tags: ["Bollywood Classics", "Cult Classic"],
    year: 2000,
    director: "Dir One",
    stars: "Star A, Star B",
  };
  const b: RecMovie = {
    id: "b",
    title: "B",
    genre: "Comedy",
    tags: ["Cult Classic"],
    year: 2002,
    director: "Dir One",
    stars: "Star A",
  };
  const c: RecMovie = { id: "c", title: "C", genre: "Horror", tags: ["Korean"], year: 2022 };
  assert.ok(prefilterScore(a, b) > prefilterScore(a, c));
  assert.ok(heuristicSimilarity(a, b) > heuristicSimilarity(a, c));
  assert.equal(heuristicSimilarity(a, a), 1);

  const shortlist = shortlistCandidates([a, b, c, { ...b, id: "b" }], "a", 2);
  assert.ok(!shortlist.some((movie) => movie.id === "a"));
  assert.equal(new Set(shortlist.map((movie) => movie.id)).size, shortlist.length);
  assert.equal(shortlist[0].id, "b");
});

function candidate(id: string, similarity: number, genre: string, tags: string[]): RelatedMovie {
  return { id, title: `Movie ${id}`, year: 2000, genre, tags, similarity };
}

test("bandit context clamps values to [-1, 1] and folds in taste history", () => {
  const context = buildBanditContext(
    { genre: "Comedy", tags: ["Cult Classic"], year: 2000 },
    { "Bollywood Classics": 10, comedy: 5, "Cult Classic": 2, junk: Number.NaN },
  );
  assert.equal(context["genre:comedy"], 1);
  assert.ok(context["tag:bollywood-classics"] > 0 && context["tag:bollywood-classics"] <= 1);
  assert.ok(context["tag:comedy"] > 0 && context["tag:comedy"] <= 1);
  assert.equal(context["tag:junk"], undefined);
  for (const value of Object.values(context)) {
    assert.ok(value >= -1 && value <= 1);
  }
});

test("bandit ranking keeps similarity order before any feedback", () => {
  const current = { genre: "Comedy", tags: ["Bollywood Classics"], year: 2000 };
  const candidates = [
    candidate("a", 0.7, "Drama", ["Classic"]),
    candidate("b", 0.5, "Comedy", ["Bollywood Classics"]),
    candidate("c", 0.3, "Action", ["Action"]),
  ];
  const result = rankWithBandit({ current, candidates });
  assert.deepEqual(result.items.map((movie) => movie.id), ["a", "b", "c"]);
  assert.ok(result.items.every((movie) => typeof movie.probability === "number"));
  assert.ok(result.banditState && result.banditState.length > 0);
  assert.deepEqual(rankWithBandit({ current, candidates: [] }), {
    items: [],
    banditState: null,
  });
});

test("accepted clicks teach the bandit and rejections demote a candidate", async () => {
  const current = { genre: "Comedy", tags: ["Bollywood Classics"], year: 2000 };
  const candidates = [
    candidate("a", 0.5, "Drama", ["Classic"]),
    candidate("b", 0.46, "Comedy", ["Bollywood Classics"]),
    candidate("c", 0.3, "Horror", ["Horror"]),
  ];

  let state: string | null = null;
  for (let round = 0; round < 8; round += 1) {
    state = await recordBanditFeedback({
      current,
      candidates,
      banditState: state,
      actionId: "b",
      accepted: true,
    });
  }
  const afterAccept = rankWithBandit({ current, candidates, banditState: state });
  const b = afterAccept.items.find((movie) => movie.id === "b")!;
  const a = afterAccept.items.find((movie) => movie.id === "a")!;
  assert.ok((b.probability ?? 0) > (a.probability ?? 0));
  assert.equal(afterAccept.items[0].id, "b");

  const rejectedState = await recordBanditFeedback({
    current,
    candidates,
    banditState: state,
    actionId: "b",
    accepted: false,
  });
  const afterReject = rankWithBandit({ current, candidates, banditState: rejectedState });
  const bAfter = afterReject.items.find((movie) => movie.id === "b")!;
  assert.ok((bAfter.probability ?? 0) < (b.probability ?? 0));

  const same = await recordBanditFeedback({
    current,
    candidates,
    banditState: rejectedState,
    actionId: "not-a-candidate",
    accepted: true,
  });
  assert.equal(same, rejectedState);
});

test("bandit state round-trips and corrupt stored state falls back safely", () => {
  const current = { genre: "Action", tags: ["Korean"], year: 2015 };
  const candidates = [
    candidate("x", 0.6, "Action", ["Korean"]),
    candidate("y", 0.4, "Comedy", ["Bollywood"]),
  ];
  const ranked = rankWithBandit({ current, candidates });
  const restored = rankWithBandit({
    current,
    candidates,
    banditState: ranked.banditState,
  });
  assert.deepEqual(
    restored.items.map((movie) => [movie.id, movie.probability, movie.score]),
    ranked.items.map((movie) => [movie.id, movie.probability, movie.score]),
  );

  const corrupt = rankWithBandit({
    current,
    candidates,
    banditState: "{not-json",
  });
  assert.deepEqual(corrupt.items.map((movie) => movie.id), ["x", "y"]);
  assert.ok(corrupt.banditState);

  const wrongShape = rankWithBandit({
    current,
    candidates,
    banditState: JSON.stringify({ oracleStates: [], temperature: 0.35, slateSize: 2 }),
  });
  assert.deepEqual(wrongShape.items.map((movie) => movie.id), ["x", "y"]);
});

test("feedback history helpers stay storage-key stable", () => {
  assert.equal(BANDIT_STATE_KEY, "tott-rec-bandit-v1");
  assert.equal(BANDIT_FEEDBACK_KEY, "tott-rec-feedback-v1");
  const record = historyTagsRecord(new Map([["Comedy", 2], ["Action", 0], ["Cult Classic", 1.5]]));
  assert.deepEqual(record, { comedy: 2, "cult classic": 1.5 });
});
