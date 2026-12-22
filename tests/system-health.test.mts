import assert from "node:assert/strict";
import test from "node:test";
import {
  HERO_REFRESH_ERROR_RETRY_MS,
  HERO_REFRESH_OK_INTERVAL_MS,
  HERO_REFRESH_PARTIAL_RETRY_MS,
  buildSystemHealth,
  formatAge,
  heroRefreshGate,
  movieHealthGate,
  opsDigestGate,
  shouldWriteHeartbeat,
  type SystemHealthInput,
} from "../lib/system-health.ts";

const NOW = Date.parse("2026-12-22T17:00:00.000Z");
const isoAgo = (ms: number) => new Date(NOW - ms).toISOString();
const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

function healthyInput(overrides: Partial<SystemHealthInput> = {}): SystemHealthInput {
  const slides = Array.from({ length: 7 }, (_, i) => ({
    id: `movie-${i}`,
    title: `Movie ${i}`,
    youtubeId: `vid0000000${i}`,
    verifiedAt: isoAgo(2 * HOUR),
    pinned: false,
  }));
  const base: SystemHealthInput = {
    now: NOW,
    storage: "github",
    upcoming: {
      items: Array.from({ length: 7 }, (_, i) => ({
        title: `Upcoming ${i}`,
        status: "scheduled",
        publishAt: "2026-12-23T02:30:00.000Z",
      })),
      minSlateSize: 7,
      lastPrepareRun: {
        status: "ok",
        finishedAt: isoAgo(90 * MIN),
        startedAt: isoAgo(100 * MIN),
        targetPublishAt: "2026-12-23T02:30:00.000Z",
        accepted: 7,
        rejected: 66,
      },
      lastPublishRun: {
        status: "ok",
        finishedAt: isoAgo(14 * HOUR),
        published: 7,
      },
    },
    hero: {
      itemCount: slides.length,
      updatedAt: isoAgo(2 * HOUR),
      slides,
      lastRun: {
        status: "ok",
        finishedAt: isoAgo(2 * HOUR),
        provider: "gemini",
        replaced: 1,
        kept: 6,
      },
    },
    movies: {
      lastRun: {
        startedAt: isoAgo(7 * HOUR),
        finishedAt: isoAgo(7 * HOUR),
        checked: 250,
        ok: 238,
        dead: 0,
        healed: 12,
        unverified: 14,
        hidden: 0,
        provider: "groq",
      },
      lastAuditRun: {
        startedAt: isoAgo(14 * HOUR),
        finishedAt: isoAgo(14 * HOUR),
        checked: 8,
        unlisted: 0,
        restored: 0,
        suspects: 0,
        provider: "none",
      },
      counts: { ok: 238, dead: 0, unverified: 14, hidden: 0, pendingDecision: 0, pendingAudit: 0 },
    },
    digest: { generatedAt: isoAgo(6 * HOUR), source: "ai", trigger: "scheduler" },
    scheduler: {
      lastTickAt: isoAgo(15 * MIN),
      lastOkAt: isoAgo(15 * MIN),
      lastTickOk: true,
      lastSource: "cloudflare-cron",
      lastTrigger: "tick",
      lastTasks: [
        { name: "publish", ok: true, skipped: true, note: "no due titles" },
        { name: "prepare", ok: true, skipped: true, note: "planner skipped" },
      ],
    },
  };
  return { ...base, ...overrides };
}

test("healthy state reports every subsystem ok", () => {
  const snapshot = buildSystemHealth(healthyInput());
  assert.equal(snapshot.overall, "healthy");
  assert.deepEqual(snapshot.summary, { ok: 8, warn: 0, fail: 0, unknown: 0 });
  assert.equal(snapshot.checks.find((c) => c.id === "next_publish")?.status, "ok");
  assert.equal(snapshot.checks.find((c) => c.id === "hero")?.status, "ok");
  assert.equal(snapshot.checks.find((c) => c.id === "scheduler")?.status, "ok");
});

test("overdue scheduled titles turn Next publish red", () => {
  const input = healthyInput();
  input.upcoming.items = input.upcoming.items.map((item, i) =>
    i === 0 ? { ...item, publishAt: isoAgo(30 * MIN) } : item,
  );
  const snapshot = buildSystemHealth(input);
  const check = snapshot.checks.find((c) => c.id === "next_publish");
  assert.equal(check?.status, "fail");
  assert.match(check?.summary ?? "", /1 scheduled title\(s\) are past their publish time/);
  assert.equal(snapshot.overall, "down");
});

test("empty scheduled slate fails both publish and planner checks", () => {
  const input = healthyInput();
  input.upcoming.items = input.upcoming.items.filter((item) => item.status !== "scheduled");
  const snapshot = buildSystemHealth(input);
  assert.equal(snapshot.checks.find((c) => c.id === "next_publish")?.status, "fail");
  assert.equal(snapshot.checks.find((c) => c.id === "next_prepare")?.status, "fail");
  assert.equal(snapshot.overall, "down");
});

