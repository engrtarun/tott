import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import {
  bridgeHealth,
  generateImage,
  generatePoster,
  imageBridgeUrl,
  workersAiModel,
  type ImageAspectRatio,
} from "@/lib/image-gen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

function isRatio(value: unknown): value is ImageAspectRatio {
  return value === "2:3" || value === "16:9" || value === "1:1";
}

/** Generator status for the admin panel badge. */
export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const health = await bridgeHealth();
  return NextResponse.json(health, { headers: NO_STORE });
}

/** Generate one image (or a candidate pair) and hand the admin panel data URLs. */
export async function POST(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400, headers: NO_STORE },
    );
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  const aspectRatio = isRatio(body.aspectRatio) ? body.aspectRatio : "2:3";
  // Outpainting from a thumbnail is the only flow where a second opinion is
  // worth a second model call: the two prompt styles fail in different ways.
  const wantsCandidates = body.count === 2;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const year =
    typeof body.year === "number" || typeof body.year === "string" ? body.year : undefined;

  if (!wantsCandidates) {
    if (prompt.length < 3) {
      return NextResponse.json(
        { error: "Prompt is too short" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (prompt.length > 1500) {
      return NextResponse.json(
        { error: "Prompt is longer than 1500 characters" },
        { status: 400, headers: NO_STORE },
      );
    }
  }

  // Optional reference frame: a YouTube thumbnail or any public https image.
  // Without a real reference the outpaint would invent a different poster, so
  // anything that is not a plain https URL is rejected here.
  let image: string | undefined;
  if (typeof body.imageUrl === "string" && body.imageUrl.trim()) {
    const candidate = body.imageUrl.trim();
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      return NextResponse.json(
        { error: "Thumbnail URL is not valid" },
        { status: 400, headers: NO_STORE },
      );
    }
    if (parsed.protocol !== "https:") {
      return NextResponse.json(
        { error: "Thumbnail URL must use https" },
        { status: 400, headers: NO_STORE },
      );
    }
    image = candidate;
  }

  if (wantsCandidates && !image) {
    return NextResponse.json(
      { error: "Candidates need a thumbnail URL to outpaint from" },
      { status: 400, headers: NO_STORE },
    );
  }

  try {
    if (wantsCandidates && image && aspectRatio === "2:3") {
      const candidates = await generatePoster({
        item: { title: title || "this film", year },
        image,
      });
      const first = candidates[0];
      if (!first) throw new Error("No candidate was generated");
      return NextResponse.json(
        { ok: true, ...first, candidates },
        { headers: NO_STORE },
      );
    }

    const result = await generateImage({ prompt, aspectRatio, image });
    return NextResponse.json({ ok: true, ...result }, { headers: NO_STORE });
  } catch (error) {
    const message = (error as Error).message;
    const offline = /ECONNREFUSED|fetch failed|connect|timed out|timeout|network/i.test(message);
    // Workers AI answers 4006 once the daily free neurons are gone. That is a
    // billing state, not a bug, so say what to do instead of echoing the code.
    const quota = /4006|free allocation/i.test(message);
    return NextResponse.json(
      {
        error: message,
        bridge: imageBridgeUrl(),
        model: workersAiModel(),
        ...(quota
          ? {
              hint: "Workers AI ka daily free quota (10,000 neurons) khatam ho gaya — 00:00 UTC par reset hota hai. Bulk posters ke liye Workers Paid plan on karein.",
            }
          : {}),
        ...(offline
          ? {
              hint: "Start the bridge with `npm run qwen:bridge`, or deploy so the AI binding is available.",
            }
          : {}),
      },
      { status: offline ? 503 : 502, headers: NO_STORE },
    );
  }
}
