import React from "react";
import movies from "@/data/youtube-movies.json";
import Image from "next/image";
import { notFound } from "next/navigation";
import { ObjectId } from "mongodb";
import MoviePlayer from "./MoviePlayer";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { getMongoClient } from "@/lib/mongodb";
import { getHeroItems } from "@/lib/hero-store";
import { isMovieHidden } from "@/lib/dead-link";
import { getMovieHealth } from "@/lib/movie-health";
import { catalogPosterFallback, videoIdFromCatalogId } from "@/lib/video-id";
import { loadPublishedQueueMovies } from "@/lib/upcoming-store";
import { loadArchiveMovies } from "@/lib/archive-movies";
import { getRelatedMovies, type RecMovie } from "@/lib/recommendations";
import RelatedMovies from "@/components/RelatedMovies";
import type { PlayerRelatedMovie } from "@/components/player/types";

export const dynamic = "force-dynamic";

type DbMovie = {
  _id: ObjectId | string;
  title?: string;
  year?: string | number;
  description?: string;
  tags?: string[];
  qualityBadges?: string[];
  trailerUrl?: string;
  watchUrl?: string;
  thumbnailUrl?: string;
  director?: string;
  stars?: string;
  genre?: string;
};

function youtubeIdFromUrl(value?: string): string {
  if (!value) return "";
  const match = value.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/);
  if (match) return match[1];
  return /^[\w-]{11}$/.test(value) ? value : "";
}

