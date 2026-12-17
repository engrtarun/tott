// GitHub-backed chat storage for AdminAssistant.
//
// Chats live in a separate folder (`admin-chats/` by default) so they never
// mix with runtime state. A separate repo can be configured with
// ADMIN_CHATS_REPO + ADMIN_CHATS_TOKEN; otherwise GITHUB_REPO + GITHUB_TOKEN.
// Public repositories are refused unless ADMIN_CHATS_ALLOW_PUBLIC=true.
//
// Layout:
//   admin-chats/<chatId>/meta.json   { id, title, createdAt, updatedAt, pinned, archived, summary, ... }
//   admin-chats/<chatId>/chat.json   { version: 1, messages: [...] }
//
// Writes are redacted, retried on sha conflicts, and use a "[Skip CI]" prefix.

import { redactSecrets } from "./protocol.ts";
import {
  normalizeAttachmentsForStorage,
  normalizeProjectName,
  normalizeProposalForStorage,
} from "./chat-payload.ts";
import { normalizeAssistantSources } from "./sources.ts";
import type { AssistantChat, AssistantChatMeta, AssistantChatMessage } from "./types.ts";

const GITHUB_API = "https://api.github.com";
const API_VERSION = "2022-11-28";
const CHAT_ID_RE = /^chat_[a-z0-9_]{6,40}$/;
const MAX_CHATS = 50;

export type ChatStoreStatus = {
  available: boolean;
  mode: "github" | "local";
  repo?: string;
  path?: string;
  branch?: string;
  reason?: string;
  publicWarning?: boolean;
};

type StoreConfig = {
  token: string;
  repo: string;
  branch?: string;
  path: string;
};

function storeConfig(): StoreConfig | null {
  const token = (process.env.ADMIN_CHATS_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "").trim();
  const repo = (process.env.ADMIN_CHATS_REPO || process.env.GITHUB_REPO || "").trim();
  if (!token || !repo || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) return null;
  const branch = (process.env.ADMIN_CHATS_BRANCH || process.env.GITHUB_BRANCH || "").trim() || undefined;
  const path = (process.env.ADMIN_CHATS_PATH || "admin-chats").trim().replace(/^\/+|\/+$/g, "") || "admin-chats";
  return { token, repo, branch, path };
}

function headers(token: string): Record<string, string> {
  return {
    "User-Agent": "tott-admin-assistant",
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": API_VERSION,
  };
}

function contentUrl(config: StoreConfig, relPath: string): string {
  const clean = `${config.path}/${relPath}`.replace(/\/+/g, "/").replace(/^\/+/, "");
  return `${GITHUB_API}/repos/${config.repo}/contents/${clean}`;
}

export function isValidChatId(id: string): boolean {
  return CHAT_ID_RE.test(id);
}

