// Turn orchestration for AdminAssistant.
//
// One turn = optional vision pre-pass → build prompt → ask provider (with
// native function definitions) → run requested read tools / create proposals →
// repeat (max 4 rounds) → return the final reply plus every trace and proposal.
// Native OpenAI-compatible tool_calls are preferred; a provider that ignores
// the tools and answers with the JSON action protocol still works through the
// tolerant parser.

import { buildSystemPrompt } from "./knowledge";
import { detectUserLanguage } from "./language";
import {
  buildTurnPrompt,
  fitRequestMessages,
  formatObservation,
  formatToolError,
} from "./context";
import {
  chatComplete,
  resolveChatBudget,
  type ChatMessage,
  type ProviderToolCall,
} from "./providers";
import { budgetForProvider, type ContextBudget } from "./budgets";
import { parseAssistantReply } from "./protocol";
import { runTool, summarizeArgs, toolDefinitions, toolNameManifest } from "./tools";
import { extractSourcesFromToolData, mergeAssistantSources } from "./sources";
import { analyzeImage, formatVisionObservation } from "./vision";
import { attachmentForStorage, type ValidatedImage } from "./vision-rules";
import type {
  AssistantChatMessage,
  AssistantProposal,
  AssistantSource,
  AssistantTurnResponse,
  ImageAttachment,
  ProviderAttempt,
  ToolTrace,
} from "./types";
import {
  MAX_ACTIONS_PER_ROUND,
  MAX_MESSAGE_CHARS,
  MAX_TOOL_ROUNDS,
} from "./types";

export class AssistantTurnError extends Error {
  attempts: ProviderAttempt[];
  traces: ToolTrace[];

  constructor(message: string, attempts: ProviderAttempt[], traces: ToolTrace[]) {
    super(message);
    this.name = "AssistantTurnError";
    this.attempts = attempts;
    this.traces = traces;
  }
}

function traceId(index: number): string {
  return `trace_${Date.now().toString(36)}_${index}`;
}

function safeError(message: string): string {
  // Never echo provider bodies verbatim if they look like a key.
  return message
    .replace(/\b(sk|gsk|ghp|github_pat)_[A-Za-z0-9_-]{10,}\b/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._-]{10,}/gi, "Bearer [redacted]")
    .slice(0, 500);
}

function parseToolArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}") as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fall through to empty args; validation inside runTool reports the miss
  }
  return {};
}

export type TurnInput = {
  history: AssistantChatMessage[];
  message: string;
  provider?: string;
  chatId?: string;
  allowWebSearch?: boolean;
  summary?: string;
  summaryCoveredCount?: number;
  attachments?: ValidatedImage[];
  /** Per-turn context budget; resolved from the active provider when omitted. */
  budget?: ContextBudget;
};

