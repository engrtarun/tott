'use client';

import React from 'react';
import {
  AudioLines,
  FlipHorizontal2,
  Heart,
  Info,
  ListPlus,
  MessageSquare,
  MonitorPlay,
  Moon,
  Pencil,
  PictureInPicture2,
  Radio,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SlidersVertical,
  Timer,
  Trash2,
} from 'lucide-react';
import { PlayerSheet } from './PlayerSheet';

type Chip = {
  id: string;
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  unavailable?: boolean;
  onClick: () => void;
};

const UNAVAILABLE_REASON: Record<string, string> = {
  'Background Play': 'Background play YouTube embed par reliable nahi hai — mobile browser tab hide karte hi video pause kar sakta hai.',
  Decoder: 'HW/SW decoder choice YouTube player ke andar hoti hai, embed se control nahi ho sakti.',
  Delete: 'Delete sirf local files ke liye hota hai — YouTube stream delete nahi hoti.',
  Rename: 'Rename sirf local files ke liye hota hai — YouTube stream ka title change nahi hota.',
};

export default function PlayOptionsSheet({
  nightMode,
  mirror,
  loop,
  shuffle,
  favorite,
  inPlaylist,
  abActive,
  timerActive,
  onClose,
  onOpenTimer,
  onOpenAbRepeat,
  onOpenProperties,
  onOpenFeedback,
  onOpenAudio,
  onOpenEqualizer,
  onToggleNight,
  onToggleMirror,
  onToggleLoop,
  onToggleShuffle,
  onToggleFavorite,
  onAddToPlaylist,
  onShare,
  onPopOut,
  onUnavailable,
}: {
  nightMode: boolean;
  mirror: boolean;
  loop: boolean;
  shuffle: boolean;
  favorite: boolean;
  inPlaylist: boolean;
  abActive: boolean;
  timerActive: boolean;
  onClose: () => void;
  onOpenTimer: () => void;
  onOpenAbRepeat: () => void;
  onOpenProperties: () => void;
  onOpenFeedback: () => void;
  onOpenAudio: () => void;
  onOpenEqualizer: () => void;
  onToggleNight: () => void;
  onToggleMirror: () => void;
  onToggleLoop: () => void;
  onToggleShuffle: () => void;
  onToggleFavorite: () => void;
  onAddToPlaylist: () => void;
  onShare: () => void;
  onPopOut: () => void;
  onUnavailable: (feature: string, reason: string) => void;
}) {
  const unavailable = (label: string): (() => void) => {
    return () => onUnavailable(label, UNAVAILABLE_REASON[label] ?? 'Ye feature web embed par available nahi hai.');
  };

  const chips: Chip[] = [
    {
      id: 'btn_popup_play',
      label: 'Pop-up Play',
      icon: <PictureInPicture2 className="h-4 w-4" />,
      onClick: onPopOut,
    },
    {
      id: 'btn_background_play',
      label: 'Background Play',
      icon: <Radio className="h-4 w-4" />,
      unavailable: true,
      onClick: unavailable('Background Play'),
    },
    {
      id: 'btn_audio',
      label: 'Audio',
      icon: <AudioLines className="h-4 w-4" />,
      onClick: onOpenAudio,
    },
    {
      id: 'btn_equalizer',
      label: 'Equalizer',
      icon: <SlidersVertical className="h-4 w-4" />,
      onClick: onOpenEqualizer,
    },
    {
      id: 'btn_night_mode',
      label: 'Night Mode',
      icon: <Moon className="h-4 w-4" />,
      active: nightMode,
      onClick: onToggleNight,
    },
    {
      id: 'btn_timer',
      label: 'Timer',
      icon: <Timer className="h-4 w-4" />,
      active: timerActive,
      onClick: onOpenTimer,
    },
    {
      id: 'btn_ab_repeat',
      label: 'AB Repeat',
      icon: <Repeat1 className="h-4 w-4" />,
      active: abActive,
      onClick: onOpenAbRepeat,
    },
    {
      id: 'btn_mirror',
      label: 'Mirror',
      icon: <FlipHorizontal2 className="h-4 w-4" />,
      active: mirror,
      onClick: onToggleMirror,
    },
    {
      id: 'btn_decoder',
      label: 'Decoder',
      icon: <MonitorPlay className="h-4 w-4" />,
      unavailable: true,
      onClick: unavailable('Decoder'),
    },
    {
      id: 'btn_loop',
      label: 'Loop',
      icon: <Repeat className="h-4 w-4" />,
      active: loop,
      onClick: onToggleLoop,
    },
    {
      id: 'btn_shuffle',
      label: 'Shuffle',
      icon: <Shuffle className="h-4 w-4" />,
      active: shuffle,
      onClick: onToggleShuffle,
    },
    {
      id: 'btn_properties',
      label: 'Properties',
      icon: <Info className="h-4 w-4" />,
      onClick: onOpenProperties,
    },
    {
      id: 'btn_share',
      label: 'Share',
      icon: <Share2 className="h-4 w-4" />,
      onClick: onShare,
    },
    {
      id: 'btn_delete',
      label: 'Delete',
      icon: <Trash2 className="h-4 w-4" />,
      unavailable: true,
      onClick: unavailable('Delete'),
    },
    {
      id: 'btn_favorite',
      label: favorite ? 'Favorited' : 'Favorite',
      icon: <Heart className={`h-4 w-4 ${favorite ? 'fill-current' : ''}`} />,
      active: favorite,
      onClick: onToggleFavorite,
    },
    {
      id: 'btn_add_to_playlist',
      label: inPlaylist ? 'In My Playlist' : 'Add to playlist',
      icon: <ListPlus className="h-4 w-4" />,
      active: inPlaylist,
      onClick: onAddToPlaylist,
    },
    {
      id: 'btn_rename',
      label: 'Rename',
      icon: <Pencil className="h-4 w-4" />,
      unavailable: true,
      onClick: unavailable('Rename'),
    },
    {
      id: 'btn_feedback',
      label: 'Feedback',
      icon: <MessageSquare className="h-4 w-4" />,
      onClick: onOpenFeedback,
    },
  ];

  return (
    <PlayerSheet
      title="Play Options"
      subtitle="Arc-style controls — dashed options YouTube embed me available nahi hain."
      onClose={onClose}
    >
      <div className="flex flex-wrap gap-2 pb-1">
        {chips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            onClick={chip.onClick}
            aria-pressed={chip.active}
            aria-disabled={chip.unavailable}
            title={
              chip.unavailable
                ? `${chip.label}: web embed par available nahi`
                : chip.label
            }
            className={`inline-flex h-[52px] items-center gap-2 rounded-2xl border px-3.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 ${
              chip.unavailable
                ? 'border-dashed border-white/12 text-white/35 hover:border-white/25 hover:text-white/55'
                : chip.active
                  ? 'border-[#ff9800]/60 bg-[#ff9800]/18 text-[#ffd08a]'
                  : 'border-white/10 bg-white/[0.05] text-white/85 hover:bg-white/[0.1] hover:text-white'
            }`}
          >
            <span className="shrink-0">{chip.icon}</span>
            <span className="whitespace-nowrap">{chip.label}</span>
          </button>
        ))}
      </div>
    </PlayerSheet>
  );
}
