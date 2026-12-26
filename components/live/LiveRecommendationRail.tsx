'use client';

import React from 'react';
import Link from 'next/link';
import { Play, Sparkles, X } from 'lucide-react';
import { RelatedThumb, matchPercent } from '@/components/player/RelatedThumb';
import type { PlayerRelatedMovie } from '@/components/player/types';
import type {
  LiveRelatedItem,
  LiveRelatedMovieItem,
  LiveRelatedNewsItem,
} from '@/lib/live-recommendations';
import ChannelLogo from './ChannelLogo';

function similarityPercent(item: LiveRelatedItem): number {
  const value = Number.isFinite(item.similarity) ? item.similarity : 0;
  return Math.round(Math.min(1, Math.max(0, value)) * 100);
}

function RejectButton({
  label,
  onReject,
}: {
  label: string;
  onReject: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onReject();
      }}
      aria-label={`Not interested in ${label}`}
      title="Not interested"
      className="absolute right-1 top-1 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white/70 backdrop-blur-sm transition-colors hover:bg-black hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
    >
      <X className="h-3.5 w-3.5" />
    </button>
  );
}

function NewsRecommendationCard({
  item,
  upNext,
  onSelect,
  onReject,
}: {
  item: LiveRelatedNewsItem;
  upNext: boolean;
  onSelect: (item: LiveRelatedNewsItem) => void;
  onReject: () => void;
}) {
  return (
    <article className="group relative w-[168px] shrink-0 snap-start overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] transition-colors hover:border-red-500/50 sm:w-[188px]">
      <button
        type="button"
        onClick={() => onSelect(item)}
        aria-label={`Switch to ${item.name} live`}
        className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
      >
        <span className="relative block aspect-video w-full overflow-hidden bg-black">
          {item.thumbnail ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={item.thumbnail}
              alt={`${item.name} live stream`}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <span
              aria-hidden="true"
              className="flex h-full w-full items-center justify-center"
              style={{
                background: `linear-gradient(145deg, ${item.accent}, #0a0a0a)`,
              }}
            >
              <ChannelLogo
                logo={item.logo}
                name={item.name}
                accent={item.accent}
                className="h-14 w-14 rounded-xl ring-1 ring-white/20"
                textClassName="text-base"
              />
            </span>
          )}
          <span
            className={`absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide shadow ${
              item.live
                ? 'bg-red-600 text-white'
                : 'bg-black/75 text-white/80 ring-1 ring-white/20'
            }`}
          >
            {item.live ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-white" />
                Live news
              </>
            ) : (
              'News'
            )}
          </span>
          {upNext ? (
            <span className="absolute bottom-1 left-1.5 rounded bg-[#ff9800] px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-black shadow">
              Up next
            </span>
          ) : (
            <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-[#ffd08a]">
              {similarityPercent(item)}% match
            </span>
          )}
          <span className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition-opacity group-hover:opacity-100">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-white shadow-lg">
              <Play className="h-3.5 w-3.5 fill-current" />
            </span>
          </span>
        </span>
        <span className="block p-2">
          <span className="flex items-start gap-1.5">
            <ChannelLogo
              logo={item.logo}
              name={item.name}
              accent={item.accent}
              className="mt-0.5 h-[18px] w-[18px] rounded ring-1 ring-white/15"
              textClassName="text-[7px]"
            />
            <span className="line-clamp-2 text-xs font-bold leading-snug text-white/95">
              {item.name}
            </span>
          </span>
          <span className="mt-0.5 block truncate text-[10px] text-white/45">
            {item.reason}
          </span>
          <span className="mt-1 flex flex-wrap gap-1">
            <span className="max-w-full truncate rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-semibold text-white/55">
              {item.region}
            </span>
          </span>
        </span>
      </button>
      <RejectButton label={item.name} onReject={onReject} />
    </article>
  );
}

function toRelatedMovie(item: LiveRelatedMovieItem): PlayerRelatedMovie {
  return {
    id: item.id,
    title: item.title,
    year: item.year,
    poster: item.poster,
    tags: item.tags ?? [],
    genre: item.genre,
    youtubeId: item.youtubeId ?? '',
    similarity: item.similarity,
    probability: item.probability,
    score: item.score,
    reason: item.reason,
  };
}

