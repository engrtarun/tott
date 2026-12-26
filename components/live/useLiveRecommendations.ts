'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAllProgress, tasteProfile } from '@/lib/watch-history';
import { historyTagsRecord } from '@/lib/recommendation-core';
import type { LiveFeedItem } from '@/lib/live-resolver';
import {
  LIVE_BANDIT_STATE_KEY,
  LIVE_FEEDBACK_KEY,
  LIVE_HISTORY_KEY,
  liveHistoryTaste,
  rankLiveRelated,
  recordLiveFeedback,
  recordLiveHistory,
  type LiveHistory,
  type LiveRelatedItem,
} from '@/lib/live-recommendations';

type FeedbackEntry = { rejected?: string[]; accepted?: string[]; updatedAt?: number };
type FeedbackStore = Record<string, FeedbackEntry>;

type ViewerState = {
  /** Local persistence + watch history are applied only after mount (SSR-safe). */
  ready: boolean;
  liveHistory: LiveHistory;
  movieHistoryTags: Record<string, number>;
  banditState: string | null;
  feedback: FeedbackStore;
};

const EMPTY_VIEWER: ViewerState = {
  ready: false,
  liveHistory: {},
  movieHistoryTags: {},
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
    // Private mode / quota: the rail still ranks with in-memory state.
  }
}

function readBanditState(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LIVE_BANDIT_STATE_KEY);
  } catch {
    return null;
  }
}

function writeBanditState(value: string | null): void {
  if (typeof window === 'undefined' || !value) return;
  try {
    window.localStorage.setItem(LIVE_BANDIT_STATE_KEY, value);
  } catch {
    // Persist is best-effort.
  }
}

function readFeedbackStore(): FeedbackStore {
  const stored = readJson<FeedbackStore>(LIVE_FEEDBACK_KEY, {});
  return stored && typeof stored === 'object' ? stored : {};
}

function readLiveHistory(): LiveHistory {
  const stored = readJson<LiveHistory>(LIVE_HISTORY_KEY, {});
  return stored && typeof stored === 'object' ? stored : {};
}

/**
 * Live "More like this" rail state.
 *
 *  - Fetches the server's mixed slate (similar news channels + movies matched
 *    to the channel's region/topics) for the channel that is playing now.
 *  - Once mounted, re-ranks that slate with simplebandit using local live-news
 *    watch taste and the viewer's movie taste profile (IndexedDB watch history).
 *  - Trains the bandit on suggestion clicks and "Not interested" dismissals,
 *    and hides rejected suggestions for the current channel.
 */
