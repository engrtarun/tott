import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_UPCOMING_SETTINGS,
  autoPrepareDecision,
  countdownParts,
  defaultUpcomingState,
  dropClockLabel,
  dueScheduledItems,
  emptyRunSummary,
  evaluateEmbeddability,
  evaluateUpcomingAssets,
  existingTitleKeySet,
  filterNewCandidates,
  isNineSixteenPoster,
  isPaidStorefrontChannel,
  orderCandidatesForMix,
  posterNeedsVerticalUpgrade,
  slateCategory,
  formatCountdown,
  formatCountdownClock,
  formatHourIst,
  formatIstDate,
  formatIstDateTime,
  nextDropAt,
  nextUpcomingAt,
  normalizeRailTags,
  normalizeUpcomingItem,
  normalizeUpcomingSettings,
  normalizeUpcomingState,
  ordinal,
  parseSlate,
  premiereLabel,
  premiereLine,
  pruneUpcomingItems,
  pruneUpcomingRuns,
  publicUpcomingItem,
  publishedWithinWindow,
  slugifyTitle,
  stripItems,
  targetScheduledCount,
  titleKey,
  type UpcomingMovie,
  type UpcomingRun,
} from "../lib/upcoming-schedule.ts";

const IST = 330 * 60 * 1000;

function ist(y: number, mo: number, d: number, h = 0, mi = 0): number {
  return Date.UTC(y, mo - 1, d, h, mi, 0) - IST;
}

function makeItem(overrides: Partial<UpcomingMovie> = {}): UpcomingMovie {
  const base: UpcomingMovie = {
    id: "queue-1",
    title: "Test Movie",
    year: "2025",
    description: "A test",
    language: "Hindi",
    genre: "Action",
    quality: "HD",
    tags: ["Hollywood"],
    poster: "https://example.com/poster.jpg",
    trailerVideoId: "abcdefghijk",
    movieVideoId: "lmnopqrstuv",
    publishAt: new Date(ist(2026, 12, 17, 8, 0)).toISOString(),
    preparedAt: new Date(ist(2026, 12, 16, 9, 0)).toISOString(),
    status: "scheduled",
    source: { provider: "groq", model: "openai/gpt-oss-120b" },
    checks: {
      poster: { ok: true, url: "https://example.com/poster.jpg", source: "tmdb" },
      trailer: { ok: true, videoId: "abcdefghijk" },
      movie: { ok: true, videoId: "lmnopqrstuv" },
    },
  };
  return { ...base, ...overrides };
}

/* ------------------------------- IST math -------------------------------- */

test("dropHourIst 08:00 IST resolves to the same day when before 08:00 IST", () => {
  // 07:59 IST on 17 Dec 2026 = 02:29 UTC
  const now = ist(2026, 12, 17, 7, 59);
  const drop = nextDropAt(now, 8);
  assert.equal(drop.toISOString(), new Date(ist(2026, 12, 17, 8, 0)).toISOString());
});

test("dropHourIst at exactly drop time moves to the next day", () => {
  const now = ist(2026, 12, 17, 8, 0);
  const drop = nextDropAt(now, 8);
  assert.equal(drop.toISOString(), new Date(ist(2026, 12, 18, 8, 0)).toISOString());
});

test("09:00 IST on day D prepares tomorrow 08:00 IST", () => {
  const now = ist(2026, 12, 16, 9, 0);
  const drop = nextDropAt(now, 8);
  assert.equal(drop.toISOString(), new Date(ist(2026, 12, 17, 8, 0)).toISOString());
});

test("IST day math handles UTC date rollover (late night IST is still same IST day)", () => {
  // 23:30 IST on 16 Dec = 18:00 UTC on 16 Dec
  const now = ist(2026, 12, 16, 23, 30);
  const drop = nextDropAt(now, 8);
  assert.equal(drop.toISOString(), new Date(ist(2026, 12, 17, 8, 0)).toISOString());
  // 00:30 IST on 17 Dec = 19:00 UTC on 16 Dec
  const now2 = ist(2026, 12, 17, 0, 30);
  const drop2 = nextDropAt(now2, 8);
  assert.equal(drop2.toISOString(), new Date(ist(2026, 12, 17, 8, 0)).toISOString());
});

