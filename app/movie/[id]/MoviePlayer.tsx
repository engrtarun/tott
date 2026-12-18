'use client';

import React, { useCallback, useRef, useState } from 'react';
import { Film, Play } from 'lucide-react';
import ArcPlayer from '@/components/player/ArcPlayer';
import { loadYouTubeApi } from '@/components/player/youtube';

const YT_ID_PATTERN = /^[\w-]{11}$/;

function isValidYouTubeId(value: string | undefined | null): value is string {
  return typeof value === 'string' && YT_ID_PATTERN.test(value);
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
  const [session, setSession] = useState<{ key: number; mode: 'movie' | 'trailer' } | null>(
    null,
  );
  const sessionCounterRef = useRef(0);

  const canPlayMovie = isValidYouTubeId(youtubeId);
  const canPlayTrailer = isValidYouTubeId(trailerId);

  const openPlayer = useCallback((mode: 'movie' | 'trailer') => {
    sessionCounterRef.current += 1;
    setSession({ key: sessionCounterRef.current, mode });
    // Warm the API during the click gesture so unmuted autoplay is allowed.
    void loadYouTubeApi().catch(() => {});
    window.setTimeout(() => {
      document.getElementById('media-section')?.scrollIntoView({ behavior: 'smooth' });
    }, 100);
  }, []);

  const closePlayer = useCallback(() => {
    setSession(null);
  }, []);

  return (
    <>
      {/* Action Buttons */}
      <div className="mb-8 flex flex-wrap gap-4">
        <button
          type="button"
          onClick={() => openPlayer('movie')}
          disabled={!canPlayMovie}
          title={canPlayMovie ? undefined : 'No playable YouTube link for this movie yet'}
          className="inline-flex items-center gap-2 rounded bg-[#ff9800] px-6 py-2.5 font-bold text-black transition-colors hover:bg-[#e68a00] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Play className="h-5 w-5 fill-black" /> Watch Online
        </button>
        {canPlayTrailer ? (
          <button
            type="button"
            onClick={() => openPlayer('trailer')}
            className="inline-flex items-center gap-2 rounded border border-[#3e3546] bg-[#2a2431] px-6 py-2.5 font-bold text-[#f7f7f8] transition-colors hover:bg-[#3e3546]"
          >
            <Film className="h-5 w-5" /> Trailer
          </button>
        ) : null}
      </div>

      {session ? (
        <ArcPlayer
          key={session.key}
          youtubeId={youtubeId}
          title={title}
          trailerId={trailerId}
          watchId={watchId}
          poster={poster}
          tags={tags}
          initialMode={session.mode}
          onClose={closePlayer}
        />
      ) : null}
    </>
  );
}
