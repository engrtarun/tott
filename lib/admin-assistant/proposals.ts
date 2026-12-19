// Proposal store and approval flow for AdminAssistant.
//
// The model can only PROPOSE mutations. Every proposal is validated, shown to
// the admin, and applied only after an explicit approve call. Proposals live
// in memory (fast path, 30 min TTL) and in MongoDB (`admin_assistant_proposals`)
// when the database is configured; every outcome is audited in
// `admin_assistant_audit` (best effort, redacted).

import { ObjectId, type Db } from "mongodb";
import { getMongoClient } from "@/lib/mongodb";
import { saveSettings, getSettingsView } from "@/lib/settings-store";
import { applyHealthAction, getMovieHealth } from "@/lib/movie-health";
import { runMovieAudit } from "@/lib/movie-audit-run";
import { isMovieHidden } from "@/lib/dead-link";
import { CODE_SNAPSHOT } from "./code-snapshot.generated";
import { redactSecrets } from "./protocol";
import {
  unifiedDiff,
  validateCodeChangePath,
  validateHealthAction,
  validateMoviePatch,
  validateNewContent,
  validateSettingsPatch,
} from "./proposal-rules";
import { commitFilesToBranch, readLiveFile } from "./github-code";
import { startKohinoorJob, startYtdlpJob, publicJob, type AssistantJob } from "./jobs";
import { kohinoorPrompt } from "./kohinoor";
import type { AssistantProposal, ProposalRisk } from "./types";

const DB_NAME = "tott_movies";
const PROPOSALS_COLLECTION = "admin_assistant_proposals";
const AUDIT_COLLECTION = "admin_assistant_audit";
const PROPOSAL_TTL_MS = 30 * 60_000;

export class ProposalError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ProposalError";
    this.status = status;
  }
}

type GlobalState = {
  proposals?: Map<string, AssistantProposal>;
  audit?: Array<Record<string, unknown>>;
};
const globalState = globalThis as unknown as GlobalState & { __tottAssistantState?: GlobalState };
const state: GlobalState = (globalState.__tottAssistantState ??= {});
state.proposals ??= new Map();
state.audit ??= [];
const memoryProposals = state.proposals;
const memoryAudit = state.audit;

async function getDb(): Promise<Db | null> {
  if (!process.env.MONGODB_URI) return null;
  try {
    const client = await getMongoClient();
    return client.db(DB_NAME);
  } catch {
    return null;
  }
}

export async function proposalsPersistent(): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  try {
    await db.collection(PROPOSALS_COLLECTION).estimatedDocumentCount();
    return true;
  } catch {
    return false;
  }
}

function newProposalId(): string {
  const random = Array.from({ length: 8 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
  return `prop_${Date.now().toString(36)}_${random}`;
}

function sanitizeText(value: unknown, max = 400): string {
  return typeof value === "string" ? redactSecrets(value.replace(/\s+/g, " ").trim()).slice(0, max) : "";
}

function cleanArgs(args: Record<string, unknown>): Record<string, unknown> {
  // Drop huge fields from stored args; previews keep what the admin needs.
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === "string") out[key] = value.length > 20_000 ? value.slice(0, 20_000) : value;
    else out[key] = value;
  }
  return out;
}

async function persistProposal(proposal: AssistantProposal): Promise<void> {
  memoryProposals.set(proposal.id, proposal);
  const db = await getDb();
  if (!db) return;
  try {
    await db
      .collection(PROPOSALS_COLLECTION)
      .updateOne({ id: proposal.id }, { $set: proposal }, { upsert: true });
  } catch {
    // Memory copy still works for this isolate.
  }
}

async function loadStoredProposal(id: string): Promise<AssistantProposal | null> {
  const cached = memoryProposals.get(id);
  if (cached) return cached;
  const db = await getDb();
  if (!db) return null;
  try {
    const doc = await db.collection(PROPOSALS_COLLECTION).findOne({ id });
    if (!doc) return null;
    const { _id: _omit, ...rest } = doc as Record<string, unknown> & { _id?: unknown };
    void _omit;
    const proposal = rest as unknown as AssistantProposal;
    memoryProposals.set(id, proposal);
    return proposal;
  } catch {
    return null;
  }
}

