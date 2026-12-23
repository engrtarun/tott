import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { generateText } from "@/lib/ai-providers";
import {
  DEFAULT_PROMPT_TEMPLATES,
  posterPrompt,
  resolvePromptTemplates,
  type ImageAspectRatio,
  type PosterStyle,
  type PromptTemplates,
} from "@/lib/image-gen";
import { readStoredSettings, resolveProviders } from "@/lib/settings-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };
/** /api/thumbnail rejects a prompt longer than this. */
const MAX_POSTER_PROMPT = 1500;
/** /api/settings rejects a template longer than this. */
const MAX_TEMPLATE = 4000;

/**
 * Ask the configured text provider (Groq first in the usual settings) to write
 * an outpaint prompt, and always come back with something usable:
 *
 *  - `source: "llm"`     → the model's answer
 *  - `source: "static"`  → the built-in prompt/template (no provider, or the
 *    call failed — `reason` says why, so the admin sees the difference)
 *
 * Two modes:
 *  - `poster`   → one film-specific prompt, fills the art prompt box
 *  - `template` → rewrites the system rulebook shown in the admin panel, which
 *    then drives every candidate render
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

  const mode = body.mode === "template" ? "template" : "poster";
  const style: PosterStyle =
    body.style === "clean" || body.style === "preserve" || body.style === "standard"
      ? body.style
      : "clean";
  const ratio: ImageAspectRatio =
    body.ratio === "2:3" ||
    body.ratio === "3:4" ||
    body.ratio === "16:9" ||
    body.ratio === "1:1" ||
    body.ratio === "9:16"
      ? body.ratio
      : "2:3";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const year =
    typeof body.year === "number" || typeof body.year === "string" ? body.year : undefined;

  if (mode === "poster" && title.length < 1) {
    return NextResponse.json({ error: "Title is required" }, { status: 400, headers: NO_STORE });
  }

  // Best effort: a settings outage must not block prompt generation, the
  // built-in templates are always there to fall back on.
  let overrides: PromptTemplates | undefined;
  try {
    overrides = (await readStoredSettings()).settings.promptTemplates;
  } catch {
    overrides = undefined;
  }
  const effective = resolvePromptTemplates(overrides);

  const staticPrompt =
    mode === "poster"
      ? posterPrompt({ title, year }, style, ratio, overrides)
      : DEFAULT_PROMPT_TEMPLATES[style];

  const chain = await resolveProviders().catch(() => []);
  if (chain.length === 0) {
    return NextResponse.json(
      {
        ok: true,
        prompt: staticPrompt,
        source: "static",
        reason: "Koi AI provider configured nahi hai - built-in prompt dikhaya ja raha hai.",
      },
      { headers: NO_STORE },
    );
  }

  const meta =
    mode === "poster"
      ? posterMetaPrompt({ title, year, style, ratio, rules: effective[style] })
      : templateMetaPrompt({ style, current: effective[style] });

  const errors: string[] = [];
  for (const resolved of chain) {
    try {
      const { text, model } = await generateText(resolved, meta);
      const prompt = cleanModelText(text, mode === "poster" ? MAX_POSTER_PROMPT : MAX_TEMPLATE);
      if (prompt.length < 40) throw new Error("Model ne khali prompt bheja");
      return NextResponse.json(
        { ok: true, prompt, source: "llm", provider: resolved.provider, model },
        { headers: NO_STORE },
      );
    } catch (error) {
      errors.push(`${resolved.provider}: ${(error as Error).message}`);
    }
  }
  return NextResponse.json(
    {
      ok: true,
      prompt: staticPrompt,
      source: "static",
      reason: errors.join(" | ").slice(0, 400) || "Har provider fail hua",
    },
    { headers: NO_STORE },
  );
}

function shapeFor(ratio: ImageAspectRatio): string {
  if (ratio === "9:16") return "9:16 vertical";
  if (ratio === "3:4") return "3:4 vertical";
  if (ratio === "16:9") return "16:9 widescreen";
  return "2:3 vertical";
}

function posterMetaPrompt(args: {
  title: string;
  year?: string | number;
  style: PosterStyle;
  ratio: ImageAspectRatio;
  rules: string;
}): string {
  const year = args.year ? ` (${args.year})` : "";
  return [
    `You write the single text prompt that an image model follows to turn a 16:9 YouTube thumbnail into a ${shapeFor(args.ratio)} movie poster by outpainting only the top and bottom background.`,
    `These are the non-negotiable rules for the "${args.style}" style — obey every one of them:`,
    args.rules,
    `Film: "${args.title}"${year}. Use the film's own genre and mood if you know it, but never invent dialogue, taglines, credits or new lettering.`,
    `Return only the prompt: one paragraph of plain prose, at most 120 words, no quotation marks, no markdown, no commentary.`,
  ].join("\n");
}

function templateMetaPrompt(args: { style: PosterStyle; current: string }): string {
  return [
    `You rewrite the system rulebook an image model follows when it outpaints a 16:9 YouTube thumbnail into a movie poster (style: "${args.style}").`,
    `Current rulebook:`,
    args.current,
    `Rewrite it to be sharper and more effective at the same job. Keep the placeholders {title}, {year} and {shape} literally — they are substituted later. Keep the intent: outpaint only top and bottom, keep lettering/faces/logos with the same spelling, no crop, no letterbox, no watermark, no new text.`,
    `Return only the rewritten rulebook: one paragraph of plain prose, at most 450 words, no quotation marks, no markdown, no commentary.`,
  ].join("\n");
}

/** Strip fences/quotes the models wrap answers in, then bound the length. */
function cleanModelText(raw: string, max: number): string {
  let text = raw.trim();
  text = text.replace(/^```[a-z]*\s*/i, "").replace(/\s*```$/, "").trim();
  if (
    (text.startsWith('"') && text.endsWith('"') && text.length > 1) ||
    (text.startsWith("'") && text.endsWith("'") && text.length > 1)
  ) {
    text = text.slice(1, -1).trim();
  }
  text = text.replace(/\s+/g, " ").trim();
  return text.slice(0, max);
}
