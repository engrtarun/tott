// Storage for the "Next on ToTT" queue: MongoDB → GitHub JSON → local .data
// file, the same tier order as the hero lineup (lib/hero-store.ts). Everything
// here is server-only; pure rules live in lib/upcoming-schedule.ts.

import { devStorageAvailable, readDevJson, writeDevJson } from "./dev-store";
import {
  githubStorageAvailable,
  readGitHubJson,
  readGitHubJsonFresh,
  writeGitHubJson,
} from "./github-store";
import { getMongoClient } from "./mongodb";
import type { StorageKind } from "./settings-store";
import {
  normalizeUpcomingState,
  pruneUpcomingItems,
  pruneUpcomingRuns,
  type UpcomingMovie,
  type UpcomingState,
} from "./upcoming-schedule";

const DB_NAME = "tott_movies";
const QUEUE_COLLECTION = "upcoming_queue";
const LOCK_COLLECTION = "upcoming_locks";
const JOB_COLLECTION = "upcoming_jobs";
const QUEUE_ID = "current";
const LOCK_ID = "queue";
const JOB_ID = "prepare";

const DEV_QUEUE = "upcoming-queue.json";
const DEV_LOCK = "upcoming-lock.json";
const DEV_JOB = "upcoming-prepare-job.json";

export type PublishedQueueMovie = {
  id: string;
  title: string;
  year: string;
  poster: string;
  tags: string[];
  quality: string;
  genre: string;
  director: string;
  stars: string;
  description: string;
  watchUrl: string;
  trailerUrl: string;
  movieVideoId: string;
  trailerVideoId: string;
  publishedAt: string;
  publishAt: string;
};

export function upcomingStorageKind(): StorageKind {
  if (process.env.MONGODB_URI) return "mongodb";
  if (githubStorageAvailable()) return "github";
  if (devStorageAvailable()) return "dev-file";
  return "unavailable";
}

/** With MongoDB, published queue rows are copied into `movies` and persist there. */
export function upcomingCatalogPersists(): boolean {
  return Boolean(process.env.MONGODB_URI);
}

type QueueDoc = UpcomingState & { _id?: string };
type LockDoc = { _id: string; owner: string; expiresAt: Date; startedAt: Date };
type JobDoc = Record<string, unknown> & { _id?: string };

function cleanup(state: UpcomingState, now = Date.now()): UpcomingState {
  return {
    ...state,
    runs: pruneUpcomingRuns(state.runs, now),
    items: pruneUpcomingItems(state.items, now, upcomingCatalogPersists()),
  };
}

async function mongoQueue() {
  const client = await getMongoClient();
  return client.db(DB_NAME).collection<QueueDoc>(QUEUE_COLLECTION);
}

async function mongoLocks() {
  const client = await getMongoClient();
  return client.db(DB_NAME).collection<LockDoc>(LOCK_COLLECTION);
}

export async function loadUpcomingState(
  options: { fresh?: boolean } = {},
): Promise<UpcomingState> {
  if (process.env.MONGODB_URI) {
    try {
      const collection = await mongoQueue();
      const doc = await collection.findOne({ _id: QUEUE_ID });
      if (doc) return cleanup(normalizeUpcomingState(doc));
    } catch (error) {
      console.warn("Upcoming queue could not be read from MongoDB:", (error as Error).message);
    }
  }

  if (githubStorageAvailable()) {
    try {
      const stored = options.fresh
        ? await readGitHubJsonFresh<unknown>(DEV_QUEUE, null)
        : await readGitHubJson<unknown>(DEV_QUEUE, null);
      if (stored) return cleanup(normalizeUpcomingState(stored));
    } catch (error) {
      console.warn("GitHub upcoming queue could not be read:", (error as Error).message);
    }
  }

  if (devStorageAvailable()) {
    try {
      const stored = await readDevJson<unknown>(DEV_QUEUE, null);
      if (stored) return cleanup(normalizeUpcomingState(stored));
    } catch (error) {
      console.warn("Local upcoming queue could not be read:", (error as Error).message);
    }
  }

  return cleanup(normalizeUpcomingState(null));
}

