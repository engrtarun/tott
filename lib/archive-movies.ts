// The full newest-first movie archive behind the Latest Releases strip and
// its /page/N continuations. MongoDB (newest first) first, published "Next on
// ToTT" queue rows, then the static catalog - the same merge the homepage has
// always used.

import jsonMovies from "@/data/youtube-movies.json";
import { withBollywoodClassicsTag } from "@/lib/bollywood-classics";
import { isMovieHidden } from "@/lib/dead-link";
import { getMovieHealth } from "@/lib/movie-health";
import { getMongoClient } from "@/lib/mongodb";
import { loadPublishedQueueMovies } from "@/lib/upcoming-store";
import { videoIdFromCatalogId, youtubeIdFromUrl } from "@/lib/video-id";

export type ArchiveMovie = {
  id: string;
  title: string;
  year?: string | number;
  poster?: string;
  tags?: string[];
  quality?: string;
  genre?: string;
  director?: string;
  stars?: string;
  /** Playable YouTube id resolved from the row's watch URL / video id. */
  youtubeId?: string;
};

export async function loadArchiveMovies(): Promise<ArchiveMovie[]> {
  let dbMovies: ArchiveMovie[] = [];
  if (process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      const db = client.db("tott_movies");
      const rawMovies = await db.collection("movies").find({}).sort({ createdAt: -1 }).toArray();

      dbMovies = rawMovies.map((m) => ({
        id: m._id.toString(),
        title: m.title || "Untitled",
        year: m.year || "",
        poster: m.thumbnailUrl || "",
        tags: m.tags || [],
        quality: (m.qualityBadges && m.qualityBadges.length > 0) ? m.qualityBadges[0] : "HD",
        genre: m.genre || "TOTT",
        director: m.director || "",
        stars: m.stars || "",
        youtubeId: youtubeIdFromUrl(m.watchUrl) || undefined,
      }));
    } catch (error) {
      console.error("Failed to fetch movies from DB:", error);
    }
  }

  let queueMovies: ArchiveMovie[] = [];
  try {
    queueMovies = (await loadPublishedQueueMovies()).map((movie) => ({
      id: movie.id,
      title: movie.title,
      year: movie.year,
      poster: movie.poster,
      tags: movie.tags,
      quality: movie.quality,
      genre: movie.genre || "TOTT",
      director: movie.director || "",
      stars: movie.stars || "",
      youtubeId: movie.movieVideoId || undefined,
    }));
  } catch (error) {
    console.warn("Published queue movies could not be read:", (error as Error).message);
  }

  const staticMovies: ArchiveMovie[] = jsonMovies.map((movie) => ({
    ...movie,
    youtubeId: videoIdFromCatalogId(movie.id),
  }));

  const seen = new Set<string>();
  const merged: ArchiveMovie[] = [];
  for (const movie of [...dbMovies, ...queueMovies, ...staticMovies]) {
    if (seen.has(movie.id)) continue;
    seen.add(movie.id);
    merged.push(movie);
  }

  const health = await getMovieHealth();
  return merged
    .map((movie) => withBollywoodClassicsTag(movie))
    .filter((movie) => !isMovieHidden(health[movie.id]));
}
