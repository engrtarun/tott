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
import { errorClassFor } from "./protocol";

export {
  deriveTitle,
  parseAssistantReply,
  type ParsedAction,
  type ParsedAssistantReply,
} from "./protocol";

export type ChatRole = "system" | "user" | "assistant";

export type ChatMessage = {
  role: ChatRole;
  content: string;
};

export type ProviderName = "groq" | "openrouter" | "qwen";

export type ProviderResult = {
  ok: boolean;
  text: string;
  provider: ProviderName | "none";
  model: string;
  attempts: ProviderAttempt[];
  error?: string;
};

const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";
const DEFAULT_OPENROUTER_MODEL = "openrouter/auto";
const DEFAULT_QWEN_MODEL = "qwen3.8-max";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

type RawCall = {
  ok: boolean;
  status: number;
  text: string;
  error?: string;
  model: string;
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
    return {
      ok: false,
      status: response.status,
      text: "",
      error: `${response.status}: ${detail}`,
      model,
    };
  }

  let body: { choices?: Array<{ message?: { content?: unknown } }> };
  try {
    body = JSON.parse(raw) as typeof body;
  } catch {
    return { ok: false, status: response.status, text: "", error: "Provider returned invalid JSON", model };
  }

  const content = body.choices?.[0]?.message?.content;
  const text =
    typeof content === "string"
      ? content.trim()
      : Array.isArray(content)
        ? content
            .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text?: unknown }).text ?? "") : ""))
            .join("\n")
            .trim()
        : "";

  if (!text) {
    return { ok: false, status: response.status, text: "", error: "Provider returned an empty reply", model };
  }
  return { ok: true, status: response.status, text, model };
}

async function callGroq(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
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

async function callQwen(
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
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
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, stream: false }),
      signal: AbortSignal.timeout(60_000),
    });
    return readCompletion(response, model);
  } catch (error) {
    return { ok: false, status: 0, text: "", error: (error as Error).message, model };
  }
}

function providerOrder(override?: string): ProviderName[] {
  const allowed: ProviderName[] = ["groq", "openrouter", "qwen"];
  if (override && allowed.includes(override as ProviderName)) return [override as ProviderName];
  const configured = (process.env.ASSISTANT_PROVIDER_ORDER ?? "groq,openrouter,qwen")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name): name is ProviderName => allowed.includes(name as ProviderName));
  return configured.length > 0 ? configured : allowed;
}

export type ChatOptions = {
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  /** "auto" runs the full chain; a provider name pins one provider. */
  provider?: string;
};

export async function chatComplete({
  messages,
  maxTokens = 2400,
  temperature = 0.2,
  provider = "auto",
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

      let call = await callGroq(apiKey, model, messages, maxTokens, temperature);
      attempts.push({
        provider: "groq",
        model,
        ok: call.ok,
        ms: Date.now() - started,
        ...(call.ok ? {} : { errorClass: errorClassFor(call.status, call.error ?? "") }),
      });
      if (call.ok) {
        return { ok: true, text: call.text, provider: "groq", model, attempts };
      }
      let lastGroqError = call.error ?? "Groq failed";

      // Groq rate limits are per model. A second model usually keeps the turn
      // alive; auth errors are never retried.
      if (isGroqModelRetryableError(lastGroqError)) {
        const available = await listModels("groq", apiKey).catch(() => []);
        const chain = groqFallbackChain(model, available).filter((name) => name !== model).slice(0, 2);
        for (const fallbackModel of chain) {
          const fallbackStarted = Date.now();
          call = await callGroq(apiKey, fallbackModel, messages, maxTokens, temperature);
          attempts.push({
            provider: "groq",
            model: fallbackModel,
            ok: call.ok,
            ms: Date.now() - fallbackStarted,
            ...(call.ok ? {} : { errorClass: errorClassFor(call.status, call.error ?? "") }),
          });
          if (call.ok) {
            return { ok: true, text: call.text, provider: "groq", model: fallbackModel, attempts };
          }
          lastGroqError = call.error ?? lastGroqError;
          if (!isGroqModelRetryableError(lastGroqError)) break;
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
      const call = await callOpenRouter(apiKey, model, messages, maxTokens, temperature);
      attempts.push({
        provider: "openrouter",
        model,
        ok: call.ok,
        ms: Date.now() - started,
        ...(call.ok ? {} : { errorClass: errorClassFor(call.status, call.error ?? "") }),
      });
      if (call.ok) return { ok: true, text: call.text, provider: "openrouter", model, attempts };
      failures.push(`OpenRouter: ${call.error ?? "failed"}`);
      continue;
    }

    const model = process.env.QWEN_CHAT_MODEL || DEFAULT_QWEN_MODEL;
    if (!qwenBridgeUrl()) {
      attempts.push({ provider: "qwen", model, ok: false, ms: 0, errorClass: "config" });
      failures.push("Qwen: bridge is not configured (set QWEN_IMAGE_URL)");
      continue;
    }
    const call = await callQwen(model, messages, maxTokens, temperature);
    attempts.push({
      provider: "qwen",
      model,
      ok: call.ok,
      ms: Date.now() - started,
      ...(call.ok ? {} : { errorClass: errorClassFor(call.status, call.error ?? "") }),
    });
    if (call.ok) return { ok: true, text: call.text, provider: "qwen", model, attempts };
    failures.push(`Qwen: ${call.error ?? "failed"}`);
  }

  return {
    ok: false,
    text: "",
    provider: "none",
    model: "",
    attempts,
    error: failures.join(" · ").slice(0, 600) || "No provider configured",
  };
}

export const PROVIDER_DEFAULTS = {
  groq: DEFAULT_GROQ_MODEL,
  openrouter: DEFAULT_OPENROUTER_MODEL,
  qwen: DEFAULT_QWEN_MODEL,
};
