// Movie quality audit — runner.
//
// Walks every live title (static catalogue + MongoDB + published "Next on
// ToTT" queue rows), applies the pure rules from lib/movie-audit.ts, verifies
// a rotating window of videos against their oEmbed title, asks the provider
// chain (Groq first) to confirm every mismatch, then stores the verdict on
// the health entry (`entry.audit`). An audit-unlisted title is hidden by
// isMovieHidden() everywhere the site lists movies, shows up in the admin
// health dashboard as a pending decision (keep = put back live, hide =
// confirm), and is reported to the assistant through get_audit /
// propose_movie_audit. Every run is recorded in the AI activity log so the
// provider chain sees what happened.
//
// Fail-open by design: no oEmbed title and no provider verdict never unlist
// anything — only a confirmed mismatch does.

import catalogJson from "@/data/youtube-movies.json";
import { generateStructuredText } from "./ai-providers";
import {
  effectiveVideoId,
  type MovieAuditFinding,
  type MovieAuditRun,
  type MovieHealthEntry,
} from "./dead-link";
import type { HeroRun } from "./hero-types";
import { recordRun } from "./hero-store";
import { getMongoClient } from "./mongodb";
import { getHealthState, saveHealthState } from "./movie-health";
import {
  assessTitleMatch,
  auditMovie,
  youtubeIdFrom,
  type MovieAuditTarget,
} from "./movie-audit";
import { resolveProviders } from "./settings-store";
import { loadPublishedQueueMovies } from "./upcoming-store";

export type MovieAuditOptions = {
  trigger?: string;
  /** Audit only these ids (publish hooks). Empty = full sweep. */
  ids?: string[];
  dryRun?: boolean;
  /** Max oEmbed title checks per full sweep; oldest-audited titles go first. */
  metaLimit?: number;
};

const META_DEFAULT_LIMIT = 40;
const MAX_RUN_ITEMS = 80;

type CatalogRow = {
  id: string;
  title: string;
  year?: number | string;
  tags?: string[];
};

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `audit-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Every title the site can show, deduped by route id. */
async function loadTargets(): Promise<MovieAuditTarget[]> {
  const targets: MovieAuditTarget[] = [];
  const seen = new Set<string>();

  for (const movie of catalogJson as unknown as CatalogRow[]) {
    if (seen.has(movie.id)) continue;
    seen.add(movie.id);
    targets.push({
      id: movie.id,
      title: movie.title,
      ...(movie.year !== undefined ? { year: movie.year } : {}),
      ...(movie.tags ? { tags: movie.tags } : {}),
      source: "catalog",
    });
  }

  if (process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      const docs = await client
        .db("tott_movies")
        .collection("movies")
        .find({})
        .project({ title: 1, year: 1, tags: 1, language: 1, watchUrl: 1 })
        .toArray();
      for (const doc of docs) {
        const id = String(doc._id);
        if (seen.has(id)) continue;
        seen.add(id);
        targets.push({
          id,
          title: typeof doc.title === "string" && doc.title ? doc.title : "Untitled",
          ...(doc.year !== undefined ? { year: doc.year as number | string } : {}),
          ...(Array.isArray(doc.tags) ? { tags: doc.tags as string[] } : {}),
          ...(typeof doc.language === "string" ? { language: doc.language } : {}),
          ...(typeof doc.watchUrl === "string" ? { watchUrl: doc.watchUrl } : {}),
          source: "db",
        });
      }
    } catch (error) {
      console.warn("Movie audit: MongoDB titles could not be read:", (error as Error).message);
    }
  }

  try {
    for (const movie of await loadPublishedQueueMovies()) {
      if (seen.has(movie.id)) continue;
      seen.add(movie.id);
      targets.push({
        id: movie.id,
        title: movie.title,
        year: movie.year,
        tags: movie.tags,
        watchUrl: movie.watchUrl,
        source: "queue",
      });
    }
  } catch (error) {
    console.warn("Movie audit: published queue rows could not be read:", (error as Error).message);
  }

  return targets;
}

async function fetchOembedTitle(
  videoId: string,
): Promise<{ title: string; channel?: string } | null> {
  try {
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`,
    )}&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    if (typeof data.title !== "string" || !data.title) return null;
    return {
      title: data.title,
      ...(typeof data.author_name === "string" ? { channel: data.author_name } : {}),
    };
  } catch {
    return null;
  }
}

