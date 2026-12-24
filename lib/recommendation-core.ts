// Shared recommendation primitives used on both sides of the wire.
//
// Two researched libraries power the "More like this" rail:
//  - content-based-recommender (server, lib/recommendations.ts) gives static
//    TF-IDF/cosine similarity between the current movie and nearby titles.
//  - simplebandit (here) turns click / "not interested" feedback into a
//    contextual-bandit probability that re-ranks those static candidates.
//
// This module is browser-safe: no Node imports and no direct storage access,
// so `node --test` can load it directly and the client bundle can import it.

import { SimpleBandit } from 'simplebandit';
import type { IAction, IRecommendation } from 'simplebandit';

export type RecMovie = {
  id: string;
  title: string;
  year?: string | number;
  poster?: string;
  tags?: string[];
  genre?: string;
  quality?: string;
  director?: string;
  stars?: string;
  youtubeId?: string;
};

export type RelatedMovie = {
  id: string;
  title: string;
  year?: string | number;
  poster?: string;
  tags: string[];
  genre?: string;
  youtubeId?: string;
  /** Static similarity in [0, 1] (TF-IDF cosine or heuristic fallback). */
  similarity: number;
  /** Softmax probability from the contextual bandit after re-ranking. */
  probability?: number;
  /** Blended ranking score (similarity + bandit probability). */
  score?: number;
  /** Short human-readable match reason, e.g. "Comedy · Bollywood Classics". */
  reason?: string;
};

type FeatureSource = Pick<RecMovie, 'genre' | 'tags' | 'year' | 'director' | 'stars'>;

const RESOLUTION_TAG = /^(?:\d{3,4}p|[248]k|fhd|uhd|hd|sd|web-?dl|webrip|hdtv|hdrip|bluray)$/i;
const MAX_FEATURES = 12;
const DEFAULT_BANDIT_WEIGHT = 0.18;

function cleanToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function slug(value: string): string {
  return cleanToken(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

function unique<T>(values: T[]): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

export function movieGenreTokens(movie: Pick<RecMovie, 'genre'>): string[] {
  if (!movie.genre) return [];
  return unique(
    String(movie.genre)
      .split(/[,/&|]+/)
      .map(cleanToken)
      .filter((token) => token.length > 0),
  );
}

export function movieTagTokens(movie: Pick<RecMovie, 'tags'>): string[] {
  if (!Array.isArray(movie.tags)) return [];
  return unique(
    movie.tags
      .map((tag) => cleanToken(String(tag ?? '')))
      .filter((tag) => tag.length > 0 && !RESOLUTION_TAG.test(tag)),
  );
}

export function moviePeopleTokens(movie: Pick<RecMovie, 'director' | 'stars'>): string[] {
  const raw = [movie.director ?? '', ...String(movie.stars ?? '').split(',')];
  return unique(raw.map(cleanToken).filter((name) => name.length > 1));
}

export function movieDecade(movie: Pick<RecMovie, 'year'>): number | null {
  const year = typeof movie.year === 'number' ? movie.year : Number.parseInt(String(movie.year ?? ''), 10);
  if (!Number.isFinite(year) || year < 1900 || year > 2100) return null;
  return Math.floor(year / 10) * 10;
}

/** Text document fed to content-based-recommender's TF-IDF vectorizer. */
export function buildMovieContent(movie: FeatureSource & { title?: string }): string {
  const genres = movieGenreTokens(movie);
  const tags = movieTagTokens(movie);
  const people = moviePeopleTokens(movie);
  const decade = movieDecade(movie);
  return [
    movie.title ?? '',
    genres.join(' '),
    genres.join(' '),
    tags.join(' '),
    tags.join(' '),
    people.join(' '),
    decade !== null ? String(decade) : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Cheap pre-filter used before the TF-IDF model is trained: it keeps the model
 * working on a ~60-title shortlist instead of the whole archive (fast on both
 * Node and Cloudflare Workers).
 */
export function prefilterScore(current: FeatureSource, candidate: FeatureSource): number {
  const currentGenres = new Set(movieGenreTokens(current));
  const candidateGenres = new Set(movieGenreTokens(candidate));
  const currentTags = new Set(movieTagTokens(current));
  const candidateTags = new Set(movieTagTokens(candidate));
  const currentPeople = new Set(moviePeopleTokens(current));
  const candidatePeople = new Set(moviePeopleTokens(candidate));

  let score = 0;
  for (const genre of candidateGenres) {
    if (currentGenres.has(genre)) score += 4;
  }
  for (const tag of candidateTags) {
    if (currentTags.has(tag)) score += 2.2;
  }
  for (const person of candidatePeople) {
    if (currentPeople.has(person)) score += 2;
  }

  const yearA = Number(current.year);
  const yearB = Number(candidate.year);
  if (Number.isFinite(yearA) && yearA > 1900 && Number.isFinite(yearB) && yearB > 1900) {
    const diff = Math.abs(yearA - yearB);
    if (diff <= 5) score += 1.2;
    else if (diff <= 10) score += 0.6;
    score -= diff * 0.01;
  }
  return score;
}

/** Deterministic overlap similarity in [0, 1]; fallback when TF-IDF misses. */
export function heuristicSimilarity(current: FeatureSource, candidate: FeatureSource): number {
  const dice = (a: string[], b: string[]): number => {
    if (a.length === 0 || b.length === 0) return 0;
    const setB = new Set(b);
    const shared = a.filter((value) => setB.has(value)).length;
    return (2 * shared) / (a.length + b.length);
  };
  const genre = dice(movieGenreTokens(current), movieGenreTokens(candidate));
  const tags = dice(movieTagTokens(current), movieTagTokens(candidate));
  const people = dice(moviePeopleTokens(current), moviePeopleTokens(candidate));

  const yearA = Number(current.year);
  const yearB = Number(candidate.year);
  const decade =
    Number.isFinite(yearA) && yearA > 1900 && Number.isFinite(yearB) && yearB > 1900
      ? Math.max(0, 1 - Math.min(1, Math.abs(yearA - yearB) / 25))
      : 0;

  const similarity = genre * 0.5 + tags * 0.27 + people * 0.13 + decade * 0.1;
  return clamp01(similarity);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function shortlistCandidates<T extends RecMovie>(
  catalog: T[],
  currentId: string,
  max = 60,
): T[] {
  const seen = new Set<string>([currentId]);
  const current = catalog.find((movie) => movie.id === currentId);
  const uniqueCatalog: T[] = [];
  for (const movie of catalog) {
    if (!movie || !movie.id || seen.has(movie.id)) continue;
    seen.add(movie.id);
    uniqueCatalog.push(movie);
  }
  if (!current) {
    return uniqueCatalog
      .sort((a, b) => Number(b.year ?? 0) - Number(a.year ?? 0))
      .slice(0, Math.max(0, max));
  }
  return uniqueCatalog
    .map((movie) => ({ movie, score: prefilterScore(current, movie) }))
    .sort((a, b) => b.score - a.score || Number(b.movie.year ?? 0) - Number(a.movie.year ?? 0))
    .slice(0, Math.max(0, max))
    .map((entry) => entry.movie);
}

/** Contextual feature names describing a movie for the bandit. */
export function movieRecFeatures(movie: FeatureSource, max = MAX_FEATURES): string[] {
  const features: string[] = [];
  for (const genre of movieGenreTokens(movie).slice(0, 4)) {
    const key = slug(genre);
    if (key) features.push(`genre:${key}`);
  }
  const genreKeys = new Set(movieGenreTokens(movie).map(slug));
  for (const tag of movieTagTokens(movie)) {
    const key = slug(tag);
    if (!key || genreKeys.has(key)) continue;
    features.push(`tag:${key}`);
    if (features.length >= 8) break;
  }
  const decade = movieDecade(movie);
  if (decade !== null) features.push(`decade:${decade}`);

  const people = moviePeopleTokens(movie);
  const director = movie.director ? slug(String(movie.director)) : '';
  if (director) features.push(`dir:${director}`);
  for (const star of people) {
    if (director && slug(star) === director) continue;
    const key = slug(star);
    if (key) features.push(`star:${key}`);
    if (features.filter((f) => f.startsWith('star:')).length >= 2) break;
  }
  return unique(features).slice(0, max);
}

function toActions(movies: RelatedMovie[]): IAction[] {
  return movies.map((movie) => {
    const features: Record<string, number> = {};
    for (const feature of movieRecFeatures(movie)) features[feature] = 1;
    return { actionId: movie.id, features };
  });
}

/**
 * Bandit context: the current movie's genre/tags/decade plus the viewer's
 * taste profile (tag weights from local watch history), all clamped to [-1, 1]
 * as required by simplebandit's oracle.
 */
export function buildBanditContext(
  current: FeatureSource,
  historyTags?: Record<string, number>,
): Record<string, number> {
  const context: Record<string, number> = {};
  for (const genre of movieGenreTokens(current).slice(0, 4)) {
    const key = slug(genre);
    if (key) context[`genre:${key}`] = 1;
  }
  for (const tag of movieTagTokens(current).slice(0, 4)) {
    const key = slug(tag);
    if (key && context[`tag:${key}`] === undefined) context[`tag:${key}`] = 0.8;
  }
  const decade = movieDecade(current);
  if (decade !== null) context[`decade:${decade}`] = 0.6;

  if (historyTags) {
    const entries = Object.entries(historyTags)
      .map(([tag, weight]) => [slug(tag), Number(weight)] as const)
      .filter(([key, weight]) => key.length > 0 && Number.isFinite(weight) && weight > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
    const maxWeight = entries[0]?.[1] ?? 0;
    if (maxWeight > 0) {
      for (const [key, weight] of entries) {
        const feature = `tag:${key}`;
        if (context[feature] !== undefined) continue;
        context[feature] = Math.min(0.9, (weight / maxWeight) * 0.8);
      }
    }
  }

  const limited: Record<string, number> = {};
  for (const key of Object.keys(context).slice(0, MAX_FEATURES)) {
    const value = context[key];
    if (Number.isFinite(value)) limited[key] = Math.min(1, Math.max(-1, value));
  }
  return limited;
}

export function describeReason(current: FeatureSource, candidate: FeatureSource): string {
  const sharedGenres: string[] = [];
  const currentGenres = new Set(movieGenreTokens(current));
  for (const genre of movieGenreTokens(candidate)) {
    if (currentGenres.has(genre)) sharedGenres.push(genre);
  }
  const sharedTags: string[] = [];
  const currentTags = new Set(movieTagTokens(current));
  for (const tag of movieTagTokens(candidate)) {
    if (!currentTags.has(tag)) continue;
    if (sharedGenres.some((genre) => genre === tag)) continue;
    sharedTags.push(tag);
  }
  const label = (value: string) => value.replace(/\b\w/g, (char) => char.toUpperCase());
  const parts = [
    ...sharedGenres.slice(0, 1).map(label),
    ...sharedTags.slice(0, 1).map(label),
  ];
  if (parts.length > 0) return parts.join(' · ');
  if (candidate.genre) return String(candidate.genre).split(',')[0].trim();
  return 'Similar pick';
}

function restoreBandit(
  actions: IAction[],
  banditState: string | null | undefined,
  temperature: number,
  slateSize: number,
): SimpleBandit {
  if (banditState) {
    try {
      const restored = SimpleBandit.fromJSON(banditState, actions);
      if (restored.actionsMap && Object.keys(restored.actionsMap).length > 0) return restored;
    } catch {
      // Corrupt/outdated state: start fresh.
    }
  }
  return new SimpleBandit({ actions, temperature, slateSize });
}

export type BanditRankOptions = {
  current: FeatureSource;
  candidates: RelatedMovie[];
  historyTags?: Record<string, number>;
  banditState?: string | null;
  /** Softmax temperature; lower = exploits learned weights harder. */
  temperature?: number;
  /** How much the bandit probability can shift the static similarity. */
  banditWeight?: number;
};

export type BanditRankResult = {
  items: RelatedMovie[];
  /** Serialized bandit state so callers can persist it. */
  banditState: string | null;
};

/**
 * Re-rank static candidates with simplebandit's softmax probabilities.
 * Pure/deterministic for a given banditState + context, so SSR hydration is
 * stable (the server ships the static similarity order; the client applies
 * the learned re-rank once local feedback/history is available).
 */
export function rankWithBandit({
  current,
  candidates,
  historyTags,
  banditState,
  temperature = 0.35,
  banditWeight = DEFAULT_BANDIT_WEIGHT,
}: BanditRankOptions): BanditRankResult {
  if (candidates.length === 0) return { items: [], banditState: banditState ?? null };

  const actions = toActions(candidates);
  const bandit = restoreBandit(actions, banditState, temperature, Math.min(5, candidates.length));
  const context = buildBanditContext(current, historyTags);
  const scored = bandit.getScoredActions(context, {
    include: candidates.map((movie) => movie.id),
  });
  const scoreMap = new Map(scored.map((entry) => [entry.actionId, entry]));
  const maxProbability = Math.max(0, ...scored.map((entry) => entry.probability));

  const items = candidates
    .map((movie) => {
      const entry = scoreMap.get(movie.id);
      const probability = entry?.probability ?? 0;
      const normalizedProbability = maxProbability > 0 ? probability / maxProbability : 0;
      const similarity = clamp01(movie.similarity);
      const score =
        similarity * (1 - banditWeight) + normalizedProbability * banditWeight;
      return {
        ...movie,
        tags: movie.tags ?? [],
        probability,
        score: Number(score.toFixed(6)),
        reason: movie.reason || describeReason(current, movie),
      };
    })
    .sort(
      (a, b) =>
        (b.score ?? 0) - (a.score ?? 0) ||
        (b.probability ?? 0) - (a.probability ?? 0) ||
        b.similarity - a.similarity ||
        a.title.localeCompare(b.title),
    );

  return { items, banditState: bandit.toJSON() };
}

export type BanditFeedbackOptions = {
  current: FeatureSource;
  candidates: RelatedMovie[];
  historyTags?: Record<string, number>;
  banditState?: string | null;
  actionId: string;
  /** true = clicked/watched (reward 1), false = "not interested" (reward 0). */
  accepted: boolean;
  temperature?: number;
};

/** Train the contextual bandit on a click/reject and return the new state JSON. */
export async function recordBanditFeedback({
  current,
  candidates,
  historyTags,
  banditState,
  actionId,
  accepted,
  temperature = 0.35,
}: BanditFeedbackOptions): Promise<string | null> {
  if (!candidates.some((movie) => movie.id === actionId)) return banditState ?? null;
  const actions = toActions(candidates);
  const bandit = restoreBandit(actions, banditState, temperature, Math.min(5, candidates.length));
  const context = buildBanditContext(current, historyTags);
  const scored = bandit.getScoredActions(context, { include: [actionId] })[0];
  if (!scored) return banditState ?? null;

  const recommendation: IRecommendation = {
    recommendationId: `ui-${Date.now().toString(36)}`,
    context,
    actionId,
    score: scored.score,
    probability: scored.probability,
  };
  try {
    if (accepted) await bandit.accept(recommendation);
    else await bandit.feedback(recommendation, 'click', 0, actionId);
    return bandit.toJSON();
  } catch {
    return banditState ?? null;
  }
}

export const BANDIT_STATE_KEY = 'tott-rec-bandit-v1';
export const BANDIT_FEEDBACK_KEY = 'tott-rec-feedback-v1';
export const DEFAULT_RELATED_LIMIT = 12;

/** Normalise history tag weights into a plain record for the bandit context. */
export function historyTagsRecord(history: Map<string, number> | Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  const entries = history instanceof Map ? Array.from(history.entries()) : Object.entries(history);
  for (const [tag, weight] of entries) {
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) continue;
    const key = cleanToken(String(tag));
    if (!key) continue;
    out[key] = (out[key] ?? 0) + weight;
  }
  return out;
}
