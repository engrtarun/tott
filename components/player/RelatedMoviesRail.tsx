'use client';

import React from 'react';
import { Play, Sparkles, X } from 'lucide-react';
import { RelatedThumb, matchPercent } from './RelatedThumb';
import type { PlayerRelatedMovie } from './types';

const NOISE_TAG = /^(?:\d{3,4}p|[248]k|fhd|uhd|hd|sd|web-?dl|webrip|hdtv|bluray|hindi dubbed)$/i;

function visibleTags(movie: PlayerRelatedMovie): string[] {
  return (movie.tags ?? [])
    .map((tag) => String(tag).trim())
    .filter((tag) => tag.length > 0 && !NOISE_TAG.test(tag))
    .slice(0, 3);
}

function RailHeader({ count, compact }: { count: number; compact?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-2 ${compact ? 'mb-2' : 'mb-2.5'}`}>
      <div className="min-w-0">
        <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-[#ff9800]">
          <Sparkles className="h-3.5 w-3.5" /> More like this
        </p>
        <p className="mt-0.5 text-[11px] leading-snug text-white/40">
          {compact ? 'Ranked by similarity + your feedback' : 'Similarity + bandit picks'}
        </p>
      </div>
      <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-bold tabular-nums text-white/55">
        {count}
      </span>
    </div>
  );
}

export default function RelatedMoviesRail({
  items,
  variant,
  onPlay,
  onDismiss,
}: {
  items: PlayerRelatedMovie[];
  variant: 'sidebar' | 'strip';
  onPlay: (movie: PlayerRelatedMovie) => void;
  onDismiss: (movie: PlayerRelatedMovie) => void;
}) {
  if (items.length === 0) return null;

  if (variant === 'sidebar') {
    return (
      <aside
        aria-label="More like this"
        className="flex max-h-[min(72vh,600px)] w-[326px] shrink-0 flex-col rounded-2xl border border-white/10 bg-[#0c0b10]/95 p-3 text-white shadow-2xl"
      >
        <RailHeader count={items.length} />
        <div className="hide-scrollbar min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
          {items.map((movie, index) => {
            const tags = visibleTags(movie);
            return (
              <div
                key={movie.id}
                className="group relative flex items-start gap-1 rounded-xl p-1 transition-colors hover:bg-white/[0.06]"
              >
                <button
                  type="button"
                  onClick={() => onPlay(movie)}
                  className="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
                >
                  <span className="relative block h-[68px] w-[118px] shrink-0 overflow-hidden rounded-lg bg-black">
                    <RelatedThumb
                      movie={movie}
                      alt={`${movie.title} poster`}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                    {index === 0 ? (
                      <span className="absolute left-1.5 top-1.5 rounded bg-[#ff9800] px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-black shadow">
                        Up next
                      </span>
                    ) : (
                      <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-[#ffd08a]">
                        {matchPercent(movie)}% match
                      </span>
                    )}
                    <span className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition-opacity group-hover:opacity-100">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#ff9800] text-black shadow-lg">
                        <Play className="h-3.5 w-3.5 fill-current" />
                      </span>
                    </span>
                  </span>
                  <span className="min-w-0 flex-1 py-0.5 pr-5">
                    <span className="line-clamp-2 text-[12.5px] font-bold leading-snug text-white/95">
                      {movie.title}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-white/45">
                      {[movie.year, movie.reason].filter(Boolean).join(' · ')}
                    </span>
                    {tags.length > 0 ? (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {tags.map((tag) => (
                          <span
                            key={tag}
                            className="max-w-full truncate rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-semibold text-white/55"
                          >
                            {tag}
                          </span>
                        ))}
                      </span>
                    ) : null}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onDismiss(movie)}
                  aria-label={`Not interested in ${movie.title}`}
                  title="Not interested"
                  className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white/55 opacity-0 transition-colors hover:bg-black hover:text-white focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 group-hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </aside>
    );
  }

  return (
    <section
      aria-label="More like this"
      className="w-full rounded-2xl border border-white/10 bg-[#0c0b10]/95 px-3 pb-3 pt-2.5 text-white shadow-2xl"
    >
      <RailHeader count={items.length} compact />
      <div className="hide-scrollbar -mx-1 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-1 pb-1">
        {items.map((movie, index) => {
          const tags = visibleTags(movie).slice(0, 2);
          return (
            <article
              key={movie.id}
              className="group relative w-[176px] shrink-0 snap-start overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] transition-colors hover:border-[#ff9800]/45"
            >
              <button
                type="button"
                onClick={() => onPlay(movie)}
                className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
              >
                <span className="relative block aspect-video w-full overflow-hidden bg-black">
                  <RelatedThumb
                    movie={movie}
                    alt={`${movie.title} poster`}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  {index === 0 ? (
                    <span className="absolute left-1.5 top-1.5 rounded bg-[#ff9800] px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-black shadow">
                      Up next
                    </span>
                  ) : (
                    <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-[#ffd08a]">
                      {matchPercent(movie)}% match
                    </span>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#ff9800] text-black shadow-lg">
                      <Play className="h-3.5 w-3.5 fill-current" />
                    </span>
                  </span>
                </span>
                <span className="block p-2">
                  <span className="line-clamp-2 text-xs font-bold leading-snug text-white/95">
                    {movie.title}
                  </span>
                  <span className="mt-0.5 block truncate text-[10px] text-white/45">
                    {[movie.year, movie.reason].filter(Boolean).join(' · ')}
                  </span>
                  {tags.length > 0 ? (
                    <span className="mt-1 flex flex-wrap gap-1">
                      {tags.map((tag) => (
                        <span
                          key={tag}
                          className="max-w-full truncate rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-semibold text-white/55"
                        >
                          {tag}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onDismiss(movie)}
                aria-label={`Not interested in ${movie.title}`}
                title="Not interested"
                className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white/65 backdrop-blur-sm transition-colors hover:bg-black hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