export function useLiveRecommendations({
  current,
  currentTitle,
  limit = 10,
}: {
  current: LiveFeedItem;
  /** Live stream title shown right now (adds breaking-news topics). */
  currentTitle?: string;
  limit?: number;
}) {
  const currentKey = current.id;
  // Slates are keyed by channel so switching channels never flashes the
  // previous channel's suggestions, and returning to a channel is instant.
  const [slates, setSlates] = useState<Record<string, LiveRelatedItem[]>>({});
  const [viewer, setViewer] = useState<ViewerState>(EMPTY_VIEWER);

  const currentRef = useRef(current);
  const currentTitleRef = useRef(currentTitle ?? '');
  const serverItemsRef = useRef<LiveRelatedItem[]>([]);
  const historyRef = useRef<LiveHistory>({});
  const movieHistoryRef = useRef<Record<string, number>>({});
  const banditStateRef = useRef<string | null>(null);
  const feedbackQueueRef = useRef<Promise<void>>(Promise.resolve());
  const cacheRef = useRef<Map<string, LiveRelatedItem[]>>(new Map());
  const mountedRef = useRef(true);

  useEffect(() => {
    currentRef.current = current;
    currentTitleRef.current = currentTitle ?? '';
  }, [current, currentTitle]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Load local persistence + movie taste after mount so the first client
  // render matches the server's deterministic similarity order.
  useEffect(() => {
    let cancelled = false;
    const storedBanditState = readBanditState();
    const storedFeedback = readFeedbackStore();
    const storedHistory = readLiveHistory();
    banditStateRef.current = storedBanditState;
    historyRef.current = storedHistory;
    queueMicrotask(() => {
      if (cancelled) return;
      setViewer((prev) => ({
        ...prev,
        ready: true,
        banditState: storedBanditState,
        feedback: storedFeedback,
        liveHistory: storedHistory,
      }));
    });

    getAllProgress()
      .then((history) => {
        if (cancelled) return;
        const movieHistoryTags = historyTagsRecord(tasteProfile(history));
        movieHistoryRef.current = movieHistoryTags;
        setViewer((prev) => ({ ...prev, movieHistoryTags }));
      })
      .catch(() => {
        // Movie history is optional; static similarity still works.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Remember what the viewer tuned into, and fetch a fresh recommendation slate
  // whenever the player switches to another live channel.
  useEffect(() => {
    const nextHistory = recordLiveHistory(historyRef.current, current);
    historyRef.current = nextHistory;
    writeJson(LIVE_HISTORY_KEY, nextHistory);
    setViewer((prev) => ({ ...prev, liveHistory: nextHistory }));

    const controller = new AbortController();
    let cancelled = false;
    const cached = cacheRef.current.get(currentKey);
    serverItemsRef.current = cached ?? [];
    if (cached) {
      setSlates((prev) => (prev[currentKey] === cached ? prev : { ...prev, [currentKey]: cached }));
    }

    fetch(
      `/api/live/related?id=${encodeURIComponent(currentKey)}&limit=${limit}`,
      { signal: controller.signal },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { items?: LiveRelatedItem[] } | null) => {
        if (cancelled) return;
        const items = Array.isArray(data?.items) ? data.items : [];
        if (items.length > 0) {
          cacheRef.current.set(currentKey, items);
          serverItemsRef.current = items;
          setSlates((prev) => ({ ...prev, [currentKey]: items }));
        } else if (!cached) {
          setSlates((prev) => (prev[currentKey] ? prev : { ...prev, [currentKey]: [] }));
        }
      })
      .catch(() => {
        if (cancelled) return;
        if (!cached) {
          setSlates((prev) => (prev[currentKey] ? prev : { ...prev, [currentKey]: [] }));
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
    // `current` is intentionally only tracked through its stable id here: live
    // title updates change nothing about which channel slate to fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentKey, limit]);

  const serverItems = useMemo(
    () => slates[currentKey] ?? [],
    [slates, currentKey],
  );
  const loading = slates[currentKey] === undefined;

  const rejectedKeys = useMemo(() => {
    const entry = viewer.feedback[currentKey];
    return new Set(Array.isArray(entry?.rejected) ? entry.rejected : []);
  }, [viewer.feedback, currentKey]);

  const ranked = useMemo(() => {
    const usable = serverItems.filter(
      (item) => !(item.kind === 'news' && item.channelId === current.channelId),
    );
    if (!viewer.ready || usable.length === 0) return usable;
    return rankLiveRelated({
      current,
      currentTitle: currentTitle ?? '',
      items: usable,
      liveTaste: liveHistoryTaste(viewer.liveHistory),
      movieHistoryTags: viewer.movieHistoryTags,
      banditState: viewer.banditState,
    }).items;
  }, [
    serverItems,
    current,
    currentTitle,
    viewer.ready,
    viewer.liveHistory,
    viewer.movieHistoryTags,
    viewer.banditState,
  ]);

  const items = useMemo(
    () => ranked.filter((item) => !rejectedKeys.has(item.key)),
    [ranked, rejectedKeys],
  );

  const submitFeedback = useCallback((actionId: string, accepted: boolean) => {
    if (!actionId) return;
    const channelAtCall = currentRef.current;
    const itemsAtCall = serverItemsRef.current;
    const titleAtCall = currentTitleRef.current;
    const targetKey = channelAtCall.id;

    if (!accepted) {
      // Optimistic: hide the dismissed card right away, then teach the bandit.
      setViewer((prev) => {
        const existing = prev.feedback[targetKey] ?? {};
        const rejected = Array.from(new Set([...(existing.rejected ?? []), actionId])).slice(-40);
        const nextFeedback: FeedbackStore = {
          ...prev.feedback,
          [targetKey]: { ...existing, rejected, updatedAt: Date.now() },
        };
        writeJson(LIVE_FEEDBACK_KEY, nextFeedback);
        return { ...prev, feedback: nextFeedback };
      });
    }

    feedbackQueueRef.current = feedbackQueueRef.current
      .then(async () => {
        const nextState = await recordLiveFeedback({
          current: channelAtCall,
          currentTitle: titleAtCall,
          items: itemsAtCall,
          liveTaste: liveHistoryTaste(historyRef.current),
          movieHistoryTags: movieHistoryRef.current,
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
          const existing = prev.feedback[targetKey] ?? {};
          const acceptedIds = Array.from(new Set([...(existing.accepted ?? []), actionId])).slice(-40);
          const nextFeedback: FeedbackStore = {
            ...prev.feedback,
            [targetKey]: { ...existing, accepted: acceptedIds, updatedAt: Date.now() },
          };
          writeJson(LIVE_FEEDBACK_KEY, nextFeedback);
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

  return { items, loading, accept, reject };
}
