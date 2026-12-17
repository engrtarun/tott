import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { resolveProviderKey } from "@/lib/settings-store";
import { CODE_SNAPSHOT } from "@/lib/admin-assistant/code-snapshot.generated";
import {
  MAX_ACTIONS_PER_ROUND,
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_CHARS,
  MAX_OBSERVATION_CHARS,
  MAX_TOOL_ROUNDS,
  type AssistantChatMessage,
  type AssistantContextSnapshot,
} from "@/lib/admin-assistant/types";
import { TOOL_SPECS, runTool } from "@/lib/admin-assistant/tools";
import { PROVIDER_DEFAULTS } from "@/lib/admin-assistant/providers";
import { AssistantTurnError, runAssistantTurn } from "@/lib/admin-assistant/orchestrator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

function errorJson(code: string, message: string, status: number, details?: string) {
  return json({ error: { code, message, ...(details ? { details } : {}) } }, status);
}

// Tiny in-isolate rate limiter. Single-admin app; this only stops runaway
// loops or double-clicks from burning the Groq quota.
const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;
const hits = new Map<string, number[]>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((time) => now - time < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  return false;
}

async function buildContext(): Promise<AssistantContextSnapshot> {
  const groq = await resolveProviderKey("groq").catch(() => null);
  const dbOutcome = await runTool("db_overview", {}).catch(() => null);
  const dbData = (dbOutcome?.data ?? {}) as {
    configured?: boolean;
    collections?: Array<{ name: string; count: number }>;
  };

  return {
    phase: 1,
    storage: {
      mongodb: Boolean(process.env.MONGODB_URI),
      github: Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_REPO),
      devFile: process.env.NODE_ENV !== "production",
    },
    providers: {
      groq: {
        configured: Boolean(groq?.apiKey),
        model: groq?.model ?? process.env.GROQ_MODEL ?? PROVIDER_DEFAULTS.groq,
        source: groq ? groq.source : "none",
      },
      openrouter: {
        configured: Boolean(process.env.OPENROUTER_API_KEY),
        model: process.env.OPENROUTER_MODEL ?? PROVIDER_DEFAULTS.openrouter,
      },
      qwen: {
        configured: Boolean(process.env.QWEN_IMAGE_URL || process.env.QWEN_BRIDGE_URL),
        model: process.env.QWEN_CHAT_MODEL ?? PROVIDER_DEFAULTS.qwen,
        note: "Chat endpoint lands in Phase 2. Text answers use Groq for now.",
      },
    },
    knowledge: {
      generatedAt: CODE_SNAPSHOT.generatedAt,
      files: CODE_SNAPSHOT.fileCount,
      bytes: CODE_SNAPSHOT.totalBytes,
      skipped: CODE_SNAPSHOT.skipped.length,
    },
    tools: TOOL_SPECS.map((spec) => ({
      name: spec.name,
      class: spec.className,
      description: spec.description,
    })),
    database: {
      configured: Boolean(dbData.configured),
      ...(dbData.collections ? { collections: dbData.collections } : {}),
    },
    limits: {
      maxRounds: MAX_TOOL_ROUNDS,
      maxActionsPerRound: MAX_ACTIONS_PER_ROUND,
      maxMessageChars: MAX_MESSAGE_CHARS,
      maxHistoryMessages: MAX_HISTORY_MESSAGES,
      maxObservationChars: MAX_OBSERVATION_CHARS,
    },
  };
}

export async function GET(request: Request) {
  if (!isAdminRequest(request)) return errorJson("unauthorized", "Unauthorized", 401);
  try {
    const context = await buildContext();
    return json({ context });
  } catch (error) {
    console.error("AdminAssistant context error:", (error as Error).message);
    return errorJson("context_failed", "Could not build the assistant context", 500);
  }
}

type IncomingHistory = Array<{ role?: unknown; text?: unknown; at?: unknown }>;

function normalizeHistory(value: unknown): AssistantChatMessage[] {
  if (!Array.isArray(value)) return [];
  const out: AssistantChatMessage[] = [];
  for (const entry of value as IncomingHistory) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.role !== "user" && entry.role !== "assistant") continue;
    if (typeof entry.text !== "string") continue;
    const text = entry.text.trim().slice(0, MAX_MESSAGE_CHARS);
    if (!text) continue;
    out.push({
      id: "hist",
      role: entry.role,
      text,
      at: typeof entry.at === "string" ? entry.at : new Date().toISOString(),
    });
  }
  return out.slice(-MAX_HISTORY_MESSAGES * 2);
}

export async function POST(request: Request) {
  if (!isAdminRequest(request)) return errorJson("unauthorized", "Unauthorized", 401);
  if (rateLimited("admin")) {
    return errorJson("rate_limited", "Too many assistant requests. Wait a minute and retry.", 429);
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > 200_000) {
    return errorJson("too_large", "Request body is too large", 413);
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return errorJson("invalid_body", "Invalid JSON body", 400);
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return errorJson("invalid_message", "Message is required", 400);
  if (message.length > MAX_MESSAGE_CHARS) {
    return errorJson("invalid_message", `Message is longer than ${MAX_MESSAGE_CHARS} characters`, 400);
  }

  const rawProvider = typeof body.provider === "string" ? body.provider.trim().toLowerCase() : "auto";
  const provider = ["auto", "groq", "openrouter", "qwen"].includes(rawProvider) ? rawProvider : "auto";
  const history = normalizeHistory(body.history);

  try {
    const result = await runAssistantTurn({ history, message, provider });
    return json(result);
  } catch (error) {
    if (error instanceof AssistantTurnError) {
      return json(
        {
          error: {
            code: "provider_failed",
            message: error.message,
            attempts: error.attempts,
            traces: error.traces,
          },
        },
        502,
      );
    }
    console.error("AdminAssistant turn error:", (error as Error).message);
    return errorJson("turn_failed", "The assistant could not complete this turn", 500);
  }
}
