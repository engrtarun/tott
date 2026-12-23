import type { HeroItem } from "./hero-types";
import type { ProviderId, ResolvedProvider } from "./settings-store";
import { listModels } from "./settings-store";
import { groqFallbackChain, isGroqModelRetryableError } from "./groq-models";

export type AiCandidate = {
  videoId: string;
  confidence: number;
  reason: string;
};

export type AiProposal = {
  ok: boolean;
  provider: ProviderId;
  model: string;
  candidates: Map<string, AiCandidate[]>;
  error?: string;
};

type GeminiResponse = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string; thought?: boolean }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
};

type GrokResponse = {
  output_text?: string;
  output?: Array<{
    type?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>;
  error?: { message?: string };
};

type GroqResponse = {
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  error?: { message?: string };
};

function itemForPrompt(item: HeroItem) {
  return {
    id: item.id,
    title: item.title,
    year: item.year,
    language: item.trailer.requireHindi
      ? `${item.trailer.origin ?? "Non-Hindi"} origin, Hindi trailer/dub required`
      : item.trailer.origin ?? "Hindi",
    currentTrailerId: item.trailer.youtubeId,
    officialChannels: item.trailer.channels ?? [],
    notes: item.trailer.match?.length ? `title must contain: ${item.trailer.match.join(", ")}` : undefined,
  };
}

export function buildTrailerPrompt(items: HeroItem[]): string {
  const titles = items.map(itemForPrompt);
  return [
    "You are the trailer editor for TOTT, an Indian streaming catalogue.",
    "For every title below, find the newest OFFICIAL YouTube trailer that is available in Hindi.",
    "",
    "Hard rules:",
    "1. Only return videos uploaded by one of the listed official channels. Never use a fan channel, news channel, reaction channel, or re-upload.",
    "2. Only an actual trailer. No teaser, clip, scene, review, reaction, breakdown, interview, making-of, fan-made, AI-generated, mashup, or full movie.",
    "3. For any non-Hindi-origin title (English, Korean, anime, Chinese, etc.) the trailer must be Hindi (Hindi audio or an official Hindi-dubbed trailer).",
    "4. The video id must be a real 11-character YouTube id that you found. Never guess or construct an id.",
    "5. If you are not confident, return an empty candidates array. A wrong id is worse than no id.",
    "6. Put the best candidate first.",
    "",
    "Return ONLY valid JSON, with no markdown fences or explanation:",
    '{"items":[{"id":"exact title id from the list","candidates":[{"videoId":"11-char-id","confidence":0.0,"reason":"one short sentence"}]}]}',
    "",
    "Titles:",
    JSON.stringify(titles, null, 2),
  ].join("\n");
}

export type ReuploadItem = {
  id: string;
  title: string;
  year?: number | string;
  studio?: string;
};

/**
 * Prompt for healing dead movie links: the provider proposes full-movie
 * re-uploads, and the deterministic guard in lib/dead-link.ts still checks
 * every id before anything reaches the site.
 */
export function buildReuploadPrompt(items: ReuploadItem[]): string {
  const list = items.map((item) => ({
    id: item.id,
    title: item.title,
    year: item.year,
    originalChannel: item.studio,
  }));
  return [
    "You are the catalog repair bot for TOTT, an Indian movie streaming site.",
    "Every movie below had its YouTube link removed (takedown, private, or copyright strike).",
    "Find a working YouTube re-upload of the COMPLETE movie for each title.",
    "",
    "Hard rules:",
    "1. The video must be the complete movie — never a trailer, teaser, clip, scene, review, reaction, breakdown, interview, song, or fan edit.",
    "2. The title must contain the movie title and ideally the release year.",
    "3. Prefer uploads from the original studio or an official movie channel. A re-upload channel is acceptable only when the upload is clearly the full movie.",
    "4. The video id must be a real 11-character YouTube id that you found. Never guess or construct an id.",
    "5. If you are not confident, return an empty candidates array. A wrong movie is worse than no candidate.",
    "6. Put the best candidate first.",
    "",
    "Return ONLY valid JSON, with no markdown fences or explanation:",
    '{"items":[{"id":"exact id from the list","candidates":[{"videoId":"11-char-id","confidence":0.0,"reason":"one short sentence"}]}]}',
    "",
    "Movies:",
    JSON.stringify(list, null, 2),
  ].join("\n");
}

function parseJsonObject(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/gi, "").replace(/```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function parseProposal(
  text: string,
  items: Array<{ id: string }>,
): Map<string, AiCandidate[]> {
  const parsed = parseJsonObject(text);
  const result = new Map<string, AiCandidate[]>();
  if (!parsed || typeof parsed !== "object") return result;

  const known = new Set(items.map((item) => item.id));
  const rawItems = Array.isArray(parsed)
    ? parsed
    : (parsed as { items?: unknown }).items;
  if (!Array.isArray(rawItems)) return result;

  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as { id?: unknown; candidates?: unknown };
    if (typeof record.id !== "string" || !known.has(record.id)) continue;
    if (!Array.isArray(record.candidates)) continue;

    const seen = new Set<string>();
    const candidates: AiCandidate[] = [];
    for (const rawCandidate of record.candidates) {
      if (!rawCandidate || typeof rawCandidate !== "object") continue;
      const candidate = rawCandidate as {
        videoId?: unknown;
        confidence?: unknown;
        reason?: unknown;
      };
      if (typeof candidate.videoId !== "string") continue;
      const videoId = candidate.videoId.trim();
      if (!/^[\w-]{11}$/.test(videoId) || seen.has(videoId)) continue;
      seen.add(videoId);
      const confidence =
        typeof candidate.confidence === "number" && Number.isFinite(candidate.confidence)
          ? Math.max(0, Math.min(1, candidate.confidence))
          : 0.5;
      candidates.push({
        videoId,
        confidence,
        reason:
          typeof candidate.reason === "string"
            ? candidate.reason.slice(0, 300)
            : "AI candidate",
      });
      if (candidates.length >= 3) break;
    }
    if (candidates.length > 0) result.set(record.id, candidates);
  }

  return result;
}

function geminiText(body: GeminiResponse): string {
  const parts = body.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((part) => !part.thought && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

async function geminiRequest(
  apiKey: string,
  model: string,
  prompt: string,
  useSearch: boolean,
): Promise<{ ok: boolean; status: number; text: string; error?: string }> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        ...(useSearch ? { tools: [{ google_search: {} }] } : {}),
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 4096,
        },
      }),
      signal: AbortSignal.timeout(90_000),
    },
  );

  const raw = await response.text();
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      text: "",
      error: `Gemini ${response.status}: ${raw.slice(0, 400)}`,
    };
  }

  let body: GeminiResponse;
  try {
    body = JSON.parse(raw) as GeminiResponse;
  } catch {
    return { ok: false, status: response.status, text: "", error: "Gemini returned invalid JSON" };
  }

  const text = geminiText(body);
  if (!text) {
    return {
      ok: false,
      status: response.status,
      text: "",
      error: body.promptFeedback?.blockReason
        ? `Gemini blocked the prompt: ${body.promptFeedback.blockReason}`
        : "Gemini returned no text",
    };
  }
  return { ok: true, status: response.status, text };
}

function modelUnavailable(error: string): boolean {
  return /404|not[_ ]found|no longer available|unknown model|does not support|unsupported/i.test(
    error,
  );
}

function pickGeminiFallback(models: string[], failed: string): string | undefined {
  const usable = models.filter(
    (name) =>
      name !== failed &&
      /flash/i.test(name) &&
      !/image|embedding|tts|audio|live|native|computer-use/i.test(name),
  );
  return (
    usable.find((name) => /^gemini-3\.5-flash$/.test(name)) ??
    usable.find((name) => !/lite/i.test(name)) ??
    usable[0]
  );
}

async function proposeWithGemini(
  resolved: ResolvedProvider,
  prompt: string,
): Promise<{ text: string; model: string }> {
  let model = resolved.model;
  let attempt = await geminiRequest(resolved.apiKey, model, prompt, true);

  // Model ids get retired for new API keys even when they still appear in the
  // models list. Retry on the newest usable flash model instead of failing the
  // whole daily refresh.
  if (!attempt.ok && modelUnavailable(attempt.error ?? "")) {
    const models = await listModels("gemini", resolved.apiKey).catch(() => []);
    const fallback = pickGeminiFallback(models, model);
    if (fallback) {
      model = fallback;
      attempt = await geminiRequest(resolved.apiKey, model, prompt, true);
    }
  }

  if (!attempt.ok && /tool|google_search|grounding|search/i.test(attempt.error ?? "")) {
    attempt = await geminiRequest(resolved.apiKey, model, prompt, false);
  }

  if (!attempt.ok) throw new Error(attempt.error);
  return { text: attempt.text, model };
}

function grokText(body: GrokResponse): string {
  if (typeof body.output_text === "string" && body.output_text.trim()) {
    return body.output_text.trim();
  }
  const parts: string[] = [];
  for (const output of body.output ?? []) {
    if (output.type !== "message") continue;
    for (const content of output.content ?? []) {
      if (content.type === "output_text" && typeof content.text === "string") {
        parts.push(content.text);
      }
    }
  }
  return parts.join("\n").trim();
}

async function grokRequest(
  apiKey: string,
  model: string,
  prompt: string,
  useSearch: boolean,
): Promise<{ ok: boolean; status: number; text: string; error?: string }> {
  const response = await fetch("https://api.x.ai/v1/responses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      input: prompt,
      ...(useSearch ? { tools: [{ type: "web_search" }] } : {}),
      temperature: 0.1,
      max_output_tokens: 4096,
      store: false,
    }),
    signal: AbortSignal.timeout(90_000),
  });

  const raw = await response.text();
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      text: "",
      error: `Grok ${response.status}: ${raw.slice(0, 400)}`,
    };
  }

  let body: GrokResponse;
  try {
    body = JSON.parse(raw) as GrokResponse;
  } catch {
    return { ok: false, status: response.status, text: "", error: "Grok returned invalid JSON" };
  }

  if (body.error?.message) {
    return { ok: false, status: response.status, text: "", error: body.error.message };
  }

  const text = grokText(body);
  if (!text) return { ok: false, status: response.status, text: "", error: "Grok returned no text" };
  return { ok: true, status: response.status, text };
}

async function proposeWithGrok(
  resolved: ResolvedProvider,
  prompt: string,
): Promise<{ text: string; model: string }> {
  let model = resolved.model;
  let attempt = await grokRequest(resolved.apiKey, model, prompt, true);

  if (!attempt.ok && /model|not found|unknown/i.test(attempt.error ?? "")) {
    const models = await listModels("grok", resolved.apiKey).catch(() => []);
    const fallback = models[0];
    if (fallback && fallback !== model) {
      model = fallback;
      attempt = await grokRequest(resolved.apiKey, model, prompt, true);
    }
  }

  if (!attempt.ok && /tool|web_search|search/i.test(attempt.error ?? "")) {
    attempt = await grokRequest(resolved.apiKey, model, prompt, false);
  }

  if (!attempt.ok) throw new Error(attempt.error);
  return { text: attempt.text, model };
}

function groqText(body: GroqResponse): string {
  const content = body.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n")
      .trim();
  }
  return "";
}

async function groqRequest(
  apiKey: string,
  model: string,
  prompt: string,
  useSearch: boolean,
  options?: { maxCompletionTokens?: number; lowReasoning?: boolean },
): Promise<{ ok: boolean; status: number; text: string; error?: string }> {
  const isGptOss = /gpt-oss/i.test(model);
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.1,
      max_completion_tokens: options?.maxCompletionTokens ?? 4096,
      // GPT-OSS spends reasoning tokens out of max_completion_tokens. A long
      // planner prompt used to burn the whole budget on reasoning and return
      // empty/truncated content, so plain structured calls ask for low effort
      // and extra headroom before falling back to another model.
      ...(options?.lowReasoning && isGptOss ? { reasoning_effort: "low" } : {}),
      // GPT-OSS models can browse the web on Groq. The validator still checks
      // every proposed id, so a bad search result can never go live. Plain JSON
      // parsing on the way out keeps this compatible with every Groq model.
      ...(useSearch ? { tools: [{ type: "browser_search" }], tool_choice: "required" } : {}),
    }),
    // Browser search on top of the model can legitimately take over a
    // minute; the first production run died at90s with a timeout error.
    signal: AbortSignal.timeout(150_000),
  });

  const raw = await response.text();
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      text: "",
      error: `Groq ${response.status}: ${raw.slice(0, 400)}`,
    };
  }

  let body: GroqResponse;
  try {
    body = JSON.parse(raw) as GroqResponse;
  } catch {
    return { ok: false, status: response.status, text: "", error: "Groq returned invalid JSON" };
  }

  if (body.error?.message) {
    return { ok: false, status: response.status, text: "", error: body.error.message };
  }

  const finishReason = body.choices?.[0]?.finish_reason;
  const text = groqText(body);
  if (finishReason === "length") {
    return {
      ok: false,
      status: response.status,
      text: "",
      error: `Groq response was truncated (finish_reason=length)${text ? "" : " with no text"}`,
    };
  }
  if (!text) {
    return {
      ok: false,
      status: response.status,
      text: "",
      error: `Groq returned no text${finishReason ? ` (finish_reason=${finishReason})` : ""}`,
    };
  }
  return { ok: true, status: response.status, text };
}

async function proposeWithGroq(
  resolved: ResolvedProvider,
  prompt: string,
): Promise<{ text: string; model: string }> {
  let model = resolved.model;
  let attempt = await groqRequest(resolved.apiKey, model, prompt, true);

  if (!attempt.ok && modelUnavailable(attempt.error ?? "")) {
    const models = await listModels("groq", resolved.apiKey).catch(() => []);
    const fallback = models.find((name) => name !== model);
    if (fallback) {
      model = fallback;
      attempt = await groqRequest(resolved.apiKey, model, prompt, true);
    }
  }

  if (!attempt.ok && /tool|browser_search|search|structured|json|no text/i.test(attempt.error ?? "")) {
    attempt = await groqRequest(resolved.apiKey, model, prompt, false);
  }

  if (!attempt.ok) throw new Error(attempt.error);
  return { text: attempt.text, model };
}

type OpenAiCompatResponse = {
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  error?: { message?: string } | string;
};

function openAiCompatText(body: OpenAiCompatResponse): string {
  const content = body.choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter((part) => part && typeof part === "object" && (part.type === "text" || !part.type))
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("\n")
      .trim();
  }
  return "";
}

/**
 * Plain OpenAI-compatible chat completion for OpenRouter and Qwen (bridge or
 * DashScope). Every failure is returned as `{ ok: false }` instead of thrown so
 * the caller's provider chain can move on to the next provider.
 */
async function openAiCompatRequest(
  resolved: ResolvedProvider,
  prompt: string,
  options: { useSearch?: boolean; maxTokens?: number; timeoutMs?: number } = {},
): Promise<{ ok: boolean; status: number; text: string; error?: string }> {
  const baseUrl = resolved.baseUrl?.replace(/\/+$/, "");
  if (!baseUrl) {
    return {
      ok: false,
      status: 0,
      text: "",
      error: `${resolved.provider}: base URL is not configured`,
    };
  }
  const isOpenRouter = resolved.provider === "openrouter";
  const body: Record<string, unknown> = {
    model: resolved.model,
    messages: [{ role: "user", content: prompt }],
    temperature: 0.1,
    max_tokens: options.maxTokens ?? 4096,
  };
  if (resolved.provider === "qwen") body.stream = false;
  if (isOpenRouter && options.useSearch) {
    // OpenRouter's web plugin lets the model look up real trailer ids; if the
    // plugin is unavailable the retry below drops it and deterministic
    // YouTube search still runs.
    body.plugins = [{ id: "web" }];
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (resolved.apiKey) headers.Authorization = `Bearer ${resolved.apiKey}`;
  if (isOpenRouter) {
    headers["HTTP-Referer"] = process.env.OPENROUTER_SITE_URL ?? "https://tottorignal.pages.dev";
    headers["X-Title"] = "TOTT Automation";
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
  });

  const raw = await response.text();
  if (!response.ok) {
    let detail = raw.slice(0, 400);
    try {
      const parsed = JSON.parse(raw) as { error?: { message?: string } | string };
      if (typeof parsed.error === "string") detail = parsed.error;
      else if (parsed.error?.message) detail = parsed.error.message;
    } catch {
      // keep the raw prefix
    }
    return {
      ok: false,
      status: response.status,
      text: "",
      error: `${resolved.provider} ${response.status}: ${detail.slice(0, 400)}`,
    };
  }

  let payload: OpenAiCompatResponse;
  try {
    payload = JSON.parse(raw) as OpenAiCompatResponse;
  } catch {
    return {
      ok: false,
      status: response.status,
      text: "",
      error: `${resolved.provider} returned invalid JSON`,
    };
  }
  if (payload.error) {
    const message =
      typeof payload.error === "string" ? payload.error : payload.error.message ?? "provider error";
    return { ok: false, status: response.status, text: "", error: message };
  }
  const finishReason = payload.choices?.[0]?.finish_reason;
  const text = openAiCompatText(payload);
  if (finishReason === "length") {
    return {
      ok: false,
      status: response.status,
      text: "",
      error: `${resolved.provider} response was truncated (finish_reason=length)`,
    };
  }
  if (!text) {
    return {
      ok: false,
      status: response.status,
      text: "",
      error: `${resolved.provider} returned no text${finishReason ? ` (finish_reason=${finishReason})` : ""}`,
    };
  }
  return { ok: true, status: response.status, text };
}

async function proposeWithOpenRouter(
  resolved: ResolvedProvider,
  prompt: string,
  useSearch: boolean,
): Promise<{ text: string; model: string }> {
  let model = resolved.model || "openrouter/auto";
  const target = { ...resolved, model };
  let attempt = await openAiCompatRequest(target, prompt, { useSearch });

  if (!attempt.ok && modelUnavailable(attempt.error ?? "") && model !== "openrouter/auto") {
    model = "openrouter/auto";
    attempt = await openAiCompatRequest({ ...target, model }, prompt, { useSearch });
  }
  if (!attempt.ok && useSearch && /plugin|web|tool|search/i.test(attempt.error ?? "")) {
    attempt = await openAiCompatRequest({ ...target, model }, prompt, { useSearch: false });
  }
  if (!attempt.ok) throw new Error(attempt.error);
  return { text: attempt.text, model };
}

async function proposeWithQwen(
  resolved: ResolvedProvider,
  prompt: string,
): Promise<{ text: string; model: string }> {
  let model = resolved.model || "qwen3.8-max";
  let target = { ...resolved, model };
  let attempt = await openAiCompatRequest(target, prompt, { useSearch: false });

  if (!attempt.ok && modelUnavailable(attempt.error ?? "")) {
    const available = await listModels("qwen", resolved.apiKey).catch(() => []);
    const fallback = available.find((name) => name !== model);
    if (fallback) {
      model = fallback;
      target = { ...resolved, model };
      attempt = await openAiCompatRequest(target, prompt, { useSearch: false });
    }
  }
  if (!attempt.ok) throw new Error(attempt.error);
  return { text: attempt.text, model };
}

type CompletionMode = "propose" | "text" | "structured";

async function completeWithProvider(
  resolved: ResolvedProvider,
  prompt: string,
  mode: CompletionMode,
): Promise<{ text: string; model: string }> {
  if (resolved.provider === "gemini") return proposeWithGemini(resolved, prompt);
  if (resolved.provider === "grok") return proposeWithGrok(resolved, prompt);
  if (resolved.provider === "openrouter") {
    return proposeWithOpenRouter(resolved, prompt, mode !== "structured");
  }
  if (resolved.provider === "qwen") return proposeWithQwen(resolved, prompt);
  return mode === "structured"
    ? proposeWithGroqPlain(resolved, prompt)
    : proposeWithGroq(resolved, prompt);
}

/**
 * One-shot text completion on the resolved provider (OpenRouter/Qwen/Groq/
 * Gemini/Grok), with each provider's model-retirement fallback intact. The
 * propose* wrappers build JSON on top of this; the admin prompt builder uses it
 * directly.
 */
export async function generateText(
  resolved: ResolvedProvider,
  prompt: string,
): Promise<{ text: string; model: string }> {
  return completeWithProvider(resolved, prompt, "text");
}

/**
 * Groq request without browser_search. The daily slate planner only needs
 * titles + metadata, so skipping the search tool keeps token usage small.
 * Rate limits on Groq are per-model: when one model is out of daily tokens,
 * the next model in the fallback chain is tried before giving up.
 */
async function proposeWithGroqPlain(
  resolved: ResolvedProvider,
  prompt: string,
): Promise<{ text: string; model: string }> {
  const available = await listModels("groq", resolved.apiKey).catch(() => []);
  const chain = groqFallbackChain(resolved.model, available);
  let lastError = "Groq returned no usable model";
  const failures: string[] = [];

  for (const model of chain) {
    const attempt = await groqRequest(resolved.apiKey, model, prompt, false, {
      maxCompletionTokens: 6144,
      lowReasoning: true,
    });
    if (attempt.ok) return { text: attempt.text, model };
    lastError = attempt.error || `Groq model ${model} failed`;
    failures.push(`${model}: ${lastError.slice(0, 140)}`);
    if (!isGroqModelRetryableError(lastError)) break;
  }

  throw new Error(failures.length > 1 ? failures.join(" | ").slice(0, 600) : lastError);
}

/**
 * Text completion for structured planner prompts. Same provider resolution as
 * generateText, but Groq calls go through the no-search, model-fallback path.
 */
export async function generateStructuredText(
  resolved: ResolvedProvider,
  prompt: string,
): Promise<{ text: string; model: string }> {
  return completeWithProvider(resolved, prompt, "structured");
}

export async function proposeTrailers(
  resolved: ResolvedProvider,
  items: HeroItem[],
): Promise<AiProposal> {
  const prompt = buildTrailerPrompt(items);
  try {
    const result = await completeWithProvider(resolved, prompt, "propose");
    return {
      ok: true,
      provider: resolved.provider,
      model: result.model,
      candidates: parseProposal(result.text, items),
    };
  } catch (error) {
    return {
      ok: false,
      provider: resolved.provider,
      model: resolved.model,
      candidates: new Map(),
      error: (error as Error).message,
    };
  }
}

/** Same provider chain, different prompt: full-movie re-upload search. */
export async function proposeReuploads(
  resolved: ResolvedProvider,
  items: ReuploadItem[],
): Promise<AiProposal> {
  if (items.length === 0) {
    return {
      ok: true,
      provider: resolved.provider,
      model: resolved.model,
      candidates: new Map(),
    };
  }

  const prompt = buildReuploadPrompt(items);
  try {
    const result = await completeWithProvider(resolved, prompt, "propose");
    return {
      ok: true,
      provider: resolved.provider,
      model: result.model,
      candidates: parseProposal(result.text, items),
    };
  } catch (error) {
    return {
      ok: false,
      provider: resolved.provider,
      model: resolved.model,
      candidates: new Map(),
      error: (error as Error).message,
    };
  }
}
