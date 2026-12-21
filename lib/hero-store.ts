import seedDocument from "@/data/hero-trailers.json";
import { getMongoClient } from "./mongodb";
import { devStorageAvailable, readDevJson, writeDevJson } from "./dev-store";
import { githubStorageAvailable, readGitHubJson, writeGitHubJson } from "./github-store";
import { normalizeHeroItems, type HeroItem, type HeroRun } from "./hero-types";
import { MAX_RUNS, lastRunOfKind, pruneRuns, retentionCutoff } from "./activity-log";
import type { StorageKind } from "./settings-store";

const DB_NAME = "tott_movies";
const HERO_COLLECTION = "hero_trailers";
const RUNS_COLLECTION = "hero_runs";
const LOCK_COLLECTION = "hero_locks";
const LOCK_ID = "refresh";

const DEV_HERO = "hero.json";
const DEV_RUNS = "hero-runs.json";
const DEV_LOCK = "hero-lock.json";

export type HeroState = {
  items: HeroItem[];
  source: "mongodb" | "github" | "dev-file" | "seed";
  storage: StorageKind;
  updatedAt: string;
};

type HeroDoc = {
  _id: string;
  items: HeroItem[];
  source?: string;
  updatedAt: string;
};

type RunDoc = HeroRun & { _id: string };

type LockDoc = {
  _id: string;
  owner: string;
  expiresAt: Date;
  startedAt: Date;
};

function seedItems(): HeroItem[] {
  return normalizeHeroItems((seedDocument as { items?: unknown }).items);
}

function seedUpdatedAt(): string {
  const value = (seedDocument as { updatedAt?: unknown }).updatedAt;
  return typeof value === "string" ? value : new Date(0).toISOString();
}

export function storageKind(): StorageKind {
  if (process.env.MONGODB_URI) return "mongodb";
  if (githubStorageAvailable()) return "github";
  if (devStorageAvailable()) return "dev-file";
  return "unavailable";
}

async function mongoHero() {
  const client = await getMongoClient();
  return client.db(DB_NAME).collection<HeroDoc>(HERO_COLLECTION);
}

export async function getHeroState(): Promise<HeroState> {
  if (process.env.MONGODB_URI) {
    try {
      const collection = await mongoHero();
      const doc = await collection.findOne({ _id: "current" });
      const items = normalizeHeroItems(doc?.items);
      if (items.length > 0) {
        return {
          items,
          source: "mongodb",
          storage: "mongodb",
          updatedAt:
            typeof doc?.updatedAt === "string" ? doc.updatedAt : new Date(0).toISOString(),
        };
      }
    } catch (error) {
      console.warn("Hero state could not be read from MongoDB:", (error as Error).message);
    }
  }

  if (githubStorageAvailable()) {
    try {
      const stored = await readGitHubJson<{
        items?: unknown;
        updatedAt?: string;
      } | null>(DEV_HERO, null);
      const items = normalizeHeroItems(stored?.items);
      if (items.length > 0) {
        return {
          items,
          source: "github",
          storage: "github",
          updatedAt: stored?.updatedAt || new Date(0).toISOString(),
        };
      }
    } catch (error) {
      console.warn("GitHub hero state could not be read:", (error as Error).message);
    }
  }

  if (devStorageAvailable()) {
    try {
      const stored = await readDevJson<{
        items?: unknown;
        updatedAt?: string;
      } | null>(DEV_HERO, null);
      const items = normalizeHeroItems(stored?.items);
      if (items.length > 0) {
        return {
          items,
          source: "dev-file",
          storage: "dev-file",
          updatedAt: stored?.updatedAt || new Date(0).toISOString(),
        };
      }
    } catch (error) {
      console.warn("Local hero state could not be read:", (error as Error).message);
    }
  }

  return {
    items: seedItems(),
    source: "seed",
    storage: storageKind(),
    updatedAt: seedUpdatedAt(),
  };
}

export async function getHeroItems(): Promise<HeroItem[]> {
  return (await getHeroState()).items;
}

export async function saveHeroItems(
  items: HeroItem[],
  meta: { source: string },
): Promise<string> {
  const updatedAt = new Date().toISOString();
  const safeItems = normalizeHeroItems(items);
  if (safeItems.length === 0) throw new Error("Refusing to save an empty hero carousel");

  if (process.env.MONGODB_URI) {
    const collection = await mongoHero();
    await collection.updateOne(
      { _id: "current" },
      {
        $set: {
          items: safeItems,
          source: meta.source,
          updatedAt,
        },
      },
      { upsert: true },
    );
    return updatedAt;
  }

  if (githubStorageAvailable()) {
    await writeGitHubJson(
      DEV_HERO,
      {
        items: safeItems,
        source: meta.source,
        updatedAt,
      },
      "chore(trailers): sync hero lineup",
    );
    return updatedAt;
  }

  if (devStorageAvailable()) {
    await writeDevJson(DEV_HERO, {
      items: safeItems,
      source: meta.source,
      updatedAt,
    });
    return updatedAt;
  }

  throw new Error(
    "No writable storage. Hero automation needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO to publish updates.",
  );
}

function sanitizeRun(run: HeroRun): HeroRun {
  return {
    ...run,
    providerError: run.providerError?.slice(0, 500),
    items: run.items.slice(0, 30).map((item) => ({
      ...item,
      reason: item.reason.slice(0, 500),
      rejected: item.rejected.slice(0, 8).map((candidate) => ({
        ...candidate,
        title: candidate.title?.slice(0, 200),
        channel: candidate.channel?.slice(0, 120),
        reason: candidate.reason.slice(0, 300),
      })),
      proposed: item.proposed
        ?.slice(0, 4)
        .map((candidate) => ({
          ...candidate,
          reason: candidate.reason.slice(0, 300),
        })),
    })),
  };
}