export async function auditEvent(event: {
  proposalId: string;
  chatId: string;
  tool: string;
  action: "created" | "approved" | "rejected" | "failed" | "expired";
  risk: ProposalRisk;
  summary: string;
  error?: string;
  result?: unknown;
}): Promise<void> {
  const record = {
    ...event,
    summary: sanitizeText(event.summary, 400),
    ...(event.error ? { error: sanitizeText(event.error, 300) } : {}),
    at: new Date().toISOString(),
  };
  memoryAudit.push(record);
  if (memoryAudit.length > 200) memoryAudit.splice(0, memoryAudit.length - 200);
  const db = await getDb();
  if (!db) return;
  try {
    await db.collection(AUDIT_COLLECTION).insertOne({ ...record });
  } catch {
    // Audit failure never blocks the action.
  }
}

async function createProposalRecord(input: {
  chatId: string;
  tool: string;
  args: Record<string, unknown>;
  title: string;
  summary: string;
  risk: ProposalRisk;
  before?: unknown;
  after?: unknown;
  preview?: AssistantProposal["preview"];
}): Promise<AssistantProposal> {
  const now = new Date();
  const proposal: AssistantProposal = {
    id: newProposalId(),
    chatId: input.chatId || "chat_unknown",
    tool: input.tool,
    args: cleanArgs(input.args),
    title: sanitizeText(input.title, 160) || `Proposed ${input.tool}`,
    summary: sanitizeText(input.summary, 1200),
    risk: input.risk,
    ...(input.before !== undefined ? { before: input.before } : {}),
    ...(input.after !== undefined ? { after: input.after } : {}),
    ...(input.preview ? { preview: input.preview } : {}),
    status: "pending",
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + PROPOSAL_TTL_MS).toISOString(),
  };
  await persistProposal(proposal);
  await auditEvent({
    proposalId: proposal.id,
    chatId: proposal.chatId,
    tool: proposal.tool,
    action: "created",
    risk: proposal.risk,
    summary: proposal.title,
  });
  return proposal;
}

function requireString(args: Record<string, unknown>, key: string, max = 120): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) throw new ProposalError(`${key} is required`);
  return value.trim().slice(0, max);
}

function pickBefore(before: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(patch)) out[key] = before[key] ?? null;
  return out;
}

// ---------------------------------------------------------------------------
// Proposal builders (called by read-tool-class `propose_*` tools)

export async function buildUpdateMovieProposal(
  args: Record<string, unknown>,
  chatId: string,
): Promise<AssistantProposal> {
  const id = requireString(args, "id", 80);
  if (!ObjectId.isValid(id)) {
    throw new Error("update_movie needs a MongoDB movie _id (24-hex ObjectId). Static catalogue items cannot be edited.");
  }
  let patch: Record<string, unknown>;
  try {
    patch = validateMoviePatch(args.patch);
  } catch (error) {
    throw new Error((error as Error).message);
  }
  const db = await getDb();
  if (!db) throw new Error("Database is not configured (MONGODB_URI); cannot propose movie changes.");
  const existing = await db.collection("movies").findOne({ _id: new ObjectId(id) });
  if (!existing) throw new Error(`Movie not found in MongoDB: ${id}`);
  const title = typeof existing.title === "string" ? existing.title : id;
  const before = pickBefore(existing as Record<string, unknown>, patch);
  const after = { ...before, ...patch };
  const fields = Object.keys(patch);
  return createProposalRecord({
    chatId,
    tool: "update_movie",
    args: { id, patch, reason: sanitizeText(args.reason, 300) },
    title: `Update movie · ${title}`,
    summary: `Change ${fields.join(", ")} on "${title}" (${id}).${args.reason ? ` Reason: ${sanitizeText(args.reason, 200)}` : ""}`,
    risk: "medium",
    before,
    after,
    preview: { kind: "fields", data: { id, title, fields } },
  });
}

