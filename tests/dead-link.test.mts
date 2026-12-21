import assert from "node:assert/strict";
import test from "node:test";
import {
  FULL_MOVIE_MIN_SECONDS,
  REUPLOAD_ACCEPT_SCORE,
  effectiveVideoId,
  healthCounts,
  isCatalogVideoCheckable,
  isMovieHidden,
  needsDecision,
  resolveCatalogVideoId,
  verifyReupload,
  withCarriedAuditState,
  type MovieAuditRun,
  type MovieHealthEntry,
  type ReuploadMeta,
} from "../lib/dead-link.ts";
import { to5W1H } from "../lib/activity-log.ts";
import type { HeroRun } from "../lib/hero-types.ts";

const movie = { id: "5DIVobt06Eg", title: "Uri: The Surgical Strike", year: 2019 };
const studio = "RSVP Movies";

function meta(overrides: Partial<ReuploadMeta> = {}): ReuploadMeta {
  return {
    videoId: "abc123DEF45",
    title: "Uri The Surgical Strike 2019 Full Movie",
    channel: "Some Uploads",
    durationSeconds: 130 * 60,
    playable: true,
    embeddable: true,
    ...overrides,
  };
}

test("resolveCatalogVideoId strips relist suffixes and keeps real ids", () => {
  assert.equal(resolveCatalogVideoId("5DIVobt06Eg"), "5DIVobt06Eg");
  assert.equal(resolveCatalogVideoId("ePO5M5DE01I_1"), "ePO5M5DE01I");
  assert.equal(resolveCatalogVideoId("ePO5M5DE01I_12"), "ePO5M5DE01I");
  // Upcoming slugs are not YouTube ids.
  assert.equal(resolveCatalogVideoId("stree2"), "stree2");
});

test("isCatalogVideoCheckable only accepts 11-character ids", () => {
  assert.equal(isCatalogVideoCheckable("5DIVobt06Eg"), true);
  assert.equal(isCatalogVideoCheckable("ePO5M5DE01I_1"), true);
  assert.equal(isCatalogVideoCheckable("stree2"), false);
  assert.equal(isCatalogVideoCheckable("tigervspathaan-upcoming"), false);
});

test("verifyReupload accepts a long full-movie upload of the right title", () => {
  const verdict = verifyReupload(movie, meta({ channel: studio }));
  assert.equal(verdict.accepted, true, verdict.failures.join("; "));
  assert.ok(verdict.score >= REUPLOAD_ACCEPT_SCORE);
  assert.equal(verdict.failures.length, 0);
});

test("verifyReupload rejects trailers even when they mention the title", () => {
  const verdict = verifyReupload(
    movie,
    meta({ title: "Uri The Surgical Strike - Official Trailer", durationSeconds: 150 }),
  );
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.failures.some((failure) => failure.includes("trailer")));
});

test("verifyReupload rejects videos that are too short to be a movie", () => {
  const verdict = verifyReupload(
    movie,
    meta({ durationSeconds: FULL_MOVIE_MIN_SECONDS - 60 }),
  );
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.failures.some((failure) => failure.includes("too short")));
});

test("verifyReupload rejects a different movie with a similar runtime", () => {
  const verdict = verifyReupload(movie, meta({ title: "Shershaah 2021 Full Movie" }));
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.failures.some((failure) => failure.includes("missing")));
});

test("verifyReupload rejects multi-part uploads", () => {
  const verdict = verifyReupload(
    movie,
    meta({ title: "Uri The Surgical Strike Full Movie Part 1" }),
  );
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.failures.some((failure) => failure.includes("part")));
});

test("verifyReupload rejects dead or non-embeddable videos", () => {
  const dead = verifyReupload(movie, meta({ playable: false, error: "private video" }));
  assert.equal(dead.accepted, false);
  assert.ok(dead.failures.includes("private video"));

  const blocked = verifyReupload(movie, meta({ embeddable: false }));
  assert.equal(blocked.accepted, false);
  assert.ok(blocked.failures.some((failure) => failure.includes("embedding")));
});

test("verifyReupload rejects a weak match below the score threshold", () => {
  // Bare title, short-ish runtime, no year, no studio: accepted words but low score.
  const verdict = verifyReupload(
    { id: "x", title: "Stree" },
    meta({
      title: "Stree",
      channel: "Random Channel",
      durationSeconds: 50 * 60,
    }),
  );
  assert.equal(verdict.accepted, false);
  assert.ok(verdict.failures.some((failure) => failure.includes("score")));
});

function entry(overrides: Partial<MovieHealthEntry> = {}): MovieHealthEntry {
  return {
    id: "5DIVobt06Eg",
    title: "Uri",
    videoId: "5DIVobt06Eg",
    status: "ok",
    reason: "Playable and embeddable",
    checkedAt: new Date().toISOString(),
    decision: "pending",
    ...overrides,
  };
}

