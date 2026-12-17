// Turn orchestration for AdminAssistant.
//
// One turn = build prompt → ask provider (with native function definitions) →
// run requested read tools → repeat (max 4 rounds) → return the final reply
// plus every trace. Native OpenAI-compatible tool_calls are preferred; a
// provider that ignores the tools and answers with the JSON action protocol
// still works through the tolerant parser.

import { buildSystemPrompt } from "./knowledge";
import { buildTurnPrompt, formatObservation, formatToolError } from "./context";
import { chatComplete, type ChatMessage, type ProviderToolCall } from "./providers";
import { parseAssistantReply } from "./protocol";
import { runTool, summarizeArgs, toolDefinitions, toolManifest } from "./tools";
import type {
  AssistantChatMessage,
  AssistantTurnResponse,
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
};

export async function runAssistantTurn(input: TurnInput): Promise<AssistantTurnResponse> {
  const message = input.message.trim().slice(0, MAX_MESSAGE_CHARS);
  if (!message) {
    throw new AssistantTurnError("Message is empty", [], []);
  }

  const system = buildSystemPrompt({ toolManifest: toolManifest() });
  const prompt = buildTurnPrompt({ system, history: input.history, userMessage: message });
  const messages: ChatMessage[] = [...prompt.messages];
  const tools = toolDefinitions();

  const traces: ToolTrace[] = [];
  const attempts: ProviderAttempt[] = [];
  const seen = new Map<string, string>();
  let rounds = 0;
  let title: string | undefined;
  let finalProvider = "none";
  let finalModel = "";
  let lastReply = "";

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
      const outcome = await runTool(tool, args);
      const observation = formatObservation(tool, outcome.data);
      seen.set(key, observation);
      traces.push({
        id: traceId(traces.length),
        tool,
        argsSummary,
        status: "ok",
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

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const result = await chatComplete({
      messages,
      provider: input.provider ?? "auto",
      tools,
    });
    attempts.push(...result.attempts);

    if (!result.ok) {
      if (lastReply) {
        return {
          reply: lastReply,
          traces,
          provider: finalProvider,
          model: finalModel,
          attempts,
          rounds,
          context: {
            estimatedTokens: prompt.estimatedTokens,
            historyMessages: prompt.historyMessages,
            systemChars: prompt.systemChars,
          },
          ...(title ? { title } : {}),
        };
      }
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
        return {
          reply: parsed.reply || lastReply || "No reply was produced.",
          traces,
          provider: finalProvider,
          model: finalModel,
          attempts,
          rounds,
          context: {
            estimatedTokens: prompt.estimatedTokens,
            historyMessages: prompt.historyMessages,
            systemChars: prompt.systemChars,
          },
          ...(title ? { title } : {}),
        };
      }

      if (round === MAX_TOOL_ROUNDS - 1) break;

      const actions = parsed.actions.slice(0, MAX_ACTIONS_PER_ROUND);
      messages.push({ role: "assistant", content: result.text });
      const observations: string[] = [];
      for (const action of actions) {
        const outcome = await executeAction(action.tool, action.args);
        observations.push(outcome.observation);
      }
      messages.push({ role: "user", content: observations.join("\n\n") });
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
  const finalResult = await chatComplete({ messages, provider: input.provider ?? "auto" });
  attempts.push(...finalResult.attempts);

  if (finalResult.ok) {
    const parsed = parseAssistantReply(finalResult.text);
    return {
      reply: parsed.reply || lastReply || "Tool budget reached and no final answer was produced.",
      traces,
      provider: finalResult.provider,
      model: finalResult.model,
      attempts,
      rounds,
      context: {
        estimatedTokens: prompt.estimatedTokens,
        historyMessages: prompt.historyMessages,
        systemChars: prompt.systemChars,
      },
      ...(title ? { title } : parsed.title ? { title: parsed.title } : {}),
    };
  }

  return {
    reply:
      lastReply ||
      "Tool round limit reached before a final answer. Ask again with a narrower question.",
    traces,
    provider: finalProvider,
    model: finalModel,
    attempts,
    rounds,
    context: {
      estimatedTokens: prompt.estimatedTokens,
      historyMessages: prompt.historyMessages,
      systemChars: prompt.systemChars,
    },
    ...(title ? { title } : {}),
  };
}
