import type { VideoMeta } from "./trailer-verifier";
import { fetchInnerTubeVideoMeta } from "./youtube-innertube.ts";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type PlayerResponse = {
  playabilityStatus?: {
    status?: string;
    reason?: string;
    playableInEmbed?: boolean;
  };
  videoDetails?: {
    videoId?: string;
    title?: string;
    author?: string;
    lengthSeconds?: string;
    shortDescription?: string;
    isLiveContent?: boolean;
    defaultAudioLanguage?: string;
  };
  microformat?: {
    playerMicroformatRenderer?: {
      publishDate?: string;
      uploadDate?: string;
      ownerChannelName?: string;
      availableCountries?: string[];
      liveBroadcastDetails?: {
        isLiveNow?: boolean;
      };
    };
  };
};

type RestrictionFlags = {
  ageRestricted?: boolean;
  requiresSignIn?: boolean;
  botBlocked?: boolean;
  regionBlocked?: boolean;
};

/** Map YouTube playability status/reason text onto explicit restriction flags. */
export function restrictionFlagsFromStatus(
  status?: string,
  reason?: string,
): RestrictionFlags {
  const text = `${status ?? ""} ${reason ?? ""}`;
  const botText = /not a bot|bot check|captcha|too many requests/i.test(text);
  const loginStatus = /LOGIN_REQUIRED/i.test(status ?? "");
  const ageText = /AGE_CHECK_REQUIRED|AGE_VERIFICATION_REQUIRED/i.test(status ?? "");
  return {
    ...(botText && (loginStatus || /sign in/i.test(text)) ? { botBlocked: true } : {}),
    ...(ageText || /age[- ]restrict|confirm your age|age verification|18\+/i.test(text)
      ? { ageRestricted: true }
      : {}),
    ...(loginStatus && !botText ? { requiresSignIn: true } : {}),
    ...(/not available in your country|not made this video available in your country|blocked it in your country|not available in your region/i.test(
      text,
    )
      ? { regionBlocked: true }
      : {}),
  };
}

function metaNumber(value: string | number | undefined): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function extractJson(html: string, marker: string): unknown {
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";

const API_COOLDOWN_MS = 10 * 60 * 1000;
// Isolate-local breaker: once the Data API fails (normally daily quota 403/429)
// skip it for a while and use the free page-scrape fallback directly, so each
// Worker invocation does not waste subrequests on guaranteed failures.
let apiCooldownUntil = 0;

export function youtubeApiCoolingDown(now = Date.now()): boolean {
  return now < apiCooldownUntil;
}

export function noteYouTubeApiFailure(reason: string, cooldownMs = API_COOLDOWN_MS): void {
  apiCooldownUntil = Math.max(apiCooldownUntil, Date.now() + cooldownMs);
  console.warn(
    `YouTube Data API unavailable (${reason.slice(0, 160)}); using page-scrape fallback.`,
  );
}

/**
 * Official YouTube Data API v3 key. When present, traffic prefers the API
 * (one videos.list call verifies up to 50 ids for 1 quota unit), but search
 * costs 100 quota units per call and the daily quota is shared by every
 * production run. Any API failure falls back to the public page scrape instead
 * of failing the planner, and pauses API calls for a short cooldown.
 */
export function youtubeApiKey(): string | undefined {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  return key ? key : undefined;
}

export function usesYouTubeApi(): boolean {
  return Boolean(youtubeApiKey());
}

/** Key configured AND the API is not in its post-failure cooldown. */
export function youtubeApiUsable(): boolean {
  return Boolean(youtubeApiKey()) && !youtubeApiCoolingDown();
}

/** Readable status/reason for an API error response (no key included). */
export async function describeYouTubeApiFailure(response: Response): Promise<string> {
  let reason = "";
  try {
    const body = (await response.json()) as {
      error?: { status?: string; errors?: Array<{ reason?: string }> };
    };
    reason = body.error?.errors?.[0]?.reason || body.error?.status || "";
  } catch {
    // Body is not JSON (HTML gateway page, empty 429, etc.).
  }
  return `HTTP ${response.status}${reason ? ` (${reason})` : ""}`;
}

/* -------------------------------------------------------------------------- */
/* Scrape safety: never hammer YouTube when it asks for sign-in/bot check     */
/* -------------------------------------------------------------------------- */

const SCRAPE_COOLDOWN_MS = 10 * 60 * 1000;
let scrapeCooldownUntil = 0;

export class YouTubeScrapeBlockedError extends Error {}

export function youtubeScrapeCoolingDown(now = Date.now()): boolean {
  return now < scrapeCooldownUntil;
}

export function noteYouTubeScrapeBlocked(reason: string, cooldownMs = SCRAPE_COOLDOWN_MS): void {
  scrapeCooldownUntil = Math.max(scrapeCooldownUntil, Date.now() + cooldownMs);
  console.warn(
    `YouTube page scrape paused for ${Math.round(cooldownMs / 60_000)}m (${reason.slice(0, 160)}).`,
  );
}

/**
 * YouTube answers some datacenter/VPN IPs with a sign-in / "confirm you're not
 * a bot" interstitial instead of the page. This is only ever a server-side
 * metadata fetch (never playback for visitors — the site embeds the official
 * youtube-nocookie player directly), so on this page we stop scraping instead
 * of retrying or misreading the video as unavailable.
 */
export function looksLikeYouTubeBlock(html: string): boolean {
  return (
    // YouTube escapes the apostrophe in JSON ("you\u2019re"), so allow any
    // characters (tags, quotes, backslash escapes) between the words.
    /sign in to confirm[\s\S]{0,120}not a bot/i.test(html) ||
    /www\.google\.com\/sorry\//i.test(html)
  );
}

/** HTTP statuses where YouTube is rate-limiting/blocking the page scrape. */
export function isYouTubeScrapeBlockedStatus(status: number): boolean {
  return status === 403 || status === 429;
}

function iso8601DurationSeconds(iso: string): number {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso.trim());
  if (!match) return 0;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}

