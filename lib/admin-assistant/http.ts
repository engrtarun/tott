// Small HTTP helpers shared by /api/admin/assistant/* routes.

import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { redactSecrets } from "./protocol";
import type { AssistantChatMessage } from "./types";
import { MAX_MESSAGE_CHARS } from "./types";

export const NO_STORE = { "Cache-Control": "no-store" };

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function errorJson(code: string, message: string, status: number, details?: string) {
  return json(
    {
      error: {
        code,
        message: redactSecrets(message),
        ...(details ? { details: redactSecrets(details).slice(0, 600) } : {}),
      },
    },
    status,
  );
}

export function unauthorized() {
  return errorJson("unauthorized", "Unauthorized", 401);
}

type Bucket = { hits: number[] };
const globalBuckets = globalThis as unknown as {
  __tottAssistantRateBuckets?: Map<string, Bucket>;
};
const buckets: Map<string, Bucket> = (globalBuckets.__tottAssistantRateBuckets ??= new Map());

/** Sliding-window in-memory limiter (per isolate). Returns true when limited. */
export function rateLimited(key: string, max: number, windowMs = 60_000): boolean {
  const now = Date.now();
  const bucket = buckets.get(key) ?? { hits: [] };
  const recent = bucket.hits.filter((time) => now - time < windowMs);
  if (recent.length >= max) {
    bucket.hits = recent;
    buckets.set(key, bucket);
    return true;
  }
  recent.push(now);
  bucket.hits = recent;
  buckets.set(key, bucket);
  if (buckets.size > 500) {
    for (const [name, entry] of buckets) {
      if (entry.hits.every((time) => now - time >= windowMs)) buckets.delete(name);
    }
  }
  return false;
}

export async function readJsonBody(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: Response }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return {
      ok: false,
      response: errorJson("too_large", "Request body is too large", 413),
    };
  }
  try {
    const parsed = (await request.json()) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, response: errorJson("invalid_body", "JSON body must be an object", 400) };
    }
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, response: errorJson("invalid_body", "Invalid JSON body", 400) };
  }
}

export function requireAdmin(request: Request): Response | null {
  return isAdminRequest(request) ? null : unauthorized();
}

/** Normalize client-supplied chat history into trusted shapes. */
export function normalizeHistory(value: unknown, limit = 200): AssistantChatMessage[] {
  if (!Array.isArray(value)) return [];
  const out: AssistantChatMessage[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as {
      id?: unknown;
      role?: unknown;
      text?: unknown;
      at?: unknown;
      error?: unknown;
      provider?: unknown;
      model?: unknown;
    };
    if (record.role !== "user" && record.role !== "assistant") continue;
    if (typeof record.text !== "string") continue;
    const text = record.text.trim().slice(0, MAX_MESSAGE_CHARS);
    if (!text) continue;
    out.push({
      id: typeof record.id === "string" && record.id ? record.id.slice(0, 80) : "hist",
      role: record.role,
      text,
      at: typeof record.at === "string" ? record.at : new Date().toISOString(),
      ...(typeof record.error === "string" ? { error: record.error.slice(0, 80) } : {}),
      ...(typeof record.provider === "string" ? { provider: record.provider.slice(0, 40) } : {}),
      ...(typeof record.model === "string" ? { model: record.model.slice(0, 120) } : {}),
    });
  }
  return out.slice(-limit);
}
