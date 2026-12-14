'use client';

import { useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { Play, Sparkles } from 'lucide-react';
import { catalogPosterFallback } from '@/lib/video-id';
import {
  getAllProgress,
  isResumable,
  tasteProfile,
  type WatchRecord,
} from '@/lib/watch-history';

export type RailMovie = {
  id: string;
  title: string;
  year?: string | number;
  poster?: string;
  tags?: string[];
  genre?: string;
};

/**
 * Psychology-driven rails built from the viewer's own IndexedDB history:
 *  - Continue Watching: unfinished movies with a resumable position
 *  - Recommended: recency-decayed, completion-weighted tag match
 * Renders nothing until history exists, so first-time visitors see no clutter.
 */
export default function PersonalizedRails({ movies }: { movies: RailMovie[] }) {
  const [history, setHistory] = useState<WatchRecord[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    void getAllProgress().then((records) => {
      if (!alive) return;
      setHistory(records);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const continueWatching = useMemo(
    () => history.filter(isResumable).slice(0, 12),
    [history],
  );

  const recommended = useMemo(() => {
    if (history.length === 0) return [];
    const profile = tasteProfile(history);
    if (profile.size === 0) return [];

    const watchedIds = new Set(history.map((record) => record.id));
    const maxWeight = Math.max(...profile.values());

    return movies
      .filter((movie) => !watchedIds.has(movie.id))
      .map((movie) => {
        const haystack = [...(movie.tags ?? []), movie.genre ?? '']
          .join(',')
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean);

        let score = 0;
        for (const tag of haystack) {
          score += profile.get(tag) ?? 0;
          // Loose match: "Horror" should also catch "Horror Comedy".
          for (const [known, weight] of profile) {
            if (known !== tag && (known.includes(tag) || tag.includes(known))) {
              score += weight * 0.4;
            }
          }
        }
        return { movie, score: maxWeight > 0 ? score / maxWeight : 0 };
      })
      .filter((entry) => entry.score > 0.08)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map((entry) => entry.movie);
  }, [history, movies]);

  if (!loaded || (continueWatching.length === 0 && recommended.length === 0)) {
    return null;
  }

  const posterFor = (movie: RailMovie) =>
    movie.poster ||
    catalogPosterFallback(movie.id);

  const progressRatio = (record: WatchRecord) =>
    record.duration > 0 ? Math.min(1, record.position / record.duration) : 0;

  return (
    <>
      {continueWatching.length > 0 && (
        <section className="px-4 md:px-8 mt-10 mb-8 max-w-[1400px] mx-auto" data-reveal>
          <h3 className="text-[22px] font-extrabold text-[var(--foreground)] mb-6 border-l-[3px] border-[#a855f7] pl-3">
            Continue Watching
          </h3>
          <div
            className="flex gap-4 md:gap-5 overflow-x-auto snap-x snap-mandatory hide-scrollbar pb-6 pt-2"
            data-reveal-stagger
          >
            {continueWatching.map((record) => {
              const ratio = progressRatio(record);
              return (
                <Link
                  key={record.id}
                  href={`/movie/${record.id}`}
                  className="flex-none w-[150px] md:w-[180px] lg:w-[200px] group relative flex flex-col gap-2 snap-start hover:-translate-y-1 transition-transform duration-300"
                >
                  <div className="relative aspect-[2/3] w-full rounded shadow-sm overflow-hidden border border-[var(--border-color)] bg-[#18151b]">
                    <Image
                      src={posterFor(record as unknown as RailMovie)}
                      alt={record.title}
                      fill
                      className="object-cover group-hover:opacity-80 transition-opacity"
                      sizes="(max-width: 768px) 50vw, 25vw"
                      unoptimized
                    />
                    <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity">
                      <span className="rounded-full bg-[#ff9800] p-3">
                        <Play className="w-5 h-5 fill-black text-black" />
                      </span>
                    </div>
                    {/* Resume position bar */}
                    <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/70">
                      <div
                        className="h-full bg-[#a855f7]"
                        style={{ width: `${Math.max(4, ratio * 100)}%` }}
                      />
                    </div>
                    <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                      {Math.round(ratio * 100)}%
                    </span>
                  </div>
                  <div className="px-1 flex flex-col gap-0.5">
                    <h4 className="text-[var(--foreground)] font-bold text-sm line-clamp-1 group-hover:text-[#a855f7] transition-colors">
                      {record.title}
                    </h4>
                    <span className="text-[var(--text-muted)] text-[11px] font-medium">
                      {record.tags[0] ?? 'Movie'}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {recommended.length > 0 && (
        <section className="px-4 md:px-8 mt-4 mb-8 max-w-[1400px] mx-auto" data-reveal>
          <h3 className="text-[22px] font-extrabold text-[var(--foreground)] mb-6 border-l-[3px] border-[#a855f7] pl-3 inline-flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#a855f7]" />
            Recommended For You
          </h3>
          <div
            className="flex gap-4 md:gap-5 overflow-x-auto snap-x snap-mandatory hide-scrollbar pb-6 pt-2"
            data-reveal-stagger
          >
            {recommended.map((movie) => (
              <Link
                key={movie.id}
                href={`/movie/${movie.id}`}
                className="flex-none w-[150px] md:w-[180px] lg:w-[200px] group relative flex flex-col gap-2 snap-start hover:-translate-y-1 transition-transform duration-300"
              >
                <div className="relative aspect-[2/3] w-full rounded shadow-sm overflow-hidden border border-[var(--border-color)] bg-[#18151b]">
                  <Image
                    src={posterFor(movie)}
                    alt={movie.title}
                    fill
                    className="object-cover group-hover:opacity-80 transition-opacity"
                    sizes="(max-width: 768px) 50vw, 25vw"
                    unoptimized
                  />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity">
                    <span className="rounded-full bg-[#ff9800] p-3">
                      <Play className="w-5 h-5 fill-black text-black" />
                    </span>
                  </div>
                </div>
                <div className="px-1 flex flex-col gap-0.5">
                  <h4 className="text-[var(--foreground)] font-bold text-sm line-clamp-1 group-hover:text-[#a855f7] transition-colors">
                    {movie.title}
                  </h4>
                  <span className="text-[var(--text-muted)] text-[11px] font-medium">
                    {movie.year}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </>
  );
}