export async function saveUpcomingState(
  state: UpcomingState,
  message = "sync Next on ToTT queue",
): Promise<UpcomingState> {
  const now = new Date().toISOString();
  const safe = cleanup({ ...normalizeUpcomingState(state), updatedAt: now });

  if (process.env.MONGODB_URI) {
    const collection = await mongoQueue();
    await collection.updateOne(
      { _id: QUEUE_ID },
      { $set: { ...safe } },
      { upsert: true },
    );
    return safe;
  }

  if (githubStorageAvailable()) {
    await writeGitHubJson(DEV_QUEUE, safe, message);
    return safe;
  }

  if (devStorageAvailable()) {
    await writeDevJson(DEV_QUEUE, safe);
    return safe;
  }

  throw new Error(
    "No writable storage. Next on ToTT needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO to save its queue.",
  );
}

/* -------------------------------------------------------------------------- */
/* Multi-step prepare job                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The planner now runs as a sequence of small Worker invocations (one
 * candidate per call) so every step stays well under Cloudflare's subrequest
 * limit. The in-flight job is persisted here between calls; the queue itself
 * is only written when the job finishes.
 */
export async function loadUpcomingPrepareJob<T>(): Promise<T | null> {
  if (process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      const doc = await client
        .db(DB_NAME)
        .collection<JobDoc>(JOB_COLLECTION)
        .findOne({ _id: JOB_ID });
      if (doc) {
        const job = { ...doc } as Record<string, unknown>;
        delete job._id;
        return normalizePrepareJob(job) as T;
      }
      return null;
    } catch (error) {
      console.warn("Upcoming prepare job could not be read from MongoDB:", (error as Error).message);
      return null;
    }
  }

  if (githubStorageAvailable()) {
    try {
      const stored = await readGitHubJsonFresh<unknown>(DEV_JOB, null);
      return stored ? (normalizePrepareJob(stored) as T) : null;
    } catch (error) {
      console.warn("Upcoming prepare job could not be read from GitHub:", (error as Error).message);
      return null;
    }
  }

  if (devStorageAvailable()) {
    try {
      const stored = await readDevJson<unknown>(DEV_JOB, null);
      return stored ? (normalizePrepareJob(stored) as T) : null;
    } catch (error) {
      console.warn("Upcoming prepare job could not be read locally:", (error as Error).message);
      return null;
    }
  }

  return null;
}

export async function saveUpcomingPrepareJob(job: unknown): Promise<void> {
  if (process.env.MONGODB_URI) {
    const client = await getMongoClient();
    await client
      .db(DB_NAME)
      .collection<JobDoc>(JOB_COLLECTION)
      .updateOne({ _id: JOB_ID }, { $set: job as Record<string, unknown> }, { upsert: true });
    return;
  }

  if (githubStorageAvailable()) {
    await writeGitHubJson(DEV_JOB, job, "chore(upcoming): prepare job progress");
    return;
  }

  if (devStorageAvailable()) {
    await writeDevJson(DEV_JOB, job);
    return;
  }

  throw new Error("No writable storage for the Next on ToTT prepare job.");
}

export async function clearUpcomingPrepareJob(): Promise<void> {
  if (process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      await client.db(DB_NAME).collection<JobDoc>(JOB_COLLECTION).deleteOne({ _id: JOB_ID });
    } catch {
      // best effort
    }
    return;
  }

  if (githubStorageAvailable()) {
    try {
      await writeGitHubJson(DEV_JOB, null, "chore(upcoming): clear prepare job");
    } catch {
      // best effort; the next finish tick is idempotent and retries the clear
    }
    return;
  }

  if (devStorageAvailable()) {
    try {
      await writeDevJson(DEV_JOB, null);
    } catch {
      // best effort
    }
  }
}

function normalizePrepareJob(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as { id?: unknown; phase?: unknown };
  if (typeof raw.id !== "string" || typeof raw.phase !== "string") return null;
  return value;
}

/* -------------------------------------------------------------------------- */
/* Cross-process queue lock                                                    */
/* -------------------------------------------------------------------------- */

