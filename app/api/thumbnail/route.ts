import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import {
  bridgeHealth,
  generateImage,
  imageBridgeUrl,
  type ImageAspectRatio,
} from "@/lib/image-gen";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

function isRatio(value: unknown): value is ImageAspectRatio {
  return value === "2:3" || value === "16:9" || value === "1:1";
}

/** Bridge status for the admin panel badge. */
export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const health = await bridgeHealth();
  return NextResponse.json(health, { headers: NO_STORE });
}

/** Generate one image and hand the admin panel a ready-to-store data URL. */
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

  const aspectRatio = isRatio(body.aspectRatio) ? body.aspectRatio : "2:3";

  try {
    const image = await generateImage({ prompt, aspectRatio });
    return NextResponse.json({ ok: true, ...image }, { headers: NO_STORE });
  } catch (error) {
    const message = (error as Error).message;
    const offline = /ECONNREFUSED|fetch failed|connect|timed out|timeout|network/i.test(message);
    return NextResponse.json(
      {
        error: message,
        bridge: imageBridgeUrl(),
        ...(offline
          ? { hint: "Start the bridge with `npm run qwen:bridge` (or set QWEN_IMAGE_URL)." }
          : {}),
      },
      { status: offline ? 503 : 502, headers: NO_STORE },
    );
  }
}
