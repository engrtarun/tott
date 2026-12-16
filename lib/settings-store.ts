import { getMongoClient } from "./mongodb";
import { defaultSectionOrder, resolveSectionOrder } from "./home-sections";
import { readDevJson, writeDevJson, devStorageAvailable } from "./dev-store";
import { githubStorageAvailable, readGitHubJson, writeGitHubJson } from "./github-store";
import {
  decryptSecret,
  encryptSecret,
  hasEncryptionSecret,
  isEncryptedSecret,
  maskSecret,
  type EncryptedSecret,
} from "./secret-crypto";
import {
  DEFAULT_PROMPT_TEMPLATES,
  overriddenStyles,
  resolvePromptTemplates,
  type PosterStyle,
  type PromptTemplates,
} from "./image-gen";

export type ProviderId = "gemini" | "grok" | "groq";
export type ActiveProvider = "auto" | ProviderId;
export type StorageKind = "mongodb" | "github" | "dev-file" | "unavailable" | "error";

export type StoredProvider = {
  key?: EncryptedSecret;
  hint?: string;
  model?: string;
  updatedAt?: string;
};

export type StoredSettings = {
  _id?: string;
  activeProvider: ActiveProvider;
  autoRefresh: boolean;
  gemini: StoredProvider;
  grok: StoredProvider;
  groq: StoredProvider;
  /** Homepage section ids in display order (see lib/home-sections.ts). */
  sectionOrder?: string[];
  /** Per-style outpaint prompt overrides ({title}/{year}/{shape} placeholders). */
  promptTemplates?: PromptTemplates;
  updatedAt?: string;
};

export type ProviderView = {
  configured: boolean;
  source: "admin" | "env" | "none";
  hint: string;
  model: string;
  updatedAt?: string;
};

export type SettingsView = {
  storage: StorageKind;
  writable: boolean;
  encryptionReady: boolean;
  activeProvider: ActiveProvider;
  autoRefresh: boolean;
  /** Resolved homepage order: saved positions plus any newer sections. */
  sectionOrder: string[];
  /** Effective outpaint prompt templates: admin override, else built-in. */
  promptTemplates: Record<PosterStyle, string>;
  /** Styles with a saved override (the UI marks these as "modified"). */
  promptOverrides: PosterStyle[];
  providers: Record<ProviderId, ProviderView>;
  env: Record<ProviderId, boolean>;
  updatedAt?: string;
  error?: string;
};

export type ResolvedProvider = {
  provider: ProviderId;
  apiKey: string;
  model: string;
  source: "admin" | "env";
};

export class SettingsStorageError extends Error {
  code: "not-configured" | "encryption" | "database";
  constructor(message: string, code: SettingsStorageError["code"]) {
    super(message);
    this.name = "SettingsStorageError";
    this.code = code;
  }
}

const DB_NAME = "tott_movies";
const COLLECTION = "app_settings";

type SettingsDoc = Omit<StoredSettings, "_id"> & { _id: string };

export const DEFAULT_MODELS: Record<ProviderId, string> = {
  gemini: "gemini-3.5-flash",
  grok: "grok-4.7",
  groq: "openai/gpt-oss-120b",
};

const ENV_KEYS: Record<ProviderId, string[]> = {
  gemini: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  grok: ["XAI_API_KEY", "GROK_API_KEY"],
  groq: ["GROQ_API_KEY"],
};

function defaultStoredSettings(): StoredSettings {
  return {
    activeProvider: "auto",
    autoRefresh: true,
    gemini: {},
    grok: {},
    groq: {},
  };
}

function normalizeProvider(value: unknown): StoredProvider {
  if (!value || typeof value !== "object") return {};
  const raw = value as Record<string, unknown>;
  return {
    key: isEncryptedSecret(raw.key) ? raw.key : undefined,
    hint: typeof raw.hint === "string" ? raw.hint : undefined,
    model: typeof raw.model === "string" ? raw.model : undefined,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
  };
}

