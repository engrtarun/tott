// Per-provider context budgets for AdminAssistant.
//
// Pure module (no runtime imports) so `node --test` can load it directly.
// Groq Free is kept on its small 8K TPM budget; OpenRouter, Qwen and Gemini
// get a 1M-token window with compaction only near the model limit.

export type ChatProviderId = "groq" | "openrouter" | "qwen" | "gemini";

export type ProviderReadiness = Record<ChatProviderId, boolean>;

export type ContextBudget = {
  provider: ChatProviderId;
  label: string;
  /** Model context window in tokens. */
  contextWindowTokens: number;
  /** Estimated conversation tokens that trigger automatic compaction. */
  compactAtTokens: number;
  /** Compact once this many messages accumulated since the last summary. */
  compactAfterMessages: number;
  /** Newest messages kept verbatim after compaction. */
  compactKeepMessages: number;
  maxHistoryMessages: number;
  historyChars: number;
  maxObservationChars: number;
  toolContextChars: number;
  toolMessageChars: number;
  summaryChars: number;
};

export const CHAT_PROVIDER_ORDER: ChatProviderId[] = ["groq", "openrouter", "qwen", "gemini"];

export const PROVIDER_LABELS: Record<ChatProviderId, string> = {
  groq: "Groq",
  openrouter: "OpenRouter",
  qwen: "Qwen",
  gemini: "Gemini",
};

const GROQ_BUDGET: ContextBudget = {
  provider: "groq",
  label: "Groq",
  contextWindowTokens: 8_000,
  compactAtTokens: 3_500,
  compactAfterMessages: 10,
  compactKeepMessages: 6,
  maxHistoryMessages: 12,
  historyChars: 3_200,
  maxObservationChars: 3_000,
  toolContextChars: 4_000,
  toolMessageChars: 3_000,
  summaryChars: 2_000,
};

function largeBudget(
  provider: "openrouter" | "qwen" | "gemini",
  label: string,
): ContextBudget {
  return {
    provider,
    label,
    contextWindowTokens: 1_000_000,
    compactAtTokens: 800_000,
    compactAfterMessages: 120,
    compactKeepMessages: 20,
    maxHistoryMessages: 200,
    historyChars: 2_800_000,
    maxObservationChars: 24_000,
    toolContextChars: 48_000,
    toolMessageChars: 16_000,
    summaryChars: 6_000,
  };
}

export const PROVIDER_BUDGETS: Record<ChatProviderId, ContextBudget> = {
  groq: GROQ_BUDGET,
  openrouter: largeBudget("openrouter", PROVIDER_LABELS.openrouter),
  qwen: largeBudget("qwen", PROVIDER_LABELS.qwen),
  gemini: largeBudget("gemini", PROVIDER_LABELS.gemini),
};

export function isChatProviderId(value: string): value is ChatProviderId {
  return (CHAT_PROVIDER_ORDER as string[]).includes(value);
}

export function budgetForProvider(provider: string | undefined): ContextBudget {
  const name = (provider ?? "").trim().toLowerCase();
  return isChatProviderId(name) ? PROVIDER_BUDGETS[name] : PROVIDER_BUDGETS.groq;
}

/**
 * Budget profile to use for a turn: an explicit provider pins its own budget;
 * "auto" uses the first ready provider in chain order (matching providers.ts).
 */
export function resolveBudgetProvider(
  requested: string | undefined,
  readiness: ProviderReadiness,
): ChatProviderId {
  const name = (requested ?? "auto").trim().toLowerCase();
  if (isChatProviderId(name)) return name;
  for (const provider of CHAT_PROVIDER_ORDER) {
    if (readiness[provider]) return provider;
  }
  return "groq";
}

export type ProviderBudgetSummary = {
  contextWindowTokens: number;
  compactAtTokens: number;
  maxHistoryMessages: number;
  maxObservationChars: number;
};

export function providerBudgetSummaries(): Record<ChatProviderId, ProviderBudgetSummary> {
  const pick = (budget: ContextBudget): ProviderBudgetSummary => ({
    contextWindowTokens: budget.contextWindowTokens,
    compactAtTokens: budget.compactAtTokens,
    maxHistoryMessages: budget.maxHistoryMessages,
    maxObservationChars: budget.maxObservationChars,
  });
  return {
    groq: pick(PROVIDER_BUDGETS.groq),
    openrouter: pick(PROVIDER_BUDGETS.openrouter),
    qwen: pick(PROVIDER_BUDGETS.qwen),
    gemini: pick(PROVIDER_BUDGETS.gemini),
  };
}
