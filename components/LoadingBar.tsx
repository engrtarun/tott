'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

type Phase = 'idle' | 'loading' | 'finishing';

/** Progress the bar may reach on its own before the page actually changes. */
const TRICKLE_CEILING = 92;
/** A bar that appears and vanishes in one frame looks like a glitch. */
const MIN_VISIBLE_MS = 320;
/** Safety net: a navigation that never resolves must not leave the bar stuck. */
const HARD_CAP_MS = 15000;
const TICK_MS = 220;

/**
 * Yellow + purple top progress bar.
 *
 * Starts at 8% on any internal navigation and *trickles* towards 92% while the
 * page loads, then snaps to 100% and fades out when the new route renders.
 * Without the trickle the bar sat at a fixed 60% for the whole navigation and
 * read as frozen; a hard cap guarantees it always clears.
 */
export default function LoadingBar() {
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);
  const [fading, setFading] = useState(false);
  const [jumping, setJumping] = useState(false);

  const phase = useRef<Phase>('idle');
  const value = useRef(0);
  const startedAt = useRef(0);
  const timers = useRef<number[]>([]);
  const interval = useRef<number | null>(null);
  const lastPath = useRef(pathname);

  const clearTimers = useCallback(() => {
    for (const id of timers.current) window.clearTimeout(id);
    timers.current = [];
    if (interval.current !== null) {
      window.clearInterval(interval.current);
      interval.current = null;
    }
  }, []);

  const later = useCallback((ms: number, fn: () => void) => {
    const id = window.setTimeout(fn, ms);
    timers.current.push(id);
  }, []);

  const begin = useCallback(() => {
    clearTimers();
    phase.current = 'loading';
    value.current = 8;
    startedAt.current = Date.now();
    setFading(false);
    setVisible(true);
    // Jump straight to 8%: without this the bar animates *down* from wherever
    // the previous run left it, which reads as the bar shrinking or jittering
    // at the start of every navigation.
    setJumping(true);
    setProgress(8);
    window.requestAnimationFrame(() => setJumping(false));

    // Trickle: small, frequent steps that slow down as they approach the
    // ceiling, so the bar keeps moving while the page is still loading.
    interval.current = window.setInterval(() => {
      if (phase.current !== 'loading') return;
      const gap = TRICKLE_CEILING - value.current;
      value.current = Math.min(TRICKLE_CEILING, value.current + Math.max(0.9, gap * 0.09));
      setProgress(value.current);
    }, TICK_MS);

    later(HARD_CAP_MS, () => {
      if (phase.current !== 'loading') return;
      clearTimers();
      phase.current = 'finishing';
      setProgress(100);
      later(400, () => {
        setVisible(false);
        setFading(false);
        setProgress(0);
        value.current = 0;
        phase.current = 'idle';
      });
    });
  }, [clearTimers, later]);

  const finish = useCallback(() => {
    if (phase.current === 'idle') return;
    clearTimers();
    phase.current = 'finishing';

    const wait = Math.max(0, MIN_VISIBLE_MS - (Date.now() - startedAt.current));
    later(wait, () => {
      value.current = 100;
      setProgress(100);
      later(170, () => setFading(true));
      later(430, () => {
        setVisible(false);
        setFading(false);
        setProgress(0);
        value.current = 0;
        phase.current = 'idle';
      });
    });
  }, [clearTimers, later]);

  // First paint: run until the document is fully loaded.
  useEffect(() => {
    if (document.readyState === 'complete') return;
    const start = window.setTimeout(begin, 0);
    const onLoad = () => finish();
    window.addEventListener('load', onLoad, { once: true });
    return () => {
      window.clearTimeout(start);
      window.removeEventListener('load', onLoad);
    };
  }, [begin, finish]);

  // Internal navigation start: intercept anchor clicks (capture phase) so the
  // bar begins in the same frame as the tap, not after the route resolves.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as HTMLElement | null)?.closest?.('a');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || !href.startsWith('/') || href.startsWith('//')) return;
      if (anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      if (anchor.origin !== window.location.origin) return;
      const next = new URL(anchor.href);
      // Same page + same query, or a pure in-page hash jump: nothing to load.
      if (next.pathname === window.location.pathname && next.search === window.location.search) return;
      begin();
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [begin]);

  // Back / forward: the route changes without a click to hook into.
  useEffect(() => {
    const onPop = () => begin();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [begin]);

  // Route rendered: complete the bar.
  useEffect(() => {
    if (lastPath.current === pathname) {
      lastPath.current = pathname;
      return;
    }
    lastPath.current = pathname;
    finish();
  }, [pathname, finish]);

  useEffect(() => clearTimers, [clearTimers]);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className="tott-loading-bar"
      style={{
        transform: `scaleX(${progress / 100})`,
        // Trickle steps are small and frequent; a shorter transition keeps the
        // bar moving smoothly instead of easing behind every tick.
        transitionDuration: jumping ? '0ms' : progress >= 100 ? '200ms' : '260ms',
        opacity: fading ? 0 : 1,
      }}
    />
  );
}
