import { resolveProviderKey } from "@/lib/settings-store";
import { CODE_SNAPSHOT } from "@/lib/admin-assistant/code-snapshot.generated";
import {
  COMPACT_AT_TOKENS,
  CONTEXT_WINDOW_TOKENS,
  MAX_ACTIONS_PER_ROUND,
  MAX_ATTACHMENTS,
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_CHARS,
  MAX_OBSERVATION_CHARS,
  MAX_TOOL_ROUNDS,
  type AssistantContextSnapshot,
} from "@/lib/admin-assistant/types";
import { TOOL_SPECS, runTool } from "@/lib/admin-assistant/tools";
import { PROVIDER_DEFAULTS, resolveChatBudget } from "@/lib/admin-assistant/providers";
import { providerBudgetSummaries } from "@/lib/admin-assistant/budgets";
import { AssistantTurnError, runAssistantTurn } from "@/lib/admin-assistant/orchestrator";
import { skillStats } from "@/lib/admin-assistant/skills";
import { webSearchStatus } from "@/lib/admin-assistant/web";
import { chatStoreStatus, type ChatStoreStatus } from "@/lib/admin-assistant/chats";
import { kohinoorHealth, type KohinoorHealth } from "@/lib/admin-assistant/kohinoor";
import { ytdlpHealth, type YtdlpHealth } from "@/lib/admin-assistant/ytdlp";
import { countPendingProposals, proposalsPersistent } from "@/lib/admin-assistant/proposals";
import { validateAttachments } from "@/lib/admin-assistant/vision-rules";
import { compactHistory } from "@/lib/admin-assistant/compact";
import { historyTokens } from "@/lib/admin-assistant/compact-rules";
import {
  errorJson,
  json,
  normalizeHistory,
  rateLimited,
  readJsonBody,
  requireAdmin,
} from "@/lib/admin-assistant/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function buildContext(): Promise<AssistantContextSnapshot> {
  const [groq, gemini, chats, qwen, ytdlp, persistent, pending, dbOutcome] = await Promise.all([
    resolveProviderKey("groq").catch(() => null),
    resolveProviderKey("gemini").catch(() => null),
    chatStoreStatus().catch(
      (): ChatStoreStatus => ({
        available: false,
        mode: "local",
        reason: "Could not check GitHub chat storage.",
      }),
    ),
    kohinoorHealth().catch(
      (): KohinoorHealth => ({
        configured: Boolean(process.env.QWEN_IMAGE_URL || process.env.QWEN_BRIDGE_URL),
        online: false,
        error: "Qwen bridge health check failed.",
      }),
    ),
    ytdlpHealth().catch(
      (): YtdlpHealth => ({
        configured: Boolean(process.env.ASSISTANT_TOOL_RUNNER_URL),
        online: false,
        error: "yt-dlp runner health check failed.",
      }),
    ),
    proposalsPersistent().catch(() => false),
    countPendingProposals().catch(() => 0),
    runTool("db_overview", {}).catch(() => null),
  ]);

  const dbData = (dbOutcome?.data ?? {}) as {
    configured?: boolean;
    collections?: Array<{ name: string; count: number }>;
    error?: string;
  };
  const skills = skillStats();
  const web = webSearchStatus();
  const qwenConfigured = Boolean(process.env.QWEN_IMAGE_URL || process.env.QWEN_BRIDGE_URL);
  const qwenChatEnabled = qwenConfigured && process.env.QWEN_CHAT_ENABLED === "true";

  return {
    phase: 2,
    storage: {
      mongodb: Boolean(process.env.MONGODB_URI),
      github: Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_REPO),
      devFile: process.env.NODE_ENV !== "production",
      chats,
    },
    providers: {
      groq: {
        configured: Boolean(groq?.apiKey),
        model: groq?.model ?? process.env.GROQ_MODEL ?? PROVIDER_DEFAULTS.groq,
        source: groq ? groq.source : "none",
        visionModel:
          process.env.GROQ_VISION_MODEL || "meta-llama/llama-4-scout-17b-16e-instruct",
      },
      openrouter: {
        configured: Boolean(process.env.OPENROUTER_API_KEY),
        model: process.env.OPENROUTER_MODEL ?? PROVIDER_DEFAULTS.openrouter,
      },
      qwen: {
        configured: qwenConfigured,
        chatEnabled: qwenChatEnabled,
        model: process.env.QWEN_CHAT_MODEL ?? PROVIDER_DEFAULTS.qwen,
        note: qwenChatEnabled
          ? "Qwen chat is enabled through the bridge (/v1/chat/completions). Images need an authenticated Qwen session."
          : qwenConfigured
            ? "Qwen bridge is set, but chat is opt-in (set QWEN_CHAT_ENABLED=true). Image generation works when the Qwen session is authenticated."
            : "Qwen bridge URL is not configured; Qwen chat and Kohinoor image generation are unavailable.",
      },
      gemini: {
        configured: Boolean(gemini?.apiKey),
        model: gemini?.model ?? process.env.GEMINI_MODEL ?? PROVIDER_DEFAULTS.gemini,
        source: gemini ? gemini.source : "none",
      },
    },
    knowledge: {
      generatedAt: CODE_SNAPSHOT.generatedAt,
      files: CODE_SNAPSHOT.fileCount,
      bytes: CODE_SNAPSHOT.totalBytes,
      skipped: CODE_SNAPSHOT.skipped.length,
      skills: skills.total,
      skillsGeneratedAt: skills.generatedAt,
    },
    web,
    integrations: {
      qwen: {
        configured: qwen.configured,
        online: qwen.online,
        ...(qwen.qwenAuthenticated !== undefined
          ? { qwenAuthenticated: qwen.qwenAuthenticated }
          : {}),
        ...(qwen.supportsImage !== undefined ? { supportsImage: qwen.supportsImage } : {}),
        ...(qwen.model ? { model: qwen.model } : {}),
        ...(qwen.error ? { error: qwen.error } : {}),
      },
      ytdlp: {
        configured: ytdlp.configured,
        online: ytdlp.online,
        ...(ytdlp.downloadEnabled !== undefined
          ? { downloadEnabled: ytdlp.downloadEnabled }
          : {}),
        ...(ytdlp.ytdlpVersion ? { ytdlpVersion: ytdlp.ytdlpVersion } : {}),
        ...(ytdlp.error ? { error: ytdlp.error } : {}),
      },
      proposals: { persistent, pending },
    },
    tools: TOOL_SPECS.map((spec) => ({
      name: spec.name,
      class: spec.className,
      description: spec.description,
    })),
    database: {
      configured: Boolean(dbData.configured),
      ...(dbData.collections ? { collections: dbData.collections } : {}),
      ...(dbData.error ? { error: dbData.error } : {}),
    },
    limits: {
      maxRounds: MAX_TOOL_ROUNDS,
      maxActionsPerRound: MAX_ACTIONS_PER_ROUND,
      maxMessageChars: MAX_MESSAGE_CHARS,
      maxHistoryMessages: MAX_HISTORY_MESSAGES,
      maxObservationChars: MAX_OBSERVATION_CHARS,
      maxAttachments: MAX_ATTACHMENTS,
      compactAtTokens: COMPACT_AT_TOKENS,
      contextWindowTokens: CONTEXT_WINDOW_TOKENS,
      providerBudgets: providerBudgetSummaries(),
    },
  };
}

