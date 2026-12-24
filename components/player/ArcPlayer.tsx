'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MoveHorizontal } from 'lucide-react';
import {
  ASPECT_OPTIONS,
  DEFAULT_PLAYER_SETTINGS,
  SPEED_OPTIONS,
  clamp,
  dimOpacity,
  formatRemaining,
  formatTime,
  loadPlayerSettings,
  qualityLabel,
  savePlayerSettings,
  type AspectRatioMode,
  type PlayerSettings,
} from '@/lib/player-settings';
import {
  addPlaylistItem,
  isFavorite,
  isInPlaylist,
  loadPlayerLibrary,
  removeFavoriteItem,
  removePlaylistItem,
  savePlayerLibrary,
  toggleFavoriteItem,
  type LibraryItem,
  type PlayerLibrary,
} from '@/lib/player-library';
import { getProgress, isResumable, saveProgress } from '@/lib/watch-history';
import {
  captureElementFrame,
  downloadBlob,
  screenshotFileName,
} from '@/lib/player-capture';
import {
  computePopupRect,
  movePopupRect,
  popupPrefsFromRect,
  resizePopupRect,
  type PopupRect,
} from '@/lib/player-popup';
import PlayerTopBar from './PlayerTopBar';
import PlayerBottomBar from './PlayerBottomBar';
import PlayOptionsSheet from './PlayOptionsSheet';
import PlaylistSheet from './PlaylistSheet';
import SettingsSheet from './SettingsSheet';
import GestureLayer from './GestureLayer';
import GestureGuide from './GestureGuide';
import RelatedMoviesRail from './RelatedMoviesRail';
import ShortcutsSheet from './ShortcutsSheet';
import { useRelatedMovies } from './useRelatedMovies';
import {
  AbRepeatSheet,
  AspectSheet,
  AudioSheet,
  CaptionsSheet,
  EqualizerSheet,
  FeedbackSheet,
  PropertiesSheet,
  QualitySheet,
  SpeedSheet,
  TimerSheet,
} from './PlayerSheets';
import {
  ErrorOverlay,
  GestureHudView,
  LoadingOverlay,
  PlaybackStatusOverlay,
  ResumePromptOverlay,
  ToastView,
  UnlockOverlay,
} from './PlayerOverlays';
import { useMediaSession } from './useMediaSession';
import {
  embedBaseUrl,
  loadYouTubeApi,
  pipEmbedPageUrl,
  youtubeWatchUrl,
  type YTPlayer,
} from './youtube';
import type {
  CaptionTrack,
  GestureHud,
  PlayerItem,
  PlayerRelatedMovie,
  PlayerSheetId,
  ResumePromptState,
  SleepTimerState,
} from './types';

const IDLE_TIMER: SleepTimerState = { mode: 'off', endsAt: null, remaining: 0, totalMinutes: 0 };
const IDLE_AB: { a: number | null; b: number | null } = { a: null, b: null };
const ID_RE = /^[\w-]{11}$/;

function isValidId(value: string | undefined | null): value is string {
  return typeof value === 'string' && ID_RE.test(value);
}

