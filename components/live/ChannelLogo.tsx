"use client";

import React, { useState } from "react";

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter((word) => /^[A-Za-z0-9]/.test(word))
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("");
}

/**
 * Remote channel logo with an initials fallback. Logos are hotlinked from
 * YouTube's CDN so the repo and app bundle stay free of image assets.
 */
export default function ChannelLogo({
  logo,
  name,
  accent = "#121014",
  className = "h-9 w-9 rounded-md ring-1 ring-white/25",
  textClassName = "text-sm",
  alt = "",
}: {
  logo?: string | null;
  name: string;
  accent?: string;
  className?: string;
  textClassName?: string;
  /** Pass a descriptive alt only when the logo is not paired with visible text. */
  alt?: string;
}) {
  // Store the URL that failed, so a recycled tile recovers automatically when
  // its logo prop changes (no effect-driven state reset needed).
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const showLogo = Boolean(logo) && failedLogo !== logo;
  // If a lazy image failed before hydration attached onError, recover on mount.
  const detectEarlyError = (node: HTMLImageElement | null) => {
    if (node && node.complete && node.naturalWidth === 0) {
      setFailedLogo(logo ?? null);
    }
  };
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${className}`}
      style={{ backgroundColor: showLogo ? "#000" : accent }}
      aria-hidden={alt ? undefined : true}
    >
      {showLogo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logo ?? undefined}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailedLogo(logo ?? null)}
          ref={detectEarlyError}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className={`font-black leading-none text-white ${textClassName}`}>
          {initialsOf(name)}
        </span>
      )}
    </span>
  );
}
