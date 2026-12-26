import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { LIVE_CHANNELS } from "../lib/live-channels.ts";
import {
  DEFAULT_LIVE_MOVIES_LIMIT,
  DEFAULT_LIVE_NEWS_LIMIT,
  LIVE_BANDIT_STATE_KEY,
  LIVE_FEEDBACK_KEY,
  LIVE_HISTORY_KEY,
  buildChannelProfile,
  buildLiveBanditContext,
  buildLiveRelatedItems,
  detectLiveNetwork,
  extractNewsTopics,
  getLiveMovieSuggestions,
  getRelatedLiveChannels,
  liveHistoryTaste,
  mixLiveRelated,
  rankLiveRelated,
  recordLiveFeedback,
  recordLiveHistory,
  type LiveRecMovie,
  type LiveRelatedItem,
  type LiveRelatedMovieItem,
  type LiveRelatedNewsItem,
} from "../lib/live-recommendations.ts";

const movies = JSON.parse(
  readFileSync(new URL("../data/youtube-movies.json", import.meta.url), "utf8"),
) as LiveRecMovie[];

function channelById(id: string) {
  const channel = LIVE_CHANNELS.find((item) => item.id === id);
  assert.ok(channel, `expected catalog channel ${id}`);
  return channel;
}

const fakeNational = {
  id: "crime-test",
  name: "Crime News",
  handle: "@crimenews",
  channelId: "UCcrime0000000000000000",
  region: "National",
  category: "national" as const,
  accent: "#111111",
};

