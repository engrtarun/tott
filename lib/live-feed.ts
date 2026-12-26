// Shared, browser-safe selection helpers for the live news list.

type LiveLike = { isLive?: boolean };

/**
 * Choose which cards the homepage "News That Matters" rail renders.
 *
 * Shows every currently live channel in priority order (no 20-card cap). If
 * nothing is live right now, fall back to the visible list so the rail is
 * never empty.
 */
export function selectRailItems<T extends LiveLike>(visible: T[]): T[] {
  const live = visible.filter((item) => item.isLive);
  return live.length > 0 ? live : visible;
}

/**
 * Replace one channel in a feed list with a freshly resolved snapshot while
 * keeping the original order. Returns the same array when the channel is not
 * present so React can skip a re-render.
 */
export function mergeFreshLiveChannel<T extends { channelId: string }>(
  channels: T[],
  fresh: T,
): T[] {
  let found = false;
  const next = channels.map((channel) => {
    if (channel.channelId !== fresh.channelId) return channel;
    found = true;
    return fresh;
  });
  return found ? next : channels;
}