type ApiVideo = {
  id?: string;
  snippet?: {
    title?: string;
    channelTitle?: string;
    publishedAt?: string;
    description?: string;
    liveBroadcastContent?: string;
    defaultAudioLanguage?: string;
  };
  contentDetails?: {
    duration?: string;
    contentRating?: { ytRating?: string };
    regionRestriction?: { allowed?: string[]; blocked?: string[] };
  };
  statistics?: {
    viewCount?: string;
    likeCount?: string;
    commentCount?: string;
  };
  status?: {
    uploadStatus?: string;
    privacyStatus?: string;
    embeddable?: boolean;
  };
  liveStreamingDetails?: { liveBroadcastContent?: string };
};

function unavailableMeta(videoId: string): VideoMeta {
  return {
    videoId,
    title: "",
    channel: "",
    durationSeconds: 0,
    publishedAt: "",
    playable: false,
    embeddable: false,
    error: "video is unavailable (YouTube API returned no data for this id)",
  };
}

function metaFromApi(video: ApiVideo): VideoMeta {
  const snippet = video.snippet ?? {};
  const status = video.status ?? {};
  const liveContent =
    video.liveStreamingDetails?.liveBroadcastContent ?? snippet.liveBroadcastContent;
  const uploadStatus = status.uploadStatus;
  const privacy = status.privacyStatus;
  const playable =
    privacy === "public" &&
    uploadStatus !== "failed" &&
    uploadStatus !== "rejected" &&
    uploadStatus !== "deleted";

  const regionRestriction = video.contentDetails?.regionRestriction;
  const regionBlocked = Boolean(
    regionRestriction?.blocked?.includes("IN") ||
      (Array.isArray(regionRestriction?.allowed) &&
        regionRestriction.allowed.length > 0 &&
        !regionRestriction.allowed.includes("IN")),
  );
  const ageRestricted =
    video.contentDetails?.contentRating?.ytRating === "ytAgeRestricted";

  return {
    videoId: typeof video.id === "string" ? video.id : "",
    title: snippet.title ?? "",
    channel: snippet.channelTitle ?? "",
    durationSeconds: iso8601DurationSeconds(video.contentDetails?.duration ?? ""),
    publishedAt: snippet.publishedAt ?? "",
    description: snippet.description,
    defaultAudioLanguage: snippet.defaultAudioLanguage,
    playable,
    live: liveContent === "live" || liveContent === "upcoming",
    embeddable: typeof status.embeddable === "boolean" ? status.embeddable : undefined,
    ...(metaNumber(video.statistics?.viewCount) !== undefined
      ? { viewCount: metaNumber(video.statistics?.viewCount) }
      : {}),
    ...(metaNumber(video.statistics?.likeCount) !== undefined
      ? { likeCount: metaNumber(video.statistics?.likeCount) }
      : {}),
    ...(metaNumber(video.statistics?.commentCount) !== undefined
      ? { commentCount: metaNumber(video.statistics?.commentCount) }
      : {}),
    ...(ageRestricted ? { ageRestricted: true } : {}),
    ...(regionBlocked ? { regionBlocked: true } : {}),
    ...(regionRestriction ? { regionRestriction } : {}),
    error: playable
      ? undefined
      : `video is not available (privacy: ${privacy || "unknown"}, upload: ${uploadStatus || "unknown"})`,
  };
}

