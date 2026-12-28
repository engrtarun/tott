import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { storeMoviePoster } from "@/lib/artwork-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BYTES = 8 * 1024 * 1024;

/** `https://i.ytimg.com/vi/<id>/maxresdefault.jpg` -> `<id>` */
function videoIdFrom(url: string): string {
  const match = /\/vi\/([\w-]{11})\//.exec(url);
  return match ? match[1] : "";
}

function slugFrom(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/**
 * Commits a generated poster to the repository and returns a permanent URL.
 *
 * The admin panel works with data URLs because that keeps the preview instant,
 * but a data URL must never reach MongoDB: a single 2:3 poster is ~1 MB of
 * base64 and every catalog render would carry it. Storing the bytes through the
 * GitHub Contents API gives a stable `/api/artwork/posters/<file>` path, and a
 * missing token fails loudly instead of silently bloating the database.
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

  const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl.trim() : "";
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) {
    return NextResponse.json(
      { error: "Poster must be a base64 image data URL" },
      { status: 400, headers: NO_STORE },
    );
  }

  const bytes = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (bytes.length === 0) {
    return NextResponse.json({ error: "Poster is empty" }, { status: 400, headers: NO_STORE });
  }
  if (bytes.length > MAX_BYTES) {
    return NextResponse.json(
      { error: "Poster is larger than 8 MB" },
      { status: 413, headers: NO_STORE },
    );
  }

  // The YouTube id keeps the filename identical to a bulk `npm run ai:poster`
  // run, so regenerating either way overwrites the same file.
  const reference = typeof body.imageUrl === "string" ? body.imageUrl.trim() : "";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const id =
    videoIdFrom(reference) ||
    slugFrom(title) ||
    `poster-${Date.now().toString(36)}`;

  try {
    const url = await storeMoviePoster(id, {
      url: "",
      dataUrl,
      contentType: match[1].toLowerCase(),
      bytes: bytes.length,
    });
    return NextResponse.json({ ok: true, url }, { headers: NO_STORE });
  } catch (error) {
    const message = (error as Error).message;
    const missing = /not configured/i.test(message);
    return NextResponse.json(
      {
        error: message,
        ...(missing
          ? {
              hint: "Set GITHUB_TOKEN and GITHUB_REPO so generated posters have somewhere permanent to live.",
            }
          : {}),
      },
      { status: missing ? 503 : 502, headers: NO_STORE },
    );
  }
}
