'use client';

import React from 'react';
import {
  ArrowLeft,
  ListVideo,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Settings,
  Timer,
  X,
} from 'lucide-react';

function IconButton({
  label,
  onClick,
  active,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full backdrop-blur-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/80 ${
        active
          ? 'bg-[#ff9800] text-black hover:bg-[#ffb133]'
          : 'bg-black/35 text-white/90 hover:bg-white/15 hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

export default function PlayerTopBar({
  title,
  subtitle,
  visible,
  compact,
  pipActive,
  timerLabel,
  abActive,
  loopOn,
  shuffleOn,
  mirrorOn,
  onBack,
  onOpenPlaylist,
  onTogglePip,
  onMinimize,
  onOpenSettings,
  onExpand,
  onCloseMini,
}: {
  title: string;
  subtitle?: string;
  visible: boolean;
  compact: boolean;
  pipActive: boolean;
  timerLabel?: string | null;
  abActive?: boolean;
  loopOn?: boolean;
  shuffleOn?: boolean;
  mirrorOn?: boolean;
  onBack: () => void;
  onOpenPlaylist: () => void;
  onTogglePip: () => void;
  onMinimize: () => void;
  onOpenSettings: () => void;
  onExpand: () => void;
  onCloseMini: () => void;
}) {
  const shown = compact || visible;

  if (compact) {
    return (
      <div className="absolute inset-x-0 top-0 z-30 flex items-center gap-1.5 bg-gradient-to-b from-black/90 via-black/50 to-transparent px-2 pb-5 pt-1.5">
        <button
          type="button"
          onClick={onExpand}
          aria-label="Popup player expand karein"
          title="Expand"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/50 text-white/90 transition-colors hover:bg-white/20"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <p className="min-w-0 flex-1 truncate text-xs font-bold text-white drop-shadow">{title}</p>
        {timerLabel ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#ff9800]/25 px-1.5 py-0.5 text-[10px] font-bold text-[#ffd08a]">
            <Timer className="h-3 w-3" />
            {timerLabel}
          </span>
        ) : null}
        <button
          type="button"
          onClick={onCloseMini}
          aria-label="Player band karein"
          title="Close player"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-black/50 text-white/90 transition-colors hover:bg-red-600 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div
      inert={!shown}
      aria-hidden={!shown}
      className={`absolute inset-x-0 top-0 z-30 flex items-start gap-1 bg-gradient-to-b from-black via-black/85 to-transparent px-2 pb-10 pt-2 transition-opacity duration-200 ${
        shown ? 'opacity-100' : 'pointer-events-none opacity-0'
      }`}
    >
      <button
        type="button"
        onClick={onBack}
        aria-label="Player band karein"
        title="Back"
        className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/35 text-white backdrop-blur-sm transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/80"
      >
        <ArrowLeft className="h-5 w-5" />
      </button>

      <div className="min-w-0 flex-1 px-1.5 pt-0.5">
        <div className="flex items-center gap-1.5">
          <h3 className="min-w-0 truncate text-sm font-bold text-white drop-shadow md:text-base">{title}</h3>
          {timerLabel ? (
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#ff9800]/40 bg-[#ff9800]/20 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#ffd08a]"
              title="Sleep timer chal raha hai"
            >
              <Timer className="h-3 w-3" />
              {timerLabel}
            </span>
          ) : null}
          {abActive ? (
            <span
              className="hidden shrink-0 rounded-full border border-[#a855f7]/50 bg-[#a855f7]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#d8b4fe] sm:inline-flex"
              title="AB Repeat active"
            >
              A–B
            </span>
          ) : null}
          {loopOn ? (
            <span
              className="hidden shrink-0 rounded-full border border-white/20 bg-black/40 px-1.5 py-0.5 text-[10px] font-bold text-white/80 sm:inline-flex"
              title="Loop on"
            >
              Loop
            </span>
          ) : null}
          {shuffleOn ? (
            <span
              className="hidden shrink-0 rounded-full border border-white/20 bg-black/40 px-1.5 py-0.5 text-[10px] font-bold text-white/80 sm:inline-flex"
              title="Shuffle on"
            >
              Shuffle
            </span>
          ) : null}
          {mirrorOn ? (
            <span
              className="hidden shrink-0 rounded-full border border-white/20 bg-black/40 px-1.5 py-0.5 text-[10px] font-bold text-white/80 sm:inline-flex"
              title="Mirror on"
            >
              Mirror
            </span>
          ) : null}
        </div>
        {subtitle ? (
          <p className="mt-0.5 truncate text-[11px] font-medium text-white/55">{subtitle}</p>
        ) : null}
      </div>

      <div className="mt-0.5 flex shrink-0 items-center gap-0.5">
        <IconButton label="Playlist / Queue" onClick={onOpenPlaylist}>
          <ListVideo className="h-[18px] w-[18px]" />
        </IconButton>
        <IconButton
          label={pipActive ? 'Picture-in-Picture band karein' : 'Picture-in-Picture'}
          onClick={onTogglePip}
          active={pipActive}
        >
          <PictureInPicture2 className="h-[18px] w-[18px]" />
        </IconButton>
        <IconButton label="Popup mini player" onClick={onMinimize}>
          <Minimize2 className="h-[18px] w-[18px]" />
        </IconButton>
        <IconButton label="Player settings" onClick={onOpenSettings}>
          <Settings className="h-[18px] w-[18px]" />
        </IconButton>
      </div>
    </div>
  );
}
