// Admin "AI Activity Log": the 15-day history of refresh runs presented in
// 5W1H form (who did what, when, where, why and how).
//
// Pure module — type-only imports, no I/O — so tests can load it directly.
// lib/hero-store.ts owns storage; this file owns retention + the view shape.

import type { HeroRun } from "./hero-types";

/** History is kept for 15 days, then cleared automatically. */
export const RETENTION_DAYS = 15;
export const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

/**
 * Hard safety cap so the storage file cannot grow without bound even if a
 * burst of manual runs lands inside the retention window.
 */
export const MAX_RUNS = 60;

export function retentionCutoff(now: number): number {
  return now - RETENTION_MS;
}

/**
 * Keep only runs from the last 15 days, newest first, capped at MAX_RUNS.
 * Expects the newest-first order every store path already returns; entries
 * with an unparseable date are dropped (they cannot be placed in a
 * 15-day window anyway).
 */
export function pruneRuns<T extends { startedAt: string }>(runs: T[], now: number): T[] {
  const cutoff = retentionCutoff(now);
  const kept: T[] = [];
  for (const run of runs) {
    const at = Date.parse(run.startedAt);
    if (!Number.isFinite(at) || at < cutoff) continue;
    kept.push(run);
    if (kept.length >= MAX_RUNS) break;
  }
  return kept;
}

/** UTC day of a run (YYYY-MM-DD) for grouping; "unknown" if the date is bad. */
export function dayKey(iso: string): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "unknown";
  return new Date(at).toISOString().slice(0, 10);
}

function durationMs(startedAt: string, finishedAt: string): number {
  const start = Date.parse(startedAt);
  const end = Date.parse(finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, end - start);
}

/** Human trigger label; unknown triggers pass through untouched. */
export function triggerLabel(trigger: string): string {
  switch (trigger) {
    case "cron":
      return "Scheduled cron (GitHub Action)";
    case "manual":
      return "Admin pressed Run now";
    case "agent":
      return "Agent / API call";
    default:
      return trigger || "unknown trigger";
  }
}

/**
 * One run, flattened into the six questions the admin panel shows.
 * - who     → provider + model that did the work
 * - what    → trailer-refresh outcome counts
 * - when    → start / finish / duration
 * - where   → hero carousel scope + every slide that changed (or failed)
 * - why     → the trigger, plus provider/lock problems as a note
 * - how     → the pipeline used, plus per-slide reasons for the changes
 */
export type Activity5W1H = {
  id: string;
  day: string;
  who: { provider: string; model: string; label: string };
  what: { headline: string; total: number; replaced: number; kept: number; pinned: number; errors: number };
  when: { startedAt: string; finishedAt: string; durationMs: number };
  where: { scope: string; changed: Array<{ title: string; action: string; reason: string }> };
  why: { trigger: string; note?: string };
  how: { status: string; headline: string; details: string[] };
  /**
   * The full per-slide work log (every slide, not just the ones that changed):
   * what was proposed for it, what the guard rejected and the final call —
   * this is the "kya kaam kiya" list the panel expands.
   */
  work: Array<{
    title: string;
    action: string;
    reason: string;
    currentScore?: number;
    candidateScore?: number;
    proposed: Array<{ videoId: string; confidence: number; reason: string; source: string }>;
    rejected: Array<{ videoId: string; title?: string; channel?: string; reason: string }>;
  }>;
};

const WHO_LABELS: Record<string, string> = {
  search: "YouTube search (AI unavailable)",
  none: "No provider ran",
};

