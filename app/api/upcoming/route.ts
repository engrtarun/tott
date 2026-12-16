import { NextResponse } from "next/server";
import { getUpcomingStrip } from "@/lib/upcoming-publish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

/** Public strip payload: live-now titles (last 24h) + the next scheduled drop. */
export async function GET() {
  const payload = await getUpcomingStrip({ lazy: true });
  return NextResponse.json(payload, { headers: NO_STORE });
}