export async function buildUpdateSettingsProposal(
  args: Record<string, unknown>,
  chatId: string,
): Promise<AssistantProposal> {
  let patch: Record<string, unknown>;
  try {
    patch = validateSettingsPatch(args.patch);
  } catch (error) {
    throw new Error((error as Error).message);
  }
  const view = await getSettingsView().catch(() => null);
  const before = view
    ? pickBefore(view as unknown as Record<string, unknown>, patch)
    : undefined;
  const fields = Object.keys(patch);
  return createProposalRecord({
    chatId,
    tool: "update_settings",
    args: { patch, reason: sanitizeText(args.reason, 300) },
    title: `Update settings · ${fields.join(", ")}`,
    summary: `Change admin setting${fields.length > 1 ? "s" : ""}: ${fields.join(", ")}. API keys cannot be changed from chat.${args.reason ? ` Reason: ${sanitizeText(args.reason, 200)}` : ""}`,
    risk: "medium",
    ...(before ? { before } : {}),
    after: { ...(before ?? {}), ...patch },
    preview: { kind: "fields", data: { fields } },
  });
}

export async function buildHealthActionProposal(
  args: Record<string, unknown>,
  chatId: string,
): Promise<AssistantProposal> {
  const id = requireString(args, "id", 120);
  let action: "keep" | "hide" | "revert";
  try {
    action = validateHealthAction(args.action);
  } catch (error) {
    throw new Error((error as Error).message);
  }
  const health = await getMovieHealth().catch(() => null);
  const before = health ? (health[id] ?? null) : null;
  return createProposalRecord({
    chatId,
    tool: "health_action",
    args: { id, action, reason: sanitizeText(args.reason, 300) },
    title: `Dead-link decision · ${action} · ${id}`,
    summary: `Apply health action "${action}" to movie ${id}.${args.reason ? ` Reason: ${sanitizeText(args.reason, 200)}` : ""}`,
    risk: "low",
    ...(before ? { before } : {}),
    after: { action },
  });
}

export async function buildMovieAuditProposal(
  args: Record<string, unknown>,
  chatId: string,
): Promise<AssistantProposal> {
  const ids = Array.isArray(args.ids)
    ? args.ids.filter((id): id is string => typeof id === "string" && id.length > 0).slice(0, 100)
    : [];
  const health = await getMovieHealth().catch(() => null);
  const entries = health ? Object.values(health) : [];
  const hidden = entries.filter((entry) => isMovieHidden(entry)).length;
  const flagged = entries.filter((entry) => entry.audit?.unlisted === true).length;
  return createProposalRecord({
    chatId,
    tool: "movie_audit",
    args: ids.length > 0 ? { ids } : {},
    title: ids.length > 0 ? `Run movie audit · ${ids.length} title(s)` : "Run movie audit · full sweep",
    summary:
      `Auto-test movies for a missing watch link, English-only audio and title↔video mismatches; ` +
      `confirmed bad titles are unlisted and wait for your keep/hide decision in the health dashboard. ` +
      `Currently ${hidden} hidden (${flagged} from audits).${ids.length > 0 ? ` Scoped to ${ids.length} id(s).` : ""}`,
    risk: "medium",
    before: { hidden, flagged },
    after: { action: "audit" },
    preview: { kind: "fields", data: { fields: ["no-watch-link", "english-only", "misleading"] } },
  });
}

export async function buildDeleteMovieProposal(
  args: Record<string, unknown>,
  chatId: string,
): Promise<AssistantProposal> {
  const id = requireString(args, "id", 80);
  if (!ObjectId.isValid(id)) throw new Error("delete_movie needs a MongoDB movie _id");
  const db = await getDb();
  if (!db) throw new Error("Database is not configured (MONGODB_URI)");
  const existing = await db.collection("movies").findOne({ _id: new ObjectId(id) });
  if (!existing) throw new Error(`Movie not found in MongoDB: ${id}`);
  const count = await db.collection("movies").countDocuments({});
  if (count <= 1) throw new Error("Refusing to delete the last movie in the database");
  const title = typeof existing.title === "string" ? existing.title : id;
  return createProposalRecord({
    chatId,
    tool: "delete_movie",
    args: { id, reason: sanitizeText(args.reason, 300) },
    title: `Delete movie · ${title}`,
    summary: `Permanently delete "${title}" (${id}) from MongoDB. High risk: requires extra confirmation.`,
    risk: "high",
    before: { id, title, year: existing.year ?? null },
  });
}