type Suspect = {
  id: string;
  catalogTitle: string;
  year?: number | string;
  videoTitle: string;
  channel?: string;
};

type Verdict = { id: string; mismatch: boolean; reason?: string };

function buildVerdictPrompt(suspects: Suspect[]): string {
  const rows = suspects
    .slice(0, 20)
    .map(
      (s, index) =>
        `${index + 1}. id=${s.id} | catalogue: "${s.catalogTitle}"${
          s.year !== undefined ? ` (${s.year})` : ""
        } | video: "${s.videoTitle}"${s.channel ? ` | channel: ${s.channel}` : ""}`,
    )
    .join("\n");
  return [
    "You are verifying whether a YouTube video really is the movie it is listed as on a streaming site.",
    "Mark mismatch=true ONLY when the video is clearly a different work: wrong movie, trailer/teaser/review/scene/song clip, unrelated upload, or a title describing something else. When unsure, mismatch=false.",
    "Reply with ONLY a JSON array, no markdown, no prose:",
    '[{"id":"<id>","mismatch":true,"reason":"<max 12 words>"}]',
    "Rows:",
    rows,
  ].join("\n");
}

function parseVerdicts(text: string): Map<string, Verdict> {
  const verdicts = new Map<string, Verdict>();
  const cleaned = text.replace(/```[a-z]*\n?/g, "").trim();
  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start < 0 || end <= start) return verdicts;
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return verdicts;
  }
  if (!Array.isArray(parsed)) return verdicts;
  for (const row of parsed) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    if (typeof record.id !== "string" || typeof record.mismatch !== "boolean") continue;
    verdicts.set(record.id, {
      id: record.id,
      mismatch: record.mismatch,
      ...(typeof record.reason === "string" ? { reason: record.reason.slice(0, 160) } : {}),
    });
  }
  return verdicts;
}

/** Provider chain (Groq first) confirms every mismatch before anyone is unlisted. */
async function judgeSuspects(
  suspects: Suspect[],
): Promise<{ verdicts: Map<string, Verdict>; provider: string; model?: string; error?: string }> {
  if (suspects.length === 0) return { verdicts: new Map(), provider: "none" };
  const failures: string[] = [];
  try {
    const chain = await resolveProviders();
    for (const resolved of chain) {
      try {
        const { text, model } = await generateStructuredText(
          resolved,
          buildVerdictPrompt(suspects),
        );
        const verdicts = parseVerdicts(text);
        if (verdicts.size > 0) {
          return { verdicts, provider: resolved.provider, model };
        }
        failures.push(`${resolved.provider}: no parseable verdict`);
      } catch (error) {
        failures.push(`${resolved.provider}: ${(error as Error).message}`);
      }
    }
    return {
      verdicts: new Map(),
      provider: "none",
      ...(failures.length > 0 ? { error: failures.join(" | ").slice(0, 300) } : {}),
    };
  } catch (error) {
    return { verdicts: new Map(), provider: "none", error: (error as Error).message.slice(0, 300) };
  }
}

function auditEntry(
  target: MovieAuditTarget,
  findings: MovieAuditFinding[],
  checkedAt: string,
): MovieHealthEntry {
  return {
    id: target.id,
    title: target.title,
    ...(target.year !== undefined ? { year: target.year } : {}),
    videoId:
      target.source === "catalog"
        ? effectiveVideoId(target.id, undefined)
        : youtubeIdFrom(target.watchUrl),
    status: "unverified",
    reason: `Movie audit: ${findings[0]?.detail ?? "flagged"}`,
    checkedAt,
    decision: "pending",
    audit: { unlisted: true, findings, checkedAt },
  };
}

function toHeroRun(run: MovieAuditRun): HeroRun {
  return {
    id: run.id,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    trigger: run.trigger,
    kind: "movie-audit",
    scope: `Movie audit · ${run.checked} titles`,
    provider: run.provider,
    ...(run.model ? { model: run.model } : {}),
    status: run.providerError ? "partial" : run.unlisted > 0 || run.suspects > 0 ? "partial" : "ok",
    summary: {
      total: run.checked,
      kept: Math.max(0, run.checked - run.unlisted - run.suspects),
      replaced: run.unlisted,
      pinned: run.suspects,
      errors: 0,
    },
    ...(run.providerError ? { providerError: run.providerError } : {}),
    items: run.items.map((item) => ({
      id: item.id,
      title: item.title,
      action: item.action,
      reason: item.reason,
      rejected: [],
    })),
  };
}

export async function runMovieAudit(options: MovieAuditOptions = {}): Promise<MovieAuditRun> {
  const trigger = options.trigger ?? "manual";
  const dryRun = options.dryRun === true;
  const metaLimit = options.metaLimit ?? META_DEFAULT_LIMIT;
  const startedAt = new Date().toISOString();
  const now = new Date().toISOString();

  const state = await getHealthState();
  const targets = await loadTargets();
  const idFilter = options.ids?.length ? new Set(options.ids) : null;
  const active = idFilter ? targets.filter((target) => idFilter.has(target.id)) : targets;

  const knownIds = new Set(targets.map((target) => target.id));
  const items: MovieAuditRun["items"] = [];
  if (idFilter) {
    for (const id of idFilter) {
      if (!knownIds.has(id)) {
        items.push({ id, title: id, action: "skipped", reason: "Unknown movie id" });
      }
    }
  }

  // 1) Pure rules for every active title (no network).
  const planned = new Map<string, { target: MovieAuditTarget; findings: MovieAuditFinding[] }>();
  for (const target of active) {
    planned.set(target.id, { target, findings: auditMovie(target) });
  }

  // 2) oEmbed title checks: explicit ids always (publish hooks), otherwise a
  //    rotating window (auditCursor) so successive sweeps cover the whole
  //    catalogue instead of re-checking the same head of the list forever.
  const checkable = active.filter((target) => {
    const entry = state.movies[target.id];
    const videoId = entry?.replacement?.videoId
      ?? (target.source === "catalog" ? effectiveVideoId(target.id, entry) : youtubeIdFrom(target.watchUrl));
    return /^[\w-]{11}$/.test(videoId);
  });
  let metaTargets: MovieAuditTarget[];
  let nextCursor = state.auditCursor ?? 0;
  if (idFilter) {
    metaTargets = checkable;
  } else if (checkable.length === 0) {
    metaTargets = [];
  } else {
    const start = ((nextCursor % checkable.length) + checkable.length) % checkable.length;
    const size = Math.min(Math.max(1, metaLimit), checkable.length);
    metaTargets = [];
    for (let i = 0; i < size; i += 1) metaTargets.push(checkable[(start + i) % checkable.length]);
    nextCursor = (start + size) % checkable.length;
  }
  const metaIds = new Set(metaTargets.map((target) => target.id));

  const suspects: Suspect[] = [];
  const verifiedIds = new Set<string>();
  for (const target of metaTargets) {
    const entry = state.movies[target.id];
    const videoId = entry?.replacement?.videoId
      ?? (target.source === "catalog" ? effectiveVideoId(target.id, entry) : youtubeIdFrom(target.watchUrl));
    const meta = await fetchOembedTitle(videoId);
    if (!meta) continue; // dead or unavailable — the link monitor owns that
    verifiedIds.add(target.id);
    const match = assessTitleMatch(target.title, meta.title);
    if (match.mismatch) {
      suspects.push({
        id: target.id,
        catalogTitle: target.title,
        ...(target.year !== undefined ? { year: target.year } : {}),
        videoTitle: meta.title,
        ...(meta.channel ? { channel: meta.channel } : {}),
      });
    }
  }

  // 3) Provider verdict on the suspects; fail-open (no verdict = no unlist).
  const judged = await judgeSuspects(suspects);
  const confirmed = new Set<string>();
  for (const suspect of suspects) {
    const verdict = judged.verdicts.get(suspect.id);
    if (verdict?.mismatch) {
      confirmed.add(suspect.id);
      const plan = planned.get(suspect.id);
      plan?.findings.push({
        kind: "misleading",
        detail: `Video "${suspect.videoTitle}" does not match the catalogue title — ${verdict.reason ?? "confirmed mismatch by " + judged.provider}`,
      });
    }
  }

  // 4) Apply verdicts to the health state.
  let unlisted = 0;
  let restored = 0;
  for (const { target, findings } of planned.values()) {
    const entry = state.movies[target.id];
    const adminKeep = entry?.decision === "keep";
    const wasUnlisted = entry?.audit?.unlisted === true;
    const metaChecked = metaIds.has(target.id);
    const checkedAt = metaChecked || !entry?.audit?.checkedAt ? now : entry.audit.checkedAt;

    // A misleading verdict can only be re-verified with a fresh oEmbed check.
    // Carry the previous finding forward unless this run actually looked at
    // the video: not checked, oEmbed failed, or still a mismatch suspect with
    // no provider verdict (fail-open — never drop a confirmed finding on a
    // provider outage).
    let effective = findings;
    if (!confirmed.has(target.id)) {
      const mismatchWithoutVerdict =
        verifiedIds.has(target.id) &&
        suspects.some((suspect) => suspect.id === target.id) &&
        !judged.verdicts.has(target.id);
      const reverified = verifiedIds.has(target.id) && !mismatchWithoutVerdict;
      if (!reverified) {
        const carried = (entry?.audit?.findings ?? []).filter(
          (finding) =>
            finding.kind === "misleading" &&
            !findings.some((f) => f.kind === "misleading"),
        );
        if (carried.length > 0) effective = [...carried, ...findings];
      }
    }

    if (effective.length > 0 && !adminKeep) {
      if (!dryRun) {
        state.movies[target.id] = entry
          ? { ...entry, audit: { unlisted: true, findings: effective, checkedAt } }
          : auditEntry(target, effective, checkedAt);
      }
      items.push({
        id: target.id,
        title: target.title,
        action: wasUnlisted ? "kept" : "unlisted",
        reason: effective.map((finding) => `${finding.kind}: ${finding.detail}`).join("; ").slice(0, 400),
      });
      if (!wasUnlisted) unlisted += 1;
    } else if (effective.length === 0 && entry?.audit) {
      if (wasUnlisted) {
        if (!dryRun) {
          state.movies[target.id] = {
            ...entry,
            audit: { unlisted: false, findings: [], checkedAt },
          };
        }
        items.push({
          id: target.id,
          title: target.title,
          action: "restored",
          reason: "No audit findings remain — title is live again",
        });
        restored += 1;
      } else {
        if (!dryRun && entry.audit.findings.length > 0) {
          state.movies[target.id] = {
            ...entry,
            audit: { ...entry.audit, findings: [], checkedAt },
          };
        }
        items.push({ id: target.id, title: target.title, action: "kept", reason: "Clean" });
      }
    } else if (adminKeep && effective.length > 0) {
      // Admin override: record the findings without taking the title down.
      if (!dryRun && entry) {
        state.movies[target.id] = {
          ...entry,
          audit: { unlisted: false, findings: effective, checkedAt },
        };
      }
      items.push({
        id: target.id,
        title: target.title,
        action: "kept",
        reason: `Admin override (keep) — ${effective.map((f) => f.kind).join(", ")}`,
      });
    } else {
      const suspectNoVerdict =
        suspects.some((suspect) => suspect.id === target.id) &&
        !judged.verdicts.has(target.id);
      items.push({
        id: target.id,
        title: target.title,
        action: "kept",
        reason: suspectNoVerdict
          ? "Title mismatch suspect — no provider verdict, kept live"
          : "Clean",
      });
    }
  }

  // Count suspects that stayed live (no verdict) for the run summary.
  const suspectCount = suspects.filter((suspect) => !confirmed.has(suspect.id)).length;

  const finishedAt = new Date().toISOString();
  // The activity log has a size cap: decisions (unlisted/restored/suspect)
  // must survive it, so "kept" rows are pushed behind them before slicing.
  const rank = (action: MovieAuditRun["items"][number]["action"]): number =>
    action === "kept" ? 1 : 0;
  const prioritized = [...items].sort((a, b) => rank(a.action) - rank(b.action));
  const run: MovieAuditRun = {
    id: newId(),
    startedAt,
    finishedAt,
    trigger,
    checked: active.length,
    unlisted,
    restored,
    suspects: suspectCount,
    provider: judged.provider,
    ...(judged.model ? { model: judged.model } : {}),
    ...(judged.error ? { providerError: judged.error } : {}),
    items: prioritized.slice(0, MAX_RUN_ITEMS),
  };

  if (!dryRun) {
    state.updatedAt = finishedAt;
    state.lastAuditRun = run;
    state.auditCursor = nextCursor;
    await saveHealthState(state);
    await recordRun(toHeroRun(run)).catch((error) =>
      console.warn("Movie audit run could not be recorded:", (error as Error).message),
    );
  }

  return run;
}
