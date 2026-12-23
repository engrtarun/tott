import assert from "node:assert/strict";
import test from "node:test";
import {
  DISCOVERY_TTL_DAYS,
  HERO_DISCOVERY_CHANNELS,
  HERO_MIN_ADD_SCORE,
  HERO_ROTATE_MARGIN,
  THEATRICAL_WINDOW_DAYS,
  UPCOMING_GRACE_DAYS,
  RELEASED_GRACE_DAYS,
  buildDiscoveredHeroItem,
  heroAudienceScore,
  heroDiscoveryQueries,
  heroDiscoverySlug,
  heroDiscoveryTitle,
  heroExpiryAt,
  heroHypeScore,
  isHeroItemExpired,
  parseReleaseInfoFromTitle,
  planHeroSlate,
  resolveHeroStage,
  scoreHeroItem,
  summarizeHeroSlate,
} from "../lib/hero-slate.ts";
import type { HeroItem } from "../lib/hero-types.ts";

const NOW = "2026-12-23T00:00:00.000Z";
const DAY_MS = 86_400_000;

function item(overrides: Partial<HeroItem> = {}): HeroItem {
  return {
    id: "test-movie",
    title: "TEST MOVIE",
    badge: "NEW",
    genre: "Hindi | Action",
    description: "test",
    certification: "U/A 13+",
    year: 2026,
    tags: ["Hindi", "Action"],
    trailer: {
      youtubeId: "AAAAAAAAAAA",
      title: "Test Movie Official Trailer",
      channel: "T-Series",
      publishedAt: "2026-12-01T00:00:00.000Z",
      durationSeconds: 150,
      verified: true,
      score: 95,
    },
    ...overrides,
  };
}