test("hour formatting + ordinals", () => {
  assert.equal(formatHourIst(0, 0), "12:00 AM");
  assert.equal(formatHourIst(8, 0), "8:00 AM");
  assert.equal(formatHourIst(12, 0), "12:00 PM");
  assert.equal(formatHourIst(13, 5), "1:05 PM");
  assert.equal(formatHourIst(23, 59), "11:59 PM");
  assert.equal(ordinal(1), "1ST");
  assert.equal(ordinal(2), "2ND");
  assert.equal(ordinal(3), "3RD");
  assert.equal(ordinal(4), "4TH");
  assert.equal(ordinal(11), "11TH");
  assert.equal(ordinal(12), "12TH");
  assert.equal(ordinal(13), "13TH");
  assert.equal(ordinal(21), "21ST");
  assert.equal(ordinal(22), "22ND");
  assert.equal(ordinal(23), "23RD");
});

test("premiere labels: today, tomorrow, later date in IST", () => {
  const pub = ist(2026, 12, 17, 8, 0);
  assert.equal(premiereLabel(pub, ist(2026, 12, 16, 10, 0)), "PREMIERES TOMORROW");
  assert.equal(premiereLabel(pub, ist(2026, 12, 17, 0, 1)), "PREMIERES TODAY");
  assert.equal(premiereLabel(pub, ist(2026, 12, 17, 9, 0)), "PREMIERES TODAY");
  assert.equal(premiereLabel(ist(2026, 12, 21, 8, 0), ist(2026, 12, 16, 9, 0)), "PREMIERES 21ST DEC");
  // 00:30 IST on 16 Dec vs 08:00 IST on 17 Dec = tomorrow (UTC is still 15 Dec!)
  assert.equal(
    premiereLabel(ist(2026, 12, 17, 8, 0), ist(2026, 12, 16, 0, 30)),
    "PREMIERES TOMORROW",
  );
});

test("drop clock, premiere line, date formatting", () => {
  const pub = new Date(ist(2026, 12, 17, 8, 0));
  assert.equal(dropClockLabel(pub), "8:00 AM IST");
  assert.equal(premiereLine(pub, ist(2026, 12, 16, 9, 0)), "PREMIERES TOMORROW · 8:00 AM IST");
  assert.equal(formatIstDateTime(pub), "17 Dec 2026, 8:00 AM IST");
  assert.equal(formatIstDate(pub), "17 Dec");
  assert.equal(formatIstDateTime("nonsense"), "—");
});

test("countdown parts + formatters", () => {
  assert.deepEqual(countdownParts(0), { days: 0, hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(countdownParts(-5000), { days: 0, hours: 0, minutes: 0, seconds: 0 });
  const ms = ((1 * 24 + 3) * 60 + 20) * 60 * 1000 + 5000;
  assert.deepEqual(countdownParts(ms), { days: 1, hours: 3, minutes: 20, seconds: 5 });
  assert.equal(formatCountdown(ms), "1d 03h 20m");
  assert.equal(formatCountdown(12 * 3600_000 + 4 * 60_000), "12h 04m");
  assert.equal(formatCountdown(5 * 60_000 + 30_000), "5m");
  assert.equal(formatCountdown(30_000), "under a minute");
  assert.equal(formatCountdownClock(ms), "27:20:05");
  assert.equal(formatCountdownClock(8 * 3600_000 + 2 * 60_000 + 9_000), "08:02:09");
});

/* --------------------------- settings + parsing --------------------------- */

test("settings normalization clamps batch size and hours", () => {
  assert.deepEqual(normalizeUpcomingSettings(undefined), DEFAULT_UPCOMING_SETTINGS);
  const s = normalizeUpcomingSettings({
    autoPrepare: false,
    autoPublish: 0,
    dropHourIst: 99,
    prepareHourIst: -4,
    batchSize: 100,
  });
  assert.equal(s.autoPrepare, false);
  assert.equal(s.autoPublish, true);
  assert.equal(s.dropHourIst, 23);
  assert.equal(s.prepareHourIst, 0);
  assert.equal(s.batchSize, 8);
  assert.equal(DEFAULT_UPCOMING_SETTINGS.batchSize, 7);
  // Legacy persisted batchSize 5 / 3 / 6 migrates up to the 7-title minimum.
  assert.equal(normalizeUpcomingSettings({ batchSize: 5 }).batchSize, 7);
  assert.equal(normalizeUpcomingSettings({ batchSize: "6" }).batchSize, 7);
  assert.equal(normalizeUpcomingSettings({ batchSize: 1 }).batchSize, 7);
  assert.equal(normalizeUpcomingSettings({ batchSize: "8" }).batchSize, 8);
  assert.equal(normalizeUpcomingSettings({ dropHourIst: "8" }).dropHourIst, 8);
});

test("title keys / slug / tags", () => {
  assert.equal(titleKey("Spider-Man: No Way Home!"), "spidermannowayhome");
  assert.equal(titleKey("Dune & Part Two"), "duneandparttwo");
  assert.equal(slugifyTitle("Spider-Man: No Way Home!"), "spider-man-no-way-home");
  assert.deepEqual(normalizeRailTags(["christmas", "Hollywood", "bogus", "Haryanvi", "hollywood"]), [
    "Christmas",
    "Hollywood",
    "Haryanvi",
  ]);
  assert.deepEqual(normalizeRailTags(["bollywood classics", "BOLD ANIMATED"]), [
    "Bollywood Classics",
    "Bold Animated",
  ]);
  assert.deepEqual(normalizeRailTags("nope"), []);
});

test("parseSlate accepts code-fenced JSON, dedupes, drops bad entries, ignores model URLs", () => {
  const text = [
    "Here you go:",
    "```json",
    JSON.stringify({
      items: [
        {
          title: "Alpha Movie",
          year: 2025,
          description: "Alpha desc",
          language: "Hindi",
          genre: "Action",
          quality: "1080p",
          tags: ["hollywood", "nope"],
          poster: "https://evil.example/should-not-be-used.jpg",
          trailerUrl: "https://evil.example/trailer",
        },
        { title: "alpha movie!", year: "2025", description: "dup" },
        { title: "No Year" },
        { title: "Beta", releaseYear: "2024-01-02", overview: "Beta desc", quality: "4K HDR" },
        "junk",
        { title: "X", year: 2025 },
      ],
    }),
    "```",
  ].join("\n");
  const items = parseSlate(text, 10);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], {
    title: "Alpha Movie",
    year: "2025",
    description: "Alpha desc",
    language: "Hindi",
    genre: "Action",
    quality: "1080p",
    tags: ["Hollywood"],
  });
  assert.equal(items[1].title, "Beta");
  assert.equal(items[1].year, "2024");
  assert.equal(items[1].quality, "4K");
  assert.equal(items[1].language, "Hindi");
  assert.ok(!JSON.stringify(items).includes("evil.example"));
});