function normalizePromptTemplates(value: unknown): PromptTemplates | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const out: PromptTemplates = {};
  for (const style of ["clean", "preserve", "standard"] as PosterStyle[]) {
    const entry = raw[style];
    if (typeof entry === "string" && entry.trim()) out[style] = entry.trim();
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeStored(value: unknown): StoredSettings {
  if (!value || typeof value !== "object") return defaultStoredSettings();
  const raw = value as Record<string, unknown>;
  const active =
    raw.activeProvider === "gemini" ||
    raw.activeProvider === "grok" ||
    raw.activeProvider === "groq"
      ? raw.activeProvider
      : "auto";
  const promptTemplates = normalizePromptTemplates(raw.promptTemplates);
  return {
    _id: "global",
    activeProvider: active,
    autoRefresh: raw.autoRefresh !== false,
    gemini: normalizeProvider(raw.gemini),
    grok: normalizeProvider(raw.grok),
    groq: normalizeProvider(raw.groq),
    sectionOrder: Array.isArray(raw.sectionOrder)
      ? raw.sectionOrder.filter((entry): entry is string => typeof entry === "string")
      : undefined,
    ...(promptTemplates ? { promptTemplates } : {}),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
  };
}

export function envKey(provider: ProviderId): string {
  for (const name of ENV_KEYS[provider]) {
    const value = process.env[name];
    if (value && value.trim()) return value.trim();
  }
  return "";
}

function defaultModel(provider: ProviderId): string {
  // Read process.env per call: on Cloudflare the Worker env may not be
  // populated yet while this module is first evaluated.
  const configured =
    provider === "gemini"
      ? process.env.GEMINI_MODEL
      : provider === "grok"
        ? process.env.XAI_MODEL
        : process.env.GROQ_MODEL;
  return configured?.trim() || DEFAULT_MODELS[provider];
}

export async function readStoredSettings(): Promise<{
  settings: StoredSettings;
  storage: StorageKind;
}> {
  if (process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      const collection = client.db(DB_NAME).collection<SettingsDoc>(COLLECTION);
      const doc = await collection.findOne({ _id: "global" });
      return { settings: normalizeStored(doc), storage: "mongodb" };
    } catch (error) {
      throw new SettingsStorageError(
        `MongoDB settings could not be read: ${(error as Error).message}`,
        "database",
      );
    }
  }

  if (githubStorageAvailable()) {
    try {
      const stored = await readGitHubJson<StoredSettings | null>("settings.json", null);
      return { settings: normalizeStored(stored), storage: "github" };
    } catch (error) {
      throw new SettingsStorageError(
        `GitHub settings could not be read: ${(error as Error).message}`,
        "database",
      );
    }
  }

  if (devStorageAvailable()) {
    const stored = await readDevJson<StoredSettings | null>("settings.json", null);
    return { settings: normalizeStored(stored), storage: "dev-file" };
  }

  return { settings: defaultStoredSettings(), storage: "unavailable" };
}

export async function writeStoredSettings(settings: StoredSettings): Promise<void> {
  const next: StoredSettings = {
    ...settings,
    _id: "global",
    updatedAt: new Date().toISOString(),
  };

  if (process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      const collection = client.db(DB_NAME).collection<SettingsDoc>(COLLECTION);
      await collection.updateOne({ _id: "global" }, { $set: next }, { upsert: true });
      return;
    } catch (error) {
      throw new SettingsStorageError(
        `MongoDB settings could not be saved: ${(error as Error).message}`,
        "database",
      );
    }
  }

  if (githubStorageAvailable()) {
    try {
      await writeGitHubJson("settings.json", next, "chore(settings): update automation settings");
      return;
    } catch (error) {
      throw new SettingsStorageError(
        `GitHub settings could not be saved: ${(error as Error).message}`,
        "database",
      );
    }
  }

  if (devStorageAvailable()) {
    await writeDevJson("settings.json", next);
    return;
  }

  throw new SettingsStorageError(
    "No writable storage. Set MONGODB_URI, or GITHUB_TOKEN + GITHUB_REPO, before saving API keys.",
    "not-configured",
  );
}

