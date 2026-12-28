'use client';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Download } from 'lucide-react';
import {
  getInstalledSnapshot,
  getServerInstalledSnapshot,
  markInstalled,
  subscribeInstalled,
} from '@/lib/pwa-install';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

type InstallWindow = Window & {
  __tottInstallPrompt?: BeforeInstallPromptEvent | null;
};

type NavigatorWithRelatedApps = Navigator & {
  getInstalledRelatedApps?: () => Promise<Array<{ platform: string; id?: string; url?: string }>>;
};

const STANDALONE_QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: fullscreen)',
  '(display-mode: minimal-ui)',
];

function getPrompt(): BeforeInstallPromptEvent | null {
  if (typeof window === 'undefined') return null;
  return (window as InstallWindow).__tottInstallPrompt ?? null;
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  if (STANDALONE_QUERIES.some((query) => window.matchMedia(query).matches)) return true;
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Reads the install prompt captured by the head script in `app/layout.tsx`. */
function useInstallPrompt() {
  const subscribe = useCallback((onChange: () => void) => {
    window.addEventListener('tott-install-ready', onChange);
    window.addEventListener('appinstalled', onChange);
    return () => {
      window.removeEventListener('tott-install-ready', onChange);
      window.removeEventListener('appinstalled', onChange);
    };
  }, []);

  return useSyncExternalStore(subscribe, () => Boolean(getPrompt()), () => false);
}

/**
 * One-tap install button.
 *
 * A click goes straight to the browser's native install dialog — no help text,
 * no extra step. Once the app is installed the button disappears for good,
 * because the flag lives in IndexedDB: people often keep browsing the site in a
 * normal tab after installing, where `beforeinstallprompt` never fires again
 * and a stateless check would keep advertising the app forever.
 */
export default function InstallButton() {
  const promptReady = useInstallPrompt();
  const storedInstalled = useSyncExternalStore(
    subscribeInstalled,
    getInstalledSnapshot,
    getServerInstalledSnapshot,
  );
  const [note, setNote] = useState<string | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    // Launched from the home-screen shortcut, or already running standalone:
    // record it so the button never comes back in a browser tab either.
    const params = new URLSearchParams(window.location.search);
    if (isStandalone() || params.get('source') === 'pwa') {
      void markInstalled();
    }

    if (params.get('source') === 'pwa') {
      params.delete('source');
      const query = params.toString();
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
      );
    }

    const onInstalled = () => void markInstalled();
    window.addEventListener('appinstalled', onInstalled);

    // Chrome can tell us the app is already installed for this origin, which
    // catches devices that installed before the IndexedDB flag existed (exactly
    // the "I installed it but the button is still there" case).
    const maybeInstalledApps = (navigator as NavigatorWithRelatedApps).getInstalledRelatedApps;
    if (typeof maybeInstalledApps === 'function') {
      void maybeInstalledApps
        .call(navigator)
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) void markInstalled();
        })
        .catch(() => {
          // Not supported / blocked: the other signals still cover us.
        });
    }

    return () => window.removeEventListener('appinstalled', onInstalled);
  }, []);

  if (storedInstalled) return null;

  const handleClick = async () => {
    if (busy.current) return;
    const event = getPrompt();

    if (!event) {
      setNote('This browser cannot install apps — use Chrome or Edge.');
      return;
    }

    busy.current = true;
    (window as InstallWindow).__tottInstallPrompt = null;
    try {
      await event.prompt();
      const choice = await event.userChoice;
      if (choice.outcome === 'accepted') {
        setNote(null);
        await markInstalled();
      } else {
        setNote(null);
      }
    } catch {
      setNote('Install dialog blocked — reload once and tap again.');
    } finally {
      busy.current = false;
    }
  };

  return (
    <div className="relative flex items-center h-full">
      <button
        onClick={handleClick}
        aria-label="Install TOTT app"
        title="Install TOTT app"
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide transition-colors ${
          promptReady
            ? 'border-[#a855f7]/70 text-[#c084fc] bg-[#a855f7]/10 hover:bg-[#a855f7]/25 hover:text-white'
            : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-[#ff9800] hover:border-[#ff9800]/60'
        }`}
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Install</span>
      </button>

      {note && (
        <p
          role="status"
          className="absolute top-full right-0 mt-2 w-56 rounded-lg border border-[var(--border-color)] bg-[#18151b] px-3 py-2 text-[11px] leading-relaxed text-[var(--text-muted)] shadow-xl z-50"
        >
          {note}
        </p>
      )}
    </div>
  );
}