test("thin slate is a warning, not a failure", () => {
  const input = healthyInput();
  input.upcoming.items = input.upcoming.items.slice(0, 3);
  const snapshot = buildSystemHealth(input);
  assert.equal(snapshot.checks.find((c) => c.id === "next_publish")?.status, "warn");
  assert.equal(snapshot.checks.find((c) => c.id === "next_prepare")?.status, "warn");
  assert.equal(snapshot.overall, "degraded");
});

test("provider rate-limited hero run warns and error fails", () => {
  const partial = healthyInput();
  partial.hero.lastRun = {
    status: "partial",
    finishedAt: isoAgo(HOUR),
    provider: "gemini",
    providerError: "Gemini 429: quota exceeded",
  };
  const partialSnapshot = buildSystemHealth(partial);
  const partialCheck = partialSnapshot.checks.find((c) => c.id === "hero");
  assert.equal(partialCheck?.status, "warn");
  assert.match(partialCheck?.summary ?? "", /partial/);
  assert.equal(partialSnapshot.overall, "degraded");

  const error = healthyInput();
  error.hero.lastRun = {
    status: "error",
    finishedAt: isoAgo(HOUR),
    provider: "gemini",
    providerError: "all providers failed",
  };
  const errorSnapshot = buildSystemHealth(error);
  assert.equal(errorSnapshot.checks.find((c) => c.id === "hero")?.status, "fail");
  assert.equal(errorSnapshot.overall, "down");
});

test("stale hero refresh and missing trailer mappings fail", () => {
  const stale = healthyInput();
  stale.hero.lastRun = { status: "ok", finishedAt: isoAgo(40 * HOUR) };
  stale.hero.updatedAt = isoAgo(40 * HOUR);
  assert.equal(
    buildSystemHealth(stale).checks.find((c) => c.id === "hero")?.status,
    "fail",
  );

  const missing = healthyInput();
  missing.hero.slides[0].youtubeId = "";
  const check = buildSystemHealth(missing).checks.find((c) => c.id === "hero");
  assert.equal(check?.status, "fail");
  assert.match(check?.summary ?? "", /no valid YouTube trailer/);
});

test("stale or empty link monitor and stale audit are flagged", () => {
  const staleHealth = healthyInput();
  staleHealth.movies.lastRun = {
    startedAt: isoAgo(40 * HOUR),
    finishedAt: isoAgo(40 * HOUR),
    checked: 250,
  };
  assert.equal(
    buildSystemHealth(staleHealth).checks.find((c) => c.id === "movie_health")?.status,
    "fail",
  );

  const emptyRun = healthyInput();
  emptyRun.movies.lastRun = {
    startedAt: isoAgo(HOUR),
    finishedAt: isoAgo(HOUR),
    checked: 0,
    providerError: "YouTube unavailable",
  };
  assert.equal(
    buildSystemHealth(emptyRun).checks.find((c) => c.id === "movie_health")?.status,
    "fail",
  );

  const staleAudit = healthyInput();
  staleAudit.movies.lastAuditRun = {
    startedAt: isoAgo(40 * HOUR),
    finishedAt: isoAgo(40 * HOUR),
    checked: 8,
    unlisted: 0,
    suspects: 0,
  };
  assert.equal(
    buildSystemHealth(staleAudit).checks.find((c) => c.id === "movie_audit")?.status,
    "fail",
  );
});

test("pending audit decisions warn without failing the system", () => {
  const input = healthyInput();
  input.movies.counts = {
    ok: 230,
    dead: 0,
    unverified: 14,
    hidden: 8,
    pendingDecision: 8,
    pendingAudit: 8,
  };
  const snapshot = buildSystemHealth(input);
  assert.equal(snapshot.checks.find((c) => c.id === "movie_audit")?.status, "warn");
  assert.equal(snapshot.overall, "degraded");
});

test("scheduler heartbeat missing is unknown and stale is failure", () => {
  const missing = buildSystemHealth(healthyInput({ scheduler: null }));
  const missingCheck = missing.checks.find((c) => c.id === "scheduler");
  assert.equal(missingCheck?.status, "unknown");
  assert.equal(missing.overall, "degraded");

  const stale = healthyInput({
    scheduler: {
      lastTickAt: isoAgo(5 * HOUR),
      lastOkAt: isoAgo(5 * HOUR),
      lastTickOk: true,
      lastSource: "cloudflare-cron",
    },
  });
  const staleSnapshot = buildSystemHealth(stale);
  assert.equal(staleSnapshot.checks.find((c) => c.id === "scheduler")?.status, "fail");
  assert.equal(staleSnapshot.overall, "down");
});

test("failed scheduler tasks warn with task errors in evidence", () => {
  const input = healthyInput();
  input.scheduler = {
    lastTickAt: isoAgo(10 * MIN),
    lastOkAt: isoAgo(20 * MIN),
    lastTickOk: false,
    lastSource: "cloudflare-cron",
    lastTasks: [{ name: "prepare", ok: false, error: "GitHub 502" }],
  };
  const snapshot = buildSystemHealth(input);
  const check = snapshot.checks.find((c) => c.id === "scheduler");
  assert.equal(check?.status, "warn");
  assert.match(check?.detail ?? "", /GitHub 502/);
});

