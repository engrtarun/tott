// Priority ordering for Hindi live news channels.
//
// The catalog is curated with pinned broadcasters first, but live status and
// auto-discovery change over time. This explicit ordered top-tier list keeps
// the biggest Hindi news broadcasters ahead of the rest on every surface
// (/live grid, homepage "News That Matters" rail, /api/live and player
// prev/next order) without relying on catalog or seed ordering.

import type { LiveChannel } from "./live-channels.ts";

/**
 * Top-tier Hindi news broadcasters, in display priority order. Keep this list
 * small and stable: it is the explicit ranking the live feed sorts by.
 */
export const TOP_LIVE_CHANNEL_IDS = [
  "aaj-tak",
  "abp-news",
  "abp-live",
  "ndtv-india",
  "news18-india",
  "india-today",
  "zee-news",
  "republic-bharat",
  "times-now-navbharat",
  "tv9-bharatvarsh",
  "india-tv",
  "news-nation",
  "news-24",
  "dd-news",
] as const;

const TOP_INDEX = new Map<string, number>(
  TOP_LIVE_CHANNEL_IDS.map((id, index) => [id, index]),
);

/** Zero-based top-tier rank, or -1 for every other channel. */
export function topLiveChannelRank(id: string | null | undefined): number {
  const rank = id ? TOP_INDEX.get(id) : undefined;
  return rank ?? -1;
}

export function isTopLiveChannel(id: string | null | undefined): boolean {
  return topLiveChannelRank(id) >= 0;
}

/** Compare two channel ids by top-tier status: top channels sort first. */
export function compareTopLivePriority(
  aId: string | null | undefined,
  bId: string | null | undefined,
): number {
  const aRank = topLiveChannelRank(aId);
  const bRank = topLiveChannelRank(bId);
  if (aRank >= 0 && bRank >= 0) return aRank - bRank;
  if (aRank >= 0) return -1;
  if (bRank >= 0) return 1;
  return 0;
}

type RankableLiveChannel = Pick<LiveChannel, "id"> & { isLive?: boolean };

/**
 * Sort tiers:
 *  0 - top-tier channels that are live (by TOP_LIVE_CHANNEL_IDS order)
 *  1 - top-tier channels that are offline (by TOP_LIVE_CHANNEL_IDS order)
 *  2 - every other live channel (catalog order)
 *  3 - remaining offline channels (catalog order)
 */
function liveTier(channel: RankableLiveChannel): number {
  const top = isTopLiveChannel(channel.id);
  if (top) return channel.isLive ? 0 : 1;
  return channel.isLive ? 2 : 3;
}

/** Pure comparator; Array.prototype.sort is stable so catalog order is kept within a tier. */
export function compareLiveChannels<T extends RankableLiveChannel>(a: T, b: T): number {
  const tierDelta = liveTier(a) - liveTier(b);
  if (tierDelta !== 0) return tierDelta;
  if (liveTier(a) <= 1) {
    return topLiveChannelRank(a.id) - topLiveChannelRank(b.id);
  }
  return 0;
}

/** Return a priority-sorted copy of live feed items / channels. */
export function sortLiveChannels<T extends RankableLiveChannel>(channels: T[]): T[] {
  return [...channels].sort(compareLiveChannels);
}