export function newChatId(): string {
  const random = Array.from({ length: 8 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
  return `chat_${Date.now().toString(36)}_${random}`;
}

/** Hide credentials and giant blobs before anything is committed to GitHub. */
export function redactForStorage(text: string): string {
  return redactSecrets(text)
    .replace(/mongodb(\+srv)?:\/\/[^\s"']+/gi, "mongodb://[redacted]")
    .replace(/\b(sk-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, "[redacted]")
    .replace(/\b([A-Z0-9_]+)\s*=\s*[^\s"'`]{8,}/g, "$1=[redacted]")
    .replace(/(Cookie|Set-Cookie):\s*[^\n]+/gi, "$1: [redacted]")
    .replace(/(?:data:image\/[a-z+]+;base64,)[A-Za-z0-9+/=]{200,}/gi, "[redacted image]")
    .slice(0, 200_000);
}

function redactSourceLabel(value: string): string {
  const cleaned = redactForStorage(value);
  return cleaned.replace(/\[redacted\]/g, "").trim() ? cleaned : "";
}

function redactSourceUrl(raw: string): string {
  try {
    const url = new URL(raw);
    let changed = false;
    if (url.username || url.password) {
      url.username = "";
      url.password = "";
      changed = true;
    }
    for (const key of Array.from(url.searchParams.keys())) {
      if (/token|secret|pass(word)?|auth|api[_-]?key|sig(nature)?|session/i.test(key)) {
        url.searchParams.set(key, "redacted");
        changed = true;
      }
    }
    return changed ? url.toString() : raw;
  } catch {
    return raw;
  }
}

function redactMessage(message: AssistantChatMessage): AssistantChatMessage {
  const sources = normalizeAssistantSources(message.sources).map((source) => ({
    ...source,
    title: redactSourceLabel(source.title) || source.domain,
    url: redactSourceUrl(source.url),
    domain: redactSourceLabel(source.domain) || source.domain,
    ...(source.snippet ? { snippet: redactForStorage(source.snippet) } : {}),
    ...(source.source ? { source: redactSourceLabel(source.source) || undefined } : {}),
  }));
  const attachments = message.attachments
    ? normalizeAttachmentsForStorage(message.attachments).map((attachment) => ({
        ...attachment,
        ...(attachment.description
          ? { description: redactForStorage(attachment.description) }
          : {}),
        ...(attachment.extractedText
          ? { extractedText: redactForStorage(attachment.extractedText) }
          : {}),
      }))
    : [];
  const proposals = message.proposals
    ? message.proposals
        .map(normalizeProposalForStorage)
        .filter((proposal): proposal is NonNullable<typeof proposal> => Boolean(proposal))
        .map((proposal) => ({
          ...proposal,
          title: redactForStorage(proposal.title),
          summary: redactForStorage(proposal.summary),
          ...(proposal.error ? { error: redactForStorage(proposal.error) } : {}),
          ...(proposal.preview?.kind === "diff" && proposal.preview.data
            ? {
                preview: {
                  kind: "diff" as const,
                  data: {
                    ...(proposal.preview.data as Record<string, unknown>),
                    diff: redactForStorage(
                      String((proposal.preview.data as Record<string, unknown>).diff ?? ""),
                    ).slice(0, 16_000),
                  },
                },
              }
            : {}),
        }))
    : [];
  return {
    ...message,
    text: redactForStorage(message.text),
    ...(message.error ? { error: redactForStorage(message.error) } : {}),
    ...(attachments.length ? { attachments } : { attachments: undefined }),
    ...(proposals.length ? { proposals } : { proposals: undefined }),
    ...(sources.length ? { sources } : { sources: undefined }),
    ...(message.traces
      ? {
          traces: message.traces.map((trace) => ({
            ...trace,
            argsSummary: redactForStorage(trace.argsSummary).slice(0, 240),
            resultSummary: redactForStorage(trace.resultSummary).slice(0, 240),
            ...(trace.error ? { error: redactForStorage(trace.error).slice(0, 300) } : {}),
          })),
        }
      : {}),
  };
}

type MetaRecord = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  pinned?: boolean;
  archived?: boolean;
  summary?: string;
  summaryCoveredCount?: number;
  tags?: string[];
  project?: string;
  messageCount?: number;
};

type ChatFile = {
  version: 1;
  messages: AssistantChatMessage[];
};

async function apiFetch(
  config: StoreConfig,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: { ...headers(config.token), ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
}

async function readFileJson<T>(config: StoreConfig, relPath: string): Promise<{ value: T; sha: string } | null> {
  const url = new URL(contentUrl(config, relPath));
  if (config.branch) url.searchParams.set("ref", config.branch);
  const response = await apiFetch(config, url.toString());
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub ${response.status}: ${(await response.text()).slice(0, 180)}`);
  const body = (await response.json()) as { sha: string; content?: string; encoding?: string };
  const value = Buffer.from((body.content ?? "").replace(/\n/g, ""), "base64").toString("utf8");
  try {
    return { value: JSON.parse(value) as T, sha: body.sha };
  } catch {
    throw new Error(`Stored file ${relPath} is not valid JSON`);
  }
}

async function putFileJson(
  config: StoreConfig,
  relPath: string,
  value: unknown,
  message: string,
): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await (async () => {
      const url = new URL(contentUrl(config, relPath));
      if (config.branch) url.searchParams.set("ref", config.branch);
      const response = await apiFetch(config, url.toString());
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`GitHub ${response.status}`);
      const body = (await response.json()) as { sha?: string };
      return body.sha ?? null;
    })();

    const response = await apiFetch(config, contentUrl(config, relPath), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `[Skip CI] ${message}`,
        content: Buffer.from(JSON.stringify(value, null, 2), "utf8").toString("base64"),
        ...(config.branch ? { branch: config.branch } : {}),
        ...(existing ? { sha: existing } : {}),
      }),
    });
    if (response.ok) return;
    if ((response.status === 409 || response.status === 422) && attempt < 2) continue;
    throw new Error(`GitHub write ${response.status}: ${(await response.text()).slice(0, 180)}`);
  }
}

async function deleteFile(config: StoreConfig, relPath: string, message: string): Promise<void> {
  const url = new URL(contentUrl(config, relPath));
  if (config.branch) url.searchParams.set("ref", config.branch);
  const response = await apiFetch(config, url.toString());
  if (response.status === 404) return;
  if (!response.ok) throw new Error(`GitHub ${response.status}`);
  const { sha } = (await response.json()) as { sha?: string };
  if (!sha) return;
  const del = await apiFetch(config, contentUrl(config, relPath), {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: `[Skip CI] ${message}`, sha, ...(config.branch ? { branch: config.branch } : {}) }),
  });
  if (!del.ok && del.status !== 404) {
    throw new Error(`GitHub delete ${del.status}: ${(await del.text()).slice(0, 180)}`);
  }
}

type RepoInfo = { private: boolean; archived?: boolean };
let repoInfoCache: { key: string; at: number; value: RepoInfo | "error"; error?: string } | null = null;

async function repoInfo(config: StoreConfig): Promise<RepoInfo | null> {
  const key = config.repo;
  if (repoInfoCache && repoInfoCache.key === key && Date.now() - repoInfoCache.at < 10 * 60_000) {
    return repoInfoCache.value === "error" ? null : repoInfoCache.value;
  }
  try {
    const response = await apiFetch(config, `${GITHUB_API}/repos/${config.repo}`);
    if (!response.ok) {
      repoInfoCache = { key, at: Date.now(), value: "error", error: `GitHub repo lookup ${response.status}` };
      return null;
    }
    const body = (await response.json()) as { private?: boolean; archived?: boolean };
    const value = { private: Boolean(body.private), archived: Boolean(body.archived) };
    repoInfoCache = { key, at: Date.now(), value };
    return value;
  } catch (error) {
    repoInfoCache = { key, at: Date.now(), value: "error", error: (error as Error).message };
    return null;
  }
}

export async function chatStoreStatus(): Promise<ChatStoreStatus> {
  const config = storeConfig();
  if (!config) {
    return { available: false, mode: "local", reason: "GITHUB_TOKEN / GITHUB_REPO not configured; chats stay in this browser." };
  }
  const info = await repoInfo(config);
  if (!info) {
    return { available: false, mode: "local", repo: config.repo, path: config.path, reason: "GitHub chat repo is unreachable or token lacks access." };
  }
  if (info.archived) {
    return { available: false, mode: "local", repo: config.repo, path: config.path, reason: "Chat repo is archived." };
  }
  if (!info.private && process.env.ADMIN_CHATS_ALLOW_PUBLIC !== "true") {
    return {
      available: false,
      mode: "local",
      repo: config.repo,
      path: config.path,
      reason: "Chat repo is PUBLIC. Set ADMIN_CHATS_ALLOW_PUBLIC=true or use a private repo.",
      publicWarning: true,
    };
  }
  return {
    available: true,
    mode: "github",
    repo: config.repo,
    path: config.path,
    branch: config.branch,
    ...(!info.private ? { publicWarning: true } : {}),
  };
}

async function requireConfig(): Promise<StoreConfig> {
  const config = storeConfig();
  if (!config) throw new Error("GitHub chat storage is not configured");
  return config;
}

function metaOf(chat: AssistantChat): MetaRecord {
  return {
    id: chat.id,
    title: chat.title.slice(0, 120),
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
    pinned: Boolean(chat.pinned),
    archived: Boolean(chat.archived),
    ...(chat.summary ? { summary: redactForStorage(chat.summary) } : {}),
    ...(chat.summaryCoveredCount ? { summaryCoveredCount: chat.summaryCoveredCount } : {}),
    ...(chat.tags?.length ? { tags: chat.tags.slice(0, 12) } : {}),
    ...(normalizeProjectName(chat.project) ? { project: normalizeProjectName(chat.project) } : {}),
    messageCount: chat.messages.length,
  };
}

function toMeta(record: MetaRecord): AssistantChatMeta {
  return {
    id: record.id,
    title: record.title || "New chat",
    createdAt: record.createdAt || new Date().toISOString(),
    updatedAt: record.updatedAt || record.createdAt || new Date().toISOString(),
    messageCount: record.messageCount ?? 0,
    pinned: Boolean(record.pinned),
    archived: Boolean(record.archived),
    ...(record.summary ? { summaryPreview: record.summary.slice(0, 160) } : {}),
    ...(record.project ? { project: record.project } : {}),
  };
}

export async function listChats(): Promise<AssistantChatMeta[]> {
  const config = await requireConfig();
  const url = new URL(contentUrl(config, "").replace(/\/$/, ""));
  if (config.branch) url.searchParams.set("ref", config.branch);
  const response = await apiFetch(config, url.toString());
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`GitHub list ${response.status}: ${(await response.text()).slice(0, 180)}`);
  const entries = (await response.json()) as Array<{ name?: string; type?: string }>;
  const ids = entries
    .filter((entry) => entry.type === "dir" && entry.name && isValidChatId(entry.name))
    .map((entry) => entry.name as string)
    .slice(0, MAX_CHATS);

  const metas: AssistantChatMeta[] = [];
  for (let offset = 0; offset < ids.length; offset += 4) {
    const batch = ids.slice(offset, offset + 4);
    const results = await Promise.allSettled(
      batch.map(async (id) => {
        const meta = await readFileJson<MetaRecord>(config, `${id}/meta.json`);
        return meta ? toMeta({ ...meta.value, id }) : null;
      }),
    );
    for (const result of results) {
      if (result.status === "fulfilled" && result.value) metas.push(result.value);
    }
  }
  return metas.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

export async function loadChat(id: string): Promise<AssistantChat | null> {
  if (!isValidChatId(id)) throw new Error("Invalid chat id");
  const config = await requireConfig();
  const [metaFile, chatFile] = await Promise.all([
    readFileJson<MetaRecord>(config, `${id}/meta.json`),
    readFileJson<ChatFile>(config, `${id}/chat.json`),
  ]);
  if (!metaFile && !chatFile) return null;
  const meta = metaFile?.value;
  const messages = Array.isArray(chatFile?.value?.messages) ? chatFile!.value.messages : [];
  const safe = messages.slice(-200).map(redactMessage);
  return {
    id,
    title: meta?.title || "New chat",
    createdAt: meta?.createdAt || new Date().toISOString(),
    updatedAt: meta?.updatedAt || meta?.createdAt || new Date().toISOString(),
    pinned: Boolean(meta?.pinned),
    archived: Boolean(meta?.archived),
    ...(meta?.summary ? { summary: meta.summary } : {}),
    ...(meta?.summaryCoveredCount ? { summaryCoveredCount: meta.summaryCoveredCount } : {}),
    ...(meta?.tags?.length ? { tags: meta.tags } : {}),
    ...(meta?.project ? { project: meta.project } : {}),
    messages: safe,
  };
}

export async function saveChat(chat: AssistantChat): Promise<AssistantChatMeta> {
  if (!isValidChatId(chat.id)) throw new Error("Invalid chat id");
  const config = await requireConfig();
  const messages = chat.messages.slice(-200).map(redactMessage);
  const meta = metaOf({ ...chat, messages });
  await putFileJson(config, `${chat.id}/chat.json`, { version: 1, messages } satisfies ChatFile, `assistant: chat ${chat.id} turn`);
  await putFileJson(config, `${chat.id}/meta.json`, meta, `assistant: chat ${chat.id} meta`);
  return toMeta(meta);
}

export async function patchChatMeta(
  id: string,
  patch: { title?: string; pinned?: boolean; archived?: boolean; project?: string | null },
): Promise<AssistantChatMeta> {
  if (!isValidChatId(id)) throw new Error("Invalid chat id");
  const config = await requireConfig();
  const existing = await readFileJson<MetaRecord>(config, `${id}/meta.json`);
  if (!existing) throw new Error("Chat not found");
  const next: MetaRecord = {
    ...existing.value,
    ...(patch.title !== undefined ? { title: redactForStorage(patch.title).slice(0, 120) } : {}),
    ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
    ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
    updatedAt: new Date().toISOString(),
  };
  if (patch.project !== undefined) {
    const project = patch.project === null ? undefined : normalizeProjectName(patch.project);
    if (project) next.project = project;
    else delete next.project;
  }
  await putFileJson(config, `${id}/meta.json`, next, `assistant: update chat ${id}`);
  return toMeta(next);
}

export async function deleteChat(id: string): Promise<void> {
  if (!isValidChatId(id)) throw new Error("Invalid chat id");
  const config = await requireConfig();
  await deleteFile(config, `${id}/chat.json`, `assistant: delete chat ${id}`);
  await deleteFile(config, `${id}/meta.json`, `assistant: delete chat ${id}`);
}
