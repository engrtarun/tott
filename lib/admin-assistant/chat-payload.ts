// Validation/sanitization of chat payloads sent to GitHub storage.
//
// Pure (type-only imports) and mirrored by redaction inside chats.ts so a
// raw image data URL, diff body or secret never reaches the GitHub Contents
// API even if a caller skips a step.

import type {
  AssistantChat,
  AssistantChatMessage,
  AssistantProposal,
  ImageAttachment,
  ToolTrace,
} from "./types.ts";
import { normalizeAssistantSources } from "./sources.ts";

const CHAT_ID_RE = /^chat_[a-z0-9_]{6,40}$/;
const MIME_SET = new Set(["image/jpeg", "image/png", "image/webp"]);
const TRACE_STATUS = new Set(["ok", "error", "skipped", "pending_approval", "running"]);
const PROPOSAL_STATUS = new Set(["pending", "applied", "rejected", "failed", "expired"]);
const PROPOSAL_RISK = new Set(["low", "medium", "high"]);
const PREVIEW_KINDS = new Set(["diff", "image", "fields", "job"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function isoOr(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? fallback : new Date(time).toISOString();
}

export function isValidChatId(value: unknown): value is string {
  return typeof value === "string" && CHAT_ID_RE.test(value);
}

export function normalizeAttachmentsForStorage(raw: unknown): ImageAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: ImageAttachment[] = [];
  for (const entry of raw.slice(0, 4)) {
    if (!isRecord(entry)) continue;
    const mime = typeof entry.mime === "string" ? entry.mime.toLowerCase() : "";
    if (!MIME_SET.has(mime)) continue;
    const width = typeof entry.width === "number" && Number.isFinite(entry.width) ? Math.round(entry.width) : undefined;
    const height = typeof entry.height === "number" && Number.isFinite(entry.height) ? Math.round(entry.height) : undefined;
    const bytes = typeof entry.bytes === "number" && Number.isFinite(entry.bytes) ? Math.round(entry.bytes) : undefined;
    out.push({
      id: str(entry.id, 60) || `att_${out.length + 1}`,
      kind: "image",
      name: str(entry.name, 80) || `image-${out.length + 1}`,
      mime: mime as ImageAttachment["mime"],
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      ...(bytes ? { bytes } : {}),
      ...(typeof entry.sha256 === "string" && /^[a-f0-9]{64}$/i.test(entry.sha256)
        ? { sha256: entry.sha256.toLowerCase() }
        : {}),
      ...(typeof entry.description === "string" && entry.description
        ? { description: entry.description.slice(0, 4000) }
        : {}),
      ...(typeof entry.extractedText === "string" && entry.extractedText
        ? { extractedText: entry.extractedText.slice(0, 4000) }
        : {}),
    });
  }
  return out;
}

export function normalizeTraces(raw: unknown): ToolTrace[] {
  if (!Array.isArray(raw)) return [];
  const out: ToolTrace[] = [];
  for (const entry of raw.slice(0, 40)) {
    if (!isRecord(entry)) continue;
    const status = typeof entry.status === "string" && TRACE_STATUS.has(entry.status) ? entry.status : "ok";
    out.push({
      id: str(entry.id, 60) || `trace_${out.length}`,
      tool: str(entry.tool, 60) || "unknown",
      argsSummary: str(entry.argsSummary, 240),
      status: status as ToolTrace["status"],
      ms: typeof entry.ms === "number" && Number.isFinite(entry.ms) ? Math.max(0, Math.round(entry.ms)) : 0,
      resultSummary: str(entry.resultSummary, 240),
      ...(typeof entry.error === "string" && entry.error ? { error: entry.error.slice(0, 300) } : {}),
    });
  }
  return out;
}

export function normalizeProposalForStorage(raw: unknown): AssistantProposal | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id, 80);
  const tool = str(raw.tool, 60);
  if (!id || !tool) return null;
  const now = new Date().toISOString();

  const args: Record<string, unknown> = {};
  if (isRecord(raw.args)) {
    for (const [key, value] of Object.entries(raw.args).slice(0, 24)) {
      if (key === "newContent") continue; // bulky file body lives only in proposal store
      if (typeof value === "string") args[key] = value.slice(0, 4000);
      else if (Array.isArray(value)) args[key] = value.slice(0, 8);
      else if (typeof value === "number" || typeof value === "boolean" || value === null) args[key] = value;
      else if (isRecord(value)) args[key] = JSON.parse(JSON.stringify(value).slice(0, 2000)) as unknown;
    }
  }

  let preview: AssistantProposal["preview"];
  if (isRecord(raw.preview) && typeof raw.preview.kind === "string" && PREVIEW_KINDS.has(raw.preview.kind)) {
    const data = isRecord(raw.preview.data) ? raw.preview.data : undefined;
    if (raw.preview.kind === "diff" && data) {
      preview = {
        kind: "diff",
        data: {
          path: str(data.path, 200),
          diff: str(data.diff, 16_000),
          ...(typeof data.source === "string" ? { source: str(data.source, 40) } : {}),
        },
      };
    } else if (data) {
      const compact = JSON.stringify(data);
      preview = {
        kind: raw.preview.kind as NonNullable<AssistantProposal["preview"]>["kind"],
        data: compact.length <= 8000 ? data : undefined,
      };
    } else {
      preview = { kind: raw.preview.kind as NonNullable<AssistantProposal["preview"]>["kind"] };
    }
  }

  const status =
    typeof raw.status === "string" && PROPOSAL_STATUS.has(raw.status) ? raw.status : "pending";
  const risk =
    typeof raw.risk === "string" && PROPOSAL_RISK.has(raw.risk) ? raw.risk : "medium";

  return {
    id,
    chatId: str(raw.chatId, 60) || "chat_unknown",
    tool,
    args,
    title: str(raw.title, 160) || `Proposed ${tool}`,
    summary: str(raw.summary, 1200),
    risk: risk as AssistantProposal["risk"],
    ...(raw.before !== undefined ? { before: raw.before } : {}),
    ...(raw.after !== undefined ? { after: raw.after } : {}),
    ...(preview ? { preview } : {}),
    status: status as AssistantProposal["status"],
    createdAt: isoOr(raw.createdAt, now),
    updatedAt: isoOr(raw.updatedAt, isoOr(raw.createdAt, now)),
    expiresAt: isoOr(raw.expiresAt, new Date(Date.now() + 30 * 60_000).toISOString()),
    ...(typeof raw.appliedAt === "string" ? { appliedAt: isoOr(raw.appliedAt, now) } : {}),
    ...(typeof raw.error === "string" && raw.error ? { error: raw.error.slice(0, 500) } : {}),
    ...(raw.result !== undefined ? { result: raw.result } : {}),
  };
}