export async function getSettingsView(): Promise<SettingsView> {
  let settings = defaultStoredSettings();
  let storage: StorageKind = "unavailable";
  let error: string | undefined;

  try {
    const result = await readStoredSettings();
    settings = result.settings;
    storage = result.storage;
  } catch (caught) {
    storage = "error";
    error = (caught as Error).message;
  }

  const providers = {} as Record<ProviderId, ProviderView>;
  for (const provider of ["gemini", "grok", "groq"] as ProviderId[]) {
    const stored = settings[provider];
    const fromEnv = envKey(provider);
    const source: ProviderView["source"] = stored.key
      ? "admin"
      : fromEnv
        ? "env"
        : "none";
    providers[provider] = {
      configured: Boolean(stored.key || fromEnv),
      source,
      hint: stored.key ? stored.hint || "••••••••" : maskSecret(fromEnv),
      model: stored.model || defaultModel(provider),
      updatedAt: stored.updatedAt,
    };
  }

  return {
    storage,
    writable: storage === "mongodb" || storage === "github" || storage === "dev-file",
    encryptionReady: hasEncryptionSecret(),
    activeProvider: settings.activeProvider,
    autoRefresh: settings.autoRefresh,
    sectionOrder: resolveSectionOrder(settings.sectionOrder),
    promptTemplates: resolvePromptTemplates(settings.promptTemplates),
    promptOverrides: overriddenStyles(settings.promptTemplates),
    providers,
    env: {
      gemini: Boolean(envKey("gemini")),
      grok: Boolean(envKey("grok")),
      groq: Boolean(envKey("groq")),
    },
    updatedAt: settings.updatedAt,
    error,
  };
}

export type SaveSettingsInput = {
  activeProvider?: ActiveProvider;
  autoRefresh?: boolean;
  provider?: ProviderId;
  apiKey?: string;
  model?: string;
  /** Full or partial homepage section order; missing ids are appended. */
  sectionOrder?: string[];
  /**
   * Partial prompt-template overrides. An empty string (or text identical to
   * the built-in default) drops that style's override back to the default.
   */
  promptTemplates?: Partial<Record<PosterStyle, string>>;
};

export async function saveSettings(input: SaveSettingsInput): Promise<SettingsView> {
  if (!process.env.MONGODB_URI && !githubStorageAvailable() && !devStorageAvailable()) {
    throw new SettingsStorageError(
      "No writable storage. Set MONGODB_URI, or GITHUB_TOKEN + GITHUB_REPO, before saving API keys.",
      "not-configured",
    );
  }
  // The secret only protects stored API keys; plain settings (section order,
  // autoRefresh) must stay saveable when it is not configured.
  const writingKey = Boolean(input.apiKey?.trim());
  if (writingKey && !hasEncryptionSecret()) {
    throw new SettingsStorageError(
      "SETTINGS_SECRET (or ADMIN_SESSION_SECRET) is not configured.",
      "encryption",
    );
  }

  const { settings } = await readStoredSettings();
  const next: StoredSettings = {
    ...settings,
    gemini: { ...settings.gemini },
    grok: { ...settings.grok },
    groq: { ...settings.groq },
  };

  if (
    input.activeProvider === "auto" ||
    input.activeProvider === "gemini" ||
    input.activeProvider === "grok" ||
    input.activeProvider === "groq"
  ) {
    next.activeProvider = input.activeProvider;
  }
  if (typeof input.autoRefresh === "boolean") next.autoRefresh = input.autoRefresh;
  if (input.sectionOrder !== undefined) {
    next.sectionOrder = resolveSectionOrder(input.sectionOrder);
  }
  if (input.promptTemplates !== undefined) {
    const merged: PromptTemplates = { ...settings.promptTemplates };
    for (const style of ["clean", "preserve", "standard"] as PosterStyle[]) {
      if (!(style in input.promptTemplates)) continue;
      const raw = input.promptTemplates[style];
      const trimmed = typeof raw === "string" ? raw.trim() : "";
      // Empty text, or text back at the built-in wording, removes the override
      // so the store never carries a copy of the default.
      if (!trimmed || trimmed === DEFAULT_PROMPT_TEMPLATES[style]) delete merged[style];
      else merged[style] = trimmed;
    }
    if (Object.keys(merged).length) next.promptTemplates = merged;
    else delete next.promptTemplates;
  }

  if (input.provider === "gemini" || input.provider === "grok" || input.provider === "groq") {
    const provider = input.provider;
    const current = next[provider];
    if (input.apiKey !== undefined) {
      const trimmed = input.apiKey.trim();
      if (trimmed) {
        next[provider] = {
          ...current,
          key: await encryptSecret(trimmed),
          hint: maskSecret(trimmed),
          updatedAt: new Date().toISOString(),
        };
      } else {
        next[provider] = {
          ...current,
          key: undefined,
          hint: undefined,
          updatedAt: new Date().toISOString(),
        };
      }
    }
    if (input.model !== undefined) {
      const model = input.model.trim();
      next[provider] = { ...next[provider], model: model || undefined };
    }
  }

  await writeStoredSettings(next);
  sectionOrderCache = null;
  return getSettingsView();
}