test("parseSlate drops review/upload junk titles, strips trailing years, validates year range", () => {
  const items = parseSlate(
    JSON.stringify({
      items: [
        { title: "Jannat [review]", year: 2008 },
        { title: "Jannat Full Movie", year: 2008 },
        { title: "Sholay | Review", year: 1975 },
        { title: "Jannat (2008)", year: 2008 },
        { title: "Sholay 1975", year: 1975 },
        { title: "Old Film", year: 1850 },
        { title: "Far Future", year: 2040 },
        { title: "Valid Movie", year: 2025 },
      ],
    }),
    10,
  );
  assert.deepEqual(
    items.map((item) => item.title),
    ["Jannat", "Sholay", "Valid Movie"],
  );
  assert.equal(items[1].year, "1975");
});

test("parseSlate handles bare arrays, non-JSON, and maxItems", () => {
  const arr = JSON.stringify([
    { title: "One", year: 2025 },
    { title: "Two", year: 2025 },
    { title: "Three", year: 2025 },
  ]);
  assert.equal(parseSlate(arr, 2).length, 2);
  assert.deepEqual(parseSlate("no json here"), []);
  assert.deepEqual(parseSlate(""), []);
  assert.deepEqual(parseSlate('{"items": "wrong"}'), []);
});

test("filterNewCandidates strips titles already cataloged and keeps sequels distinct", () => {
  const keys = existingTitleKeySet(["Alpha Movie", "Beta", "Jannat", "The Godfather"]);
  const left = filterNewCandidates(
    [
      { title: "Alpha Movie!", year: "2025", description: "", language: "Hindi", genre: "", quality: "HD", tags: [] },
      { title: "Jannat 2", year: "2012", description: "", language: "Hindi", genre: "", quality: "HD", tags: [] },
      { title: "Godfather", year: "1972", description: "", language: "English", genre: "", quality: "HD", tags: [] },
      { title: "Gamma", year: "2025", description: "", language: "Hindi", genre: "", quality: "HD", tags: [] },
    ],
    keys,
  );
  assert.deepEqual(left.map((c) => c.title), ["Jannat 2", "Gamma"]);
});

/* ----------------------------- asset gate -------------------------------- */

test("asset gate accepts three independently verified distinct assets", () => {
  const item = makeItem();
  const gate = evaluateUpcomingAssets(item.checks);
  assert.equal(gate.accepted, true, gate.failures.join(", "));
});

