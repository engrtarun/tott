// Scheduled publishing for "Next on ToTT".
//
// A due queue row is copied into the catalog (MongoDB `movies` collection) or,
// on the GitHub/dev-file tiers, the published queue row itself is the catalog.
// Every step is idempotent: the Mongo _id is the queue id, so a crash between
// the catalog write and the queue save cannot duplicate a movie.

import { getMongoClient } from "./mongodb";
import { runMovieAudit } from "./movie-audit-run";
import {
  dueScheduledItems,
  emptyRunSummary,
  evaluateUpcomingAssets,
  nextUpcomingAt,
  publicUpcomingItem,
  stripItems,
  type UpcomingMovie,
  type UpcomingPublicItem,
  type UpcomingRun,
} from "./upcoming-schedule";
import {
  loadUpcomingState,
  saveUpcomingState,
  upcomingCatalogPersists,
  upcomingStorageKind,
  withUpcomingLock,
} from "./upcoming-store";

const DB_NAME = "tott_movies";
const PUBLISH_LOCK_TTL_MS = 3 * 60 * 1000;

type PublishedMovieDoc = {
  _id: string;
  title: string;
  year: string;
  description: string;
  tags: string[];
  qualityBadges: string[];
  trailerUrl: string;
  watchUrl: string;
  thumbnailType: string;
  thumbnailUrl: string;
  director: string;
  stars: string;
  genre: string;
  language: string;
  source: string;
  queueId: string;
  createdAt?: Date;
};

export type PublishTrigger = "cron" | "lazy" | "admin" | "manual";

export type PublishOutcome = {
  status: "ok" | "locked" | "skipped";
  published: number;
  failed: number;
  run?: UpcomingRun;
  skipped?: string;
};

function catalogTags(item: UpcomingMovie): string[] {
  const tags: string[] = [];
  for (const tag of [item.quality, ...item.tags, item.language, item.genre]) {
    if (typeof tag === "string" && tag.trim() && !tags.includes(tag.trim())) tags.push(tag.trim());
  }
  return tags;
}

async function upsertMongoMovie(item: UpcomingMovie, publishedAtIso: string): Promise<void> {
  const client = await getMongoClient();
  const collection = client.db(DB_NAME).collection<PublishedMovieDoc>("movies");
  const fields: Omit<PublishedMovieDoc, "_id" | "createdAt"> = {
    title: item.title,
    year: item.year,
    description: item.description,
    tags: catalogTags(item),
    qualityBadges: [item.quality],
    trailerUrl: `https://www.youtube.com/watch?v=${item.trailerVideoId}`,
    watchUrl: `https://www.youtube.com/watch?v=${item.movieVideoId}`,
    thumbnailType: "link",
    thumbnailUrl: item.poster,
    director: item.director || "",
    stars: item.stars || "",
    genre: item.genre || "TOTT",
    language: item.language,
    source: "next-on-tott",
    queueId: item.id,
  };
  await collection.updateOne(
    { _id: item.id },
    {
      $set: fields,
      $setOnInsert: { createdAt: new Date(publishedAtIso) },
    },
    { upsert: true },
  );
}

function isGatedTrigger(trigger: PublishTrigger): boolean {
  return trigger === "cron" || trigger === "lazy";
}

