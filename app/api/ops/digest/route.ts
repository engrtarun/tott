import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { getOpsDigest, runOpsDigest } from "@/lib/ops-digest-run";
import { storageKind } from "@/lib/hero-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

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
