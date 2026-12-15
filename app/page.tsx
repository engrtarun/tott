import React from 'react';
import jsonMovies from '@/data/youtube-movies.json';
import { getMongoClient } from '@/lib/mongodb';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import HeroCarousel from '@/components/HeroCarousel';
import LatestMoviesGrid from '@/components/LatestMoviesGrid';
import PersonalizedRails from '@/components/PersonalizedRails';
import SectionRail from '@/components/SectionRail';
import { HOME_SECTIONS, sectionTags } from '@/lib/home-sections';
import { readHomeSectionOrder } from '@/lib/settings-store';
import { getHeroItems } from '@/lib/hero-store';

type HomepageMovie = {
  id: string;
  title: string;
  year?: string | number;
  poster?: string;
  tags?: string[];
  qualityBadges?: string[];
  quality?: string;
  genre?: string;
  director?: string;
  stars?: string;
};

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function YouTubeGoldmine({
  searchParams,
}: {
  searchParams: { search?: string };
}) {
  const resolvedParams = await searchParams;
  const searchQuery = resolvedParams?.search?.toLowerCase() || '';

  // Fetch from MongoDB when configured; the static catalog works without it.
  let dbMovies: HomepageMovie[] = [];
  if (process.env.MONGODB_URI) {
    try {
      const client = await getMongoClient();
      const db = client.db('tott_movies');
      const rawMovies = await db.collection('movies').find({}).sort({ createdAt: -1 }).toArray();

      dbMovies = rawMovies.map((m) => ({
        id: m._id.toString(),
        title: m.title || "Untitled",
        year: m.year || "",
        poster: m.thumbnailUrl || "",
        tags: m.tags || [],
        qualityBadges: m.qualityBadges || [],
        quality: (m.qualityBadges && m.qualityBadges.length > 0) ? m.qualityBadges[0] : 'HD',
        genre: "TOTT",
      }));
    } catch (error) {
      console.error("Failed to fetch movies from DB:", error);
    }
  }

  // Combine DB movies (newest first) with old hardcoded movies
  const allMovies: HomepageMovie[] = [...dbMovies, ...jsonMovies];

  const filteredMovies = searchQuery
    ? allMovies.filter(
        (m) =>
          m.title.toLowerCase().includes(searchQuery) ||
          m.director?.toLowerCase().includes(searchQuery) ||
          m.stars?.toLowerCase().includes(searchQuery)
      )
    : allMovies;

  // One list per registry tag; Latest Releases gets everything else. Adding a
  // section to lib/home-sections.ts automatically moves its tag out of Latest.
  const ownedTags = sectionTags();
  const moviesByTag: Record<string, HomepageMovie[]> = {};
  for (const tag of ownedTags) {
    moviesByTag[tag] = filteredMovies.filter((m) => m.tags?.includes(tag));
  }
  const latestMovies = filteredMovies.filter(
    (m) => !ownedTags.some((tag) => m.tags?.includes(tag)),
  );
  const databaseMovieIds = new Set(dbMovies.map((movie) => movie.id));
  const latestDatabaseMovies = latestMovies.filter((movie) => databaseMovieIds.has(movie.id));
  const latestStaticMovies = latestMovies.filter((movie) => !databaseMovieIds.has(movie.id));

  // Runtime hero data: MongoDB in production, local dev file while developing,
  // and data/hero-trailers.json as the seed/fallback.
  const heroItems = await getHeroItems();

  // Admin-controlled section order (lib/home-sections.ts documents the rules).
  const sectionOrder = await readHomeSectionOrder();

  const sectionNodes: React.ReactNode[] = [];
  for (const id of sectionOrder) {
    if (id === 'latest') {
      if (latestDatabaseMovies.length > 0 || latestStaticMovies.length > 0 || !searchQuery) {
        sectionNodes.push(
          <LatestMoviesGrid
            key="latest"
            initialDatabaseMovies={latestDatabaseMovies}
            staticMovies={latestStaticMovies}
            searchQuery={searchQuery}
          />,
        );
      }
      continue;
    }
    const definition = HOME_SECTIONS.find((section) => section.id === id);
    if (!definition?.tag) continue;
    const movies = moviesByTag[definition.tag] ?? [];
    if (movies.length === 0) continue;
    sectionNodes.push(
      <SectionRail key={id} id={id} label={definition.label} movies={movies} />,
    );
  }

  return (
    <main className="min-h-screen pb-20 bg-[var(--background)]">
      <Header />

      {!searchQuery && (
        <div data-reveal>
          <HeroCarousel items={heroItems} />
        </div>
      )}

      {/* History-driven rails: hidden until the viewer has watched something */}
      {!searchQuery && <PersonalizedRails movies={allMovies} />}

      {searchQuery && (
        <section className="px-4 md:px-8 mt-10 max-w-[1400px] mx-auto">
          <h2 className="text-xl md:text-2xl font-bold text-[var(--foreground)] border-l-[3px] border-[#ff9800] pl-3">
            Search Results for: <span className="text-[#ff9800]">&quot;{searchQuery}&quot;</span>
          </h2>
          {filteredMovies.length === 0 && (
            <p className="text-gray-400 mt-4">No movies found.</p>
          )}
        </section>
      )}

      {/* Homepage sections in the admin-saved order */}
      {sectionNodes.length > 0 && (
        <div className="mt-10 mb-16 space-y-12">
          {sectionNodes}
        </div>
      )}

      <Footer />
    </main>
  );
}