test("live recommendations module stays browser-safe and storage keys are namespaced", () => {
  const source = readFileSync(new URL("../lib/live-recommendations.ts", import.meta.url), "utf8");
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /from\s+['"]node:/);
  assert.doesNotMatch(code, /\brequire\s*\(/);
  assert.doesNotMatch(code, /\b(process|Buffer)\./);
  assert.doesNotMatch(code, /\b(localStorage|sessionStorage|indexedDB|window|document)\b/);

  const catalogSource = readFileSync(new URL("../lib/live-channels.ts", import.meta.url), "utf8");
  assert.doesNotMatch(catalogSource, /from\s+['"]node:/);

  assert.equal(LIVE_BANDIT_STATE_KEY, "tott-live-rec-bandit-v1");
  assert.equal(LIVE_FEEDBACK_KEY, "tott-live-rec-feedback-v1");
  assert.equal(LIVE_HISTORY_KEY, "tott-live-rec-history-v1");
});

test("news topic + network extraction understands Hindi and English cues", () => {
  const topics = extractNewsTopics("चुनाव 2026: मौसम अलर्ट, पुलिस कार्रवाई");
  assert.ok(topics.includes("politics"));
  assert.ok(topics.includes("weather"));
  assert.ok(topics.includes("crime"));

  assert.equal(detectLiveNetwork("TV9 Rajasthan"), "TV9");
  assert.equal(detectLiveNetwork("News18 Bihar Jharkhand"), "News18");
  assert.equal(detectLiveNetwork("Aaj Tak"), "Tak");
  assert.ok(
    extractNewsTopics("Sensex Nifty share market today").includes("business"),
  );
  assert.ok(
    extractNewsTopics("World Cup cricket final match").includes("sports"),
  );

  const business = LIVE_CHANNELS.find((channel) => channel.category === "business");
  assert.ok(business);
  assert.ok(buildChannelProfile(business).topics.includes("business"));
});

test("news similarity ranks same network/region first and excludes the current channel", () => {
  const tv9 = channelById("tv9-rajasthan");
  const related = getRelatedLiveChannels(tv9, LIVE_CHANNELS, { limit: 8 });
  assert.equal(related.length, 8);
  assert.equal(new Set(related.map((item) => item.id)).size, 8);
  assert.ok(related.every((item) => item.id !== tv9.id && item.channelId !== tv9.channelId));
  assert.ok(related[0].reason.startsWith("Same network · TV9"));
  assert.ok(related[0].similarity > related[7].similarity);

  const haryana = channelById("haryana-news");
  const local = getRelatedLiveChannels(haryana, LIVE_CHANNELS, { limit: 6 });
  assert.ok(local.every((item) => item.reason.startsWith("Haryana · Regional news")));
  assert.ok(local.every((item) => item.region === "Haryana"));

  // A region with only two channels falls back to neighbouring Hindi-belt states.
  const bengal = channelById("calcutta-news");
  const neighbours = getRelatedLiveChannels(bengal, LIVE_CHANNELS, { limit: 6 });
  assert.equal(neighbours[0].region, "West Bengal");
  assert.equal(neighbours[0].reason, "West Bengal · Regional news");
  assert.ok(
    neighbours.slice(1).some((item) => /Neighbouring state news/.test(item.reason)),
  );

  assert.deepEqual(getRelatedLiveChannels(tv9, LIVE_CHANNELS, { limit: 0 }), []);
});

test("movie suggestions follow news topics and regional flavour", () => {
  const haryana = channelById("haryana-news");
  const haryanvi = getLiveMovieSuggestions(haryana, movies, { limit: 4 });
  assert.equal(haryanvi.length, 4);
  assert.equal(new Set(haryanvi.map((movie) => movie.id)).size, 4);
  assert.ok(haryanvi.slice(0, 3).every((movie) => (movie.tags ?? []).some((tag) => /haryanv/i.test(tag))));
  assert.equal(haryanvi[0].reason, "Haryanvi local flavour");

  const crime = getLiveMovieSuggestions(fakeNational, movies, { limit: 4 });
  assert.equal(crime.length, 4);
  assert.equal(crime[0].reason, "Crime & thriller picks");
  assert.ok(
    crime.slice(0, 3).every((movie) =>
      /crime|thriller|action/i.test(`${movie.genre ?? ""}`),
    ),
  );

  // Breaking-news title topics change the movie mood (weather -> disaster/survival).
  const aajTak = channelById("aaj-tak");
  const normal = getLiveMovieSuggestions(aajTak, movies, { limit: 4 });
  const weather = getLiveMovieSuggestions(aajTak, movies, {
    limit: 4,
    currentTitle: "मौसम विभाग का अलर्ट, भारी बारिश",
  });
  assert.equal(weather[0].reason, "Disaster & survival thrillers");
  assert.notDeepEqual(
    weather.map((movie) => movie.id),
    normal.map((movie) => movie.id),
  );

  // Regional rail differs between states instead of the same generic titles.
  const rajasthan = getLiveMovieSuggestions(channelById("tv9-rajasthan"), movies, { limit: 4 });
  const bihar = getLiveMovieSuggestions(channelById("abp-bihar"), movies, { limit: 4 });
  assert.equal(rajasthan[0].reason, "Rajasthan · Royal & historical dramas");
  assert.equal(bihar[0].reason, "Bihar–Jharkhand · Power & family dramas");
  assert.notDeepEqual(
    rajasthan.map((movie) => movie.id),
    bihar.map((movie) => movie.id),
  );

  assert.deepEqual(getLiveMovieSuggestions(aajTak, movies, { limit: 0 }), []);
});

test("mixed slate interleaves 6 news + 4 movies with unique keys", () => {
  const aajTak = channelById("aaj-tak");
  const items = buildLiveRelatedItems({
    current: aajTak,
    catalog: LIVE_CHANNELS,
    movies,
  });
  assert.equal(items.length, DEFAULT_LIVE_NEWS_LIMIT + DEFAULT_LIVE_MOVIES_LIMIT);
  assert.equal(items.length, 10);
  assert.equal(items.filter((item) => item.kind === "news").length, DEFAULT_LIVE_NEWS_LIMIT);
  assert.equal(items.filter((item) => item.kind === "movie").length, DEFAULT_LIVE_MOVIES_LIMIT);
  assert.equal(new Set(items.map((item) => item.key)).size, items.length);

  const types = items.map((item) => item.kind);
  assert.deepEqual(types, [
    "news", "news", "movie",
    "news", "news", "movie",
    "news", "news", "movie",
    "movie",
  ]);

  for (const item of items) {
    if (item.kind === "news") {
      assert.ok(item.key.startsWith("news:"));
      assert.ok(item.id !== aajTak.id && item.channelId !== aajTak.channelId);
      assert.equal(item.title, item.name);
      assert.ok(item.reason.length > 0);
      assert.ok(item.similarity > 0 && item.similarity <= 1);
      assert.match(
        item.logo ?? "",
        /^https:\/\/yt3\.(googleusercontent|ggpht)\.com\//,
        "news recommendations carry the remote channel logo",
      );
    } else {
      assert.ok(item.key.startsWith("movie:"));
      assert.ok(item.title.length > 0);
      assert.equal(typeof item.reason, "string");
      assert.ok((item.similarity ?? 0) > 0 && (item.similarity ?? 0) <= 1);
    }
  }

  const custom = buildLiveRelatedItems({
    current: aajTak,
    catalog: LIVE_CHANNELS,
    movies,
    newsLimit: 3,
    movieLimit: 5,
  });
  assert.equal(custom.length, 8);
  assert.equal(custom.filter((item) => item.kind === "news").length, 3);
  assert.equal(custom.filter((item) => item.kind === "movie").length, 5);

  const n1 = { kind: "news", key: "news:a" } as LiveRelatedItem;
  const n2 = { kind: "news", key: "news:b" } as LiveRelatedItem;
  const n3 = { kind: "news", key: "news:c" } as LiveRelatedItem;
  const m1 = { kind: "movie", key: "movie:1" } as LiveRelatedItem;
  assert.deepEqual(
    mixLiveRelated([n1, n2, n3], [m1]).map((item) => item.key),
    ["news:a", "news:b", "movie:1", "news:c"],
  );
});

test("live history builds region/network/topic taste and dedupes the current channel", () => {
  const haryana = channelById("haryana-news");
  let history = recordLiveHistory({}, haryana, 1000);
  history = recordLiveHistory(history, haryana, 2000);
  assert.equal(Object.keys(history).length, 1);
  assert.equal(history[haryana.id].count, 2);
  assert.equal(history[haryana.id].updatedAt, 2000);

  const taste = liveHistoryTaste(history);
  assert.equal(taste.regions.Haryana, 2);
  assert.equal(taste.categories.regional, 2);

  const tv9 = channelById("tv9-rajasthan");
  history = recordLiveHistory(history, tv9, 3000);
  const mixed = liveHistoryTaste(history);
  assert.equal(mixed.regions.Rajasthan, 1);
  assert.equal(mixed.networks.TV9, 1);

  assert.deepEqual(liveHistoryTaste({}), { regions: {}, categories: {}, networks: {}, topics: {} });
});

test("bandit re-ranking is deterministic and learns from click/reject feedback", async () => {
  const aajTak = channelById("aaj-tak");
  const items = buildLiveRelatedItems({ current: aajTak, catalog: LIVE_CHANNELS, movies });

  const first = rankLiveRelated({ current: aajTak, items });
  const second = rankLiveRelated({ current: aajTak, items });
  assert.equal(first.items.length, items.length);
  assert.deepEqual(first.items.map((item) => item.key), second.items.map((item) => item.key));
  assert.ok(first.banditState && first.banditState.length > 0);
  assert.deepEqual(
    new Set(first.items.map((item) => item.key)),
    new Set(items.map((item) => item.key)),
  );
  for (const item of first.items) {
    assert.equal(typeof item.probability, "number");
    assert.equal(typeof item.score, "number");
    assert.ok(Number.isFinite(item.probability) && item.probability >= 0);
    assert.ok(Number.isFinite(item.score) && item.score >= 0 && item.score <= 1);
  }
  // Ranked list keeps the 2 news : 1 movie cadence, sorted within each kind.
  assert.deepEqual(
    first.items.slice(0, 3).map((item) => item.kind),
    ["news", "news", "movie"],
  );
  const newsScores = first.items.filter((item) => item.kind === "news").map((item) => item.score ?? 0);
  const movieScores = first.items.filter((item) => item.kind === "movie").map((item) => item.score ?? 0);
  assert.deepEqual(newsScores, [...newsScores].sort((a, b) => b - a));
  assert.deepEqual(movieScores, [...movieScores].sort((a, b) => b - a));
  assert.ok(newsScores.length > 0 && movieScores.length > 0);

  const top = first.items[0];
  const baseProbability = top.probability ?? 0;

  let acceptedState: string | null = first.banditState;
  for (let i = 0; i < 5; i += 1) {
    acceptedState = await recordLiveFeedback({
      current: aajTak,
      items,
      actionId: top.key,
      accepted: true,
      banditState: acceptedState,
    });
  }
  assert.ok(acceptedState);
  assert.notEqual(acceptedState, first.banditState);
  const afterAccept = rankLiveRelated({ current: aajTak, items, banditState: acceptedState });
  const acceptedItem = afterAccept.items.find((item) => item.key === top.key);
  assert.ok(acceptedItem);
  assert.ok((acceptedItem.probability ?? 0) > baseProbability);
  assert.equal(afterAccept.items[0].key, top.key);

  let rejectedState: string | null = first.banditState;
  for (let i = 0; i < 5; i += 1) {
    rejectedState = await recordLiveFeedback({
      current: aajTak,
      items,
      actionId: top.key,
      accepted: false,
      banditState: rejectedState,
    });
  }
  assert.ok(rejectedState);
  assert.notEqual(rejectedState, first.banditState);
  const afterReject = rankLiveRelated({ current: aajTak, items, banditState: rejectedState });
  const rejectedItem = afterReject.items.find((item) => item.key === top.key);
  assert.ok(rejectedItem);
  assert.ok((rejectedItem.probability ?? 0) < baseProbability);

  // Unknown actions and corrupt state never throw or destroy saved state.
  const unknown = await recordLiveFeedback({
    current: aajTak,
    items,
    actionId: "movie:does-not-exist",
    accepted: true,
    banditState: rejectedState,
  });
  assert.equal(unknown, rejectedState);

  const corrupt = rankLiveRelated({ current: aajTak, items, banditState: "{not-json" });
  assert.equal(corrupt.items.length, items.length);
  assert.ok(corrupt.banditState);
});

test("bandit context folds live taste and movie watch history into features", () => {
  const haryana = channelById("haryana-news");
  const context = buildLiveBanditContext({
    current: haryana,
    liveTaste: {
      regions: { Haryana: 3 },
      categories: { regional: 3 },
      networks: {},
      topics: { crime: 2 },
    },
    movieHistoryTags: { haryanvi: 2, action: 1 },
  });
  assert.equal(context["region:haryana"], 0.9);
  assert.equal(context["category:regional"], 0.8);
  assert.equal(context["flavor:haryanvi"], 0.85);
  assert.equal(context["topic:crime"], 0.7);
  assert.equal(context["tag:haryanvi"], 0.5);
  assert.ok(context["tag:action"] > 0 && context["tag:action"] <= 0.5);
});

test("typed item shapes keep news hydration fields separate from movie metadata", () => {
  const news: LiveRelatedNewsItem = {
    kind: "news",
    key: "news:sample",
    id: "sample",
    channelId: "UCsample00000000000000000",
    handle: "@sample",
    title: "Sample News",
    name: "Sample News",
    region: "National",
    category: "national",
    accent: "#ff0000",
    similarity: 0.5,
    reason: "National Hindi news",
    live: true,
    thumbnail: null,
    feedItem: {
      videoId: "dQw4w9WgXcQ",
      title: "Sample LIVE",
      thumbnail: null,
      isLive: true,
      resolvedAt: "2026-12-26T00:00:00.000Z",
      embedUrl: "https://www.youtube.com/embed/dQw4w9WgXcQ",
    },
  };
  const movie: LiveRelatedMovieItem = {
    kind: "movie",
    key: "movie:sample",
    id: "sample",
    title: "Sample Movie",
    year: 2020,
    genre: "Drama",
    tags: ["Hindi"],
    youtubeId: "dQw4w9WgXcQ",
    similarity: 0.4,
    reason: "Popular on TOTT",
  };
  const items: LiveRelatedItem[] = [news, movie];
  assert.equal(items.length, 2);
  assert.equal(news.feedItem?.videoId, "dQw4w9WgXcQ");
  assert.equal(movie.kind, "movie");
});
