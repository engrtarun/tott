// Runtime snapshot for /api/ops/health. Gathers live automation state and
// passes it to the pure rules in lib/system-health.ts.

import { MAX_RUNS } from "./activity-log";
import { healthCounts } from "./dead-link";
import { getHeroState, getRuns, storageKind } from "./hero-store";
import { summarizeHeroSlate } from "./hero-slate";
import { getHealthState } from "./movie-health";
import { getOpsDigest } from "./ops-digest-run";
import { readSchedulerHeartbeat } from "./scheduler-heartbeat";
import { buildSystemHealth, type SystemHealthSnapshot } from "./system-health";
import { loadUpcomingState } from "./upcoming-store";

function newestFirst<T extends { startedAt?: string; finishedAt?: string }>(runs: T[]): T[] {
  return [...runs].sort((a, b) => {
    const at = Date.parse(b.finishedAt || b.startedAt || "") || 0;
    const bt = Date.parse(a.finishedAt || a.startedAt || "") || 0;
    return at - bt;
  });
}

export async function getSystemHealth(now = new Date()): Promise<SystemHealthSnapshot> {
  const [heroState, runs, healthState, queueState, digest, heartbeat] = await Promise.all([
    getHeroState(),
    getRuns(MAX_RUNS),
    getHealthState(),
    loadUpcomingState(),
    getOpsDigest().catch(() => null),
    readSchedulerHeartbeat().catch(() => null),
  ]);

  const heroRuns = newestFirst(runs.filter((run) => (run.kind ?? "hero") === "hero"));
  const lastHero = heroRuns[0] ?? null;
  const prepareRuns = newestFirst(queueState.runs.filter((run) => run.kind === "prepare"));
  const publishRuns = newestFirst(queueState.runs.filter((run) => run.kind === "publish"));
  const lastPrepare = prepareRuns[0] ?? null;
  const lastPublish = publishRuns[0] ?? null;
  const healthEntries = Object.values(healthState.movies);
  const healthCountsValue = healthCounts(healthEntries);
  const pendingAudit = healthEntries.filter(
    (entry) => entry.decision === "pending" && entry.audit?.unlisted === true,
  ).length;
  const restrictionCounts: Record<string, number> = {};
  for (const entry of healthEntries) {
    const kind = entry.restriction?.kind;
    if (kind) restrictionCounts[kind] = (restrictionCounts[kind] ?? 0) + 1;
  }
  const heroSlate = summarizeHeroSlate(heroState.items, now);

  return buildSystemHealth({
    now: now.getTime(),
    storage: storageKind(),
    upcoming: {
      items: queueState.items.map((item) => ({
        title: item.title,
        status: item.status,
        publishAt: item.publishAt ?? null,
        publishedAt: item.publishedAt ?? null,
      })),
      minSlateSize: queueState.settings.batchSize,
      lastPrepareRun: lastPrepare
        ? {
            status: lastPrepare.status,
            trigger: lastPrepare.trigger,
            startedAt: lastPrepare.startedAt,
            finishedAt: lastPrepare.finishedAt,
            targetPublishAt: lastPrepare.targetPublishAt,
            accepted: lastPrepare.summary?.accepted ?? null,
            rejected: lastPrepare.summary?.rejected ?? null,
            error: lastPrepare.providerError ?? null,
          }
        : null,
      lastPublishRun: lastPublish
        ? {
            status: lastPublish.status,
            startedAt: lastPublish.startedAt,
            finishedAt: lastPublish.finishedAt,
            published: lastPublish.summary?.published ?? null,
          }
        : null,
    },
    hero: {
      itemCount: heroState.items.length,
      updatedAt: heroState.updatedAt,
      slides: heroState.items.map((item) => ({
        id: item.id,
        title: item.title,
        youtubeId: item.trailer?.youtubeId ?? null,
        verifiedAt: item.trailer?.verifiedAt ?? null,
        pinned: item.pin === true,
      })),
      lastRun: lastHero
        ? {
            status: lastHero.status,
            startedAt: lastHero.startedAt,
            finishedAt: lastHero.finishedAt,
            provider: lastHero.provider,
            providerError: lastHero.providerError ?? null,
            replaced: lastHero.summary?.replaced ?? null,
            kept: lastHero.summary?.kept ?? null,
          }
        : null,
      slate: {
        stages: heroSlate.stages,
        expiringSoon: heroSlate.expiringSoon.map((entry) => ({
          title: entry.title,
          daysLeft: entry.daysLeft,
        })),
      },
    },
    movies: {
      lastRun: healthState.lastRun
        ? {
            startedAt: healthState.lastRun.startedAt,
            finishedAt: healthState.lastRun.finishedAt,
            checked: healthState.lastRun.checked ?? null,
            ok: healthState.lastRun.ok ?? null,
            dead: healthState.lastRun.dead ?? null,
            healed: healthState.lastRun.healed ?? null,
            unverified: healthState.lastRun.unverified ?? null,
            hidden: healthState.lastRun.hidden ?? null,
            provider: healthState.lastRun.provider ?? null,
            providerError: healthState.lastRun.providerError ?? null,
          }
        : null,
      lastAuditRun: healthState.lastAuditRun
        ? {
            startedAt: healthState.lastAuditRun.startedAt,
            finishedAt: healthState.lastAuditRun.finishedAt,
            checked: healthState.lastAuditRun.checked ?? null,
            unlisted: healthState.lastAuditRun.unlisted ?? null,
            restored: healthState.lastAuditRun.restored ?? null,
            suspects: healthState.lastAuditRun.suspects ?? null,
            provider: healthState.lastAuditRun.provider ?? null,
            providerError: healthState.lastAuditRun.providerError ?? null,
          }
        : null,
      counts: {
        ok: healthCountsValue.ok,
        dead: healthCountsValue.dead,
        unverified: healthCountsValue.unverified,
        hidden: healthCountsValue.hidden,
        pendingDecision: healthCountsValue.pendingDecision,
        pendingAudit,
      },
      restrictions: restrictionCounts,
    },
    digest: digest
      ? { generatedAt: digest.generatedAt, source: digest.source, trigger: digest.trigger }
      : null,
    scheduler: heartbeat,
  });
}
