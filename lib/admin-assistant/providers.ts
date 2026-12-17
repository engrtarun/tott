// Provider chain for AdminAssistant: Groq → OpenRouter → Qwen.
//
// This module is separate from lib/ai-providers.ts on purpose. That module
// drives the trailer automation and always enables Groq browser search; the
// assistant needs plain, fast chat completions with a tolerant JSON protocol.
//
// Phase 1 ships Groq live. OpenRouter and Qwen are wired the same way and
// report a clean `config` failure until their key/bridge is configured.

import { groqFallbackChain, isGroqModelRetryableError } from "@/lib/groq-models";
import { listModels, resolveProviderKey } from "@/lib/settings-store";
import type { ProviderAttempt } from "./types";
import { normalizeToolCalls } from "./protocol";
import { errorClassFor } from "./protocol";
import {
  budgetForProvider,
  resolveBudgetProvider,
  type ChatProviderId,
  type ContextBudget,
} from "./budgets";
import {
  DEFAULT_RATE_LIMIT_COOLDOWN_MS,
  cooldownMsFor,
  formatProviderError,
  markModelCooldown,
  modelCooldownRemainingMs,
} from "./rate-limit";

export {
  deriveTitle,
  normalizeToolCalls,
  parseAssistantReply,
  type ParsedAction,
  type ParsedAssistantReply,
} from "./protocol";

export type ToolDefinition = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type ProviderToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
  /**
   * Opaque provider metadata that must be echoed back with the call in later
   * turns. Gemini 3 returns `{ google: { thought_signature } }` here and
   * rejects the follow-up request with HTTP 400 when it is dropped.
   */
  extra_content?: Record<string, unknown>;
};

export type ChatRole = "system" | "user" | "assistant" | "tool";

export type ChatMessage = {
  role: ChatRole;
  content: string;
  /** Assistant→tool calls (native OpenAI-compatible function calling). */
  tool_calls?: ProviderToolCall[];
  /** Tool result linkage. */
  tool_call_id?: string;
  name?: string;
};

export type ProviderName = ChatProviderId;

export type ProviderResult = {
  ok: boolean;
  text: string;
  provider: ProviderName | "none";
  model: string;
  attempts: ProviderAttempt[];
  error?: string;
  toolCalls?: ProviderToolCall[];
};

const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
const DEFAULT_OPENROUTER_MODEL = "openrouter/auto";
const DEFAULT_QWEN_MODEL = "qwen3.8-max";
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const GEMINI_OPENAI_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";

type RawCall = {
  ok: boolean;
  status: number;
  text: string;
  error?: string;
  model: string;
  toolCalls?: ProviderToolCall[];
  /** Cooldown suggested by a 429 (`retry-after` header or error body hint). */
  retryAfterMs?: number;
};

async function readCompletion(
  response: Response,
  model: string,
): Promise<RawCall> {
  const raw = await response.text();
  if (!response.ok) {
    let detail = raw.slice(0, 400);
    try {
      const body = JSON.parse(raw) as { error?: { message?: string } | string };
      if (typeof body.error === "string") detail = body.error;
      else if (body.error?.message) detail = body.error.message;
    } catch {
      // keep the raw prefix
    }
    const retryAfterMs =
      response.status === 429
        ? cooldownMsFor(response.status, response.headers?.get("retry-after"), detail)
        : undefined;
    return {
      ok: false,
      status: response.status,
      text: "",
      error: formatProviderError(response.status, detail, retryAfterMs),
      model,
      ...(retryAfterMs ? { retryAfterMs } : {}),
    };
  }

  let body: {
    choices?: Array<{
      message?: {
        content?: unknown;
        tool_calls?: unknown;
      };
    }>;
  };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return { ok: false, status: response.status, text: "", error: "Provider returned invalid JSON", model };
  }

  const message = body.choices?.[0]?.message;
  const content = message?.content;
  const text =
    typeof content === "string"
      ? content.trim()
      : Array.isArray(content)
        ? content
            .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text?: unknown }).text ?? "") : ""))
            .join("\n")
            .trim()
        : "";
  const toolCalls = normalizeToolCalls(message?.tool_calls);

  if (!text && toolCalls.length === 0) {
    return { ok: false, status: response.status, text: "", error: "Provider returned an empty reply", model };
  }
  return { ok: true, status: response.status, text, model, ...(toolCalls.length ? { toolCalls } : {}) };
}

function toolPayload(tools: ToolDefinition[] | undefined): Record<string, unknown> {
  if (!tools || tools.length === 0) return {};
  return { tools, tool_choice: "auto" };
}