test("unavailable storage fails the system", () => {
  const snapshot = buildSystemHealth(healthyInput({ storage: "unavailable" }));
  assert.equal(snapshot.checks.find((c) => c.id === "storage")?.status, "fail");
  assert.equal(snapshot.overall, "down");
});

test("hero refresh gate uses 20h ok cadence and shorter failure retries", () => {
  const finishedRecently = isoAgo(10 * HOUR);
  const okGate = heroRefreshGate({ now: NOW, lastFinishedAt: finishedRecently, lastStatus: "ok" });
  assert.equal(okGate.due, false);
  assert.match(okGate.skipped ?? "", /10h/);
  assert.equal(
    heroRefreshGate({
      now: NOW,
      lastFinishedAt: isoAgo(HERO_REFRESH_OK_INTERVAL_MS + HOUR),
      lastStatus: "ok",
    }).due,
    true,
  );

  // Error retries after 3h instead of waiting the full 20h.
  assert.equal(
    heroRefreshGate({
      now: NOW,
      lastFinishedAt: isoAgo(HERO_REFRESH_ERROR_RETRY_MS + MIN),
      lastStatus: "error",
    }).due,
    true,
  );
  assert.equal(
    heroRefreshGate({
      now: NOW,
      lastFinishedAt: isoAgo(HERO_REFRESH_ERROR_RETRY_MS - MIN),
      lastStatus: "error",
    }).due,
    false,
  );

  // Provider-degraded partial retries after 6h.
  assert.equal(
    heroRefreshGate({
      now: NOW,
      lastFinishedAt: isoAgo(HERO_REFRESH_PARTIAL_RETRY_MS - MIN),
      lastStatus: "partial",
      providerError: "429",
    }).due,
    false,
  );
  assert.equal(
    heroRefreshGate({
      now: NOW,
      lastFinishedAt: isoAgo(HERO_REFRESH_PARTIAL_RETRY_MS + MIN),
      lastStatus: "partial",
      providerError: "429",
    }).due,
    true,
  );

  assert.equal(
    heroRefreshGate({ now: NOW, lastFinishedAt: isoAgo(MIN), lastStatus: "ok", force: true }).due,
    true,
  );
});

test("movie health gate retries failed empty runs after 2h", () => {
  const started = isoAgo(3 * HOUR);
  assert.equal(
    movieHealthGate({ now: NOW, lastStartedAt: started, lastChecked: 250 }).due,
    false,
  );
  assert.equal(
    movieHealthGate({ now: NOW, lastStartedAt: started, lastChecked: 0 }).due,
    true,
  );
  assert.equal(
    movieHealthGate({ now: NOW, lastStartedAt: isoAgo(21 * HOUR), lastChecked: 250 }).due,
    true,
  );
});

test("ops digest gate runs once per 20h and respects force", () => {
  assert.equal(
    opsDigestGate({ now: NOW, lastGeneratedAt: isoAgo(5 * HOUR) }).due,
    false,
  );
  assert.equal(
    opsDigestGate({ now: NOW, lastGeneratedAt: isoAgo(21 * HOUR) }).due,
    true,
  );
  assert.equal(
    opsDigestGate({ now: NOW, lastGeneratedAt: isoAgo(5 * HOUR), force: true }).due,
    true,
  );
});

test("heartbeat writes are throttled but flip immediately on failure", () => {
  const previous = { lastTickAt: isoAgo(30 * MIN), lastTickOk: true };
  assert.equal(shouldWriteHeartbeat({ now: NOW, previous, tickOk: true }), false);
  assert.equal(shouldWriteHeartbeat({ now: NOW, previous, tickOk: false }), true);
  assert.equal(
    shouldWriteHeartbeat({ now: NOW, previous: { lastTickAt: isoAgo(3 * HOUR), lastTickOk: true }, tickOk: true }),
    true,
  );
  assert.equal(shouldWriteHeartbeat({ now: NOW, previous: null, tickOk: true }), true);
  // Task evidence fills in a heartbeat that was stored without any tasks
  // (for example a manual probe with an empty body), even inside the 2h window.
  assert.equal(
    shouldWriteHeartbeat({
      now: NOW,
      previous: { lastTickAt: isoAgo(10 * MIN), lastTickOk: true, lastTasks: [] },
      tickOk: true,
      hasTasks: true,
    }),
    true,
  );
  assert.equal(
    shouldWriteHeartbeat({
      now: NOW,
      previous: {
        lastTickAt: isoAgo(10 * MIN),
        lastTickOk: true,
        lastTasks: [{ name: "publish", ok: true }],
      },
      tickOk: true,
      hasTasks: true,
    }),
    false,
  );
});

test("formatAge renders readable durations", () => {
  assert.equal(formatAge(30 * 1000), "just now");
  assert.equal(formatAge(45 * MIN), "45m");
  assert.equal(formatAge(90 * MIN), "1h 30m");
  assert.equal(formatAge(25 * HOUR), "1d 1h");
  assert.equal(formatAge(null), "never");
});