export function normalizeChatMessage(raw: unknown): AssistantChatMessage | null {
  if (!isRecord(raw)) return null;
  if (raw.role !== "user" && raw.role !== "assistant") return null;
  const text = typeof raw.text === "string" ? raw.text.slice(0, 24_000) : "";
  if (!text.trim()) return null;
  const attachments = normalizeAttachmentsForStorage(raw.attachments);
  const traces = normalizeTraces(raw.traces);
  const sources = normalizeAssistantSources(raw.sources);
  const proposals = Array.isArray(raw.proposals)
    ? raw.proposals.map(normalizeProposalForStorage).filter((entry): entry is AssistantProposal => Boolean(entry)).slice(0, 12)
    : [];
  const estimated =
    isRecord(raw.usage) && typeof raw.usage.estimatedTokens === "number" && Number.isFinite(raw.usage.estimatedTokens)
      ? Math.max(0, Math.round(raw.usage.estimatedTokens))
      : undefined;
  return {
    id: str(raw.id, 80) || `msg_${Date.now().toString(36)}`,
    role: raw.role,
    text,
    at: isoOr(raw.at, new Date().toISOString()),
    ...(traces.length ? { traces } : {}),
    ...(proposals.length ? { proposals } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(sources.length ? { sources } : {}),
    ...(typeof raw.provider === "string" && raw.provider ? { provider: str(raw.provider, 40) } : {}),
    ...(typeof raw.model === "string" && raw.model ? { model: str(raw.model, 120) } : {}),
    ...(typeof raw.error === "string" && raw.error ? { error: str(raw.error, 80) } : {}),
    ...(estimated !== undefined ? { usage: { estimatedTokens: estimated } } : {}),
  };
}

export function normalizeProjectName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  return cleaned || undefined;
}

export function normalizeChatForSave(raw: unknown): AssistantChat | null {
  if (!isRecord(raw)) return null;
  if (!isValidChatId(raw.id)) return null;
  const now = new Date().toISOString();
  const messages = Array.isArray(raw.messages)
    ? raw.messages.map(normalizeChatMessage).filter((entry): entry is AssistantChatMessage => Boolean(entry)).slice(-200)
    : [];
  const title = str(raw.title, 120).trim() || "New chat";
  const summary = typeof raw.summary === "string" ? raw.summary.slice(0, 6000) : undefined;
  const covered =
    typeof raw.summaryCoveredCount === "number" && Number.isFinite(raw.summaryCoveredCount)
      ? Math.max(0, Math.min(messages.length, Math.floor(raw.summaryCoveredCount)))
      : undefined;
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((tag): tag is string => typeof tag === "string").map((tag) => tag.trim().slice(0, 24)).filter(Boolean).slice(0, 12)
    : [];
  const project = normalizeProjectName(raw.project);
  return {
    id: raw.id,
    title,
    createdAt: isoOr(raw.createdAt, now),
    updatedAt: isoOr(raw.updatedAt, now),
    messages,
    ...(raw.pinned === true ? { pinned: true } : {}),
    ...(raw.archived === true ? { archived: true } : {}),
    ...(summary ? { summary } : {}),
    ...(covered !== undefined ? { summaryCoveredCount: covered } : {}),
    ...(tags.length ? { tags } : {}),
    ...(project ? { project } : {}),
  };
}
