import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { MAX_RUNS, RETENTION_DAYS, to5W1H } from "@/lib/activity-log";
import { getRuns, storageKind } from "@/lib/hero-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Admin activity log: every refresh run from the last 15 days, flattened
 * into the 5W1H shape the panel renders. Runs older than the window never
 * come back — lib/hero-store.ts prunes them on read and on write.
 */
export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const runs = await getRuns(MAX_RUNS);
  return NextResponse.json(
    {
      storage: storageKind(),
      retentionDays: RETENTION_DAYS,
      generatedAt: new Date().toISOString(),
      activities: runs.map(to5W1H),
    },
    { headers: NO_STORE },
  );
}
