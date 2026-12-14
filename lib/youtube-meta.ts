import type { VideoMeta } from "./trailer-verifier";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type PlayerResponse = {
  playabilityStatus?: {
    status?: string;
    reason?: string;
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
      liveBroadcastDetails?: {
        isLiveNow?: boolean;
      };
    };
  };
};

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

async function fetchWatchPage(videoId: string): Promise<string> {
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
      if (!response.ok) throw new Error(`YouTube returned ${response.status}`);
      return await response.text();
    } catch (error) {
      lastError = error as Error;
      if (attempt < 2) await sleep(1000);
    }
  }
  throw lastError ?? new Error("YouTube request failed");
}

/**
 * Reads the public watch page and extracts the same JSON the player uses.
 * No API key needed. Throws when YouTube could not be read, so callers can
 * distinguish "video is bad" from "we could not check right now".
 */
export async function fetchVideoMeta(videoId: string): Promise<VideoMeta> {
  const html = await fetchWatchPage(videoId);
  const player = extractJson(html, "ytInitialPlayerResponse") as PlayerResponse | null;
  if (!player?.videoDetails) {
    throw new Error("YouTube did not return video metadata");
  }

  const details = player.videoDetails;
  const micro = player.microformat?.playerMicroformatRenderer;
  const publishedAt = micro?.publishDate || micro?.uploadDate || "";
  const status = player.playabilityStatus?.status;
  const playable = status === "OK";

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
    embeddable: playable,
    error: playable
      ? undefined
      : player.playabilityStatus?.reason || `YouTube status: ${status || "unknown"}`,
  };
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
