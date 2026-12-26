"use client";

import React, { useState } from "react";
import { liveThumbnailFallback, liveThumbnailUrl } from "@/lib/live-thumbnails";

/**
 * 16:9 live thumbnail with automatic quality fallback.
 *
 * Requests the sharp 1280x720 `maxresdefault` YouTube frame derived from the
 * video ID, drops to `hqdefault` if the maxres image is missing or blocked,
 * and renders `fallback` (e.g. the channel logo tile) if both fail.
 */
export default function LiveThumbnail({
  videoId,
  thumbnail,
  alt,
  className = "",
  fallback = null,
}: {
  videoId?: string | null;
  thumbnail?: string | null;
  alt: string;
  className?: string;
  /** Rendered when neither the high-quality nor fallback thumbnail loads. */
  fallback?: React.ReactNode;
}) {
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const primary = liveThumbnailUrl(videoId, thumbnail);
  const fallbackSrc = liveThumbnailFallback(videoId, thumbnail);
  const candidates = [primary, fallbackSrc].filter(
    (value, index, list): value is string =>
      Boolean(value) && list.indexOf(value) === index,
  );
  const src = candidates.find((candidate) => !failed[candidate]) ?? null;

  if (!src) return <>{fallback}</>;

  const markFailed = (url: string) => {
    setFailed((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  };

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={src}
      src={src}
      alt={alt}
      width={1280}
      height={720}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => markFailed(src)}
      ref={(node) => {
        if (node && node.complete && node.naturalWidth === 0 && !failed[src]) {
          markFailed(src);
        }
      }}
      className={className}
    />
  );
}
