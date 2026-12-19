import type { HeroItem } from "./hero-types";
import { decodeHtmlEntities } from "./upcoming-quality.ts";
import { searchYouTubeInnerTube } from "./youtube-innertube.ts";
import {
  YOUTUBE_API_BASE,
  YouTubeScrapeBlockedError,
  describeYouTubeApiFailure,
  isYouTubeScrapeBlockedStatus,
  looksLikeYouTubeBlock,
  noteYouTubeApiFailure,
  noteYouTubeScrapeBlocked,
  youtubeApiCoolingDown,
  youtubeApiKey,
  youtubeScrapeCoolingDown,
} from "./youtube-meta.ts";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type SearchVideo = {
  videoId: string;
  title: string;
  channel: string;
  published: string;
  length: string;
};

function extractInitialData(html: string): unknown {
  const marker = "ytInitialData";
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const objectStart = html.indexOf("{", start);
  if (objectStart < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = objectStart; index < html.length; index += 1) {
    const char = html[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(objectStart, index + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

type VideoRenderer = {
  videoId?: string;
  title?: { runs?: Array<{ text?: string }>; simpleText?: string };
  ownerText?: { runs?: Array<{ text?: string }> };
  longBylineText?: { runs?: Array<{ text?: string }> };
  publishedTimeText?: { simpleText?: string };
  lengthText?: { simpleText?: string };
  upcomingEventData?: unknown;
};

function collectVideoRenderers(node: unknown, out: VideoRenderer[] = []): VideoRenderer[] {
  if (!node || typeof node !== "object") return out;
  const record = node as Record<string, unknown>;
  if (record.videoRenderer && typeof record.videoRenderer === "object") {
    out.push(record.videoRenderer as VideoRenderer);
  }
  for (const value of Object.values(record)) {
    if (Array.isArray(value)) {
      for (const child of value) collectVideoRenderers(child, out);
    } else if (value && typeof value === "object") {
      collectVideoRenderers(value, out);
    }
  }
  return out;
}

/** Pure parser for a YouTube search results page (exported for tests). */
export function parseYouTubeSearchHtml(html: string): SearchVideo[] {
  const data = extractInitialData(html);
  if (!data) return [];
  return collectVideoRenderers(data)
    .map((video) => ({
      videoId: video.videoId ?? "",
      title: decodeHtmlEntities(
        video.title?.runs?.map((run) => run.text ?? "").join("") ??
          video.title?.simpleText ??
          "",
      ),
      channel: decodeHtmlEntities(
        video.ownerText?.runs?.[0]?.text ??
          video.longBylineText?.runs?.[0]?.text ??
          "",
      ),
      published: video.publishedTimeText?.simpleText ?? "",
      length: video.lengthText?.simpleText ?? "",
    }))
    .filter((video) => /^[\w-]{11}$/.test(video.videoId));
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function searchYouTubeViaApi(
  apiKey: string,
  query: string,
  limit: number,
): Promise<SearchVideo[]> {
  const url = new URL(`${YOUTUBE_API_BASE}/search`);
  url.searchParams.set("part", "snippet");
  url.searchParams.set("type", "video");
  url.searchParams.set("maxResults", String(Math.min(Math.max(limit, 1), 50)));
  url.searchParams.set("q", query);
  url.searchParams.set("key", apiKey);
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const detail = await describeYouTubeApiFailure(response);
    throw new Error(`YouTube search API returned ${detail}`);
  }
  const body = (await response.json()) as {
    items?: Array<{
      id?: { videoId?: string };
      snippet?: { title?: string; channelTitle?: string; publishedAt?: string };
    }>;
  };
  return (body.items ?? [])
    .map((entry) => ({
      videoId: entry.id?.videoId ?? "",
      title: decodeHtmlEntities(entry.snippet?.title ?? ""),
      channel: decodeHtmlEntities(entry.snippet?.channelTitle ?? ""),
      published: entry.snippet?.publishedAt ?? "",
      length: "",
    }))
    .filter((video) => /^[\w-]{11}$/.test(video.videoId))
    .slice(0, limit);
}

async function searchYouTubeScrape(query: string, limit: number): Promise<SearchVideo[]> {
  if (youtubeScrapeCoolingDown()) {
    throw new YouTubeScrapeBlockedError(
      "YouTube page scrape is paused after a sign-in/bot-verification challenge",
    );
  }
  const url = new URL("https://www.youtube.com/results");
  url.searchParams.set("search_query", query);
  url.searchParams.set("hl", "en");
  url.searchParams.set("gl", "IN");
  url.searchParams.set("persist_hl", "1");

  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          Cookie: "CONSENT=YES+cb; SOCS=CAI",
        },
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        if (isYouTubeScrapeBlockedStatus(response.status)) {
          noteYouTubeScrapeBlocked(`search page returned HTTP ${response.status}`);
          throw new YouTubeScrapeBlockedError(
            `YouTube search page returned HTTP ${response.status}`,
          );
        }
        throw new Error(`YouTube search returned ${response.status}`);
      }
      const html = await response.text();
      if (looksLikeYouTubeBlock(html)) {
        noteYouTubeScrapeBlocked("search page requested sign-in/bot verification");
        throw new YouTubeScrapeBlockedError(
          "YouTube page scrape blocked by sign-in/bot verification",
        );
      }
      const videos = parseYouTubeSearchHtml(html);
      if (videos.length === 0) throw new Error("YouTube search returned no videos");
      return videos.slice(0, limit);
    } catch (error) {
      lastError = error as Error;
      if (error instanceof YouTubeScrapeBlockedError) break;
      if (attempt < 2) await sleep(1500);
    }
  }
  throw lastError ?? new Error("YouTube search failed");
}

export async function searchYouTube(query: string, limit = 8): Promise<SearchVideo[]> {
  let apiNote = "";
  const apiKey = youtubeApiKey();
  if (apiKey && !youtubeApiCoolingDown()) {
    try {
      const videos = await searchYouTubeViaApi(apiKey, query, limit);
      if (videos.length > 0) return videos;
      apiNote = "YouTube search API returned no videos";
    } catch (error) {
      apiNote = (error as Error).message;
      noteYouTubeApiFailure(apiNote);
    }
  }

  let innerTubeNote = "";
  try {
    const videos = await searchYouTubeInnerTube(query, limit);
    if (videos.length > 0) return videos;
    innerTubeNote = "YouTube InnerTube search returned no videos";
  } catch (error) {
    innerTubeNote = `YouTube InnerTube search failed: ${(error as Error).message}`;
  }

  try {
    return await searchYouTubeScrape(query, limit);
  } catch (error) {
    const scrapeNote = `YouTube page scrape failed: ${(error as Error).message}`;
    throw new Error(
      [apiNote, innerTubeNote, scrapeNote].filter(Boolean).join("; "),
    );
  }
}

export function searchQueryFor(item: HeroItem): string {
  let query = item.trailer.query?.trim() || `${item.title} official trailer`;
  if (!/trailer|teaser/i.test(query)) query = `${query} official trailer`;
  if (item.trailer.requireHindi && !/hindi/i.test(query)) query = `${query} hindi`;
  return query;
}
