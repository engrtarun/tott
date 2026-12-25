import React from 'react';
import { after } from 'next/server';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import HeroCarousel from '@/components/HeroCarousel';
import LatestMoviesGrid from '@/components/LatestMoviesGrid';
import PersonalizedRails from '@/components/PersonalizedRails';
import SectionRail from '@/components/SectionRail';
import NextOnTott from '@/components/NextOnTott';
import LiveNews from '@/components/live/LiveNews';
import { getLiveFeed, refreshLiveFeedBatch } from '@/lib/live-resolver';
import { HOME_SECTIONS, sectionTags } from '@/lib/home-sections';
import { readHomeSectionOrder } from '@/lib/settings-store';
import { getHeroItems } from '@/lib/hero-store';
import { loadArchiveMovies } from '@/lib/archive-movies';
import { getUpcomingStrip } from '@/lib/upcoming-publish';
import { slicePage, totalPagesFor } from '@/lib/pagination';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function YouTubeGoldmine({
  searchParams,
}: {
  searchParams: { search?: string };
}) {
  const resolvedParams = await searchParams;
  const searchQuery = resolvedParams?.search?.toLowerCase() || '';

  // Lazy publish tick: anything due in the "Next on ToTT" queue goes live
  // before the archive is read so it shows up in Latest Releases on the same
  // render. Never throws - a queue problem cannot take the homepage down.
  const upcoming = await getUpcomingStrip({ lazy: true });

  // Full archive: MongoDB (newest first) + published queue rows + the static catalog.
  const archive = await loadArchiveMovies();

  const filteredMovies = searchQuery
    ? archive.filter(
        (m) =>
          m.title.toLowerCase().includes(searchQuery) ||
          m.director?.toLowerCase().includes(searchQuery) ||
          m.stars?.toLowerCase().includes(searchQuery)
      )
    : archive;

  const totalPages = totalPagesFor(filteredMovies.length);

  // One list per registry tag for the rails; the Latest Releases strip is the
  // whole archive (page 1 here, /page/N continues it).
  const ownedTags = sectionTags();
  const moviesByTag: Record<string, typeof filteredMovies> = {};
  for (const tag of ownedTags) {
    // Homepage rails are horizontal previews: cap each rail so the Worker SSR
    // payload stays small enough for the Free-plan CPU budget. Search and the
    // Latest Releases pages still cover the full archive.
    moviesByTag[tag] = filteredMovies.filter((m) => m.tags?.includes(tag)).slice(0, 20);
  }

  // Client-side taste matching only needs compact card fields; avoid shipping
  // director/stars/quality metadata for the whole archive in the RSC payload.
  const railArchive = archive.map((movie) => ({
    id: movie.id,
    title: movie.title,
    year: movie.year,
    poster: movie.poster,
    tags: movie.tags,
    genre: movie.genre,
  }));

  // Runtime hero data: MongoDB in production, local dev file while developing,
  // and data/hero-trailers.json as the seed/fallback.
  const heroItems = await getHeroItems();

  // Live Hindi news rail: uses the cached live IDs (no external request on SSR)
  // and revalidates a small stale batch after the response has been sent.
  const liveFeed = await getLiveFeed(0);
  if (!searchQuery) {
    after(async () => {
      try {
        await refreshLiveFeedBatch(4);
      } catch {
        // Background refresh is best-effort.
      }
    });
  }

  // Admin-controlled section order (lib/home-sections.ts documents the rules).
  const sectionOrder = await readHomeSectionOrder();

  const sectionNodes: React.ReactNode[] = [];
  for (const id of sectionOrder) {
    if (id === 'latest') {
      if (filteredMovies.length > 0 || !searchQuery) {
        sectionNodes.push(
          <LatestMoviesGrid
            key="latest"
            // Search shows every match; browsing shows one page of the archive.
            movies={searchQuery ? filteredMovies : slicePage(filteredMovies, 1)}
            currentPage={1}
            totalPages={totalPages}
            showPagination={!searchQuery}
          />,
        );
      }
      continue;
    }
    if (id === 'news-that-matters') {
      // Live news rail: custom-rendered from the live feed, hidden on search.
      if (!searchQuery) {
        sectionNodes.push(<LiveNews key={id} initial={liveFeed} variant="rail" />);
      }
      continue;
    }
    if (id === 'next-on-tott') {
      // Premiere strip: renders from the queue, hides itself when empty, and
      // stays out of search results.
      if (!searchQuery && upcoming.items.length > 0) {
        sectionNodes.push(<NextOnTott key={id} initial={upcoming} />);
      }
      continue;
    }
    const definition = HOME_SECTIONS.find((section) => section.id === id);
    if (!definition?.tag) continue;
    const movies = moviesByTag[definition.tag] ?? [];
    if (movies.length === 0) continue;
    sectionNodes.push(
      <SectionRail
        key={id}
        id={id}
        label={definition.label}
        movies={movies}
        posterAspect={
          id === "bold-animated-movies" || id === "bollywood-classics" ? "9/16" : "2/3"
        }
      />,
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
      {!searchQuery && <PersonalizedRails movies={railArchive} />}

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
