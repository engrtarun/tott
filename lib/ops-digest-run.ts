// Daily AI Ops Brief - runtime runner.
//
// Reads the live runtime state (health monitor, movie audit, Next on ToTT
// queue, recent automation runs, provider settings), asks the provider chain
// for a short Hinglish brief, then stores the latest digest in the same
// storage tier as the rest of the automation state. The endpoint never
// mutates the queue or health state - it only writes ops-digest.json.

import { generateStructuredText } from "./ai-providers";
import { MAX_RUNS } from "./activity-log";
import { healthCounts, needsDecision, type MovieHealthEntry } from "./dead-link";
import { devStorageAvailable, readDevJson, writeDevJson } from "./dev-store";
import { githubStorageAvailable, readGitHubJson, writeGitHubJson } from "./github-store";
import { getHealthState } from "./movie-health";
import { getMongoClient } from "./mongodb";
import {
  buildOpsDigestPrompt,
  composeOpsDigest,
  formatIstParts,
  normalizeOpsDigest,
  parseOpsDigestBrief,
  type OpsDigest,
  type OpsDigestBrief,
  type OpsDigestFacts,
  type OpsDigestRunRef,
} from "./ops-digest";
import { getRuns, storageKind } from "./hero-store";
import { getSettingsView, resolveProviders } from "./settings-store";
import type { HeroRun } from "./hero-types";
import { formatIstDateTime, nextUpcomingAt } from "./upcoming-schedule";
import { loadUpcomingState } from "./upcoming-store";

const DB_NAME = "tott_movies";
const DIGEST_COLLECTION = "ops_digest";
const DIGEST_ID = "current";
const DIGEST_FILE = "ops-digest.json";