export async function publishDueUpcoming(
  options: {
    trigger?: PublishTrigger;
    now?: Date;
    /** Ignore the autoPublish setting (admin "publish due now"). */
    force?: boolean;
  } = {},
): Promise<PublishOutcome> {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const trigger: PublishTrigger = options.trigger || "manual";

  if (upcomingStorageKind() === "unavailable") {
    return {
      status: "skipped",
      published: 0,
      failed: 0,
      skipped: "No writable storage for the Next on ToTT queue.",
    };
  }

  // Cheap pre-check: homepage renders must not touch the lock every request.
  try {
    const preview = await loadUpcomingState();
    if (isGatedTrigger(trigger) && !options.force && !preview.settings.autoPublish) {
      return {
        status: "skipped",
        published: 0,
        failed: 0,
        skipped: "Automatic publishing is turned off in Next on ToTT Studio.",
      };
    }
    if (dueScheduledItems(preview.items, nowMs).length === 0) {
      return {
        status: "ok",
        published: 0,
        failed: 0,
        skipped: "No scheduled titles are due.",
      };
    }
  } catch (error) {
    console.warn("Upcoming queue pre-check failed:", (error as Error).message);
  }

  const owner = `publish-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const publishedIds: string[] = [];
  const outcome = await withUpcomingLock(
    owner,
    async (): Promise<PublishOutcome> => {
      const state = await loadUpcomingState();
      const nowIso = new Date(nowMs).toISOString();
      if (isGatedTrigger(trigger) && !options.force && !state.settings.autoPublish) {
        return {
          status: "skipped",
          published: 0,
          failed: 0,
          skipped: "Automatic publishing is turned off in Next on ToTT Studio.",
        };
      }

      const due = dueScheduledItems(state.items, nowMs);
      if (due.length === 0) {
        return {
          status: "ok",
          published: 0,
          failed: 0,
          skipped: "No scheduled titles are due.",
        };
      }

      const updated = new Map<string, UpcomingMovie>();
      const runItems: UpcomingRun["items"] = [];
      let published = 0;
      let failed = 0;

      for (const item of due) {
        try {
          if (upcomingCatalogPersists()) {
            await upsertMongoMovie(item, nowIso);
          }
          const doneAt = new Date(nowMs).toISOString();
          const next: UpcomingMovie = {
            ...item,
            status: "published",
            publishedAt: doneAt,
            publishedMovieId: item.id,
          };
          delete next.error;
          updated.set(item.id, next);
          published += 1;
          publishedIds.push(item.id);
          runItems.push({
            title: item.title,
            year: item.year,
            action: "published",
            reason: upcomingCatalogPersists()
              ? "Published into the catalog (movies collection)"
              : "Published from the queue (published row is the catalog)",
            poster: item.poster,
            trailerVideoId: item.trailerVideoId,
            movieVideoId: item.movieVideoId,
          });
        } catch (error) {
          const message = `Publish failed: ${(error as Error).message}`;
          const next: UpcomingMovie = {
            ...item,
            status: "failed",
            error: message.slice(0, 400),
          };
          updated.set(item.id, next);
          failed += 1;
          runItems.push({
            title: item.title,
            year: item.year,
            action: "failed",
            reason: message,
            poster: item.poster,
            trailerVideoId: item.trailerVideoId,
            movieVideoId: item.movieVideoId,
            failures: [message],
          });
        }
      }

      const finishedAt = new Date().toISOString();
      const run: UpcomingRun = {
        id: `${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        kind: "publish",
        startedAt: nowIso,
        finishedAt,
        trigger,
        provider: "queue",
        status: published > 0 && failed === 0 ? "ok" : published > 0 ? "partial" : "error",
        summary: {
          ...emptyRunSummary(),
          requested: due.length,
          published,
          failed,
        },
        items: runItems,
      };

      const nextState = {
        ...state,
        items: state.items.map((item) => updated.get(item.id) ?? item),
        runs: [run, ...state.runs],
      };
      await saveUpcomingState(
        nextState,
        published > 0
          ? `chore(upcoming): publish ${published} title(s)`
          : "chore(upcoming): record failed publish run",
      );

      return { status: "ok", published, failed, run };
    },
    PUBLISH_LOCK_TTL_MS,
  );

  if (outcome === null) {
    return { status: "locked", published: 0, failed: 0 };
  }

  // Auto-test every freshly published title (outside the queue lock): a
  // missing watch link, English-only audio or a confirmed title mismatch
  // unlists it right away and files the finding for admin review.
  if (publishedIds.length > 0) {
    try {
      await runMovieAudit({ ids: publishedIds, trigger: "publish" });
    } catch (error) {
      console.warn("Movie audit after publish failed:", (error as Error).message);
    }
  }
  return outcome;
}

/**
 * Admin action: publish one queue row immediately (before its publishAt) or
 * retry a row whose earlier publish failed. Re-checks the asset gate for rows
 * that are not currently scheduled.
 */