export async function buildCodeChangeProposal(
  args: Record<string, unknown>,
  chatId: string,
): Promise<AssistantProposal> {
  let path: string;
  let newContent: string;
  try {
    path = validateCodeChangePath(args.path);
    newContent = validateNewContent(args.newContent);
  } catch (error) {
    throw new Error((error as Error).message);
  }
  const snapshotFile = CODE_SNAPSHOT.files.find((file) => file.path === path);
  if (!snapshotFile) {
    throw new Error(`Path not in source snapshot: ${path}. Add new files locally; chat can only edit existing snapshot files.`);
  }
  const live = await readLiveFile(path).catch(() => null);
  const baseContent = live?.content ?? snapshotFile.content;
  if (baseContent === newContent) throw new Error("newContent is identical to the current file; nothing to propose.");
  const diff = unifiedDiff(baseContent, newContent, path, 260);
  const dry = args.dryRun === true;
  return createProposalRecord({
    chatId,
    tool: "code_change",
    args: {
      path,
      newContent,
      ...(dry ? { dryRun: true } : {}),
      reason: sanitizeText(args.reason, 300),
      instruction: sanitizeText(args.instruction, 600),
    },
    title: `Code change · ${path}`,
    summary: `Replace ${path} (${newContent.split(/\r?\n/).length} lines).${args.reason ? ` ${sanitizeText(args.reason, 240)}` : ""}${dry ? " Dry run: approval will not commit." : " Approval commits to an assistant/* branch when GITHUB_CODE_WRITE=true."}`,
    risk: "medium",
    after: { path, lines: newContent.split(/\r?\n/).length, bytes: Buffer.byteLength(newContent, "utf8") },
    preview: { kind: "diff", data: { path, diff, source: live ? "github-live" : "snapshot" } },
  });
}

export async function buildKohinoorProposal(
  args: Record<string, unknown>,
  chatId: string,
  kind: "poster" | "hero",
): Promise<AssistantProposal> {
  const title = requireString(args, "title", 160);
  const styleRaw = typeof args.style === "string" ? args.style : kind === "hero" ? "hero" : "standard";
  const style =
    styleRaw === "clean" || styleRaw === "preserve" || styleRaw === "standard" ? styleRaw : "standard";
  const ratioRaw = typeof args.ratio === "string" ? args.ratio : kind === "hero" ? "16:9" : "2:3";
  const ratio =
    ratioRaw === "2:3" || ratioRaw === "3:4" || ratioRaw === "9:16" || ratioRaw === "16:9" || ratioRaw === "1:1"
      ? ratioRaw
      : "2:3";
  const year =
    typeof args.year === "number" ? args.year : typeof args.year === "string" ? args.year.trim().slice(0, 10) : undefined;
  const { prompt } = kohinoorPrompt({
    title,
    year,
    ...(typeof args.genre === "string" ? { genre: args.genre.slice(0, 80) } : {}),
    style,
    ratio,
    kind,
    ...(typeof args.promptOverride === "string" ? { promptOverride: args.promptOverride.slice(0, 4000) } : {}),
  });
  const count = args.candidates === 2 ? 2 : 1;
  const styles = count === 2 && style === "standard" ? ["clean", "preserve"] : [style];
  const prompts = styles.map((entry) => ({
    style: entry,
    prompt: kohinoorPrompt({
      title,
      year,
      ...(typeof args.genre === "string" ? { genre: args.genre.slice(0, 80) } : {}),
      style: entry as "clean" | "preserve" | "standard",
      ratio,
      kind,
      ...(typeof args.promptOverride === "string" ? { promptOverride: args.promptOverride.slice(0, 4000) } : {}),
    }).prompt,
  }));
  const reference =
    typeof args.referenceUrl === "string" && /^https?:\/\//i.test(args.referenceUrl)
      ? args.referenceUrl.slice(0, 1000)
      : undefined;
  const tool = kind === "hero" ? "kohinoor_generate_hero" : "kohinoor_generate_poster";
  return createProposalRecord({
    chatId,
    tool,
    args: {
      title,
      year,
      style,
      ratio,
      candidates: prompts.length,
      prompts,
      ...(reference ? { referenceUrl: reference } : {}),
    },
    title: `Kohinoor · ${kind === "hero" ? "hero key art" : "poster"} · ${title}`,
    summary: `Generate ${prompts.length} Qwen ${kind === "hero" ? "hero backdrop" : "poster"} candidate(s) for "${title}" at ${ratio} (${styles.join(" + ")} style). Spends Qwen renders only after approval.`,
    risk: "low",
    preview: { kind: "image", data: { prompt, ratio, style, prompts } },
  });
}