async function callGroq(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
  tools?: ToolDefinition[],
): Promise<RawCall> {
  try {
    const response = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_completion_tokens: maxTokens,
        ...toolPayload(tools),
      }),
      signal: AbortSignal.timeout(45_000),
    });
    return readCompletion(response, model);
  } catch (error) {
    return { ok: false, status: 0, text: "", error: (error as Error).message, model };
  }
}

async function callOpenRouter(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
  tools?: ToolDefinition[],
): Promise<RawCall> {
  try {
    const response = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": process.env.OPENROUTER_SITE_URL ?? "https://tottorignal.pages.dev",
        "X-Title": "TOTT AdminAssistant",
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: maxTokens,
        ...toolPayload(tools),
      }),
      signal: AbortSignal.timeout(45_000),
    });
    return readCompletion(response, model);
  } catch (error) {
    return { ok: false, status: 0, text: "", error: (error as Error).message, model };
  }
}

function qwenBridgeUrl(): string | null {
  const base = process.env.QWEN_IMAGE_URL ?? process.env.QWEN_BRIDGE_URL;
  return base ? `${base.replace(/\/+$/, "")}/v1/chat/completions` : null;
}

/** Qwen chat is opt-in: the image bridge does not expose /v1/chat/completions yet. */
function qwenChatEnabled(): boolean {
  return process.env.QWEN_CHAT_ENABLED === "true";
}

async function callQwen(
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
  tools?: ToolDefinition[],
): Promise<RawCall> {
  const url = qwenBridgeUrl();
  if (!url) {
    return { ok: false, status: 0, text: "", error: "Qwen bridge URL is not configured", model };
  }
  const token = process.env.QWEN_BRIDGE_TOKEN ?? process.env.QWEN_IMAGE_TOKEN;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: false,
        ...toolPayload(tools),
      }),
      signal: AbortSignal.timeout(60_000),
    });
    return readCompletion(response, model);
  } catch (error) {
    return { ok: false, status: 0, text: "", error: (error as Error).message, model };
  }
}

/**
 * Gemini via its OpenAI-compatible endpoint. Auth must be `Authorization:
 * Bearer <key>` (the native `x-goog-api-key` header is rejected there).
 */
async function callGemini(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
  tools?: ToolDefinition[],
): Promise<RawCall> {
  try {
    const response = await fetch(GEMINI_OPENAI_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: maxTokens,
        ...toolPayload(tools),
      }),
      signal: AbortSignal.timeout(60_000),
    });
    return readCompletion(response, model);
  } catch (error) {
    return { ok: false, status: 0, text: "", error: (error as Error).message, model };
  }
}

function geminiModelFor(source: "admin" | "env", resolvedModel?: string): string {
  if (source === "admin" && resolvedModel) return resolvedModel;
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

function providerOrder(override?: string): ProviderName[] {
  const allowed: ProviderName[] = ["groq", "openrouter", "qwen", "gemini"];
  if (override && allowed.includes(override as ProviderName)) return [override as ProviderName];
  const configured = (process.env.ASSISTANT_PROVIDER_ORDER ?? "groq,openrouter,qwen,gemini")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name): name is ProviderName => allowed.includes(name as ProviderName));
  return configured.length > 0 ? configured : allowed;
}

/**
 * Resolve which provider's context budget applies to a request using the same
 * readiness checks and chain order as `chatComplete`.
 */
