import { NextResponse } from "next/server";
import { loadArchiveMovies } from "@/lib/archive-movies";
import { getLiveFeed } from "@/lib/live-resolver";
import {
  buildLiveRelatedItems,
  type LiveRecMovie,
  type LiveRelatedItem,
} from "@/lib/live-recommendations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 20;

/**
 * "More like this" candidates for a live news channel.
 *
 * Returns a mixed slate of similar Hindi news channels (clicking swaps the
 * stream in place) plus movie suggestions matched to the channel's region and
 * the current bulletin's topics. The client hook re-ranks this static slate
 * with simplebandit using live watch history + movie taste.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = (url.searchParams.get("id") || "").trim();
  if (!id) {
    return NextResponse.json({ error: "id is required" }, { status: 400 });
  }
  const requestedLimit = Number(url.searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(4, Math.min(MAX_LIMIT, Math.round(requestedLimit)))
    : DEFAULT_LIMIT;
  const newsLimit = Math.max(2, Math.round(limit * 0.6));
  const movieLimit = Math.max(2, limit - newsLimit);

  try {
    const feed = await getLiveFeed(0);
    const current = feed.channels.find(
      (item) => item.id === id || item.channelId === id,
    );
    if (!current) {
      return NextResponse.json({ error: "Channel not found" }, { status: 404 });
    }

    // Real live bulletin titles add breaking-news topics to candidate profiles.
    const candidateTitles: Record<string, string> = {};
    for (const item of feed.channels) {
      if (item.id === current.id) continue;
      if (item.isLive && item.title) candidateTitles[item.channelId] = item.title;
    }

    const archive = await loadArchiveMovies();
    const movies: LiveRecMovie[] = archive
      .filter((movie) => Boolean(movie.id && movie.title && movie.youtubeId))
      .map((movie) => ({
        id: movie.id,
        title: movie.title,
        year: movie.year,
        poster: movie.poster,
        tags: movie.tags ?? [],
        genre: movie.genre,
        youtubeId: movie.youtubeId,
        description: (movie as { description?: string }).description,
      }));

    const feedById = new Map(feed.channels.map((item) => [item.id, item]));
    const items: LiveRelatedItem[] = buildLiveRelatedItems({
      current,
      catalog: feed.channels,
      movies,
      currentTitle: current.isLive ? current.title : "",
      candidateTitles,
      newsLimit,
      movieLimit,
    }).map((item) => {
      if (item.kind !== "news") return item;
      const liveItem = feedById.get(item.id);
      if (!liveItem) return item;
      return {
        ...item,
        live: liveItem.isLive,
        thumbnail: liveItem.thumbnail,
        feedItem: {
          videoId: liveItem.videoId,
          title: liveItem.title,
          thumbnail: liveItem.thumbnail,
          logo: liveItem.logo ?? null,
          isLive: liveItem.isLive,
          resolvedAt: liveItem.resolvedAt,
          embedUrl: liveItem.embedUrl,
        },
      };
    });

    return NextResponse.json(
      {
        current: {
          id: current.id,
          channelId: current.channelId,
          name: current.name,
        },
        items,
      },
      {
        headers: {
          "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
        },
      },
    );
  } catch (error) {
    console.error("Live related lookup failed:", error);
    return NextResponse.json({ items: [] });
  }
}
