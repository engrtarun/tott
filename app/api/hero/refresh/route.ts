import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { isCronRequest } from "@/lib/cron-auth";
import { runHeroRefresh } from "@/lib/hero-refresh";
import { getLastRun, storageKind } from "@/lib/hero-store";
import { getSettingsView } from "@/lib/settings-store";
import { heroRefreshGate } from "@/lib/system-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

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

    // Scheduled refresh runs daily once a healthy refresh is 20 hours old.
    // Failed runs retry after 3 hours and provider-rate-limited runs after 6,
    // so a bad AI morning does not leave the carousel untouched for two days.
    if (!force) {
      // Only hero-kind runs gate this refresh: dead-link and movie-audit runs
      // share the activity log and must not keep resetting the timer.
      const last = await getLastRun("hero");
      const decision = heroRefreshGate({
        now: Date.now(),
        lastFinishedAt: last?.finishedAt,
        lastStatus: last?.status,
        providerError: last?.providerError,
      });
      if (!decision.due) {
        return NextResponse.json(
          { ok: true, skipped: decision.skipped, nextAt: decision.nextAt },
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