test("resolveHeroStage follows releaseDate over stored labels", () => {
  const future = resolveHeroStage(
    { releaseDate: "2026-12-31", releaseType: "theatrical", tags: ["Hindi"] },
    NOW,
  );
  assert.equal(future.stage, "upcoming");
  assert.match(future.label, /In cinemas 2026-12-31/);

  const futureOtt = resolveHeroStage(
    { releaseDate: "2027-01-10", releaseType: "ott" },
    NOW,
  );
  assert.equal(futureOtt.stage, "upcoming");
  assert.match(futureOtt.label, /Streaming 2027-01-10/);

  const theatrical = resolveHeroStage(
    { releaseDate: "2026-12-10", releaseType: "theatrical" },
    NOW,
  );
  assert.equal(theatrical.stage, "theatrical");

  const ott = resolveHeroStage({ releaseDate: "2026-12-10", releaseType: "ott" }, NOW);
  assert.equal(ott.stage, "ott");

  const pastWindow = new Date(Date.parse(NOW) - (THEATRICAL_WINDOW_DAYS + 5) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  const catalog = resolveHeroStage(
    { releaseDate: pastWindow, releaseType: "theatrical" },
    NOW,
  );
  assert.equal(catalog.stage, "catalog");
});

test("resolveHeroStage uses stored stage/tags when no release date exists", () => {
  assert.equal(resolveHeroStage({ stage: "ott" }, NOW).stage, "ott");
  assert.equal(resolveHeroStage({ tags: ["Upcoming"] }, NOW).stage, "upcoming");
  assert.equal(resolveHeroStage({ tags: ["Web Series"] }, NOW).stage, "ott");
  assert.equal(resolveHeroStage({ tags: ["Hindi"] }, NOW).stage, "catalog");
});

test("heroExpiryAt computes stage windows and explicit expiry", () => {
  const explicit = heroExpiryAt(
    { expiresAt: "2027-01-01T00:00:00.000Z", releaseDate: "2026-12-31" },
    NOW,
  );
  assert.equal(explicit, "2027-01-01T00:00:00.000Z");

  const upcoming = heroExpiryAt({ releaseDate: "2026-12-31" }, NOW);
  assert.equal(
    upcoming,
    new Date(Date.parse("2026-12-31") + UPCOMING_GRACE_DAYS * DAY_MS).toISOString(),
  );

  const released = heroExpiryAt({ releaseDate: "2026-12-01" }, NOW);
  assert.equal(
    released,
    new Date(Date.parse("2026-12-01") + RELEASED_GRACE_DAYS * DAY_MS).toISOString(),
  );

  const discovered = heroExpiryAt({ discoveredAt: "2026-12-20T00:00:00.000Z" }, NOW);
  assert.equal(
    discovered,
    new Date(Date.parse("2026-12-20T00:00:00.000Z") + DISCOVERY_TTL_DAYS * DAY_MS).toISOString(),
  );

  assert.equal(heroExpiryAt({ tags: ["Hindi"] }, NOW), undefined);
  assert.equal(isHeroItemExpired(item(), NOW), false);
  assert.equal(isHeroItemExpired(item({ expiresAt: "2026-12-01T00:00:00.000Z" }), NOW), true);
});

test("heroHypeScore ranks real YouTube statistics above missing stats", () => {
  const none = heroHypeScore(item(), NOW);
  assert.equal(none.score, 20);
  assert.match(none.reasons[0], /No YouTube statistics/);

  const high = heroHypeScore(
    item({
      viewCount: 2_500_000,
      likeCount: 120_000,
      trailer: {
        ...item().trailer,
        publishedAt: "2026-12-20T00:00:00.000Z",
        viewCount: 2_500_000,
        likeCount: 120_000,
      },
    }),
    NOW,
  );
  assert.ok(high.score > 70, `expected high hype, got ${high.score}`);
  assert.ok(high.reasons.some((reason) => /2\.5M views/.test(reason)));
  assert.ok(high.reasons.some((reason) => /120\.0K likes/.test(reason)));

  const old = heroHypeScore(
    item({
      viewCount: 2_500_000,
      likeCount: 120_000,
      trailer: {
        ...item().trailer,
        publishedAt: "2024-01-01T00:00:00.000Z",
        viewCount: 2_500_000,
        likeCount: 120_000,
      },
    }),
    NOW,
  );
  assert.ok(high.score > old.score, "fresh trailers should outrank stale ones at equal stats");
});

test("heroAudienceScore uses telemetry or Hindi/action heuristics", () => {
  const telemetry = heroAudienceScore(item({ audienceScore: 88 }));
  assert.equal(telemetry.source, "telemetry");
  assert.equal(telemetry.score, 88);
  assert.match(telemetry.reasons[0], /Audience telemetry 88/);

  const heuristic = heroAudienceScore(item({ tags: ["Hindi", "Action"], genre: "Action" }));
  assert.equal(heuristic.source, "heuristic");
  assert.ok(heuristic.score > 50);
  assert.ok(heuristic.reasons.some((reason) => /Hindi\/Indian audience/.test(reason)));
});

test("scoreHeroItem rewards theatrical releases and carries keep reasons", () => {
  const catalog = scoreHeroItem(item({ stage: "catalog", audienceScore: 60 }), NOW);
  const theatrical = scoreHeroItem(
    item({
      releaseDate: "2026-12-10",
      releaseType: "theatrical",
      audienceScore: 60,
    }),
    NOW,
  );
  assert.ok(theatrical.total > catalog.total);
  assert.equal(theatrical.stage, "theatrical");
  assert.ok(theatrical.keepReasons.length >= 4);
  assert.ok(theatrical.keepReasons.some((reason) => /In theatres now/.test(reason)));
  assert.ok(theatrical.keepReasons.some((reason) => /Audience 60\/100/.test(reason)));
  assert.ok(theatrical.keepReasons.some((reason) => /Hype \d+\/100/.test(reason)));
});

test("planHeroSlate adds a strong discovery, rotates the weakest slide and never drops pinned", () => {
  const pinned = item({
    id: "pinned",
    title: "PINNED",
    pin: true,
    audienceScore: 1,
    stage: "catalog",
  });
  const weak = item({
    id: "weak",
    title: "WEAK",
    audienceScore: 5,
    stage: "catalog",
    trailer: { ...item().trailer, youtubeId: "BBBBBBBBBBB" },
  });
  const strong: HeroItem = item({
    id: "strong-discovery",
    title: "STRONG DISCOVERY",
    audienceScore: 100,
    releaseDate: "2027-01-15",
    releaseType: "theatrical",
    discoveredAt: NOW,
    tags: ["Hindi", "Action", "Auto Discovered"],
    trailer: {
      ...item().trailer,
      youtubeId: "CCCCCCCCCCC",
      viewCount: 80_000_000,
      likeCount: 2_000_000,
    },
  });

  const plan = planHeroSlate({ current: [pinned, weak], discovered: [strong], now: NOW, limit: 2 });
  assert.equal(plan.items.length, 2);
  assert.equal(plan.items[0].id, "pinned", "pinned stays first");
  assert.equal(plan.items[1].id, "strong-discovery");
  assert.equal(plan.added, 1);
  assert.equal(plan.removed, 1);
  assert.equal(plan.changed, true);
  assert.equal(plan.stages.upcoming, 1);
  assert.equal(plan.stages.catalog, 1);

  const added = plan.decisions.find((decision) => decision.id === "strong-discovery");
  assert.equal(added?.action, "added");
  assert.ok((added?.keepReasons ?? []).length > 0);
  assert.match(added?.reasons.join(" ") ?? "", /Added by daily discovery/);

  const removed = plan.decisions.find((decision) => decision.id === "weak");
  assert.equal(removed?.action, "removed");
  assert.ok((removed?.removeReasons ?? []).length > 0);
  assert.match(removed?.removeReasons?.join(" ") ?? "", /new discovery/i);

  const keptPinned = plan.decisions.find((decision) => decision.id === "pinned");
  assert.equal(keptPinned?.action, "kept");
  assert.match(keptPinned?.keepReasons?.join(" ") ?? "", /Pinned by admin/);
  assert.equal(plan.items[1].stage, "upcoming");
  assert.ok(plan.items[1].expiresAt);
  assert.ok(plan.items[1].slateReason);
});

test("planHeroSlate skips weak, duplicate and over-cap candidates with reasons", () => {
  const current = [item({ id: "one", title: "ONE", audienceScore: 50 })];
  const low: HeroItem = {
    ...item({ id: "low", title: "LOW", audienceScore: 1 }),
    trailer: { ...item().trailer, youtubeId: "DDDDDDDDDDD", viewCount: 0, likeCount: 0 },
  };
  const lowScore = scoreHeroItem(low, NOW).total;
  assert.ok(lowScore < HERO_MIN_ADD_SCORE);
  const plan = planHeroSlate({ current, discovered: [low], now: NOW, limit: 3 });
  const skippedLow = plan.decisions.find((decision) => decision.id === "low");
  assert.equal(skippedLow?.action, "skipped");
  assert.match(skippedLow?.removeReasons?.join(" ") ?? "", /below/);
  assert.equal(plan.items.length, 1);

  const duplicate: HeroItem = {
    ...item({ id: "one", title: "ONE" }),
    trailer: { ...item().trailer, youtubeId: "EEEEEEEEEEE" },
  };
  const dupPlan = planHeroSlate({ current, discovered: [duplicate], now: NOW });
  assert.equal(dupPlan.added, 0);
  assert.match(dupPlan.decisions[0].removeReasons?.join(" ") ?? "", /Duplicate/);
  assert.ok(
    dupPlan.decisions.some((decision) => decision.id === "one" && decision.action === "kept"),
    "current slide keeps its own kept decision",
  );

  const allPinned = [
    item({ id: "p1", title: "P1", pin: true }),
    item({
      id: "p2",
      title: "P2",
      pin: true,
      trailer: { ...item().trailer, youtubeId: "FFFFFFFFFFFF".slice(0, 11) },
    }),
  ];
  const strong: HeroItem = item({
    id: "strong",
    title: "STRONG",
    audienceScore: 100,
    trailer: { ...item().trailer, youtubeId: "GGGGGGGGGGG", viewCount: 90_000_000 },
  });
  const fullPlan = planHeroSlate({ current: allPinned, discovered: [strong], now: NOW, limit: 2 });
  assert.equal(fullPlan.items.length, 2);
  assert.equal(fullPlan.added, 0);
  const skippedStrong = fullPlan.decisions.find((decision) => decision.id === "strong");
  assert.equal(skippedStrong?.action, "skipped");
  assert.match(skippedStrong?.removeReasons?.join(" ") ?? "", /pinned/);

  // A candidate that does not clear the rotation margin is also skipped.
  const medium: HeroItem = {
    ...item({ id: "medium", title: "MEDIUM", audienceScore: 55 }),
    trailer: { ...item().trailer, youtubeId: "HHHHHHHHHHH" },
  };
  const tight = planHeroSlate({
    current: [item({ id: "best", title: "BEST", audienceScore: 95 })],
    discovered: [medium],
    now: NOW,
    limit: 1,
  });
  const skippedMedium = tight.decisions.find((decision) => decision.id === "medium");
  assert.equal(skippedMedium?.action, "skipped");
  assert.ok(skippedMedium?.removeReasons?.some((reason) => /rotation margin/i.test(reason)));
  assert.ok(HERO_ROTATE_MARGIN > 0);
});

test("planHeroSlate removes expired slides but pinned expired slides stay", () => {
  const expired = item({
    id: "expired",
    title: "EXPIRED",
    expiresAt: "2026-12-01T00:00:00.000Z",
    audienceScore: 70,
  });
  const live = item({
    id: "live",
    title: "LIVE",
    audienceScore: 60,
    trailer: { ...item().trailer, youtubeId: "IIIIIIIIIII" },
  });
  const pinnedExpired = item({
    id: "pinned-expired",
    title: "PINNED EXPIRED",
    pin: true,
    expiresAt: "2026-12-01T00:00:00.000Z",
    trailer: { ...item().trailer, youtubeId: "JJJJJJJJJJJ" },
  });
  const plan = planHeroSlate({ current: [expired, live, pinnedExpired], now: NOW, limit: 5 });
  assert.deepEqual(
    plan.items.map((entry) => entry.id).sort(),
    ["live", "pinned-expired"],
  );
  const expiredDecision = plan.decisions.find((decision) => decision.id === "expired");
  assert.equal(expiredDecision?.action, "removed");
  assert.match(expiredDecision?.removeReasons?.join(" ") ?? "", /Expired at/);
  assert.equal(plan.removed, 1);
  assert.equal(plan.kept, 2);
});

test("planHeroSlate never empties the carousel when every slide expired", () => {
  const a = item({
    id: "a",
    title: "A",
    expiresAt: "2026-01-01T00:00:00.000Z",
    audienceScore: 30,
  });
  const b = item({
    id: "b",
    title: "B",
    expiresAt: "2026-01-01T00:00:00.000Z",
    audienceScore: 80,
    trailer: { ...item().trailer, youtubeId: "KKKKKKKKKKK" },
  });
  const plan = planHeroSlate({ current: [a, b], now: NOW });
  assert.equal(plan.items.length, 1);
  assert.equal(plan.items[0].id, "b");
  const fallback = plan.decisions.find((decision) => decision.id === "b");
  assert.equal(fallback?.action, "kept");
  assert.match(fallback?.keepReasons?.join(" ") ?? "", /fallback/);
});

test("summarizeHeroSlate reports stages, expiring soon and ranked keep reasons", () => {
  const soon = item({
    id: "soon",
    title: "SOON",
    expiresAt: new Date(Date.parse(NOW) + 3 * DAY_MS).toISOString(),
    audienceScore: 50,
  });
  const later = item({
    id: "later",
    title: "LATER",
    expiresAt: new Date(Date.parse(NOW) + 20 * DAY_MS).toISOString(),
    audienceScore: 95,
    trailer: { ...item().trailer, youtubeId: "LLLLLLLLLLL" },
  });
  const pinned = item({
    id: "pinned",
    title: "PINNED",
    pin: true,
    audienceScore: 10,
    trailer: { ...item().trailer, youtubeId: "MMMMMMMMMMM" },
  });
  const summary = summarizeHeroSlate([soon, later, pinned], NOW);
  assert.equal(summary.total, 3);
  assert.equal(Object.values(summary.stages).reduce((a, b) => a + b, 0), 3);
  assert.equal(summary.expiringSoon.length, 1);
  assert.equal(summary.expiringSoon[0].id, "soon");
  assert.equal(summary.expiringSoon[0].daysLeft, 3);
  assert.equal(summary.ranked[0].id, "pinned");
  assert.ok(summary.ranked[1].score > summary.ranked[2].score);
  assert.ok(summary.ranked.every((entry) => entry.keepReasons.length > 0));
});

test("heroDiscoveryQueries rotates by day and clamps count", () => {
  const day0 = heroDiscoveryQueries({ now: NOW, turn: 0, count: 1 });
  const day1 = heroDiscoveryQueries({ now: NOW, turn: 1, count: 1 });
  assert.equal(day0.length, 1);
  assert.equal(day1.length, 1);
  assert.notEqual(day0[0], day1[0]);
  assert.match(day0[0], /hindi/i);
  const all = heroDiscoveryQueries({ now: NOW, turn: 0, count: 99 });
  assert.ok(all.length >= 4 && all.length <= 10);
});

test("heroDiscoveryTitle and slug clean trailer titles", () => {
  assert.equal(
    heroDiscoveryTitle("Bhediya 2 - Official Trailer | Hindi | Maddock Films"),
    "Bhediya 2",
  );
  assert.equal(heroDiscoveryTitle("Official Trailer"), "");
  assert.equal(heroDiscoverySlug("Bhediya 2"), "bhediya-2-movie");
  assert.equal(heroDiscoverySlug("Shakti Shalini Season 2"), "shakti-shalini-season-2-series");
});

test("parseReleaseInfoFromTitle reads theatrical and streaming dates", () => {
  const theatrical = parseReleaseInfoFromTitle(
    "Bhediya 2 Official Trailer | In Cinemas Dec 25, 2026",
    NOW,
  );
  assert.deepEqual(theatrical, { releaseDate: "2026-12-25", releaseType: "theatrical" });

  const ott = parseReleaseInfoFromTitle(
    "Shakti Shalini Official Trailer | Streaming from Jan 10, 2027",
    NOW,
  );
  assert.deepEqual(ott, { releaseDate: "2027-01-10", releaseType: "ott" });

  const none = parseReleaseInfoFromTitle("Some Movie Official Trailer", NOW);
  assert.deepEqual(none, {});
});

test("buildDiscoveredHeroItem shapes a verified discovery slide", () => {
  const built = buildDiscoveredHeroItem({
    now: NOW,
    query: "new hindi movie official trailer December 2026",
    verificationScore: 92,
    source: "search",
    meta: {
      videoId: "NNNNNNNNNNN",
      title: "Bhediya 2 Official Trailer | In Cinemas Dec 25, 2026 | Maddock Films",
      channel: "Maddock Films",
      publishedAt: "2026-12-20T00:00:00.000Z",
      durationSeconds: 145,
      viewCount: 1_200_000,
      likeCount: 40_000,
      commentCount: 3_000,
    },
  });
  assert.ok(built);
  assert.equal(built?.id, "bhediya-2-movie");
  assert.equal(built?.title, "BHEDIYA 2");
  assert.equal(built?.stage, "upcoming");
  assert.equal(built?.releaseDate, "2026-12-25");
  assert.equal(built?.releaseType, "theatrical");
  assert.equal(built?.discoveredAt, NOW);
  assert.equal(built?.source, "search");
  assert.equal(built?.trailer.verified, true);
  assert.equal(built?.trailer.viewCount, 1_200_000);
  assert.equal(built?.trailer.likeCount, 40_000);
  assert.equal(built?.trailer.commentCount, 3_000);
  assert.equal(built?.trailer.requireHindi, true);
  assert.ok(built?.expiresAt);
  assert.ok(built?.slateReason);

  assert.equal(
    buildDiscoveredHeroItem({
      now: NOW,
      meta: {
        videoId: "not-an-id",
        title: "x",
        channel: "y",
        publishedAt: NOW,
        durationSeconds: 100,
      },
    }),
    null,
  );
});

test("HERO_DISCOVERY_CHANNELS contains official Indian studios", () => {
  for (const channel of ["T-Series", "Sony Music India", "Maddock Films", "Yash Raj Films", "Netflix India"]) {
    assert.ok(HERO_DISCOVERY_CHANNELS.includes(channel), `${channel} should be approved`);
  }
});
