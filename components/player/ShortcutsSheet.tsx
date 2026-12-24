'use client';

import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

type ShortcutRow = {
  label: string;
  keys: string;
};

type ShortcutSection = {
  title: string;
  rows: ShortcutRow[];
};

const PLAYBACK: ShortcutSection = {
  title: 'Playback',
  rows: [
    { label: 'Toggle play/pause', keys: 'k' },
    { label: 'Rewind 10 seconds', keys: 'j' },
    { label: 'Fast forward 10 seconds', keys: 'l' },
    { label: 'Previous video', keys: 'P (SHIFT + p)' },
    { label: 'Next video', keys: 'N (SHIFT + n)' },
    { label: 'Seek backward / forward 5 seconds', keys: '← / →' },
    { label: 'Previous frame (while paused)', keys: ',' },
    { label: 'Next frame (while paused)', keys: '.' },
    { label: 'Decrease playback rate', keys: '< (SHIFT + ,)' },
    { label: 'Increase playback rate', keys: '> (SHIFT + .)' },
    { label: 'Seek to specific point in the video (7 advances to 70% of duration)', keys: '0..9' },
    { label: 'Seek to beginning', keys: '0 / Home' },
    { label: 'Seek to end', keys: 'End' },
    { label: 'Seek to previous chapter', keys: 'CONTROL + ← / ⌥ + ←' },
    { label: 'Seek to next chapter', keys: 'CONTROL + → / ⌥ + →' },
    { label: 'Volume up / down 5%', keys: '↑ / ↓' },
  ],
};

const GENERAL: ShortcutSection = {
  title: 'General',
  rows: [
    { label: 'Toggle full screen', keys: 'f' },
    { label: 'Toggle theatre mode', keys: 't' },
    { label: 'Toggle miniplayer', keys: 'i' },
    { label: 'Close miniplayer or current dialogue', keys: 'ESCAPE' },
    { label: 'Toggle mute', keys: 'm' },
    { label: 'Focus search box', keys: '/' },
    { label: 'Open keyboard shortcuts', keys: 'SHIFT + ?' },
    { label: 'Play/pause when the seek bar is selected; activate a button if one has focus', keys: 'SPACE' },
  ],
};

const CAPTIONS: ShortcutSection = {
  title: 'Subtitles and closed captions',
  rows: [{ label: 'Toggle captions', keys: 'c' }],
};

const SPHERICAL: ShortcutSection = {
  title: 'Spherical videos',
  rows: [
    { label: 'Pan up / down / left / right', keys: 'w / s / a / d' },
    { label: 'Zoom in / out', keys: '+ / -' },
  ],
};

function Section({ section }: { section: ShortcutSection }) {
  return (
    <section aria-label={section.title}>
      <h3 className="border-b border-white/15 pb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-white/70">
        {section.title}
      </h3>
      <ul>
        {section.rows.map((row) => (
          <li
            key={row.label}
            className="flex min-h-[42px] items-center justify-between gap-4 border-b border-white/10 py-2"
          >
            <span className="min-w-0 text-[13px] leading-snug text-white/80">{row.label}</span>
            <span className="shrink-0 whitespace-nowrap text-right text-[11px] font-bold uppercase tracking-[0.04em] text-white/95">
              {row.keys}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * YouTube-style keyboard shortcuts dialog (two columns on desktop, one column
 * scroll on phones). Opened from the top bar or Shift+?; Escape / Dismiss
 * closes it.
 */
export default function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  return (
    <div className="pointer-events-auto fixed inset-0 z-[150] flex items-end justify-center sm:items-center sm:p-6">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-dialog-title"
        className="relative flex max-h-[92vh] w-full max-w-[1000px] flex-col overflow-hidden rounded-t-2xl border border-white/10 bg-[#1c1c1c] text-white shadow-[0_30px_90px_rgba(0,0,0,0.75)] sm:max-h-[86vh] sm:rounded-xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-4 px-5 pb-4 pt-5 sm:px-8 sm:pt-7">
          <h2
            id="shortcuts-dialog-title"
            className="text-xl font-bold tracking-tight sm:text-2xl"
          >
            Keyboard shortcuts
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Keyboard shortcuts band karein"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="hide-scrollbar min-h-0 flex-1 overflow-y-auto px-5 pb-2 sm:px-8">
          <div className="grid gap-x-12 gap-y-7 md:grid-cols-2">
            <div className="space-y-7">
              <Section section={PLAYBACK} />
              <Section section={CAPTIONS} />
            </div>
            <div className="space-y-7">
              <Section section={GENERAL} />
              <Section section={SPHERICAL} />
            </div>
          </div>
          <p className="mt-5 rounded-lg border border-white/10 bg-white/[0.03] px-3.5 py-3 text-[11px] leading-relaxed text-white/45">
            Media keys (Play/Pause, Stop, Next/Previous Track, Seek) browser ke Media Session se kaam
            karte hain. Chapter shortcuts tab helpful info dikhate hain jab video me YouTube
            chapter metadata available na ho. Spherical controls 360° videos ke liye hain.
          </p>
        </div>

        <div className="flex shrink-0 justify-end border-t border-white/10 px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-8">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-3 py-2 text-[13px] font-semibold text-[#3ea6ff] transition-colors hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3ea6ff]/70"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
