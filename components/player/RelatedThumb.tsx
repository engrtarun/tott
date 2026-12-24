'use client';

/* eslint-disable @next/next/no-img-element */

import React, { useState } from 'react';
import type { PlayerRelatedMovie } from './types';

/** 0–100 match score shown on cards. */
export function matchPercent(movie: PlayerRelatedMovie): number {
  const raw = Number.isFinite(movie.similarity) ? (movie.similarity as number) : 0;
  return Math.round(Math.min(1, Math.max(0, raw)) * 100);
}

/**
 * Poster thumbnail with a graceful YouTube fallback; plain <img> so any
 * admin-added poster host works without next/image remotePatterns allow-listing.
 */
export function RelatedThumb({
  movie,
  className,
  alt,
}: {
  movie: PlayerRelatedMovie;
  className?: string;
  alt?: string;
}) {
  const fallback = movie.youtubeId
    ? `https://img.youtube.com/vi/${movie.youtubeId}/hqdefault.jpg`
    : '';
  const preferred = movie.poster || fallback;
  const [src, setSrc] = useState(preferred);

  if (!src) {
    return (
      <span
        aria-hidden="true"
        className={`flex items-center justify-center bg-white/[0.04] text-[10px] font-bold uppercase tracking-widest text-white/30 ${className ?? ''}`}
      >
        No poster
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={alt ?? ''}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (fallback && src !== fallback) setSrc(fallback);
      }}
      className={className}
    />
  );
}