async function fetchVideoMetasViaApi(
  ids: string[],
  key: string,
): Promise<Map<string, VideoMeta>> {
  const result = new Map<string, VideoMeta>();
  for (let index = 0; index < ids.length; index += 50) {
    const chunk = ids.slice(index, index + 50);
    const url = new URL(`${YOUTUBE_API_BASE}/videos`);
    url.searchParams.set("part", "snippet,contentDetails,statistics,status,liveStreamingDetails");
    url.searchParams.set("id", chunk.join(","));
    url.searchParams.set("key", key);
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      const detail = await describeYouTubeApiFailure(response);
      throw new Error(`YouTube API ${detail}`);
    }
    const body = (await response.json()) as { items?: ApiVideo[] };
    const found = new Map<string, VideoMeta>();
    for (const video of body.items ?? []) {
      if (typeof video.id === "string") found.set(video.id, metaFromApi(video));
    }
    for (const id of chunk) result.set(id, found.get(id) ?? unavailableMeta(id));
  }
  return result;
}

async function fetchVideoMetaWithFallback(videoId: string): Promise<VideoMeta> {
  let innerTubeError: Error | null = null;
  try {
    return await fetchInnerTubeVideoMeta(videoId);
  } catch (error) {
    innerTubeError = error as Error;
  }
  try {
    return await fetchVideoMetaFromWatchPage(videoId);
  } catch (error) {
    throw new Error(
      `${(error as Error).message}; InnerTube: ${innerTubeError.message}`,
    );
  }
}

async function fetchVideoMetasByFallback(
  ids: string[],
): Promise<Map<string, VideoMeta>> {
  const result = new Map<string, VideoMeta>();
  for (const id of ids) {
    try {
      result.set(id, await fetchVideoMetaWithFallback(id));
    } catch (error) {
      // A blocked/network-failed lookup means "could not check", not
      // "video unavailable" (removed videos return a playability ERROR meta).
      throw new Error(`${id}: ${(error as Error).message}`);
    }
  }
  return result;
}

/**
 * Batch metadata lookup. Prefers the Data API (one videos.list per 50 ids);
 * if the API is unavailable or out of quota, falls back to InnerTube JSON and
 * then the public watch page. A platform/network failure on the fallback throws
 * so callers can treat it as "could not re-check" and keep the current
 * trailer; a removed/private video the API simply does not know about, or a
 * playability ERROR response, becomes an error meta the guard rejects.
 */
export async function fetchVideoMetas(
  videoIds: string[],
  options: { fallback?: boolean } = {},
): Promise<Map<string, VideoMeta>> {
  const ids = [...new Set(videoIds)].filter((id) => /^[\w-]{11}$/.test(id));
  if (ids.length === 0) return new Map<string, VideoMeta>();
  const allowFallback = options.fallback !== false;

  const key = youtubeApiKey();
  if (key) {
    if (!youtubeApiCoolingDown()) {
      try {
        return await fetchVideoMetasViaApi(ids, key);
      } catch (error) {
        noteYouTubeApiFailure((error as Error).message);
        if (!allowFallback) throw error;
      }
    } else if (!allowFallback) {
      throw new Error("YouTube Data API is cooling down after an earlier failure");
    }
  }

  if (!allowFallback) {
    throw new Error("YouTube Data API is unavailable");
  }
  return fetchVideoMetasByFallback(ids);
}

async function fetchWatchPage(videoId: string): Promise<string> {
  if (youtubeScrapeCoolingDown()) {
    throw new YouTubeScrapeBlockedError(
      "YouTube page scrape is paused after a sign-in/bot-verification challenge",
    );
  }
  const url = new URL("https://www.youtube.com/watch");
  url.searchParams.set("v", videoId);
  url.searchParams.set("hl", "en");
  url.searchParams.set("gl", "IN");
  url.searchParams.set("bpctr", "9999999999");
  url.searchParams.set("has_verified", "1");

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
          noteYouTubeScrapeBlocked(`watch page returned HTTP ${response.status}`);
          throw new YouTubeScrapeBlockedError(
            `YouTube watch page returned HTTP ${response.status}`,
          );
        }
        throw new Error(`YouTube returned ${response.status}`);
      }
      const html = await response.text();
      if (looksLikeYouTubeBlock(html)) {
        noteYouTubeScrapeBlocked("watch page requested sign-in/bot verification");
        throw new YouTubeScrapeBlockedError(
          "YouTube page scrape blocked by sign-in/bot verification",
        );
      }
      return html;
    } catch (error) {
      lastError = error as Error;
      if (error instanceof YouTubeScrapeBlockedError) break;
      if (attempt < 2) await sleep(1000);
    }
  }
  throw lastError ?? new Error("YouTube request failed");
}

