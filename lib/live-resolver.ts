// Server-side resolver for YouTube live news streams.
//
// YouTube rotates the video ID of a 24x7 broadcast whenever a stream restarts,
// so embedding a hardcoded video ID eventually shows "Video unavailable".
// This module reads the active live video ID for a channel from its `/live`
// tab (or from the official YouTube Data API when YOUTUBE_API_KEY is set),
// caches it briefly, and only embeds streams flagged `playableInEmbed`.
//
// No Node built-ins: safe to run on Cloudflare Workers via OpenNext.

import { LIVE_CHANNELS, type LiveChannel } from "./live-channels.ts";
import { LIVE_SEED } from "./live-seed.ts";

export type LiveState = {
  videoId: string;
  title: string;
  thumbnail: string;
  resolvedAt: string;
  isLive: boolean;
};

export type LiveFeedItem = LiveChannel & {
  videoId: string | null;
  title: string;
  thumbnail: string | null;
  isLive: boolean;
  resolvedAt: string | null;
  embedUrl: string | null;
};

export type LiveFeed = {
  channels: LiveFeedItem[];
  liveCount: number;
  updatedAt: string | null;
};

const CACHE_TTL_MS = 3 * 60 * 1000;
const FETCH_TIMEOUT_MS = 18_000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type CacheEntry = { state: LiveState | null; fetchedAt: number };
const cache = new Map<string, CacheEntry>();
let cursor = 0;
let activeCatalog: LiveChannel[] = LIVE_CHANNELS;

/** Swap in an auto-discovered catalog at runtime (e.g. cron discovery). */
export function setActiveCatalog(channels: LiveChannel[]): void {
  if (channels.length > 0) activeCatalog = channels;
}

export function getActiveCatalog(): LiveChannel[] {
  return activeCatalog;
}

const seed = LIVE_SEED as {
  updatedAt: string | null;
  states: Record<string, LiveState>;
};

/** Balanced-brace extraction of a `<script>` JSON blob without giant regexes. */
export function parseJsonAssignment(html: string, marker: string): unknown | null {
  const start = html.indexOf(marker);
  if (start === -1) return null;
  const jsonStart = start + marker.length;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = jsonStart; i < html.length && i < jsonStart + 4_000_000; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(jsonStart, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

type PlayerResponse = {
  playabilityStatus?: { status?: string; playableInEmbed?: boolean };
  videoDetails?: {
    videoId?: string;
    title?: string;
    isLive?: boolean;
    channelId?: string;
    thumbnail?: { thumbnails?: Array<{ url?: string }> };
  };
  microformat?: {
    playerMicroformatRenderer?: {
      externalChannelId?: string;
      liveBroadcastDetails?: { isLiveNow?: boolean };
    };
  };
};

/** Validate that the channel has an active, embeddable live broadcast. */
export function parseLivePlayerResponse(html: string): LiveState | null {
  const player = parseJsonAssignment(html, "var ytInitialPlayerResponse = ") as PlayerResponse | null;
  if (!player) return null;
  const status = player.playabilityStatus;
  const details = player.videoDetails;
  const videoId = details?.videoId;
  // `videoDetails.isLive` is the reliable signal; `liveBroadcastDetails.isLiveNow`
  // is absent on some broadcasters even while a live embeddable stream is active.
  if (
    status?.status !== "OK" ||
    status.playableInEmbed !== true ||
    !details?.isLive ||
    !videoId ||
    !/^[A-Za-z0-9_-]{11}$/.test(videoId)
  ) {
    return null;
  }
  const thumbnails = details.thumbnail?.thumbnails ?? [];
  return {
    videoId,
    title: details.title || "Live",
    thumbnail:
      thumbnails.at(-1)?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    resolvedAt: new Date().toISOString(),
    isLive: true,
  };
}

function getApiKey(): string | undefined {
  try {
    return typeof process !== "undefined" ? process.env?.YOUTUBE_API_KEY : undefined;
  } catch {
    return undefined;
  }
}

/** Official Data API path (100 quota units/call) for single-channel refresh. */
async function resolveViaApi(channel: LiveChannel): Promise<LiveState | null> {
  const key = getApiKey();
  if (!key) return null;
  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.searchParams.set("part", "id");
  url.searchParams.set("eventType", "live");
  url.searchParams.set("type", "video");
  url.searchParams.set("channelId", channel.channelId);
  url.searchParams.set("maxResults", "1");
  url.searchParams.set("key", key);
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) return null;
  const data = (await res.json()) as { items?: Array<{ id?: { videoId?: string } }> };
  const videoId = data.items?.[0]?.id?.videoId;
  if (!videoId) return null;
  return {
    videoId,
    title: `${channel.name} LIVE`,
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    resolvedAt: new Date().toISOString(),
    isLive: true,
  };
}

export async function resolveLiveChannel(
  channel: LiveChannel,
  options: { force?: boolean; preferApi?: boolean } = {},
): Promise<LiveState | null> {
  const cached = cache.get(channel.channelId);
  if (
    !options.force &&
    cached &&
    Date.now() - cached.fetchedAt < CACHE_TTL_MS
  ) {
    return cached.state;
  }

  let state: LiveState | null = null;
  try {
    if (options.preferApi && getApiKey()) {
      state = await resolveViaApi(channel);
    }
    if (!state) {
      // Channel-ID URL is more stable than vanity handles and avoids the
      // intermittent 404s YouTube serves on `/@handle/live` under load.
      const urls = [
        `https://www.youtube.com/channel/${channel.channelId}/live`,
        `https://www.youtube.com/${channel.handle.replace(/^@/, "")}/live`,
      ];
      for (const url of urls) {
        for (let attempt = 0; attempt < 2 && !state; attempt++) {
          try {
            const res = await fetch(url, {
              headers: {
                "user-agent": USER_AGENT,
                "accept-language": "hi-IN,hi;q=0.9,en-IN;q=0.8,en;q=0.7",
              },
              signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            });
            if (!res.ok) break;
            state = parseLivePlayerResponse(await res.text());
          } catch {
            // Retry once (e.g. transient IPv6 connect timeout), then next URL.
          }
        }
        if (state) break;
      }
    }
  } catch {
    state = null;
  }

  cache.set(channel.channelId, { state, fetchedAt: Date.now() });
  return state;
}

function toFeedItem(channel: LiveChannel, state: LiveState | null): LiveFeedItem {
  const videoId = state?.videoId ?? null;
  return {
    ...channel,
    videoId,
    title: state?.title || `${channel.name} Live`,
    thumbnail: state?.thumbnail || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null),
    isLive: Boolean(state?.isLive),
    resolvedAt: state?.resolvedAt ?? null,
    embedUrl: videoId
      ? `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&playsinline=1&rel=0&hl=hi&modestbranding=1`
      : null,
  };
}

