// Pure helpers for rolling-summary compaction (no runtime imports).

import { estimateTokens, selectHistory } from "./context.ts";
import type { AssistantChatMessage } from "./types.ts";

export const COMPACT_AT_TOKENS = 3500;
export const COMPACT_KEEP_MESSAGES = 6;

export function historyTokens(messages: AssistantChatMessage[]): number {
  return selectHistory(messages, messages.length, 10_000_000).estimatedTokens;
}

/**
 * Compact when the verbatim window is over the token threshold, or when more
 * than 10 messages have accumulated since the last summary.
 */
export function needsCompaction(input: {
  messages: AssistantChatMessage[];
  summaryCoveredCount?: number;
  compactAtTokens?: number;
}): boolean {
  const covered = Math.max(0, input.summaryCoveredCount ?? 0);
  const sinceSummary = input.messages.slice(covered);
  // Keep the newest 6 verbatim; only older messages are compactable.
  const compactable = sinceSummary.slice(0, Math.max(0, sinceSummary.length - COMPACT_KEEP_MESSAGES));
  if (compactable.length === 0) return false;
  const tokens = historyTokens(sinceSummary);
  return tokens > (input.compactAtTokens ?? COMPACT_AT_TOKENS);
}

export function splitForCompaction(
  messages: AssistantChatMessage[],
  keepMessages = COMPACT_KEEP_MESSAGES,
  alreadyCovered = 0,
): { older: AssistantChatMessage[]; recent: AssistantChatMessage[]; coveredCount: number } {
  const start = Math.max(0, Math.min(alreadyCovered, messages.length));
  const remaining = messages.slice(start);
  const keep = Math.max(0, Math.min(keepMessages, remaining.length));
  const older = remaining.slice(0, remaining.length - keep);
  const recent = remaining.slice(remaining.length - keep);
  return { older, recent, coveredCount: start + older.length };
}

/** Deterministic fallback when the summarizer provider is unavailable. */
export function heuristicSummary(messages: AssistantChatMessage[], maxChars = 3200): string {
  const lines: string[] = [];
  for (const message of messages) {
    const text = message.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const clipped = text.length > 220 ? `${text.slice(0, 217)}…` : text;
    lines.push(`- ${message.role === "user" ? "Admin" : "Assistant"}: ${clipped}`);
  }
  const body = lines.join("\n");
  if (body.length <= maxChars) return body;
  return `${body.slice(0, maxChars - 40).trim()}\n- …(earlier details truncated)`;
}

export function mergeSummary(previous: string | undefined, addition: string): string {
  const prev = (previous ?? "").trim();
  const next = addition.trim();
  if (!prev) return next;
  if (!next) return prev;
  return `${prev}\n${next}`.slice(0, 6000);
}

export function buildSummaryPrompt(
  previousSummary: string | undefined,
  older: AssistantChatMessage[],
): Array<{ role: "system" | "user"; content: string }> {
  const transcript = older
    .map((message) => {
      const text = message.text.replace(/\s+/g, " ").trim().slice(0, 1200);
      const tools = message.traces?.length
        ? ` [tools: ${message.traces.map((trace) => trace.tool).join(", ")}]`
        : "";
      const proposals = message.proposals?.length
        ? ` [proposals: ${message.proposals.map((proposal) => `${proposal.id}:${proposal.tool}:${proposal.status}`).join(", ")}]`
        : "";
      return `${message.role === "user" ? "ADMIN" : "ASSISTANT"}: ${text}${tools}${proposals}`;
    })
    .join("\n")
    .slice(0, 14_000);

  return [
    {
      role: "system",
      content: [
        "You maintain a dense rolling summary of an admin's conversation with the TOTT codebase assistant.",
        "Merge the previous summary with the older turns below.",
        "Preserve: verified facts with IDs/paths, decisions, pending proposal IDs, admin preferences (e.g. Hinglish), and open questions.",
        "Drop small talk and duplicated facts. Never include API keys, tokens, passwords or credentials.",
        "Return markdown bullets only, at most 550 words (~900 tokens). No preamble.",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        previousSummary ? `PREVIOUS SUMMARY:\n${previousSummary.slice(0, 4000)}` : "PREVIOUS SUMMARY: (none)",
        `OLDER TURNS:\n${transcript}`,
      ].join("\n\n"),
    },
  ];
}

export function estimateCompactedHistoryTokens(
  summary: string | undefined,
  recentMessages: AssistantChatMessage[],
): number {
  return estimateTokens(summary ?? "") + historyTokens(recentMessages);
}