export async function buildYtdlpDownloadProposal(
  args: Record<string, unknown>,
  chatId: string,
): Promise<AssistantProposal> {
  const url = requireString(args, "url", 1000);
  const mode = args.mode === "audio" ? "audio" : "video";
  const maxHeight =
    typeof args.maxHeight === "number" && Number.isFinite(args.maxHeight) ? Math.round(args.maxHeight) : undefined;
  return createProposalRecord({
    chatId,
    tool: "ytdlp_download",
    args: {
      url,
      mode,
      ...(maxHeight ? { maxHeight } : {}),
      ...(args.subtitles === true ? { subtitles: true } : {}),
    },
    title: `yt-dlp download · ${mode} · ${url.slice(0, 60)}`,
    summary: `Download ${mode} from ${url}${maxHeight ? ` (max ${maxHeight}p)` : ""} via the tool runner. Runs only after approval and runner consent.`,
    risk: "medium",
  });
}

// ---------------------------------------------------------------------------
// Approval / rejection

async function applyUpdateMovie(proposal: AssistantProposal): Promise<unknown> {
  const id = String(proposal.args.id ?? "");
  if (!ObjectId.isValid(id)) throw new ProposalError("Stored movie id is invalid");
  let patch: Record<string, unknown>;
  try {
    patch = validateMoviePatch(proposal.args.patch);
  } catch (error) {
    throw new ProposalError((error as Error).message);
  }
  const db = await getDb();
  if (!db) throw new ProposalError("Database is not configured (MONGODB_URI)", 503);
  const result = await db
    .collection("movies")
    .updateOne({ _id: new ObjectId(id) }, { $set: { ...patch, updatedAt: new Date() } });
  if (result.matchedCount === 0) throw new ProposalError("Movie no longer exists", 404);
  return { id, updated: Object.keys(patch), modified: result.modifiedCount };
}

async function applyUpdateSettings(proposal: AssistantProposal): Promise<unknown> {
  let patch: Record<string, unknown>;
  try {
    patch = validateSettingsPatch(proposal.args.patch);
  } catch (error) {
    throw new ProposalError((error as Error).message);
  }
  const view = await saveSettings({
    ...(patch.activeProvider ? { activeProvider: patch.activeProvider as "auto" | "gemini" | "grok" | "groq" } : {}),
    ...(typeof patch.autoRefresh === "boolean" ? { autoRefresh: patch.autoRefresh } : {}),
    ...(Array.isArray(patch.sectionOrder) ? { sectionOrder: patch.sectionOrder as string[] } : {}),
    ...(patch.promptTemplates && typeof patch.promptTemplates === "object"
      ? { promptTemplates: patch.promptTemplates as Partial<Record<"clean" | "preserve" | "standard", string>> }
      : {}),
  });
  return { activeProvider: view.activeProvider, sectionOrder: view.sectionOrder, autoRefresh: view.autoRefresh };
}

async function applyHealthActionProposal(proposal: AssistantProposal): Promise<unknown> {
  const id = String(proposal.args.id ?? "");
  let action: "keep" | "hide" | "revert";
  try {
    action = validateHealthAction(proposal.args.action);
  } catch (error) {
    throw new ProposalError((error as Error).message);
  }
  return applyHealthAction(id, action);
}

