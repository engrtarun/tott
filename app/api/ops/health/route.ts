import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { getSystemHealth } from "@/lib/system-health-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Trust dashboard data: every subsystem checked against its freshness SLA and
 * live outcome (queue ready? hero mapped? link monitor ran? scheduler alive?).
 */
export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  try {
    const snapshot = await getSystemHealth();
    return NextResponse.json(snapshot, { headers: NO_STORE });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500, headers: NO_STORE },
    );
  }
}
