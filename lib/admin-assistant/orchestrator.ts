// Turn orchestration for AdminAssistant.
//
// One turn = build prompt → ask provider → run requested read tools → repeat
// (max 4 rounds) → return the final reply plus every trace. The model never
// receives a mutation tool in this phase, so there is nothing to approve.

import { buildSystemPrompt } from "./knowledge";
import { buildTurnPrompt, formatObservation, formatToolError } from "./context";
import { chatComplete, type ChatMessage } from "./providers";
import { parseAssistantReply } from "./protocol";
import { runTool, summarizeArgs, toolManifest } from "./tools";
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

  const traces: ToolTrace[] = [];
  const attempts: ProviderAttempt[] = [];
  const seen = new Map<string, string>();
  let rounds = 0;
  let title: string | undefined;
  let finalProvider = "none";
  let finalModel = "";
  let lastReply = "";

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const result = await chatComplete({
      messages,
      provider: input.provider ?? "auto",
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

    const actions = parsed.actions.slice(0, MAX_ACTIONS_PER_ROUND);
    const observations: string[] = [];
    messages.push({ role: "assistant", content: result.text });

    for (let index = 0; index < actions.length; index += 1) {
      const action = actions[index];
      const argsSummary = summarizeArgs(action.args);
      const key = `${action.tool}:${JSON.stringify(action.args)}`;
      const cached = seen.get(key);

      if (cached) {
        traces.push({
          id: traceId(traces.length),
          tool: action.tool,
          argsSummary,
          status: "skipped",
          ms: 0,
          resultSummary: "duplicate call — reused earlier result",
        });
        observations.push(cached);
        continue;
      }

      const started = Date.now();
      try {
        const outcome = await runTool(action.tool, action.args);
        const observation = formatObservation(action.tool, outcome.data);
        seen.set(key, observation);
        observations.push(observation);
        traces.push({
          id: traceId(traces.length),
          tool: action.tool,
          argsSummary,
          status: "ok",
          ms: Date.now() - started,
          resultSummary: outcome.summary.slice(0, 240),
        });
      } catch (error) {
        const failure = formatToolError(action.tool, safeError((error as Error).message));
        observations.push(failure);
        traces.push({
          id: traceId(traces.length),
          tool: action.tool,
          argsSummary,
          status: "error",
          ms: Date.now() - started,
          resultSummary: "tool failed",
          error: safeError((error as Error).message),
        });
      }
    }

    messages.push({ role: "user", content: observations.join("\n\n") });
    rounds += 1;
  }

  // Tool budget exhausted: one final call with tools disabled by instruction.
  messages.push({
    role: "user",
    content:
      "Tool round limit reached. Answer now using the observations above. Set actions to [] and put the complete answer in reply.",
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
