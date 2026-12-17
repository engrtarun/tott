// Normalization for assistant web sources.
//
// Sources are collected from web_search / fetch_page tool outcomes, persisted
// with the assistant message, and rendered in the "Search results" panel.
// Pure module: no server-only imports, safe to import from tests and clients.

import type { AssistantSource } from "./types.ts";

const MAX_URL_CHARS = 600;
const MAX_TITLE_CHARS = 220;
const MAX_SNIPPET_CHARS = 320;
const MAX_SOURCE_LABEL = 40;
export const MAX_ASSISTANT_SOURCES = 20;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/<[^>]{1,120}>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function safeHttpUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_URL_CHARS) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

function domainOf(url: URL): string {
  return url.hostname.replace(/^www\./i, "").toLowerCase().slice(0, 120);
}

function dateOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 60) return undefined;
  // Only accept strings that actually look like dates (RSS pubDate or ISO).
  if (!/\d{4}|\d{1,2}\s+[A-Za-z]{3}/.test(trimmed)) return undefined;
  const time = new Date(trimmed).getTime();
  if (Number.isNaN(time)) return undefined;
  const year = new Date(time).getUTCFullYear();
  if (year < 1990 || year > 2100) return undefined;
  return new Date(time).toISOString();
}

export function normalizeAssistantSources(
  raw: unknown,
  limit = MAX_ASSISTANT_SOURCES,
): AssistantSource[] {
  if (!Array.isArray(raw)) return [];
  const cap = Math.max(1, Math.min(limit, 50));
  const out: AssistantSource[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (out.length >= cap) break;
    if (!isRecord(entry)) continue;
    const url = safeHttpUrl(entry.url);
    if (!url) continue;
    const href = url.toString();
    if (seen.has(href)) continue;
    seen.add(href);
    const domain = domainOf(url);
    const title = cleanText(entry.title, MAX_TITLE_CHARS) || domain;
    const snippet = cleanText(entry.snippet, MAX_SNIPPET_CHARS);
    const source = cleanText(entry.source, MAX_SOURCE_LABEL);
    const date = dateOf(entry.date);
    const kind = entry.kind === "page" ? "page" : entry.kind === "search" ? "search" : undefined;
    out.push({
      title,
      url: href,
      domain,
      ...(snippet ? { snippet } : {}),
      ...(source ? { source } : {}),
      ...(date ? { date } : {}),
      ...(kind ? { kind } : {}),
    });
  }
  return out;
}

/** Pull sources out of the untrusted data returned by web tools. */
export function extractSourcesFromToolData(tool: string, data: unknown): AssistantSource[] {
  if (!isRecord(data)) return [];
  if (tool === "web_search") {
    const provider = cleanText(data.provider, MAX_SOURCE_LABEL) || "web_search";
    const results = Array.isArray(data.results) ? data.results.slice(0, 12) : [];
    const raw: Array<Record<string, unknown>> = [];
    for (const entry of results) {
      if (!isRecord(entry)) continue;
      const rssDate = dateOf(entry.source);
      raw.push({
        title: entry.title,
        url: entry.url,
        domain: entry.domain,
        snippet: entry.snippet,
        kind: "search",
        source: provider,
        date: dateOf(entry.date) ?? dateOf(entry.publishedDate) ?? rssDate,
      });
    }
    return normalizeAssistantSources(raw, 12);
  }
  if (tool === "fetch_page") {
    const url = safeHttpUrl(data.finalUrl) ?? safeHttpUrl(data.url);
    if (!url) return [];
    return normalizeAssistantSources(
      [
        {
          title: cleanText(data.title, MAX_TITLE_CHARS) || domainOf(url),
          url: url.toString(),
          snippet: cleanText(data.text, MAX_SNIPPET_CHARS),
          kind: "page",
          source: "fetch_page",
        },
      ],
      1,
    );
  }
  return [];
}

/** Append new sources (deduped by URL) while keeping earlier result order. */
export function mergeAssistantSources(
  existing: AssistantSource[],
  incoming: AssistantSource[],
  limit = MAX_ASSISTANT_SOURCES,
): AssistantSource[] {
  const cap = Math.max(1, Math.min(limit, 50));
  const out = existing.slice(0, cap);
  const seen = new Set(out.map((source) => source.url));
  for (const source of incoming) {
    if (out.length >= cap) break;
    if (seen.has(source.url)) continue;
    seen.add(source.url);
    out.push(source);
  }
  return out;
}
