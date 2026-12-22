import { NextResponse } from "next/server";
import { isCronRequest } from "@/lib/cron-auth";
import {
  recordSchedulerHeartbeat,
  type SchedulerTaskResult,
} from "@/lib/scheduler-heartbeat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

function clean(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

/**
 * Heartbeat posted by the Cloudflare cron Worker after each tick.
 * Scheduled ticks are idempotent: we only persist when the heartbeat is old
 * enough or the healthy/failed signal flips, avoiding a commit per tick.
 */
export async function POST(request: Request) {
  if (!isCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed = (await request.json()) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // Body is optional; an empty heartbeat still records liveness.
  }

  const tasks: SchedulerTaskResult[] = [];
  if (Array.isArray(body.tasks)) {
    for (const item of body.tasks.slice(0, 12)) {
      if (!item || typeof item !== "object") continue;
      const task = item as Record<string, unknown>;
      const name = clean(task.name, 40);
      if (!name) continue;
      const durationMs =
        typeof task.durationMs === "number" && Number.isFinite(task.durationMs)
          ? Math.max(0, Math.round(task.durationMs))
          : undefined;
      tasks.push({
        name,
        ok: task.ok === true,
        ...(task.skipped === true ? { skipped: true } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(clean(task.note, 240) ? { note: clean(task.note, 240) } : {}),
        ...(clean(task.error, 240) ? { error: clean(task.error, 240) } : {}),
      });
    }
  }

  const durationMs =
    typeof body.durationMs === "number" && Number.isFinite(body.durationMs)
      ? Math.max(0, Math.round(body.durationMs))
      : undefined;

  try {
    const outcome = await recordSchedulerHeartbeat({
      source: clean(body.source, 80) ?? "cloudflare-cron",
      ...(clean(body.trigger, 40) ? { trigger: clean(body.trigger, 40) } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      tasks,
    });
    return NextResponse.json({ ok: true, ...outcome }, { headers: NO_STORE });
  } catch (error) {
    const message = (error as Error).message;
    const status = /No writable storage/i.test(message) ? 503 : 500;
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
