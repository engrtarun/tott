// Pure helpers for the conversation timeline (message minimap).

import type { AssistantChatMessage } from "./types.ts";

export type TimelineItem = {
  id: string;
  index: number;
  preview: string;
  fullText: string;
  at: string;
};

/**
 * The timeline indexes the admin's own prompts (the chat "chapters"): each
 * user message becomes one tick in the rail and one row in the jump list.
 */
export function buildTimelineItems(
  messages: Pick<AssistantChatMessage, "id" | "role" | "text" | "at" | "attachments">[],
): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const message of messages) {
    if (message.role !== "user") continue;
    const raw = (message.text ?? "").replace(/\s+/g, " ").trim();
    const attachmentCount = message.attachments?.length ?? 0;
    const attachments =
      attachmentCount > 0
        ? `[${attachmentCount} image${attachmentCount === 1 ? "" : "s"}]`
        : "";
    const fullText = raw || attachments;
    if (!fullText) continue;
    const combined = raw && attachments ? `${raw} ${attachments}` : fullText;
    const preview =
      combined.length > 78 ? `${combined.slice(0, 75).trimEnd()}…` : combined;
    items.push({
      id: message.id,
      index: items.length,
      preview,
      fullText: fullText.length > 600 ? `${fullText.slice(0, 597)}…` : fullText,
      at: message.at,
    });
  }
  return items;
}
