import { after } from "next/server";
import {
  channelNeedsRefresh,
  getActiveCatalog,
  getLiveFeed,
  refreshChannelIfStale,
  refreshLiveFeedBatch,
  refreshSingleChannel,
  setActiveCatalog,
} from "@/lib/live-resolver";
import { discoverHindiNewsChannels } from "@/lib/live-discovery";
import { LIVE_CHANNELS } from "@/lib/live-channels";
import { isCronRequest } from "@/lib/cron-auth";
import { isAdminRequest } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SNAPSHOT_CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120",
};
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

/**
 * GET /api/live                 -> 200 Hindi live news channels snapshot (instant, SWR)
 * GET /api/live?refresh=1       -> refresh a small rolling batch of stale channels
 * GET /api/live?channel=<id|UC> -> single channel snapshot (instant, SWR)
 * GET /api/live?channel=<id|UC>&refresh=1 -> force-resolve that one channel
 * GET /api/live?discover=1[&limit=N]      -> auto-discover Hindi live channels (cron/admin only)
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const channel = url.searchParams.get("channel");
  const force = url.searchParams.get("refresh") === "1";
  const discover = url.searchParams.get("discover") === "1";

  try {
    if (discover) {
      if (!isCronRequest(request) && !isAdminRequest(request)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const requestedLimit = Number(url.searchParams.get("limit") ?? LIVE_CHANNELS.length);
      const discoverLimit = Number.isFinite(requestedLimit)
        ? Math.max(1, Math.min(LIVE_CHANNELS.length, Math.round(requestedLimit)))
        : LIVE_CHANNELS.length;
      const result = await discoverHindiNewsChannels(discoverLimit);
      setActiveCatalog(result.channels);
      const feed = await getLiveFeed(0);
      return Response.json(
        { ...feed, autoDiscovered: result.discoveredCount, checkedAt: result.checkedAt },
        { headers: NO_STORE_HEADERS },
      );
    }

    if (channel) {
      const target = getActiveCatalog().find(
        (c) => c.channelId === channel || c.id === channel,
      );
      if (!target) {
        return Response.json({ error: "Channel not found" }, { status: 404 });
      }

      if (force) {
        const item = await refreshSingleChannel(channel, true);
        if (!item) {
          return Response.json({ error: "Channel not found" }, { status: 404 });
        }
        return Response.json({ channel: item }, { headers: NO_STORE_HEADERS });
      }

      const feed = await getLiveFeed(0);
      const item = feed.channels.find(
        (c) => c.channelId === channel || c.id === channel,
      );
      if (!item) {
        return Response.json({ error: "Channel not found" }, { status: 404 });
      }
      // Stale-while-revalidate: answer from cache/seed right away and refresh
      // this channel once the response has been sent.
      if (channelNeedsRefresh(target.channelId)) {
        after(async () => {
          try {
            await refreshChannelIfStale(target);
          } catch {
            // Background refresh failure must never affect the response.
          }
        });
      }
      return Response.json({ channel: item }, { headers: SNAPSHOT_CACHE_HEADERS });
    }

    if (force) {
      // Explicit manual refresh waits for a small rolling batch (4 channels,
      // bounded concurrency) instead of the old 12-channel force storm.
      const feed = await getLiveFeed(4);
      return Response.json(feed, { headers: NO_STORE_HEADERS });
    }

    const feed = await getLiveFeed(0);
    // Keep the snapshot warm without blocking this request on YouTube.
    after(async () => {
      try {
        await refreshLiveFeedBatch(4);
      } catch {
        // Best-effort warm-up only.
      }
    });
    return Response.json(feed, { headers: SNAPSHOT_CACHE_HEADERS });
  } catch {
    return Response.json(
      { error: "Unable to resolve live feeds right now" },
      { status: 502 },
    );
  }
}
