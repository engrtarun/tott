import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_RUNS,
  RETENTION_DAYS,
  RETENTION_MS,
  dayKey,
  groupByDay,
  lastRunOfKind,
  pruneRuns,
  retentionCutoff,
  runKind,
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

test("lastRunOfKind ignores interleaved runs and treats legacy runs as hero", () => {
  const runs: HeroRun[] = [
    run({
      id: "dead-1",
      kind: "dead-link",
      startedAt: "2026-12-20T09:54:00.000Z",
    }),
    run({
      id: "audit-1",
      kind: "movie-audit",
      startedAt: "2026-12-20T03:38:00.000Z",
    }),
    // Legacy hero run from before the kind field existed.
    run({ id: "hero-legacy", startedAt: "2026-12-18T10:00:00.000Z", kind: undefined }),
    run({ id: "hero-2", kind: "hero", startedAt: "2026-12-17T10:00:00.000Z" }),
  ];
  assert.equal(runKind(runs[0]), "dead-link");
  assert.equal(runKind(runs[2]), "hero");
  assert.equal(lastRunOfKind(runs, "hero")?.id, "hero-legacy");
  assert.equal(lastRunOfKind(runs, "dead-link")?.id, "dead-1");
  assert.equal(lastRunOfKind(runs, "movie-audit")?.id, "audit-1");
  assert.equal(lastRunOfKind(runs.slice(0, 2), "hero"), null);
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

test("to5W1H keeps a full per-slide work log, including kept slides", () => {
  const activity = to5W1H(run());

  // Every slide appears — not just the ones that changed.
  assert.equal(activity.work.length, 3);
  assert.deepEqual(
    activity.work.map((slide) => slide.title),
    ["War 2", "Pathaan", "Alpha"],
  );
  assert.equal(activity.work[1].action, "kept");

  // Records written before the proposed log existed simply show an empty list.
  assert.deepEqual(activity.work[0].proposed, []);
  assert.deepEqual(activity.work[0].rejected, []);
});

test("work carries the proposals and rejections the provider produced", () => {
  const activity = to5W1H(
    run({
      summary: { total: 1, kept: 0, replaced: 1, pinned: 0, errors: 0 },
      items: [
        {
          id: "a",
          title: "War 2",
          action: "replaced",
          from: "oldId000000",
          to: "newId000000",
          currentScore: 80,
          candidateScore: 96,
          reason: "Replaced with a verified official trailer (96 vs 80)",
          rejected: [
            { videoId: "fanupload01", title: "War 2 trailer (fan)", channel: "FanChan", reason: "Not an official channel" },
          ],
          proposed: [
            { videoId: "newId000000", confidence: 0.94, reason: "Official Hindi trailer", source: "ai" },
            { videoId: "oldId000000", confidence: 0.4, reason: "Search fallback", source: "search" },
          ],
        },
      ],
    }),
  );

  const slide = activity.work[0];
  assert.equal(slide.currentScore, 80);
  assert.equal(slide.candidateScore, 96);
  assert.equal(slide.proposed.length, 2);
  assert.equal(slide.proposed[0].confidence, 0.94);
  assert.equal(slide.proposed[0].source, "ai");
  assert.equal(slide.proposed[1].source, "search");
  assert.equal(slide.rejected[0].channel, "FanChan");
  assert.match(slide.rejected[0].reason, /Not an official/);
});

test("work is capped so one bloated run cannot flood the panel", () => {
  const many = Array.from({ length: 40 }, (_, index) => ({
    id: `s${index}`,
    title: `Slide ${index}`,
    action: "kept" as const,
    reason: "Current trailer is still valid.",
    rejected: Array.from({ length: 8 }, (_, r) => ({ videoId: `v${r}`, reason: `rejected ${r}` })),
    proposed: Array.from({ length: 6 }, (_, p) => ({ videoId: `p${p}`, confidence: 0.5, reason: `prop ${p}`, source: "ai" as const })),
  }));
  const activity = to5W1H(run({ items: many, summary: { total: 40, kept: 40, replaced: 0, pinned: 0, errors: 0 } }));
  assert.equal(activity.work.length, 30, "slides capped at 30");
  assert.equal(activity.work[0].proposed.length, 4, "proposals capped at 4");
  assert.equal(activity.work[0].rejected.length, 4, "rejections capped at 4 in the view");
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
