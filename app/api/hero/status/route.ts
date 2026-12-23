import { NextResponse } from "next/server";
import { isAdminRequest } from "@/lib/admin-auth";
import { getHeroState, getRuns, storageKind } from "@/lib/hero-store";
import { getSettingsView } from "@/lib/settings-store";
import { summarizeHeroSlate } from "@/lib/hero-slate";
import { usesYouTubeApi } from "@/lib/youtube-meta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const [hero, settings, runs] = await Promise.all([
    getHeroState(),
    getSettingsView(),
    getRuns(10),
  ]);

  return NextResponse.json(
    {
      storage: storageKind(),
      // Whether the deployment can see YOUTUBE_API_KEY: without it the
      // refresh falls back to watch-page scraping and burns the Workers
      // subrequest budget on Cloudflare IPs.
      ytApi: usesYouTubeApi(),
      hero: {
        source: hero.source,
        updatedAt: hero.updatedAt,
        count: hero.items.length,
        slate: summarizeHeroSlate(hero.items),
        items: hero.items.map((item) => ({
          id: item.id,
          title: item.title,
          badge: item.badge,
          pinned: item.pin === true,
          youtubeId: item.trailer.youtubeId,
          durationSeconds: item.trailer.durationSeconds,
          verifiedAt: item.trailer.verifiedAt,
          score: item.trailer.score,
          channel: item.trailer.channel,
          stage: item.stage,
          releaseDate: item.releaseDate,
          releaseType: item.releaseType,
          expiresAt: item.expiresAt,
          viewCount: item.trailer.viewCount ?? item.viewCount,
          likeCount: item.trailer.likeCount ?? item.likeCount,
          slateReason: item.slateReason,
        })),
      },
      settings,
      runs,
    },
    { headers: NO_STORE },
  );
}
