import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_RUNS,
  RETENTION_DAYS,
  RETENTION_MS,
  dayKey,
  groupByDay,
  pruneRuns,
  retentionCutoff,
  to5W1H,
  triggerLabel,
} from "../lib/activity-log.ts";
import type { HeroRun } from "../lib/hero-types.ts";

const NOW = Date.parse("2026-12-15T12:00:00.000Z");

function run(overrides: Partial<HeroRun> = {}): HeroRun {
  return {
    id: "run-1",
    startedAt: "2026-12-14T11:32:27.000Z",
    finishedAt: "2026-12-14T11:33:32.000Z",
    trigger: "manual",
    provider: "groq",
    model: "openai/gpt-oss-120b",
    status: "ok",
    summary: { total: 3, kept: 1, replaced: 1, pinned: 0, errors: 1 },
    items: [
      {
        id: "a",
        title: "War 2",
        action: "replaced",
        reason: "Replaced with a verified official trailer (96 vs 80)",
        rejected: [],
      },
      {
        id: "b",
        title: "Pathaan",
        action: "kept",
        reason: "Current trailer is still the best match.",
        rejected: [],
      },
      {
        id: "c",
        title: "Alpha",
        action: "error",
        reason: "Current trailer failed the guard; no safe replacement found.",
        rejected: [],
      },
    ],
    ...overrides,
  };
}

test("retention is exactly 15 days", () => {
  assert.equal(RETENTION_DAYS, 15);
  assert.equal(retentionCutoff(NOW), NOW - 15 * 24 * 60 * 60 * 1000);
  assert.equal(RETENTION_MS, 15 * 24 * 60 * 60 * 1000);
});

test("pruneRuns drops anything older than the window", () => {
  const fresh = run({ id: "fresh", startedAt: new Date(NOW - 24 * 60 * 60 * 1000).toISOString() });
  const boundary = run({ id: "boundary", startedAt: new Date(NOW - RETENTION_MS).toISOString() });
  const stale = run({ id: "stale", startedAt: new Date(NOW - RETENTION_MS - 1).toISOString() });

  const pruned = pruneRuns([fresh, boundary, stale], NOW);
  assert.deepEqual(
    pruned.map((entry) => entry.id),
    ["fresh", "boundary"],
    "15-day boundary stays, older goes",
  );
});

test("pruneRuns keeps newest-first order and caps the burst", () => {
  const runs = Array.from({ length: MAX_RUNS + 10 }, (_, index) =>
    run({ id: `r${index}`, startedAt: new Date(NOW - index * 1000).toISOString() }),
  );
  const pruned = pruneRuns(runs, NOW);
  assert.equal(pruned.length, MAX_RUNS);
  assert.equal(pruned[0].id, "r0");
  assert.equal(pruned[MAX_RUNS - 1].id, `r${MAX_RUNS - 1}`);
});

test("pruneRuns drops entries whose date cannot be parsed", () => {
  const broken = run({ id: "broken", startedAt: "not-a-date" });
  assert.deepEqual(pruneRuns([broken, run()], NOW).map((entry) => entry.id), ["run-1"]);
});

test("dayKey is the UTC day of the run", () => {
  assert.equal(dayKey("2026-12-14T11:32:27.000Z"), "2026-12-14");
  assert.equal(dayKey("2026-12-14T23:59:59.999Z"), "2026-12-14");
  assert.equal(dayKey("bad-date"), "unknown");
});

test("trigger labels translate the known triggers", () => {
  assert.equal(triggerLabel("cron"), "Scheduled cron (GitHub Action)");
  assert.equal(triggerLabel("manual"), "Admin pressed Run now");
  assert.equal(triggerLabel("agent"), "Agent / API call");
  assert.equal(triggerLabel("something-new"), "something-new");
});

test("to5W1H fills all six questions from a run", () => {
  const activity = to5W1H(run());

  // Who: provider + model
  assert.equal(activity.who.provider, "groq");
  assert.equal(activity.who.label, "groq · openai/gpt-oss-120b");

  // What: the outcome counts
  assert.match(activity.what.headline, /1 replaced · 1 kept/);
  assert.match(activity.what.headline, /1 error\(s\)/);
  assert.equal(activity.what.total, 3);

  // When: start, finish, duration (11:32:27 -> 11:33:32 = 65s)
  assert.equal(activity.when.durationMs, 65_000);

  // Where: scope + only the slides that changed or failed
  assert.equal(activity.where.scope, "Hero carousel · 3 slides");
  assert.deepEqual(
    activity.where.changed.map((entry) => entry.title),
    ["War 2", "Alpha"],
    "kept slides are not listed as changed",
  );

  // Why: trigger label, no note on a clean run
  assert.equal(activity.why.trigger, "Admin pressed Run now");
  assert.equal(activity.why.note, undefined);

  // How: pipeline + per-slide reasons for replaced/error only
  assert.equal(activity.how.status, "ok");
  assert.match(activity.how.headline, /AI proposal \(groq\)/);
  assert.equal(activity.how.details.length, 2);
  assert.match(activity.how.details[0], /^War 2: Replaced/);
  assert.equal(activity.day, "2026-12-14");
});

test("to5W1H surfaces provider failures as the why-note", () => {
  const activity = to5W1H(
    run({ status: "partial", providerError: "groq (openai/gpt-oss-120b): Groq 429: rate limited" }),
  );
  assert.equal(activity.why.note, "groq (openai/gpt-oss-120b): Groq 429: rate limited");
  assert.equal(activity.how.status, "partial");
});

test("a locked run reads as skipped in what and why", () => {
  const activity = to5W1H(run({ status: "locked", provider: "none", summary: { total: 0, kept: 0, replaced: 0, pinned: 0, errors: 0 } }));
  assert.match(activity.what.headline, /Skipped/);
  assert.match(activity.why.note ?? "", /already running/);
});

test("a search-fallback run names the search path", () => {
  const activity = to5W1H(run({ provider: "search", model: undefined }));
  assert.equal(activity.who.label, "YouTube search (AI unavailable)");
  assert.match(activity.how.headline, /YouTube search fallback/);
});

test("groupByDay buckets newest day first and keeps run order", () => {
  const older = to5W1H(run({ id: "old", startedAt: "2026-12-13T10:00:00.000Z" }));
  const newerA = to5W1H(run({ id: "new-a", startedAt: "2026-12-14T11:00:00.000Z" }));
  const newerB = to5W1H(run({ id: "new-b", startedAt: "2026-12-14T09:00:00.000Z" }));

  const groups = groupByDay([newerA, newerB, older]);
  assert.deepEqual(
    groups.map((group) => group.day),
    ["2026-12-14", "2026-12-13"],
  );
  assert.deepEqual(
    groups[0].activities.map((entry) => entry.id),
    ["new-a", "new-b"],
    "runs inside a day keep their newest-first order",
  );
});