export async function GET(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  try {
    const context = await buildContext();
    return json({ context });
  } catch (error) {
    console.error("AdminAssistant context error:", (error as Error).message);
    return errorJson("context_failed", "Could not build the assistant context", 500);
  }
}

const MAX_BODY_BYTES = 9 * 1024 * 1024; // 2 compressed images + text
const DEFAULT_WEB_SEARCH = process.env.ASSISTANT_WEB_SEARCH_DEFAULT !== "false";

export async function POST(request: Request) {
  const denied = requireAdmin(request);
  if (denied) return denied;
  if (rateLimited("admin-turn", 20)) {
    return errorJson("rate_limited", "Too many assistant requests. Wait a minute and retry.", 429);
  }

  const parsedBody = await readJsonBody(request, MAX_BODY_BYTES);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.body;

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return errorJson("invalid_message", "Message is required", 400);
  if (message.length > MAX_MESSAGE_CHARS) {
    return errorJson(
      "invalid_message",
      `Message is longer than ${MAX_MESSAGE_CHARS} characters`,
      400,
    );
  }
  if (message === "/compact") {
    return errorJson("use_compact_route", "Use /api/admin/assistant/compact for /compact", 400);
  }

  const rawProvider = typeof body.provider === "string" ? body.provider.trim().toLowerCase() : "auto";
  const provider = ["auto", "groq", "openrouter", "qwen", "gemini"].includes(rawProvider)
    ? rawProvider
    : "auto";
  const chatId =
    typeof body.chatId === "string" && /^chat_[a-z0-9_]{6,40}$/.test(body.chatId)
      ? body.chatId
      : undefined;
  const allowWebSearch =
    typeof body.allowWebSearch === "boolean" ? body.allowWebSearch : DEFAULT_WEB_SEARCH;

  let attachments;
  try {
    attachments = validateAttachments(body.attachments);
  } catch (error) {
    return errorJson("invalid_attachment", (error as Error).message, 400);
  }

  const history = normalizeHistory(body.history);
  let summary = typeof body.summary === "string" ? body.summary.trim().slice(0, 6000) : "";
  let summaryCoveredCount =
    typeof body.summaryCoveredCount === "number" && Number.isFinite(body.summaryCoveredCount)
      ? Math.max(0, Math.min(history.length, Math.floor(body.summaryCoveredCount)))
      : 0;
  let compacted = false;
  let compactedDegraded = false;

  // Automatic rolling compaction before the provider loop when the verbatim
  // window grows past the active provider's budget (Groq stays small; large
  // context providers only compact near their own threshold).
  const budget = await resolveChatBudget(provider).catch(() => null);
  const compactAtTokens = budget?.compactAtTokens ?? COMPACT_AT_TOKENS;
  const compactAfterMessages = budget?.compactAfterMessages ?? 10;
  const compactKeepMessages = budget?.compactKeepMessages ?? 6;
  const sinceSummary = history.slice(summaryCoveredCount);
  const shouldCompact =
    sinceSummary.length > compactAfterMessages ||
    (sinceSummary.length > compactKeepMessages &&
      historyTokens(sinceSummary) > compactAtTokens);
  if (shouldCompact && sinceSummary.length > compactKeepMessages) {
    try {
      const compact = await compactHistory({
        history,
        ...(summary ? { previousSummary: summary } : {}),
        alreadyCovered: summaryCoveredCount,
        keepMessages: compactKeepMessages,
      });
      if (compact.compactedMessages > 0) {
        summary = compact.summary;
        summaryCoveredCount = compact.coveredCount;
        compacted = true;
        compactedDegraded = compact.degraded;
      }
    } catch {
      // Compaction is best-effort; the turn still runs with selectHistory.
    }
  }

  try {
    const result = await runAssistantTurn({
      history,
      message,
      provider,
      ...(chatId ? { chatId } : {}),
      allowWebSearch,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(summary ? { summary } : {}),
      ...(summaryCoveredCount ? { summaryCoveredCount } : {}),
      ...(budget ? { budget } : {}),
    });
    return json({
      ...result,
      context: {
        ...result.context,
        ...(compacted
          ? { compacted: true, compactedDegraded }
          : { compacted: false }),
      },
      ...(compacted ? { summary: { text: summary, coveredCount: summaryCoveredCount } } : {}),
    });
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