test("isMovieHidden hides dead links until a human decides", () => {
  assert.equal(isMovieHidden(undefined), false);
  assert.equal(isMovieHidden(entry()), false);

  const dead = entry({ status: "dead", reason: "removed" });
  assert.equal(isMovieHidden(dead), true);
  assert.equal(isMovieHidden({ ...dead, decision: "hide" }), true);
  assert.equal(isMovieHidden({ ...dead, decision: "keep" }), false);
  // A healed movie always shows — it plays through the replacement id.
  assert.equal(
    isMovieHidden({
      ...dead,
      replacement: {
        videoId: "abc123DEF45",
        title: "Uri Full Movie",
        channel: "Uploads",
        durationSeconds: 7800,
        score: 80,
        reason: "search",
        source: "search",
        foundAt: new Date().toISOString(),
      },
    }),
    false,
  );
  // Unverified is not dead: never hide on a failed check.
  assert.equal(isMovieHidden(entry({ status: "unverified" })), false);
});

test("needsDecision only flags dead entries with no replacement and no call", () => {
  const dead = entry({ status: "dead" });
  assert.equal(needsDecision(dead), true);
  assert.equal(needsDecision({ ...dead, decision: "keep" }), false);
  assert.equal(needsDecision({ ...dead, decision: "hide" }), false);
  assert.equal(needsDecision(entry()), false);
});

test("effectiveVideoId prefers the verified replacement", () => {
  assert.equal(effectiveVideoId("ePO5M5DE01I_1"), "ePO5M5DE01I");
  assert.equal(
    effectiveVideoId("ePO5M5DE01I_1", entry({
      replacement: {
        videoId: "abc123DEF45",
        title: "Full Movie",
        channel: "Uploads",
        durationSeconds: 7800,
        score: 80,
        reason: "search",
        source: "search",
        foundAt: new Date().toISOString(),
      },
    })),
    "abc123DEF45",
  );
});

test("healthCounts separates healed, hidden and pending decisions", () => {
  const replacement = {
    videoId: "abc123DEF45",
    title: "Full Movie",
    channel: "Uploads",
    durationSeconds: 7800,
    score: 80,
    reason: "search",
    source: "search" as const,
    foundAt: new Date().toISOString(),
  };
  const counts = healthCounts([
    entry({ id: "a" }),
    entry({ id: "b", status: "dead" }),
    entry({ id: "c", status: "dead", replacement }),
    entry({ id: "d", status: "dead", decision: "keep" }),
    entry({ id: "e", status: "dead", decision: "hide" }),
    entry({ id: "f", status: "unverified" }),
  ]);
  assert.deepEqual(counts, {
    ok: 1,
    dead: 3,
    healed: 1,
    unverified: 1,
    hidden: 2,
    pendingDecision: 1,
  });
});

test("healthCounts counts audit-unlisted pending titles even when status is ok or unverified", () => {
  const audit = {
    unlisted: true,
    findings: [{ kind: "english-only" as const, detail: "No Hindi audio signal" }],
    checkedAt: new Date().toISOString(),
  };
  const counts = healthCounts([
    entry({ id: "audit-ok", status: "ok", audit }),
    entry({ id: "audit-ok-kept", status: "ok", decision: "keep", audit }),
    entry({ id: "audit-unverified", status: "unverified", audit }),
    entry({ id: "audit-unverified-hidden", status: "unverified", decision: "hide", audit }),
  ]);
  assert.deepEqual(counts, {
    ok: 2,
    dead: 0,
    healed: 0,
    unverified: 2,
    hidden: 3,
    pendingDecision: 2,
  });
});

test("withCarriedAuditState keeps the last audit summary and rotating cursor", () => {
  const auditRun: MovieAuditRun = {
    id: "audit-1",
    startedAt: "2026-12-20T04:00:00.000Z",
    finishedAt: "2026-12-20T04:05:00.000Z",
    trigger: "schedule",
    checked: 269,
    unlisted: 18,
    restored: 0,
    suspects: 0,
    provider: "groq",
    items: [],
  };
  const carried = withCarriedAuditState(
    {
      updatedAt: "2026-12-20T09:54:47.834Z",
      movies: {},
    },
    { lastAuditRun: auditRun, auditCursor: 17 },
  );
  assert.equal(carried.lastAuditRun, auditRun);
  assert.equal(carried.auditCursor, 17);

  // Cursor 0 is valid and must not be dropped; a fresh state stays clean.
  const zero = withCarriedAuditState({ updatedAt: "2026-12-21T00:00:00.000Z", movies: {} }, { auditCursor: 0 });
  assert.equal(zero.auditCursor, 0);
  assert.equal(zero.lastAuditRun, undefined);

  const fresh = withCarriedAuditState({ updatedAt: "2026-12-21T00:00:00.000Z", movies: {} }, null);
  assert.equal("lastAuditRun" in fresh, false);
  assert.equal("auditCursor" in fresh, false);
});

test("to5W1H labels a dead-link run with its own scope and workflow", () => {
  const run: HeroRun = {
    id: "run-1",
    startedAt: "2026-12-16T04:00:00.000Z",
    finishedAt: "2026-12-16T04:03:00.000Z",
    trigger: "cron",
    provider: "groq",
    model: "openai/gpt-oss-120b",
    kind: "dead-link",
    scope: "Movie catalog · 220 titles",
    status: "partial",
    summary: { total: 220, kept: 218, replaced: 1, pinned: 0, errors: 1 },
    items: [],
  };
  const view = to5W1H(run);
  assert.equal(view.what.headline, "Dead-link check: 220 checked · 1 dead · 1 healed");
  assert.equal(view.where.scope, "Movie catalog · 220 titles");
  assert.ok(view.how.headline.includes("re-upload guard"));
});
