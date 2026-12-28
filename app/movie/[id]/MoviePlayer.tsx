'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Play,
  Pause,
  Film,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  X,
  Gauge,
  RotateCcw,
} from 'lucide-react';
import { getProgress, saveProgress, isResumable } from '@/lib/watch-history';

type YTPlayer = {
  destroy: () => void;
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  setPlaybackRate: (rate: number) => void;
  getDuration: () => number;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  isMuted: () => boolean;
  setSize: (width: number, height: number) => void;
};

type YTPlayerEvent = {
  data: number;
  target: YTPlayer;
};

type YTNamespace = {
  Player: new (
    element: HTMLElement,
    options: {
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: YTPlayerEvent) => void;
        onStateChange?: (event: YTPlayerEvent) => void;
        onError?: (event: YTPlayerEvent) => void;
      };
    },
  ) => YTPlayer;
};

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let youtubeApiPromise: Promise<void> | null = null;

function loadYouTubeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (youtubeApiPromise) return youtubeApiPromise;

  youtubeApiPromise = new Promise<void>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve();
    };

    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    script.onerror = () => {
      youtubeApiPromise = null;
      reject(new Error('YouTube player failed to load'));
    };
    document.head.appendChild(script);
  });

  return youtubeApiPromise;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export default function MoviePlayer({
  youtubeId,
  title,
  trailerId,
  watchId,
  poster,
  tags = [],
}: {
  youtubeId: string;
  title: string;
  trailerId?: string;
  /** Stable id used for the watch-history record (page id, not the video id). */
  watchId?: string;
  poster?: string;
  tags?: string[];
}) {
  const [playing, setPlaying] = useState<'movie' | 'trailer' | null>(null);
  const [apiFailed, setApiFailed] = useState(false);
  const [resumeAt, setResumeAt] = useState(0);

  // Custom control state
  const [isPlaying, setIsPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(80);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [scrubbing, setScrubbing] = useState(false);
  const [resumeDismissed, setResumeDismissed] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const hideTimer = useRef<number | null>(null);
  const saveTick = useRef<number | null>(null);
  const stateRef = useRef({ currentTime: 0, duration: 0, volume: 80, muted: false, rate: 1 });
  // Mirror render state into a ref for callbacks, but only from an effect —
  // writing refs during render is what the react-hooks rules forbid.
  useEffect(() => {
    stateRef.current = { currentTime, duration, volume, muted, rate };
  }, [currentTime, duration, volume, muted, rate]);

  const canPlayMovie = /^[\w-]{11}$/.test(youtubeId);
  const canPlayTrailer = Boolean(trailerId && /^[\w-]{11}$/.test(trailerId));
  const activeVideoId = playing === 'movie' ? youtubeId : playing === 'trailer' ? trailerId ?? '' : '';
  const isMovieMode = playing === 'movie';

  const openPlayer = async (mode: 'movie' | 'trailer') => {
    setApiFailed(false);
    setResumeAt(0);
    setResumeDismissed(false);
    setPlaying(mode);

    if (mode === 'movie' && watchId) {
      const record = await getProgress(watchId);
      if (record && isResumable(record) && record.videoId === youtubeId) {
        setResumeAt(Math.floor(record.position));
      }
    }

    // Warm the API during the click gesture so unmuted autoplay is allowed.
    void loadYouTubeApi().catch(() => {});
    setTimeout(
      () => document.getElementById('media-section')?.scrollIntoView({ behavior: 'smooth' }),
      100,
    );
  };

  const closePlayer = useCallback(() => {
    setPlaying(null);
    setReady(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setPseudoFullscreen(false);
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      screen.orientation?.unlock?.();
    } catch {
      // no-op
    }
  }, []);

  const persistProgress = useCallback(() => {
    if (!watchId || !isMovieMode) return;
    const { currentTime: pos, duration: dur } = stateRef.current;
    if (dur <= 0 || pos < 5) return;
    void saveProgress({
      id: watchId,
      videoId: youtubeId,
      title,
      poster: poster || '',
      position: pos,
      duration: dur,
      mode: 'movie',
      tags,
      updatedAt: Date.now(),
    });
  }, [watchId, isMovieMode, youtubeId, title, poster, tags]);

  // Create the YouTube player for the chosen mode.
  useEffect(() => {
    if (!playing || !activeVideoId) return;

    let cancelled = false;
    const container = containerRef.current;

    const createPlayer = () => {
      if (cancelled || !container || !window.YT?.Player) return;
      playerRef.current?.destroy();
      container.replaceChildren();

      const host = document.createElement('div');
      container.appendChild(host);

      try {
        playerRef.current = new window.YT.Player(host, {
          videoId: activeVideoId,
          playerVars: {
            autoplay: 1,
            mute: 0,
            rel: 0,
            iv_load_policy: 3,
            modestbranding: 1,
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
            controls: 0,
            disablekb: 1,
            fs: 0,
            cc_load_policy: 0,
          },
          events: {
            onReady: (event) => {
              if (cancelled) return;
              const player = event.target;
              setReady(true);
              setDuration(player.getDuration() || 0);
              player.setVolume(stateRef.current.volume);
              player.setPlaybackRate(stateRef.current.rate);
              // Resume where the viewer left off (movies only).
              const seekTarget = resumeAt;
              if (seekTarget > 0 && isMovieMode) {
                window.setTimeout(() => {
                  try {
                    player.seekTo(seekTarget, true);
                    player.playVideo();
                  } catch {
                    // Ignore: seek is best-effort.
                  }
                }, 400);
              }
            },
            onStateChange: (event) => {
              if (cancelled) return;
              // 0 = ended: close so YouTube's end screen never shows.
              if (event.data === 0) {
                if (isMovieMode) persistProgress();
                closePlayer();
                return;
              }
              setIsPlaying(event.data === 1);
              if (event.data === 1 || event.data === 3) {
                setDuration(event.target.getDuration() || 0);
              }
            },
            onError: () => {
              if (!cancelled) setApiFailed(true);
            },
          },
        });
      } catch {
        setApiFailed(true);
      }
    };

    loadYouTubeApi()
      .then(createPlayer)
      .catch(() => {
        if (!cancelled) setApiFailed(true);
      });

    return () => {
      cancelled = true;
      if (isMovieMode) persistProgress();
      playerRef.current?.destroy();
      playerRef.current = null;
      container?.replaceChildren();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, activeVideoId]);

  // Clock + periodic progress save while the player is open.
  useEffect(() => {
    if (!playing || !ready) return;

    const tick = () => {
      const player = playerRef.current;
      if (!player) return;
      try {
        setCurrentTime(player.getCurrentTime() || 0);
        const d = player.getDuration() || 0;
        if (d > 0) setDuration(d);
      } catch {
        // Player may be mid-destroy.
      }
    };

    tick();
    const clock = window.setInterval(tick, 500);
    saveTick.current = window.setInterval(persistProgress, 5000);

    return () => {
      window.clearInterval(clock);
      if (saveTick.current) window.clearInterval(saveTick.current);
      persistProgress();
    };
  }, [playing, ready, persistProgress]);

  // The YouTube player only relayouts when it is told about the new size.
  // Without this, entering fullscreen (or rotating the phone) resized the
  // iframe but left the video painted at its old, tiny dimensions.
  const resizePlayer = useCallback(() => {
    const container = containerRef.current;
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

  useEffect(() => {
    if (!ready) return;
    const container = containerRef.current;
    if (!container) return;
    resizePlayer();
    const observer = new ResizeObserver(() => resizePlayer());
    observer.observe(container);
    return () => observer.disconnect();
  }, [ready, playing, fullscreen, pseudoFullscreen, resizePlayer]);

  // Fullscreen change tracking (with the WebKit-prefixed events Safari fires).
  useEffect(() => {
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const onChange = () => {
      const active = Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
      setFullscreen(active);
      // The container has no size yet at the moment this event fires.
      window.setTimeout(resizePlayer, 60);
      window.setTimeout(resizePlayer, 320);
      if (!active) {
        try {
          screen.orientation?.unlock?.();
        } catch {
          // no-op
        }
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, [resizePlayer]);

  const kickControls = useCallback(() => {
    setShowControls(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (playerRef.current?.getPlayerState?.() === 1) setShowControls(false);
    }, 2600);
  }, []);

  // Kick the auto-hide timer once the player is ready; deferred a tick so the
  // effect body itself never sets state synchronously.
  useEffect(() => {
    const id = window.setTimeout(kickControls, 0);
    return () => window.clearTimeout(id);
  }, [ready, kickControls]);
  useEffect(
    () => () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
    },
    [],
  );

  const togglePlay = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    try {
      if (player.getPlayerState() === 1) player.pauseVideo();
      else player.playVideo();
    } catch {
      // no-op
    }
    kickControls();
  }, [kickControls]);

  const seekBy = useCallback(
    (delta: number) => {
      const player = playerRef.current;
      if (!player) return;
      try {
        const next = Math.max(0, Math.min(stateRef.current.duration || Infinity, player.getCurrentTime() + delta));
        player.seekTo(next, true);
        setCurrentTime(next);
      } catch {
        // no-op
      }
      kickControls();
    },
    [kickControls],
  );

  const seekTo = useCallback((seconds: number) => {
    const player = playerRef.current;
    if (!player) return;
    try {
      player.seekTo(seconds, true);
      setCurrentTime(seconds);
    } catch {
      // no-op
    }
  }, []);

  const changeVolume = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(next)));
      setVolumeState(clamped);
      try {
        const player = playerRef.current;
        if (!player) return;
        player.setVolume(clamped);
        if (clamped > 0 && player.isMuted()) player.unMute();
        setMuted(clamped === 0);
      } catch {
        // no-op
      }
      kickControls();
    },
    [kickControls],
  );

  const toggleMute = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    try {
      if (player.isMuted()) {
        player.unMute();
        setMuted(false);
      } else {
        player.mute();
        setMuted(true);
      }
    } catch {
      // no-op
    }
    kickControls();
  }, [kickControls]);

  const cycleSpeed = useCallback(() => {
    const player = playerRef.current;
    const index = SPEEDS.indexOf(stateRef.current.rate);
    const next = SPEEDS[(index + 1) % SPEEDS.length] ?? 1;
    setRate(next);
    try {
      player?.setPlaybackRate(next);
    } catch {
      // no-op
    }
    kickControls();
  }, [kickControls]);

  const lockLandscape = useCallback(() => {
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (orientation: string) => Promise<void>;
      };
      const result = orientation?.lock?.('landscape');
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // Orientation lock needs fullscreen; unsupported on desktop and iOS.
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    type LegacyShell = HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void };
    const shell = shellRef.current as LegacyShell | null;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
      webkitFullscreenEnabled?: boolean;
    };
    if (!shell) return;
    kickControls();

    const active = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    if (active) {
      try {
        if (typeof doc.exitFullscreen === 'function') void doc.exitFullscreen();
        else if (typeof doc.webkitExitFullscreen === 'function') void doc.webkitExitFullscreen();
      } catch {
        // no-op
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

    // Firefox < 64 and iOS Safari have no Element Fullscreen API at all, so the
    // shell is pinned over the viewport with CSS instead of silently doing
    // nothing when the user taps the button.
    if (!request) {
      setPseudoFullscreen(true);
      lockLandscape();
      return;
    }

    try {
      const result = request();
      if (result && typeof (result as Promise<void>).then === 'function') {
        (result as Promise<void>).then(lockLandscape, () => setPseudoFullscreen(true));
      } else {
        lockLandscape();
      }
    } catch {
      setPseudoFullscreen(true);
    }
  }, [kickControls, lockLandscape, pseudoFullscreen]);

  // Keyboard freedom while the player is open.
  useEffect(() => {
    if (!playing) return;

    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;

      switch (event.key) {
        case ' ':
        case 'k':
          event.preventDefault();
          togglePlay();
          break;
        case 'ArrowLeft':
          event.preventDefault();
          seekBy(-5);
          break;
        case 'ArrowRight':
          event.preventDefault();
          seekBy(5);
          break;
        case 'ArrowUp':
          event.preventDefault();
          changeVolume(stateRef.current.volume + 5);
          break;
        case 'ArrowDown':
          event.preventDefault();
          changeVolume(stateRef.current.volume - 5);
          break;
        case 'm':
          toggleMute();
          break;
        case 'f':
          toggleFullscreen();
          break;
        case 'j':
          seekBy(-10);
          break;
        case 'l':
          seekBy(10);
          break;
        case 'Escape':
          if (pseudoFullscreen) setPseudoFullscreen(false);
          else if (!document.fullscreenElement) closePlayer();
          break;
        default:
          break;
      }
    };

    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [playing, togglePlay, seekBy, changeVolume, toggleMute, toggleFullscreen, closePlayer, pseudoFullscreen]);

  // Scrubbing handlers for the custom seek bar.
  const barRef = useRef<HTMLDivElement | null>(null);

  const seekFromPointer = (clientX: number) => {
    const bar = barRef.current;
    const player = playerRef.current;
    if (!bar || !player) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const target = ratio * (stateRef.current.duration || 0);
    setCurrentTime(target);
    seekTo(target);
  };

  const onBarPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    setScrubbing(true);
    (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
    seekFromPointer(event.clientX);
  };

  const onBarPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbing) return;
    seekFromPointer(event.clientX);
  };

  const onBarPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbing) return;
    setScrubbing(false);
    (event.target as HTMLElement).releasePointerCapture?.(event.pointerId);
    seekFromPointer(event.clientX);
  };

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const showResume = isMovieMode && resumeAt > 0 && !resumeDismissed && ready;

  return (
    <>
      {/* Action Buttons */}
      <div className="flex flex-wrap gap-4 mb-8">
        <button
          onClick={() => openPlayer('movie')}
          disabled={!canPlayMovie}
          title={canPlayMovie ? undefined : 'No playable YouTube link for this movie yet'}
          className="inline-flex items-center gap-2 bg-[#ff9800] text-black px-6 py-2.5 rounded font-bold hover:bg-[#e68a00] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Play className="w-5 h-5 fill-black" /> Watch Online
        </button>
        {canPlayTrailer && (
          <button
            onClick={() => openPlayer('trailer')}
            className="inline-flex items-center gap-2 bg-[#2a2431] text-[#f7f7f8] border border-[#3e3546] px-6 py-2.5 rounded font-bold hover:bg-[#3e3546] transition-colors"
          >
            <Film className="w-5 h-5" /> Trailer
          </button>
        )}
      </div>

      {playing && (
        <div
          id="media-section"
          className="fixed inset-0 z-[100] bg-black flex flex-col items-center justify-center p-2 md:p-6"
          onMouseMove={kickControls}
          onClick={kickControls}
        >
          {/* Custom player shell: everything lives here so fullscreen keeps the controls. */}
          <div
            ref={shellRef}
            className={`${pseudoFullscreen ? 'player-pseudo-fullscreen ' : ''}player-shell group relative w-full max-w-6xl aspect-video rounded-xl overflow-hidden shadow-2xl border border-white/10 bg-black`}
            onMouseLeave={() => setShowControls(false)}
          >
            {apiFailed ? (
              <div className="player-stage w-full h-full">
                <iframe
                  width="100%"
                  height="100%"
                  src={`https://www.youtube-nocookie.com/embed/${activeVideoId}?autoplay=1&mute=0&rel=0&iv_load_policy=3&modestbranding=1&playsinline=1`}
                  title={playing === 'movie' ? `${title} Full Movie` : `${title} Trailer`}
                  frameBorder="0"
                  referrerPolicy="origin"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                />
              </div>
            ) : (
              <div
                ref={containerRef}
                className="player-stage w-full h-full [&_iframe]:w-full [&_iframe]:h-full [&_iframe]:pointer-events-none"
              />
            )}

            {/* Click shield: keeps taps inside our player so nobody can jump to
                YouTube (title, logo, cards) and toggles play/pause like a
                normal video surface. Sits under the controls (z-30). */}
            {!apiFailed && (
              <button
                type="button"
                aria-label={isPlaying ? 'Pause video' : 'Play video'}
                onClick={togglePlay}
                className="absolute inset-0 z-[5] cursor-pointer focus:outline-none"
              />
            )}

            {/* Resume prompt */}
            {showResume && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-black/70 text-white p-6 text-center">
                <p className="text-sm md:text-base">
                  Aap <span className="font-bold text-[#ff9800]">{formatTime(resumeAt)}</span> par the — resume karein?
                </p>
                <div className="flex gap-3">
                  <button
                    onClick={() => {
                      seekTo(resumeAt);
                      setResumeDismissed(true);
                    }}
                    className="inline-flex items-center gap-2 bg-[#ff9800] text-black px-5 py-2 rounded font-bold text-sm hover:bg-[#e68a00] transition-colors"
                  >
                    <RotateCcw className="w-4 h-4" /> Resume
                  </button>
                  <button
                    onClick={() => {
                      seekTo(0);
                      setResumeDismissed(true);
                    }}
                    className="px-5 py-2 rounded font-bold text-sm border border-white/30 text-white hover:bg-white/10 transition-colors"
                  >
                    Shuru se
                  </button>
                </div>
              </div>
            )}

            {/* Big center play button when paused */}
            {ready && !isPlaying && !showResume && !apiFailed && (
              <button
                onClick={togglePlay}
                aria-label="Play"
                className="absolute inset-0 z-10 flex items-center justify-center bg-black/30"
              >
                <span className="rounded-full bg-[#ff9800]/95 p-5 shadow-2xl">
                  <Play className="w-10 h-10 fill-black text-black" />
                </span>
              </button>
            )}

            {/* Close */}
            <button
              onClick={closePlayer}
              className="absolute top-3 right-3 z-30 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-white hover:bg-red-600 transition-colors text-xs font-bold"
              aria-label="Close player"
            >
              <X className="w-4 h-4" /> Close
            </button>

            {/* Control bar */}
            <div
              className={`absolute inset-x-0 bottom-0 z-30 px-3 pb-2 pt-10 bg-gradient-to-t from-black/95 via-black/70 to-transparent transition-opacity duration-300 ${
                showControls || scrubbing ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              {/* Seek bar */}
              <div
                ref={barRef}
                role="slider"
                tabIndex={0}
                aria-label="Seek"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(currentTime)}
                onPointerDown={onBarPointerDown}
                onPointerMove={onBarPointerMove}
                onPointerUp={onBarPointerUp}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft') { event.preventDefault(); seekBy(-5); }
                  if (event.key === 'ArrowRight') { event.preventDefault(); seekBy(5); }
                }}
                className="relative h-4 flex items-center cursor-pointer touch-none"
              >
                <div className="relative h-[5px] w-full rounded-full bg-white/25">
                  <div
                    className="absolute inset-y-0 left-0 rounded-full bg-[#a855f7]"
                    style={{ width: `${progress}%` }}
                  />
                  <div
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-[#ff9800] shadow ${
                      scrubbing ? 'h-4 w-4' : 'h-3 w-3'
                    } transition-all`}
                    style={{ left: `${progress}%` }}
                  />
                </div>
              </div>

              {/* Buttons row */}
              <div className="flex items-center gap-2 md:gap-3 text-white">
                <button onClick={togglePlay} aria-label={isPlaying ? 'Pause' : 'Play'} className="p-1.5 hover:text-[#ff9800] transition-colors">
                  {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
                </button>

                <button onClick={() => seekBy(-10)} aria-label="Back 10 seconds" className="p-1.5 hover:text-[#ff9800] transition-colors text-[11px] font-bold">
                  −10s
                </button>
                <button onClick={() => seekBy(10)} aria-label="Forward 10 seconds" className="p-1.5 hover:text-[#ff9800] transition-colors text-[11px] font-bold">
                  +10s
                </button>

                <span className="text-[11px] md:text-xs tabular-nums text-white/85 select-none">
                  {formatTime(currentTime)} / {formatTime(duration)}
                </span>

                <div className="flex-1" />

                <button
                  onClick={cycleSpeed}
                  aria-label="Playback speed"
                  title={`Speed ${rate}x`}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-bold hover:text-[#ff9800] transition-colors"
                >
                  <Gauge className="w-4 h-4" />
                  {rate}x
                </button>

                <div className="hidden sm:flex items-center gap-1.5 group/vol">
                  <button onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} className="p-1.5 hover:text-[#ff9800] transition-colors">
                    {muted || volume === 0 ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={muted ? 0 : volume}
                    onChange={(event) => changeVolume(Number(event.target.value))}
                    aria-label="Volume"
                    className="w-20 h-1 accent-[#ff9800] cursor-pointer opacity-70 group-hover/vol:opacity-100 transition-opacity"
                  />
                </div>

                <button onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} className="sm:hidden p-1.5">
                  {muted || volume === 0 ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                </button>

                <button onClick={toggleFullscreen} aria-label="Toggle fullscreen" className="p-1.5 hover:text-[#ff9800] transition-colors">
                  {fullscreen || pseudoFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
                </button>
              </div>
            </div>
          </div>

          {/* Keyboard hints */}
          <p className="mt-3 hidden md:block text-[11px] text-white/45 select-none">
            Space play/pause · ← → ±5s · J/L ±10s · ↑ ↓ volume · M mute · F fullscreen · Esc close
          </p>
        </div>
      )}
    </>
  );
}