'use client';

import React, { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { Download } from 'lucide-react';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

type InstallWindow = Window & {
  __tottInstallPrompt?: BeforeInstallPromptEvent | null;
};

function getPrompt(): BeforeInstallPromptEvent | null {
  if (typeof window === 'undefined') return null;
  return (window as InstallWindow).__tottInstallPrompt ?? null;
}

/**
 * Subscribes to the install-prompt state captured by the head script in
 * `app/layout.tsx`. The event itself can fire before React hydrates, so the
 * button reads the value from `window` instead of only listening for it.
 */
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
 * no extra step. If the browser never offered a prompt (iOS Safari and Firefox
 * have no install API at all), the button reports that in a single line instead
 * of opening an instruction sheet.
 */
export default function InstallButton() {
  const promptReady = useInstallPrompt();
  const [installed, setInstalled] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const busy = useRef(false);

  if (installed) return null;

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
        setInstalled(true);
        setNote(null);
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
