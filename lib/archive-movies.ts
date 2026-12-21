// The full newest-first movie archive behind the Latest Releases strip and
// its /page/N continuations. MongoDB (newest first) first, static catalog
// after — the same merge the homepage has always used.

import jsonMovies from "@/data/youtube-movies.json";
import { isMovieHidden } from "@/lib/dead-link";
import { getMovieHealth } from "@/lib/movie-health";
import { getMongoClient } from "@/lib/mongodb";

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
        genre: "TOTT",
      }));
    } catch (error) {
      console.error("Failed to fetch movies from DB:", error);
    }
  }

  const health = await getMovieHealth();
  return [...dbMovies, ...jsonMovies].filter((movie) => !isMovieHidden(health[movie.id]));
}