async function applyMovieAudit(proposal: AssistantProposal): Promise<unknown> {
  const ids = Array.isArray(proposal.args.ids)
    ? proposal.args.ids.filter((id): id is string => typeof id === "string" && id.length > 0).slice(0, 100)
    : [];
  const run = await runMovieAudit({ ...(ids.length > 0 ? { ids } : {}), trigger: "assistant" });
  return {
    checked: run.checked,
    unlisted: run.unlisted,
    restored: run.restored,
    suspects: run.suspects,
    provider: run.provider,
    ...(run.providerError ? { providerError: run.providerError } : {}),
    items: run.items.slice(0, 40),
  };
}

async function applyDeleteMovie(proposal: AssistantProposal): Promise<unknown> {
  const id = String(proposal.args.id ?? "");
  if (!ObjectId.isValid(id)) throw new ProposalError("Stored movie id is invalid");
  const db = await getDb();
  if (!db) throw new ProposalError("Database is not configured (MONGODB_URI)", 503);
  const count = await db.collection("movies").countDocuments({});
  if (count <= 1) throw new ProposalError("Refusing to delete the last movie in the database");
  const result = await db.collection("movies").deleteOne({ _id: new ObjectId(id) });
  if (result.deletedCount === 0) throw new ProposalError("Movie no longer exists", 404);
  return { id, deleted: true };
}

async function applyCodeChange(proposal: AssistantProposal): Promise<unknown> {
  const path = validateCodeChangePath(proposal.args.path);
  const newContent = validateNewContent(proposal.args.newContent);
  if (proposal.args.dryRun === true) {
    return { dryRun: true, path, lines: newContent.split(/\r?\n/).length };
  }
  const slug =
    typeof proposal.args.reason === "string" && proposal.args.reason.trim()
      ? proposal.args.reason
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 24)
      : "";
  const branch = `assistant/chat-${proposal.id.slice(-6)}${slug ? `-${slug}` : ""}`.slice(0, 48);
  return commitFilesToBranch({
    branch,
    files: [{ path, content: newContent }],
    message: `assistant: update ${path} (${proposal.id})`,
  });
}

async function applyKohinoor(proposal: AssistantProposal): Promise<{ result: unknown; job: AssistantJob }> {
  const prompts = Array.isArray(proposal.args.prompts)
    ? (proposal.args.prompts as Array<{ style?: unknown; prompt?: unknown }>)
        .filter((entry) => typeof entry?.prompt === "string")
        .map((entry) => ({
          style: typeof entry.style === "string" ? entry.style : "clean",
          prompt: entry.prompt as string,
        }))
    : [];
  if (prompts.length === 0) throw new ProposalError("Proposal has no render prompts");
  const ratioRaw = String(proposal.args.ratio ?? "2:3");
  const ratio = (
    ratioRaw === "3:4" || ratioRaw === "9:16" || ratioRaw === "16:9" || ratioRaw === "1:1" ? ratioRaw : "2:3"
  ) as "2:3" | "3:4" | "9:16" | "16:9" | "1:1";
  const job = startKohinoorJob({
    prompts,
    aspectRatio: ratio,
    ...(typeof proposal.args.referenceUrl === "string" ? { image: proposal.args.referenceUrl } : {}),
  });
  return { result: { jobId: job.id }, job };
}

async function applyYtdlpDownload(proposal: AssistantProposal): Promise<{ result: unknown; job: AssistantJob }> {
  const job = await startYtdlpJob({
    url: String(proposal.args.url ?? ""),
    mode: proposal.args.mode === "audio" ? "audio" : "video",
    ...(typeof proposal.args.maxHeight === "number" ? { maxHeight: proposal.args.maxHeight } : {}),
    ...(proposal.args.subtitles === true ? { subtitles: true } : {}),
  });
  if (job.status === "failed") throw new ProposalError(job.error ?? "Download job failed to start", 502);
  return { result: { jobId: job.id, runnerJobId: job.result?.kind === "ytdlp" ? job.result.runnerJobId : undefined }, job };
}