export async function recordRun(run: HeroRun): Promise<void> {
  const safe = sanitizeRun(run);
  try {
    if (process.env.MONGODB_URI) {
      const client = await getMongoClient();
      const collection = client.db(DB_NAME).collection<RunDoc>(RUNS_COLLECTION);
      await collection.insertOne({ ...safe, _id: safe.id });
      // Auto-clear: drop runs past the 15-day window (activity-log.ts), then
      // enforce the hard cap on whatever remains.
      const cutoff = new Date(retentionCutoff(Date.now())).toISOString();
      await collection.deleteMany({ startedAt: { $lt: cutoff } });
      const stale = await collection
        .find({}, { projection: { _id: 1 } })
        .sort({ startedAt: -1 })
        .skip(MAX_RUNS)
        .toArray();
      if (stale.length > 0) {
        await collection.deleteMany({ _id: { $in: stale.map((doc) => doc._id) } });
      }
      return;
    }

    if (githubStorageAvailable()) {
      const runs = await readGitHubJson<HeroRun[]>(DEV_RUNS, []);
      await writeGitHubJson(
        DEV_RUNS,
        pruneRuns([safe, ...runs], Date.now()),
        "chore(trailers): record refresh run",
      );
      return;
    }

    if (devStorageAvailable()) {
      const runs = await readDevJson<HeroRun[]>(DEV_RUNS, []);
      await writeDevJson(DEV_RUNS, pruneRuns([safe, ...runs], Date.now()));
    }
  } catch (error) {
    console.warn("Hero run could not be recorded:", (error as Error).message);
  }
}

export async function getRuns(limit = 10): Promise<HeroRun[]> {
  const safeLimit = Math.max(1, Math.min(limit, MAX_RUNS));
  // Reads apply the 15-day window too, so history disappears from the admin
  // panel the moment it ages out — even before the next run rewrites storage.
  const cutoff = new Date(retentionCutoff(Date.now())).toISOString();
  if (process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      const docs = await client
        .db(DB_NAME)
        .collection<RunDoc>(RUNS_COLLECTION)
        .find({ startedAt: { $gte: cutoff } })
        .sort({ startedAt: -1 })
        .limit(safeLimit)
        .toArray();
      return docs as unknown as HeroRun[];
    } catch (error) {
      console.warn("Hero runs could not be read:", (error as Error).message);
      return [];
    }
  }

  if (githubStorageAvailable()) {
    try {
      const runs = await readGitHubJson<HeroRun[]>(DEV_RUNS, []);
      return pruneRuns(runs, Date.now()).slice(0, safeLimit);
    } catch (error) {
      console.warn("GitHub hero runs could not be read:", (error as Error).message);
      return [];
    }
  }

  if (devStorageAvailable()) {
    const runs = await readDevJson<HeroRun[]>(DEV_RUNS, []);
    return pruneRuns(runs, Date.now()).slice(0, safeLimit);
  }

  return [];
}

export async function getLastRun(kind?: HeroRun["kind"]): Promise<HeroRun | null> {
  if (!kind) {
    const runs = await getRuns(1);
    return runs[0] ?? null;
  }
  return lastRunOfKind(await getRuns(MAX_RUNS), kind);
}

function lockExpiry(value: Date | string): number {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

export async function acquireLock(
  owner: string,
  ttlMs = 10 * 60 * 1000,
): Promise<boolean> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  if (process.env.MONGODB_URI) {
    const client = await getMongoClient();
    const collection = client.db(DB_NAME).collection<LockDoc>(LOCK_COLLECTION);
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
      const current = await readGitHubJson<{
        owner?: string;
        expiresAt?: string;
      } | null>(DEV_LOCK, null);
      if (current?.expiresAt && lockExpiry(current.expiresAt) > now.getTime()) {
        if (current.owner !== owner) return false;
      }
      await writeGitHubJson(
        DEV_LOCK,
        {
          owner,
          expiresAt: expiresAt.toISOString(),
          startedAt: now.toISOString(),
        },
        "chore(trailers): acquire refresh lock",
      );
      return true;
    } catch {
      // A lock write failure should not block a scheduled refresh; worst case
      // two refreshes run close together and the second one is a no-op.
      return true;
    }
  }

  if (devStorageAvailable()) {
    const current = await readDevJson<{
      owner?: string;
      expiresAt?: string;
    } | null>(DEV_LOCK, null);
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

export async function releaseLock(owner: string): Promise<void> {
  if (process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      await client
        .db(DB_NAME)
        .collection<LockDoc>(LOCK_COLLECTION)
        .deleteOne({ _id: LOCK_ID, owner });
    } catch {
      // best effort
    }
    return;
  }

  if (githubStorageAvailable()) {
    try {
      const current = await readGitHubJson<{ owner?: string } | null>(DEV_LOCK, null);
      if (current?.owner === owner) {
        await writeGitHubJson(DEV_LOCK, null, "chore(trailers): release refresh lock");
      }
    } catch {
      // best effort
    }
    return;
  }

  if (devStorageAvailable()) {
    try {
      const current = await readDevJson<{ owner?: string } | null>(DEV_LOCK, null);
      if (current?.owner === owner) {
        await writeDevJson(DEV_LOCK, null);
      }
    } catch {
      // best effort
    }
  }
}
