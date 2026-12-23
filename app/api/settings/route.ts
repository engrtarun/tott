import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import {
  clearProviderKey,
  getSettingsView,
  PROVIDER_IDS,
  saveSettings,
  SettingsStorageError,
  testProviderKey,
  type ActiveProvider,
  type ProviderId,
} from "@/lib/settings-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

function isProvider(value: unknown): value is ProviderId {
  return typeof value === "string" && (PROVIDER_IDS as string[]).includes(value);
}

function isActive(value: unknown): value is ActiveProvider {
  return value === "auto" || isProvider(value);
}

function storageError(error: unknown) {
  if (error instanceof SettingsStorageError) {
    const status = error.code === "not-configured" ? 503 : error.code === "encryption" ? 409 : 500;
    return NextResponse.json({ error: error.message }, { status, headers: NO_STORE });
  }
  return NextResponse.json({ error: (error as Error).message }, { status: 500, headers: NO_STORE });
}

export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  try {
    return NextResponse.json(await getSettingsView(), { headers: NO_STORE });
  } catch (error) {
    return storageError(error);
  }
}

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

  try {
    if (body.action === "test") {
      if (!isProvider(body.provider)) {
        return NextResponse.json(
          { error: "Choose openrouter, qwen, groq, gemini or grok" },
          { status: 400, headers: NO_STORE },
        );
      }
      const result = await testProviderKey(
        body.provider,
        typeof body.apiKey === "string" ? body.apiKey : undefined,
        typeof body.model === "string" ? body.model : undefined,
      );
      return NextResponse.json(result, { headers: NO_STORE });
    }

    if (body.provider !== undefined && !isProvider(body.provider)) {
      return NextResponse.json({ error: "Unknown provider" }, { status: 400, headers: NO_STORE });
    }
    if (body.activeProvider !== undefined && !isActive(body.activeProvider)) {
      return NextResponse.json({ error: "Unknown active provider" }, { status: 400, headers: NO_STORE });
    }
    if (body.sectionOrder !== undefined && !Array.isArray(body.sectionOrder)) {
      return NextResponse.json({ error: "sectionOrder must be an array" }, { status: 400, headers: NO_STORE });
    }
    if (body.promptTemplates !== undefined) {
      const value = body.promptTemplates;
      const valid =
        value !== null &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.entries(value as Record<string, unknown>).every(
          ([style, text]) =>
            (style === "clean" || style === "preserve" || style === "standard") &&
            (typeof text === "string" || text === null),
        ) &&
        Object.values(value as Record<string, unknown>).every(
          (text) => text === null || (typeof text === "string" && text.length <= 4000),
        );
      if (!valid) {
        return NextResponse.json(
          { error: "promptTemplates must map clean/preserve/standard to text (max 4000 chars)" },
          { status: 400, headers: NO_STORE },
        );
      }
    }

    const view = await saveSettings({
      activeProvider: isActive(body.activeProvider) ? body.activeProvider : undefined,
      autoRefresh: typeof body.autoRefresh === "boolean" ? body.autoRefresh : undefined,
      provider: isProvider(body.provider) ? body.provider : undefined,
      apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
      model: typeof body.model === "string" ? body.model : undefined,
      sectionOrder: Array.isArray(body.sectionOrder)
        ? body.sectionOrder.filter((entry): entry is string => typeof entry === "string")
        : undefined,
      promptTemplates:
        body.promptTemplates && typeof body.promptTemplates === "object"
          ? (body.promptTemplates as Record<string, unknown>) as Partial<Record<"clean" | "preserve" | "standard", string>>
          : undefined,
    });
    return NextResponse.json(view, { headers: NO_STORE });
  } catch (error) {
    return storageError(error);
  }
}

export async function DELETE(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const provider = new URL(request.url).searchParams.get("provider");
  if (!isProvider(provider)) {
    return NextResponse.json(
      { error: "Choose openrouter, qwen, groq, gemini or grok" },
      { status: 400, headers: NO_STORE },
    );
  }
  try {
    return NextResponse.json(await clearProviderKey(provider), { headers: NO_STORE });
  } catch (error) {
    return storageError(error);
  }
}
