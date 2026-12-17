// Shared types for the admin-only AI assistant.
//
// Phase 2 keeps reads automatic and makes every mutation a proposal that only
// runs after the admin explicitly approves it. Nothing here stores API keys.

export type AssistantRole = "user" | "assistant";

export type ToolTraceStatus = "ok" | "error" | "skipped" | "pending_approval" | "running";

/** One web source attached to an assistant reply (search result or fetched page). */
export type AssistantSource = {
  title: string;
  url: string;
  domain: string;
  snippet?: string;
  /** Provider label or page origin (web_search, fetch_page, tavily, …). */
  source?: string;
  /** Publication date when the search provider exposes one. */
  date?: string;
  kind?: "search" | "page";
};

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

export type ImageAttachment = {
  id: string;
  kind: "image";
  name: string;
  mime: "image/jpeg" | "image/png" | "image/webp";
  width?: number;
  height?: number;
  bytes?: number;
  sha256?: string;
  /** Present only during the request / in browser memory; never sent to GitHub. */
  dataUrl?: string;
  description?: string;
  extractedText?: string;
};

export type ProposalRisk = "low" | "medium" | "high";
export type ProposalStatus = "pending" | "applied" | "rejected" | "failed" | "expired";

export type AssistantProposal = {
  id: string;
  chatId: string;
  tool: string;
  args: Record<string, unknown>;
  title: string;
  summary: string;
  risk: ProposalRisk;
  before?: unknown;
  after?: unknown;
  preview?: { kind: "diff" | "image" | "fields" | "job"; data?: unknown };
  status: ProposalStatus;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  appliedAt?: string;
  error?: string;
  result?: unknown;
};

export type AssistantChatMessage = {
  id: string;
  role: AssistantRole;
  text: string;
  at: string;
  traces?: ToolTrace[];
  proposals?: AssistantProposal[];
  attachments?: ImageAttachment[];
  sources?: AssistantSource[];
  provider?: string;
  model?: string;
  attempts?: ProviderAttempt[];
  error?: string;
  usage?: { estimatedTokens: number };
};

export type AssistantChat = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: AssistantChatMessage[];
  pinned?: boolean;
  archived?: boolean;
  /** Rolling summary of older turns (kept outside the verbatim window). */
  summary?: string;
  summaryCoveredCount?: number;
  tags?: string[];
  /** Optional sidebar project bucket ("Trailers", "Link Health", …). */
  project?: string;
};

export type AssistantChatMeta = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  pinned: boolean;
  archived: boolean;
  summaryPreview?: string;
  project?: string;
};

export type AssistantIntegrationStatus = {
  qwen: {
    configured: boolean;
    online: boolean;
    qwenAuthenticated?: boolean;
    supportsImage?: boolean;
    model?: string;
    error?: string;
  };
  ytdlp: {
    configured: boolean;
    online: boolean;
    downloadEnabled?: boolean;
    ytdlpVersion?: string;
    error?: string;
  };
  proposals: {
    persistent: boolean;
    pending: number;
  };
};

export type AssistantContextSnapshot = {
  phase: 2;
  storage: {
    mongodb: boolean;
    github: boolean;
    devFile: boolean;
    chats: {
      available: boolean;
      mode: "github" | "local";
      repo?: string;
      path?: string;
      branch?: string;
      reason?: string;
      publicWarning?: boolean;
    };
  };
  providers: {
    groq: { configured: boolean; model: string; source: "admin" | "env" | "none"; visionModel: string };
    openrouter: { configured: boolean; model: string };
    qwen: { configured: boolean; chatEnabled: boolean; model: string; note: string };
    gemini: { configured: boolean; model: string; source: "admin" | "env" | "none" };
  };
  knowledge: {
    generatedAt: string;
    files: number;
    bytes: number;
    skipped: number;
    skills: number;
    skillsGeneratedAt: string;
  };
  web: { provider: string; configured: boolean; keyed: boolean };
  integrations: AssistantIntegrationStatus;
  tools: Array<{ name: string; class: "read" | "proposal"; description: string }>;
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
    maxAttachments: number;
    compactAtTokens: number;
    contextWindowTokens: number;
    providerBudgets: Record<
      "groq" | "openrouter" | "qwen" | "gemini",
      {
        contextWindowTokens: number;
        compactAtTokens: number;
        maxHistoryMessages: number;
        maxObservationChars: number;
      }
    >;
  };
};

export type AssistantTurnResponse = {
  reply: string;
  traces: ToolTrace[];
  proposals?: AssistantProposal[];
  sources?: AssistantSource[];
  provider: string;
  model: string;
  attempts: ProviderAttempt[];
  rounds: number;
  context: {
    estimatedTokens: number;
    historyMessages: number;
    systemChars: number;
    compacted?: boolean;
    summaryApplied?: boolean;
  };
  title?: string;
  summary?: { text: string; coveredCount: number };
  attachments?: ImageAttachment[];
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
export const MAX_OBSERVATION_CHARS = 3000;
/** Images accepted per message. */
export const MAX_ATTACHMENTS = 2;
/** Image size cap accepted by the API (compressed client-side first). */
export const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
/** History token estimate that triggers automatic compaction (fits Groq Free 8K TPM). */
export const COMPACT_AT_TOKENS = 3500;
/** Default baseline context window (Groq Free); large providers use budgets.ts. */
export const CONTEXT_WINDOW_TOKENS = 8000;
/** Recent messages kept verbatim after compaction. */
export const COMPACT_KEEP_MESSAGES = 6;
