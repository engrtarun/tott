import { NextResponse } from "next/server";
import staticMovies from "@/data/youtube-movies.json";
import { isMovieHidden } from "@/lib/dead-link";
import { getMovieHealth } from "@/lib/movie-health";
import { getMongoClient } from "@/lib/mongodb";
import { normalize, pickBest, tokenize } from "@/lib/search-rank";
import type { MatchField } from "@/lib/search-rank";
import { loadPublishedQueueMovies } from "@/lib/upcoming-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type SearchHit = {
  id: string;
  title: string;
  year?: string | number;
  poster?: string;
  tags?: string[];
  quality?: string;
  genre?: string;
  director?: string;
  stars?: string;
  /** Higher is better; used for ordering and for the highlighted match field. */
  score: number;
  matchedOn: MatchField;
};

type StaticMovie = (typeof staticMovies)[number];

async function searchDb(queryNorm: string, queryTokens: string[]): Promise<SearchHit[]> {
  if (!process.env.MONGODB_URI) return [];
  try {
    const client = await getMongoClient();
    const raw = await client
      .db("tott_movies")
      .collection("movies")
      .find({})
      .limit(400)
      .toArray();

    const hits: SearchHit[] = [];
    for (const doc of raw) {
      const { score: s, matchedOn } = pickBest(queryNorm, queryTokens, [
        { value: doc.title, field: "title" },
        { value: doc.director, field: "director" },
        { value: doc.stars, field: "stars" },
        { value: doc.tags, field: "tag" },
        { value: doc.qualityBadges, field: "tag" },
      ]);
      if (s <= 0) continue;
      hits.push({
        id: doc._id.toString(),
        title: doc.title || "Untitled",
        year: doc.year || "",
        poster: doc.thumbnailUrl || "",
        tags: Array.isArray(doc.tags) ? doc.tags : [],
        quality: doc.qualityBadges?.[0] || "HD",
        director: doc.director,
        stars: doc.stars,
        score: s,
        matchedOn,
      });
    }
    return hits;
  } catch (error) {
    // Search must stay fast and silent; DB trouble degrades to static results.
    console.error("Search DB error:", error);
    return [];
  }
}

export async function GET(request: Request) {
  const started = Date.now();
  const { searchParams } = new URL(request.url);
  const rawQuery = (searchParams.get("q") ?? "").slice(0, 80);

  const queryNorm = normalize(rawQuery);
  if (!queryNorm) {
    // No query: return a stable "Top searches" shelf instead of an empty list.
    const health = await getMovieHealth();
    const trending: SearchHit[] = (staticMovies as StaticMovie[])
      .filter((movie) => !isMovieHidden(health[movie.id]))
      .slice(0, 12)
      .map((movie) => ({
      id: movie.id,
      title: movie.title,
      year: movie.year,
      poster: movie.poster,
      tags: movie.tags,
      quality: movie.quality,
      genre: movie.genre,
      director: movie.director,
      stars: movie.stars,
      score: 0,
      matchedOn: "title",
    }));
    return NextResponse.json(
      { query: "", hits: trending, tookMs: Date.now() - started },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  const queryTokens = tokenize(queryNorm);
  const health = await getMovieHealth();

  const staticHits: SearchHit[] = [];
  for (const movie of staticMovies as StaticMovie[]) {
    if (isMovieHidden(health[movie.id])) continue;
    const { score: s, matchedOn } = pickBest(queryNorm, queryTokens, [
      { value: movie.title, field: "title" },
      { value: movie.director, field: "director" },
      { value: movie.stars, field: "stars" },
      { value: movie.genre, field: "genre" },
      { value: movie.tags, field: "tag" },
    ]);
    if (s <= 0) continue;
    staticHits.push({
      id: movie.id,
      title: movie.title,
      year: movie.year,
      poster: movie.poster,
      tags: movie.tags,
      quality: movie.quality,
      genre: movie.genre,
      director: movie.director,
      stars: movie.stars,
      score: s,
      matchedOn,
    });
  }

  const dbHits = await searchDb(queryNorm, queryTokens);

  // "Next on ToTT" movies that were published on the GitHub/dev-file tier are
  // not in the Mongo `movies` collection; search the published queue rows too
  // (duplicates on the Mongo tier are removed by id below).
  const queueHits: SearchHit[] = [];
  try {
    for (const movie of await loadPublishedQueueMovies()) {
      const { score: s, matchedOn } = pickBest(queryNorm, queryTokens, [
        { value: movie.title, field: "title" },
        { value: movie.director, field: "director" },
        { value: movie.stars, field: "stars" },
        { value: movie.genre, field: "genre" },
        { value: movie.tags, field: "tag" },
      ]);
      if (s <= 0) continue;
      queueHits.push({
        id: movie.id,
        title: movie.title,
        year: movie.year,
        poster: movie.poster,
        tags: movie.tags,
        quality: movie.quality,
        genre: movie.genre,
        director: movie.director,
        stars: movie.stars,
        score: s,
        matchedOn,
      });
    }
  } catch (error) {
    console.warn("Search queue rows could not be read:", (error as Error).message);
  }

  const seen = new Set<string>();
  const merged = [...staticHits, ...dbHits, ...queueHits]
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .filter((hit) => {
      // Dead-link hides and movie-audit unlists apply to every source.
      if (isMovieHidden(health[hit.id])) return false;
      if (seen.has(hit.id)) return false;
      seen.add(hit.id);
      return true;
    })
    .slice(0, 24);

  return NextResponse.json(
    { query: rawQuery, hits: merged, tookMs: Date.now() - started },
    { headers: { "Cache-Control": "no-store" } },
  );
}