test("9:16 poster gate accepts verified vertical art and rejects other ratios", () => {
  // Real Qwen output dimensions (1536x2752 = 0.558, ~0.8% off exact 9:16).
  assert.equal(isNineSixteenPoster(1536, 2752), true);
  assert.equal(isNineSixteenPoster(1080, 1920), true);
  assert.equal(isNineSixteenPoster(1000, 1500), false); // 2:3 TMDB
  assert.equal(isNineSixteenPoster(1280, 720), false); // 16:9 YouTube
  assert.equal(isNineSixteenPoster(1920, 1080), false); // landscape
  assert.equal(isNineSixteenPoster(100, 178), false); // too small

  const base = makeItem();
  const verified = evaluateUpcomingAssets({
    ...base.checks,
    poster: {
      ok: true,
      url: "/api/artwork/posters/up-1.png",
      source: "qwen",
      aspectRatio: "9:16",
      width: 1536,
      height: 2752,
      reference: "https://image.tmdb.org/t/p/w500/poster.jpg",
    },
  });
  assert.equal(verified.accepted, true, verified.failures.join(", "));

  const legacy = evaluateUpcomingAssets({
    ...base.checks,
    poster: { ok: true, url: "https://example.com/poster.jpg", source: "youtube" },
  });
  assert.equal(legacy.accepted, true, "legacy rows without aspect metadata stay valid");

  const wide = evaluateUpcomingAssets({
    ...base.checks,
    poster: {
      ok: true,
      url: "https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg",
      source: "youtube",
      aspectRatio: "9:16",
      width: 1280,
      height: 720,
    },
  });
  assert.equal(wide.accepted, false);
  assert.ok(wide.failures.some((failure) => failure.includes("not 9:16 vertical")));

  const wrongLabel = evaluateUpcomingAssets({
    ...base.checks,
    poster: {
      ok: true,
      url: "https://example.com/poster.jpg",
      source: "tmdb",
      aspectRatio: "2:3",
      width: 1000,
      height: 1500,
    },
  });
  assert.equal(wrongLabel.accepted, false);
  assert.ok(wrongLabel.failures.some((failure) => failure.includes("aspect ratio is 2:3")));

  const missingDims = evaluateUpcomingAssets({
    ...base.checks,
    poster: {
      ok: true,
      url: "/api/artwork/posters/up-2.png",
      source: "qwen",
      aspectRatio: "9:16",
    },
  });
  assert.equal(missingDims.accepted, false);
  assert.ok(missingDims.failures.some((failure) => failure.includes("dimensions are missing")));
});

test("asset gate accepts explicit official portrait fallbacks but never YouTube", () => {
  const base = makeItem();
  const fallbackPoster = {
    ok: true,
    url: "/api/artwork/posters/up-fallback.jpg",
    source: "imdb",
    aspectRatio: "portrait",
    width: 1000,
    height: 1500,
    fallback: true,
    reference: "https://m.media-amazon.com/images/M/poster.jpg",
  };
  const portrait = evaluateUpcomingAssets({
    ...base.checks,
    poster: fallbackPoster,
  });
  assert.equal(portrait.accepted, true, portrait.failures.join(", "));

  const youtubeFallback = evaluateUpcomingAssets({
    ...base.checks,
    poster: {
      ok: true,
      url: "https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg",
      source: "youtube",
      aspectRatio: "portrait",
      width: 1000,
      height: 1500,
      fallback: true,
    },
  });
  assert.equal(youtubeFallback.accepted, false);
  assert.ok(youtubeFallback.failures.some((failure) => failure.includes("official poster source")));

  const landscapeFallback = evaluateUpcomingAssets({
    ...base.checks,
    poster: { ...fallbackPoster, width: 1500, height: 1000 },
  });
  assert.equal(landscapeFallback.accepted, false);
  assert.ok(
    landscapeFallback.failures.some((failure) => failure.includes("not a valid portrait poster")),
  );
});

