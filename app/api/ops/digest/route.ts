import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { isCronRequest } from "@/lib/cron-auth";
import { getOpsDigest, runOpsDigest } from "@/lib/ops-digest-run";
import { storageKind } from "@/lib/hero-store";
import { opsDigestGate } from "@/lib/system-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

/** Latest saved AI Ops Brief for the admin health dashboard. */
export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  try {
    const digest = await getOpsDigest();
    return NextResponse.json(
      { storage: storageKind(), digest },
      { headers: NO_STORE },
    );
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500, headers: NO_STORE },
    );
  }
}

/**
 * Generate the daily AI Ops Brief. The scheduled GitHub Action calls this
 * with CRON_SECRET; admins can refresh it from /admin/health.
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

  const trigger =
    typeof body.trigger === "string" && body.trigger.trim()
      ? body.trigger.trim().slice(0, 40)
      : cron
        ? "cron"
        : "admin";
  // Scheduled ticks generate the brief at most once per 20 hours. A manual
  // admin click or an explicit force payload always regenerates it.
  if (cron && !admin && body.force !== true) {
    const existing = await getOpsDigest();
    const decision = opsDigestGate({
      now: Date.now(),
      lastGeneratedAt: existing?.generatedAt,
    });
    if (!decision.due) {
      return NextResponse.json(
        { ok: true, skipped: decision.skipped, nextAt: decision.nextAt },
        { headers: NO_STORE },
      );
    }
  }
  // Only an admin session may run without saving; cron always persists.
  const dryRun = admin && body.dryRun === true;

  try {
    const digest = await runOpsDigest({ trigger, dryRun });
    return NextResponse.json({ ok: true, digest }, { headers: NO_STORE });
  } catch (error) {
    const message = (error as Error).message;
    const status = /No writable storage/i.test(message) ? 503 : 500;
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
