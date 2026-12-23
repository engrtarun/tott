// Dead-link & copyright-takedown monitor.
//
// Runs from a GitHub Action once a day (or from the admin panel). Every
// catalog video is checked against YouTube; dead ones get a Groq-powered
// re-upload search, the deterministic guard in lib/dead-link.ts judges each
// candidate, and anything that cannot be healed is hidden from users until
// the admin chooses to keep it or leave it hidden.
//
// Storage mirrors lib/hero-store.ts: MongoDB when configured, the GitHub
// Contents API in production, the local .data/ folder in development.

import catalogJson from "@/data/youtube-movies.json";
import { proposeReuploads } from "./ai-providers";
import {
  classifyRestrictions,
  effectiveVideoId,
  healthCounts,
  isCatalogVideoCheckable,
  isMovieHidden,
  needsDecision,
  primaryRestriction,
  resolveCatalogVideoId,
  verifyReupload,
  withCarriedAuditState,
  type HealthDecision,
  type MovieCheckStatus,
  type MovieHealthEntry,
  type MovieHealthRun,
  type MovieHealthState,
  type MovieRestriction,
  type ReplacementCandidate,
} from "./dead-link";
import { devStorageAvailable, readDevJson, writeDevJson } from "./dev-store";
import { githubStorageAvailable, readGitHubJson, writeGitHubJson } from "./github-store";
import type { HeroRun, HeroRunItem, ProposedCandidate, RejectedCandidate } from "./hero-types";
import { recordRun, storageKind } from "./hero-store";
import { getMongoClient } from "./mongodb";
import { resolveProviders } from "./settings-store";
import { searchYouTube } from "./youtube-search";
import {
  checkVideoAvailable,
  fetchVideoMetas,
  usesYouTubeApi,
} from "./youtube-meta";
import type { VideoMeta } from "./trailer-verifier";

const HEALTH_FILE = "movie-health.json";
const HEALTH_COLLECTION = "movie_health";
const HEALTH_ID = "current";
const DB_NAME = "tott_movies";

/** Heal at most this many dead links per run (Groq browser search is slow). */
const MAX_HEALS = 8;
/** Without YOUTUBE_API_KEY, oEmbed checks and scrapes are capped per run. */
const NO_KEY_CHECK_LIMIT = 30;
const NO_KEY_HEALS = 2;
const MAX_AI_CANDIDATES = 3;
const MAX_SEARCH_CANDIDATES = 8;
const MAX_REUPLOAD_CANDIDATES = 10;
const NO_KEY_CANDIDATES = 5;

export type CatalogMovie = {
  id: string;
  title: string;
  year?: number | string;
  studio?: string;
  runtime?: string;
  tags?: string[];
  language?: string;
};

type CatalogMovieJson = {
  id: string;
  title: string;
  year?: number | string;
  studio?: string;
  runtime?: string;
  tags?: string[];
  language?: string;
};

const catalog = catalogJson as unknown as CatalogMovieJson[];

type Candidate = {
  videoId: string;
  confidence: number;
  reason: string;
  source: "ai" | "search";
};

type MetaCheck = {
  status: MovieCheckStatus;
  reason: string;
  restriction?: MovieRestriction;
};