test("legacy scheduled posters are flagged for upgrade but not failed on normalize", () => {
  const legacy = makeItem();
  assert.equal(posterNeedsVerticalUpgrade(legacy.checks.poster), true);
  const normalizedLegacy = normalizeUpcomingItem(legacy);
  assert.ok(normalizedLegacy);
  assert.equal(normalizedLegacy!.status, "scheduled");

  const verified = makeItem({
    poster: "/api/artwork/posters/up-1.png",
    checks: {
      ...legacy.checks,
      poster: {
        ok: true,
        url: "/api/artwork/posters/up-1.png",
        source: "qwen",
        aspectRatio: "9:16",
        width: 1536,
        height: 2752,
        reference: "https://image.tmdb.org/t/p/w500/poster.jpg",
      },
    },
  });
  assert.equal(posterNeedsVerticalUpgrade(verified.checks.poster), false);
  const normalizedVerified = normalizeUpcomingItem(verified);
  assert.equal(normalizedVerified!.status, "scheduled");
  assert.equal(normalizedVerified!.checks.poster.aspectRatio, "9:16");
  assert.equal(normalizedVerified!.checks.poster.width, 1536);
  assert.equal(normalizedVerified!.checks.poster.height, 2752);
  assert.equal(
    normalizedVerified!.checks.poster.reference,
    "https://image.tmdb.org/t/p/w500/poster.jpg",
  );

  const fallbackRow = normalizeUpcomingItem(
    makeItem({
      poster: "/api/artwork/posters/up-fallback.jpg",
      checks: {
        ...legacy.checks,
        poster: {
          ok: true,
          url: "/api/artwork/posters/up-fallback.jpg",
          source: "imdb",
          aspectRatio: "portrait",
          width: 1000,
          height: 1500,
          fallback: true,
          reference: "https://m.media-amazon.com/images/M/poster.jpg",
        },
      },
    }),
  );
  assert.ok(fallbackRow);
  assert.equal(fallbackRow!.status, "scheduled");
  assert.equal(fallbackRow!.checks.poster.fallback, true);
  assert.equal(posterNeedsVerticalUpgrade(fallbackRow!.checks.poster), true);

  const bad = normalizeUpcomingItem(
    makeItem({
      checks: {
        ...legacy.checks,
        poster: {
          ok: true,
          url: "https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg",
          source: "youtube",
          aspectRatio: "9:16",
          width: 1280,
          height: 720,
        },
      },
    }),
  );
  assert.ok(bad);
  assert.equal(bad!.status, "failed");
  assert.match(bad!.error ?? "", /not 9:16 vertical/);
});

test("slate mix buckets and round-robin ordering", () => {
  assert.equal(slateCategory({ language: "Hindi", tags: [] }), "bollywood");
  assert.equal(slateCategory({ language: "Hindi", tags: ["Haryanvi"] }), "haryanvi");
  assert.equal(slateCategory({ language: "Haryanvi", tags: [] }), "haryanvi");
  assert.equal(slateCategory({ language: "Hindi", tags: ["Korean"] }), "korean");
  assert.equal(slateCategory({ language: "Korean", tags: [] }), "korean");
  assert.equal(slateCategory({ language: "English", tags: [] }), "hollywood");
  assert.equal(slateCategory({ language: "Hindi", tags: ["Hollywood"] }), "hollywood");
  assert.equal(slateCategory({ language: "Tamil", tags: [] }), "regional");

  const candidates = [
    { title: "B1", year: "2020", language: "Hindi", tags: [] },
    { title: "B2", year: "2021", language: "Hindi", tags: [] },
    { title: "H1", year: "2020", language: "Haryanvi", tags: ["Haryanvi"] },
    { title: "K1", year: "2020", language: "Korean", tags: ["Korean"] },
    { title: "W1", year: "2020", language: "English", tags: ["Hollywood"] },
    { title: "R1", year: "2020", language: "Tamil", tags: [] },
    { title: "H2", year: "2021", language: "Hindi", tags: ["Haryanvi"] },
  ].map((entry) => ({
    ...entry,
    description: "",
    genre: "Drama",
    quality: "HD",
  }));
  const ordered = orderCandidatesForMix(candidates);
  assert.equal(ordered.length, candidates.length);
  assert.deepEqual(
    ordered.slice(0, 5).map((c) => c.title),
    ["B1", "H1", "K1", "W1", "R1"],
  );
  assert.deepEqual(
    ordered.slice(5).map((c) => c.title),
    ["B2", "H2"],
  );
});

test("asset gate rejects trailer==movie, unverified assets, bad ids, shorter movie", () => {
  const base = makeItem();
  const same = evaluateUpcomingAssets({
    ...base.checks,
    movie: { ...base.checks.movie, videoId: base.checks.trailer.videoId },
  });
  assert.equal(same.accepted, false);
  assert.ok(same.failures.some((f) => f.includes("same video")));

  const badPoster = evaluateUpcomingAssets({
    ...base.checks,
    poster: { ...base.checks.poster, ok: false, note: "poster is a placeholder" },
  });
  assert.equal(badPoster.accepted, false);
  assert.ok(badPoster.failures.includes("poster is a placeholder"));

  const unsafePoster = evaluateUpcomingAssets({
    ...base.checks,
    poster: { ok: true, url: "javascript:alert(1)", source: "x" },
  });
  assert.equal(unsafePoster.accepted, false);
  assert.ok(unsafePoster.failures.some((f) => f.includes("poster URL")));

  const shortMovie = evaluateUpcomingAssets({
    poster: base.checks.poster,
    trailer: { ok: true, videoId: "abcdefghijk", durationSeconds: 900 },
    movie: { ok: true, videoId: "lmnopqrstuv", durationSeconds: 300 },
  });
  assert.equal(shortMovie.accepted, false);
  assert.ok(shortMovie.failures.some((f) => f.includes("not longer")));

  const badTrailer = evaluateUpcomingAssets({
    ...base.checks,
    trailer: { ok: true, videoId: "bad id" },
  });
  assert.equal(badTrailer.accepted, false);

  const missingMovie = evaluateUpcomingAssets({
    ...base.checks,
    movie: { ok: false, videoId: "" },
  });
  assert.equal(missingMovie.accepted, false);
});

