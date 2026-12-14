'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

type Phase = 'hidden' | 'running' | 'done';

/**
 * Yellow + purple top progress bar. Shows on first page load and on every
 * internal navigation: an anchor click starts it, the new pathname completes
 * it, then it fades out. Pure CSS transitions — deliberately not GSAP so it
 * never waits on the animation bundle.
 */
export default function LoadingBar() {
  const pathname = usePathname();
  const [phase, setPhase] = useState<Phase>('hidden');
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(350);
  const phaseRef = useRef<Phase>('hidden');
  const timers = useRef<number[]>([]);
  const lastPath = useRef<string>('');

  const clearTimers = () => {
    for (const id of timers.current) window.clearTimeout(id);
    timers.current = [];
  };

  const begin = (to: number, ms: number) => {
    clearTimers();
    phaseRef.current = 'running';
    setDuration(ms);
    setPhase('running');
    setProgress(to);
  };

  const finish = () => {
    clearTimers();
    phaseRef.current = 'done';
    setDuration(220);
    setPhase('done');
    setProgress(100);
    timers.current.push(
      window.setTimeout(() => {
        phaseRef.current = 'hidden';
        setPhase('hidden');
        setProgress(0);
      }, 420),
    );
  };

  // First load: run until the window finishes loading.
  useEffect(() => {
    if (document.readyState === 'complete') return;
    // Deferred a tick so the effect body never sets state synchronously.
    const start = window.setTimeout(() => begin(60, 500), 0);
    const onLoad = () => finish();
    window.addEventListener('load', onLoad, { once: true });
    return () => {
      window.clearTimeout(start);
      window.removeEventListener('load', onLoad);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Internal navigation start: intercept anchor clicks (capture phase).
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
      if (anchor.pathname === window.location.pathname) return;
      begin(60, 450);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New page rendered: complete the bar.
  useEffect(() => {
    if (lastPath.current === pathname) {
      lastPath.current = pathname;
      return;
    }
    lastPath.current = pathname;
    if (phaseRef.current !== 'hidden') finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => clearTimers, []);

  if (phase === 'hidden') return null;

  return (
    <div
      aria-hidden="true"
      className="tott-loading-bar"
      style={{
        transform: `scaleX(${progress / 100})`,
        transitionDuration: `${duration}ms`,
        opacity: phase === 'done' ? 0 : 1,
      }}
    />
  );
}
