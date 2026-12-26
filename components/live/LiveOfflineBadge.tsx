"use client";

import React, { useEffect, useRef } from "react";
import { gsap, prefersReducedMotion } from "@/lib/gsap";

/**
 * Animated OFFLINE badge for channels with no active broadcast.
 *
 * Uses GSAP for a subtle pulsing dot + sweeping sheen instead of the old
 * static RECONNECT pill. Reduced-motion users get a calm static badge.
 */
export default function LiveOfflineBadge() {
  const rootRef = useRef<HTMLSpanElement>(null);
  const dotRef = useRef<HTMLSpanElement>(null);
  const sheenRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    const root = rootRef.current;
    if (!root) return;
    const ctx = gsap.context(() => {
      if (dotRef.current) {
        gsap.to(dotRef.current, {
          scale: 1.45,
          opacity: 0.5,
          duration: 0.9,
          repeat: -1,
          yoyo: true,
          ease: "sine.inOut",
        });
      }
      if (sheenRef.current) {
        gsap.fromTo(
          sheenRef.current,
          { xPercent: -180 },
          {
            xPercent: 320,
            duration: 1.9,
            repeat: -1,
            repeatDelay: 0.55,
            ease: "power1.inOut",
          },
        );
      }
    }, root);
    return () => ctx.revert();
  }, []);

  return (
    <span
      ref={rootRef}
      data-live-offline-badge
      aria-label="Offline"
      className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1.5 overflow-hidden rounded-full bg-black/80 px-2.5 py-1 text-[9px] font-extrabold tracking-wide text-amber-100 ring-1 ring-amber-300/35 backdrop-blur-md sm:text-[10px]"
    >
      <span
        ref={dotRef}
        aria-hidden="true"
        className="inline-flex h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.85)]"
      />
      <span className="relative z-10">OFFLINE</span>
      <span
        ref={sheenRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/25 to-transparent"
      />
    </span>
  );
}
