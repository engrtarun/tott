import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { runMovieAudit } from "@/lib/movie-audit-run";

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

/**
 * Movie quality audit entry point. The post-deploy GitHub Action calls this
 * on every push (after Cloudflare Pages rebuilds), the daily link monitor
 * calls it alongside the health check, and publish hooks audit single titles
 * as they go live. Titles with no watch link, English-only audio or a
 * confirmed title↔video mismatch are unlisted for admin review.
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

  const ids = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => typeof id === "string" && id.length > 0).slice(0, 100)
    : [];

  const trigger =
    typeof body.trigger === "string" && body.trigger.trim()
      ? body.trigger.trim().slice(0, 40)
      : cron
        ? "cron"
        : "admin";

  try {
    const run = await runMovieAudit({
      trigger,
      ...(ids.length > 0 ? { ids } : {}),
      dryRun: admin && body.dryRun === true,
    });
    return NextResponse.json({ ok: true, run }, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500, headers: NO_STORE },
    );
  }
}