export async function resolveChatBudget(requestedProvider = "auto"): Promise<ContextBudget> {
  const [groq, gemini] = await Promise.all([
    resolveProviderKey("groq").catch(() => null),
    resolveProviderKey("gemini").catch(() => null),
  ]);
  const qwenBridge = Boolean(
    process.env.QWEN_IMAGE_URL || process.env.QWEN_BRIDGE_URL || process.env.QWEN_BRIDGE_TOKEN,
  );
  const provider = resolveBudgetProvider(requestedProvider, {
    groq: Boolean(groq?.apiKey || process.env.GROQ_API_KEY),
    openrouter: Boolean(process.env.OPENROUTER_API_KEY),
    qwen: qwenBridge && process.env.QWEN_CHAT_ENABLED === "true",
    gemini: Boolean(gemini?.apiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
  });
  return budgetForProvider(provider);
}

export type ChatOptions = {
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  /** "auto" runs the full chain; a provider name pins one provider. */
  provider?: string;
  /** Native function definitions; omit for plain text calls (summaries, final answer). */
  tools?: ToolDefinition[];
};

function isToolLoopRetryable(error: string): boolean {
  return /tool choice|tool call|tool_calls|tool use/i.test(error);
}

function cooldownFailure(provider: string, model: string, remainingMs: number): string {
  return `${provider}: 429: rate limit — ${model} cooling down, retry in ~${Math.max(1, Math.ceil(remainingMs / 1000))}s`;
}

export async function chatComplete({
  messages,
  maxTokens = 1200,
  temperature = 0.2,
  provider = "auto",
  tools,
}: ChatOptions): Promise<ProviderResult> {
  const attempts: ProviderAttempt[] = [];
  const order = providerOrder(provider);
  const failures: string[] = [];

  for (const name of order) {
    const started = Date.now();

    if (name === "groq") {
      const resolved = await resolveProviderKey("groq").catch(() => null);
      const apiKey = resolved?.apiKey ?? process.env.GROQ_API_KEY;
      const model = resolved?.model || process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL;
      if (!apiKey) {
        attempts.push({ provider: "groq", model, ok: false, ms: 0, errorClass: "config" });
        failures.push("Groq: GROQ_API_KEY is not configured");
        continue;
      }

      // Groq rate limits are per model (Free plan: 8K TPM / 10 RPM), so when
      // one model is rate limited we try a small fallback slice. Models with
      // a live cooldown are skipped entirely instead of being hammered.
      const available = await listModels("groq", apiKey).catch(() => []);
      const chain = groqFallbackChain(model, available).slice(0, 3);
      let lastGroqError = "";
      let lastCooldown = 0;
      let rateLimited = 0;
      let tried = 0;

      for (const candidate of chain) {
        const remaining = modelCooldownRemainingMs("groq", candidate);
        if (remaining > 0) {
          lastCooldown = Math.max(lastCooldown, remaining);
          continue;
        }
        if (rateLimited >= 2) break;
        tried += 1;
        const callStarted = Date.now();
        const call = await callGroq(apiKey, candidate, messages, maxTokens, temperature, tools);
        attempts.push({
          provider: "groq",
          model: candidate,
          ok: call.ok,
          ms: Date.now() - callStarted,
          ...(call.ok ? {} : { errorClass: errorClassFor(call.status, call.error ?? "") }),
        });
        if (call.ok) {
          return {
            ok: true,
            text: call.text,
            provider: "groq",
            model: candidate,
            attempts,
            ...(call.toolCalls ? { toolCalls: call.toolCalls } : {}),
          };
        }
        lastGroqError = call.error ?? "Groq failed";
        if (call.status === 429) {
          rateLimited += 1;
          lastCooldown = Math.max(
            lastCooldown,
            markModelCooldown(
              "groq",
              candidate,
              call.retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS,
            ),
          );
        }
        // Auth/validation errors are never retried on another model. Tool
        // loop glitches and model/quota errors may try the next candidate.
        if (!isGroqModelRetryableError(lastGroqError) && !isToolLoopRetryable(lastGroqError)) {
          break;
        }
      }

      if (!lastGroqError) {
        lastGroqError =
          lastCooldown > 0
            ? cooldownFailure("Groq", model, lastCooldown).replace(/^Groq:\s*/, "")
            : tried === 0
              ? "no Groq model available"
              : "Groq failed";
      } else if (rateLimited > 0 && lastCooldown > 0) {
        // Make sure the surfaced error carries the cooldown hint even when the
        // final error came from a different failure mode.
        if (!/retry in/i.test(lastGroqError)) {
          lastGroqError = `${lastGroqError} (retry in ~${Math.max(1, Math.ceil(lastCooldown / 1000))}s)`;
        }
      }
      failures.push(`Groq: ${lastGroqError}`);
      continue;
    }

    if (name === "openrouter") {
      const apiKey = process.env.OPENROUTER_API_KEY;
      const model = process.env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL;
      if (!apiKey) {
        attempts.push({ provider: "openrouter", model, ok: false, ms: 0, errorClass: "config" });
        failures.push("OpenRouter: OPENROUTER_API_KEY is not configured");
        continue;
      }
      const cooldown = modelCooldownRemainingMs("openrouter", model);
      if (cooldown > 0) {
        failures.push(cooldownFailure("OpenRouter", model, cooldown));
        continue;
      }
      const call = await callOpenRouter(apiKey, model, messages, maxTokens, temperature, tools);
      attempts.push({
        provider: "openrouter",
        model,
        ok: call.ok,
        ms: Date.now() - started,
        ...(call.ok ? {} : { errorClass: errorClassFor(call.status, call.error ?? "") }),
      });
      if (call.ok) {
        return {
          ok: true,
          text: call.text,
          provider: "openrouter",
          model,
          attempts,
          ...(call.toolCalls ? { toolCalls: call.toolCalls } : {}),
        };
      }
      if (call.status === 429) {
        markModelCooldown(
          "openrouter",
          model,
          call.retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS,
        );
      }
      failures.push(`OpenRouter: ${call.error ?? "failed"}`);
      continue;
    }

    if (name === "gemini") {
      const resolved = await resolveProviderKey("gemini").catch(() => null);
      const apiKey =
        resolved?.apiKey ?? process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
      if (!apiKey) {
        const model = geminiModelFor("env");
        attempts.push({ provider: "gemini", model, ok: false, ms: 0, errorClass: "config" });
        failures.push("Gemini: GEMINI_API_KEY is not configured");
        continue;
      }
      const source = resolved?.source === "admin" ? "admin" : "env";
      const preferred = geminiModelFor(source, resolved?.model);
      const models = [preferred, DEFAULT_GEMINI_MODEL].filter(
        (value, index, list) => Boolean(value) && list.indexOf(value) === index,
      );
      let lastGeminiError = "";
      for (const model of models) {
        const cooldown = modelCooldownRemainingMs("gemini", model);
        if (cooldown > 0) {
          lastGeminiError = cooldownFailure("Gemini", model, cooldown);
          continue;
        }
        let callStarted = Date.now();
        let call = await callGemini(apiKey, model, messages, maxTokens, temperature, tools);
        let errorClass = call.ok ? undefined : errorClassFor(call.status, call.error ?? "");
        attempts.push({
          provider: "gemini",
          model,
          ok: call.ok,
          ms: Date.now() - callStarted,
          ...(errorClass ? { errorClass } : {}),
        });
        // Gemini 3 occasionally answers 503 during demand spikes; one short
        // retry recovers without surfacing a provider error to the admin.
        if (!call.ok && call.status === 503) {
          await new Promise((resolve) => setTimeout(resolve, 900));
          callStarted = Date.now();
          call = await callGemini(apiKey, model, messages, maxTokens, temperature, tools);
          errorClass = call.ok ? undefined : errorClassFor(call.status, call.error ?? "");
          attempts.push({
            provider: "gemini",
            model,
            ok: call.ok,
            ms: Date.now() - callStarted,
            ...(errorClass ? { errorClass } : {}),
          });
        }
        if (call.ok) {
          return {
            ok: true,
            text: call.text,
            provider: "gemini",
            model,
            attempts,
            ...(call.toolCalls ? { toolCalls: call.toolCalls } : {}),
          };
        }
        lastGeminiError = call.error ?? "Gemini failed";
        if (call.status === 429) {
          markModelCooldown("gemini", model, call.retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS);
        }
        // Auth errors will not improve on a fallback model; timeouts, 5xx and
        // model errors may, so they try the next candidate.
        if (errorClass === "auth") break;
      }
      failures.push(`Gemini: ${lastGeminiError || "failed"}`);
      continue;
    }

    const model = process.env.QWEN_CHAT_MODEL || DEFAULT_QWEN_MODEL;
    if (!qwenBridgeUrl() || !qwenChatEnabled()) {
      attempts.push({ provider: "qwen", model, ok: false, ms: 0, errorClass: "config" });
      failures.push("Qwen: chat not enabled (set QWEN_CHAT_ENABLED=true after the bridge exposes /v1/chat/completions)");
      continue;
    }
    const cooldown = modelCooldownRemainingMs("qwen", model);
    if (cooldown > 0) {
      failures.push(cooldownFailure("Qwen", model, cooldown));
      continue;
    }
    const call = await callQwen(model, messages, maxTokens, temperature, tools);
    attempts.push({
      provider: "qwen",
      model,
      ok: call.ok,
      ms: Date.now() - started,
      ...(call.ok ? {} : { errorClass: errorClassFor(call.status, call.error ?? "") }),
    });
    if (call.ok) {
      return {
        ok: true,
        text: call.text,
        provider: "qwen",
        model,
        attempts,
        ...(call.toolCalls ? { toolCalls: call.toolCalls } : {}),
      };
    }
    if (call.status === 429) {
      markModelCooldown("qwen", model, call.retryAfterMs ?? DEFAULT_RATE_LIMIT_COOLDOWN_MS);
    }
    failures.push(`Qwen: ${call.error ?? "failed"}`);
  }

  return {
    ok: false,
    text: "",
    provider: "none",
    model: "",
    attempts,
    error: failures.join(" · ").slice(0, 700) || "No provider configured",
  };
}

export const PROVIDER_DEFAULTS = {
  groq: DEFAULT_GROQ_MODEL,
  openrouter: DEFAULT_OPENROUTER_MODEL,
  qwen: DEFAULT_QWEN_MODEL,
  gemini: DEFAULT_GEMINI_MODEL,
};
