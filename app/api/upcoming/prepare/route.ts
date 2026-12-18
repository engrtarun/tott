import { NextResponse } from "next/server";
import { upcomingRequestRole } from "@/lib/upcoming-auth";
import { runUpcomingPrepare } from "@/lib/upcoming-planner";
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

  const dryRun = role.admin && body.dryRun === true;
  const trigger = role.cron && !role.admin ? "cron" : "admin";
  // Manual "Run workflow" dispatches send force:true so an operator can verify
  // or refill the slate immediately instead of waiting for the planner window
  // and failure backoff. Scheduled hourly ticks never send it and stay gated.
  const force = role.cron && !role.admin && body.force === true;
  // Local-only fixture slate so the planner pipeline can be exercised without
  // a Groq key during `npm run dev` (never honored in production).
  const devSlate =
    process.env.NODE_ENV === "development" && body.devSlate !== undefined
      ? body.devSlate
      : undefined;
  // The planner is a persisted multi-step job (each step stays below the
  // Workers Free 50-subrequest ceiling). The caller loops with the returned
  // jobId until `done` is true.
  const jobId =
    typeof body.jobId === "string" && /^[a-z0-9-]{1,80}$/i.test(body.jobId)
      ? body.jobId
      : undefined;

  try {
    const outcome = await runUpcomingPrepare(
      jobId
        ? { jobId }
        : {
            trigger: force ? "workflow-dispatch" : trigger,
            dryRun,
            ...(devSlate !== undefined ? { devSlate } : {}),
          },
    );
    if (outcome.locked) {
      return NextResponse.json(
        {
          error: "A planner run is already in progress. Try again in a minute.",
          locked: true,
        },
        { status: 409, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      {
        ok:
          outcome.stale
            ? false
            : outcome.done === false
              ? true
              : outcome.run
                ? outcome.run.status !== "error"
                : true,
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