/* ---------------------- normalization / state safety ---------------------- */

test("normalizeUpcomingItem turns unverified scheduled rows into failed", () => {
  const raw = makeItem();
  raw.checks.movie.ok = false;
  const normalized = normalizeUpcomingItem({ ...raw, status: "scheduled", extra: "drop me" });
  assert.ok(normalized);
  assert.equal(normalized!.status, "failed");
  assert.match(normalized!.error ?? "", /Unverified assets/);
  assert.equal((normalized as unknown as Record<string, unknown>).extra, undefined);
});

test("normalizeUpcomingItem drops invalid rows and keeps good ones", () => {
  assert.equal(normalizeUpcomingItem(null), null);
  assert.equal(normalizeUpcomingItem(makeItem({ title: "" })), null);
  assert.equal(normalizeUpcomingItem(makeItem({ year: "soon" })), null);
  assert.equal(normalizeUpcomingItem(makeItem({ trailerVideoId: "short" })), null);
  assert.equal(normalizeUpcomingItem(makeItem({ poster: "" })), null);
  assert.equal(normalizeUpcomingItem(makeItem({ publishAt: "not-a-date" })), null);

  const good = normalizeUpcomingItem(makeItem());
  assert.ok(good);
  assert.equal(good!.title, "Test Movie");
  assert.equal(good!.year, "2025");

  const published = normalizeUpcomingItem(
    makeItem({ status: "published", publishedAt: "2026-12-16T04:00:00.000Z", publishedMovieId: "m-1" }),
  );
  assert.equal(published!.status, "published");
  assert.equal(published!.publishedMovieId, "m-1");
});

test("published rows survive the asset gate only if status is published", () => {
  // Published rows are already live; keep them even if legacy checks differ.
  const item = normalizeUpcomingItem(
    makeItem({
      status: "published",
      checks: {
        poster: { ok: true, url: "https://example.com/poster.jpg", source: "youtube" },
        trailer: { ok: true, videoId: "abcdefghijk" },
        movie: { ok: false, videoId: "lmnopqrstuv" },
      },
    }),
  );
  assert.equal(item!.status, "published");
});

test("normalizeUpcomingState hydrates a default state from garbage", () => {
  const state = normalizeUpcomingState({ items: "bad", runs: null, settings: 5 });
  assert.deepEqual(state.settings, DEFAULT_UPCOMING_SETTINGS);
  assert.deepEqual(state.items, []);
  assert.deepEqual(state.runs, []);
  assert.deepEqual(normalizeUpcomingState(null), defaultUpcomingState());
  assert.deepEqual(emptyRunSummary(), {
    requested: 0,
    proposed: 0,
    accepted: 0,
    rejected: 0,
    published: 0,
    failed: 0,
  });
});

/* --------------------------- queue selectors ------------------------------ */

test("dueScheduledItems returns only due scheduled rows in publishAt order", () => {
  const now = ist(2026, 12, 17, 8, 0);
  const items = [
    makeItem({ id: "later", publishAt: new Date(ist(2026, 12, 17, 8, 1)).toISOString() }),
    makeItem({ id: "due-b", title: "B", publishAt: new Date(ist(2026, 12, 17, 8, 0)).toISOString() }),
    makeItem({ id: "due-a", title: "A", publishAt: new Date(ist(2026, 12, 17, 8, 0)).toISOString() }),
    makeItem({ id: "published", status: "published", publishAt: new Date(ist(2026, 12, 17, 7, 0)).toISOString() }),
    makeItem({ id: "cancelled", status: "cancelled", publishAt: new Date(ist(2026, 12, 17, 7, 0)).toISOString() }),
  ];
  assert.deepEqual(
    dueScheduledItems(items, now).map((i) => i.id),
    ["due-a", "due-b"],
  );
  assert.equal(targetScheduledCount(items, new Date(ist(2026, 12, 17, 8, 0)).toISOString()), 2);
});