export async function approveProposal(
  id: string,
  options: { confirm?: boolean } = {},
): Promise<{ proposal: AssistantProposal; job?: AssistantJob }> {
  const proposal = await loadStoredProposal(id);
  if (!proposal) throw new ProposalError("Proposal not found", 404);
  if (proposal.status !== "pending") {
    throw new ProposalError(`Proposal is already ${proposal.status}`, 409);
  }
  if (new Date(proposal.expiresAt).getTime() < Date.now()) {
    proposal.status = "expired";
    proposal.updatedAt = new Date().toISOString();
    await persistProposal(proposal);
    await auditEvent({
      proposalId: proposal.id,
      chatId: proposal.chatId,
      tool: proposal.tool,
      action: "expired",
      risk: proposal.risk,
      summary: proposal.title,
    });
    throw new ProposalError("Proposal expired — ask the assistant to create it again", 410);
  }
  if (proposal.risk === "high" && options.confirm !== true) {
    throw new ProposalError("High-risk proposal requires confirm=true", 400);
  }

  try {
    let result: unknown;
    let job: AssistantJob | undefined;
    switch (proposal.tool) {
      case "update_movie":
        result = await applyUpdateMovie(proposal);
        break;
      case "update_settings":
        result = await applyUpdateSettings(proposal);
        break;
      case "health_action":
        result = await applyHealthActionProposal(proposal);
        break;
      case "movie_audit":
        result = await applyMovieAudit(proposal);
        break;
      case "delete_movie":
        result = await applyDeleteMovie(proposal);
        break;
      case "code_change":
        result = await applyCodeChange(proposal);
        break;
      case "kohinoor_generate_poster":
      case "kohinoor_generate_hero": {
        const applied = await applyKohinoor(proposal);
        result = applied.result;
        job = applied.job;
        break;
      }
      case "ytdlp_download": {
        const applied = await applyYtdlpDownload(proposal);
        result = applied.result;
        job = applied.job;
        break;
      }
      default:
        throw new ProposalError(`Unknown proposal tool: ${proposal.tool}`, 400);
    }
    proposal.status = "applied";
    proposal.appliedAt = new Date().toISOString();
    proposal.updatedAt = proposal.appliedAt;
    proposal.result = result;
    delete proposal.error;
    await persistProposal(proposal);
    await auditEvent({
      proposalId: proposal.id,
      chatId: proposal.chatId,
      tool: proposal.tool,
      action: "approved",
      risk: proposal.risk,
      summary: proposal.title,
      result,
    });
    return { proposal, ...(job ? { job: publicJob(job) } : {}) };
  } catch (error) {
    const message = redactSecrets((error as Error).message);
    proposal.status = "failed";
    proposal.error = message.slice(0, 500);
    proposal.updatedAt = new Date().toISOString();
    await persistProposal(proposal);
    await auditEvent({
      proposalId: proposal.id,
      chatId: proposal.chatId,
      tool: proposal.tool,
      action: "failed",
      risk: proposal.risk,
      summary: proposal.title,
      error: message,
    });
    throw new ProposalError(message, error instanceof ProposalError ? error.status : 500);
  }
}

export async function rejectProposal(id: string): Promise<AssistantProposal> {
  const proposal = await loadStoredProposal(id);
  if (!proposal) throw new ProposalError("Proposal not found", 404);
  if (proposal.status !== "pending") throw new ProposalError(`Proposal is already ${proposal.status}`, 409);
  proposal.status = "rejected";
  proposal.updatedAt = new Date().toISOString();
  await persistProposal(proposal);
  await auditEvent({
    proposalId: proposal.id,
    chatId: proposal.chatId,
    tool: proposal.tool,
    action: "rejected",
    risk: proposal.risk,
    summary: proposal.title,
  });
  return proposal;
}

export async function countPendingProposals(): Promise<number> {
  const now = Date.now();
  let count = 0;
  for (const proposal of memoryProposals.values()) {
    if (proposal.status === "pending" && new Date(proposal.expiresAt).getTime() > now) count += 1;
  }
  if (count > 0) return count;
  const db = await getDb();
  if (!db) return count;
  try {
    return await db
      .collection(PROPOSALS_COLLECTION)
      .countDocuments({ status: "pending", expiresAt: { $gt: new Date().toISOString() } });
  } catch {
    return count;
  }
}
