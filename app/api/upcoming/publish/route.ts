import { NextResponse } from "next/server";
import { upcomingRequestRole } from "@/lib/upcoming-auth";
import { publishDueUpcoming } from "@/lib/upcoming-publish";
import { upcomingStorageKind } from "@/lib/upcoming-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const role = upcomingRequestRole(request);
  if (!role.admin && !role.cron) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  if (upcomingStorageKind() === "unavailable") {
    return NextResponse.json(
      {
        error:
          "No writable storage. Next on ToTT needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO to save its queue.",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed = (await request.json()) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // body is optional
  }

  const trigger = role.admin && !role.cron ? "admin" : "cron";
  const force = role.admin && body.force === true;

  try {
    const outcome = await publishDueUpcoming({ trigger, force });
    return NextResponse.json(
      {
        ok: outcome.status !== "locked" && outcome.failed === 0,
        ...outcome,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    const message = (error as Error).message;
    const status = /No writable storage/i.test(message) ? 503 : 500;
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