test("stripItems shows only upcoming scheduled titles, never already-published movies", () => {
  const now = ist(2026, 12, 17, 10, 0);
  const items = [
    makeItem({ id: "old-live", status: "published", publishedAt: new Date(now - 30 * 3600_000).toISOString() }),
    makeItem({ id: "live-a", status: "published", publishedAt: new Date(now - 3600_000).toISOString() }),
    makeItem({ id: "live-b", status: "published", publishedAt: new Date(now - 2 * 3600_000).toISOString() }),
    makeItem({ id: "today", publishAt: new Date(now + 3600_000).toISOString() }),
    makeItem({ id: "tomorrow", publishAt: new Date(now + 22 * 3600_000).toISOString() }),
    makeItem({ id: "stale", publishAt: new Date(now - 10_000).toISOString() }),
    makeItem({ id: "cancelled", status: "cancelled", publishAt: new Date(now + 4000_000).toISOString() }),
    makeItem({ id: "failed", status: "failed", publishAt: new Date(now + 4000_000).toISOString() }),
  ];
  assert.deepEqual(
    stripItems(items, now).map((i) => i.id),
    ["today", "tomorrow"],
  );
  assert.ok(stripItems(items, now).every((item) => item.status === "scheduled"));
  assert.equal(
    publishedWithinWindow(items[0], now),
    false,
  );
  assert.equal(publishedWithinWindow(items[1], now), true);
});

test("nextUpcomingAt returns earliest scheduled future publish or null", () => {
  const now = ist(2026, 12, 17, 10, 0);
  const items = [
    makeItem({ id: "past", publishAt: new Date(now - 1000).toISOString() }),
    makeItem({ id: "b", publishAt: new Date(now + 9000).toISOString() }),
    makeItem({ id: "a", publishAt: new Date(now + 2000).toISOString() }),
    makeItem({ id: "p", status: "published", publishAt: new Date(now + 500).toISOString() }),
  ];
  assert.equal(nextUpcomingAt(items, now), new Date(now + 2000).toISOString());
  assert.equal(nextUpcomingAt([], now), null);
});

test("autoPrepareDecision: window, batch full, dedupe within 18h, error retry after 45m", () => {
  const target = new Date(ist(2026, 12, 17, 8, 0)).toISOString();
  const now = ist(2026, 12, 16, 9, 0);
  const settings = DEFAULT_UPCOMING_SETTINGS;

  assert.ok(autoPrepareDecision({ now, settings, scheduledForTarget: 0 }).skip === undefined);

  const off = autoPrepareDecision({ now, settings: { ...settings, autoPrepare: false }, scheduledForTarget: 0 });
  assert.ok(off.skip);

  const early = autoPrepareDecision({ now: ist(2026, 12, 16, 7, 0), settings, scheduledForTarget: 0 });
  assert.match(early.skip ?? "", /Planner window opens at 9:00 AM IST/);

  const full = autoPrepareDecision({
    now,
    settings,
    scheduledForTarget: settings.batchSize,
    lastPrepare: null,
  });
  assert.ok(full.skip);

  const lastPrepare: Pick<UpcomingRun, "status" | "finishedAt" | "targetPublishAt"> = {
    status: "ok",
    finishedAt: new Date(now - 2 * 3600_000).toISOString(),
    targetPublishAt: target,
  };
  const done = autoPrepareDecision({ now, settings, scheduledForTarget: 0, lastPrepare });
  assert.ok(done.skip);
  const stale = autoPrepareDecision({
    now: now + 19 * 3600_000,
    settings: { ...settings, prepareHourIst: 0 },
    scheduledForTarget: 0,
    lastPrepare,
  });
  assert.equal(stale.skip, undefined);

  const failedRecently = autoPrepareDecision({
    now,
    settings,
    scheduledForTarget: 0,
    lastPrepare: { ...lastPrepare, status: "error", finishedAt: new Date(now - 10 * 60_000).toISOString() },
  });
  assert.ok(failedRecently.skip);
  const failedNextTick = autoPrepareDecision({
    now,
    settings,
    scheduledForTarget: 0,
    lastPrepare: { ...lastPrepare, status: "error", finishedAt: new Date(now - 46 * 60_000).toISOString() },
  });
  assert.equal(failedNextTick.skip, undefined);
  const failedLongAgo = autoPrepareDecision({
    now,
    settings,
    scheduledForTarget: 0,
    lastPrepare: { ...lastPrepare, status: "error", finishedAt: new Date(now - 2 * 3600_000).toISOString() },
  });
  assert.equal(failedLongAgo.skip, undefined);

  // A partially filled slate tops up after a 2 hour backoff instead of waiting 18 hours.
  const partialRecently = autoPrepareDecision({
    now,
    settings,
    scheduledForTarget: 2,
    lastPrepare: { ...lastPrepare, status: "partial", finishedAt: new Date(now - 30 * 60_000).toISOString() },
  });
  assert.match(partialRecently.skip ?? "", /partially filled/);
  const partialTwoHourTick = autoPrepareDecision({
    now,
    settings,
    scheduledForTarget: 2,
    lastPrepare: { ...lastPrepare, status: "partial", finishedAt: new Date(now - 116 * 60_000).toISOString() },
  });
  assert.equal(partialTwoHourTick.skip, undefined);
  const partialLongAgo = autoPrepareDecision({
    now,
    settings,
    scheduledForTarget: 2,
    lastPrepare: { ...lastPrepare, status: "partial", finishedAt: new Date(now - 3 * 3600_000).toISOString() },
  });
  assert.equal(partialLongAgo.skip, undefined);
});

