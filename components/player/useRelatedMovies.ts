'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAllProgress, tasteProfile } from '@/lib/watch-history';
import {
  BANDIT_FEEDBACK_KEY,
  BANDIT_STATE_KEY,
  historyTagsRecord,
  rankWithBandit,
  recordBanditFeedback,
  type RelatedMovie,
} from '@/lib/recommendation-core';
import type { PlayerMovieMeta, PlayerRelatedMovie } from './types';

type FeedbackEntry = { rejected?: string[]; accepted?: string[]; updatedAt?: number };
type FeedbackStore = Record<string, FeedbackEntry>;

type ViewerState = {
  /** Local persistence + watch history are applied only after mount (SSR-safe). */
  ready: boolean;
  historyTags: Record<string, number>;
  banditState: string | null;
  feedback: FeedbackStore;
};

const EMPTY_VIEWER: ViewerState = {
  ready: false,
  historyTags: {},
  banditState: null,
  feedback: {},
};

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode / quota: the rail still ranks with the in-memory state.
  }
}

function readBanditState(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(BANDIT_STATE_KEY);
  } catch {
    return null;
  }
}

function writeBanditState(value: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (value) window.localStorage.setItem(BANDIT_STATE_KEY, value);
  } catch {
    // Persist is best-effort.
  }
}

function readFeedbackStore(): FeedbackStore {
  const stored = readJson<FeedbackStore>(BANDIT_FEEDBACK_KEY, {});
  return stored && typeof stored === 'object' ? stored : {};
}

function toCandidates(movies: PlayerRelatedMovie[]): RelatedMovie[] {
  return movies.map((movie) => ({
    id: movie.id,
    title: movie.title,
    year: movie.year,
    poster: movie.poster,
    tags: movie.tags ?? [],
    genre: movie.genre,
    youtubeId: movie.youtubeId,
    similarity: movie.similarity ?? 0.5,
    reason: movie.reason,
  }));
}

function fromRanked(candidates: RelatedMovie[]): PlayerRelatedMovie[] {
  return candidates.map((movie) => ({
    id: movie.id,
    title: movie.title,
    year: movie.year,
    poster: movie.poster,
    tags: movie.tags ?? [],
    genre: movie.genre,
    youtubeId: movie.youtubeId ?? '',
    similarity: movie.similarity,
    probability: movie.probability,
    score: movie.score,
    reason: movie.reason,
  }));
}

/**
 * Client-side recommendation rail state:
 *  - starts from the server's TF-IDF/overlap similarity order (SSR-safe),
 *  - re-ranks with simplebandit using the viewer's taste profile (IndexedDB
 *    watch history) and persisted bandit state once mounted,
 *  - records clicks (`accept`) and "Not interested" (`reject`) back into the
 *    bandit so later rails learn from the viewer.
 */
