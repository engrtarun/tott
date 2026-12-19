import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { getHealthState, runMovieHealthCheck } from "@/lib/movie-health";
import { runMovieAudit } from "@/lib/movie-audit-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };
/** The GitHub Action runs daily; skip if a manual run just happened. */
const CHECK_INTERVAL_MS = 20 * 60 * 60 * 1000;

function isCronRequest(request: Request): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;
  const header = request.headers.get("authorization") ?? "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!supplied || supplied.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
  } catch {
    return false;
  }
}

/**
 * Dead-link monitor entry point. Cron (GitHub Action) and the admin panel both
 * call this. The run checks every catalog video, asks the provider for
 * re-uploads of dead ones, verifies every candidate, hides unhealed movies and
 * records the run in the AI activity log.
 */
export async function POST(request: Request) {
  const cron = isCronRequest(request);
  const admin = isAdminRequest(request);
  if (!cron && !admin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // Body is optional; cron sends a small JSON payload.
  }

  const force = body.force === true;

  if (cron && !force) {
    const state = await getHealthState();
    const started = state.lastRun?.startedAt ? Date.parse(state.lastRun.startedAt) : NaN;
    if (Number.isFinite(started) && Date.now() - started < CHECK_INTERVAL_MS) {
      return NextResponse.json(
        { ok: true, skipped: "Last link check was under 20 hours ago." },
        { headers: NO_STORE },
      );
    }
  }

  const trigger =
    typeof body.trigger === "string" && body.trigger.trim()
      ? body.trigger.trim().slice(0, 40)
      : cron
        ? "cron"
        : "admin";

  try {
    const run = await runMovieHealthCheck({
      trigger,
      dryRun: admin && body.dryRun === true,
    });
    // The quality audit rides along with the daily link monitor so the
    // rotating oEmbed window keeps covering the whole catalogue.
    let audit: unknown;
    try {
      audit = await runMovieAudit({ trigger });
    } catch (error) {
      audit = { error: (error as Error).message };
    }
    return NextResponse.json({ ok: true, run, audit }, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500, headers: NO_STORE },
    );
  }
}
