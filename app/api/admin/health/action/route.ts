import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { applyHealthAction, recheckMovie } from "@/lib/movie-health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Admin decisions for dead links:
 * - keep   → show the movie even though the original video is gone
 * - hide   → keep it hidden (the default until someone decides)
 * - revert → reject an auto-healed replacement and hide the movie again
 * - recheck → check this one movie now and try to heal it
 */
export async function POST(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400, headers: NO_STORE });
  }

  const id = typeof body.id === "string" ? body.id : "";
  if (!id) {
    return NextResponse.json({ error: "Movie id is required" }, { status: 400, headers: NO_STORE });
  }

  const action = body.action;
  try {
    if (action === "recheck") {
      const entry = await recheckMovie(id);
      return NextResponse.json({ ok: true, entry }, { headers: NO_STORE });
    }
    if (action === "keep" || action === "hide" || action === "revert") {
      const entry = await applyHealthAction(id, action);
      return NextResponse.json({ ok: true, entry }, { headers: NO_STORE });
    }
    return NextResponse.json(
      { error: "Unknown action" },
      { status: 400, headers: NO_STORE },
    );
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500, headers: NO_STORE },
    );
  }
}
