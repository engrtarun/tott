// Server-side static similarity for the "More like this" rail.
//
// 1. Shortlist ~60 nearby titles with the cheap genre/tag/people pre-filter.
// 2. Train content-based-recommender (TF-IDF + cosine, the `natural` engine)
//    on just the current movie + that shortlist, so a cold request stays fast
//    (a full-archive train is ~1.2s; the shortlist is ~150-250ms).
// 3. Blend the deployed heuristic overlap in as a fallback for titles the
//    TF-IDF model scores below its cut-off, then cache per isolate.
//
// Client-side, lib/recommendation-core.ts re-ranks these candidates with the
// simplebandit contextual bandit from the viewer's own feedback/history.

import ContentBasedRecommender from 'content-based-recommender';
import {
  buildMovieContent,
  describeReason,
  heuristicSimilarity,
  prefilterScore,
  shortlistCandidates,
  type RecMovie,
  type RelatedMovie,
} from './recommendation-core.ts';

export type { RecMovie, RelatedMovie };

export type RelatedOptions = {
  limit?: number;
  /** Explicit current movie when it is not part of `catalog`. */
  current?: RecMovie;
  /** Set false in tests to bypass the per-isolate cache. */
  cache?: boolean;
};

const MAX_CACHE_ENTRIES = 96;
const relatedCache = new Map<string, RelatedMovie[]>();

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function hashString(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function catalogSignature(catalog: RecMovie[]): string {
  const parts = catalog.map(
    (movie) =>
      `${movie.id}:${movie.title}:${movie.year ?? ''}:${(movie.tags ?? []).join(',')}:${movie.genre ?? ''}:${movie.youtubeId ?? ''}`,
  );
  return `${catalog.length}:${hashString(parts.join('|'))}`;
}

function buildShortlist(catalog: RecMovie[], current: RecMovie, max: number): RecMovie[] {
  const seen = new Set<string>([current.id]);
  const others: RecMovie[] = [];
  for (const movie of catalog) {
    if (!movie || !movie.id || seen.has(movie.id)) continue;
    seen.add(movie.id);
    others.push(movie);
  }
  return others
    .map((movie) => ({ movie, score: prefilterScore(current, movie) }))
    .sort((a, b) => b.score - a.score || Number(b.movie.year ?? 0) - Number(a.movie.year ?? 0))
    .slice(0, Math.max(1, max))
    .map((entry) => entry.movie);
}

function toRelated(movie: RecMovie, similarity: number, current: RecMovie): RelatedMovie {
  return {
    id: movie.id,
    title: movie.title,
    year: movie.year,
    poster: movie.poster,
    tags: movie.tags ?? [],
    genre: movie.genre,
    youtubeId: movie.youtubeId,
    similarity: Number(clamp01(similarity).toFixed(4)),
    reason: describeReason(current, movie),
  };
}

/**
 * Static content-similarity ranking for a movie. Never throws: if the TF-IDF
 * engine is unavailable the heuristic overlap still returns a useful rail.
 */
export function getRelatedMovies(
  catalog: RecMovie[],
  currentId: string,
  options: RelatedOptions = {},
): RelatedMovie[] {
  const limit = Math.max(1, Math.min(options.limit ?? 12, 40));
  const cacheable = options.cache !== false && !options.current;
  const cacheKey = cacheable
    ? `${catalogSignature(catalog)}|${currentId}|${limit}`
    : null;
  if (cacheKey) {
    const cached = relatedCache.get(cacheKey);
    if (cached) return cached;
  }

  const current =
    options.current ?? catalog.find((movie) => movie.id === currentId) ?? null;

  if (!current) {
    const fallback = catalog
      .filter((movie) => movie && movie.id && movie.id !== currentId)
      .sort((a, b) => Number(b.year ?? 0) - Number(a.year ?? 0))
      .slice(0, limit)
      .map((movie) => ({
        id: movie.id,
        title: movie.title,
        year: movie.year,
        poster: movie.poster,
        tags: movie.tags ?? [],
        genre: movie.genre,
        youtubeId: movie.youtubeId,
        similarity: 0,
        reason: movie.genre ? String(movie.genre).split(',')[0].trim() : 'Popular pick',
      }));
    if (cacheKey) remember(cacheKey, fallback);
    return fallback;
  }

  const shortlist = buildShortlist(catalog, current, Math.max(60, limit * 4));
  if (shortlist.length === 0) return [];

  // TF-IDF cosine similarity on the current movie + shortlist.
  const subset: RecMovie[] = [current, ...shortlist];
  const tfidfScores = new Map<string, number>();
  try {
    const model = new ContentBasedRecommender({
      minScore: 0.005,
      maxSimilarDocuments: Math.max(shortlist.length, 1),
      maxVectorSize: 1200,
    });
    model.train(
      subset.map((movie) => ({
        id: movie.id,
        content: buildMovieContent({ ...movie, title: movie.title }),
      })),
    );
    const similar = model.getSimilarDocuments(
      current.id,
      0,
      Math.min(shortlist.length, Math.max(limit * 2, 16)),
    );
    for (const entry of similar) {
      if (entry && typeof entry.id === 'string' && typeof entry.score === 'number') {
        tfidfScores.set(entry.id, entry.score);
      }
    }
  } catch (error) {
    console.warn('Content-based recommender unavailable, using overlap fallback:', (error as Error).message);
  }

  const ranked = shortlist
    .map((movie) => {
      const tfidf = tfidfScores.get(movie.id) ?? 0;
      const heuristic = heuristicSimilarity(current, movie);
      const similarity =
        tfidf > 0
          ? clamp01(0.8 * clamp01(tfidf * 1.8) + 0.2 * heuristic)
          : clamp01(heuristic * 0.55);
      return { movie, similarity, heuristic };
    })
    .sort(
      (a, b) =>
        b.similarity - a.similarity ||
        b.heuristic - a.heuristic ||
        Number(b.movie.year ?? 0) - Number(a.movie.year ?? 0) ||
        a.movie.title.localeCompare(b.movie.title),
    );

  const picked = ranked.slice(0, limit).map((entry) => toRelated(entry.movie, entry.similarity, current));

  // Always fill the rail (e.g. a brand-new catalog row with no metadata yet).
  if (picked.length < limit) {
    const seen = new Set<string>([current.id, ...picked.map((movie) => movie.id)]);
    for (const movie of catalog) {
      if (picked.length >= limit) break;
      if (!movie || !movie.id || seen.has(movie.id)) continue;
      seen.add(movie.id);
      picked.push(toRelated(movie, 0.05, current));
    }
  }

  if (cacheKey) remember(cacheKey, picked);
  return picked;
}

function remember(key: string, value: RelatedMovie[]): void {
  if (relatedCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = relatedCache.keys().next().value;
    if (oldest !== undefined) relatedCache.delete(oldest);
  }
  relatedCache.set(key, value);
}

/** Test helper: clear the module-level static-similarity cache. */
export function clearRelatedMovieCache(): void {
  relatedCache.clear();
}

export { shortlistCandidates };
