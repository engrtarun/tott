'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

/**
 * Custom "Install app" button. Chrome/Edge fire beforeinstallprompt once the
 * manifest criteria pass; we capture it and open the native dialog on click.
 * iOS Safari never fires the event, so it shows manual Share → Add to Home
 * Screen instructions instead. Hidden entirely once the app is installed.
 */
export default function InstallButton() {
  const deferred = useRef<BeforeInstallPromptEvent | null>(null);
  const [available, setAvailable] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [manualHint, setManualHint] = useState<string | null>(null);

  useEffect(() => {
    // Any deferred setState from this effect must be cancelled on unmount.
    let deferredSetState: number | null = null;

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone) {
      // Deferred: state must not be set synchronously inside the effect body.
      deferredSetState = window.setTimeout(() => setInstalled(true), 0);
      return () => {
        if (deferredSetState !== null) window.clearTimeout(deferredSetState);
      };
    }

    const isIOS =
      /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (isIOS) {
      deferredSetState = window.setTimeout(
        () => setManualHint('Safari me site kholo → Share button → "Add to Home Screen"'),
        0,
      );
    }

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      deferred.current = event as BeforeInstallPromptEvent;
      setAvailable(true);
    };
    const onInstalled = () => {
      setInstalled(true);
      setAvailable(false);
      deferred.current = null;
      setShowHelp(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      if (deferredSetState !== null) window.clearTimeout(deferredSetState);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (installed) return null;

  const handleClick = async () => {
    if (deferred.current) {
      const event = deferred.current;
      deferred.current = null;
      setAvailable(false);
      try {
        await event.prompt();
        await event.userChoice;
      } catch {
        // Prompt already consumed — fall back to instructions next time.
      }
      return;
    }
    if (!manualHint) {
      setManualHint('Browser menu (⋮) → "Install app" / "Install TOTT"');
    }
    setShowHelp((value) => !value);
  };

  return (
    <div className="relative flex items-center h-full">
      <button
        onClick={handleClick}
        aria-label={available ? 'Install TOTT app' : 'How to install TOTT app'}
        title={available ? 'Install TOTT app' : 'Install TOTT app'}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide transition-colors ${
          available
            ? 'border-[#a855f7]/70 text-[#c084fc] bg-[#a855f7]/10 hover:bg-[#a855f7]/25 hover:text-white'
            : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-[#ff9800] hover:border-[#ff9800]/60'
        }`}
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Install</span>
      </button>

      {showHelp && manualHint && (
        <div className="absolute top-full right-0 mt-2 w-64 rounded-lg border border-[var(--border-color)] bg-[#18151b] p-3 text-xs text-[var(--foreground)] shadow-2xl z-50">
          <div className="flex items-start justify-between gap-2">
            <p className="leading-relaxed">{manualHint}</p>
            <button
              onClick={() => setShowHelp(false)}
              aria-label="Close install help"
              className="text-[var(--text-muted)] hover:text-white flex-none"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