export async function clearProviderKey(provider: ProviderId): Promise<SettingsView> {
  return saveSettings({ provider, apiKey: "" });
}

// The homepage resolves the section order on every request; cache it briefly
// so the GitHub-storage tier is not hit per visit. A save invalidates the
// cache, so an admin reorder shows up on the next page load.
const SECTION_ORDER_CACHE_MS = 30_000;
let sectionOrderCache: { order: string[]; at: number } | null = null;

export async function readHomeSectionOrder(): Promise<string[]> {
  if (sectionOrderCache && Date.now() - sectionOrderCache.at < SECTION_ORDER_CACHE_MS) {
    return sectionOrderCache.order;
  }
  try {
    const { settings } = await readStoredSettings();
    const order = resolveSectionOrder(settings.sectionOrder);
    sectionOrderCache = { order, at: Date.now() };
    return order;
  } catch {
    // Storage outage must not break the homepage: fall back to the last known
    // order, or the default when we never loaded one.
    return sectionOrderCache?.order ?? defaultSectionOrder();
  }
}

function providerCandidates(active: ActiveProvider): ProviderId[] {
  if (active === "gemini" || active === "grok" || active === "groq") return [active];
  return ["gemini", "grok", "groq"];
}

export async function resolveProviders(): Promise<ResolvedProvider[]> {
  let settings = defaultStoredSettings();
  try {
    settings = (await readStoredSettings()).settings;
  } catch {
    // Environment keys can still work if MongoDB is temporarily unavailable.
  }

  const resolved: ResolvedProvider[] = [];
  for (const provider of providerCandidates(settings.activeProvider)) {
    const stored = settings[provider];
    const fallbackEnv = envKey(provider);
    const model = stored.model || defaultModel(provider);

    if (stored.key) {
      try {
        resolved.push({
          provider,
          apiKey: await decryptSecret(stored.key),
          model,
          source: "admin",
        });
        continue;
      } catch {
        // A rotated ADMIN_SESSION_SECRET makes old keys unreadable. Fall back
        // to an env key instead of taking the whole refresh down.
        if (fallbackEnv) {
          resolved.push({ provider, apiKey: fallbackEnv, model, source: "env" });
        }
        continue;
      }
    }

    if (fallbackEnv) {
      resolved.push({ provider, apiKey: fallbackEnv, model, source: "env" });
    }
  }

  return resolved;
}

export async function resolveProvider(): Promise<ResolvedProvider | null> {
  return (await resolveProviders())[0] ?? null;
}

/**
 * "Next on ToTT" always plans on Groq when any Groq key exists (saved in
 * Admin → Settings or set as GROQ_API_KEY), even if another provider is
 * selected for the rest of the site. Falls back to the active provider chain
 * only when no Groq key is configured at all.
 */
export async function resolveGroqFirstProvider(): Promise<ResolvedProvider | null> {
  const groq = await resolveProviderKey("groq");
  if (groq) return groq;
  return (await resolveProviders())[0] ?? null;
}

export async function resolveProviderKey(provider: ProviderId): Promise<ResolvedProvider | null> {
  let settings = defaultStoredSettings();
  try {
    settings = (await readStoredSettings()).settings;
  } catch {
    // Ignore, env fallback below.
  }
  const stored = settings[provider];
  const model = stored.model || defaultModel(provider);
  if (stored.key) {
    try {
      return { provider, apiKey: await decryptSecret(stored.key), model, source: "admin" };
    } catch {
      // fall through
    }
  }
  const fallbackEnv = envKey(provider);
  if (fallbackEnv) {
    return { provider, apiKey: fallbackEnv, model, source: "env" };
  }
  return null;
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: { message?: string } | string;
    };
    if (typeof body.error === "string") return body.error;
    if (body.error?.message) return body.error.message;
  } catch {
    // not JSON
  }
  return `${response.status} ${response.statusText}`.trim();
}