/**
 * Reads the public watch page and extracts the same JSON the player uses.
 * No API key needed. Throws when YouTube could not be read (network/blocked),
 * so callers can distinguish "video is bad" from "we could not check right
 * now"; a reachable page with a playability ERROR but no videoDetails is a
 * genuinely unavailable video and returns an error meta instead.
 */
async function fetchVideoMetaFromWatchPage(videoId: string): Promise<VideoMeta> {
  const html = await fetchWatchPage(videoId);
  const player = extractJson(html, "ytInitialPlayerResponse") as PlayerResponse | null;
  if (!player) {
    throw new Error("YouTube did not return player metadata");
  }
  const details = player.videoDetails;
  const status = player.playabilityStatus?.status;
  const reason = player.playabilityStatus?.reason;
  const flags = restrictionFlagsFromStatus(status, reason);
  if (!details) {
    return {
      videoId,
      title: "",
      channel: "",
      durationSeconds: 0,
      publishedAt: "",
      description: "",
      playable: false,
      live: false,
      embeddable: false,
      ...flags,
      error: reason || `YouTube status: ${status || "unknown"}`,
    };
  }

  const micro = player.microformat?.playerMicroformatRenderer;
  const publishedAt = micro?.publishDate || micro?.uploadDate || "";
  const availableCountries = micro?.availableCountries;
  const regionBlocked = Boolean(
    flags.regionBlocked ||
      (Array.isArray(availableCountries) &&
        availableCountries.length > 0 &&
        !availableCountries.includes("IN")),
  );
  const playable = status === "OK" && !flags.ageRestricted && !flags.requiresSignIn;

  return {
    videoId,
    title: details.title ?? "",
    channel: details.author || micro?.ownerChannelName || "",
    durationSeconds: Number(details.lengthSeconds ?? 0),
    publishedAt,
    description: details.shortDescription ?? "",
    defaultAudioLanguage: details.defaultAudioLanguage,
    playable,
    live:
      Boolean(details.isLiveContent) ||
      Boolean(micro?.liveBroadcastDetails?.isLiveNow),
    // Only trust an explicit player flag on the scrape path; callers that need
    // a strict guarantee (Next on ToTT) confirm with checkEmbeddable().
    embeddable:
      typeof player.playabilityStatus?.playableInEmbed === "boolean"
        ? player.playabilityStatus.playableInEmbed
        : undefined,
    ...flags,
    ...(regionBlocked ? { regionBlocked: true } : {}),
    error: playable
      ? undefined
      : reason || `YouTube status: ${status || "unknown"}`,
  };
}

export async function fetchVideoMeta(videoId: string): Promise<VideoMeta> {
  if (!/^[\w-]{11}$/.test(videoId)) throw new Error("invalid YouTube id");
  const key = youtubeApiKey();
  if (key && !youtubeApiCoolingDown()) {
    try {
      const metas = await fetchVideoMetasViaApi([videoId], key);
      const meta = metas.get(videoId);
      if (meta) return meta;
    } catch (error) {
      noteYouTubeApiFailure((error as Error).message);
    }
  }
  return fetchVideoMetaWithFallback(videoId);
}

/**
 * oEmbed is a cheap, independent confirmation that the video can be embedded
 * outside youtube.com. A 401/403 means embedding is blocked.
 */
export async function checkEmbeddable(videoId: string): Promise<boolean | undefined> {
  try {
    const response = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`,
      )}&format=json`,
      {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (response.ok) return true;
    if (response.status === 401 || response.status === 403) return false;
    return undefined;
  } catch {
    return undefined;
  }
}

export type VideoAvailability = {
  status: "ok" | "unavailable" | "unknown";
  reason: string;
};

/**
 * Dead-link check without an API key: YouTube's oEmbed returns 200 for a
 * public, embeddable video; 401/403 when embedding is blocked; 404 when the
 * upload was removed, made private, or taken down. Network/platform errors are
 * "unknown" so they never mark a healthy movie as dead.
 */
export async function checkVideoAvailable(videoId: string): Promise<VideoAvailability> {
  try {
    const response = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`,
      )}&format=json`,
      {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (response.ok) return { status: "ok", reason: "Playable and embeddable" };
    if (response.status === 401 || response.status === 403) {
      return { status: "unavailable", reason: "embedding is disabled for this video" };
    }
    if (response.status === 404) {
      return {
        status: "unavailable",
        reason: "video was removed, made private, or taken down",
      };
    }
    return { status: "unknown", reason: `oEmbed returned ${response.status}` };
  } catch (error) {
    return { status: "unknown", reason: `oEmbed check failed: ${(error as Error).message}` };
  }
}
