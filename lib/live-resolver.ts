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
import { sortLiveChannels } from "./live-priority.ts";
import { liveThumbnailUrl } from "./live-thumbnails.ts";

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
// Keep a single YouTube scrape bounded: worst case two URLs x 7s = 14s, far
// below the old 4-attempt x 18s = 72s chain that froze player clicks.
const FETCH_TIMEOUT_MS = 7_000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

type CacheEntry = { state: LiveState | null; fetchedAt: number };
const cache = new Map<string, CacheEntry>();
/** One in-flight resolution per channel so concurrent clicks share a request. */
const inflight = new Map<string, Promise<LiveState | null>>();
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
      liveThumbnailUrl(videoId, thumbnails.at(-1)?.url) ??
      `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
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
    thumbnail:
      liveThumbnailUrl(videoId) ?? `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
    resolvedAt: new Date().toISOString(),
    isLive: true,
  };
}

async function fetchLiveState(
  channel: LiveChannel,
  options: { preferApi?: boolean },
): Promise<LiveState | null> {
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
        try {
          const res = await fetch(url, {
            headers: {
              "user-agent": USER_AGENT,
              "accept-language": "hi-IN,hi;q=0.9,en-IN;q=0.8,en;q=0.7",
            },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          });
          if (!res.ok) continue;
          state = parseLivePlayerResponse(await res.text());
          if (state) break;
        } catch {
          // Network/abort error: try the next URL, never loop indefinitely.
        }
      }
    }
  } catch {
    state = null;
  }
  return state;
}

/** True when the channel has no fresh in-memory resolution. */
export function channelNeedsRefresh(channelId: string, now = Date.now()): boolean {
  const cached = cache.get(channelId);
  if (!cached) return true;
  if (cached.state === null) return now - cached.fetchedAt >= CACHE_TTL_MS;
  return now - cached.fetchedAt >= CACHE_TTL_MS;
}

export function getCachedLiveState(channelId: string): LiveState | null | undefined {
  return cache.get(channelId)?.state;
}

/**
 * Resolve a channel's current live stream.
 *
 * - Fresh cache hits return immediately.
 * - Stale cache hits are served immediately (SWR) and revalidated in the
 *   background; callers that need the refresh to outlive the response should
 *   also schedule `refreshChannelIfStale` in `after()`.
 * - Concurrent resolutions of the same channel share one promise (in-flight
 *   dedupe), including forced refreshes.
 */
export async function resolveLiveChannel(
  channel: LiveChannel,
  options: { force?: boolean; preferApi?: boolean; backgroundRefresh?: boolean } = {},
): Promise<LiveState | null> {
  const key = channel.channelId;
  const cached = cache.get(key);
  if (!options.force && cached) {
    if (channelNeedsRefresh(key) && options.backgroundRefresh !== false) {
      void refreshChannelIfStale(channel, { preferApi: options.preferApi }).catch(
        () => null,
      );
    }
    return cached.state;
  }

  const existing = inflight.get(key);
  if (existing) return existing;

  const pending = fetchLiveState(channel, options)
    .then((state) => {
      cache.set(key, { state, fetchedAt: Date.now() });
      return state;
    })
    .catch(() => {
      const previous = cache.get(key);
      if (previous) return previous.state;
      cache.set(key, { state: null, fetchedAt: Date.now() });
      return null;
    })
    .finally(() => {
      if (inflight.get(key) === pending) inflight.delete(key);
    });
  inflight.set(key, pending);
  return pending;
}

/**
 * Force-refresh one channel only when its cache entry is missing or stale.
 * Safe to await inside `after()` because fresh entries return synchronously.
 */
export function refreshChannelIfStale(
  channel: LiveChannel,
  options: { preferApi?: boolean } = {},
): Promise<LiveState | null> {
  const cached = cache.get(channel.channelId);
  if (cached && !channelNeedsRefresh(channel.channelId)) {
    return Promise.resolve(cached.state);
  }
  return resolveLiveChannel(channel, { force: true, preferApi: options.preferApi });
}

function toFeedItem(channel: LiveChannel, state: LiveState | null): LiveFeedItem {
  const videoId = state?.videoId ?? null;
  return {
    ...channel,
    videoId,
    title: state?.title || `${channel.name} Live`,
    thumbnail: liveThumbnailUrl(videoId, state?.thumbnail),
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
 * Refresh up to `refreshCount` stale channels round-robin with bounded
 * concurrency so a busy feed stays accurate without waiting on 200 network
 * requests per page load. Returns the number of channels attempted.
 */
export async function refreshLiveFeedBatch(refreshCount = 4): Promise<number> {
  if (refreshCount <= 0) return 0;
  const catalog = activeCatalog;
  const stale = catalog.filter((channel) => {
    const entry = cache.get(channel.channelId);
    return !entry || Date.now() - entry.fetchedAt > CACHE_TTL_MS;
  });
  if (stale.length === 0) return 0;
  const batch: LiveChannel[] = [];
  for (let i = 0; i < Math.min(refreshCount, stale.length); i++) {
    batch.push(stale[(cursor + i) % stale.length]);
  }
  cursor = (cursor + batch.length) % Math.max(catalog.length, 1);
  let refreshed = 0;
  // Small concurrency keeps Cloudflare Worker subrequests bounded.
  const workers = Array.from({ length: Math.min(3, batch.length) }, async () => {
    while (batch.length) {
      const channel = batch.shift();
      if (!channel) continue;
      await resolveLiveChannel(channel, { force: true });
      refreshed += 1;
    }
  });
  await Promise.all(workers);
  return refreshed;
}

/**
 * Build the full 200-channel feed. With `refreshCount > 0` it waits for a
 * rolling batch refresh; with 0 it returns the in-memory/seed snapshot
 * immediately (no network) so pages never block on YouTube.
 */
export async function getLiveFeed(refreshCount = 0): Promise<LiveFeed> {
  if (refreshCount > 0) {
    await refreshLiveFeedBatch(refreshCount);
  }

  const channels = sortLiveChannels(
    activeCatalog.map((channel) => toFeedItem(channel, stateFor(channel))),
  );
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
