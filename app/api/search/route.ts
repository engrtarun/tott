import { NextResponse } from "next/server";
import staticMovies from "@/data/youtube-movies.json";
import { getMongoClient } from "@/lib/mongodb";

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
  matchedOn: "title" | "director" | "stars" | "genre" | "tag";
};

type StaticMovie = (typeof staticMovies)[number];

/** Lowercase, strip punctuation/diacritics, collapse whitespace. */
function normalize(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Score one haystack against the query.
 * Order matters: prefix beats contains, which beats word-boundary beats fuzzy.
 */
function score(haystackNorm: string, queryNorm: string, queryTokens: string[]): number {
  if (!haystackNorm) return 0;
  if (haystackNorm === queryNorm) return 100;
  if (haystackNorm.startsWith(queryNorm)) return 85;
  if (haystackNorm.includes(` ${queryNorm}`)) return 75;
  if (haystackNorm.includes(queryNorm)) return 60;

  // All query tokens must appear (any order) — "akshay kumar" finds the cast.
  if (queryTokens.length > 1 && queryTokens.every((token) => haystackNorm.includes(token))) {
    return 55;
  }
  // Loose: at least half the tokens, minimum 1.
  const hits = queryTokens.filter((token) => haystackNorm.includes(token)).length;
  if (hits > 0 && hits >= Math.ceil(queryTokens.length / 2)) return 35;
  return 0;
}

function pickBest(
  queryNorm: string,
  queryTokens: string[],
  fields: Array<{ value: unknown; field: SearchHit["matchedOn"] }>,
): { score: number; matchedOn: SearchHit["matchedOn"] } {
  let best = 0;
  let matchedOn: SearchHit["matchedOn"] = "title";
  const weight: Record<SearchHit["matchedOn"], number> = {
    title: 1,
    director: 0.82,
    stars: 0.82,
    genre: 0.7,
    tag: 0.65,
  };
  for (const entry of fields) {
    const raw = Array.isArray(entry.value) ? entry.value.join(" , ") : entry.value;
    const s = score(normalize(raw), queryNorm, queryTokens) * weight[entry.field];
    if (s > best) {
      best = s;
      matchedOn = entry.field;
    }
  }
  return { score: Math.round(best * 100) / 100, matchedOn };
}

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
    const trending: SearchHit[] = (staticMovies as StaticMovie[]).slice(0, 12).map((movie) => ({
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
  const queryTokens = queryNorm.split(" ").filter(Boolean);

  const staticHits: SearchHit[] = [];
  for (const movie of staticMovies as StaticMovie[]) {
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

  const seen = new Set<string>();
  const merged = [...staticHits, ...dbHits]
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .filter((hit) => {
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