type HealthDoc = MovieHealthState & { _id: string };

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `health-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function emptyState(): MovieHealthState {
  return { updatedAt: new Date(0).toISOString(), movies: {} };
}

function normalizeState(value: unknown): MovieHealthState | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<MovieHealthState>;
  if (!raw.movies || typeof raw.movies !== "object" || Array.isArray(raw.movies)) {
    return null;
  }
  return {
    updatedAt:
      typeof raw.updatedAt === "string" ? raw.updatedAt : new Date(0).toISOString(),
    ...(raw.lastRun && typeof raw.lastRun === "object" ? { lastRun: raw.lastRun } : {}),
    ...(raw.lastAuditRun && typeof raw.lastAuditRun === "object"
      ? { lastAuditRun: raw.lastAuditRun }
      : {}),
    movies: raw.movies as Record<string, MovieHealthEntry>,
    ...(typeof raw.checkedCursor === "number" ? { checkedCursor: raw.checkedCursor } : {}),
    ...(typeof raw.auditCursor === "number" ? { auditCursor: raw.auditCursor } : {}),
  };
}

async function mongoHealth() {
  const client = await getMongoClient();
  return client.db(DB_NAME).collection<HealthDoc>(HEALTH_COLLECTION);
}

export async function getHealthState(): Promise<MovieHealthState> {
  if (process.env.MONGODB_URI) {
    try {
      const doc = await (await mongoHealth()).findOne({ _id: HEALTH_ID });
      const state = normalizeState(doc);
      if (state) return state;
    } catch (error) {
      console.warn("Movie health could not be read from MongoDB:", (error as Error).message);
    }
  }

  if (githubStorageAvailable()) {
    try {
      const stored = await readGitHubJson<unknown>(HEALTH_FILE, null);
      const state = normalizeState(stored);
      if (state) return state;
    } catch (error) {
      console.warn("Movie health could not be read from GitHub:", (error as Error).message);
    }
  }

  if (devStorageAvailable()) {
    try {
      const state = normalizeState(await readDevJson<unknown>(HEALTH_FILE, null));
      if (state) return state;
    } catch (error) {
      console.warn("Movie health could not be read locally:", (error as Error).message);
    }
  }

  return emptyState();
}

export async function saveHealthState(state: MovieHealthState): Promise<void> {
  const safe: MovieHealthState = { ...state, updatedAt: new Date().toISOString() };

  if (process.env.MONGODB_URI) {
    await (await mongoHealth()).updateOne(
      { _id: HEALTH_ID },
      { $set: safe },
      { upsert: true },
    );
    return;
  }

  if (githubStorageAvailable()) {
    await writeGitHubJson(HEALTH_FILE, safe, "chore(health): update movie link health");
    return;
  }

  if (devStorageAvailable()) {
    await writeDevJson(HEALTH_FILE, safe);
    return;
  }

  throw new Error(
    "No writable storage. The link monitor needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO.",
  );
}

/** Lightweight reader for the site: catalog id → health entry. */
export async function getMovieHealth(): Promise<Record<string, MovieHealthEntry>> {
  return (await getHealthState()).movies;
}

function checkableMovies(): CatalogMovie[] {
  return catalog.filter((movie) => isCatalogVideoCheckable(movie.id));
}

function classifyMeta(meta: VideoMeta | undefined, movie?: CatalogMovie): MetaCheck {
  if (!meta) {
    return { status: "unverified", reason: "YouTube returned no metadata for this video" };
  }
  const restrictions = classifyRestrictions({
    videoId: meta.videoId,
    title: meta.title,
    channel: meta.channel,
    durationSeconds: meta.durationSeconds,
    playable: meta.playable,
    ...(meta.embeddable !== undefined ? { embeddable: meta.embeddable } : {}),
    ...(meta.error ? { error: meta.error } : {}),
    ...(meta.ageRestricted ? { ageRestricted: true } : {}),
    ...(meta.requiresSignIn ? { requiresSignIn: true } : {}),
    ...(meta.botBlocked ? { botBlocked: true } : {}),
    ...(meta.regionBlocked ? { regionBlocked: true } : {}),
    ...(meta.defaultAudioLanguage
      ? { defaultAudioLanguage: meta.defaultAudioLanguage }
      : {}),
    ...(movie?.tags ? { tags: movie.tags } : {}),
    ...(movie?.language ? { language: movie.language } : {}),
  });
  const primary = primaryRestriction(restrictions);
  const blocking = restrictions.filter((restriction) => restriction.blocking);
  if (blocking.length > 0) {
    const failures = blocking.map((restriction) => restriction.detail);
    if (!meta.playable && meta.error) failures.push(meta.error);
    if (meta.embeddable === false) failures.push("video does not allow embedding");
    return {
      status: "dead",
      reason: failures.join("; "),
      restriction: blocking[0],
    };
  }
  if (restrictions.some((restriction) => restriction.kind === "bot-check")) {
    return {
      status: "unverified",
      reason:
        primary?.detail ??
        "YouTube bot check blocked verification — not hidden, retry later",
      ...(primary ? { restriction: primary } : {}),
    };
  }
  const failures: string[] = [];
  if (!meta.playable) failures.push(meta.error || "video is not playable");
  if (meta.embeddable === false) failures.push("video does not allow embedding");
  if (failures.length > 0) {
    return {
      status: "dead",
      reason: failures.join("; "),
      ...(primary ? { restriction: primary } : {}),
    };
  }
  return { status: "ok", reason: "Playable and embeddable" };
}

async function checkOne(videoId: string, movie?: CatalogMovie): Promise<MetaCheck> {
  if (usesYouTubeApi()) {
    try {
      const metas = await fetchVideoMetas([videoId]);
      return classifyMeta(metas.get(videoId), movie);
    } catch (error) {
      return { status: "unverified", reason: `YouTube API failed: ${(error as Error).message}` };
    }
  }

  const availability = await checkVideoAvailable(videoId);
  if (availability.status === "ok") return { status: "ok", reason: availability.reason };
  if (availability.status === "unavailable") {
    return { status: "dead", reason: availability.reason };
  }
  return { status: "unverified", reason: availability.reason };
}

function toProposed(candidates: Candidate[]): ProposedCandidate[] {
  return candidates.slice(0, 4).map((candidate) => ({
    videoId: candidate.videoId,
    confidence: candidate.confidence,
    reason: candidate.reason.slice(0, 300),
    source: candidate.source,
  }));
}

type ProposalOutcome = {
  candidates: Map<string, Candidate[]>;
  provider: string;
  model?: string;
  providerError?: string;
};

async function proposeCandidates(movies: CatalogMovie[]): Promise<ProposalOutcome> {
  const result: Map<string, Candidate[]> = new Map();
  let provider = "search";
  let model: string | undefined;
  const errors: string[] = [];

  try {
    const chain = await resolveProviders();
    for (const resolved of chain) {
      const proposal = await proposeReuploads(
        resolved,
        movies.map((movie) => ({
          id: movie.id,
          title: movie.title,
          year: movie.year,
          studio: movie.studio,
        })),
      );
      provider = proposal.provider;
      model = proposal.model;
      if (proposal.ok) {
        for (const [id, candidates] of proposal.candidates) {
          result.set(
            id,
            candidates
              .slice(0, MAX_AI_CANDIDATES)
              .map((candidate) => ({ ...candidate, source: "ai" as const })),
          );
        }
        return { candidates: result, provider, model };
      }
      errors.push(
        `${proposal.provider}${proposal.model ? ` (${proposal.model})` : ""}: ${
          proposal.error ?? "failed"
        }`,
      );
    }
  } catch (error) {
    errors.push((error as Error).message);
  }

  return {
    candidates: result,
    provider,
    model,
    ...(errors.length > 0 ? { providerError: errors.join(" | ") } : {}),
  };
}

type HealOutcome = {
  replacement: ReplacementCandidate | null;
  rejected: RejectedCandidate[];
  proposed: Candidate[];
};

async function healMovie(
  movie: CatalogMovie,
  aiCandidates: Candidate[],
  apiMode: boolean,
): Promise<HealOutcome> {
  const candidates: Candidate[] = [...aiCandidates];
  const seen = new Set(candidates.map((candidate) => candidate.videoId));
  const rejected: RejectedCandidate[] = [];

  // Search is a fallback and a safety net: Groq sometimes has no candidate or
  // hallucinates an id, while YouTube search almost always returns something.
  try {
    const year = movie.year ? String(movie.year) : "";
    const query = `"${movie.title}"${year ? ` ${year}` : ""} full movie`.trim();
    const found = await searchYouTube(query, 10);
    for (const video of found) {
      if (seen.has(video.videoId)) continue;
      seen.add(video.videoId);
      candidates.push({
        videoId: video.videoId,
        confidence: 0.3,
        reason: `YouTube search: ${video.channel || "unknown channel"}`,
        source: "search",
      });
      if (candidates.length >= MAX_REUPLOAD_CANDIDATES + MAX_SEARCH_CANDIDATES) break;
    }
  } catch (error) {
    rejected.push({
      videoId: "",
      reason: `YouTube search failed: ${(error as Error).message}`,
    });
  }

  const limited = candidates.slice(
    0,
    apiMode ? MAX_REUPLOAD_CANDIDATES : NO_KEY_CANDIDATES,
  );
  if (limited.length === 0) {
    return { replacement: null, rejected, proposed: candidates };
  }

  let metas = new Map<string, VideoMeta>();
  if (apiMode) {
    try {
      metas = await fetchVideoMetas(limited.map((candidate) => candidate.videoId));
    } catch (error) {
      rejected.push({
        videoId: "",
        reason: `YouTube metadata failed: ${(error as Error).message}`,
      });
      return { replacement: null, rejected, proposed: candidates };
    }
  } else {
    for (const candidate of limited) {
      try {
        metas.set(candidate.videoId, await fetchVideoMetas([candidate.videoId]).then((m) => m.get(candidate.videoId)!));
      } catch {
        // scraped metadata is best-effort in development
      }
    }
  }

  let best: ReplacementCandidate | null = null;
  for (const candidate of limited) {
    const meta = metas.get(candidate.videoId);
    if (!meta) {
      rejected.push({ videoId: candidate.videoId, reason: "no metadata returned" });
      continue;
    }
    const verdict = verifyReupload(movie, meta);
    if (!verdict.accepted) {
      rejected.push({
        videoId: candidate.videoId,
        title: meta.title,
        channel: meta.channel,
        reason: verdict.failures.join("; "),
      });
      continue;
    }
    if (!best || verdict.score > best.score) {
      best = {
        videoId: meta.videoId,
        title: meta.title,
        channel: meta.channel,
        durationSeconds: meta.durationSeconds,
        score: verdict.score,
        reason: candidate.reason,
        source: candidate.source,
        foundAt: new Date().toISOString(),
      };
    }
  }

  return { replacement: best, rejected, proposed: candidates };
}

function buildEntry(
  movie: CatalogMovie,
  result: MetaCheck,
  replacement: ReplacementCandidate | undefined,
  previous: MovieHealthEntry | undefined,
  checkedAt: string,
): MovieHealthEntry {
  const base = {
    id: movie.id,
    title: movie.title,
    ...(movie.year !== undefined ? { year: movie.year } : {}),
    videoId: resolveCatalogVideoId(movie.id),
    checkedAt,
  };

  if (result.status === "unverified") {
    if (!previous) {
      return {
        ...base,
        status: "unverified",
        reason: result.reason,
        decision: "pending",
        ...(result.restriction ? { restriction: result.restriction } : {}),
      };
    }
    const next: MovieHealthEntry = {
      ...previous,
      ...base,
      status: "unverified",
      reason: result.reason,
      decision: previous.decision,
    };
    if (result.restriction) next.restriction = result.restriction;
    else if (previous.restriction?.kind === "bot-check") delete next.restriction;
    return next;
  }

  if (result.status === "ok") {
    // A healed title goes back to "pending" (visible again), but an explicit
    // admin decision and the audit verdict survive re-checks — otherwise the
    // daily run would silently re-list a title the admin or the audit took
    // down.
    const decision: HealthDecision = replacement
      ? "pending"
      : previous?.decision === "keep" || previous?.decision === "hide"
        ? previous.decision
        : "pending";
    return {
      ...base,
      status: "ok",
      reason: replacement
        ? "Replacement re-upload is still playable and embeddable"
        : "Playable and embeddable",
      ...(replacement ? { replacement } : {}),
      decision,
      ...(decision !== "pending" && previous?.decidedAt
        ? { decidedAt: previous.decidedAt }
        : {}),
      ...(previous?.audit ? { audit: previous.audit } : {}),
    };
  }

  const decision: HealthDecision = replacement
    ? "pending"
    : previous?.decision === "keep" || previous?.decision === "hide"
      ? previous.decision
      : "pending";

    return {
      ...base,
      status: replacement ? "ok" : "dead",
      reason: replacement
        ? `Original link is blocked (${result.reason}); healed with re-upload "${replacement.title}"`
        : result.reason,
      ...(replacement ? { replacement } : {}),
      ...(!replacement && result.restriction ? { restriction: result.restriction } : {}),
      decision,
      ...(decision !== "pending" && previous?.decidedAt
        ? { decidedAt: previous.decidedAt }
        : {}),
      ...(previous?.audit ? { audit: previous.audit } : {}),
    };
}

export type HealthCheckOptions = {
  trigger?: string;
  dryRun?: boolean;
  heal?: boolean;
};

export async function runMovieHealthCheck(
  options: HealthCheckOptions = {},
): Promise<MovieHealthRun> {
  if (storageKind() === "unavailable") {
    throw new Error(
      "No writable storage. The link monitor needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO.",
    );
  }

  const trigger = options.trigger ?? "manual";
  const dryRun = options.dryRun === true;
  const healEnabled = options.heal !== false;
  const apiMode = usesYouTubeApi();
  const startedAt = new Date().toISOString();
  const previous = await getHealthState();
  const moviesToCheck = checkableMovies();

  // Check whatever the site currently plays: the original id, or the verified
  // re-upload for a movie that was already healed.
  const targets = new Map<string, string>();
  for (const movie of moviesToCheck) {
    const previousEntry = previous.movies[movie.id];
    targets.set(
      movie.id,
      previousEntry?.replacement?.videoId ?? resolveCatalogVideoId(movie.id),
    );
  }

  const results = new Map<string, MetaCheck>();
  let checkedCursor = previous.checkedCursor ?? 0;
  let providerError: string | undefined;

  if (apiMode) {
    try {
      const metas = await fetchVideoMetas([...new Set(targets.values())]);
      for (const movie of moviesToCheck) {
        const videoId = targets.get(movie.id) ?? resolveCatalogVideoId(movie.id);
        results.set(movie.id, classifyMeta(metas.get(videoId), movie));
      }
    } catch (error) {
      providerError = `YouTube API failed: ${(error as Error).message}`;
    }
  } else {
    const start =
      moviesToCheck.length > 0
        ? (previous.checkedCursor ?? 0) % moviesToCheck.length
        : 0;
    const window = moviesToCheck.slice(start, start + NO_KEY_CHECK_LIMIT);
    for (const movie of window) {
      const videoId = targets.get(movie.id) ?? resolveCatalogVideoId(movie.id);
      results.set(movie.id, await checkOne(videoId, movie));
    }
    checkedCursor =
      moviesToCheck.length > 0 ? (start + window.length) % moviesToCheck.length : 0;
  }

  const deadMovies = moviesToCheck.filter(
    (movie) => results.get(movie.id)?.status === "dead",
  );
  const replacements = new Map<string, ReplacementCandidate>();
  const rejectedByMovie = new Map<string, RejectedCandidate[]>();
  const proposedByMovie = new Map<string, Candidate[]>();
  let provider = "search";
  let model: string | undefined;

  if (healEnabled && !dryRun && deadMovies.length > 0) {
    const healLimit = apiMode ? MAX_HEALS : NO_KEY_HEALS;
    const toHeal = deadMovies.slice(0, healLimit);
    const ai = await proposeCandidates(toHeal);
    provider = ai.provider;
    model = ai.model;
    if (ai.providerError) {
      providerError = providerError
        ? `${providerError} | ${ai.providerError}`
        : ai.providerError;
    }

    for (const movie of toHeal) {
      const proposed = ai.candidates.get(movie.id) ?? [];
      proposedByMovie.set(movie.id, proposed);
      const healed = await healMovie(movie, proposed, apiMode);
      rejectedByMovie.set(movie.id, healed.rejected);
      if (healed.replacement) replacements.set(movie.id, healed.replacement);
    }
  }

  const checkedAt = new Date().toISOString();
  const nextMovies: Record<string, MovieHealthEntry> = {};
  if (results.size === 0) {
    // The whole check failed (no API key and oEmbed errors): never wipe the
    // stored decisions — keep the last known state untouched.
    Object.assign(nextMovies, previous.movies);
  } else {
    for (const movie of moviesToCheck) {
      const previousEntry = previous.movies[movie.id];
      const result = results.get(movie.id);
      if (!result) {
        // Rotating no-API-key window: this title was not checked this round.
        // Carry the previous entry forward so decisions survive every run.
        if (previousEntry) nextMovies[movie.id] = previousEntry;
        continue;
      }
      const replacement =
        result.status === "ok"
          ? previousEntry?.replacement
          : replacements.get(movie.id);
      nextMovies[movie.id] = buildEntry(movie, result, replacement, previousEntry, checkedAt);
    }
    // Keep records for catalog titles that disappeared since the last run.
    for (const [id, previousEntry] of Object.entries(previous.movies)) {
      if (!nextMovies[id]) nextMovies[id] = previousEntry;
    }
  }

  let okCount = 0;
  let deadCount = 0;
  let unverifiedCount = 0;
  for (const entry of Object.values(nextMovies)) {
    if (entry.replacement) continue;
    if (entry.status === "ok") okCount += 1;
    else if (entry.status === "dead") deadCount += 1;
    else unverifiedCount += 1;
  }
  const healedCount = Object.values(nextMovies).filter((entry) => entry.replacement).length;
  const hiddenCount = Object.values(nextMovies).filter((entry) => isMovieHidden(entry)).length;

  const finishedAt = new Date().toISOString();
  const healthRun: MovieHealthRun = {
    id: newId(),
    startedAt,
    finishedAt,
    trigger,
    provider,
    ...(model ? { model } : {}),
    checked: results.size,
    ok: okCount,
    dead: deadCount,
    healed: healedCount,
    unverified: unverifiedCount,
    hidden: hiddenCount,
    ...(providerError ? { providerError } : {}),
  };

  const nextState: MovieHealthState = withCarriedAuditState(
    {
      updatedAt: finishedAt,
      lastRun: healthRun,
      movies: nextMovies,
      ...(apiMode ? {} : { checkedCursor }),
    },
    previous,
  );
  if (!dryRun) await saveHealthState(nextState);

  // Feed the admin activity log with the same 5W1H history as hero runs.
  const checkFailed = results.size === 0;
  const runItems: HeroRunItem[] = [];
  for (const movie of moviesToCheck) {
    const entry = nextMovies[movie.id];
    const result = results.get(movie.id);
    const originalId = resolveCatalogVideoId(movie.id);
    if (!result) {
      runItems.push({
        id: movie.id,
        title: movie.title,
        action: "skipped",
        from: originalId,
        reason: checkFailed
          ? `Could not check this run (${providerError ?? "YouTube unavailable"}); previous status kept`
          : "Not in this run's check window (no YouTube API key) — previous status kept",
        rejected: [],
      });
      continue;
    }
    if (entry?.replacement && replacements.has(movie.id)) {
      runItems.push({
        id: movie.id,
        title: movie.title,
        action: "replaced",
        from: originalId,
        to: entry.replacement.videoId,
        candidateScore: entry.replacement.score,
        reason: `Dead link healed: ${entry.replacement.title} (${entry.replacement.channel || "unknown channel"}, score ${entry.replacement.score})`,
        rejected: rejectedByMovie.get(movie.id) ?? [],
        proposed: toProposed(proposedByMovie.get(movie.id) ?? []),
      });
    } else if (entry?.replacement) {
      runItems.push({
        id: movie.id,
        title: movie.title,
        action: "kept",
        from: originalId,
        to: entry.replacement.videoId,
        reason: "Replacement re-upload is still playable and embeddable",
        rejected: [],
      });
    } else if (result.status === "dead") {
      runItems.push({
        id: movie.id,
        title: movie.title,
        action: "error",
        from: originalId,
        reason: `${result.reason}; no safe re-upload found — hidden from users until admin decides`,
        rejected: rejectedByMovie.get(movie.id) ?? [],
        proposed: toProposed(proposedByMovie.get(movie.id) ?? []),
      });
    } else if (result.status === "unverified") {
      runItems.push({
        id: movie.id,
        title: movie.title,
        action: "skipped",
        from: originalId,
        reason: result.reason,
        rejected: [],
      });
    } else {
      runItems.push({
        id: movie.id,
        title: movie.title,
        action: "kept",
        from: originalId,
        reason: entry?.replacement
          ? "Replacement re-upload is still playable and embeddable"
          : "Playable and embeddable",
        rejected: [],
      });
    }
  }

  const deadWithoutHeal = deadCount;
  const run: HeroRun = {
    id: newId(),
    startedAt,
    finishedAt,
    trigger,
    kind: "dead-link",
    scope: `Movie catalog · ${moviesToCheck.length} titles`,
    provider,
    ...(model ? { model } : {}),
    status:
      results.size === 0
        ? "error"
        : deadWithoutHeal > 0 || providerError || unverifiedCount > 0
          ? "partial"
          : "ok",
    summary: {
      total: results.size,
      kept: okCount + (healedCount - replacements.size),
      replaced: replacements.size,
      pinned: unverifiedCount,
      errors: deadWithoutHeal,
    },
    ...(providerError ? { providerError } : {}),
    items: runItems,
  };
  if (!dryRun) await recordRun(run);

  return healthRun;
}

export async function applyHealthAction(
  id: string,
  action: "keep" | "hide" | "revert",
): Promise<MovieHealthEntry> {
  const state = await getHealthState();
  const entry = state.movies[id];
  if (!entry) {
    throw new Error("This movie has no health record yet — run a check first.");
  }

  const at = new Date().toISOString();
  let updated: MovieHealthEntry;
  if (action === "revert") {
    updated = { ...entry, replacement: undefined, decision: "hide", decidedAt: at };
  } else {
    updated = {
      ...entry,
      decision: action === "keep" ? "keep" : "hide",
      decidedAt: at,
    };
  }

  state.movies[id] = updated;
  await saveHealthState(state);
  return updated;
}

/**
 * Re-check one movie and, when it is dead, try to heal it right away. Used by
 * the admin panel's per-row "Recheck" button.
 */
export async function recheckMovie(id: string): Promise<MovieHealthEntry> {
  const movie = catalog.find((entry) => entry.id === id);
  if (!movie) throw new Error("Movie is not in the catalog");
  if (!isCatalogVideoCheckable(movie.id)) {
    throw new Error("This movie has no YouTube id to check");
  }

  const state = await getHealthState();
  const previousEntry = state.movies[id];
  const target = previousEntry?.replacement?.videoId ?? resolveCatalogVideoId(movie.id);
  const result = await checkOne(target, movie);
  if (result.status === "unverified") throw new Error(result.reason);

  let replacement: ReplacementCandidate | undefined;
  if (result.status === "ok") {
    replacement = target === previousEntry?.replacement?.videoId
      ? previousEntry?.replacement
      : undefined;
  } else {
    const ai = await proposeCandidates([movie]);
    const proposed = ai.candidates.get(movie.id) ?? [];
    const healed = await healMovie(movie, proposed, usesYouTubeApi());
    replacement = healed.replacement ?? undefined;
  }

  const entry = buildEntry(
    movie,
    result,
    replacement,
    previousEntry,
    new Date().toISOString(),
  );
  state.movies[id] = entry;
  await saveHealthState(state);
  return entry;
}

export type HealthViewEntry = MovieHealthEntry & {
  effectiveVideoId: string;
  hidden: boolean;
};

export type HealthView = {
  storage: string;
  updatedAt: string;
  lastRun?: MovieHealthRun;
  catalog: { total: number; checkable: number; skipped: number };
  counts: ReturnType<typeof healthCounts> & { entries: number };
  entries: HealthViewEntry[];
};

function attentionRank(entry: MovieHealthEntry): number {
  if (needsDecision(entry)) return 0;
  if (entry.status === "dead") return 1;
  if (entry.replacement) return 2;
  if (entry.status === "unverified") return 3;
  return 4;
}

export async function getHealthView(): Promise<HealthView> {
  const state = await getHealthState();
  const entries: HealthViewEntry[] = catalog
    .map((movie) => state.movies[movie.id])
    .filter((entry): entry is MovieHealthEntry => Boolean(entry))
    .map((entry) => ({
      ...entry,
      effectiveVideoId: effectiveVideoId(entry.id, entry),
      hidden: isMovieHidden(entry),
    }))
    .sort((a, b) => {
      const diff = attentionRank(a) - attentionRank(b);
      return diff !== 0 ? diff : a.title.localeCompare(b.title);
    });

  return {
    storage: storageKind(),
    updatedAt: state.updatedAt,
    ...(state.lastRun ? { lastRun: state.lastRun } : {}),
    catalog: {
      total: catalog.length,
      checkable: catalog.filter((movie) => isCatalogVideoCheckable(movie.id)).length,
      skipped: catalog.filter((movie) => !isCatalogVideoCheckable(movie.id)).length,
    },
    counts: {
      ...healthCounts(Object.values(state.movies)),
      entries: entries.length,
    },
    entries,
  };
}
