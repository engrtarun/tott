// Durable heartbeat written by the Cloudflare cron Worker through
// /api/ops/heartbeat. Stored in the same tier order as the rest of the
// automation state (MongoDB -> GitHub JSON -> local dev file).
//
// Writes are throttled by shouldWriteHeartbeat() so a 15-minute cron does not
// create a commit every tick; failed/healthy flips are persisted immediately.

import { devStorageAvailable, readDevJson, writeDevJson } from "./dev-store";
import { githubStorageAvailable, readGitHubJson, writeGitHubJson } from "./github-store";
import { getMongoClient } from "./mongodb";
import { shouldWriteHeartbeat } from "./system-health";

const DB_NAME = "tott_movies";
const COLLECTION = "scheduler_heartbeat";
const DOC_ID = "current";
const DEV_FILE = "system-heartbeat.json";

export type SchedulerTaskResult = {
  name: string;
  ok: boolean;
  skipped?: boolean;
  durationMs?: number;
  note?: string;
  error?: string;
};

export type SchedulerHeartbeat = {
  lastTickAt: string;
  lastOkAt: string | null;
  lastTickOk: boolean;
  lastSource: string;
  lastTrigger?: string;
  lastDurationMs?: number;
  lastTasks: SchedulerTaskResult[];
  updatedAt: string;
};

type HeartbeatDoc = SchedulerHeartbeat & { _id: string };

function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

export function normalizeHeartbeat(value: unknown): SchedulerHeartbeat | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const lastTickAt = cleanText(raw.lastTickAt, 40);
  if (!lastTickAt || !Number.isFinite(Date.parse(lastTickAt))) return null;
  const tasks: SchedulerTaskResult[] = [];
  if (Array.isArray(raw.lastTasks)) {
    for (const item of raw.lastTasks.slice(0, 12)) {
      if (!item || typeof item !== "object") continue;
      const task = item as Record<string, unknown>;
      const name = cleanText(task.name, 40);
      if (!name) continue;
      tasks.push({
        name,
        ok: task.ok === true,
        ...(task.skipped === true ? { skipped: true } : {}),
        ...(typeof task.durationMs === "number" && Number.isFinite(task.durationMs)
          ? { durationMs: Math.max(0, Math.round(task.durationMs)) }
          : {}),
        ...(cleanText(task.note, 240) ? { note: cleanText(task.note, 240) } : {}),
        ...(cleanText(task.error, 240) ? { error: cleanText(task.error, 240) } : {}),
      });
    }
  }
  return {
    lastTickAt,
    lastOkAt: cleanText(raw.lastOkAt, 40) ?? null,
    lastTickOk: raw.lastTickOk === true,
    lastSource: cleanText(raw.lastSource, 80) ?? "unknown",
    ...(cleanText(raw.lastTrigger, 40) ? { lastTrigger: cleanText(raw.lastTrigger, 40) } : {}),
    ...(typeof raw.lastDurationMs === "number" && Number.isFinite(raw.lastDurationMs)
      ? { lastDurationMs: Math.max(0, Math.round(raw.lastDurationMs)) }
      : {}),
    lastTasks: tasks,
    updatedAt: cleanText(raw.updatedAt, 40) ?? lastTickAt,
  };
}

async function mongoCollection() {
  const client = await getMongoClient();
  return client.db(DB_NAME).collection<HeartbeatDoc>(COLLECTION);
}

export async function readSchedulerHeartbeat(): Promise<SchedulerHeartbeat | null> {
  if (process.env.MONGODB_URI) {
    try {
      const doc = await (await mongoCollection()).findOne({ _id: DOC_ID });
      const heartbeat = normalizeHeartbeat(doc);
      if (heartbeat) return heartbeat;
    } catch (error) {
      console.warn("Scheduler heartbeat could not be read from MongoDB:", (error as Error).message);
    }
  }

  if (githubStorageAvailable()) {
    try {
      const stored = await readGitHubJson<unknown>(DEV_FILE, null);
      const heartbeat = normalizeHeartbeat(stored);
      if (heartbeat) return heartbeat;
    } catch (error) {
      console.warn("Scheduler heartbeat could not be read from GitHub:", (error as Error).message);
    }
  }

  if (devStorageAvailable()) {
    try {
      const heartbeat = normalizeHeartbeat(await readDevJson<unknown>(DEV_FILE, null));
      if (heartbeat) return heartbeat;
    } catch (error) {
      console.warn("Scheduler heartbeat could not be read locally:", (error as Error).message);
    }
  }

  return null;
}

async function saveHeartbeat(heartbeat: SchedulerHeartbeat): Promise<void> {
  if (process.env.MONGODB_URI) {
    await (await mongoCollection()).updateOne(
      { _id: DOC_ID },
      { $set: heartbeat },
      { upsert: true },
    );
    return;
  }

  if (githubStorageAvailable()) {
    await writeGitHubJson(DEV_FILE, heartbeat, "chore(ops): update scheduler heartbeat");
    return;
  }

  if (devStorageAvailable()) {
    await writeDevJson(DEV_FILE, heartbeat);
    return;
  }

  throw new Error(
    "No writable storage. The scheduler heartbeat needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO.",
  );
}

export type HeartbeatInput = {
  now?: Date;
  source?: string;
  trigger?: string;
  durationMs?: number;
  tasks: SchedulerTaskResult[];
};

export async function recordSchedulerHeartbeat(
  input: HeartbeatInput,
): Promise<{ recorded: boolean; heartbeat: SchedulerHeartbeat }> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const previous = await readSchedulerHeartbeat();
  const tasks = input.tasks.slice(0, 12).map((task) => ({
    name: (cleanText(task.name, 40) ?? "task"),
    ok: task.ok === true,
    ...(task.skipped === true ? { skipped: true } : {}),
    ...(typeof task.durationMs === "number" && Number.isFinite(task.durationMs)
      ? { durationMs: Math.max(0, Math.round(task.durationMs)) }
      : {}),
    ...(cleanText(task.note, 240) ? { note: cleanText(task.note, 240) } : {}),
    ...(cleanText(task.error, 240) ? { error: cleanText(task.error, 240) } : {}),
  }));
  const tickOk = tasks.every((task) => task.ok);

  if (!shouldWriteHeartbeat({ now: now.getTime(), previous, tickOk, hasTasks: tasks.length > 0 })) {
    return {
      recorded: false,
      heartbeat:
        previous ?? {
          lastTickAt: nowIso,
          lastOkAt: tickOk ? nowIso : null,
          lastTickOk: tickOk,
          lastSource: input.source ?? "unknown",
          lastTasks: tasks,
          updatedAt: nowIso,
        },
    };
  }

  const heartbeat: SchedulerHeartbeat = {
    lastTickAt: nowIso,
    lastOkAt: tickOk ? nowIso : previous?.lastOkAt ?? null,
    lastTickOk: tickOk,
    lastSource: cleanText(input.source, 80) ?? "cloudflare-cron",
    ...(cleanText(input.trigger, 40) ? { lastTrigger: cleanText(input.trigger, 40) } : {}),
    ...(typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
      ? { lastDurationMs: Math.max(0, Math.round(input.durationMs)) }
      : {}),
    lastTasks: tasks,
    updatedAt: nowIso,
  };
  await saveHeartbeat(heartbeat);
  return { recorded: true, heartbeat };
}