export function useRelatedMovies({
  current,
  movies,
  excludeYoutubeId,
}: {
  current: PlayerMovieMeta & { id: string };
  movies: PlayerRelatedMovie[];
  /** Hide the movie that is currently playing in the same player. */
  excludeYoutubeId?: string;
}) {
  const currentId = current.id;
  const [viewer, setViewer] = useState<ViewerState>(EMPTY_VIEWER);
  const mountedRef = useRef(true);
  const currentRef = useRef(current);
  const moviesRef = useRef(movies);
  const historyTagsRef = useRef<Record<string, number>>({});
  const banditStateRef = useRef<string | null>(null);
  const feedbackQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    currentRef.current = current;
    moviesRef.current = movies;
  }, [current, movies]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Load local persistence + watch history after mount so the first client
  // render matches the server's deterministic TF-IDF order.
  useEffect(() => {
    let cancelled = false;
    const storedBanditState = readBanditState();
    const storedFeedback = readFeedbackStore();
    queueMicrotask(() => {
      if (cancelled) return;
      banditStateRef.current = storedBanditState;
      setViewer((prev) => ({
        ...prev,
        ready: true,
        banditState: storedBanditState,
        feedback: Object.keys(prev.feedback).length > 0 ? prev.feedback : storedFeedback,
      }));
    });

    getAllProgress()
      .then((history) => {
        if (cancelled) return;
        const historyTags = historyTagsRecord(tasteProfile(history));
        historyTagsRef.current = historyTags;
        setViewer((prev) => ({ ...prev, historyTags }));
      })
      .catch(() => {
        // History is optional; the similarity order still works.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const rejectedIds = useMemo(() => {
    const entry = viewer.feedback[currentId];
    return new Set(Array.isArray(entry?.rejected) ? entry.rejected : []);
  }, [viewer.feedback, currentId]);

  const ranked = useMemo(() => {
    if (!viewer.ready) return movies;
    const candidates = toCandidates(movies);
    if (candidates.length === 0) return [];
    const result = rankWithBandit({
      current,
      candidates,
      historyTags: viewer.historyTags,
      banditState: viewer.banditState,
    });
    return fromRanked(result.items);
  }, [movies, current, viewer.ready, viewer.historyTags, viewer.banditState]);

  const items = useMemo(
    () =>
      ranked.filter(
        (movie) =>
          !rejectedIds.has(movie.id) &&
          (!excludeYoutubeId || movie.youtubeId !== excludeYoutubeId),
      ),
    [ranked, rejectedIds, excludeYoutubeId],
  );

  const submitFeedback = useCallback((actionId: string, accepted: boolean) => {
    if (!actionId) return;
    const movieAtCall = currentRef.current;
    const moviesAtCall = moviesRef.current;
    const targetMovieId = movieAtCall.id;

    if (!accepted) {
      // Optimistic: hide the dismissed card right away, then teach the bandit.
      setViewer((prev) => {
        const existing = prev.feedback[targetMovieId] ?? {};
        const rejected = Array.from(new Set([...(existing.rejected ?? []), actionId])).slice(-30);
        const nextFeedback: FeedbackStore = {
          ...prev.feedback,
          [targetMovieId]: { ...existing, rejected, updatedAt: Date.now() },
        };
        writeJson(BANDIT_FEEDBACK_KEY, nextFeedback);
        return { ...prev, feedback: nextFeedback };
      });
    }

    feedbackQueueRef.current = feedbackQueueRef.current
      .then(async () => {
        const candidates = toCandidates(moviesAtCall);
        const nextState = await recordBanditFeedback({
          current: movieAtCall,
          candidates,
          historyTags: historyTagsRef.current,
          banditState: banditStateRef.current,
          actionId,
          accepted,
        });
        if (nextState) {
          banditStateRef.current = nextState;
          writeBanditState(nextState);
        }
        if (!mountedRef.current) return;
        setViewer((prev) => {
          if (!accepted) {
            return { ...prev, banditState: nextState ?? prev.banditState };
          }
          const existing = prev.feedback[targetMovieId] ?? {};
          const acceptedIds = Array.from(new Set([...(existing.accepted ?? []), actionId])).slice(-30);
          const nextFeedback: FeedbackStore = {
            ...prev.feedback,
            [targetMovieId]: { ...existing, accepted: acceptedIds, updatedAt: Date.now() },
          };
          writeJson(BANDIT_FEEDBACK_KEY, nextFeedback);
          return {
            ...prev,
            banditState: nextState ?? prev.banditState,
            feedback: nextFeedback,
          };
        });
      })
      .catch(() => {
        // Bandit failures must never break playback/rail.
      });
  }, []);

  const accept = useCallback(
    (actionId: string) => {
      submitFeedback(actionId, true);
    },
    [submitFeedback],
  );

  const reject = useCallback(
    (actionId: string) => {
      submitFeedback(actionId, false);
    },
    [submitFeedback],
  );

  return { items, accept, reject };
}