function buildQueue(
  youtubeId: string,
  title: string,
  trailerId: string | undefined,
  watchId: string | undefined,
  poster: string | undefined,
  tags: string[],
  extraQueue?: PlayerItem[],
  related?: PlayerRelatedMovie[],
): PlayerItem[] {
  const list: PlayerItem[] = [];
  if (isValidId(youtubeId)) {
    list.push({ key: 'movie', youtubeId, title, mode: 'movie', watchId, poster, tags });
  }
  // Related picks continue the queue right after the movie (matches the rail's
  // "Up next" pick and autoplay-next). Duplicate video ids are skipped.
  if (Array.isArray(related)) {
    for (const movie of related) {
      if (!movie || !movie.id || !isValidId(movie.youtubeId)) continue;
      if (list.some((entry) => entry.youtubeId === movie.youtubeId)) continue;
      const key = `related:${movie.id}`;
      if (list.some((entry) => entry.key === key)) continue;
      list.push({
        key,
        youtubeId: movie.youtubeId,
        title: movie.title,
        subtitle: movie.year ? String(movie.year) : 'Related',
        mode: 'movie',
        watchId: movie.id,
        poster: movie.poster,
        tags: movie.tags ?? [],
        year: movie.year,
        genre: movie.genre,
      });
    }
  }
  if (isValidId(trailerId) && !list.some((entry) => entry.youtubeId === trailerId)) {
    list.push({
      key: 'trailer',
      youtubeId: trailerId,
      title,
      subtitle: 'Trailer',
      mode: 'trailer',
      poster,
      tags,
    });
  }
  if (Array.isArray(extraQueue)) {
    for (const item of extraQueue) {
      if (!item || !isValidId(item.youtubeId)) continue;
      const key = item.key && !list.some((entry) => entry.key === item.key)
        ? item.key
        : `queue:${item.youtubeId}`;
      if (list.some((entry) => entry.key === key)) continue;
      list.push({ ...item, key });
    }
  }
  return list;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

type BatteryLike = {
  level: number;
  charging: boolean;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

type DocumentPipApi = {
  requestWindow?: (options?: { width?: number; height?: number }) => Promise<Window>;
};

type PipEntry = { win: Window; resume: boolean };

export interface ArcPlayerProps {
  youtubeId: string;
  title: string;
  trailerId?: string;
  watchId?: string;
  poster?: string;
  tags?: string[];
  initialMode: 'movie' | 'trailer';
  queue?: PlayerItem[];
  /** "More like this" candidates in static similarity order (server-ranked). */
  related?: PlayerRelatedMovie[];
  /** Current movie metadata for the recommendation bandit context. */
  year?: string | number;
  genre?: string;
  director?: string;
  stars?: string;
  /**
   * Render inline inside a host dialog/card (Next on ToTT preview) instead of
   * covering the whole viewport with the fixed fullscreen overlay. The shell
   * still fills the host with 16:9 sizing, and fullscreen/pseudo-fullscreen
   * keep working on top of it.
   */
  embedded?: boolean;
  onClose: () => void;
}

export default function ArcPlayer({
  youtubeId,
  title,
  trailerId,
  watchId,
  poster,
  tags = [],
  initialMode,
  queue,
  related = [],
  year,
  genre,
  director,
  stars,
  embedded = false,
  onClose,
}: ArcPlayerProps) {
  const [settings, setSettings] = useState<PlayerSettings>(() => loadPlayerSettings());
  const [items, setItems] = useState<PlayerItem[]>(() =>
    buildQueue(youtubeId, title, trailerId, watchId, poster, tags, queue, related),
  );
  const [activeKey, setActiveKey] = useState<string>(() => {
    const preferred = initialMode === 'trailer' ? ['trailer', 'movie'] : ['movie', 'trailer'];
    for (const key of preferred) {
      if (items.some((item) => item.key === key)) return key;
    }
    return items.find((item) => item.mode === initialMode)?.key ?? items[0]?.key ?? '';
  });
  const fallbackItem: PlayerItem = { key: '', youtubeId: '', title, mode: initialMode };
  const activeItem = items.find((item) => item.key === activeKey) ?? items[0] ?? fallbackItem;

  const [library, setLibrary] = useState<PlayerLibrary>(() => loadPlayerLibrary());
  const [rate, setRate] = useState<number>(() =>
    clamp(settings.rememberSpeed ? settings.speed : 1, 0.25, 2),
  );
  const [volume, setVolume] = useState<number>(() => clamp(settings.volume, 0, 100));
  const [muted, setMuted] = useState<boolean>(() => settings.muted);
  const [aspect, setAspect] = useState<AspectRatioMode>(() =>
    settings.rememberAspect ? settings.aspect : 'fit',
  );
  const [brightness, setBrightness] = useState<number>(() =>
    settings.rememberBrightness ? settings.brightness : 100,
  );

  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [loadedFraction, setLoadedFraction] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [mini, setMini] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [locked, setLocked] = useState(false);
  const [unlockButtonVisible, setUnlockButtonVisible] = useState(false);
  const [sheet, setSheet] = useState<PlayerSheetId>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [apiFailed, setApiFailed] = useState(false);
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [resumePrompt, setResumePrompt] = useState<ResumePromptState | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [guideOpen, setGuideOpen] = useState<boolean>(
    () => !settings.gestureGuideSeen && settings.gesturesEnabled,
  );
  const [quality, setQuality] = useState('auto');
  const [qualityLevels, setQualityLevels] = useState<string[]>([]);
  const [captions, setCaptions] = useState<CaptionTrack[]>([]);
  const [captionsSupported, setCaptionsSupported] = useState(true);
  const [timer, setTimer] = useState<SleepTimerState>(IDLE_TIMER);
  const [ab, setAb] = useState<{ a: number | null; b: number | null }>(IDLE_AB);
  const [hud, setHud] = useState<GestureHud | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [pipActive, setPipActive] = useState(false);
  const [clockMs, setClockMs] = useState(0);
  const [battery, setBattery] = useState<{ level: number; charging: boolean } | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });
  const [miniRect, setMiniRect] = useState<PopupRect | null>(null);
  const [screenshotBusy, setScreenshotBusy] = useState(false);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const activeItemRef = useRef(activeItem);
  const settingsRef = useRef(settings);
  const itemsRef = useRef(items);
  const activeKeyRef = useRef(activeKey);
  const timerRef = useRef(timer);
  const abRef = useRef(ab);
  const resumePromptRef = useRef(resumePrompt);
  const guideOpenRef = useRef(guideOpen);
  const miniRef = useRef(mini);
  const controlsRef = useRef(showControls);
  const sheetRef = useRef(sheet);
  const aspectRef = useRef(aspect);
  const brightnessRef = useRef(brightness);
  const stateRef = useRef({
    currentTime: 0,
    duration: 0,
    rate,
    volume,
    muted,
    isPlaying: false,
  });

  const hideTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const unlockTimerRef = useRef<number | null>(null);
  const hudSeqRef = useRef(0);
  const guideAutoPlayRef = useRef(true);
  const endedRef = useRef<() => void>(() => {});
  const pipEntryRef = useRef<PipEntry | null>(null);
  const pipFinalizeRef = useRef<((resume: boolean) => void) | null>(null);
  const pipPollRef = useRef<number | null>(null);
  const pipOpeningRef = useRef(false);
  const mountedRef = useRef(true);
  const miniRectRef = useRef<PopupRect | null>(null);
  const miniInteractionRef = useRef<{
    mode: 'move' | 'resize';
    pointerId: number;
    startX: number;
    startY: number;
    startRect: PopupRect;
  } | null>(null);
  const screenshotBusyRef = useRef(false);

  // --- Related movies ("More like this") -----------------------------------
  // Server ships static TF-IDF/overlap similarity; useRelatedMovies re-ranks
  // with simplebandit using local watch history + click/dismiss feedback.
  // Switching to a related title fetches its own candidate list on demand.
  const [fetchedRelated, setFetchedRelated] = useState<Record<string, PlayerRelatedMovie[]>>({});
  const originalTitle =
    activeItem.key === 'movie' ||
    activeItem.key === 'trailer' ||
    (watchId !== undefined && activeItem.watchId === watchId);
  const activeRelatedMovies = originalTitle
    ? related
    : (activeItem.watchId ? fetchedRelated[activeItem.watchId] : undefined) ?? [];
  const recCurrent = useMemo(
    () =>
      originalTitle
        ? { id: watchId ?? youtubeId, title, year, tags, genre, director, stars }
        : {
            id: activeItem.watchId ?? activeItem.youtubeId,
            title: activeItem.title,
            year: activeItem.year,
            tags: activeItem.tags ?? [],
            genre: activeItem.genre,
          },
    [
      originalTitle,
      watchId,
      youtubeId,
      title,
      year,
      tags,
      genre,
      director,
      stars,
      activeItem.watchId,
      activeItem.youtubeId,
      activeItem.title,
      activeItem.year,
      activeItem.tags,
      activeItem.genre,
    ],
  );
  const {
    items: relatedItems,
    accept: acceptRelated,
    reject: rejectRelated,
  } = useRelatedMovies({
    current: recCurrent,
    movies: activeRelatedMovies,
    excludeYoutubeId: activeItem.youtubeId,
  });

  useEffect(() => {
    if (embedded || originalTitle) return;
    const targetId = activeItem.watchId;
    if (!targetId || activeItem.mode !== 'movie') return;
    if (Object.prototype.hasOwnProperty.call(fetchedRelated, targetId)) return;
    const controller = new AbortController();
    fetch(`/api/related?id=${encodeURIComponent(targetId)}&limit=12`, {
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { related?: PlayerRelatedMovie[] } | null) => {
        const list = Array.isArray(data?.related)
          ? data.related.filter(
              (movie): movie is PlayerRelatedMovie =>
                Boolean(movie && movie.id && movie.youtubeId && movie.id !== targetId),
            )
          : [];
        setFetchedRelated((prev) => (prev[targetId] ? prev : { ...prev, [targetId]: list }));
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFetchedRelated((prev) => (prev[targetId] ? prev : { ...prev, [targetId]: [] }));
      });
    return () => controller.abort();
  }, [activeItem.mode, activeItem.watchId, embedded, fetchedRelated, originalTitle]);

  useEffect(() => {
    activeItemRef.current = activeItem;
    settingsRef.current = settings;
    itemsRef.current = items;
    activeKeyRef.current = activeKey;
    timerRef.current = timer;
    abRef.current = ab;
    resumePromptRef.current = resumePrompt;
    guideOpenRef.current = guideOpen;
    miniRef.current = mini;
    controlsRef.current = showControls;
    sheetRef.current = sheet;
    aspectRef.current = aspect;
    brightnessRef.current = brightness;
  }, [
    activeItem,
    settings,
    items,
    activeKey,
    timer,
    ab,
    resumePrompt,
    guideOpen,
    mini,
    showControls,
    sheet,
    aspect,
    brightness,
  ]);

  useEffect(() => {
    stateRef.current = { currentTime, duration, rate, volume, muted, isPlaying };
  }, [currentTime, duration, rate, volume, muted, isPlaying]);

  useEffect(() => {
    savePlayerSettings(settings);
  }, [settings]);

  useEffect(() => {
    const updateViewport = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    window.addEventListener('orientationchange', updateViewport);
    window.visualViewport?.addEventListener('resize', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
      window.removeEventListener('orientationchange', updateViewport);
      window.visualViewport?.removeEventListener('resize', updateViewport);
    };
  }, []);

  // Resolve the mini popup rect from persisted prefs (and re-clamp it when the
  // viewport changes). Skipped mid-drag so pointer updates stay authoritative.
  useEffect(() => {
    if (!mini) {
      miniInteractionRef.current = null;
      return;
    }
    if (miniInteractionRef.current) return;
    const next = computePopupRect({
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      width: settings.popupWidth,
      x: settings.popupX,
      y: settings.popupY,
    });
    miniRectRef.current = next;
    setMiniRect(next);
  }, [
    mini,
    viewport.width,
    viewport.height,
    settings.popupWidth,
    settings.popupX,
    settings.popupY,
  ]);

  useEffect(() => {
    savePlayerLibrary(library);
  }, [library]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const entry = pipEntryRef.current;
      pipEntryRef.current = null;
      pipFinalizeRef.current = null;
      if (pipPollRef.current) {
        window.clearInterval(pipPollRef.current);
        pipPollRef.current = null;
      }
      if (entry) {
        entry.resume = false;
        try {
          entry.win.close();
        } catch {
          // Popup already gone.
        }
      }
    };
  }, []);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2800);
  }, []);

  const showHud = useCallback(
    (kind: GestureHud['kind'], text: string, progress?: number) => {
      hudSeqRef.current += 1;
      setHud({ id: hudSeqRef.current, kind, text, progress });
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = window.setTimeout(() => {
        setHud(null);
        hudTimerRef.current = null;
      }, 1200);
    },
    [],
  );

  const kickControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = null;
    if (miniRef.current) return;
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      if (miniRef.current || sheetRef.current || guideOpenRef.current) return;
      const player = playerRef.current;
      try {
        if (player && player.getPlayerState() === 1) setShowControls(false);
      } catch {
        // Player is mid-destroy.
      }
    }, 3200);
  }, []);

  const openSheet = useCallback((id: Exclude<PlayerSheetId, null>) => {
    setShowControls(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setSheet(id);
  }, []);

  const closeSheet = useCallback(() => {
    setSheet(null);
    kickControls();
  }, [kickControls]);

  const resizePlayer = useCallback(() => {
    const container = ytContainerRef.current;
    const player = playerRef.current;
    if (!container || !player) return;
    const width = Math.round(container.clientWidth);
    const height = Math.round(container.clientHeight);
    if (width < 2 || height < 2) return;
    try {
      player.setSize(width, height);
    } catch {
      // Player not ready yet.
    }
  }, []);

  const getLiveTime = useCallback(() => {
    const player = playerRef.current;
    if (player) {
      try {
        const time = player.getCurrentTime();
        if (typeof time === 'number' && Number.isFinite(time) && time >= 0) return time;
      } catch {
        // Ignore and fall back to state.
      }
    }
    return stateRef.current.currentTime;
  }, []);

  const seekTo = useCallback((seconds: number) => {
    const player = playerRef.current;
    if (!player) return;
    let max = stateRef.current.duration;
    if (!(max > 0)) {
      try {
        max = player.getDuration() || 0;
      } catch {
        max = 0;
      }
    }
    const target = clamp(seconds, 0, max > 0 ? max : Math.max(0, seconds));
    try {
      player.seekTo(target, true);
    } catch {
      // Ignore seek failures.
    }
    setCurrentTime(target);
  }, []);

  const seekBy = useCallback(
    (delta: number) => {
      const player = playerRef.current;
      if (!player) return;
      seekTo(getLiveTime() + delta);
    },
    [getLiveTime, seekTo],
  );

  const togglePlay = useCallback(() => {
    if (resumePromptRef.current) return;
    const player = playerRef.current;
    if (!player) return;
    try {
      if (player.getPlayerState() === 1) player.pauseVideo();
      else player.playVideo();
    } catch {
      // Ignore player state failures.
    }
    kickControls();
  }, [kickControls]);

  const applyVolume = useCallback(
    (next: number, commit: boolean) => {
      const clamped = clamp(Math.round(next), 0, 100);
      setVolume(clamped);
      setMuted(false);
      const player = playerRef.current;
      try {
        if (player) {
          player.setVolume(clamped);
          if (clamped > 0 && player.isMuted()) player.unMute();
        }
      } catch {
        // Ignore volume failures before the player is ready.
      }
      if (commit) setSettings((prev) => ({ ...prev, volume: clamped, muted: false }));
      showHud('volume', clamped === 0 ? 'Muted' : `Volume ${clamped}%`, clamped / 100);
    },
    [showHud],
  );

  const toggleMute = useCallback(() => {
    const player = playerRef.current;
    const silent = stateRef.current.muted || stateRef.current.volume === 0;
    if (silent) {
      const nextVolume = stateRef.current.volume > 0 ? stateRef.current.volume : 50;
      setVolume(nextVolume);
      setMuted(false);
      setSettings((prev) => ({ ...prev, volume: nextVolume, muted: false }));
      try {
        player?.setVolume(nextVolume);
        player?.unMute();
      } catch {
        // Ignore.
      }
      showHud('volume', `Volume ${nextVolume}%`, nextVolume / 100);
    } else {
      setMuted(true);
      setSettings((prev) => ({ ...prev, muted: true }));
      try {
        player?.mute();
      } catch {
        // Ignore.
      }
      showHud('volume', 'Muted', 0);
    }
    kickControls();
  }, [kickControls, showHud]);

  const applyBrightness = useCallback(
    (next: number, commit: boolean) => {
      const clamped = clamp(Math.round(next), 20, 100);
      setBrightness(clamped);
      if (commit) setSettings((prev) => ({ ...prev, brightness: clamped }));
      showHud('brightness', `Brightness ${clamped}%`, (clamped - 20) / 80);
    },
    [showHud],
  );

  const chooseAspect = useCallback(
    (mode: AspectRatioMode, closeAfter: boolean, announce: boolean) => {
      setAspect(mode);
      setSettings((prev) => ({ ...prev, aspect: mode }));
      if (announce) {
        const label = ASPECT_OPTIONS.find((option) => option.value === mode)?.label ?? mode;
        showToast(`Aspect ratio: ${label}`);
      }
      if (closeAfter) setSheet(null);
      kickControls();
    },
    [kickControls, showToast],
  );

  const toggleNight = useCallback(() => {
    const next = !settings.nightMode;
    setSettings((prev) => ({ ...prev, nightMode: next }));
    showToast(next ? 'Night mode on' : 'Night mode off');
    kickControls();
  }, [kickControls, settings.nightMode, showToast]);

  const toggleMirror = useCallback(() => {
    const next = !settings.mirror;
    setSettings((prev) => ({ ...prev, mirror: next }));
    showToast(next ? 'Mirror on' : 'Mirror off');
    kickControls();
  }, [kickControls, settings.mirror, showToast]);

  const toggleLoop = useCallback(() => {
    const next = !settings.loop;
    setSettings((prev) => ({ ...prev, loop: next }));
    showToast(next ? 'Loop on — video repeat hoga.' : 'Loop off');
    kickControls();
  }, [kickControls, settings.loop, showToast]);

  const toggleShuffle = useCallback(() => {
    const next = !settings.shuffle;
    setSettings((prev) => ({ ...prev, shuffle: next }));
    showToast(next ? 'Shuffle on — next item random hoga.' : 'Shuffle off');
    kickControls();
  }, [kickControls, settings.shuffle, showToast]);

  const toggleFavorite = useCallback(() => {
    const item = activeItem;
    if (isFavorite(library, item.youtubeId)) {
      setLibrary(removeFavoriteItem(library, item.youtubeId));
      showToast('Favorites se hata diya.');
      return;
    }
    const entry: LibraryItem = {
      videoId: item.youtubeId,
      title: item.title,
      mode: item.mode,
      watchId: item.watchId,
      poster: item.poster ?? poster,
      tags: item.tags ?? tags,
      addedAt: Date.now(),
    };
    const result = toggleFavoriteItem(library, entry);
    setLibrary(result.library);
    showToast('Favorites me add ho gaya.');
  }, [activeItem, library, poster, showToast, tags]);

  const addToPlaylist = useCallback(() => {
    const item = activeItem;
    if (isInPlaylist(library, item.youtubeId)) {
      showToast('Ye video already My Playlist me hai.');
      return;
    }
    const entry: LibraryItem = {
      videoId: item.youtubeId,
      title: item.title,
      mode: item.mode,
      watchId: item.watchId,
      poster: item.poster ?? poster,
      tags: item.tags ?? tags,
      addedAt: Date.now(),
    };
    const result = addPlaylistItem(library, entry);
    setLibrary(result.library);
    if (result.added) showToast('My Playlist me add ho gaya.');
  }, [activeItem, library, poster, showToast, tags]);

  const removeFavorite = useCallback(
    (videoId: string) => {
      setLibrary((prev) => removeFavoriteItem(prev, videoId));
      showToast('Favorites se hata diya.');
    },
    [showToast],
  );

  const removeFromPlaylist = useCallback(
    (videoId: string) => {
      setLibrary((prev) => removePlaylistItem(prev, videoId));
      showToast('My Playlist se hata diya.');
    },
    [showToast],
  );

  const shareCurrent = useCallback(async () => {
    const item = activeItem;
    const url = typeof window !== 'undefined' ? window.location.href : youtubeWatchUrl(item.youtubeId);
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: item.title, text: `${item.title} — ToTT`, url });
        closeSheet();
        return;
      }
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') return;
    }
    const ok = await copyToClipboard(url);
    showToast(ok ? 'Link clipboard me copy ho gaya.' : 'Link copy nahi ho paya.');
    if (ok) closeSheet();
  }, [activeItem, closeSheet, showToast]);

  const copyVideoLink = useCallback(async () => {
    const ok = await copyToClipboard(youtubeWatchUrl(activeItem.youtubeId));
    showToast(ok ? 'Video link clipboard me copy ho gaya.' : 'Link copy nahi ho paya.');
  }, [activeItem.youtubeId, showToast]);

  const copyFeedback = useCallback(
    async (message: string) => {
      const lines = [
        message ? `Feedback: ${message}` : 'Feedback: (no message)',
        `Video: ${activeItem.title} (${activeItem.youtubeId})`,
        `Mode: ${activeItem.mode}`,
        `Error code: ${errorCode ?? 'none'}`,
        `Watch id: ${activeItem.watchId ?? '-'}`,
        `Page: ${typeof window !== 'undefined' ? window.location.href : '-'}`,
        `Browser: ${typeof navigator !== 'undefined' ? navigator.userAgent : '-'}`,
        `Time: ${new Date().toISOString()}`,
      ];
      const ok = await copyToClipboard(lines.join('\n'));
      showToast(ok ? 'Feedback details clipboard me copy ho gayi.' : 'Copy nahi ho payi.');
      if (ok) closeSheet();
    },
    [activeItem, closeSheet, errorCode, showToast],
  );

  const startTimer = useCallback(
    (minutes: number) => {
      const endsAt = Date.now() + minutes * 60_000;
      setTimer({
        mode: 'duration',
        endsAt,
        remaining: minutes * 60,
        totalMinutes: minutes,
      });
      showToast(`Stop in ${formatRemaining(minutes * 60)}.`);
      setSheet(null);
      kickControls();
    },
    [kickControls, showToast],
  );

  const startEndTimer = useCallback(() => {
    setTimer({ mode: 'end', endsAt: null, remaining: 0, totalMinutes: 0 });
    showToast('Stop at the end of the video.');
    setSheet(null);
    kickControls();
  }, [kickControls, showToast]);

  const turnOffTimer = useCallback(() => {
    setTimer(IDLE_TIMER);
    showToast('Timer turned off.');
    setSheet(null);
    kickControls();
  }, [kickControls, showToast]);

  const selectRate = useCallback(
    (next: number) => {
      const value = clamp(next, 0.25, 2);
      setRate(value);
      if (settings.rememberSpeed) setSettings((prev) => ({ ...prev, speed: value }));
      try {
        playerRef.current?.setPlaybackRate(value);
      } catch {
        // Ignore.
      }
      showToast(`Speed ${value}x`);
      setSheet(null);
      kickControls();
    },
    [kickControls, settings.rememberSpeed, showToast],
  );

  const selectQuality = useCallback(
    (level: string) => {
      try {
        playerRef.current?.setPlaybackQuality?.(level === 'auto' ? 'default' : level);
      } catch {
        // Quality is a best-effort hint to YouTube.
      }
      setQuality(level);
      showToast(level === 'auto' ? 'Quality: Auto (YouTube decides)' : `Quality requested: ${qualityLabel(level)}`);
      setSheet(null);
      kickControls();
    },
    [kickControls, showToast],
  );

  const selectCaption = useCallback(
    (languageCode: string | null) => {
      setSettings((prev) => ({ ...prev, captionsLanguage: languageCode }));
      const player = playerRef.current;
      try {
        if (languageCode) {
          player?.loadModule?.('captions');
          player?.setOption?.('captions', 'track', { languageCode });
        } else {
          player?.setOption?.('captions', 'track', {});
          try {
            player?.unloadModule?.('captions');
          } catch {
            // Module may not be loaded.
          }
        }
      } catch {
        showToast('Captions apply nahi ho paye.');
      }
      if (languageCode) {
        const track = captions.find((entry) => entry.languageCode === languageCode);
        showToast(`Captions: ${track?.displayName || track?.languageName || languageCode}`);
      } else {
        showToast('Captions off');
      }
      setSheet(null);
      kickControls();
    },
    [captions, kickControls, showToast],
  );

  const updateSettings = useCallback((patch: Partial<PlayerSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (patch.rememberSpeed && patch.speed === undefined) {
        next.speed = clamp(stateRef.current.rate, 0.25, 2);
      }
      if (patch.rememberAspect && patch.aspect === undefined) {
        next.aspect = aspectRef.current;
      }
      if (patch.rememberBrightness && patch.brightness === undefined) {
        next.brightness = brightnessRef.current;
      }
      return next;
    });
  }, []);

  const beginMiniInteraction = useCallback(
    (mode: 'move' | 'resize', event: React.PointerEvent<HTMLElement>, rect: PopupRect) => {
      if (!miniRef.current) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const shell = shellRef.current;
      if (!shell) return;
      miniInteractionRef.current = {
        mode,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startRect: rect,
      };
      try {
        shell.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best-effort.
      }
    },
    [],
  );

  const currentMiniRect = useCallback((): PopupRect => {
    return (
      miniRectRef.current ??
      computePopupRect({
        viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1280,
        viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 720,
        width: settingsRef.current.popupWidth,
        x: settingsRef.current.popupX,
        y: settingsRef.current.popupY,
      })
    );
  }, []);

  const handleShellPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!miniRef.current) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          'button, a, input, textarea, select, [role="slider"], [data-popup-no-drag]',
        )
      ) {
        return;
      }
      beginMiniInteraction('move', event, currentMiniRect());
    },
    [beginMiniInteraction, currentMiniRect],
  );

  const handleResizePointerDown = useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (!miniRef.current) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      beginMiniInteraction('resize', event, currentMiniRect());
    },
    [beginMiniInteraction, currentMiniRect],
  );

  const handleResizeKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (!miniRef.current) return;
      const step = event.shiftKey ? 48 : 16;
      let dx = 0;
      let dy = 0;
      if (event.key === 'ArrowLeft') dx = -step;
      else if (event.key === 'ArrowRight') dx = step;
      else if (event.key === 'ArrowUp') dy = -step;
      else if (event.key === 'ArrowDown') dy = step;
      else return;
      event.preventDefault();
      event.stopPropagation();
      const next = resizePopupRect(
        currentMiniRect(),
        dx,
        dy,
        window.innerWidth,
        window.innerHeight,
      );
      miniRectRef.current = next;
      setMiniRect(next);
      updateSettings(popupPrefsFromRect(next, window.innerWidth, window.innerHeight));
    },
    [currentMiniRect, updateSettings],
  );

  const handleShellPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const interaction = miniInteractionRef.current;
    if (!interaction || interaction.pointerId !== event.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - interaction.startX;
    const dy = event.clientY - interaction.startY;
    const next =
      interaction.mode === 'move'
        ? movePopupRect(interaction.startRect, dx, dy, window.innerWidth, window.innerHeight)
        : resizePopupRect(interaction.startRect, dx, dy, window.innerWidth, window.innerHeight);
    miniRectRef.current = next;
    setMiniRect(next);
  }, []);

  const finishMiniInteraction = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const interaction = miniInteractionRef.current;
      if (!interaction || interaction.pointerId !== event.pointerId) return;
      miniInteractionRef.current = null;
      try {
        if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore.
      }
      const moved =
        Math.abs(event.clientX - interaction.startX) > 2 ||
        Math.abs(event.clientY - interaction.startY) > 2;
      if (!moved) return;
      const rect = miniRectRef.current ?? interaction.startRect;
      updateSettings(popupPrefsFromRect(rect, window.innerWidth, window.innerHeight));
    },
    [updateSettings],
  );

  const resetSettings = useCallback(() => {
    const defaults: PlayerSettings = { ...DEFAULT_PLAYER_SETTINGS, gestureGuideSeen: true };
    setSettings(defaults);
    setRate(1);
    setVolume(defaults.volume);
    setMuted(defaults.muted);
    setAspect(defaults.aspect);
    setBrightness(defaults.brightness);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setQuality('auto');
    const player = playerRef.current;
    try {
      player?.setPlaybackRate(1);
      player?.setVolume(defaults.volume);
      if (defaults.muted) player?.mute();
      else player?.unMute();
      player?.setOption?.('captions', 'track', {});
      player?.unloadModule?.('captions');
      player?.setPlaybackQuality?.('default');
    } catch {
      // Ignore partial resets.
    }
    showToast('Player settings reset ho gayi.');
  }, [showToast]);

  const handleZoomChange = useCallback(
    (value: number, commit: boolean) => {
      const clamped = clamp(value, 1, 3);
      if (clamped <= 1.01) {
        setZoom(1);
        if (commit) {
          setPan({ x: 0, y: 0 });
          showHud('zoom', 'Zoom 1.0x', 0);
        }
        return;
      }
      setZoom(clamped);
      showHud('zoom', `Zoom ${clamped.toFixed(1)}x`, (clamped - 1) / 2);
    },
    [showHud],
  );

  const handlePanChange = useCallback((x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    setPan((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));
  }, []);

  const handleSingleTap = useCallback(() => {
    if (miniRef.current) return;
    if (controlsRef.current) {
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      setShowControls(false);
    } else {
      setShowControls(true);
      kickControls();
    }
  }, [kickControls]);

  const handleDoubleTap = useCallback(
    (zone: 'left' | 'middle' | 'right') => {
      if (zone === 'middle') {
        togglePlay();
        return;
      }
      const player = playerRef.current;
      if (!player) return;
      const delta = (zone === 'left' ? -1 : 1) * settingsRef.current.seekTime;
      let max = stateRef.current.duration;
      if (!(max > 0)) {
        try {
          max = player.getDuration() || 0;
        } catch {
          max = 0;
        }
      }
      const target = clamp(getLiveTime() + delta, 0, max > 0 ? max : Math.max(0, getLiveTime() + delta));
      try {
        player.seekTo(target, true);
      } catch {
        // Ignore.
      }
      setCurrentTime(target);
      showHud(
        'seek',
        `${delta > 0 ? '+' : '-'}${Math.abs(delta)}s · ${formatTime(target)}`,
        max > 0 ? target / max : undefined,
      );
      kickControls();
    },
    [getLiveTime, kickControls, showHud, togglePlay],
  );

  const handleGestureSeekScrub = useCallback(
    (target: number) => {
      const max = stateRef.current.duration;
      const clamped = clamp(target, 0, max > 0 ? max : Math.max(0, target));
      showHud(
        'seek',
        `${formatTime(clamped)} / ${formatTime(max)}`,
        max > 0 ? clamped / max : undefined,
      );
    },
    [showHud],
  );

  const handleGestureSeekCommit = useCallback(
    (target: number) => {
      const max = stateRef.current.duration;
      const clamped = clamp(target, 0, max > 0 ? max : Math.max(0, target));
      seekTo(clamped);
      showHud('seek', `Seek ${formatTime(clamped)}`, max > 0 ? clamped / max : undefined);
      kickControls();
    },
    [kickControls, seekTo, showHud],
  );

  const handleGestureSeekCancel = useCallback(() => {
    showHud('seek', 'Seek cancelled');
  }, [showHud]);

  const handleLongPressChange = useCallback(
    (active: boolean) => {
      const player = playerRef.current;
      if (active) {
        try {
          player?.setPlaybackRate(2);
        } catch {
          // Ignore.
        }
        showHud('speed', '2x speed (hold)', 1);
      } else {
        const back = stateRef.current.rate;
        try {
          player?.setPlaybackRate(back);
        } catch {
          // Ignore.
        }
        showHud('speed', `Speed ${back}x`);
      }
    },
    [showHud],
  );

  const handleGestureEnd = useCallback((): void => {
    return;
  }, []);

  const openGuideFromSettings = useCallback(() => {
    guideAutoPlayRef.current = stateRef.current.isPlaying;
    setSheet(null);
    setGuideOpen(true);
    setShowControls(false);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    try {
      playerRef.current?.pauseVideo();
    } catch {
      // Ignore.
    }
  }, []);

  const finishGuide = useCallback(() => {
    setGuideOpen(false);
    setSettings((prev) => ({ ...prev, gestureGuideSeen: true }));
    kickControls();
    if (guideAutoPlayRef.current && !resumePromptRef.current) {
      try {
        playerRef.current?.playVideo();
      } catch {
        // Ignore.
      }
    }
  }, [kickControls]);

  const setAbA = useCallback(() => {
    const now = getLiveTime();
    setAb({ a: now, b: null });
    showToast(`A set at ${formatTime(now)}`);
    kickControls();
  }, [getLiveTime, kickControls, showToast]);

  const setAbB = useCallback(() => {
    const now = getLiveTime();
    const currentA = abRef.current.a;
    if (currentA === null) {
      showToast('Pehle A set karein.');
      return;
    }
    if (now <= currentA + 0.5) {
      showToast('B ko A ke aage set karein.');
      return;
    }
    setAb({ a: currentA, b: now });
    showToast(`B set at ${formatTime(now)} — AB Repeat on.`);
    kickControls();
  }, [getLiveTime, kickControls, showToast]);

  const clearAb = useCallback(() => {
    setAb(IDLE_AB);
    showToast('AB Repeat off.');
    kickControls();
  }, [kickControls, showToast]);

  const closePipWindow = useCallback((resume: boolean) => {
    const entry = pipEntryRef.current;
    if (!entry) {
      setPipActive(false);
      return;
    }
    entry.resume = resume;
    try {
      entry.win.close();
    } catch {
      // Already closed.
    }
    pipFinalizeRef.current?.(resume);
  }, []);

  const togglePip = useCallback(async () => {
    if (pipEntryRef.current) {
      closePipWindow(true);
      return;
    }
    if (pipOpeningRef.current) return;
    const dpip = (window as Window & { documentPictureInPicture?: DocumentPipApi })
      .documentPictureInPicture;
    if (!dpip?.requestWindow) {
      showToast('Picture-in-Picture is browser me available nahi (Chrome/Edge desktop).');
      return;
    }
    pipOpeningRef.current = true;
    const item = activeItemRef.current;
    const player = playerRef.current;
    let startAt = stateRef.current.currentTime;
    const knownDuration = stateRef.current.duration;
    if (player) {
      try {
        const live = player.getCurrentTime();
        if (Number.isFinite(live) && live >= 0) startAt = live;
        player.pauseVideo();
      } catch {
        // Ignore.
      }
    }
    let win: Window;
    try {
      win = await dpip.requestWindow({ width: 480, height: 270 });
    } catch {
      pipOpeningRef.current = false;
      try {
        player?.playVideo();
      } catch {
        // Ignore.
      }
      showToast('Picture-in-Picture open nahi ho paya.');
      return;
    }
    pipOpeningRef.current = false;
    if (!mountedRef.current || pipEntryRef.current) {
      try {
        win.close();
      } catch {
        // Ignore.
      }
      return;
    }
    const entry: PipEntry = { win, resume: true };
    pipEntryRef.current = entry;
    setPipActive(true);
    const openedAt = Date.now();
    let finalized = false;
    const finalize = (shouldResume: boolean) => {
      if (finalized) return;
      finalized = true;
      if (pipPollRef.current) {
        window.clearInterval(pipPollRef.current);
        pipPollRef.current = null;
      }
      if (pipFinalizeRef.current === finalize) pipFinalizeRef.current = null;
      if (pipEntryRef.current === entry) {
        pipEntryRef.current = null;
        if (mountedRef.current) setPipActive(false);
      }
      if (!shouldResume || !mountedRef.current) return;
      const p = playerRef.current;
      const elapsed = Math.max(0, (Date.now() - openedAt) / 1000);
      let liveDuration = knownDuration;
      if (p) {
        try {
          const d = p.getDuration();
          if (Number.isFinite(d) && d > 0) liveDuration = d;
        } catch {
          // Use duration from when PiP opened.
        }
      }
      const target = clamp(startAt + elapsed, 0, liveDuration > 0 ? liveDuration : startAt + elapsed);
      try {
        p?.seekTo(target, true);
        p?.playVideo();
      } catch {
        // Ignore.
      }
      setCurrentTime(target);
    };
    pipFinalizeRef.current = finalize;
    // Navigation replaces the PiP window document, so poll win.closed instead
    // of relying on a pagehide listener attached to the initial about:blank doc.
    pipPollRef.current = window.setInterval(() => {
      if (win.closed) finalize(entry.resume);
    }, 350);
    try {
      // Keep the PiP window's about:blank document (navigating it makes Chrome
      // close the window) and mount a same-origin helper iframe inside it.
      // YouTube then receives a real Referer instead of Error 153.
      const doc = win.document;
      doc.title = item.title;
      const style = doc.createElement('style');
      style.textContent =
        'html,body{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}';
      (doc.head ?? doc.documentElement).appendChild(style);
      const frame = doc.createElement('iframe');
      frame.src = pipEmbedPageUrl({
        videoId: item.youtubeId,
        start: startAt,
        title: item.title,
        muted: stateRef.current.muted,
      });
      frame.title = item.title;
      frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      frame.allowFullscreen = true;
      frame.referrerPolicy = 'strict-origin-when-cross-origin';
      doc.body.appendChild(frame);
      showToast('PiP window me chal raha hai — band karne par yahin se resume hoga.');
    } catch {
      finalize(false);
      try {
        player?.playVideo();
      } catch {
        // Ignore.
      }
      showToast('Picture-in-Picture open nahi ho paya.');
    }
  }, [closePipWindow, showToast]);

  const handleScreenshot = useCallback(async () => {
    if (screenshotBusyRef.current) return;
    const shell = shellRef.current;
    if (!shell) return;
    screenshotBusyRef.current = true;
    setScreenshotBusy(true);
    kickControls();
    try {
      const result = await captureElementFrame(shell, settingsRef.current.screenshotFormat);
      if (!result.ok) {
        if (result.reason === 'unsupported') {
          showToast(
            'Screenshot is browser me available nahi - desktop Chrome/Edge par try karein.',
          );
        } else if (result.reason === 'cancelled') {
          showToast('Screenshot cancel ho gaya.');
        } else {
          showToast(`${result.message} Dobara try karein.`);
        }
        return;
      }
      const filename = screenshotFileName({
        title: activeItemRef.current.title,
        mode: settingsRef.current.screenshotNameMode,
        format: settingsRef.current.screenshotFormat,
        now: new Date(),
        positionSeconds: getLiveTime(),
      });
      downloadBlob(result.blob, filename);
      showToast(`Screenshot saved: ${filename}`);
    } finally {
      screenshotBusyRef.current = false;
      setScreenshotBusy(false);
      kickControls();
    }
  }, [getLiveTime, kickControls, showToast]);

  const persistProgressFor = useCallback((item: PlayerItem, player: YTPlayer | null | undefined) => {
    if (!player || !item.watchId || (item.mode !== 'movie' && item.mode !== 'saved')) return;
    let pos = 0;
    let dur = 0;
    try {
      pos = player.getCurrentTime() || 0;
      dur = player.getDuration() || 0;
    } catch {
      return;
    }
    if (!Number.isFinite(pos) || !Number.isFinite(dur) || dur <= 0 || pos < 5) return;
    void saveProgress({
      id: item.watchId,
      videoId: item.youtubeId,
      title: item.title,
      poster: item.poster ?? '',
      position: pos,
      duration: dur,
      mode: 'movie',
      tags: item.tags ?? [],
      updatedAt: Date.now(),
    });
  }, []);

  const resetForSwitch = useCallback(() => {
    closePipWindow(false);
    setSheet(null);
    setCurrentTime(0);
    setDuration(0);
    setLoadedFraction(0);
    setIsPlaying(false);
    setIsReady(false);
    setErrorCode(null);
    setApiFailed(false);
    setResumePrompt(null);
    setQuality('auto');
    setQualityLevels([]);
    setCaptions([]);
    setCaptionsSupported(true);
    setAb(IDLE_AB);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setHud(null);
    setShowControls(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (hudTimerRef.current) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
  }, [closePipWindow]);

  const switchItem = useCallback(
    (key: string) => {
      const target = itemsRef.current.find((item) => item.key === key);
      if (!target) return;
      setSheet(null);
      if (key === activeKeyRef.current) {
        kickControls();
        return;
      }
      resetForSwitch();
      setActiveKey(key);
    },
    [kickControls, resetForSwitch],
  );

  // Pick a related movie from the rail: train the bandit (accept), make sure
  // the title is in the queue and switch playback to it immediately.
  const playRelatedMovie = useCallback(
    (movie: PlayerRelatedMovie) => {
      if (!movie || !movie.id || !isValidId(movie.youtubeId)) return;
      acceptRelated(movie.id);
      setSheet(null);
      const existing = itemsRef.current.find(
        (item) => item.key === `related:${movie.id}` || item.youtubeId === movie.youtubeId,
      );
      if (existing) {
        if (existing.key === activeKeyRef.current) {
          kickControls();
          return;
        }
        resetForSwitch();
        setActiveKey(existing.key);
        return;
      }
      const newItem: PlayerItem = {
        key: `related:${movie.id}`,
        youtubeId: movie.youtubeId,
        title: movie.title,
        subtitle: movie.year ? String(movie.year) : 'Related',
        mode: 'movie',
        watchId: movie.id,
        poster: movie.poster,
        tags: movie.tags ?? [],
        year: movie.year,
        genre: movie.genre,
      };
      setItems((prev) =>
        prev.some((item) => item.key === newItem.key || item.youtubeId === newItem.youtubeId)
          ? prev
          : [...prev, newItem],
      );
      resetForSwitch();
      setActiveKey(newItem.key);
    },
    [acceptRelated, kickControls, resetForSwitch],
  );

  const goRelative = useCallback(
    (direction: 'prev' | 'next') => {
      const list = itemsRef.current;
      if (list.length === 0) return;
      const index = list.findIndex((item) => item.key === activeKeyRef.current);
      if (direction === 'prev') {
        if (index > 0) switchItem(list[index - 1].key);
        return;
      }
      if (settingsRef.current.shuffle && list.length > 1) {
        let nextIndex = Math.floor(Math.random() * (list.length - 1));
        if (index >= 0 && nextIndex >= index) nextIndex += 1;
        const chosen = list[Math.min(nextIndex, list.length - 1)];
        if (chosen && chosen.key !== activeKeyRef.current) switchItem(chosen.key);
        return;
      }
      if (index >= 0 && index < list.length - 1) switchItem(list[index + 1].key);
    },
    [switchItem],
  );

  const handleNext = useCallback(() => goRelative('next'), [goRelative]);
  const handlePrev = useCallback(() => goRelative('prev'), [goRelative]);

  const playLibraryItem = useCallback(
    (libraryItem: LibraryItem) => {
      if (!isValidId(libraryItem.videoId)) {
        showToast('Ye saved video id valid nahi hai.');
        return;
      }
      const key = `saved:${libraryItem.videoId}`;
      const existing =
        itemsRef.current.find((item) => item.youtubeId === libraryItem.videoId) ??
        itemsRef.current.find((item) => item.key === key);
      if (existing) {
        switchItem(existing.key);
        return;
      }
      const newItem: PlayerItem = {
        key,
        youtubeId: libraryItem.videoId,
        title: libraryItem.title,
        subtitle:
          libraryItem.mode === 'trailer'
            ? 'Trailer'
            : libraryItem.mode === 'movie'
              ? 'Movie'
              : 'Saved video',
        mode: libraryItem.mode,
        watchId: libraryItem.mode === 'trailer' ? undefined : libraryItem.watchId,
        poster: libraryItem.poster,
        tags: libraryItem.tags,
      };
      setItems((prev) => (prev.some((item) => item.key === key) ? prev : [...prev, newItem]));
      resetForSwitch();
      setActiveKey(key);
    },
    [resetForSwitch, showToast, switchItem],
  );

  const closePlayer = useCallback(() => {
    const player = playerRef.current;
    if (player) persistProgressFor(activeItemRef.current, player);
    closePipWindow(false);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (hudTimerRef.current) {
      window.clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void> | void;
      };
      if (doc.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      } else if (doc.webkitFullscreenElement) {
        void doc.webkitExitFullscreen?.();
      }
      screen.orientation?.unlock?.();
    } catch {
      // Ignore.
    }
    onClose();
  }, [closePipWindow, onClose, persistProgressFor]);

  const activeIndex = items.findIndex((item) => item.key === activeKey);
  const safeIndex = activeIndex >= 0 ? activeIndex : 0;
  const canPrev = safeIndex > 0;
  const canNext = settings.shuffle ? items.length > 1 : safeIndex < items.length - 1;

  const handleEnded = useCallback(() => {
    const player = playerRef.current;
    if (timerRef.current.mode === 'end') {
      setTimer(IDLE_TIMER);
      showToast('Video end hone par playback ruk gaya.');
      kickControls();
      return;
    }
    if (settingsRef.current.loop && player) {
      try {
        player.seekTo(0, true);
        player.playVideo();
      } catch {
        // Ignore.
      }
      setCurrentTime(0);
      setIsPlaying(true);
      return;
    }
    const repeat = abRef.current;
    if (repeat.a !== null && repeat.b !== null && repeat.b > repeat.a && player) {
      try {
        player.seekTo(repeat.a, true);
        player.playVideo();
      } catch {
        // Ignore.
      }
      setCurrentTime(repeat.a);
      setIsPlaying(true);
      return;
    }
    if (settingsRef.current.autoPlayNext && canNext) {
      handleNext();
      return;
    }
    closePlayer();
  }, [canNext, closePlayer, handleNext, kickControls, showToast]);

  const lockLandscape = useCallback(() => {
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (orientation: string) => Promise<void>;
      };
      const result = orientation?.lock?.('landscape');
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // Orientation lock needs fullscreen and is unsupported on many devices.
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (miniRef.current) {
      setMini(false);
      kickControls();
      return;
    }
    type LegacyShell = HTMLDivElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const shell = shellRef.current as LegacyShell | null;
    if (!shell) return;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    kickControls();
    const active = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    if (active) {
      try {
        if (typeof document.exitFullscreen === 'function') {
          void document.exitFullscreen().catch(() => {});
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          void doc.webkitExitFullscreen();
        }
      } catch {
        // Ignore.
      }
      return;
    }
    if (pseudoFullscreen) {
      setPseudoFullscreen(false);
      return;
    }
    const request: (() => Promise<void> | void) | null =
      typeof shell.requestFullscreen === 'function'
        ? shell.requestFullscreen.bind(shell)
        : typeof shell.webkitRequestFullscreen === 'function'
          ? shell.webkitRequestFullscreen.bind(shell)
          : null;
    if (!request) {
      setPseudoFullscreen(true);
      lockLandscape();
      return;
    }
    try {
      const result = request();
      if (result && typeof (result as Promise<void>).then === 'function') {
        (result as Promise<void>).then(lockLandscape, () => {
          setPseudoFullscreen(true);
          lockLandscape();
        });
      } else {
        lockLandscape();
      }
    } catch {
      setPseudoFullscreen(true);
      lockLandscape();
    }
  }, [kickControls, lockLandscape, pseudoFullscreen]);

  // YouTube "t": theatre mode (viewport-filling pseudo fullscreen without
  // locking orientation, so it also works where the Fullscreen API is absent).
  const toggleTheatre = useCallback(() => {
    const next = !pseudoFullscreen;
    setPseudoFullscreen(next);
    showToast(next ? 'Theatre mode on' : 'Theatre mode off');
    kickControls();
  }, [kickControls, pseudoFullscreen, showToast]);

  const minimizePlayer = useCallback(() => {
    if (miniRef.current) return;
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void> | void;
      };
      if (doc.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      } else if (doc.webkitFullscreenElement) {
        void doc.webkitExitFullscreen?.();
      }
    } catch {
      // Ignore.
    }
    setPseudoFullscreen(false);
    closePipWindow(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setSheet(null);
    miniRectRef.current = null;
    setMiniRect(null);
    setMini(true);
    setShowControls(true);
    showToast('Popup mini player - drag karke move karein, <-> se resize.');
  }, [closePipWindow, showToast]);

  const expandMini = useCallback(() => {
    setMini(false);
    kickControls();
  }, [kickControls]);

  const lockScreen = useCallback(() => {
    setSheet(null);
    setLocked(true);
    setUnlockButtonVisible(true);
    setShowControls(false);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (unlockTimerRef.current) {
      window.clearTimeout(unlockTimerRef.current);
      unlockTimerRef.current = null;
    }
    unlockTimerRef.current = window.setTimeout(() => {
      setUnlockButtonVisible(false);
      unlockTimerRef.current = null;
    }, 3500);
    showToast('Screen locked — tap to unlock');
  }, [showToast]);

  const handleUnlockTap = useCallback(() => {
    setUnlockButtonVisible(true);
    if (unlockTimerRef.current) window.clearTimeout(unlockTimerRef.current);
    unlockTimerRef.current = window.setTimeout(() => {
      setUnlockButtonVisible(false);
      unlockTimerRef.current = null;
    }, 3000);
  }, []);

  const unlockScreen = useCallback(() => {
    if (unlockTimerRef.current) {
      window.clearTimeout(unlockTimerRef.current);
      unlockTimerRef.current = null;
    }
    setLocked(false);
    setUnlockButtonVisible(false);
    kickControls();
  }, [kickControls]);

  const retryPlayer = useCallback(() => {
    setErrorCode(null);
    setApiFailed(false);
    setIsReady(false);
    setIsPlaying(false);
    setResumePrompt(null);
    setCurrentTime(0);
    setDuration(0);
    setLoadedFraction(0);
    setQuality('auto');
    setQualityLevels([]);
    setCaptions([]);
    setCaptionsSupported(true);
    setReloadNonce((value) => value + 1);
    kickControls();
  }, [kickControls]);

  useEffect(() => {
    endedRef.current = handleEnded;
  }, [handleEnded]);

  // Create the YouTube player for the active queue item. The summary refs above
  // intentionally feed this effect through refs so player recreation is tied
  // only to the active item (or an explicit retry).
  useEffect(() => {
    const item = activeItem;
    if (!item.youtubeId) return;
    const container = ytContainerRef.current;
    if (!container) return;
    let cancelled = false;

    const createPlayer = () => {
      if (cancelled || !container || !window.YT?.Player) return;
      try {
        playerRef.current?.destroy();
      } catch {
        // Old player already gone.
      }
      container.replaceChildren();
      const host = document.createElement('div');
      host.style.width = '100%';
      host.style.height = '100%';
      container.appendChild(host);
      try {
        playerRef.current = new window.YT.Player(host, {
          // Privacy-enhanced host: also keeps youtube.com-targeted userscripts
          // out of the embed frame.
          host: 'https://www.youtube-nocookie.com',
          videoId: item.youtubeId,
          playerVars: {
            autoplay: 1,
            mute: 0,
            rel: 0,
            iv_load_policy: 3,
            modestbranding: 1,
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
            widget_referrer: window.location.href,
            controls: 0,
            disablekb: 1,
            fs: 0,
            cc_load_policy: 0,
          },
          events: {
            onReady: (event) => {
              if (cancelled || playerRef.current !== event.target) return;
              const player = event.target;
              setIsReady(true);
              try {
                const initialDuration = player.getDuration() || 0;
                if (Number.isFinite(initialDuration) && initialDuration > 0) {
                  setDuration(initialDuration);
                }
              } catch {
                // Duration arrives on state change as well.
              }
              try {
                player.setVolume(stateRef.current.volume);
                if (stateRef.current.muted) player.mute();
                else player.unMute();
                player.setPlaybackRate(stateRef.current.rate);
              } catch {
                // Ignore initial setup failures.
              }
              try {
                const levels = player.getAvailableQualityLevels?.();
                if (Array.isArray(levels)) {
                  setQualityLevels(
                    levels.filter(
                      (level): level is string =>
                        typeof level === 'string' && level !== 'auto' && level !== 'default',
                    ),
                  );
                }
              } catch {
                // Quality list stays empty and the common list is shown.
              }
              try {
                const list = player.getOption?.('captions', 'tracklist');
                if (Array.isArray(list)) {
                  const tracks: CaptionTrack[] = [];
                  const seen = new Set<string>();
                  for (const raw of list) {
                    if (!raw || typeof raw !== 'object') continue;
                    const entry = raw as Partial<CaptionTrack>;
                    const code = typeof entry.languageCode === 'string' ? entry.languageCode : '';
                    if (!code) continue;
                    const dedupe = `${code}:${entry.kind ?? 'manual'}`;
                    if (seen.has(dedupe)) continue;
                    seen.add(dedupe);
                    tracks.push({
                      languageCode: code,
                      languageName:
                        typeof entry.languageName === 'string' ? entry.languageName : undefined,
                      displayName:
                        typeof entry.displayName === 'string' ? entry.displayName : undefined,
                      kind: typeof entry.kind === 'string' ? entry.kind : undefined,
                    });
                  }
                  setCaptions(tracks);
                  setCaptionsSupported(true);
                } else {
                  setCaptions([]);
                  setCaptionsSupported(false);
                }
              } catch {
                setCaptions([]);
                setCaptionsSupported(false);
              }
              const savedCaption = settingsRef.current.captionsLanguage;
              if (savedCaption) {
                try {
                  player.setOption?.('captions', 'track', { languageCode: savedCaption });
                } catch {
                  // Captions are best-effort.
                }
              }
              if (guideOpenRef.current) {
                try {
                  player.pauseVideo();
                } catch {
                  // Ignore.
                }
              }
              const resumeMode = settingsRef.current.resumeMode;
              const canResume = Boolean(
                item.watchId && (item.mode === 'movie' || item.mode === 'saved'),
              );
              if (canResume && item.watchId) {
                void getProgress(item.watchId)
                  .then((record) => {
                    if (cancelled || playerRef.current !== player) return;
                    const resumable = Boolean(
                      record &&
                        isResumable(record) &&
                        record.videoId === item.youtubeId &&
                        record.position > 0,
                    );
                    if (resumable && record) {
                      const target = Math.floor(record.position);
                      if (resumeMode === 'ask') {
                        try {
                          player.seekTo(target, true);
                          player.pauseVideo();
                        } catch {
                          // Ignore.
                        }
                        setCurrentTime(target);
                        setResumePrompt({ seconds: target });
                      } else if (resumeMode === 'always') {
                        try {
                          player.seekTo(target, true);
                          if (!guideOpenRef.current) player.playVideo();
                        } catch {
                          // Ignore.
                        }
                        setCurrentTime(target);
                      } else {
                        try {
                          player.seekTo(0, true);
                          if (!guideOpenRef.current) player.playVideo();
                        } catch {
                          // Ignore.
                        }
                        setCurrentTime(0);
                      }
                    } else if (guideOpenRef.current) {
                      try {
                        player.pauseVideo();
                      } catch {
                        // Ignore.
                      }
                    }
                  })
                  .catch(() => {
                    if (cancelled) return;
                    if (guideOpenRef.current) {
                      try {
                        player.pauseVideo();
                      } catch {
                        // Ignore.
                      }
                    }
                  });
              } else if (guideOpenRef.current) {
                try {
                  player.pauseVideo();
                } catch {
                  // Ignore.
                }
              }
            },
            onStateChange: (event) => {
              if (cancelled || playerRef.current !== event.target) return;
              const state = event.data;
              if (state === 1) {
                setIsPlaying(true);
                try {
                  const d = event.target.getDuration();
                  if (Number.isFinite(d) && d > 0) setDuration(d);
                } catch {
                  // Ignore.
                }
              } else if (state === 2) {
                setIsPlaying(false);
              } else if (state === 3) {
                // Native YouTube spinner handles its own buffering state.
              } else if (state === 0) {
                setIsPlaying(false);
                endedRef.current();
              }
            },
            onError: (event) => {
              if (cancelled || playerRef.current !== event.target) return;
              setIsPlaying(false);
              setErrorCode(event.data || -1);
            },
          },
        });
      } catch {
        if (!cancelled) setApiFailed(true);
      }
    };

    loadYouTubeApi()
      .then(createPlayer)
      .catch(() => {
        if (!cancelled) setApiFailed(true);
      });

    return () => {
      cancelled = true;
      const player = playerRef.current;
      if (player) {
        persistProgressFor(item, player);
        try {
          player.destroy();
        } catch {
          // Ignore destroy failures.
        }
        playerRef.current = null;
      }
      container.replaceChildren();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeItem.key, activeItem.youtubeId, reloadNonce]);

  // Clock polling + periodic progress save while the player is live.
  useEffect(() => {
    if (!isReady || apiFailed || errorCode !== null) return;
    const tick = () => {
      const player = playerRef.current;
      if (!player) return;
      try {
        const time = player.getCurrentTime() || 0;
        if (Number.isFinite(time) && time >= 0) setCurrentTime(time);
        const nextDuration = player.getDuration() || 0;
        if (Number.isFinite(nextDuration) && nextDuration > 0) {
          setDuration((prev) => (Math.abs(prev - nextDuration) > 0.05 ? nextDuration : prev));
        }
        const loaded = player.getVideoLoadedFraction?.() ?? 0;
        if (Number.isFinite(loaded) && loaded >= 0) {
          setLoadedFraction((prev) => (Math.abs(prev - loaded) > 0.005 ? loaded : prev));
        }
      } catch {
        // Player is mid-destroy.
      }
    };
    const clock = window.setInterval(tick, 500);
    const save = window.setInterval(() => {
      const player = playerRef.current;
      if (player) persistProgressFor(activeItemRef.current, player);
    }, 5000);
    return () => {
      window.clearInterval(clock);
      window.clearInterval(save);
    };
  }, [isReady, apiFailed, errorCode, persistProgressFor]);

  useEffect(() => {
    if (!isReady) return;
    const container = ytContainerRef.current;
    if (!container) return;
    resizePlayer();
    const observer = new ResizeObserver(() => resizePlayer());
    observer.observe(container);
    return () => observer.disconnect();
  }, [isReady, activeItem.key, fullscreen, pseudoFullscreen, aspect, mini, resizePlayer]);

  useEffect(() => {
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const onChange = () => {
      const active = Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
      setFullscreen(active);
      window.setTimeout(resizePlayer, 60);
      window.setTimeout(resizePlayer, 320);
      if (active) {
        lockLandscape();
      } else {
        try {
          screen.orientation?.unlock?.();
        } catch {
          // Ignore.
        }
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, [lockLandscape, resizePlayer]);

  useEffect(() => {
    if (!isReady) return;
    const id = window.setTimeout(kickControls, 0);
    return () => window.clearTimeout(id);
  }, [isReady, kickControls]);

  useEffect(() => {
    if (timer.mode !== 'duration' || timer.endsAt === null) return;
    const endsAt = timer.endsAt;
    let expired = false;
    const tick = () => {
      if (expired) return;
      const leftMs = endsAt - Date.now();
      if (leftMs <= 0) {
        expired = true;
        try {
          playerRef.current?.pauseVideo();
        } catch {
          // Ignore.
        }
        setTimer(IDLE_TIMER);
        setIsPlaying(false);
        showToast('Sleep timer complete — playback paused.');
        return;
      }
      const remaining = Math.ceil(leftMs / 1000);
      setTimer((prev) =>
        prev.mode === 'duration' && prev.endsAt === endsAt && prev.remaining !== remaining
          ? { ...prev, remaining }
          : prev,
      );
    };
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [timer.mode, timer.endsAt, showToast]);

  useEffect(() => {
    if (ab.a === null || ab.b === null || ab.b <= ab.a) return;
    const a = ab.a;
    const b = ab.b;
    const id = window.setInterval(() => {
      const player = playerRef.current;
      if (!player) return;
      try {
        if (player.getPlayerState() !== 1) return;
        const time = player.getCurrentTime();
        if (Number.isFinite(time) && time >= b - 0.08) {
          player.seekTo(a, true);
          setCurrentTime(a);
        }
      } catch {
        // Ignore.
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [ab.a, ab.b]);

  // Persist progress when the tab is hidden or closed.
  useEffect(() => {
    const save = () => {
      const player = playerRef.current;
      if (player) persistProgressFor(activeItemRef.current, player);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') save();
    };
    window.addEventListener('pagehide', save);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', save);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [persistProgressFor]);

  // Keep the document title in sync with the current queue item.
  useEffect(() => {
    const previous = document.title;
    document.title = `${activeItem.title} — ToTT Player`;
    return () => {
      document.title = previous;
    };
  }, [activeItem.title]);

  // Clock overlay (HH:MM) — refreshed at mount and every 30s.
  useEffect(() => {
    const update = () => setClockMs(Date.now());
    const initial = window.setTimeout(update, 0);
    const id = window.setInterval(update, 30_000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(id);
    };
  }, []);

  // Battery overlay (best-effort; unsupported browsers keep null).
  useEffect(() => {
    let disposed = false;
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
    if (typeof nav.getBattery !== 'function') return;
    let batteryRef: BatteryLike | null = null;
    const update = () => {
      if (disposed || !batteryRef) return;
      setBattery({ level: batteryRef.level, charging: batteryRef.charging });
    };
    nav
      .getBattery()
      .then((battery) => {
        if (disposed) return;
        batteryRef = battery;
        update();
        try {
          battery.addEventListener('levelchange', update);
          battery.addEventListener('chargingchange', update);
        } catch {
          // Listeners are optional.
        }
      })
      .catch(() => {
        // Battery status is optional.
      });
    return () => {
      disposed = true;
      try {
        batteryRef?.removeEventListener('levelchange', update);
        batteryRef?.removeEventListener('chargingchange', update);
      } catch {
        // Ignore.
      }
    };
  }, []);

  // Clear transient timers on unmount.
  useEffect(
    () => () => {
      for (const ref of [hideTimerRef, toastTimerRef, hudTimerRef, unlockTimerRef]) {
        if (ref.current) {
          window.clearTimeout(ref.current);
          ref.current = null;
        }
      }
    },
    [],
  );

  const resumePlayback = useCallback(() => {
    const prompt = resumePromptRef.current;
    if (prompt) seekTo(prompt.seconds);
    setResumePrompt(null);
    try {
      playerRef.current?.playVideo();
    } catch {
      // Ignore.
    }
    kickControls();
  }, [kickControls, seekTo]);

  const startOverPlayback = useCallback(() => {
    seekTo(0);
    setResumePrompt(null);
    try {
      playerRef.current?.playVideo();
    } catch {
      // Ignore.
    }
    kickControls();
  }, [kickControls, seekTo]);

  // --- Keyboard shortcut helpers (YouTube map) ------------------------------
  const stepFrame = useCallback(
    (direction: -1 | 1) => {
      const player = playerRef.current;
      if (!player) return;
      try {
        if (player.getPlayerState() === 1) player.pauseVideo();
      } catch {
        // Ignore.
      }
      seekBy(direction / 30);
      showHud('seek', direction > 0 ? 'Next frame' : 'Previous frame');
    },
    [seekBy, showHud],
  );

  const stepRate = useCallback(
    (direction: -1 | 1) => {
      const current = stateRef.current.rate;
      let next: number;
      if (direction > 0) {
        next = SPEED_OPTIONS.find((value) => value > current + 0.001) ?? SPEED_OPTIONS[SPEED_OPTIONS.length - 1];
      } else {
        next =
          [...SPEED_OPTIONS].reverse().find((value) => value < current - 0.001) ?? SPEED_OPTIONS[0];
      }
      if (Math.abs(next - current) < 0.001) {
        showToast(`Speed ${next}x (limit)`);
        return;
      }
      selectRate(next);
    },
    [selectRate, showToast],
  );

  const seekToFraction = useCallback(
    (fraction: number) => {
      const total = stateRef.current.duration;
      if (!(total > 0)) return;
      const ratio = clamp(fraction, 0, 1);
      const target = total * ratio;
      seekTo(target);
      showHud('seek', `${formatTime(target)} / ${formatTime(total)}`, ratio);
      kickControls();
    },
    [kickControls, seekTo, showHud],
  );

  const toggleCaptions = useCallback(() => {
    if (settingsRef.current.captionsLanguage) {
      selectCaption(null);
      return;
    }
    let list = captions;
    if (list.length === 0) {
      try {
        const player = playerRef.current;
        player?.loadModule?.('captions');
        const raw = player?.getOption?.('captions', 'tracklist');
        if (Array.isArray(raw)) {
          const parsed: CaptionTrack[] = [];
          const seen = new Set<string>();
          for (const entry of raw) {
            if (!entry || typeof entry !== 'object') continue;
            const value = entry as Partial<CaptionTrack>;
            const code = typeof value.languageCode === 'string' ? value.languageCode : '';
            if (!code || seen.has(code)) continue;
            seen.add(code);
            parsed.push({
              languageCode: code,
              languageName:
                typeof value.languageName === 'string' ? value.languageName : undefined,
              displayName:
                typeof value.displayName === 'string' ? value.displayName : undefined,
              kind: typeof value.kind === 'string' ? value.kind : undefined,
            });
          }
          if (parsed.length > 0) {
            setCaptions(parsed);
            list = parsed;
          }
        }
      } catch {
        // Track list is unavailable until the module loads.
      }
    }
    if (list.length === 0) {
      showToast('Captions: is video me available nahi hain.');
      return;
    }
    const preferred = list.find((track) => /^en/i.test(track.languageCode)) ?? list[0];
    if (preferred) selectCaption(preferred.languageCode);
  }, [captions, selectCaption, showToast]);

  // Keyboard shortcuts (YouTube map). Inputs, focused buttons/links and open
  // sheets keep their own key handling.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.isContentEditable ||
            target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT'),
      );

      if (event.key === 'Escape') {
        // The search overlay handles its own Escape; don't close the player too.
        if (document.querySelector('[aria-label="Search TOTT"]')) return;
        if (sheetRef.current) {
          event.preventDefault();
          closeSheet();
          return;
        }
        if (guideOpenRef.current) {
          event.preventDefault();
          finishGuide();
          return;
        }
        if (locked) {
          event.preventDefault();
          unlockScreen();
          return;
        }
        if (pseudoFullscreen) {
          event.preventDefault();
          setPseudoFullscreen(false);
          return;
        }
        if (miniRef.current) {
          event.preventDefault();
          expandMini();
          return;
        }
        const doc = document as Document & {
          webkitFullscreenElement?: Element | null;
          webkitExitFullscreen?: () => void;
        };
        if (doc.fullscreenElement ?? doc.webkitFullscreenElement) {
          event.preventDefault();
          try {
            if (typeof document.exitFullscreen === 'function') {
              void document.exitFullscreen().catch(() => {});
            } else {
              doc.webkitExitFullscreen?.();
            }
          } catch {
            // Ignore.
          }
          return;
        }
        event.preventDefault();
        closePlayer();
        return;
      }

      if (isEditable) return;
      // The search overlay (z-200) owns its keys and sits above the player.
      if (document.querySelector('[aria-label="Search TOTT"]')) return;
      const activeNode = event.target instanceof Node ? event.target : null;
      if (
        embedded &&
        activeNode &&
        shellRef.current &&
        activeNode !== shellRef.current &&
        !shellRef.current.contains(activeNode)
      ) {
        // Host dialog controls (close button, etc.) keep their own key handling.
        return;
      }
      if (sheetRef.current || guideOpenRef.current || locked) return;

      const key = event.key;
      const low = key.toLowerCase();

      // Chapter skip: Ctrl + ←/→ (Windows/Linux) or ⌥ + ←/→ (Mac).
      if (
        (event.ctrlKey || event.altKey) &&
        !event.metaKey &&
        (key === 'ArrowLeft' || key === 'ArrowRight')
      ) {
        event.preventDefault();
        if (!event.repeat) {
          showToast('Chapter skip: is video me YouTube chapter markers available nahi hain.');
        }
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      if (key === '?') {
        event.preventDefault();
        if (!event.repeat) openSheet('shortcuts');
        return;
      }
      if (event.shiftKey && (low === 'n' || low === 'p')) {
        event.preventDefault();
        if (!event.repeat) {
          if (low === 'n') handleNext();
          else handlePrev();
        }
        return;
      }
      if (key === ' ' || event.code === 'Space') {
        // YouTube help: Spacebar play/pauses when the seek bar is selected and
        // activates a focused button. With nothing focused it toggles too.
        const onSeekBar = Boolean(target?.closest('[role="slider"]'));
        const onButton = Boolean(
          target?.closest('button, a, [role="button"], [role="switch"]'),
        );
        if (onSeekBar || !onButton) {
          event.preventDefault();
          if (!event.repeat) togglePlay();
        }
        return;
      }
      if (low === 'k') {
        event.preventDefault();
        if (!event.repeat) togglePlay();
        return;
      }
      if (low === 'm') {
        event.preventDefault();
        if (!event.repeat) toggleMute();
        return;
      }
      if (low === 'f') {
        event.preventDefault();
        if (!event.repeat) toggleFullscreen();
        return;
      }
      if (low === 't') {
        event.preventDefault();
        if (!event.repeat) {
          if (miniRef.current) expandMini();
          else toggleTheatre();
        }
        return;
      }
      if (low === 'i') {
        event.preventDefault();
        if (!event.repeat) {
          if (miniRef.current) expandMini();
          else minimizePlayer();
        }
        return;
      }
      if (low === 'c') {
        event.preventDefault();
        if (!event.repeat) toggleCaptions();
        return;
      }
      if (key === '/') {
        event.preventDefault();
        if (!event.repeat) window.dispatchEvent(new CustomEvent('tott:open-search'));
        return;
      }
      if (key === 'ArrowLeft') {
        event.preventDefault();
        seekBy(-5);
        return;
      }
      if (key === 'ArrowRight') {
        event.preventDefault();
        seekBy(5);
        return;
      }
      if (key === 'ArrowUp') {
        event.preventDefault();
        applyVolume(stateRef.current.volume + 5, true);
        return;
      }
      if (key === 'ArrowDown') {
        event.preventDefault();
        applyVolume(stateRef.current.volume - 5, true);
        return;
      }
      if (low === 'j') {
        event.preventDefault();
        seekBy(-10);
        return;
      }
      if (low === 'l') {
        event.preventDefault();
        seekBy(10);
        return;
      }
      if (key === ',' || key === '.') {
        event.preventDefault();
        stepFrame(key === '.' ? 1 : -1);
        return;
      }
      if (key === '<' || (event.shiftKey && event.code === 'Comma')) {
        event.preventDefault();
        if (!event.repeat) stepRate(-1);
        return;
      }
      if (key === '>' || (event.shiftKey && event.code === 'Period')) {
        event.preventDefault();
        if (!event.repeat) stepRate(1);
        return;
      }
      if (key === '0') {
        event.preventDefault();
        if (!event.repeat) seekToFraction(0);
        return;
      }
      if (/^[1-9]$/.test(key)) {
        event.preventDefault();
        if (!event.repeat) seekToFraction(Number(key) / 10);
        return;
      }
      if (key === 'Home') {
        event.preventDefault();
        if (!event.repeat) seekToFraction(0);
        return;
      }
      if (key === 'End') {
        event.preventDefault();
        if (!event.repeat) seekToFraction(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    applyVolume,
    closePlayer,
    closeSheet,
    embedded,
    expandMini,
    finishGuide,
    handleNext,
    handlePrev,
    locked,
    minimizePlayer,
    openSheet,
    pseudoFullscreen,
    seekBy,
    seekToFraction,
    showToast,
    stepFrame,
    stepRate,
    toggleCaptions,
    toggleFullscreen,
    toggleMute,
    togglePlay,
    toggleTheatre,
    unlockScreen,
  ]);

  useMediaSession({
    title: activeItem.title,
    poster: activeItem.poster ?? poster,
    duration,
    currentTime,
    rate,
    actions: {
      onPlay: () => {
        if (resumePromptRef.current) return;
        try {
          playerRef.current?.playVideo();
        } catch {
          // Ignore.
        }
      },
      onPause: () => {
        try {
          playerRef.current?.pauseVideo();
        } catch {
          // Ignore.
        }
      },
      onStop: () => {
        try {
          playerRef.current?.pauseVideo();
        } catch {
          // Ignore.
        }
        kickControls();
      },
      onSeekTo: seekTo,
      onSeekBy: seekBy,
      onNext: handleNext,
      onPrev: handlePrev,
    },
  });

  const aspectLabel = ASPECT_OPTIONS.find((option) => option.value === aspect)?.label ?? 'Fit';
  const abActive = ab.a !== null && ab.b !== null && ab.b > ab.a;
  const controlsVisible = showControls && !locked && !guideOpen;
  const remaining = duration > 0 ? Math.max(0, duration - currentTime) : 0;
  const favoriteActive = isFavorite(library, activeItem.youtubeId);
  const inPlaylistActive = isInPlaylist(library, activeItem.youtubeId);
  const propertyRows = [
    { label: 'Title', value: activeItem.title },
    { label: 'Video ID', value: activeItem.youtubeId },
    {
      label: 'Mode',
      value:
        activeItem.mode === 'movie'
          ? 'Movie'
          : activeItem.mode === 'trailer'
            ? 'Trailer'
            : 'Saved video',
    },
    { label: 'Duration', value: duration > 0 ? formatTime(duration) : 'Unknown' },
    { label: 'Position', value: formatTime(currentTime) },
    { label: 'Speed', value: `${rate}x` },
    { label: 'Aspect', value: aspectLabel },
    {
      label: 'Volume',
      value: `${muted ? 0 : Math.round(volume)}%${muted ? ' (muted)' : ''}`,
    },
    { label: 'Watch ID', value: activeItem.watchId ?? '—' },
    { label: 'Source', value: 'YouTube embed' },
  ];

  const popupRect = mini
    ? (miniRect ??
      computePopupRect({
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        width: settings.popupWidth,
        x: settings.popupX,
        y: settings.popupY,
      }))
    : null;

  const showRelatedRail =
    !embedded && !mini && !pseudoFullscreen && !fullscreen && relatedItems.length > 0;

  return (
    <div
      id="media-section"
      data-embedded={embedded && !mini ? '' : undefined}
      className={
        mini
          ? `pointer-events-none fixed inset-0 ${embedded ? 'z-[130]' : 'z-[100]'}`
          : embedded
            ? 'relative w-full'
            : `fixed inset-0 z-[100] flex flex-col items-center bg-black p-2 md:p-6 ${
                showRelatedRail ? 'justify-start overflow-y-auto' : 'justify-center'
              }`
      }
      onPointerMove={(event) => {
        if (event.pointerType === 'mouse' && !miniRef.current) kickControls();
      }}
    >
      <div
        className={
          showRelatedRail
            ? 'my-auto flex w-full max-w-[1600px] flex-col items-center justify-center gap-3 xl:flex-row xl:items-center xl:gap-6'
            : 'contents'
        }
      >
      <div
        ref={shellRef}
        data-aspect={aspect}
        data-popup={mini ? 'mini' : undefined}
        style={
          popupRect
            ? {
                left: Math.round(popupRect.left),
                top: Math.round(popupRect.top),
                width: Math.round(popupRect.width),
                height: Math.round(popupRect.height),
              }
            : undefined
        }
        onPointerDown={mini ? handleShellPointerDown : undefined}
        onPointerMove={mini ? handleShellPointerMove : undefined}
        onPointerUp={mini ? finishMiniInteraction : undefined}
        onPointerCancel={mini ? finishMiniInteraction : undefined}
        className={`player-shell group overflow-hidden bg-black shadow-2xl ${
          mini
            ? 'pointer-events-auto fixed z-[110] rounded-xl border border-white/10'
            : embedded
              ? `relative aspect-video w-full${pseudoFullscreen ? ' player-pseudo-fullscreen' : ''}`
              : `relative aspect-video w-full max-w-6xl rounded-xl border border-white/10${
                  showRelatedRail ? ' xl:min-w-0 xl:flex-1' : ''
                }${pseudoFullscreen ? ' player-pseudo-fullscreen' : ''}`
        }`}
      >
        {/* Stage: zoom/pan/mirror transform wraps only the YouTube embed. */}
        <div className="player-stage">
          <div
            className="absolute inset-0 origin-center"
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) scaleX(${
                settings.mirror ? -1 : 1
              })`,
            }}
          >
            {apiFailed ? (
              <iframe
                title={`${activeItem.title} ${
                  activeItem.mode === 'trailer' ? 'Trailer' : 'video'
                }`}
                src={`${embedBaseUrl(
                  activeItem.youtubeId,
                )}?autoplay=1&mute=0&rel=0&iv_load_policy=3&modestbranding=1&playsinline=1&enablejsapi=1${
                  typeof window !== 'undefined'
                    ? `&origin=${encodeURIComponent(window.location.origin)}`
                    : ''
                }`}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                referrerPolicy="origin"
                className="h-full w-full border-0"
              />
            ) : (
              <div
                ref={ytContainerRef}
                className="h-full w-full [&_iframe]:h-full [&_iframe]:w-full [&_iframe]:pointer-events-none"
              />
            )}
          </div>
        </div>

        {/* Brightness / night-mode dim layer above the video. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[6] bg-black"
          style={{ opacity: dimOpacity(brightness, settings.nightMode) }}
        />

        {!apiFailed ? (
          <GestureLayer
            enabled={settings.gesturesEnabled && !mini && !locked && !guideOpen}
            seekEnabled={settings.gestureSeek}
            brightnessEnabled={settings.gestureBrightness}
            volumeEnabled={settings.gestureVolume}
            doubleTapEnabled={settings.gestureDoubleTap}
            longPressEnabled={settings.gestureLongPress2x}
            pinchEnabled={settings.gesturePinchZoom}
            duration={duration}
            currentTime={currentTime}
            getCurrentTime={getLiveTime}
            isPlaying={isPlaying}
            brightness={brightness}
            volume={muted ? 0 : volume}
            zoom={zoom}
            panX={pan.x}
            panY={pan.y}
            onSingleTap={handleSingleTap}
            onDoubleTap={handleDoubleTap}
            onSeekScrub={handleGestureSeekScrub}
            onSeekCommit={handleGestureSeekCommit}
            onSeekCancel={handleGestureSeekCancel}
            onBrightnessChange={applyBrightness}
            onVolumeChange={applyVolume}
            onLongPressChange={handleLongPressChange}
            onZoomChange={handleZoomChange}
            onPanChange={handlePanChange}
            onInteractionEnd={handleGestureEnd}
          />
        ) : null}

        {!mini ? <GestureHudView hud={hud} /> : null}

        {!mini ? (
          <PlaybackStatusOverlay
            visible={
              settings.displayRemaining ||
              settings.displayClock ||
              (settings.displayBattery && battery !== null)
            }
            showRemaining={settings.displayRemaining && duration > 0}
            showClock={settings.displayClock}
            showBattery={settings.displayBattery}
            remaining={remaining}
            clockMs={clockMs}
            battery={battery}
          />
        ) : null}

        {!isReady && !apiFailed && errorCode === null ? (
          <LoadingOverlay label="Loading YouTube..." />
        ) : null}

        <PlayerTopBar
          title={activeItem.title}
          visible={mini || controlsVisible}
          compact={mini}
          pipActive={pipActive}
          muted={muted}
          onBack={closePlayer}
          onOpenPlaylist={() => openSheet('playlist')}
          onTogglePip={() => {
            void togglePip();
          }}
          onScreenshot={() => {
            void handleScreenshot();
          }}
          screenshotBusy={screenshotBusy}
          onToggleMute={toggleMute}
          onOpenSettings={() => openSheet('settings')}
          onOpenShortcuts={() => openSheet('shortcuts')}
          onExpand={expandMini}
          onCloseMini={closePlayer}
        />

        <PlayerBottomBar
          compact={mini}
          visible={mini || controlsVisible}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={duration}
          rate={rate}
          captionsOn={settings.captionsLanguage !== null}
          fullscreen={fullscreen || pseudoFullscreen}
          seekTime={settings.seekTime}
          canPrev={canPrev}
          canNext={canNext}
          ab={ab}
          buffered={loadedFraction}
          onTogglePlay={togglePlay}
          onPrev={handlePrev}
          onNext={handleNext}
          onSeekTo={seekTo}
          onSeekBy={seekBy}
          onScrubStart={kickControls}
          onScrubEnd={kickControls}
          onToggleLock={lockScreen}
          onOpenAspect={() => openSheet('aspect')}
          onToggleFullscreen={toggleFullscreen}
          onOpenSpeed={() => openSheet('speed')}
          onOpenCaptions={() => openSheet('captions')}
          onOpenPlayOptions={() => openSheet('playOptions')}
          onOpenEqualizer={() => openSheet('equalizer')}
          onHeadphonesUnavailable={() =>
            showToast('Background audio: web player me available nahi hai.')
          }
          onKick={kickControls}
        />

        {mini ? (
          <button
            type="button"
            data-popup-no-drag
            aria-label="Popup resize karein"
            title="Drag ya arrow keys se resize (<->)"
            onPointerDown={handleResizePointerDown}
            onKeyDown={handleResizeKeyDown}
            className="absolute bottom-0 right-0 z-40 flex h-7 w-7 cursor-ew-resize touch-none items-center justify-center rounded-tl-xl bg-black/35 text-white/80 backdrop-blur-sm transition-colors hover:bg-black/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            <MoveHorizontal className="h-3.5 w-3.5" />
          </button>
        ) : null}

        {resumePrompt !== null && errorCode === null ? (
          <ResumePromptOverlay
            seconds={resumePrompt.seconds}
            onResume={resumePlayback}
            onStartOver={startOverPlayback}
            onDismiss={startOverPlayback}
          />
        ) : null}

        {errorCode !== null && !apiFailed ? (
          <ErrorOverlay
            code={errorCode}
            videoId={activeItem.youtubeId}
            onRetry={retryPlayer}
            onFeedback={() => openSheet('feedback')}
            onClose={closePlayer}
          />
        ) : null}

        {locked ? (
          <UnlockOverlay
            buttonVisible={unlockButtonVisible}
            onTap={handleUnlockTap}
            onUnlock={unlockScreen}
          />
        ) : null}

        {guideOpen ? <GestureGuide onFinish={finishGuide} /> : null}

        {sheet === 'playOptions' ? (
          <PlayOptionsSheet
            nightMode={settings.nightMode}
            mirror={settings.mirror}
            loop={settings.loop}
            shuffle={settings.shuffle}
            favorite={favoriteActive}
            inPlaylist={inPlaylistActive}
            abActive={abActive}
            timerActive={timer.mode !== 'off'}
            onClose={closeSheet}
            onOpenTimer={() => openSheet('timer')}
            onOpenAbRepeat={() => openSheet('abRepeat')}
            onOpenProperties={() => openSheet('properties')}
            onOpenFeedback={() => openSheet('feedback')}
            onOpenAudio={() => openSheet('audio')}
            onOpenEqualizer={() => openSheet('equalizer')}
            onToggleNight={toggleNight}
            onToggleMirror={toggleMirror}
            onToggleLoop={toggleLoop}
            onToggleShuffle={toggleShuffle}
            onToggleFavorite={toggleFavorite}
            onAddToPlaylist={addToPlaylist}
            onShare={() => {
              void shareCurrent();
            }}
            onPopOut={minimizePlayer}
            onUnavailable={(feature, reason) => showToast(`${feature}: ${reason}`)}
          />
        ) : null}

        {sheet === 'speed' ? (
          <SpeedSheet
            rate={rate}
            rememberSpeed={settings.rememberSpeed}
            onSelect={selectRate}
            onToggleRemember={(next) => updateSettings({ rememberSpeed: next })}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'quality' ? (
          <QualitySheet
            quality={quality}
            available={qualityLevels}
            onSelect={selectQuality}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'captions' ? (
          <CaptionsSheet
            selectedLanguage={settings.captionsLanguage}
            tracks={captions}
            supported={captionsSupported}
            onSelect={selectCaption}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'audio' ? (
          <AudioSheet
            videoId={activeItem.youtubeId}
            onCopyLink={() => {
              void copyVideoLink();
            }}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'equalizer' ? (
          <EqualizerSheet
            videoId={activeItem.youtubeId}
            onCopyLink={() => {
              void copyVideoLink();
            }}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'timer' ? (
          <TimerSheet
            mode={timer.mode}
            remaining={timer.remaining}
            totalMinutes={timer.totalMinutes}
            onStart={startTimer}
            onEndOfVideo={startEndTimer}
            onTurnOff={turnOffTimer}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'abRepeat' ? (
          <AbRepeatSheet
            currentTime={currentTime}
            duration={duration}
            a={ab.a}
            b={ab.b}
            onSetA={setAbA}
            onSetB={setAbB}
            onClear={clearAb}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'aspect' ? (
          <AspectSheet
            aspect={aspect}
            onSelect={(mode) => chooseAspect(mode, true, false)}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'properties' ? (
          <PropertiesSheet
            rows={propertyRows}
            videoId={activeItem.youtubeId}
            onCopyLink={() => {
              void copyVideoLink();
            }}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'settings' ? (
          <SettingsSheet
            settings={settings}
            brightness={brightness}
            aspect={aspect}
            onUpdate={updateSettings}
            onBrightnessChange={(value) => applyBrightness(value, true)}
            onAspectChange={(mode) => chooseAspect(mode, false, false)}
            onReplayGuide={openGuideFromSettings}
            onReset={resetSettings}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'playlist' ? (
          <PlaylistSheet
            items={items}
            activeKey={activeItem.key}
            activeYoutubeId={activeItem.youtubeId}
            favorites={library.favorites}
            playlist={library.playlist}
            shuffle={settings.shuffle}
            loop={settings.loop}
            onSelectItem={switchItem}
            onSelectLibraryItem={playLibraryItem}
            onRemoveFavorite={removeFavorite}
            onRemovePlaylist={removeFromPlaylist}
            onToggleShuffle={toggleShuffle}
            onToggleLoop={toggleLoop}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'feedback' ? (
          <FeedbackSheet
            videoId={activeItem.youtubeId}
            errorCode={errorCode}
            onCopy={(message) => {
              void copyFeedback(message);
            }}
            onClose={closeSheet}
          />
        ) : null}

        {sheet === 'shortcuts' ? <ShortcutsSheet onClose={closeSheet} /> : null}

        <ToastView text={toast} />
      </div>
      {showRelatedRail ? (
        <>
          <div className="hidden xl:block">
            <RelatedMoviesRail
              variant="sidebar"
              items={relatedItems}
              onPlay={playRelatedMovie}
              onDismiss={(movie) => rejectRelated(movie.id)}
            />
          </div>
          <div className="mt-3 w-full max-w-6xl xl:hidden">
            <RelatedMoviesRail
              variant="strip"
              items={relatedItems}
              onPlay={playRelatedMovie}
              onDismiss={(movie) => rejectRelated(movie.id)}
            />
          </div>
        </>
      ) : null}
      </div>
    </div>
  );
}