function preferredModelSort(provider: ProviderId, models: string[]): string[] {
  const unique = [...new Set(models.filter(Boolean))];
  if (provider === "gemini") {
    const score = (name: string) => {
      let value = 0;
      if (/flash/i.test(name)) value += 20;
      if (/latest/i.test(name)) value += 10;
      if (/pro/i.test(name)) value += 5;
      if (/image|embedding|tts|audio|live|native/i.test(name)) value -= 20;
      return value;
    };
    return unique.sort((a, b) => score(b) - score(a) || a.localeCompare(b));
  }
  if (provider === "groq") {
    const score = (name: string) => {
      let value = 0;
      if (/gpt-oss-120b/i.test(name)) value += 40;
      else if (/gpt-oss-20b/i.test(name)) value += 30;
      else if (/compound/i.test(name)) value += 25;
      else if (/llama-3\.3-70b/i.test(name)) value += 20;
      else if (/qwen|kimi|llama/i.test(name)) value += 10;
      if (/whisper|tts|guard|embed|orpheus|playai/i.test(name)) value -= 50;
      return value;
    };
    return unique.sort((a, b) => score(b) - score(a) || a.localeCompare(b));
  }
  return unique.sort((a, b) => {
    const score = (name: string) => (/grok-4/i.test(name) ? 20 : /grok-3/i.test(name) ? 10 : 0);
    return score(b) - score(a) || a.localeCompare(b);
  });
}

export async function listModels(
  provider: ProviderId,
  apiKey: string,
): Promise<string[]> {
  const signal = AbortSignal.timeout(20_000);
  if (provider === "gemini") {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",
      {
        signal,
        headers: { Accept: "application/json", "x-goog-api-key": apiKey },
      },
    );
    if (!response.ok) throw new Error(await errorMessage(response));
    const body = (await response.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const models = (body.models ?? [])
      .filter((model) =>
        (model.supportedGenerationMethods ?? []).includes("generateContent"),
      )
      .map((model) => (model.name ?? "").replace(/^models\//, ""))
      .filter(Boolean);
    return preferredModelSort(provider, models).slice(0, 40);
  }

  if (provider === "groq") {
    const response = await fetch("https://api.groq.com/openai/v1/models", {
      signal,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
    });
    if (!response.ok) throw new Error(await errorMessage(response));
    const body = (await response.json()) as {
      data?: Array<{ id?: string; active?: boolean }>;
    };
    const models = (body.data ?? [])
      .filter((model) => model.active !== false)
      .map((model) => model.id ?? "")
      .filter(Boolean)
      .filter((id) => !/whisper|tts|guard|embed|orpheus|playai/i.test(id));
    return preferredModelSort(provider, models).slice(0, 40);
  }

  const response = await fetch("https://api.x.ai/v1/models", {
    signal,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
  });
  if (!response.ok) throw new Error(await errorMessage(response));
  const body = (await response.json()) as {
    data?: Array<{ id?: string }>;
    models?: Array<{ id?: string; name?: string }>;
  };
  const models = [
    ...(body.data ?? []).map((model) => model.id ?? ""),
    ...(body.models ?? []).map((model) => model.id ?? model.name ?? ""),
  ].filter(Boolean);
  return preferredModelSort(provider, models).slice(0, 40);
}

export async function testProviderKey(
  provider: ProviderId,
  apiKey?: string,
  model?: string,
): Promise<{
  ok: boolean;
  provider: ProviderId;
  model: string;
  models: string[];
  error?: string;
}> {
  let key = (apiKey ?? "").trim();
  let resolvedModel = (model ?? "").trim();
  if (!key) {
    const resolved = await resolveProviderKey(provider);
    if (!resolved) {
      return {
        ok: false,
        provider,
        model: resolvedModel || defaultModel(provider),
        models: [],
        error: "No API key saved for this provider.",
      };
    }
    key = resolved.apiKey;
    resolvedModel = resolvedModel || resolved.model;
  }
  try {
    const models = await listModels(provider, key);
    return {
      ok: true,
      provider,
      model: resolvedModel || models[0] || defaultModel(provider),
      models,
    };
  } catch (error) {
    return {
      ok: false,
      provider,
      model: resolvedModel || defaultModel(provider),
      models: [],
      error: (error as Error).message,
    };
  }
}
