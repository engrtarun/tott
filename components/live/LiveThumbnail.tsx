"use client";

import React, { useEffect, useRef } from "react";
import { liveThumbnailFallback, liveThumbnailUrl, isUsableLiveThumbnailSize } from "@/lib/live-thumbnails";

/**
 * 16:9 live thumbnail with automatic quality fallback.
 *
 * Requests the sharp 1280x720 `maxresdefault` YouTube frame derived from the
 * video ID, drops to `hqdefault` if the maxres image is missing or blocked,
 * and renders `fallback` (e.g. the channel logo tile) if both fail. Tiny
 * 120x90 YouTube placeholder images are rejected as failures so they never
 * appear on cards.
 */
export default function LiveThumbnail({
  videoId,
  thumbnail,
  alt,
  className = "",
  fallback = null,
  onUnavailable,
}: {
  videoId?: string | null;
  thumbnail?: string | null;
  alt: string;
  className?: string;
  /** Rendered when neither the high-quality nor fallback thumbnail loads. */
  fallback?: React.ReactNode;
  /** Called once when every thumbnail candidate fails or is a placeholder. */
  onUnavailable?: () => void;
}) {
  const [failed, setFailed] = React.useState<Record<string, boolean>>({});
  const onUnavailableRef = useRef(onUnavailable);
  useEffect(() => {
    onUnavailableRef.current = onUnavailable;
  }, [onUnavailable]);
  const primary = liveThumbnailUrl(videoId, thumbnail);
  const fallbackSrc = liveThumbnailFallback(videoId, thumbnail);
  const candidates = [primary, fallbackSrc].filter(
    (value, index, list): value is string =>
      Boolean(value) && list.indexOf(value) === index,
  );
  const src = candidates.find((candidate) => !failed[candidate]) ?? null;

  const markFailed = (url: string) => {
    setFailed((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  };

  useEffect(() => {
    if (!src) onUnavailableRef.current?.();
  }, [src]);

  if (!src) return <>{fallback}</>;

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
      onLoad={(event) => {
        const node = event.currentTarget;
        if (!isUsableLiveThumbnailSize(node.naturalWidth, node.naturalHeight)) {
          markFailed(src);
        }
      }}
      onError={() => markFailed(src)}
      ref={(node) => {
        if (
          node &&
          node.complete &&
          !isUsableLiveThumbnailSize(node.naturalWidth, node.naturalHeight) &&
          !failed[src]
        ) {
          markFailed(src);
        }
      }}
      className={className}
    />
  );
}
