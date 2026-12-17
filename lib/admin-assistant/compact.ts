// Provider-backed rolling summarization for long AdminAssistant chats.

import { chatComplete } from "./providers";
import {
  buildSummaryPrompt,
  heuristicSummary,
  mergeSummary,
  splitForCompaction,
} from "./compact-rules";
import type { AssistantChatMessage } from "./types";

export type CompactResult = {
  summary: string;
  coveredCount: number;
  compactedMessages: number;
  degraded: boolean;
  provider?: string;
  model?: string;
  error?: string;
};

export async function compactHistory(input: {
  history: AssistantChatMessage[];
  previousSummary?: string;
  alreadyCovered?: number;
  keepMessages?: number;
}): Promise<CompactResult> {
  const { older, coveredCount } = splitForCompaction(
    input.history,
    input.keepMessages,
    input.alreadyCovered ?? 0,
  );
  if (older.length === 0) {
    return {
      summary: input.previousSummary ?? "",
      coveredCount: input.alreadyCovered ?? 0,
      compactedMessages: 0,
      degraded: false,
    };
  }

  try {
    const prompt = buildSummaryPrompt(input.previousSummary, older);
    const result = await chatComplete({
      messages: prompt,
      maxTokens: 900,
      temperature: 0.1,
      provider: "auto",
    });
    const text = result.ok ? result.text.trim().slice(0, 3000) : "";
    if (!text) {
      throw new Error(result.error || "Summary provider returned an empty reply");
    }
    return {
      summary: mergeSummary(input.previousSummary, text),
      coveredCount,
      compactedMessages: older.length,
      degraded: false,
      provider: result.provider,
      model: result.model,
    };
  } catch (error) {
    // Honest heuristic fallback: older turns still collapse, marked degraded.
    const fallback = heuristicSummary(older);
    return {
      summary: mergeSummary(input.previousSummary, fallback),
      coveredCount,
      compactedMessages: older.length,
      degraded: true,
      error: (error as Error).message.slice(0, 300),
    };
  }
}
