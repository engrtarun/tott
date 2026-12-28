'use client';

import { useEffect } from 'react';

/**
 * Registers the PWA service worker as early as possible.
 *
 * Chrome/Edge only treat the site as installable once a service worker with a
 * fetch handler controls the page, and `beforeinstallprompt` will not fire
 * before that. Registering at hydration (instead of on `load`) means the very
 * first visit can already offer the one-tap install button.
 */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost') return;

    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Registration is best-effort; the site works without it.
    });
  }, []);

  return null;
}
