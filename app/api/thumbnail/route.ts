import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import {
  bridgeHealth,
  generateImage,
  generatePoster,
  generateVerticalPoster,
  imageBridgeUrl,
  workersAiModel,
  type ImageAspectRatio,
  type PromptTemplates,
  type RenderGate,
} from "@/lib/image-gen";
import { readStoredSettings } from "@/lib/settings-store";
import { artworkShaper, ShaperBusyError } from "@/lib/rate-shaper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * The 10 images/hour + single-flight + ~90s gap budget. Every render in this
 * route goes through it, so a burst of admin clicks drains as a queue instead
 * of a burst — and a full budget answers 429 with a retry time rather than
 * hanging the button.
 */
function shaperBusyResponse(error: ShaperBusyError) {
  return NextResponse.json(
    {
      error: error.message,
      busy: true,
      retryAt: error.retryAt,
      retryInSec: Math.max(0, Math.ceil((error.retryAt - Date.now()) / 1000)),
      shaper: artworkShaper.status(),
    },
    { status: 429, headers: NO_STORE },
  );
}

/**
 * Admin-edited outpaint templates, best effort: a settings-store outage must
 * not take the generator down, so the built-in prompts are the fallback.
 */
async function loadPromptTemplates(): Promise<PromptTemplates | undefined> {
  try {
    return (await readStoredSettings()).settings.promptTemplates;
  } catch {
    return undefined;
  }
}

function isRatio(value: unknown): value is ImageAspectRatio {
  // 3:4 is internal (the 9:16 intermediate); the public surface only accepts
  // frames an admin can actually pick.
  return value === "2:3" || value === "16:9" || value === "1:1" || value === "9:16";
}

/** Generator status for the admin panel badge. */
export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const health = await bridgeHealth();
  // Budget state for the admin badge: used/queued/blocked + last failure.
  return NextResponse.json(
    { ...health, shaper: artworkShaper.status() },
    { headers: NO_STORE },
  );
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

  // One image slot per job: the admin picks one of the candidates, so a
  // candidate pair still costs one accepted image. The slot is held while the
  // job runs and given back on failure, so a failed run burns no budget.
  let release: (keep: boolean) => void = () => {};
  try {
    release = await artworkShaper.reserveImages(1);

    const templates = await loadPromptTemplates();
    // Every upstream render passes the shaper: single flight, ~90s + jitter
    // gap, hourly render budget, quarantine on a risk-control challenge.
    const gate: RenderGate = (fn) => artworkShaper.runRender(fn);
    const item = { title: title || "this film", year };

    let delivered = false;
    try {
      let payload: Record<string, unknown>;
      // Vertical artwork goes through two passes (16:9 -> 3:4 -> 9:16), so the
      // server owns the prompt: a caller cannot describe the intermediate frame.
      if (wantsCandidates && image && aspectRatio === "9:16") {
        const candidates = await generateVerticalPoster({
          item,
          image,
          templates,
          render: gate,
        });
        const first = candidates[0];
        if (!first) throw new Error("No vertical candidate was generated");
        payload = { ok: true, ...first, candidates, stages: 2 };
      } else if (wantsCandidates && image && aspectRatio === "2:3") {
        const candidates = await generatePoster({ item, image, templates, render: gate });
        const first = candidates[0];
        if (!first) throw new Error("No candidate was generated");
        payload = { ok: true, ...first, candidates };
      } else {
        const result = await gate(() => generateImage({ prompt, aspectRatio, image }));
        payload = { ok: true, ...result };
      }
      // Budget state rides along so the admin badge stays current.
      payload.shaper = artworkShaper.status();
      delivered = true;
      return NextResponse.json(payload, { headers: NO_STORE });
    } finally {
      release(delivered);
    }
  } catch (error) {
    if (error instanceof ShaperBusyError) return shaperBusyResponse(error);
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