function MovieRecommendationCard({
  item,
  upNext,
  onAccept,
  onReject,
}: {
  item: LiveRelatedMovieItem;
  upNext: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  const movie = toRelatedMovie(item);
  return (
    <article className="group relative w-[168px] shrink-0 snap-start overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] transition-colors hover:border-[#ff9800]/45 sm:w-[188px]">
      <Link
        href={`/movie/${encodeURIComponent(item.id)}`}
        onClick={onAccept}
        aria-label={`Open movie ${item.title}`}
        className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
      >
        <span className="relative block aspect-video w-full overflow-hidden bg-black">
          <RelatedThumb
            movie={movie}
            alt={`${item.title} poster`}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
          <span className="absolute left-1.5 top-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-[#ffd08a] ring-1 ring-white/15">
            Movie
          </span>
          {upNext ? (
            <span className="absolute bottom-1 left-1.5 rounded bg-[#ff9800] px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-black shadow">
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
            {item.title}
          </span>
          <span className="mt-0.5 block truncate text-[10px] text-white/45">
            {[item.reason, item.genre].filter(Boolean).join(' · ')}
          </span>
          <span className="mt-1 flex flex-wrap gap-1">
            <span className="max-w-full truncate rounded-md bg-white/[0.06] px-1.5 py-0.5 text-[9px] font-semibold text-white/55">
              Watch movie
            </span>
          </span>
        </span>
      </Link>
      <RejectButton label={item.title} onReject={onReject} />
    </article>
  );
}

/**
 * Mixed "More like this" rail for the live player: similar Hindi news channels
 * (click swaps the stream in place) and movies matched to the news channel.
 */
export default function LiveRecommendationRail({
  items,
  loading,
  onSelectNews,
  onAccept,
  onReject,
}: {
  items: LiveRelatedItem[];
  loading?: boolean;
  onSelectNews: (item: LiveRelatedNewsItem) => void;
  onAccept: (item: LiveRelatedItem) => void;
  onReject: (item: LiveRelatedItem) => void;
}) {
  const showSkeleton = Boolean(loading) && items.length === 0;
  if (!showSkeleton && items.length === 0) return null;

  return (
    <section
      aria-label="More like this"
      className="mt-3 w-full max-w-6xl rounded-2xl border border-white/10 bg-[#0c0b10]/95 px-3 pb-3 pt-2.5 text-white shadow-2xl"
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.16em] text-[#ff9800]">
            <Sparkles className="h-3.5 w-3.5" /> More like this
          </p>
          <p className="mt-0.5 text-[11px] leading-snug text-white/40">
            Similar news + movies · ranked by similarity + your feedback
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-bold tabular-nums text-white/55">
          {items.length}
        </span>
      </div>

      {showSkeleton ? (
        <div className="hide-scrollbar flex gap-2.5 overflow-x-auto pb-1" aria-hidden="true">
          {[0, 1, 2, 3].map((index) => (
            <div
              key={index}
              className="w-[168px] shrink-0 overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] sm:w-[188px]"
            >
              <div className="aspect-video w-full animate-pulse bg-white/[0.06]" />
              <div className="space-y-1.5 p-2">
                <div className="h-3 w-4/5 rounded bg-white/[0.07]" />
                <div className="h-2.5 w-3/5 rounded bg-white/[0.05]" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="hide-scrollbar -mx-1 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-1 pb-1">
          {items.map((item, index) =>
            item.kind === 'news' ? (
              <NewsRecommendationCard
                key={item.key}
                item={item}
                upNext={index === 0}
                onSelect={onSelectNews}
                onReject={() => onReject(item)}
              />
            ) : (
              <MovieRecommendationCard
                key={item.key}
                item={item}
                upNext={index === 0}
                onAccept={() => onAccept(item)}
                onReject={() => onReject(item)}
              />
            ),
          )}
        </div>
      )}
    </section>
  );
}