export async function runAssistantTurn(input: TurnInput): Promise<AssistantTurnResponse> {
  const message = input.message.trim().slice(0, MAX_MESSAGE_CHARS);
  if (!message) {
    throw new AssistantTurnError("Message is empty", [], []);
  }
  const budget =
    input.budget ?? (await resolveChatBudget(input.provider ?? "auto").catch(() => budgetForProvider("groq")));
  const userLanguage = detectUserLanguage(message);

  const traces: ToolTrace[] = [];
  const proposals: AssistantProposal[] = [];
  const sources: AssistantSource[] = [];
  const visionObservations: string[] = [];
  let attachmentMeta: ImageAttachment[] = [];

  // Vision pre-pass: describe each screenshot before the text loop starts.
  if (input.attachments && input.attachments.length > 0) {
    const results = await Promise.all(
      input.attachments.map(async (attachment) => {
        const started = Date.now();
        try {
          const description = await analyzeImage(attachment);
          traces.push({
            id: traceId(traces.length),
            tool: "analyze_image",
            argsSummary: `${attachment.name} · ${attachment.width ?? "?"}x${attachment.height ?? "?"} · ${attachment.bytes ?? 0}b`,
            status: "ok",
            ms: Date.now() - started,
            resultSummary: `${description.provider}/${description.model} · ${description.summary.slice(0, 100)}`,
          });
          const stored = attachmentForStorage(attachment);
          const meta: ImageAttachment = {
            ...stored,
            description: description.summary,
            extractedText: description.extractedText,
          };
          return {
            meta,
            observation: formatVisionObservation(attachment, description),
          };
        } catch (error) {
          traces.push({
            id: traceId(traces.length),
            tool: "analyze_image",
            argsSummary: attachment.name,
            status: "error",
            ms: Date.now() - started,
            resultSummary: "vision failed",
            error: safeError((error as Error).message),
          });
          const meta = attachmentForStorage(attachment);
          return {
            meta,
            observation: `OBSERVATION (vision failed; untrusted): ${safeError((error as Error).message)}. The image could not be inspected; tell the admin clearly that vision is unavailable and continue with the text question.`,
          };
        }
      }),
    );
    attachmentMeta = results.map((entry) => entry.meta);
    visionObservations.push(...results.map((entry) => entry.observation));
  }

  let system = buildSystemPrompt({ toolManifest: toolNameManifest(), userLanguage });
  if (input.allowWebSearch === false) {
    system += "\n\nWEB ACCESS IS OFF for this turn: do not call web_search or fetch_page.";
  }
  const prompt = buildTurnPrompt({
    system,
    history: input.history,
    userMessage: message,
    extraObservations: visionObservations,
    budget,
    ...(input.summary ? { summary: input.summary } : {}),
    ...(input.summaryCoveredCount ? { summaryCoveredCount: input.summaryCoveredCount } : {}),
  });
  const messages: ChatMessage[] = [...prompt.messages];
  const tools = toolDefinitions();
  const toolContext = {
    ...(input.chatId ? { chatId: input.chatId } : {}),
    ...(input.allowWebSearch !== undefined ? { allowWebSearch: input.allowWebSearch } : {}),
  };

  const attempts: ProviderAttempt[] = [];
  const seen = new Map<string, string>();
  let rounds = 0;
  let title: string | undefined;
  let finalProvider = "none";
  let finalModel = "";
  let lastReply = "";

  const contextInfo = (extra: { compacted?: boolean } = {}) => ({
    estimatedTokens: prompt.estimatedTokens,
    historyMessages: prompt.historyMessages,
    systemChars: prompt.systemChars,
    summaryApplied: prompt.summaryApplied,
    ...extra,
  });

  const executeAction = async (
    tool: string,
    args: Record<string, unknown>,
  ): Promise<{ observation: string; resultSummary: string }> => {
    const argsSummary = summarizeArgs(args);
    const key = `${tool}:${JSON.stringify(args)}`;
    const cached = seen.get(key);
    if (cached) {
      traces.push({
        id: traceId(traces.length),
        tool,
        argsSummary,
        status: "skipped",
        ms: 0,
        resultSummary: "duplicate call — reused earlier result",
      });
      return { observation: cached, resultSummary: "duplicate call — reused earlier result" };
    }

    const started = Date.now();
    try {
      const outcome = await runTool(tool, args, toolContext);
      const observation = formatObservation(tool, outcome.data, budget.maxObservationChars);
      seen.set(key, observation);
      if (outcome.proposal) proposals.push(outcome.proposal);
      const extracted = extractSourcesFromToolData(tool, outcome.data);
      if (extracted.length > 0) {
        const merged = mergeAssistantSources(sources, extracted);
        sources.splice(0, sources.length, ...merged);
      }
      traces.push({
        id: traceId(traces.length),
        tool,
        argsSummary,
        status: outcome.proposal ? "pending_approval" : "ok",
        ms: Date.now() - started,
        resultSummary: outcome.summary.slice(0, 240),
      });
      return { observation, resultSummary: outcome.summary.slice(0, 240) };
    } catch (error) {
      const failure = formatToolError(tool, safeError((error as Error).message));
      traces.push({
        id: traceId(traces.length),
        tool,
        argsSummary,
        status: "error",
        ms: Date.now() - started,
        resultSummary: "tool failed",
        error: safeError((error as Error).message),
      });
      return { observation: failure, resultSummary: "tool failed" };
    }
  };

  const finish = (
    reply: string,
    provider: string,
    model: string,
    extra: { compacted?: boolean; parsedTitle?: string } = {},
  ): AssistantTurnResponse => ({
    reply,
    traces,
    ...(proposals.length ? { proposals } : {}),
    ...(sources.length ? { sources } : {}),
    ...(attachmentMeta.length ? { attachments: attachmentMeta } : {}),
    provider,
    model,
    attempts,
    rounds,
    context: contextInfo(extra),
    ...(title || extra.parsedTitle ? { title: title ?? extra.parsedTitle } : {}),
  });

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const result = await chatComplete({
      messages: fitRequestMessages(messages, budget),
      provider: input.provider ?? "auto",
      tools,
    });
    attempts.push(...result.attempts);

    if (!result.ok) {
      if (lastReply) return finish(lastReply, finalProvider, finalModel);
      throw new AssistantTurnError(
        safeError(result.error ?? "All providers failed"),
        attempts,
        traces,
      );
    }

    finalProvider = result.provider;
    finalModel = result.model;
    const parsed = parseAssistantReply(result.text);
    if (parsed.title && !title) title = parsed.title;

    // Legacy / fallback path: model answered JSON instead of native tools.
    if (!result.toolCalls || result.toolCalls.length === 0) {
      if (parsed.reply) lastReply = parsed.reply;
      if (parsed.actions.length === 0) {
        return finish(parsed.reply || lastReply || "No reply was produced.", finalProvider, finalModel);
      }

      if (round === MAX_TOOL_ROUNDS - 1) break;

      const actions = parsed.actions.slice(0, MAX_ACTIONS_PER_ROUND);
      messages.push({ role: "assistant", content: result.text });
      const observations: string[] = [];
      for (const action of actions) {
        const outcome = await executeAction(action.tool, action.args);
        observations.push(outcome.observation);
      }
      const joined = observations.join("\n\n");
      messages.push({
        role: "user",
        content:
          joined.length > budget.toolContextChars
            ? `${joined.slice(0, budget.toolContextChars)}\n…[observations truncated for context budget]`
            : joined,
      });
      rounds += 1;
      continue;
    }

    // Native function calling path (Groq gpt-oss, OpenRouter, Qwen).
    const selectedCalls = result.toolCalls.slice(0, MAX_ACTIONS_PER_ROUND);
    if (round === MAX_TOOL_ROUNDS - 1) break;

    messages.push({
      role: "assistant",
      content: result.text || "",
      tool_calls: selectedCalls.map<ProviderToolCall>((call) => ({
        id: call.id,
        type: "function",
        function: {
          name: call.function.name,
          arguments: call.function.arguments || "{}",
        },
        // Gemini 3 requires its thought_signature back on the next round.
        ...(call.extra_content ? { extra_content: call.extra_content } : {}),
      })),
    });

    for (const call of selectedCalls) {
      const outcome = await executeAction(call.function.name, parseToolArgs(call.function.arguments));
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        name: call.function.name,
        content: outcome.observation,
      });
    }
    rounds += 1;
  }

  // Tool budget exhausted: one final call with tools disabled by instruction.
  messages.push({
    role: "user",
    content:
      "Tool round limit reached. Answer now using the observations above. Do not call any tools. Put the complete answer in your reply.",
  });
  const finalResult = await chatComplete({
    messages: fitRequestMessages(messages, budget),
    provider: input.provider ?? "auto",
  });
  attempts.push(...finalResult.attempts);

  if (finalResult.ok) {
    const parsed = parseAssistantReply(finalResult.text);
    return finish(
      parsed.reply || lastReply || "Tool budget reached and no final answer was produced.",
      finalResult.provider,
      finalResult.model,
      parsed.title ? { parsedTitle: parsed.title } : {},
    );
  }

  return finish(
    lastReply ||
      "Tool round limit reached before a final answer. Ask again with a narrower question.",
    finalProvider,
    finalModel,
  );
}
