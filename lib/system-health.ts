// System reliability rules ("trust model") for TOTT automations.
//
// Pure module: no I/O or runtime imports so `node --test` can load it
// directly. lib/system-health-run.ts gathers live state and passes it here;
// /api/ops/health and the admin Health page render the resulting snapshot.
//
// Every check verifies an outcome (is the next slate actually ready? are hero
// trailers mapped? did the link monitor run recently?) instead of trusting a
// scheduler log line. Freshness SLAs turn silent failures into red checks.

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export const HERO_REFRESH_OK_INTERVAL_MS = 20 * HOUR_MS;
export const HERO_REFRESH_ERROR_RETRY_MS = 3 * HOUR_MS;
export const HERO_REFRESH_PARTIAL_RETRY_MS = 6 * HOUR_MS;
export const HERO_REFRESH_LOCKED_RETRY_MS = 1 * HOUR_MS;
export const HERO_STALE_MS = 30 * HOUR_MS;
export const HERO_TRAILER_TRUST_MS = 72 * HOUR_MS;
export const HERO_STATE_STALE_MS = 48 * HOUR_MS;

export const MOVIE_HEALTH_OK_INTERVAL_MS = 20 * HOUR_MS;
export const MOVIE_HEALTH_ERROR_RETRY_MS = 2 * HOUR_MS;
export const MOVIE_HEALTH_STALE_MS = 30 * HOUR_MS;

export const MOVIE_AUDIT_STALE_MS = 30 * HOUR_MS;
export const OPS_DIGEST_INTERVAL_MS = 20 * HOUR_MS;
export const OPS_DIGEST_STALE_MS = 30 * HOUR_MS;

export const SCHEDULER_STALE_MS = 4 * HOUR_MS;
export const HEARTBEAT_WRITE_INTERVAL_MS = 2 * HOUR_MS;

export const MIN_SLATE_SIZE = 7;

