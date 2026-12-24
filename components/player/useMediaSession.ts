'use client';

import { useEffect, useRef } from 'react';

export interface MediaSessionActions {
  onPlay: () => void;
  onPause: () => void;
  /** OS "Stop" media key: halt playback without closing the player. */
  onStop?: () => void;
  onSeekTo: (seconds: number) => void;
  onSeekBy: (delta: number) => void;
  onNext: () => void;
  onPrev: () => void;
}

/**
 * Wires the browser Media Session API so OS media keys / lock-screen controls
 * get title, artwork and play/pause/seek metadata for the embedded player.
 * All calls are best-effort; unsupported browsers simply no-op.
 */
export function useMediaSession({
  title,
  poster,
  duration,
  currentTime,
  rate,
  actions,
}: {
  title: string;
  poster?: string;
  duration: number;
  currentTime: number;
  rate: number;
  actions: MediaSessionActions;
}) {
  const actionsRef = useRef(actions);

  useEffect(() => {
    actionsRef.current = actions;
  });

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      const artwork = poster
        ? [
            { src: poster, sizes: '512x512', type: 'image/jpeg' },
            { src: poster, sizes: '256x256', type: 'image/jpeg' },
          ]
        : [];
      const metadata =
        typeof MediaMetadata !== 'undefined'
          ? new MediaMetadata({ title, artist: 'ToTT', album: 'ToTT Player', artwork })
          : null;
      if (metadata) navigator.mediaSession.metadata = metadata;
    } catch {
      // Metadata is decorative; ignore failures.
    }
    return () => {
      try {
        navigator.mediaSession.metadata = null;
      } catch {
        // no-op
      }
    };
  }, [title, poster]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    const setHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Some actions are not recognised by every browser.
      }
    };

    setHandler('play', () => actionsRef.current.onPlay());
    setHandler('pause', () => actionsRef.current.onPause());
    setHandler('stop', () => {
      if (actionsRef.current.onStop) actionsRef.current.onStop();
      else actionsRef.current.onPause();
    });
    setHandler('seekbackward', (details) => {
      actionsRef.current.onSeekBy(-(details.seekOffset ?? 10));
    });
    setHandler('seekforward', (details) => {
      actionsRef.current.onSeekBy(details.seekOffset ?? 10);
    });
    setHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') actionsRef.current.onSeekTo(details.seekTime);
    });
    setHandler('nexttrack', () => actionsRef.current.onNext());
    setHandler('previoustrack', () => actionsRef.current.onPrev());

    const registered: MediaSessionAction[] = [
      'play',
      'pause',
      'stop',
      'seekbackward',
      'seekforward',
      'seekto',
      'nexttrack',
      'previoustrack',
    ];
    return () => {
      for (const action of registered) setHandler(action, null);
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (!(duration > 0) || !Number.isFinite(currentTime) || currentTime < 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: rate > 0 ? rate : 1,
        position: Math.min(currentTime, duration),
      });
    } catch {
      // Position state is optional.
    }
  }, [duration, currentTime, rate]);
}
