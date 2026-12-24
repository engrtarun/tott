'use client';

import React from 'react';
import Link from 'next/link';
import { Play, Sparkles, X } from 'lucide-react';
import { RelatedThumb, matchPercent } from '@/components/player/RelatedThumb';
import { useRelatedMovies } from '@/components/player/useRelatedMovies';
import type { PlayerMovieMeta, PlayerRelatedMovie } from '@/components/player/types';

const NOISE_TAG = /^(?:\d{3,4}p|[248]k|fhd|uhd|hd|sd|web-?dl|webrip|hdtv|bluray|hindi dubbed)$/i;

function visibleTags(movie: PlayerRelatedMovie): string[] {
  return (movie.tags ?? [])
    .map((tag) => String(tag).trim())
    .filter((tag) => tag.length > 0 && !NOISE_TAG.test(tag))
    .slice(0, 3);
}

/**
 * Page-level "More like this" shelf (mobile: horizontal snap rail, desktop:
 * grid). Re-ranks the server's TF-IDF similarity list with simplebandit using
 * local watch history, and trains the bandit on clicks / dismissals.
 */
export default function RelatedMovies({
  current,
  movies,
}: {
  current: PlayerMovieMeta & { id: string };
  movies: PlayerRelatedMovie[];
}) {
  const { items, accept, reject } = useRelatedMovies({ current, movies });

  if (movies.length === 0 || items.length === 0) return null;

  return (
    <section aria-labelledby="related-movies-heading" className="mt-12 md:mt-16">
      <div className="mb-4 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-[#ff9800]">
            <Sparkles className="h-3.5 w-3.5" /> Picked for you
          </p>
          <h2
            id="related-movies-heading"
            className="mt-1 text-2xl font-black tracking-tight md:text-3xl"
          >
            More like this
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#8c8697] md:text-sm">
            Same-genre picks ranked by content similarity (TF-IDF) and re-ranked by
            SimpleBandit using your watch history and clicks.
          </p>
        </div>
      </div>

      <div className="hide-scrollbar -mx-1 flex snap-x snap-mandatory gap-3 overflow-x-auto px-1 pb-2 md:mx-0 md:grid md:grid-cols-3 md:gap-4 md:overflow-visible md:px-0 lg:grid-cols-4">
        {items.map((movie) => {
          const tags = visibleTags(movie);
          return (
            <article
              key={movie.id}
              className="group relative min-w-[224px] max-w-[260px] snap-start overflow-hidden rounded-2xl border border-[#211a20] bg-[#141218] transition-colors hover:border-[#ff9800]/50 md:min-w-0 md:max-w-none"
            >
              <Link
                href={`/movie/${movie.id}`}
                onClick={() => accept(movie.id)}
                className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/80"
              >
                <div className="relative aspect-video overflow-hidden bg-black">
                  <RelatedThumb
                    movie={movie}
                    alt={`${movie.title} poster`}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold tabular-nums text-[#ffd08a] backdrop-blur-sm">
                    {matchPercent(movie)}% match
                  </span>
                  <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#ff9800] text-black shadow-lg">
                      <Play className="h-5 w-5 fill-current" />
                    </span>
                  </span>
                </div>
                <div className="p-3">
                  <h3 className="line-clamp-1 text-sm font-bold text-[#f7f7f8]">{movie.title}</h3>
                  <p className="mt-0.5 truncate text-[11px] text-[#8c8697]">
                    {[movie.year, movie.reason].filter(Boolean).join(' · ')}
                  </p>
                  {tags.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {tags.map((tag) => (
                        <span
                          key={tag}
                          className="max-w-full truncate rounded-full border border-[#211a20] px-2 py-0.5 text-[10px] font-semibold text-[#b7b1c2]"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              </Link>
              <button
                type="button"
                onClick={() => reject(movie.id)}
                aria-label={`Not interested in ${movie.title}`}
                title="Not interested"
                className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white/60 backdrop-blur-sm transition-colors hover:bg-black hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
