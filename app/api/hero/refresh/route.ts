import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { runHeroRefresh } from "@/lib/hero-refresh";
import { getLastRun, storageKind } from "@/lib/hero-store";
import { getSettingsView } from "@/lib/settings-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };
const REFRESH_INTERVAL_MS = 48 * 60 * 60 * 1000;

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

export async function POST(request: Request) {
  const cron = isCronRequest(request);
  const admin = isAdminRequest(request);
  if (!cron && !admin) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  if (storageKind() === "unavailable") {
    return NextResponse.json(
      {
        error:
          "No writable storage. Hero automation needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO to publish updates.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // Body is optional; cron sends a small JSON payload.
  }

  const force = body.force === true;

  // The dashboard switch wins over the schedule without touching GitHub.
  if (cron) {
    const settings = await getSettingsView();
    if (!settings.autoRefresh) {
      return NextResponse.json(
        { ok: true, skipped: "Automatic refresh is turned off in the admin panel." },
        { headers: NO_STORE },
      );
    }

    // Scheduled runs happen every 12 hours but only act once per 48 hours so a
    // manual "Run now" is never followed by an immediate automatic re-run.
    if (!force) {
      // Only hero-kind runs gate this refresh: dead-link and movie-audit runs
      // share the activity log and must not keep resetting the 48h timer.
      const last = await getLastRun("hero");
      const finishedAt = last?.finishedAt ? Date.parse(last.finishedAt) : Number.NaN;
      const elapsed = Number.isFinite(finishedAt) ? Date.now() - finishedAt : Number.POSITIVE_INFINITY;
      if (elapsed < REFRESH_INTERVAL_MS) {
        const remainingMs = REFRESH_INTERVAL_MS - elapsed;
        const remainingHours = Math.max(1, Math.round(remainingMs / (60 * 60 * 1000)));
        return NextResponse.json(
          {
            ok: true,
            skipped: `Last refresh was less than 48 hours ago. Next automatic refresh in about ${remainingHours} hour(s).`,
          },
          { headers: NO_STORE },
        );
      }
    }
  }

  const trigger =
    typeof body.trigger === "string" && body.trigger.trim()
      ? body.trigger.trim().slice(0, 40)
      : cron
        ? "cron"
        : "admin";

  try {
    const run = await runHeroRefresh({
      trigger,
      dryRun: admin && body.dryRun === true,
    });
    if (run.status === "locked") {
      return NextResponse.json(
        { error: "A trailer refresh is already running. Try again in a minute.", run },
        { status: 409, headers: NO_STORE },
      );
    }
    return NextResponse.json({ ok: true, run }, { headers: NO_STORE });
  } catch (error) {
    const message = (error as Error).message;
    const status = /No writable storage/i.test(message) ? 503 : 500;
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