export default async function MovieDetails({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const staticMovie = movies.find((m) => m.id === id);

  // Cards for admin-added movies link to their MongoDB ObjectId, so look
  // those up here instead of sending every one of them to a 404 page.
  // "Next on ToTT" movies use their queue id as the Mongo _id, so also try
  // the raw string id.
  let dbMovie: DbMovie | null = null;
  if (!staticMovie && process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      const moviesCollection = client.db("tott_movies").collection<DbMovie>("movies");
      if (ObjectId.isValid(id)) {
        dbMovie = await moviesCollection.findOne({ _id: new ObjectId(id) });
      }
      if (!dbMovie) {
        dbMovie = await moviesCollection.findOne({ _id: id } as never);
      }
    } catch (error) {
      console.error("Movie lookup failed:", error);
    }
  }

  // Hero slides are curated at runtime and may feature titles that are not in
  // the static catalog yet. Resolve those here so the hero's Play / More Info
  // buttons open a real page instead of a 404.
  const heroItem =
    !staticMovie && !dbMovie
      ? (await getHeroItems()).find((item) => item.id === id)
      : undefined;

  // On the GitHub/dev-file tiers a published "Next on ToTT" queue row is the
  // catalog, so resolve the detail page from the queue when Mongo is absent.
  const queueMovie =
    !staticMovie && !dbMovie && !heroItem
      ? (await loadPublishedQueueMovies()).find((item) => item.id === id)
      : undefined;

  if (!staticMovie && !dbMovie && !heroItem && !queueMovie) notFound();

  // The link monitor and the movie audit hide titles from users: dead links
  // with no replacement, admin decisions and audit unlists (no watch link /
  // English-only / misleading) all live on the health entry, keyed by the
  // route id — catalogue id, Mongo _id, queue id or hero id alike.
  const health = await getMovieHealth();
  const healthEntry = health[id];
  if (isMovieHidden(healthEntry)) notFound();

  const movie = staticMovie
    ? {
        title: staticMovie.title,
        year: staticMovie.year,
        poster: staticMovie.poster || catalogPosterFallback(staticMovie.id),
        tagline: staticMovie.tagline || "",
        tags: staticMovie.tags ?? [],
        description: staticMovie.description || "",
        director: staticMovie.director || "",
        stars: staticMovie.stars || "",
        quality: staticMovie.quality || "HD",
      }
    : dbMovie
      ? {
          title: dbMovie.title || "Untitled",
          year: dbMovie.year || "",
          poster: dbMovie.thumbnailUrl || "",
          tagline: "",
          tags: dbMovie.tags ?? [],
          description: dbMovie.description || "",
          director: dbMovie.director || "",
          stars: dbMovie.stars || "",
          quality: dbMovie.qualityBadges?.[0] || "HD",
        }
      : queueMovie
        ? {
            title: queueMovie.title,
            year: queueMovie.year,
            poster: queueMovie.poster,
            tagline: "",
            tags: queueMovie.tags,
            description: queueMovie.description,
            director: queueMovie.director,
            stars: queueMovie.stars,
            quality: queueMovie.quality,
          }
        : {
            title: heroItem!.title,
            year: heroItem!.year ?? "",
            poster:
              heroItem!.poster ||
              `https://i.ytimg.com/vi/${heroItem!.trailer.youtubeId}/maxresdefault.jpg`,
            tagline: heroItem!.synopsis ?? "",
            tags: heroItem!.tags ?? [],
            description: heroItem!.synopsis ?? "",
            director: heroItem!.director ?? "",
            stars: heroItem!.stars ?? "",
            quality: "4K",
          };

  const youtubeId = staticMovie
    ? healthEntry?.replacement?.videoId ?? videoIdFromCatalogId(staticMovie.id)
    : dbMovie
      ? youtubeIdFromUrl(dbMovie.watchUrl)
      : queueMovie
        ? queueMovie.movieVideoId
        : heroItem!.trailer.youtubeId;
  const trailerId = staticMovie
    ? staticMovie.trailerId || ""
    : dbMovie
      ? youtubeIdFromUrl(dbMovie.trailerUrl)
      : queueMovie
        ? queueMovie.trailerVideoId
        : heroItem!.trailer.youtubeId;

  const genre =
    staticMovie?.genre ||
    dbMovie?.genre ||
    queueMovie?.genre ||
    movie.tags[0] ||
    "";

  // "More like this": static TF-IDF + overlap similarity over the playable
  // archive (plus current page metadata when it isn't a catalog row itself).
  let relatedMovies: PlayerRelatedMovie[] = [];
  try {
    const archive = await loadArchiveMovies();
    const catalog: RecMovie[] = archive
      .filter((entry) => Boolean(entry.id && entry.title && entry.youtubeId))
      .map((entry) => ({
        id: entry.id,
        title: entry.title,
        year: entry.year,
        poster: entry.poster,
        tags: entry.tags ?? [],
        genre: entry.genre,
        youtubeId: entry.youtubeId,
        director: entry.director,
        stars: entry.stars,
        quality: entry.quality,
      }));
    const currentRec: RecMovie = {
      id,
      title: movie.title,
      year: movie.year,
      poster: movie.poster,
      tags: movie.tags,
      genre,
      youtubeId,
      director: movie.director,
      stars: movie.stars,
      quality: movie.quality,
    };
    relatedMovies = getRelatedMovies(catalog, id, {
      limit: 12,
      current: catalog.some((entry) => entry.id === id) ? undefined : currentRec,
    })
      .filter((entry) => Boolean(entry.youtubeId) && entry.youtubeId !== youtubeId)
      .map((entry) => ({
        id: entry.id,
        title: entry.title,
        year: entry.year,
        poster: entry.poster,
        tags: entry.tags,
        genre: entry.genre,
        youtubeId: entry.youtubeId as string,
        similarity: entry.similarity,
        reason: entry.reason,
      }));
  } catch (error) {
    console.warn("Related movies unavailable:", (error as Error).message);
  }

  return (
    <main className="relative min-h-screen bg-[var(--background)] text-[var(--foreground)] pb-20">
      <Header />

      {/* Ambient backdrop: the poster bleeding colour behind the page head */}
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[460px] overflow-hidden pointer-events-none">
        <div
          className="absolute inset-0 blur-[64px] saturate-[1.6] scale-110 opacity-45"
          style={{
            backgroundImage: `url(${movie.poster || `https://img.youtube.com/vi/${youtubeId}/maxresdefault.jpg`})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center top',
            WebkitMaskImage: 'linear-gradient(to bottom, black 0%, transparent 100%)',
            maskImage: 'linear-gradient(to bottom, black 0%, transparent 100%)',
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-[var(--background)]" />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 md:px-8 py-8 md:py-12">
        <div className="flex flex-col md:flex-row gap-8 lg:gap-12">

          {/* Left Column: Poster */}
          <div className="w-full md:w-1/3 lg:w-1/4 flex-shrink-0">
            <div className="relative aspect-[2/3] w-full rounded-lg overflow-hidden shadow-2xl border border-white/5">
              <Image
                src={movie.poster || `https://img.youtube.com/vi/${youtubeId}/maxresdefault.jpg`}
                alt={movie.title}
                fill
                className="object-cover"
                priority
                unoptimized
              />
            </div>
          </div>

          {/* Right Column: Details */}
          <div className="w-full md:w-2/3 lg:w-3/4 flex flex-col pt-2">
            <h1 className="text-3xl md:text-5xl font-bold mb-2">{movie.title} ({movie.year})</h1>

            <p className="text-[#ff9800] italic text-lg mb-6">
              {movie.tagline}
            </p>

            {/* Pill Tags Row */}
            <div className="flex flex-wrap gap-2 mb-8">
              {movie.tags.map((tag) => (
                <span key={tag} className="px-3 py-1 rounded-full border border-[#211a20] text-xs font-semibold text-[#d7d3dc] bg-transparent hover:border-[#aaa4af] transition-colors">
                  {tag}
                </span>
              ))}
            </div>

            {/* Action Buttons & Player */}
            {healthEntry?.status === "dead" &&
              healthEntry.decision === "keep" &&
              !healthEntry.replacement && (
                <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
                  Yeh video abhi YouTube par available nahi hai. Admin ne ise list me
                  rakhne ka decision liya hai.
                </div>
              )}
            <MoviePlayer
              youtubeId={youtubeId}
              title={movie.title}
              trailerId={trailerId}
              watchId={id}
              poster={movie.poster}
              tags={movie.tags}
              related={relatedMovies}
              year={movie.year}
              genre={genre}
              director={movie.director}
              stars={movie.stars}
            />

            {/* Description */}
            <p className="text-[#aaa4af] text-sm md:text-base leading-relaxed mb-8 max-w-4xl">
              {movie.description}
            </p>

            {/* Meta Grid */}
            <div className="grid grid-cols-[100px_1fr] gap-y-4 text-sm">
              <div className="text-gray-500 font-semibold text-xs tracking-wider">DIRECTOR:</div>
              <div className="text-[#d7d3dc]">{movie.director}</div>

              <div className="text-gray-500 font-semibold text-xs tracking-wider">STARS:</div>
              <div className="text-[#d7d3dc]">{movie.stars}</div>

              <div className="text-gray-500 font-semibold text-xs tracking-wider">RELEASE:</div>
              <div className="text-[#d7d3dc]">{movie.year}</div>

              <div className="text-gray-500 font-semibold text-xs tracking-wider">PRINTS:</div>
              <div className="flex gap-2">
                <span className="border border-[#ff9800] text-[#ff9800] px-2 py-0.5 rounded text-[10px] font-bold">{movie.quality === "4K" ? "2160p" : "1080p"}</span>
                <span className="border border-[#ff9800] text-[#ff9800] px-2 py-0.5 rounded text-[10px] font-bold">WEB-DL</span>
              </div>
            </div>

          </div>
        </div>

        <RelatedMovies
          current={{
            id,
            title: movie.title,
            year: movie.year,
            tags: movie.tags,
            genre,
            director: movie.director,
            stars: movie.stars,
          }}
          movies={relatedMovies}
        />
      </div>
      <Footer />
    </main>
  );
}