function lockExpiry(value: unknown): number {
  const date = value instanceof Date ? value : new Date(String(value ?? ""));
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

export async function acquireUpcomingLock(
  owner: string,
  ttlMs = 5 * 60 * 1000,
): Promise<boolean> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  if (process.env.MONGODB_URI) {
    const collection = await mongoLocks();
    const current = await collection.findOne({ _id: LOCK_ID });
    if (current) {
      const expires = lockExpiry(current.expiresAt);
      if (expires > now.getTime() && current.owner !== owner) return false;
      const result = await collection.updateOne(
        { _id: LOCK_ID, owner: current.owner },
        { $set: { owner, expiresAt, startedAt: now } },
      );
      return result.modifiedCount === 1 || result.matchedCount === 1;
    }
    try {
      await collection.insertOne({ _id: LOCK_ID, owner, expiresAt, startedAt: now });
      return true;
    } catch {
      return false;
    }
  }

  if (githubStorageAvailable()) {
    try {
      const current = await readGitHubJson<{ owner?: string; expiresAt?: string } | null>(DEV_LOCK, null);
      if (current?.expiresAt && lockExpiry(current.expiresAt) > now.getTime()) {
        if (current.owner !== owner) return false;
      }
      await writeGitHubJson(
        DEV_LOCK,
        { owner, expiresAt: expiresAt.toISOString(), startedAt: now.toISOString() },
        "chore(upcoming): acquire queue lock",
      );
      return true;
    } catch {
      // A lock failure should never block the publish tick; the save layer is
      // idempotent, worst case two ticks overlap briefly.
      return true;
    }
  }

  if (devStorageAvailable()) {
    const current = await readDevJson<{ owner?: string; expiresAt?: string } | null>(DEV_LOCK, null);
    if (current?.expiresAt && lockExpiry(current.expiresAt) > now.getTime()) {
      if (current.owner !== owner) return false;
    }
    await writeDevJson(DEV_LOCK, {
      owner,
      expiresAt: expiresAt.toISOString(),
      startedAt: now.toISOString(),
    });
    return true;
  }

  return false;
}

export async function releaseUpcomingLock(owner: string): Promise<void> {
  if (process.env.MONGODB_URI) {
    try {
      const collection = await mongoLocks();
      await collection.deleteOne({ _id: LOCK_ID, owner });
    } catch {
      // best effort
    }
    return;
  }

  if (githubStorageAvailable()) {
    try {
      const current = await readGitHubJson<{ owner?: string } | null>(DEV_LOCK, null);
      if (current?.owner === owner) {
        await writeGitHubJson(DEV_LOCK, null, "chore(upcoming): release queue lock");
      }
    } catch {
      // best effort
    }
    return;
  }

  if (devStorageAvailable()) {
    try {
      const current = await readDevJson<{ owner?: string } | null>(DEV_LOCK, null);
      if (current?.owner === owner) await writeDevJson(DEV_LOCK, null);
    } catch {
      // best effort
    }
  }
}

/**
 * Runs `task` while holding the queue lock. Returns `null` when another worker
 * owns the lock. The lock is always released in `finally`.
 */
export async function withUpcomingLock<T>(
  owner: string,
  task: () => Promise<T>,
  ttlMs = 5 * 60 * 1000,
): Promise<T | null> {
  const acquired = await acquireUpcomingLock(owner, ttlMs);
  if (!acquired) return null;
  try {
    return await task();
  } finally {
    await releaseUpcomingLock(owner);
  }
}

/* -------------------------------------------------------------------------- */
/* Published queue rows → catalog                                              */
/* -------------------------------------------------------------------------- */

export function publishedQueueToCatalog(item: UpcomingMovie): PublishedQueueMovie {
  const tags: string[] = [];
  for (const tag of [item.quality, ...item.tags, item.language, item.genre]) {
    if (typeof tag === "string" && tag.trim() && !tags.includes(tag.trim())) tags.push(tag.trim());
  }
  const watchUrl = item.movieVideoId
    ? `https://www.youtube.com/watch?v=${item.movieVideoId}`
    : "";
  return {
    id: item.publishedMovieId || item.id,
    title: item.title,
    year: item.year,
    poster: item.poster,
    tags,
    quality: item.quality,
    genre: item.genre || "TOTT",
    director: item.director || "",
    stars: item.stars || "",
    description: item.description,
    watchUrl,
    trailerUrl: item.trailerVideoId
      ? `https://www.youtube.com/watch?v=${item.trailerVideoId}`
      : "",
    movieVideoId: item.movieVideoId,
    trailerVideoId: item.trailerVideoId,
    publishedAt: item.publishedAt || item.publishAt,
    publishAt: item.publishAt,
  };
}

/** Published rows of the queue, newest first (used as catalog on non-Mongo tiers). */
export async function loadPublishedQueueMovies(): Promise<PublishedQueueMovie[]> {
  const state = await loadUpcomingState();
  return state.items
    .filter((item) => item.status === "published")
    .sort((a, b) => Date.parse(b.publishedAt ?? b.publishAt) - Date.parse(a.publishedAt ?? a.publishAt))
    .map(publishedQueueToCatalog);
}
