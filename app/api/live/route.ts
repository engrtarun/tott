import { getLiveFeed, refreshSingleChannel, setActiveCatalog } from "@/lib/live-resolver";
import { discoverHindiNewsChannels } from "@/lib/live-discovery";
import { isCronRequest } from "@/lib/cron-auth";
import { isAdminRequest } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * GET /api/live                 -> 50 Hindi live news channels with current video IDs
 * GET /api/live?refresh=1       -> refresh a rolling batch of stale channels
 * GET /api/live?channel=<id|UC> -> single channel state
 * GET /api/live?channel=<id|UC>&refresh=1 -> force-resolve that one channel
 * GET /api/live?discover=1      -> auto-discover Hindi live channels (cron/admin only)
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
      const result = await discoverHindiNewsChannels(50);
      setActiveCatalog(result.channels);
      const feed = await getLiveFeed(0);
      return Response.json(
        { ...feed, autoDiscovered: result.discoveredCount, checkedAt: result.checkedAt },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (channel) {
      const item = force
        ? await refreshSingleChannel(channel, true)
        : (await getLiveFeed(0)).channels.find(
            (c) => c.channelId === channel || c.id === channel,
          ) ?? null;
      if (!item) {
        return Response.json({ error: "Channel not found" }, { status: 404 });
      }
      return Response.json(
        { channel: item },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const refreshCount = force ? 12 : 4;
    const feed = await getLiveFeed(refreshCount);
    return Response.json(feed, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120" },
    });
  } catch {
    return Response.json(
      { error: "Unable to resolve live feeds right now" },
      { status: 502 },
    );
  }
}