type DigestDoc = OpsDigest & { _id: string };

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `digest-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function mongoDigest() {
  const client = await getMongoClient();
  return client.db(DB_NAME).collection<DigestDoc>(DIGEST_COLLECTION);
}

export async function getOpsDigest(): Promise<OpsDigest | null> {
  if (process.env.MONGODB_URI) {
    try {
      const doc = await (await mongoDigest()).findOne({ _id: DIGEST_ID });
      const digest = normalizeOpsDigest(doc);
      if (digest) return digest;
    } catch (error) {
      console.warn("Ops digest could not be read from MongoDB:", (error as Error).message);
    }
  }

  if (githubStorageAvailable()) {
    try {
      return normalizeOpsDigest(await readGitHubJson<unknown>(DIGEST_FILE, null));
    } catch (error) {
      console.warn("Ops digest could not be read from GitHub:", (error as Error).message);
    }
  }

  if (devStorageAvailable()) {
    try {
      return normalizeOpsDigest(await readDevJson<unknown>(DIGEST_FILE, null));
    } catch (error) {
      console.warn("Ops digest could not be read locally:", (error as Error).message);
    }
  }

  return null;
}

async function saveOpsDigest(digest: OpsDigest): Promise<void> {
  if (process.env.MONGODB_URI) {
    await (await mongoDigest()).updateOne(
      { _id: DIGEST_ID },
      { $set: digest },
      { upsert: true },
    );
    return;
  }

  if (githubStorageAvailable()) {
    await writeGitHubJson(DIGEST_FILE, digest, "chore(ops): update AI ops brief");
    return;
  }

  if (devStorageAvailable()) {
    await writeDevJson(DIGEST_FILE, digest);
    return;
  }

  throw new Error(
    "No writable storage. The AI ops brief needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO.",
  );
}

function failedRun(run: HeroRun): boolean {
  return (
    run.status === "error" ||
    (run.status === "partial" && Boolean(run.providerError))
  );
}

function toRunRef(run: HeroRun, error?: string): OpsDigestRunRef {
  return {
    kind: run.kind ?? "hero",
    status: run.status,
    provider: run.provider || "none",
    trigger: run.trigger || "unknown",
    finishedAt: run.finishedAt || run.startedAt,
    ...(error ? { error: error.slice(0, 220) } : {}),
  };
}

function pendingReason(entry: MovieHealthEntry): string {
  if (entry.audit?.unlisted) {
    const kinds = entry.audit.findings.map((finding) => finding.kind).join(", ");
    return `audit unlisted: ${kinds || "flagged"}`;
  }
  return entry.reason;
}

async function collectFacts(now: Date): Promise<OpsDigestFacts> {
  const [healthState, queueState, runs, settings] = await Promise.all([
    getHealthState(),
    loadUpcomingState(),
    getRuns(MAX_RUNS),
    getSettingsView(),
  ]);

  const entries = Object.values(healthState.movies);
  const counts = healthCounts(entries);
  const pendingEntries = entries.filter(needsDecision);
  const pendingAudit = entries.filter(
    (entry) => entry.decision === "pending" && entry.audit?.unlisted === true,
  ).length;
  const pendingDead = entries.filter(
    (entry) =>
      entry.decision === "pending" &&
      !entry.audit?.unlisted &&
      entry.status === "dead" &&
      !entry.replacement,
  ).length;

  const nowMs = now.getTime();
  const items = queueState.items;
  const scheduledItems = items.filter((item) => item.status === "scheduled");
  const publishedItems = items.filter((item) => item.status === "published");
  const overdue = scheduledItems.filter((item) => {
    const at = Date.parse(item.publishAt);
    return Number.isFinite(at) && at <= nowMs;
  }).length;
  const nextAt = nextUpcomingAt(items, nowMs);

  const heroRuns = runs.filter((run) => (run.kind ?? "hero") === "hero");
  const lastHero = heroRuns[0] ?? null;
  const lastHeroMs = lastHero
    ? Date.parse(lastHero.finishedAt || lastHero.startedAt)
    : Number.NaN;
  const hoursSinceLastRun = Number.isFinite(lastHeroMs)
    ? Math.max(0, Math.round(((nowMs - lastHeroMs) / 3_600_000) * 10) / 10)
    : null;
  const dayAgo = nowMs - 24 * 60 * 60 * 1000;
  const failureWindow = nowMs - 72 * 60 * 60 * 1000;
  const runs24h = runs.filter((run) => {
    const at = Date.parse(run.finishedAt || run.startedAt);
    return Number.isFinite(at) && at >= dayAgo;
  });
  const recentFailures = runs
    .filter((run) => {
      const at = Date.parse(run.finishedAt || run.startedAt);
      return Number.isFinite(at) && at >= failureWindow && failedRun(run);
    })
    .slice(0, 4)
    .map((run) =>
      toRunRef(
        run,
        run.providerError || (run.status === "error" ? "run error" : undefined),
      ),
    );

  const healthLast = healthState.lastRun;
  const auditLast = healthState.lastAuditRun;
  const parts = formatIstParts(now);

  return {
    generatedAt: now.toISOString(),
    dateIst: parts.dateIst,
    timeIst: parts.timeIst,
    storage: storageKind(),
    activeProvider: settings.activeProvider,
    configuredProviders: (Object.keys(settings.providers) as Array<
      keyof typeof settings.providers
    >).filter((provider) => settings.providers[provider].configured),
    queue: {
      total: items.length,
      scheduled: scheduledItems.length,
      published: publishedItems.length,
      other: Math.max(0, items.length - scheduledItems.length - publishedItems.length),
      overdue,
      nextPublishAt: nextAt,
      nextPublishAtIst: nextAt ? formatIstDateTime(nextAt) : null,
    },
    health: {
      entries: entries.length,
      ok: counts.ok,
      dead: counts.dead,
      healed: counts.healed,
      unverified: counts.unverified,
      hidden: counts.hidden,
      pendingDecision: counts.pendingDecision,
      pendingAudit,
      pendingDead,
      lastRun: healthLast
        ? {
            finishedAt: healthLast.finishedAt || healthLast.startedAt,
            checked: healthLast.checked ?? 0,
            ok: healthLast.ok ?? 0,
            dead: healthLast.dead ?? 0,
            healed: healthLast.healed ?? 0,
            unverified: healthLast.unverified ?? 0,
            hidden: healthLast.hidden ?? 0,
            provider: healthLast.provider || "none",
            ...(healthLast.providerError
              ? { error: healthLast.providerError.slice(0, 220) }
              : {}),
          }
        : null,
    },
    audit: {
      lastRun: auditLast
        ? {
            finishedAt: auditLast.finishedAt || auditLast.startedAt,
            checked: auditLast.checked ?? 0,
            unlisted: auditLast.unlisted ?? 0,
            restored: auditLast.restored ?? 0,
            suspects: auditLast.suspects ?? 0,
            provider: auditLast.provider || "none",
            ...(auditLast.providerError
              ? { error: auditLast.providerError.slice(0, 220) }
              : {}),
          }
        : null,
    },
    hero: {
      lastRunAt: lastHero ? lastHero.finishedAt || lastHero.startedAt : null,
      lastRunAtIst: lastHero
        ? formatIstDateTime(lastHero.finishedAt || lastHero.startedAt)
        : null,
      hoursSinceLastRun,
      runs24h: runs24h.length,
      failed24h: runs24h.filter(failedRun).length,
    },
    pendingTitles: pendingEntries.slice(0, 12).map((entry) => ({
      id: entry.id,
      title: entry.title,
      source: entry.audit?.unlisted ? "audit" : "dead-link",
      reason: pendingReason(entry),
    })),
    recentFailures,
  };
}

export type OpsDigestOptions = {
  trigger?: string;
  dryRun?: boolean;
  now?: Date;
};

export async function runOpsDigest(
  options: OpsDigestOptions = {},
): Promise<OpsDigest> {
  const now = options.now ?? new Date();
  const trigger = options.trigger?.trim().slice(0, 40) || "manual";
  const facts = await collectFacts(now);

  let ai: OpsDigestBrief | null = null;
  let aiProvider = "";
  let aiModel: string | undefined;
  const errors: string[] = [];

  try {
    const chain = await resolveProviders();
    for (const resolved of chain) {
      try {
        const result = await generateStructuredText(
          resolved,
          buildOpsDigestPrompt(facts),
        );
        const parsed = parseOpsDigestBrief(result.text);
        if (!parsed) throw new Error("provider returned an invalid brief");
        ai = parsed;
        aiProvider = resolved.provider;
        aiModel = result.model;
        break;
      } catch (error) {
        errors.push(`${resolved.provider}: ${(error as Error).message.slice(0, 180)}`);
      }
    }
  } catch (error) {
    errors.push(`provider chain: ${(error as Error).message.slice(0, 180)}`);
  }

  const providerError = !ai && errors.length > 0 ? errors.join(" | ") : undefined;
  const digest = composeOpsDigest({
    facts,
    ai,
    meta: {
      id: newId(),
      trigger,
      provider: ai ? aiProvider : "rules",
      ...(ai && aiModel ? { model: aiModel } : {}),
      ...(providerError ? { providerError } : {}),
    },
  });

  if (!options.dryRun) await saveOpsDigest(digest);
  return digest;
}