export async function publishQueueItemNow(
  id: string,
  options: { trigger?: PublishTrigger; now?: Date } = {},
): Promise<{
  status: "ok" | "locked" | "skipped";
  error?: string;
  item?: UpcomingMovie;
  run?: UpcomingRun;
}> {
  if (upcomingStorageKind() === "unavailable") {
    return { status: "skipped", error: "No writable storage for the Next on ToTT queue." };
  }
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const owner = `manual-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const trigger: PublishTrigger = options.trigger || "admin";

  const result = await withUpcomingLock(
    owner,
    async () => {
      const state = await loadUpcomingState();
      const item = state.items.find((entry) => entry.id === id);
      if (!item) return { status: "skipped" as const, error: "Queue item not found." };
      if (item.status === "cancelled") {
        return { status: "skipped" as const, error: "Cancelled titles cannot be published." };
      }
      if (item.status === "published") {
        return { status: "ok" as const, item };
      }
      if (item.status === "failed") {
        const gate = evaluateUpcomingAssets(item.checks);
        if (!gate.accepted) {
          return {
            status: "skipped" as const,
            error: `Assets are still unverified: ${gate.failures.join("; ")}`,
          };
        }
      }
      try {
        if (upcomingCatalogPersists()) {
          await upsertMongoMovie(item, new Date(nowMs).toISOString());
        }
      } catch (error) {
        const message = `Publish failed: ${(error as Error).message}`;
        const failedItem: UpcomingMovie = { ...item, status: "failed", error: message.slice(0, 400) };
        await saveUpcomingState(
          {
            ...state,
            items: state.items.map((entry) => (entry.id === id ? failedItem : entry)),
          },
          "chore(upcoming): record failed manual publish",
        );
        return { status: "skipped" as const, error: message, item: failedItem };
      }

      const doneIso = new Date(nowMs).toISOString();
      const publishedItem: UpcomingMovie = {
        ...item,
        status: "published",
        publishedAt: doneIso,
        publishedMovieId: item.id,
      };
      delete publishedItem.error;
      const run: UpcomingRun = {
        id: `${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        kind: "publish",
        startedAt: doneIso,
        finishedAt: new Date().toISOString(),
        trigger,
        provider: "queue",
        status: "ok",
        summary: { ...emptyRunSummary(), requested: 1, published: 1 },
        items: [
          {
            title: item.title,
            year: item.year,
            action: "published",
            reason: "Published manually from Next on ToTT Studio",
            poster: item.poster,
            trailerVideoId: item.trailerVideoId,
            movieVideoId: item.movieVideoId,
          },
        ],
      };
      await saveUpcomingState(
        {
          ...state,
          items: state.items.map((entry) => (entry.id === id ? publishedItem : entry)),
          runs: [run, ...state.runs],
        },
        `chore(upcoming): publish "${item.title}" now`,
      );
      return { status: "ok" as const, item: publishedItem, run };
    },
    PUBLISH_LOCK_TTL_MS,
  );

  // Same per-publish audit as the scheduled path: only when this call actually
  // published (the "already published" early return carries no run).
  if (result?.run && result.item?.status === "published") {
    try {
      await runMovieAudit({ ids: [id], trigger: "publish" });
    } catch (error) {
      console.warn("Movie audit after manual publish failed:", (error as Error).message);
    }
  }

  return result ?? { status: "locked", error: "Another queue job is running. Try again shortly." };
}

/** Best-effort publish tick for homepage renders and API reads. Never throws. */
export async function lazyPublishUpcoming(): Promise<PublishOutcome | null> {
  try {
    if (upcomingStorageKind() === "unavailable") return null;
    return await publishDueUpcoming({ trigger: "lazy" });
  } catch (error) {
    console.warn("Lazy upcoming publish skipped:", (error as Error).message);
    return null;
  }
}

export type UpcomingPublicPayload = {
  items: UpcomingPublicItem[];
  nextPublishAt: string | null;
  serverNow: string;
  storage: string;
};

/**
 * What the homepage strip and GET /api/upcoming serve: only the upcoming
 * scheduled titles for the next drop. Already-published titles are omitted,
 * and the strip hides itself when nothing is scheduled.
 */
export async function getUpcomingStrip(
  options: { lazy?: boolean } = {},
): Promise<UpcomingPublicPayload> {
  if (options.lazy !== false) await lazyPublishUpcoming();
  const now = new Date();
  try {
    const state = await loadUpcomingState();
    return {
      items: stripItems(state.items, now.getTime()).map(publicUpcomingItem),
      nextPublishAt: nextUpcomingAt(state.items, now.getTime()),
      serverNow: now.toISOString(),
      storage: upcomingStorageKind(),
    };
  } catch (error) {
    console.warn("Upcoming strip could not be loaded:", (error as Error).message);
    return {
      items: [],
      nextPublishAt: null,
      serverNow: now.toISOString(),
      storage: upcomingStorageKind(),
    };
  }
}
