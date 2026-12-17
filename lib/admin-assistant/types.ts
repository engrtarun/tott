// Shared types for the admin-only AI assistant.
//
// Phase 1 is read-only: the assistant can inspect code, MongoDB, settings,
// health and activity, but it cannot mutate anything. Write proposals and
// background jobs arrive in a later phase, so the shapes here stay small and
// honest about what actually exists today.

export type AssistantRole = "user" | "assistant";

export type ToolTraceStatus = "ok" | "error" | "skipped";

export type ToolTrace = {
  id: string;
  tool: string;
  argsSummary: string;
  status: ToolTraceStatus;
  ms: number;
  resultSummary: string;
  error?: string;
};

export type ProviderAttempt = {
  provider: string;
  model: string;
  ok: boolean;
  ms: number;
  errorClass?: string;
};

export type AssistantChatMessage = {
  id: string;
  role: AssistantRole;
  text: string;
  at: string;
  traces?: ToolTrace[];
  provider?: string;
  model?: string;
  attempts?: ProviderAttempt[];
  error?: string;
};

export type AssistantChat = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: AssistantChatMessage[];
};

export type AssistantContextSnapshot = {
  phase: 1;
  storage: {
    mongodb: boolean;
    github: boolean;
    devFile: boolean;
  };
  providers: {
    groq: { configured: boolean; model: string; source: "admin" | "env" | "none" };
    openrouter: { configured: boolean; model: string };
    qwen: { configured: boolean; model: string; note: string };
  };
  knowledge: {
    generatedAt: string;
    files: number;
    bytes: number;
    skipped: number;
  };
  tools: Array<{ name: string; class: "read"; description: string }>;
  database: {
    configured: boolean;
    collections?: Array<{ name: string; count: number }>;
    error?: string;
  };
  limits: {
    maxRounds: number;
    maxActionsPerRound: number;
    maxMessageChars: number;
    maxHistoryMessages: number;
    maxObservationChars: number;
  };
};

export type AssistantTurnResponse = {
  reply: string;
  traces: ToolTrace[];
  provider: string;
  model: string;
  attempts: ProviderAttempt[];
  rounds: number;
  context: {
    estimatedTokens: number;
    historyMessages: number;
    systemChars: number;
  };
  title?: string;
};

export type AssistantErrorBody = {
  error: {
    code: string;
    message: string;
    details?: string;
  };
};

/** Maximum tool rounds inside one admin turn. */
export const MAX_TOOL_ROUNDS = 4;
/** Maximum actions the model may request in a single round. */
export const MAX_ACTIONS_PER_ROUND = 6;
/** Maximum characters accepted from the admin in one message. */
export const MAX_MESSAGE_CHARS = 4000;
/** Recent messages kept verbatim and sent back to the provider. */
export const MAX_HISTORY_MESSAGES = 12;
/** Tool observations are capped before they enter the prompt. */
export const MAX_OBSERVATION_CHARS = 7000;