test("pruneUpcomingRuns keeps last 30 days and max count", () => {
  const now = ist(2026, 12, 17, 10, 0);
  const runs: UpcomingRun[] = [
    { ...emptyRun(now - 31 * 86_400_000) },
    { ...emptyRun(now - 1 * 86_400_000) },
    { ...emptyRun(now - 2 * 86_400_000) },
  ];
  const kept = pruneUpcomingRuns(runs, now);
  assert.equal(kept.length, 2);
});

function emptyRun(finishedMs: number): UpcomingRun {
  return {
    id: `run-${finishedMs}`,
    kind: "prepare",
    startedAt: new Date(finishedMs - 1000).toISOString(),
    finishedAt: new Date(finishedMs).toISOString(),
    trigger: "cron",
    provider: "groq",
    status: "ok",
    summary: emptyRunSummary(),
    items: [],
  };
}

test("pruneUpcomingItems keeps published rows without persistent catalog, trims terminals with catalog", () => {
  const now = ist(2026, 12, 17, 10, 0);
  const old = new Date(now - 40 * 86_400_000).toISOString();
  const items = [
    makeItem({ id: "future-scheduled" }),
    makeItem({ id: "old-published", status: "published", publishedAt: old, publishAt: old }),
    makeItem({ id: "old-cancelled", status: "cancelled", publishAt: old }),
    makeItem({ id: "new-published", status: "published", publishedAt: new Date(now - 86_400_000).toISOString() }),
  ];
  const withCatalog = pruneUpcomingItems(items, now, true).map((i) => i.id);
  assert.deepEqual(withCatalog, ["future-scheduled", "new-published"]);
  const withoutCatalog = pruneUpcomingItems(items, now, false).map((i) => i.id);
  assert.ok(withoutCatalog.includes("old-published"));
  assert.ok(!withoutCatalog.includes("old-cancelled"));
});

test("publicUpcomingItem exposes only public fields + booleans checks", () => {
  const item = makeItem({ status: "published", publishedAt: "2026-12-17T02:30:00.000Z", publishedMovieId: "m-1" });
  const pub = publicUpcomingItem(item);
  assert.equal(pub.status, "published");
  assert.equal(pub.publishedMovieId, "m-1");
  assert.equal(pub.checks.poster && pub.checks.trailer && pub.checks.movie, true);
  assert.equal((pub as unknown as Record<string, unknown>).source, undefined);
  assert.equal((pub as unknown as Record<string, unknown>).error, undefined);
});

test("isPaidStorefrontChannel flags rent/buy storefronts only", () => {
  assert.equal(isPaidStorefrontChannel("YouTube Movies & TV"), true);
  assert.equal(isPaidStorefrontChannel("YouTube Movies"), true);
  assert.equal(isPaidStorefrontChannel("Google Play Movies"), true);
  assert.equal(isPaidStorefrontChannel("YouTube Premium"), true);
  assert.equal(isPaidStorefrontChannel("Goldmines Telefilms"), false);
  assert.equal(isPaidStorefrontChannel("T-Series"), false);
  assert.equal(isPaidStorefrontChannel(""), false);
});

test("evaluateEmbeddability requires explicit confirmation", () => {
  assert.deepEqual(evaluateEmbeddability({ embeddable: true }), { ok: true });
  assert.deepEqual(evaluateEmbeddability({ embeddable: true, oembed: true }), { ok: true });
  assert.deepEqual(evaluateEmbeddability({ embeddable: undefined, oembed: true }), { ok: true });
  assert.equal(evaluateEmbeddability({ embeddable: false }).ok, false);
  // False API flag wins even if oEmbed wrongly says yes.
  assert.equal(evaluateEmbeddability({ embeddable: false, oembed: true }).ok, false);
  assert.equal(evaluateEmbeddability({ oembed: false }).ok, false);
  assert.equal(evaluateEmbeddability({ embeddable: undefined, oembed: false }).ok, false);
  // No affirmative signal is a rejection, never an implicit pass.
  assert.equal(evaluateEmbeddability({}).ok, false);
  assert.match(evaluateEmbeddability({}).note ?? "", /could not confirm embedding/);
});
