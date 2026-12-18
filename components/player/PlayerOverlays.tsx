'use client';

import React from 'react';
import {
  BatteryCharging,
  BatteryMedium,
  Clock,
  ExternalLink,
  FastForward,
  Info,
  Lock,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Sun,
  Volume2,
  X,
  ZoomIn,
} from 'lucide-react';
import { formatRemaining, formatTime } from '@/lib/player-settings';
import { youtubeWatchUrl, ytErrorMessage } from './youtube';
import type { GestureHud } from './types';

export function LoadingOverlay({ label = 'Loading YouTube...' }: { label?: string }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black">
      <span
        aria-hidden="true"
        className="h-10 w-10 animate-spin rounded-full border-2 border-white/15 border-t-white/85"
      />
      <p className="text-[11px] font-medium tracking-wide text-white/55">{label}</p>
    </div>
  );
}

export function ErrorOverlay({
  code,
  videoId,
  onRetry,
  onFeedback,
  onClose,
}: {
  code: number;
  videoId: string;
  onRetry: () => void;
  onFeedback: () => void;
  onClose: () => void;
}) {
  return (
    <div
      role="alert"
      className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-black/90 px-5 text-center text-white"
    >
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/15 text-red-300">
        <X className="h-6 w-6" />
      </span>
      <div>
        <h3 className="text-base font-bold">YouTube playback failed</h3>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-white/60">
          {ytErrorMessage(code)} <span className="text-white/35">(code {code})</span>
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#ff9800] px-4 py-2 text-xs font-bold text-black transition-colors hover:bg-[#ffb133] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </button>
        <a
          href={youtubeWatchUrl(videoId)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-full border border-white/25 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <ExternalLink className="h-3.5 w-3.5" /> Open in YouTube
        </a>
        <button
          type="button"
          onClick={onFeedback}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/25 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <MessageSquare className="h-3.5 w-3.5" /> Feedback
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full px-3 py-2 text-xs font-semibold text-white/60 transition-colors hover:text-white"
        >
          Close
        </button>
      </div>
    </div>
  );
}

export function ResumePromptOverlay({
  seconds,
  onResume,
  onStartOver,
  onDismiss,
}: {
  seconds: number;
  onResume: () => void;
  onStartOver: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-label="Resume playback"
      className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-black/75 p-6 text-center text-white backdrop-blur-[2px]"
    >
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Resume prompt band karein"
        className="absolute right-3 top-3 rounded-full p-2 text-white/60 transition-colors hover:bg-white/10 hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
      <div>
        <p className="text-sm md:text-base">
          Aap <span className="font-bold text-[#ff9800]">{formatTime(seconds)}</span> par the — resume karein?
        </p>
        <p className="mt-1 text-[11px] text-white/45">Playback abhi paused hai.</p>
      </div>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={onResume}
          className="inline-flex items-center gap-2 rounded-full bg-[#ff9800] px-5 py-2 text-sm font-bold text-black transition-colors hover:bg-[#e68a00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <RotateCcw className="h-4 w-4" /> Resume
        </button>
        <button
          type="button"
          onClick={onStartOver}
          className="rounded-full border border-white/30 px-5 py-2 text-sm font-bold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          Shuru se
        </button>
      </div>
    </div>
  );
}

export function UnlockOverlay({
  buttonVisible,
  onTap,
  onUnlock,
}: {
  buttonVisible: boolean;
  onTap: () => void;
  onUnlock: () => void;
}) {
  return (
    <div
      className="absolute inset-0 z-30 bg-black"
      onPointerDown={(event) => {
        event.stopPropagation();
        onTap();
      }}
    >
      <button
        type="button"
        aria-label="Screen unlock karein"
        title="Unlock"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onUnlock();
        }}
        className={`absolute bottom-5 left-4 inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-white/10 text-white shadow-xl backdrop-blur transition-all duration-200 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/80 sm:bottom-6 sm:left-6 sm:h-12 sm:w-12 ${
          buttonVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <Lock className="h-5 w-5" />
      </button>
    </div>
  );
}

export function GestureHudView({ hud }: { hud: GestureHud | null }) {
  if (!hud) return null;
  const icon =
    hud.kind === 'brightness' ? (
      <Sun className="h-5 w-5 text-[#ffd08a]" />
    ) : hud.kind === 'volume' ? (
      <Volume2 className="h-5 w-5 text-[#ffd08a]" />
    ) : hud.kind === 'speed' ? (
      <FastForward className="h-5 w-5 text-[#ffd08a]" />
    ) : hud.kind === 'zoom' ? (
      <ZoomIn className="h-5 w-5 text-[#ffd08a]" />
    ) : hud.kind === 'flash' ? (
      <RotateCcw className="h-5 w-5 text-[#ffd08a]" />
    ) : hud.kind === 'seek' ? (
      <RotateCw className="h-5 w-5 text-[#ffd08a]" />
    ) : (
      <Info className="h-5 w-5 text-[#ffd08a]" />
    );
  return (
    <div
      role="status"
      aria-live="polite"
      className="player-hud pointer-events-none absolute left-1/2 top-[16%] z-40 flex -translate-x-1/2 flex-col items-center gap-1.5 rounded-2xl border border-white/10 bg-black/75 px-4 py-2.5 text-center text-white shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-center gap-2">
        {icon}
        <span className="whitespace-nowrap text-sm font-bold tabular-nums">{hud.text}</span>
      </div>
      {typeof hud.progress === 'number' ? (
        <span className="block h-1 w-28 overflow-hidden rounded-full bg-white/20">
          <span
            className="block h-full rounded-full bg-[#ff9800]"
            style={{ width: `${Math.round(Math.min(1, Math.max(0, hud.progress)) * 100)}%` }}
          />
        </span>
      ) : null}
    </div>
  );
}

export function PlaybackStatusOverlay({
  visible,
  showRemaining,
  showClock,
  showBattery,
  remaining,
  clockMs,
  battery,
}: {
  visible: boolean;
  showRemaining: boolean;
  showClock: boolean;
  showBattery: boolean;
  remaining: number;
  clockMs: number;
  battery: { level: number; charging: boolean } | null;
}) {
  if (!visible) return null;
  const hasAny = showRemaining || showClock || (showBattery && battery !== null);
  if (!hasAny) return null;
  const clock = new Date(clockMs);
  const clockText =
    clockMs > 0
      ? `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`
      : '--:--';
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute left-3 top-12 z-20 flex items-center gap-1.5 rounded-full bg-black/50 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-white/85 backdrop-blur-sm"
    >
      {showRemaining ? (
        <span className="inline-flex items-center gap-1">
          <Clock className="h-3 w-3 text-white/60" />-{formatRemaining(remaining)}
        </span>
      ) : null}
      {showClock ? <span>{clockText}</span> : null}
      {showBattery && battery ? (
        <span className="inline-flex items-center gap-1">
          {battery.charging ? (
            <BatteryCharging className="h-3.5 w-3.5 text-[#ffd08a]" />
          ) : (
            <BatteryMedium className="h-3.5 w-3.5 text-white/70" />
          )}
          {Math.round(battery.level * 100)}%
        </span>
      ) : null}
    </div>
  );
}

export function ToastView({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed left-1/2 top-5 z-[220] flex max-w-[90vw] -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-[#1a1720]/95 px-4 py-2 text-xs font-semibold text-white shadow-2xl backdrop-blur"
    >
      <Info className="h-3.5 w-3.5 shrink-0 text-[#ff9800]" />
      <span className="truncate">{text}</span>
    </div>
  );
}
