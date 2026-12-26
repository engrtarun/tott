"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Maximize,
  Minimize,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  loadYouTubeApi,
  youtubeWatchUrl,
  ytErrorMessage,
} from "@/components/player/youtube";
import type { YTPlayer } from "@/components/player/youtube";
import { clamp } from "@/lib/player-settings";
import type { LiveFeedItem } from "@/lib/live-resolver";
import type { LiveRelatedNewsItem } from "@/lib/live-recommendations";
import LiveRecommendationRail from "./LiveRecommendationRail";
import { useLiveRecommendations } from "./useLiveRecommendations";

export interface LivePlayerProps {
  item: LiveFeedItem;
  channels: LiveFeedItem[];
  onSelect: (item: LiveFeedItem) => void;
  onClose: () => void;
}

/**
 * Arc-style live player. The stream plays through the YouTube IFrame API with
 * `controls: 0` (and pointer-events disabled on the iframe), so viewers get
 * TOTT's own control chrome — never YouTube's iframe UI. The channel's known
 * video ID mounts immediately; a non-forced SWR fetch runs in the background
 * and only swaps the stream if YouTube has rotated the broadcast ID.
 */
export default function LivePlayer({
  item,
  channels,
  onSelect,
  onClose,
}: LivePlayerProps) {
  const [current, setCurrent] = useState<LiveFeedItem>(item);
  const [videoId, setVideoId] = useState<string | null>(item.videoId);
  const [title, setTitle] = useState(item.title);
  const [checkingOffline, setCheckingOffline] = useState(!item.videoId);
  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [muted, setMuted] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem("arc-live-muted") === "1";
    } catch {
      return false;
    }
  });
  const [volume, setVolume] = useState<number>(() => {
    if (typeof window === "undefined") return 100;
    try {
      const saved = Number(window.localStorage.getItem("arc-live-volume"));
      return Number.isFinite(saved) && saved >= 0 && saved <= 100 ? saved : 100;
    } catch {
      return 100;
    }
  });
  const [showControls, setShowControls] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [errorCode, setErrorCode] = useState<number | null>(null);
  const [apiFailed, setApiFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Mixed "More like this" slate: similar news channels + movies, re-ranked on
  // the client with live watch taste + movie history (simplebandit).
  const {
    items: liveRecommendations,
    loading: recommendationsLoading,
    accept: acceptRecommendation,
    reject: rejectRecommendation,
  } = useLiveRecommendations({
    current,
    currentTitle: current.isLive ? title : "",
  });

  const shellRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const currentRef = useRef(item);
  const videoIdRef = useRef<string | null>(item.videoId);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const autoHealedRef = useRef<string | null>(null);
  const autoProbedRef = useRef<string | null>(null);

  const applyVideoId = useCallback((nextId: string | null) => {
    videoIdRef.current = nextId;
    setVideoId(nextId);
  }, []);

  const kickControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      try {
        if (playerRef.current?.getPlayerState() === 1) setShowControls(false);
      } catch {
        // Player already destroyed.
      }
    }, 3200);
  }, []);

  /** Force-refresh this channel's live ID (manual button, retry, or error heal). */
  const refreshStream = useCallback(
    async (manual: boolean) => {
      const channelId = currentRef.current.channelId;
      setRefreshing(true);
      try {
        const res = await fetch(
          `/api/live?channel=${encodeURIComponent(channelId)}&refresh=1`,
          { cache: "no-store" },
        );
        if (!res.ok) {
          if (!videoIdRef.current) setCheckingOffline(false);
          return;
        }
        const data = (await res.json()) as { channel?: LiveFeedItem };
        const fresh = data.channel;
        if (!fresh) {
          if (!videoIdRef.current) setCheckingOffline(false);
          return;
        }
        if (fresh.title) setTitle(fresh.title);
        if (fresh.videoId) {
          setCheckingOffline(false);
          if (fresh.videoId !== videoIdRef.current) {
            applyVideoId(fresh.videoId);
            setErrorCode(null);
            setIsReady(false);
          } else if (manual) {
            // Same ID still failing: rebuild the embed once.
            setErrorCode(null);
            setIsReady(false);
            setReloadNonce((value) => value + 1);
          }
        } else if (!videoIdRef.current) {
          setCheckingOffline(false);
        }
      } catch {
        // Keep the current stream / error state; the user can retry.
        if (!videoIdRef.current) setCheckingOffline(false);
      } finally {
        setRefreshing(false);
      }
    },
    [applyVideoId],
  );

  // Keep refs in sync for callbacks used inside the YouTube event handlers.
  useEffect(() => {
    currentRef.current = current;
  }, [current]);
  useEffect(() => {
    videoIdRef.current = videoId;
  }, [videoId]);
  useEffect(() => {
    volumeRef.current = volume;
    try {
      window.localStorage.setItem("arc-live-volume", String(volume));
    } catch {
      // Storage may be blocked.
    }
  }, [volume]);
  useEffect(() => {
    mutedRef.current = muted;
    try {
      window.localStorage.setItem("arc-live-muted", muted ? "1" : "0");
    } catch {
      // Storage may be blocked.
    }
  }, [muted]);

  // Switching channels (Prev/Next or card select) reuses the same player
  // overlay and swaps the stream in place.
  useEffect(() => {
    if (item.channelId === currentRef.current.channelId) return;
    currentRef.current = item;
    autoHealedRef.current = null;
    autoProbedRef.current = null;
    setCurrent(item);
    applyVideoId(item.videoId);
    setTitle(item.title);
    setCheckingOffline(!item.videoId);
    setErrorCode(null);
    setApiFailed(false);
    setIsReady(false);
    setIsPlaying(false);
    setBuffering(false);
  }, [item, applyVideoId]);

  // Background SWR reconciliation: instant, non-forced, never blocks playback.
  useEffect(() => {
    const channelId = item.channelId;
    const controller = new AbortController();
    let cancelled = false;
    fetch(`/api/live?channel=${encodeURIComponent(channelId)}`, {
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { channel?: LiveFeedItem } | null) => {
        if (cancelled) return;
        const fresh = data?.channel;
        if (!fresh) {
          if (!videoIdRef.current) setCheckingOffline(false);
          return;
        }
        if (fresh.title) setTitle(fresh.title);
        if (fresh.videoId) {
          setCheckingOffline(false);
          if (fresh.videoId !== videoIdRef.current) {
            applyVideoId(fresh.videoId);
            setErrorCode(null);
            setIsReady(false);
          }
        } else if (!videoIdRef.current) {
          // The snapshot has no known stream for this channel yet (common for
          // newly added channels). Probe it once instead of showing "offline"
          // immediately; the forced refresh endpoint resolves the live ID.
          if (autoProbedRef.current !== channelId) {
            autoProbedRef.current = channelId;
            void refreshStream(false);
          } else {
            setCheckingOffline(false);
          }
        }
      })
      .catch(() => {
        if (!cancelled && !videoIdRef.current) setCheckingOffline(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [item.channelId, applyVideoId, refreshStream]);

  // Body scroll lock + auto-hide timer cleanup while the player is open.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, []);

  // Create/destroy the YouTube IFrame API player for the current video ID.
  useEffect(() => {
    const container = containerRef.current;
    if (!videoId || !container) return;
    let cancelled = false;

    const createPlayer = () => {
      if (cancelled || !container || !window.YT?.Player) return;
      try {
        playerRef.current?.destroy();
      } catch {
        // Old player already gone.
      }
      container.replaceChildren();
      const host = document.createElement("div");
      host.style.width = "100%";
      host.style.height = "100%";
      container.appendChild(host);
      try {
        playerRef.current = new window.YT.Player(host, {
          host: "https://www.youtube-nocookie.com",
          videoId,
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
              setErrorCode(null);
              try {
                player.setVolume(volumeRef.current);
                if (mutedRef.current) player.mute();
                else player.unMute();
                player.playVideo();
              } catch {
                // Ignore initial setup failures.
              }
            },
            onStateChange: (event) => {
              if (cancelled || playerRef.current !== event.target) return;
              const state = event.data;
              if (state === 1) {
                setIsPlaying(true);
                setBuffering(false);
                kickControls();
              } else if (state === 2) {
                setIsPlaying(false);
                setBuffering(false);
                setShowControls(true);
              } else if (state === 3) {
                setBuffering(true);
              } else if (state === 0) {
                setIsPlaying(false);
                setBuffering(false);
              }
            },
            onError: (event) => {
              if (cancelled || playerRef.current !== event.target) return;
              setIsPlaying(false);
              setBuffering(false);
              setErrorCode(event.data || -1);
              setShowControls(true);
              if (autoHealedRef.current !== videoId) {
                autoHealedRef.current = videoId;
                void refreshStream(false);
              }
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
        try {
          player.destroy();
        } catch {
          // Ignore destroy failures.
        }
        playerRef.current = null;
      }
      container.replaceChildren();
    };
  }, [videoId, reloadNonce, refreshStream, kickControls]);

  // Track Element Fullscreen state.
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const togglePlay = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    try {
      const state = player.getPlayerState();
      if (state === 1 || state === 3) player.pauseVideo();
      else player.playVideo();
    } catch {
      // Ignore.
    }
    kickControls();
  }, [kickControls]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    try {
      const player = playerRef.current;
      if (next) {
        player?.mute();
      } else {
        let target = volumeRef.current;
        if (target <= 0) {
          target = 100;
          volumeRef.current = target;
          setVolume(target);
        }
        player?.unMute();
        player?.setVolume(target);
      }
    } catch {
      // Ignore.
    }
    kickControls();
  }, [kickControls]);

  const applyVolume = useCallback(
    (value: number) => {
      const next = clamp(Math.round(value), 0, 100);
      volumeRef.current = next;
      setVolume(next);
      try {
        if (next === 0) {
          if (!mutedRef.current) {
            mutedRef.current = true;
            setMuted(true);
          }
          playerRef.current?.mute();
        } else {
          if (mutedRef.current) {
            mutedRef.current = false;
            setMuted(false);
            playerRef.current?.unMute();
          }
          playerRef.current?.setVolume(next);
        }
      } catch {
        // Ignore.
      }
      kickControls();
    },
    [kickControls],
  );

  const toggleFullscreen = useCallback(() => {
    if (pseudoFullscreen) {
      setPseudoFullscreen(false);
      return;
    }
    const shell = shellRef.current;
    if (!shell) return;
    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else if (shell.requestFullscreen) {
        void shell.requestFullscreen();
      } else {
        setPseudoFullscreen(true);
      }
    } catch {
      setPseudoFullscreen((value) => !value);
    }
  }, [pseudoFullscreen]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === " " || event.key === "k") {
        event.preventDefault();
        togglePlay();
      } else if (event.key === "m") {
        toggleMute();
      } else if (event.key === "f") {
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, togglePlay, toggleMute, toggleFullscreen]);

  const openRecommendedNews = useCallback(
    (item: LiveRelatedNewsItem) => {
      acceptRecommendation(item.key);
      const feed = item.feedItem;
      onSelect({
        id: item.id,
        name: item.name,
        handle: item.handle,
        channelId: item.channelId,
        region: item.region,
        category: item.category,
        accent: item.accent,
        videoId: feed?.videoId ?? null,
        title: feed?.title ?? `${item.name} Live`,
        thumbnail: feed?.thumbnail ?? null,
        isLive: feed?.isLive ?? false,
        resolvedAt: feed?.resolvedAt ?? null,
        embedUrl: feed?.embedUrl ?? null,
      });
    },
    [acceptRecommendation, onSelect],
  );

  const index = useMemo(
    () => channels.findIndex((channel) => channel.channelId === current.channelId),
    [channels, current.channelId],
  );
  const prev = index > 0 ? channels[index - 1] : null;
  const next =
    index >= 0 && index < channels.length - 1 ? channels[index + 1] : null;

  const initials = current.name
    .split(/\s+/)
    .filter((word) => /^[A-Za-z0-9]/.test(word))
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("");

  const showLoading =
    Boolean(videoId) && !apiFailed && errorCode === null && (!isReady || (buffering && !isPlaying));
  const showOffline = !videoId && !checkingOffline;
  const showChecking = !videoId && checkingOffline;
  const isFullscreen = fullscreen || pseudoFullscreen;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${current.name} live stream`}
      className="fixed inset-0 z-[100] overflow-y-auto bg-black/95 backdrop-blur-md"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="flex min-h-full w-full flex-col items-center justify-center p-2 md:p-6"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          ref={shellRef}
          data-aspect="fit"
        className={`player-shell group relative aspect-video w-full max-w-6xl overflow-hidden rounded-xl border border-white/10 bg-black shadow-2xl ${
          pseudoFullscreen ? "player-pseudo-fullscreen" : ""
        }`}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse") kickControls();
        }}
        onPointerDown={kickControls}
      >
        {/* Stage: YouTube IFrame API embed with YouTube's own controls disabled.
            The iframe UI is never rendered directly — all controls are ours. */}
        <div
          className="player-stage"
          onClick={kickControls}
          onDoubleClick={toggleFullscreen}
        >
          {videoId ? (
            <div
              ref={containerRef}
              className="h-full w-full [&_iframe]:pointer-events-none [&_iframe]:h-full [&_iframe]:w-full"
            />
          ) : null}
        </div>

        {/* Soft vignette so our chrome stays readable over any feed. */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-24 bg-gradient-to-b from-black/70 via-black/25 to-transparent transition-opacity duration-200 ${
            showControls ? "opacity-100" : "opacity-0"
          }`}
        />
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-32 bg-gradient-to-t from-black/80 via-black/30 to-transparent transition-opacity duration-200 ${
            showControls ? "opacity-100" : "opacity-0"
          }`}
        />

        {/* Arc-style top bar. */}
        <div
          inert={!showControls}
          aria-hidden={!showControls}
          className={`pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center gap-1.5 bg-gradient-to-b from-black/75 via-black/25 to-transparent px-2 pb-8 pt-1.5 transition-opacity duration-200 sm:px-3 sm:pb-10 sm:pt-2 ${
            showControls ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Close live player"
            title="Close player"
            className="pointer-events-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:h-9 sm:w-9"
          >
            <X className="h-[22px] w-[22px]" />
          </button>
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[10px] font-black text-white ring-1 ring-white/25"
            style={{ backgroundColor: current.accent }}
            aria-hidden="true"
          >
            {initials}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[13px] font-semibold text-white sm:text-sm">
              {current.name}
            </span>
            <span className="hidden shrink-0 items-center gap-1 rounded-full bg-red-600/20 px-2 py-0.5 text-[9px] font-extrabold tracking-wide text-red-400 ring-1 ring-red-500/30 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
              ON AIR
            </span>
          </span>
          <h3 className="pointer-events-none absolute left-1/2 top-1/2 hidden max-w-[40%] -translate-x-1/2 -translate-y-1/2 truncate text-center text-[13px] font-medium text-white/70 md:block">
            {title}
          </h3>
          <div className="ml-auto flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                void refreshStream(true);
              }}
              disabled={refreshing}
              aria-label="Refresh stream"
              title="Resolve latest live stream"
              className="pointer-events-auto inline-flex h-8 w-8 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-60 sm:h-9 sm:w-9"
            >
              <RefreshCw
                className={`h-[18px] w-[18px] ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? "Unmute" : "Mute"}
              title={muted ? "Unmute (m)" : "Mute (m)"}
              className="pointer-events-auto inline-flex h-8 w-8 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:h-9 sm:w-9"
            >
              {muted ? (
                <VolumeX className="h-[19px] w-[19px]" />
              ) : (
                <Volume2 className="h-[19px] w-[19px]" />
              )}
            </button>
            {videoId && (
              <a
                href={youtubeWatchUrl(videoId)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open on YouTube"
                title="Open on YouTube"
                className="pointer-events-auto inline-flex h-8 w-8 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:h-9 sm:w-9"
              >
                <ExternalLink className="h-[18px] w-[18px]" />
              </a>
            )}
          </div>
        </div>

        {/* Center play button (covers blocked autoplay / paused streams). */}
        {isReady &&
        !isPlaying &&
        !buffering &&
        !showLoading &&
        !showOffline &&
        !showChecking &&
        errorCode === null &&
        !apiFailed ? (
          <button
            type="button"
            onClick={togglePlay}
            aria-label={`Play ${current.name}`}
            className="absolute left-1/2 top-1/2 z-20 inline-flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/65 text-white ring-1 ring-white/35 backdrop-blur-sm transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 sm:h-[72px] sm:w-[72px]"
          >
            <Play className="ml-1 h-8 w-8 fill-current" />
          </button>
        ) : null}

        {/* Buffering spinner while already playing. */}
        {isReady && buffering && isPlaying && errorCode === null ? (
          <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
            <span
              aria-label="Buffering"
              className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-white/90 motion-reduce:animate-none"
            />
          </div>
        ) : null}

        {/* Loading / offline / error overlays. */}
        {showLoading || showChecking ? (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/85 text-center">
            <span
              aria-hidden="true"
              className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-[#ff9800] motion-reduce:animate-none"
            />
            <p className="text-sm font-medium text-white/75">
              Connecting to {current.name} live…
            </p>
          </div>
        ) : null}

        {showOffline ? (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black px-4 text-center">
            <Radio className="h-10 w-10 text-white/40" />
            <p className="text-sm text-white/75">
              This channel is not broadcasting right now.
            </p>
            <button
              type="button"
              onClick={() => {
                setCheckingOffline(true);
                void refreshStream(true);
              }}
              disabled={refreshing}
              className="rounded-lg bg-[#ff9800] px-4 py-2 text-sm font-bold text-black transition-colors hover:bg-[#ffb13b] disabled:opacity-60"
            >
              {refreshing ? "Checking…" : "Check again"}
            </button>
          </div>
        ) : null}

        {apiFailed ? (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/92 px-4 text-center">
            <Radio className="h-10 w-10 text-red-400" />
            <p className="max-w-md text-sm text-white/80">
              The custom player could not load right now.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setApiFailed(false);
                  setReloadNonce((value) => value + 1);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#ff9800] px-4 py-2 text-sm font-bold text-black transition-colors hover:bg-[#ffb13b]"
              >
                <RefreshCw className="h-4 w-4" />
                Try again
              </button>
              {videoId && (
                <a
                  href={youtubeWatchUrl(videoId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10"
                >
                  YouTube <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>
        ) : null}

        {errorCode !== null && !apiFailed ? (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/92 px-4 text-center">
            <Radio className="h-10 w-10 text-red-400" />
            <p className="max-w-md text-sm text-white/80">{ytErrorMessage(errorCode)}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  void refreshStream(true);
                }}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#ff9800] px-4 py-2 text-sm font-bold text-black transition-colors hover:bg-[#ffb13b] disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
                />
                {refreshing ? "Refreshing…" : "Refresh stream"}
              </button>
              {videoId && (
                <a
                  href={youtubeWatchUrl(videoId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10"
                >
                  YouTube <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>
        ) : null}

        {/* Arc-style bottom bar: volume + centered transport capsule + fullscreen. */}
        <div
          inert={!showControls}
          aria-hidden={!showControls}
          className={`pointer-events-none absolute inset-x-0 bottom-0 z-30 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 via-black/30 to-transparent px-2 pb-2 pt-10 transition-opacity duration-200 sm:px-3 sm:pb-3 sm:pt-12 ${
            showControls ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          <div className="pointer-events-auto flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? "Unmute" : "Mute"}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-[19px] w-[19px]" />
              ) : (
                <Volume2 className="h-[19px] w-[19px]" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={muted ? 0 : volume}
              onChange={(event) => applyVolume(Number(event.target.value))}
              aria-label="Volume"
              className="hidden h-1 w-16 cursor-pointer accent-white sm:block md:w-24"
            />
          </div>

          <div className="pointer-events-auto flex shrink-0 items-center gap-0 rounded-full border border-white/[0.06] bg-[#18191c]/90 p-0.5 shadow-[0_10px_30px_rgba(0,0,0,0.55)] backdrop-blur-md sm:gap-1 sm:p-1">
            <button
              type="button"
              onClick={() => prev && onSelect(prev)}
              disabled={!prev}
              aria-label="Previous live channel"
              title="Previous channel"
              className="inline-flex h-9 w-10 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30 sm:h-11 sm:w-14"
            >
              <ChevronLeft className="h-5 w-5 sm:h-6 sm:w-6" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              disabled={!isReady || errorCode !== null || !videoId}
              aria-label={isPlaying ? "Pause live stream" : "Play live stream"}
              title={isPlaying ? "Pause (k)" : "Play (k)"}
              className="inline-flex h-9 w-11 items-center justify-center rounded-full text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-50 sm:h-11 sm:w-16"
            >
              {isPlaying ? (
                <Pause className="h-5 w-5 fill-current sm:h-6 sm:w-6" />
              ) : (
                <Play className="h-5 w-5 translate-x-[1px] fill-current sm:h-6 sm:w-6" />
              )}
            </button>
            <button
              type="button"
              onClick={() => next && onSelect(next)}
              disabled={!next}
              aria-label="Next live channel"
              title="Next channel"
              className="inline-flex h-9 w-10 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30 sm:h-11 sm:w-14"
            >
              <ChevronRight className="h-5 w-5 sm:h-6 sm:w-6" />
            </button>
          </div>

          <div className="pointer-events-auto flex items-center gap-1">
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              title={isFullscreen ? "Exit fullscreen (f)" : "Fullscreen (f)"}
              aria-pressed={isFullscreen}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${
                isFullscreen ? "text-[#ff9800]" : "text-white/90 hover:text-white"
              }`}
            >
              {isFullscreen ? (
                <Minimize className="h-[19px] w-[19px]" />
              ) : (
                <Maximize className="h-[19px] w-[19px]" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Channel meta strip under the shell (hidden in fullscreen). */}
      <div className="mt-3 flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-1 text-[11px] text-white/60 sm:text-xs">
        <div className="min-w-0">
          <span className="font-semibold text-white/85">{current.name}</span>
          <span className="mx-1.5 text-white/30">·</span>
          <span>{current.region} · Hindi</span>
          <span className="mx-1.5 hidden text-white/30 sm:inline">·</span>
          <span className="hidden sm:inline">Space play/pause · M mute · F fullscreen</span>
        </div>
        <div className="flex items-center gap-2">
          {prev && (
            <button
              type="button"
              onClick={() => onSelect(prev)}
              className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20"
            >
              ← {prev.name}
            </button>
          )}
          {next && (
            <button
              type="button"
              onClick={() => onSelect(next)}
              className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20"
            >
              {next.name} →
            </button>
          )}
        </div>
      </div>

      <LiveRecommendationRail
        items={liveRecommendations}
        loading={recommendationsLoading}
        onSelectNews={openRecommendedNews}
        onAccept={(recommendation) => acceptRecommendation(recommendation.key)}
        onReject={(recommendation) => rejectRecommendation(recommendation.key)}
      />
      </div>
    </div>
  );
}
