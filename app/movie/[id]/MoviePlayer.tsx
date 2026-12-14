'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Play, Film } from 'lucide-react';

type YTPlayer = {
  destroy: () => void;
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

export default function MoviePlayer({
  youtubeId,
  title,
  trailerId,
}: {
  youtubeId: string;
  title: string;
  trailerId?: string;
}) {
  const [playing, setPlaying] = useState<'movie' | 'trailer' | null>(null);
  const [apiFailed, setApiFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);

  const canPlayMovie = /^[\w-]{11}$/.test(youtubeId);
  const canPlayTrailer = Boolean(trailerId && /^[\w-]{11}$/.test(trailerId));
  const activeVideoId = playing === 'movie' ? youtubeId : playing === 'trailer' ? trailerId ?? '' : '';

  const openPlayer = (mode: 'movie' | 'trailer') => {
    setApiFailed(false);
    setPlaying(mode);
    // Warm the API during the click gesture so unmuted autoplay is allowed.
    void loadYouTubeApi().catch(() => {});
    setTimeout(
      () => document.getElementById('media-section')?.scrollIntoView({ behavior: 'smooth' }),
      100,
    );
  };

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
          },
          events: {
            // Close the overlay as soon as the video ends, so YouTube's end
            // screen with video suggestions is never shown.
            onStateChange: (event) => {
              if (event.data === 0) setPlaying(null);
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
      playerRef.current?.destroy();
      playerRef.current = null;
      container?.replaceChildren();
    };
  }, [playing, activeVideoId]);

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
          className="fixed inset-0 z-[100] bg-black/95 flex flex-col items-center justify-center p-4 md:p-8"
        >
          <button
            onClick={() => setPlaying(null)}
            className="absolute top-6 right-6 text-white hover:text-red-500 font-bold text-xl z-[101]"
            aria-label="Close player"
          >
            ✕ Close
          </button>

          <div className="w-full max-w-5xl aspect-video rounded-xl overflow-hidden shadow-2xl border border-white/10 relative bg-black">
            {apiFailed ? (
              <iframe
                width="100%"
                height="100%"
                src={`https://www.youtube.com/embed/${activeVideoId}?autoplay=1&mute=0&rel=0&iv_load_policy=3&modestbranding=1&playsinline=1`}
                title={playing === 'movie' ? `${title} Full Movie` : `${title} Trailer`}
                frameBorder="0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            ) : (
              <div ref={containerRef} className="w-full h-full" />
            )}
          </div>
        </div>
      )}
    </>
  );
}
