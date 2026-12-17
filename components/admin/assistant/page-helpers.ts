// Client-side helpers for the AdminAssistant page (no server imports).

import type {
  AssistantChat,
  AssistantChatMessage,
  AssistantProposal,
  ImageAttachment,
  ProviderAttempt,
} from "@/lib/admin-assistant/types";
import { attachmentsForSync } from "./client-image";

export const BRAND = "#ff9800";
export const CHATS_KEY = "tott_admin_assistant_chats_v1";
export const ACTIVE_KEY = "tott_admin_assistant_active_v1";
export const PROVIDER_KEY = "tott_admin_assistant_provider_v1";
export const WEB_KEY = "tott_admin_assistant_web_v1";
export const MAX_CHATS = 60;

export const ICON_BTN =
  "rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40";

export type ToastTone = "ok" | "info" | "error";
export type ToastItem = { id: number; text: string; tone: ToastTone };

export type LastTurnInfo = {
  estimatedTokens: number;
  historyMessages: number;
  systemChars: number;
  compacted?: boolean;
  summaryApplied?: boolean;
};

export const STARTERS: Array<{ label: string; prompt: string }> = [
  {
    label: "Architecture",
    prompt: "Poore project ka architecture samjhao — kya kya modules hain aur kaise connect hote hain?",
  },
  {
    label: "Database",
    prompt: "MongoDB me kaunsi collections hain, kitni movies hain, aur latest 5 movies dikhao.",
  },
  {
    label: "Link health",
    prompt: "Dead links ka health status batao — counts aur koi pending decisions.",
  },
  {
    label: "Trailer runs",
    prompt: "Trailer automation ke last runs kaisa raha — status aur summary batao.",
  },
  {
    label: "Integrations",
    prompt: "Qwen bridge, yt-dlp runner, web search aur GitHub chat storage ka status batao.",
  },
  {
    label: "Skills vault",
    prompt: "Skill vault me poster ya image se related kaunsi skills hain? search_skills se dhoondo.",
  },
];

export const STATUS_LABELS = [
  "Reading project context",
  "Planning tool calls",
  "Gathering evidence",
  "Writing the answer",
];

export const CHAT_ID_RE = /^chat_[a-z0-9_]{6,40}$/;

export function newId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "getRandomValues" in crypto
      ? Array.from(crypto.getRandomValues(new Uint8Array(4)))
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("")
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

export function deriveTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New chat";
  return cleaned.length > 48 ? `${cleaned.slice(0, 45).trim()}…` : cleaned;
}

export function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

export function decodeProviderAttempts(attempts?: ProviderAttempt[]): string[] {
  if (!attempts || attempts.length <= 1) return [];
  return attempts.map(
    (attempt) =>
      `${attempt.provider}/${attempt.model}: ${attempt.ok ? `ok ${attempt.ms}ms` : (attempt.errorClass ?? "failed")}`,
  );
}

function stripAttachmentData(attachments: ImageAttachment[]): ImageAttachment[] {
  return (attachmentsForSync(attachments) ?? []).map((attachment) => attachment);
}

function sanitizeMessage(raw: unknown): AssistantChatMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  if (item.role !== "user" && item.role !== "assistant") return null;
  if (typeof item.text !== "string") return null;
  const attachments = Array.isArray(item.attachments)
    ? stripAttachmentData(
        item.attachments.filter(
          (entry): entry is ImageAttachment =>
            Boolean(entry) &&
            typeof entry === "object" &&
            typeof (entry as Record<string, unknown>).id === "string" &&
            typeof (entry as Record<string, unknown>).name === "string",
        ),
      )
    : [];
  return {
    id: typeof item.id === "string" ? item.id : newId("msg"),
    role: item.role,
    text: item.text,
    at: typeof item.at === "string" ? item.at : new Date().toISOString(),
    ...(Array.isArray(item.traces) ? { traces: item.traces } : {}),
    ...(Array.isArray(item.proposals) ? { proposals: item.proposals as AssistantProposal[] } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(typeof item.provider === "string" ? { provider: item.provider } : {}),
    ...(typeof item.model === "string" ? { model: item.model } : {}),
    ...(Array.isArray(item.attempts) ? { attempts: item.attempts } : {}),
    ...(typeof item.error === "string" ? { error: item.error } : {}),
    ...(item.usage &&
    typeof item.usage === "object" &&
    typeof (item.usage as Record<string, unknown>).estimatedTokens === "number"
      ? { usage: { estimatedTokens: (item.usage as { estimatedTokens: number }).estimatedTokens } }
      : {}),
  };
}