function stateFor(channel: LiveChannel): LiveState | null {
  const cached = cache.get(channel.channelId);
  if (cached) return cached.state;
  const seeded = seed.states?.[channel.channelId];
  if (seeded?.videoId) return { ...seeded, isLive: true };
  return null;
}

/**
 * Build the full 50-channel feed. Each call refreshes up to `refreshCount`
 * stale channels round-robin so a busy feed stays accurate without waiting on
 * 50 network requests per page load.
 */
export async function getLiveFeed(refreshCount = 0): Promise<LiveFeed> {
  if (refreshCount > 0) {
    const stale = activeCatalog.filter((channel) => {
      const entry = cache.get(channel.channelId);
      return !entry || Date.now() - entry.fetchedAt > CACHE_TTL_MS;
    });
    const batch: LiveChannel[] = [];
    for (let i = 0; i < Math.min(refreshCount, stale.length); i++) {
      batch.push(stale[(cursor + i) % stale.length]);
    }
    cursor = (cursor + batch.length) % Math.max(activeCatalog.length, 1);
    // Small concurrency keeps Cloudflare Worker subrequests bounded.
    const workers = Array.from({ length: Math.min(3, batch.length) }, async () => {
      while (batch.length) {
        const channel = batch.shift();
        if (channel) await resolveLiveChannel(channel);
      }
    });
    await Promise.all(workers);
  }

  const channels = activeCatalog.map((channel) => toFeedItem(channel, stateFor(channel)));
  return {
    channels,
    liveCount: channels.filter((item) => item.isLive).length,
    updatedAt: seed.updatedAt ?? null,
  };
}

export async function refreshSingleChannel(
  channelId: string,
  preferApi = false,
): Promise<LiveFeedItem | null> {
  const channel = activeCatalog.find((c) => c.channelId === channelId || c.id === channelId);
  if (!channel) return null;
  const state = await resolveLiveChannel(channel, { force: true, preferApi });
  return toFeedItem(channel, state);
}