function parseMs(value: string | number | Date | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function formatAge(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "never";
  const safe = Math.max(0, ms);
  if (safe < MINUTE_MS) return "just now";
  const minutes = Math.round(safe / MINUTE_MS);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const restMin = minutes % 60;
  if (hours < 24) return restMin > 0 ? `${hours}h ${restMin}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours > 0 ? `${days}d ${restHours}h` : `${days}d`;
}

export type GateDecision = {
  due: boolean;
  skipped?: string;
  nextAt?: string;
};

/** When the automatic hero refresh should next be allowed to run. */
export function heroRefreshGate(input: {
  now: number;
  lastFinishedAt?: string | null;
  lastStatus?: string | null;
  providerError?: string | null;
  force?: boolean;
}): GateDecision {
  if (input.force) return { due: true };
  const finished = parseMs(input.lastFinishedAt);
  if (finished === null) return { due: true };

  let interval = HERO_REFRESH_OK_INTERVAL_MS;
  let label = "Last refresh completed recently";
  if (input.lastStatus === "error") {
    interval = HERO_REFRESH_ERROR_RETRY_MS;
    label = "Last refresh failed";
  } else if (input.lastStatus === "partial" && input.providerError) {
    interval = HERO_REFRESH_PARTIAL_RETRY_MS;
    label = "Last refresh was partial (provider issue)";
  } else if (input.lastStatus === "partial") {
    interval = HERO_REFRESH_PARTIAL_RETRY_MS;
    label = "Last refresh was partial";
  } else if (input.lastStatus === "locked") {
    interval = HERO_REFRESH_LOCKED_RETRY_MS;
    label = "Last refresh was locked";
  }

  const elapsed = Math.max(0, input.now - finished);
  const nextAt = finished + interval;
  if (elapsed < interval) {
    return {
      due: false,
      skipped: `${label}; next automatic refresh in about ${formatAge(nextAt - input.now)}.`,
      nextAt: new Date(nextAt).toISOString(),
    };
  }
  return { due: true };
}

/** When the daily dead-link check should next be allowed to run. */
export function movieHealthGate(input: {
  now: number;
  lastStartedAt?: string | null;
  lastChecked?: number | null;
  force?: boolean;
}): GateDecision {
  if (input.force) return { due: true };
  const started = parseMs(input.lastStartedAt);
  if (started === null) return { due: true };
  const failedCheck = !input.lastChecked || input.lastChecked <= 0;
  const interval = failedCheck ? MOVIE_HEALTH_ERROR_RETRY_MS : MOVIE_HEALTH_OK_INTERVAL_MS;
  const elapsed = Math.max(0, input.now - started);
  const nextAt = started + interval;
  if (elapsed < interval) {
    return {
      due: false,
      skipped: failedCheck
        ? "Last check did not verify any links; retrying in about " + formatAge(nextAt - input.now) + "."
        : "Last link check was under 20 hours ago.",
      nextAt: new Date(nextAt).toISOString(),
    };
  }
  return { due: true };
}

/** The daily ops brief is generated at most once per 20 hours by cron. */
export function opsDigestGate(input: {
  now: number;
  lastGeneratedAt?: string | null;
  force?: boolean;
}): GateDecision {
  if (input.force) return { due: true };
  const generated = parseMs(input.lastGeneratedAt);
  if (generated === null) return { due: true };
  const elapsed = Math.max(0, input.now - generated);
  const nextAt = generated + OPS_DIGEST_INTERVAL_MS;
  if (elapsed < OPS_DIGEST_INTERVAL_MS) {
    return {
      due: false,
      skipped: "Ops brief was generated under 20 hours ago.",
      nextAt: new Date(nextAt).toISOString(),
    };
  }
  return { due: true };
}

/**
 * Avoid writing a heartbeat commit on every 15-minute tick. We persist when
 * there is no previous heartbeat, when health flips (ok <-> failed), or once
 * every two hours so the stored timestamp can never be much older than SLA.
 */
export function shouldWriteHeartbeat(input: {
  now: number;
  previous?: {
    lastTickAt?: string | null;
    lastTickOk?: boolean;
    lastTasks?: unknown[];
  } | null;
  tickOk: boolean;
  /** Incoming task evidence; a stored heartbeat without tasks is incomplete. */
  hasTasks?: boolean;
}): boolean {
  const previous = input.previous;
  if (!previous) return true;
  const last = parseMs(previous.lastTickAt);
  if (last === null) return true;
  if (typeof previous.lastTickOk === "boolean" && previous.lastTickOk !== input.tickOk) {
    return true;
  }
  // A heartbeat without per-task evidence (for example a manual probe that
  // posted an empty body) is replaced as soon as a tick brings real tasks.
  if (input.hasTasks && Array.isArray(previous.lastTasks) && previous.lastTasks.length === 0) {
    return true;
  }
  return input.now - last >= HEARTBEAT_WRITE_INTERVAL_MS;
}

export type SystemCheckStatus = "ok" | "warn" | "fail" | "unknown";

export type SystemCheck = {
  id:
    | "next_publish"
    | "next_prepare"
    | "hero"
    | "movie_health"
    | "movie_audit"
    | "ops_digest"
    | "scheduler"
    | "storage";
  label: string;
  status: SystemCheckStatus;
  summary: string;
  detail?: string;
  slaHours?: number;
  lastSuccessAt?: string | null;
  ageMinutes?: number | null;
  nextDueAt?: string | null;
  evidence: string[];
};

export type SystemHealthSnapshot = {
  generatedAt: string;
  overall: "healthy" | "degraded" | "down";
  summary: { ok: number; warn: number; fail: number; unknown: number };
  checks: SystemCheck[];
};

export type SystemHealthInput = {
  now: number;
  storage: string;
  upcoming: {
    items: Array<{
      title: string;
      status: string;
      publishAt?: string | null;
      publishedAt?: string | null;
    }>;
    minSlateSize?: number;
    lastPrepareRun?: {
      status?: string | null;
      trigger?: string | null;
      startedAt?: string | null;
      finishedAt?: string | null;
      targetPublishAt?: string | null;
      accepted?: number | null;
      rejected?: number | null;
      error?: string | null;
    } | null;
    lastPublishRun?: {
      status?: string | null;
      finishedAt?: string | null;
      startedAt?: string | null;
      published?: number | null;
    } | null;
  };
  hero: {
    itemCount: number;
    updatedAt?: string | null;
    slides: Array<{
      id: string;
      title: string;
      youtubeId?: string | null;
      verifiedAt?: string | null;
      pinned?: boolean;
    }>;
    lastRun?: {
      status?: string | null;
      finishedAt?: string | null;
      startedAt?: string | null;
      provider?: string | null;
      providerError?: string | null;
      replaced?: number | null;
      kept?: number | null;
    } | null;
    /** Daily slate summary (release stages + upcoming expiries). */
    slate?: {
      stages?: Record<string, number>;
      expiringSoon?: Array<{ title: string; daysLeft: number }>;
    } | null;
  };
  movies: {
    lastRun?: {
      startedAt?: string | null;
      finishedAt?: string | null;
      checked?: number | null;
      ok?: number | null;
      dead?: number | null;
      healed?: number | null;
      unverified?: number | null;
      hidden?: number | null;
      provider?: string | null;
      providerError?: string | null;
    } | null;
    lastAuditRun?: {
      startedAt?: string | null;
      finishedAt?: string | null;
      checked?: number | null;
      unlisted?: number | null;
      restored?: number | null;
      suspects?: number | null;
      provider?: string | null;
      providerError?: string | null;
    } | null;
    counts?: {
      ok?: number;
      dead?: number;
      unverified?: number;
      hidden?: number;
      pendingDecision?: number;
      pendingAudit?: number;
    } | null;
    /** Active policy/playability restriction counts by kind. */
    restrictions?: Record<string, number> | null;
  };
  digest?: { generatedAt?: string | null; source?: string | null; trigger?: string | null } | null;
  scheduler?: {
    lastTickAt?: string | null;
    lastOkAt?: string | null;
    lastTickOk?: boolean;
    lastSource?: string | null;
    lastTrigger?: string | null;
    lastTasks?: Array<{ name: string; ok: boolean; skipped?: boolean; note?: string; error?: string }>;
  } | null;
};

const STATUS_RANK: Record<SystemCheckStatus, number> = { ok: 0, unknown: 1, warn: 2, fail: 3 };

function worse(a: SystemCheckStatus, b: SystemCheckStatus): SystemCheckStatus {
  return STATUS_RANK[b] > STATUS_RANK[a] ? b : a;
}

function ageMinutes(now: number, iso: string | null | undefined): number | null {
  const ms = parseMs(iso);
  if (ms === null) return null;
  return Math.max(0, Math.round((now - ms) / MINUTE_MS));
}

function checkStorage(input: SystemHealthInput): SystemCheck {
  const storage = input.storage || "unknown";
  const unavailable = storage === "unavailable" || storage === "error" || storage === "unknown";
  return {
    id: "storage",
    label: "Runtime storage",
    status: unavailable ? "fail" : "ok",
    summary: unavailable
      ? "Writable state storage is unavailable"
      : `Automation state is stored via ${storage}`,
    ...(unavailable
      ? { detail: "Next on ToTT, hero and health automation need MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO to persist state." }
      : {}),
    evidence: [`storage: ${storage}`],
  };
}

function checkNextPublish(input: SystemHealthInput): SystemCheck {
  const items = input.upcoming.items;
  const scheduled = items
    .filter((item) => item.status === "scheduled")
    .map((item) => ({ ...item, at: parseMs(item.publishAt) }))
    .filter((item): item is typeof item & { at: number } => item.at !== null)
    .sort((a, b) => a.at - b.at);
  const overdue = scheduled.filter((item) => item.at <= input.now);
  const upcoming = scheduled.find((item) => item.at > input.now) ?? null;
  const publishedAts = items
    .filter((item) => item.status === "published")
    .map((item) => parseMs(item.publishedAt))
    .filter((ms): ms is number => ms !== null)
    .sort((a, b) => b - a);
  const lastSuccessAt =
    input.upcoming.lastPublishRun?.finishedAt ??
    (publishedAts.length > 0 ? new Date(publishedAts[0]).toISOString() : null);

  const evidence: string[] = [
    `queue: ${items.length} total, ${scheduled.length} scheduled, ${items.filter((i) => i.status === "published").length} published`,
    `overdue: ${overdue.length}`,
  ];
  if (upcoming) evidence.push(`nextPublishAt: ${new Date(upcoming.at).toISOString()}`);
  if (input.upcoming.lastPublishRun?.finishedAt) {
    evidence.push(
      `last publish run: ${input.upcoming.lastPublishRun.status ?? "unknown"} at ${input.upcoming.lastPublishRun.finishedAt}`,
    );
  }

  if (overdue.length > 0) {
    const names = overdue.slice(0, 4).map((item) => item.title).join(", ");
    return {
      id: "next_publish",
      label: "Next on ToTT publish",
      status: "fail",
      summary: `${overdue.length} scheduled title(s) are past their publish time`,
      detail: `Due titles: ${names}${overdue.length > 4 ? ` +${overdue.length - 4} more` : ""}. The lazy publish backstop runs on page views; the scheduler should publish within 15 minutes.`,
      slaHours: 24,
      lastSuccessAt,
      ageMinutes: ageMinutes(input.now, lastSuccessAt),
      nextDueAt: new Date(overdue[0].at).toISOString(),
      evidence,
    };
  }

  if (scheduled.length === 0) {
    return {
      id: "next_publish",
      label: "Next on ToTT publish",
      status: "fail",
      summary: "No Next on ToTT titles are scheduled",
      detail: "The queue has no scheduled titles, so the next drop would be empty unless the planner recovers.",
      slaHours: 24,
      lastSuccessAt,
      ageMinutes: ageMinutes(input.now, lastSuccessAt),
      evidence,
    };
  }

  const minSlate = input.upcoming.minSlateSize ?? MIN_SLATE_SIZE;
  const nextAt = upcoming ? new Date(upcoming.at).toISOString() : null;
  const wait = upcoming ? formatAge(upcoming.at - input.now) : "-";
  const thin = scheduled.length < minSlate;
  return {
    id: "next_publish",
    label: "Next on ToTT publish",
    status: thin ? "warn" : "ok",
    summary: thin
      ? `Thin slate: ${scheduled.length} of ${minSlate} titles scheduled${nextAt ? ` for ${nextAt}` : ""}`
      : `Next drop ready: ${scheduled.length} title(s) at ${nextAt} (in ${wait})`,
    ...(thin ? { detail: "A full slate needs at least 7 verified titles; the planner will try to refill it." } : {}),
    slaHours: 24,
    lastSuccessAt,
    ageMinutes: ageMinutes(input.now, lastSuccessAt),
    nextDueAt: nextAt,
    evidence,
  };
}

function checkNextPrepare(input: SystemHealthInput): SystemCheck {
  const scheduled = input.upcoming.items.filter((item) => item.status === "scheduled");
  const last = input.upcoming.lastPrepareRun ?? null;
  const ratio =
    last && typeof last.accepted === "number" && typeof last.rejected === "number"
      ? `accepted ${last.accepted}, rejected ${last.rejected}`
      : "no result counts";
  const evidence: string[] = [];
  if (last) {
    evidence.push(
      `last prepare: ${last.status ?? "unknown"} at ${last.finishedAt ?? last.startedAt ?? "unknown"} (${ratio})`,
    );
    if (last.targetPublishAt) evidence.push(`prepared target: ${last.targetPublishAt}`);
  } else {
    evidence.push("last prepare: never");
  }
  evidence.push(`scheduled now: ${scheduled.length}`);
  const lastFailed = last?.status === "error";
  const lastOk = last?.status === "ok";
  const lastSuccessAt = lastOk ? last?.finishedAt ?? last?.startedAt ?? null : null;
  const lastFailedRecently =
    lastFailed && (() => {
      const at = parseMs(last?.finishedAt ?? last?.startedAt);
      return at !== null && input.now - at < 24 * HOUR_MS;
    })();

  if (scheduled.length === 0) {
    return {
      id: "next_prepare",
      label: "Next on ToTT planner",
      status: "fail",
      summary: lastFailed
        ? "Next slate is not prepared (last planner run failed)"
        : "Next slate is not prepared",
      detail: lastFailed
        ? `Planner failed at ${last?.finishedAt ?? last?.startedAt ?? "recently"}${last?.error ? `: ${last.error}` : ""}. It retries automatically; no titles are queued for the next drop.`
        : "The planner has not produced a verified slate for the next drop.",
      slaHours: 24,
      lastSuccessAt,
      ageMinutes: ageMinutes(input.now, lastSuccessAt),
      ...(last?.targetPublishAt ? { nextDueAt: last.targetPublishAt } : {}),
      evidence,
    };
  }

  const minSlate = input.upcoming.minSlateSize ?? MIN_SLATE_SIZE;
  const thin = scheduled.length < minSlate;
  let status: SystemCheckStatus = thin ? "warn" : "ok";
  let summary = thin
    ? `Thin slate: ${scheduled.length} of ${minSlate} titles scheduled`
    : `Next slate ready: ${scheduled.length} verified title(s) queued`;
  let detail: string | undefined = thin
    ? "The planner can refill with verified titles before the next drop."
    : undefined;

  if (lastFailedRecently) {
    status = worse(status, "warn");
    summary = scheduled.length === 0
      ? summary
      : `Last planner attempt failed, but ${scheduled.length} title(s) are still queued`;
    detail = `Planner error: ${last?.error ?? "see activity log"}.`;
  }

  return {
    id: "next_prepare",
    label: "Next on ToTT planner",
    status,
    summary,
    ...(detail ? { detail } : {}),
    slaHours: 24,
    lastSuccessAt,
    ageMinutes: ageMinutes(input.now, lastSuccessAt),
    evidence,
  };
}

function checkHero(input: SystemHealthInput): SystemCheck {
  const run = input.hero.lastRun ?? null;
  const slides = input.hero.slides;
  const evidence: string[] = [`slides: ${input.hero.itemCount}`];
  if (input.hero.slate) {
    const stages = Object.entries(input.hero.slate.stages ?? {})
      .filter(([, count]) => typeof count === "number" && count > 0)
      .map(([stage, count]) => `${count} ${stage}`);
    if (stages.length > 0) evidence.push(`slate stages: ${stages.join(", ")}`);
    const expiring = input.hero.slate.expiringSoon ?? [];
    if (expiring.length > 0) {
      evidence.push(
        `expiring within 7d: ${expiring
          .slice(0, 4)
          .map((entry) => `${entry.title} (${entry.daysLeft}d)`)
          .join(", ")}`,
      );
    }
  }

  let runStatus: SystemCheckStatus = "ok";
  let runSummary = "";
  let runDetail: string | undefined;
  const runAt = run ? parseMs(run.finishedAt ?? run.startedAt) : null;
  const runAgeMin = runAt === null ? null : Math.max(0, Math.round((input.now - runAt) / MINUTE_MS));
  const runAgeHours = runAgeMin === null ? null : runAgeMin / 60;

  if (!run || runAt === null) {
    runStatus = "fail";
    runSummary = "Hero refresh has never run";
    runDetail = "No hero-kind run is recorded in the activity log.";
  } else {
    evidence.push(
      `last hero run: ${run.status ?? "unknown"} at ${run.finishedAt ?? run.startedAt}${run.provider ? ` (${run.provider})` : ""}`,
    );
    if (typeof run.replaced === "number" || typeof run.kept === "number") {
      evidence.push(`last run changed: replaced ${run.replaced ?? 0}, kept ${run.kept ?? 0}`);
    }
    if (runAgeHours! > HERO_STALE_MS / HOUR_MS) {
      runStatus = "fail";
      runSummary = `Hero refresh is stale: last run ${formatAge(runAgeMin! * MINUTE_MS)} ago (SLA 30h)`;
      runDetail = "Scheduled hero refresh has not completed inside its freshness window.";
    } else if (run.status === "error") {
      runStatus = "fail";
      runSummary = `Last hero refresh failed ${formatAge(runAgeMin! * MINUTE_MS)} ago`;
      runDetail = run.providerError || "Provider chain returned an error; automatic retry is scheduled.";
    } else if (run.status === "partial") {
      runStatus = "warn";
      runSummary = `Last hero refresh was partial ${formatAge(runAgeMin! * MINUTE_MS)} ago`;
      runDetail = run.providerError
        ? `Provider issue: ${run.providerError.slice(0, 180)}. Existing slides stay live until the next retry.`
        : "Some slides could not be refreshed; the next automatic retry will try again.";
    } else {
      runStatus = "ok";
      runSummary = `Hero refresh ok ${formatAge(runAgeMin! * MINUTE_MS)} ago`;
      if (run.providerError) {
        runStatus = "warn";
        runDetail = `Provider warning: ${run.providerError.slice(0, 180)}`;
        runSummary = `Hero refresh completed ${formatAge(runAgeMin! * MINUTE_MS)} ago with provider warnings`;
      }
    }
  }

  let slideStatus: SystemCheckStatus = "ok";
  let slideSummary = `${slides.length} slides present`;
  let slideDetail: string | undefined;
  if (input.hero.itemCount === 0 || slides.length === 0) {
    slideStatus = "fail";
    slideSummary = "Hero carousel has no slides";
  } else {
    const missingTrailer = slides.filter((slide) => !slide.youtubeId || !/^[\w-]{11}$/.test(slide.youtubeId));
    const ids = slides.map((slide) => slide.youtubeId).filter(Boolean) as string[];
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    const unpinned = slides.filter((slide) => !slide.pinned);
    const staleTrailers = unpinned.filter((slide) => {
      const verified = parseMs(slide.verifiedAt);
      return verified === null || input.now - verified > HERO_TRAILER_TRUST_MS;
    });
    const updatedAt = parseMs(input.hero.updatedAt);
    const stateAgeMin = updatedAt === null ? null : Math.max(0, Math.round((input.now - updatedAt) / MINUTE_MS));
    evidence.push(`trailer mappings: ${slides.length - missingTrailer.length}/${slides.length} valid`);
    evidence.push(`pinned slides: ${slides.filter((slide) => slide.pinned).length}`);
    if (updatedAt !== null) {
      evidence.push(`hero state written: ${formatAge(stateAgeMin! * MINUTE_MS)} ago`);
    }

    const issues: string[] = [];
    if (missingTrailer.length > 0) {
      slideStatus = worse(slideStatus, "fail");
      issues.push(`${missingTrailer.length} slide(s) have no valid YouTube trailer`);
    }
    if (duplicates.length > 0) {
      slideStatus = worse(slideStatus, "warn");
      issues.push(`${new Set(duplicates).size} duplicate trailer id(s) across slides`);
    }
    if (staleTrailers.length > 0) {
      slideStatus = worse(slideStatus, "warn");
      issues.push(`${staleTrailers.length} slide trailer(s) not re-verified in 3 days`);
    }
    if (updatedAt === null || (stateAgeMin !== null && stateAgeMin * MINUTE_MS > HERO_STATE_STALE_MS)) {
      slideStatus = worse(slideStatus, "warn");
      issues.push(`hero state not written in ${formatAge((stateAgeMin ?? 0) * MINUTE_MS)}`);
    }
    if (issues.length > 0) {
      slideSummary = `${slides.length} slides, issues: ${issues.join("; ")}`;
      slideDetail = issues.join(". ");
    } else {
      slideSummary = `${slides.length} slides mapped; ${unpinned.length} trailers verified within 3 days`;
    }
  }

  const status = worse(runStatus, slideStatus);
  return {
    id: "hero",
    label: "Hero carousel trailers",
    status,
    summary:
      status === "ok"
        ? `${runSummary} - ${slideSummary}`
        : runStatus === "fail" || runStatus === "warn"
          ? `${runSummary}${slideStatus !== "ok" ? `; ${slideSummary}` : ""}`
          : slideSummary,
    ...(runDetail || slideDetail ? { detail: [runDetail, slideDetail].filter(Boolean).join(" ") } : {}),
    slaHours: 30,
    lastSuccessAt: run && run.status !== "error" ? run.finishedAt ?? run.startedAt ?? null : null,
    ageMinutes: runAgeMin,
    evidence,
  };
}

function checkMovieHealth(input: SystemHealthInput): SystemCheck {
  const run = input.movies.lastRun ?? null;
  const counts = input.movies.counts ?? {};
  const at = run ? parseMs(run.finishedAt ?? run.startedAt) : null;
  const ageMin = at === null ? null : Math.max(0, Math.round((input.now - at) / MINUTE_MS));
  const evidence: string[] = [];
  if (run) {
    evidence.push(
      `last check: ${run.finishedAt ?? run.startedAt ?? "unknown"} - checked ${run.checked ?? 0}, ok ${run.ok ?? 0}, dead ${run.dead ?? 0}, healed ${run.healed ?? 0}, unverified ${run.unverified ?? 0}, hidden ${run.hidden ?? 0}`,
    );
    if (run.provider) evidence.push(`provider: ${run.provider}`);
    if (run.providerError) evidence.push(`provider warning: ${run.providerError.slice(0, 160)}`);
  } else {
    evidence.push("last check: never");
  }
  if (typeof counts.dead === "number") evidence.push(`catalog entries with dead status: ${counts.dead}`);
  const restrictions = Object.entries(input.movies.restrictions ?? {}).filter(
    ([, count]) => typeof count === "number" && count > 0,
  );
  if (restrictions.length > 0) {
    evidence.push(
      `policy restrictions: ${restrictions.map(([kind, count]) => `${kind} ${count}`).join(", ")}`,
    );
  }
  const lastSuccessAt = run ? run.finishedAt ?? run.startedAt ?? null : null;

  if (!run || at === null) {
    return {
      id: "movie_health",
      label: "Movie link monitor",
      status: "fail",
      summary: "Link monitor has never run",
      detail: "Dead-link checks for the movie catalog have no recorded run.",
      slaHours: 30,
      lastSuccessAt: null,
      ageMinutes: null,
      evidence,
    };
  }

  if (ageMin! * MINUTE_MS > MOVIE_HEALTH_STALE_MS) {
    return {
      id: "movie_health",
      label: "Movie link monitor",
      status: "fail",
      summary: `Link monitor is stale: last run ${formatAge(ageMin! * MINUTE_MS)} ago (SLA 30h)`,
      detail: "Daily dead-link checks have not completed inside their freshness window.",
      slaHours: 30,
      lastSuccessAt,
      ageMinutes: ageMin,
      evidence,
    };
  }

  if (!run.checked || run.checked <= 0) {
    return {
      id: "movie_health",
      label: "Movie link monitor",
      status: "fail",
      summary: "Last link monitor run checked 0 titles",
      detail: run.providerError
        ? `Provider error: ${run.providerError.slice(0, 180)}`
        : "The run finished without verifying any links; it will retry in about 2 hours.",
      slaHours: 30,
      lastSuccessAt,
      ageMinutes: ageMin,
      evidence,
    };
  }

  const dead = run.dead ?? counts.dead ?? 0;
  const status: SystemCheckStatus = dead > 0 ? "warn" : "ok";
  return {
    id: "movie_health",
    label: "Movie link monitor",
    status,
    summary:
      dead > 0
        ? `Link monitor ran ${formatAge(ageMin! * MINUTE_MS)} ago; ${dead} dead link(s) unresolved`
        : `Link monitor ok ${formatAge(ageMin! * MINUTE_MS)} ago: ${run.checked} checked, ${run.ok ?? 0} ok, ${run.healed ?? 0} healed`,
    ...(dead > 0 ? { detail: "Dead titles stay hidden from users until a verified replacement is found or an admin decides." } : {}),
    ...(run.providerError && dead === 0
      ? { detail: `Replacement search had a provider warning: ${run.providerError.slice(0, 180)}` }
      : {}),
    slaHours: 30,
    lastSuccessAt,
    ageMinutes: ageMin,
    evidence,
  };
}

function checkMovieAudit(input: SystemHealthInput): SystemCheck {
  const audit = input.movies.lastAuditRun ?? null;
  const counts = input.movies.counts ?? {};
  const at = audit ? parseMs(audit.finishedAt ?? audit.startedAt) : null;
  const ageMin = at === null ? null : Math.max(0, Math.round((input.now - at) / MINUTE_MS));
  const evidence: string[] = [];
  if (audit) {
    evidence.push(
      `last audit: ${audit.finishedAt ?? audit.startedAt ?? "unknown"} - checked ${audit.checked ?? 0}, unlisted ${audit.unlisted ?? 0}, restored ${audit.restored ?? 0}, suspects ${audit.suspects ?? 0}`,
    );
    if (audit.providerError) evidence.push(`provider warning: ${audit.providerError.slice(0, 160)}`);
  } else {
    evidence.push("last audit: never");
  }
  const pendingDecision = counts.pendingDecision ?? 0;
  const pendingAudit = counts.pendingAudit ?? 0;
  evidence.push(`pending admin decisions: ${pendingDecision}, pending audits: ${pendingAudit}`);
  const lastSuccessAt = audit ? audit.finishedAt ?? audit.startedAt ?? null : null;

  if (!audit || at === null) {
    return {
      id: "movie_audit",
      label: "Movie quality audit",
      status: "warn",
      summary: "Movie quality audit has not run yet",
      detail: "No audit run is recorded yet.",
      slaHours: 30,
      lastSuccessAt: null,
      ageMinutes: null,
      evidence,
    };
  }

  if (ageMin! * MINUTE_MS > MOVIE_AUDIT_STALE_MS) {
    return {
      id: "movie_audit",
      label: "Movie quality audit",
      status: "fail",
      summary: `Movie audit is stale: last run ${formatAge(ageMin! * MINUTE_MS)} ago (SLA 30h)`,
      detail: "Quality checks are not keeping up with the daily rotation.",
      slaHours: 30,
      lastSuccessAt,
      ageMinutes: ageMin,
      evidence,
    };
  }

  if (pendingDecision > 0 || pendingAudit > 0) {
    return {
      id: "movie_audit",
      label: "Movie quality audit",
      status: "warn",
      summary: `${pendingDecision + pendingAudit} title(s) paused awaiting admin Keep/Hide`,
      detail: "Audit-flagged titles stay hidden from users until an admin decides; this needs human review.",
      slaHours: 30,
      lastSuccessAt,
      ageMinutes: ageMin,
      evidence,
    };
  }

  return {
    id: "movie_audit",
    label: "Movie quality audit",
    status: "ok",
    summary: `Movie audit ok ${formatAge(ageMin! * MINUTE_MS)} ago: ${audit.checked ?? 0} checked, ${audit.unlisted ?? 0} unlisted, ${audit.suspects ?? 0} suspect(s)`,
    slaHours: 30,
    lastSuccessAt,
    ageMinutes: ageMin,
    evidence,
  };
}

function checkOpsDigest(input: SystemHealthInput): SystemCheck {
  const digest = input.digest ?? null;
  const at = digest ? parseMs(digest.generatedAt) : null;
  const ageMin = at === null ? null : Math.max(0, Math.round((input.now - at) / MINUTE_MS));
  const evidence: string[] = [];
  if (digest) {
    evidence.push(
      `last brief: ${digest.generatedAt} (${digest.source ?? "unknown"}${digest.trigger ? `, trigger ${digest.trigger}` : ""})`,
    );
  } else {
    evidence.push("last brief: never");
  }
  if (!digest || at === null) {
    return {
      id: "ops_digest",
      label: "Daily ops brief",
      status: "warn",
      summary: "Daily ops brief has not been generated yet",
      detail: "The scheduled digest has no saved record.",
      slaHours: 30,
      lastSuccessAt: null,
      ageMinutes: null,
      evidence,
    };
  }
  const stale = ageMin! * MINUTE_MS > OPS_DIGEST_STALE_MS;
  return {
    id: "ops_digest",
    label: "Daily ops brief",
    status: stale ? "warn" : "ok",
    summary: stale
      ? `Daily ops brief is stale: last generated ${formatAge(ageMin! * MINUTE_MS)} ago`
      : `Daily ops brief generated ${formatAge(ageMin! * MINUTE_MS)} ago (${digest.source ?? "unknown"})`,
    ...(stale ? { detail: "The scheduler should regenerate the brief once every 20 hours." } : {}),
    slaHours: 30,
    lastSuccessAt: digest.generatedAt ?? null,
    ageMinutes: ageMin,
    evidence,
  };
}

function checkScheduler(input: SystemHealthInput): SystemCheck {
  const hb = input.scheduler ?? null;
  const at = hb ? parseMs(hb.lastTickAt) : null;
  const ageMin = at === null ? null : Math.max(0, Math.round((input.now - at) / MINUTE_MS));
  const evidence: string[] = [];
  if (hb) {
    evidence.push(`last tick: ${hb.lastTickAt} (${hb.lastSource ?? "unknown"}${hb.lastTrigger ? `, ${hb.lastTrigger}` : ""})`);
    if (hb.lastOkAt) evidence.push(`last ok tick: ${hb.lastOkAt}`);
    for (const task of hb.lastTasks ?? []) {
      evidence.push(`${task.name}: ${task.skipped ? "skipped" : task.ok ? "ok" : "failed"}${task.note ? ` - ${task.note}` : ""}${task.error ? ` - ${task.error}` : ""}`);
    }
  } else {
    evidence.push("heartbeat: never recorded");
  }

  if (!hb || at === null) {
    return {
      id: "scheduler",
      label: "Cloudflare cron scheduler",
      status: "unknown",
      summary: "Scheduler heartbeat has not been recorded yet",
      detail: "The Cloudflare cron Worker must complete one tick and post its heartbeat before this check turns green.",
      slaHours: 4,
      lastSuccessAt: null,
      ageMinutes: null,
      evidence,
    };
  }

  if (ageMin! * MINUTE_MS > SCHEDULER_STALE_MS) {
    return {
      id: "scheduler",
      label: "Cloudflare cron scheduler",
      status: "fail",
      summary: `Scheduler heartbeat is stale: last tick ${formatAge(ageMin! * MINUTE_MS)} ago (SLA 4h)`,
      detail: "The Cloudflare cron Worker is not reaching TOTT. GitHub Actions remains a backup, but daily work is at risk.",
      slaHours: 4,
      lastSuccessAt: hb.lastOkAt ?? null,
      ageMinutes: ageMin,
      evidence,
    };
  }

  const failedTasks = (hb.lastTasks ?? []).filter((task) => !task.ok && !task.skipped);
  if (hb.lastTickOk === false || failedTasks.length > 0) {
    return {
      id: "scheduler",
      label: "Cloudflare cron scheduler",
      status: "warn",
      summary: `Scheduler ticked ${formatAge(ageMin! * MINUTE_MS)} ago but had failure(s)`,
      detail: failedTasks
        .map((task) => `${task.name}: ${task.error ?? task.note ?? "failed"}`)
        .join("; ")
        .slice(0, 300),
      slaHours: 4,
      lastSuccessAt: hb.lastOkAt ?? null,
      ageMinutes: ageMin,
      evidence,
    };
  }

  return {
    id: "scheduler",
    label: "Cloudflare cron scheduler",
    status: "ok",
    summary: `Scheduler healthy: last tick ${formatAge(ageMin! * MINUTE_MS)} ago (${hb.lastSource ?? "worker"})`,
    slaHours: 4,
    lastSuccessAt: hb.lastOkAt ?? hb.lastTickAt ?? null,
    ageMinutes: ageMin,
    evidence,
  };
}

export function buildSystemHealth(input: SystemHealthInput): SystemHealthSnapshot {
  const checks: SystemCheck[] = [
    checkNextPublish(input),
    checkNextPrepare(input),
    checkHero(input),
    checkMovieHealth(input),
    checkMovieAudit(input),
    checkOpsDigest(input),
    checkScheduler(input),
    checkStorage(input),
  ];
  const summary = { ok: 0, warn: 0, fail: 0, unknown: 0 };
  for (const check of checks) summary[check.status] += 1;
  const overall: SystemHealthSnapshot["overall"] =
    summary.fail > 0 ? "down" : summary.warn > 0 || summary.unknown > 0 ? "degraded" : "healthy";
  return {
    generatedAt: new Date(input.now).toISOString(),
    overall,
    summary,
    checks,
  };
}