export function sanitizeChats(raw: unknown): AssistantChat[] {
  if (!Array.isArray(raw)) return [];
  const chats: AssistantChat[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.id !== "string" || !CHAT_ID_RE.test(record.id)) continue;
    if (typeof record.title !== "string") continue;
    const messages: AssistantChatMessage[] = [];
    if (Array.isArray(record.messages)) {
      for (const message of record.messages) {
        const clean = sanitizeMessage(message);
        if (clean) messages.push(clean);
      }
    }
    chats.push({
      id: record.id,
      title: record.title,
      createdAt: typeof record.createdAt === "string" ? record.createdAt : new Date().toISOString(),
      updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
      messages: messages.slice(-200),
      ...(record.pinned === true ? { pinned: true } : {}),
      ...(record.archived === true ? { archived: true } : {}),
      ...(typeof record.summary === "string" && record.summary ? { summary: record.summary } : {}),
      ...(typeof record.summaryCoveredCount === "number" && Number.isFinite(record.summaryCoveredCount)
        ? { summaryCoveredCount: Math.max(0, Math.floor(record.summaryCoveredCount)) }
        : {}),
    });
    if (chats.length >= MAX_CHATS) break;
  }
  return chats;
}

export function loadInitialChats(): AssistantChat[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CHATS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { chats?: unknown };
    return sanitizeChats(parsed?.chats);
  } catch {
    return [];
  }
}

export function loadInitialActiveId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = localStorage.getItem(ACTIVE_KEY);
    return saved && CHAT_ID_RE.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function loadInitialProvider(): string {
  if (typeof window === "undefined") return "auto";
  try {
    const saved = localStorage.getItem(PROVIDER_KEY);
    return saved && ["auto", "groq", "openrouter", "qwen"].includes(saved) ? saved : "auto";
  } catch {
    return "auto";
  }
}

export function loadInitialWeb(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return localStorage.getItem(WEB_KEY) !== "0";
  } catch {
    return true;
  }
}

/** Strip browser-only image data URLs before a chat leaves the tab. */
export function chatForTransfer(chat: AssistantChat): AssistantChat {
  return {
    ...chat,
    messages: chat.messages.map((message) => {
      if (!message.attachments?.length) return message;
      const stripped = stripAttachmentData(message.attachments);
      if (stripped.length === 0) {
        const { attachments: _attachments, ...rest } = message;
        void _attachments;
        return rest;
      }
      return { ...message, attachments: stripped };
    }),
  };
}

export function chatToMarkdown(chat: AssistantChat): string {
  const lines: string[] = [];
  lines.push(`# ${chat.title}`, "");
  lines.push(`- Chat ID: \`${chat.id}\``);
  lines.push(`- Created: ${chat.createdAt}`);
  lines.push(`- Updated: ${chat.updatedAt}`);
  if (chat.pinned) lines.push("- Pinned: yes");
  if (chat.archived) lines.push("- Archived: yes");
  if (chat.summary) lines.push("", "## Rolling summary", "", chat.summary);
  lines.push("", "## Transcript");
  chat.messages.forEach((message) => {
    const who = message.role === "user" ? "Admin" : "Assistant";
    lines.push("", `### ${who} · ${message.at}`);
    if (message.provider || message.model) {
      lines.push(`*Provider: ${message.provider ?? "?"} / ${message.model ?? "?"}*`);
    }
    if (message.error) lines.push(`*Error: ${message.error}*`);
    message.attachments?.forEach((attachment) => {
      lines.push(
        `- Image: ${attachment.name}${attachment.description ? ` — ${attachment.description}` : ""}`,
      );
    });
    lines.push("", message.text);
    message.proposals?.forEach((proposal) => {
      lines.push(
        `- Proposal \`${proposal.id}\` (${proposal.tool}, ${proposal.risk} risk, ${proposal.status}): ${proposal.summary}`,
      );
    });
    if (message.traces?.length) {
      lines.push(
        `- Tools: ${message.traces.map((trace) => `${trace.tool} (${trace.status})`).join(", ")}`,
      );
    }
  });
  return `${lines.join("\n")}\n`;
}

export function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