export function to5W1H(run: HeroRun): Activity5W1H {
  const provider = run.provider || "none";
  const model = run.model ?? "";
  const whoLabel = WHO_LABELS[provider] ?? (model ? `${provider} · ${model}` : provider);
  const kind = run.kind ?? "hero";

  const { total, replaced, kept, pinned, errors } = run.summary;
  const whatParts = [`${replaced} replaced`, `${kept} kept`];
  if (pinned > 0) {
    whatParts.push(
      `${pinned} ${kind === "dead-link" ? "unverified" : kind === "movie-audit" ? "suspect" : "pinned"}`,
    );
  }
  if (errors > 0) whatParts.push(`${errors} error(s)`);
  const whatHeadline =
    run.status === "locked"
      ? "Skipped — another refresh held the lock"
      : kind === "dead-link"
        ? `Dead-link check: ${total} checked · ${errors} dead · ${replaced} healed`
        : kind === "movie-audit"
          ? `Movie audit: ${total} checked · ${replaced} unlisted · ${pinned} suspect(s)`
          : `Trailer refresh: ${whatParts.join(" · ")}`;

  // Interesting slides only: anything that changed or failed. "kept" rows are
  // the majority and say nothing the summary counts do not already say.
  const changed = run.items
    .filter(
      (item) =>
        item.action === "replaced" ||
        item.action === "error" ||
        item.action === "skipped" ||
        item.action === "unlisted" ||
        item.action === "suspect",
    )
    .slice(0, 8)
    .map((item) => ({ title: item.title, action: item.action, reason: item.reason }));

  const note = run.providerError
    ? run.providerError
    : run.status === "locked"
      ? "A refresh was already running when this one was requested."
      : undefined;

  const howHeadline =
    kind === "dead-link"
      ? provider === "search"
        ? "YouTube search → re-upload guard → replace/hide decisions"
        : `AI re-upload search (${provider}) → re-upload guard → replace/hide decisions`
      : kind === "movie-audit"
        ? provider === "none" || provider === "rules"
          ? "Watch-link + language + title-match rules → unlist for admin review"
          : `Watch-link + language + title-match rules → ${provider} mismatch verdict → unlist for admin review`
        : provider === "search"
          ? "AI proposal failed → YouTube search fallback → verification guard"
          : `AI proposal (${provider}) → verification guard → replace/keep decisions`;

  const details = run.items
    .filter(
      (item) =>
        item.action === "replaced" ||
        item.action === "error" ||
        item.action === "unlisted",
    )
    .slice(0, 6)
    .map((item) => `${item.title}: ${item.reason}`);

  // Full per-slide log: every slide the run touched, what was offered for it
  // and what the guard threw out. Old records simply have no proposed list.
  const work = run.items.slice(0, 30).map((item) => ({
    title: item.title,
    action: item.action,
    reason: item.reason,
    currentScore: item.currentScore,
    candidateScore: item.candidateScore,
    proposed: (item.proposed ?? []).slice(0, 4).map((candidate) => ({
      videoId: candidate.videoId,
      confidence: candidate.confidence,
      reason: candidate.reason,
      source: candidate.source,
    })),
    rejected: item.rejected
      .slice(0, 4)
      .map((candidate) => ({
        videoId: candidate.videoId,
        title: candidate.title,
        channel: candidate.channel,
        reason: candidate.reason,
      })),
  }));

  return {
    id: run.id,
    day: dayKey(run.startedAt),
    who: { provider, model, label: whoLabel },
    what: {
      headline: whatHeadline,
      total,
      replaced,
      kept,
      pinned,
      errors,
    },
    when: {
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      durationMs: durationMs(run.startedAt, run.finishedAt),
    },
    where: {
      scope: run.scope ?? `Hero carousel · ${total} slide${total === 1 ? "" : "s"}`,
      changed,
    },
    why: { trigger: triggerLabel(run.trigger), note },
    how: { status: run.status, headline: howHeadline, details },
    work,
  };
}

/** Legacy hero runs have no kind field; they are hero refreshes. */
export type RunKind = NonNullable<HeroRun["kind"]>;

export function runKind(run: Pick<HeroRun, "kind">): RunKind {
  return run.kind ?? "hero";
}

/**
 * Newest run of one kind. The shared activity log interleaves hero refreshes
 * with dead-link and movie-audit runs; callers gating a specific automation
 * must not let another kind's run reset their timer.
 */
export function lastRunOfKind<T extends { kind?: HeroRun["kind"] }>(
  runs: T[],
  kind: RunKind,
): T | null {
  for (const run of runs) {
    if ((run.kind ?? "hero") === kind) return run;
  }
  return null;
}

/** Group activities into day buckets, newest day first. */
export function groupByDay(activities: Activity5W1H[]): Array<{ day: string; activities: Activity5W1H[] }> {
  const buckets = new Map<string, Activity5W1H[]>();
  for (const activity of activities) {
    const list = buckets.get(activity.day);
    if (list) list.push(activity);
    else buckets.set(activity.day, [activity]);
  }
  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([day, items]) => ({ day, activities: items }));
}
