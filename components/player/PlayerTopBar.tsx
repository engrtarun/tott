'use client';

import React from 'react';
import {
  ArrowLeft,
  Camera,
  Cast,
  Keyboard,
  ListVideo,
  Maximize2,
  Settings,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

function TopIcon({
  label,
  onClick,
  active,
  dim,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  dim?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={`pointer-events-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:h-9 sm:w-9 ${
        active
          ? 'text-[#ff9800] hover:bg-white/10'
          : dim
            ? 'text-white/45 hover:bg-white/10 hover:text-white/75'
            : 'text-white/90 hover:bg-white/10 hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

export default function PlayerTopBar({
  title,
  visible,
  compact,
  pipActive,
  muted,
  onBack,
  onOpenPlaylist,
  onTogglePip,
  onScreenshot,
  screenshotBusy,
  onToggleMute,
  onOpenSettings,
  onOpenShortcuts,
  onExpand,
  onCloseMini,
}: {
  title: string;
  visible: boolean;
  compact: boolean;
  pipActive: boolean;
  muted: boolean;
  onBack: () => void;
  onOpenPlaylist: () => void;
  onTogglePip: () => void;
  onScreenshot: () => void;
  screenshotBusy?: boolean;
  onToggleMute: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
  onExpand: () => void;
  onCloseMini: () => void;
}) {
  if (compact) {
    // Arc Pop-up Play style: only an expand button (top-left) and close (top-right)
    // floating over the video.
    return (
      <div className="absolute inset-x-0 top-0 z-30 flex items-start justify-between bg-gradient-to-b from-black/45 to-transparent px-2 pb-6 pt-2">
        <button
          type="button"
          onClick={onExpand}
          aria-label="Popup player expand karein"
          title="Expand"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/45 text-white/95 backdrop-blur-sm transition-colors hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onCloseMini}
          aria-label="Player band karein"
          title="Close player"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/45 text-white/95 backdrop-blur-sm transition-colors hover:bg-black/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div
      inert={!visible}
      aria-hidden={!visible}
      className={`pointer-events-none absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/75 via-black/25 to-transparent px-2 pb-2.5 pt-1.5 transition-opacity duration-200 sm:px-2.5 sm:pb-9 sm:pt-2 ${
        visible ? 'opacity-100' : 'pointer-events-none opacity-0'
      }`}
    >
      <div className="relative flex items-center gap-0.5">
        <TopIcon label="Player band karein" onClick={onBack}>
          <ArrowLeft className="h-[22px] w-[22px]" />
        </TopIcon>
        <TopIcon label="Playlist / Queue" onClick={onOpenPlaylist}>
          <ListVideo className="h-5 w-5" />
        </TopIcon>
        {/* Arc shows the title centered and muted while the corner icons stay clear. */}
        <h3 className="pointer-events-none absolute left-1/2 top-1/2 hidden max-w-[48%] -translate-x-1/2 -translate-y-1/2 truncate text-center text-[13px] font-medium text-white/70 sm:block md:text-sm">
          {title}
        </h3>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <TopIcon
            label={pipActive ? 'Picture-in-Picture band karein' : 'Picture-in-Picture'}
            onClick={onTogglePip}
            active={pipActive}
          >
            <Cast className="h-[19px] w-[19px]" />
          </TopIcon>
          <TopIcon
            label={screenshotBusy ? 'Screenshot le rahe hain...' : 'Screenshot'}
            onClick={onScreenshot}
            dim={screenshotBusy}
          >
            <Camera className="h-[19px] w-[19px]" />
          </TopIcon>
          <TopIcon
            label={muted ? 'Unmute' : 'Mute'}
            onClick={onToggleMute}
          >
            {muted ? (
              <VolumeX className="h-[19px] w-[19px]" />
            ) : (
              <Volume2 className="h-[19px] w-[19px]" />
            )}
          </TopIcon>
          <TopIcon label="Player settings (s)" onClick={onOpenSettings}>
            <Settings className="h-[19px] w-[19px]" />
          </TopIcon>
          <TopIcon label="Keyboard shortcuts (Shift + ?)" onClick={onOpenShortcuts}>
            <Keyboard className="h-[19px] w-[19px]" />
          </TopIcon>
        </div>
      </div>
    </div>
  );
}
