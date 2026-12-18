'use client';

import React from 'react';
import { Heart, ListVideo, Play, Repeat, Shuffle, X } from 'lucide-react';
import type { LibraryItem } from '@/lib/player-library';
import type { PlayerItem } from './types';
import { PlayerSheet, SectionLabel } from './PlayerSheet';

function LibraryRow({
  item,
  active,
  hint,
  onPlay,
  onRemove,
  removeLabel,
}: {
  item: LibraryItem;
  active: boolean;
  hint: string;
  onPlay: () => void;
  onRemove: () => void;
  removeLabel: string;
}) {
  return (
    <div
      className={`flex items-center gap-1.5 rounded-2xl pr-1.5 transition-colors ${
        active ? 'bg-[#ff9800]/12' : 'hover:bg-white/[0.05]'
      }`}
    >
      <button
        type="button"
        onClick={onPlay}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
      >
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
            active ? 'bg-[#ff9800] text-black' : 'bg-white/[0.06] text-white/70'
          }`}
        >
          {active ? <Play className="h-4 w-4 fill-current" /> : <Heart className="h-4 w-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-white/95">{item.title}</span>
          <span className="mt-0.5 block truncate text-[11px] text-white/45">{hint}</span>
        </span>
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={removeLabel}
        title={removeLabel}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/40 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export default function PlaylistSheet({
  items,
  activeKey,
  activeYoutubeId,
  favorites,
  playlist,
  shuffle,
  loop,
  onSelectItem,
  onSelectLibraryItem,
  onRemoveFavorite,
  onRemovePlaylist,
  onToggleShuffle,
  onToggleLoop,
  onClose,
}: {
  items: PlayerItem[];
  activeKey: string;
  activeYoutubeId: string;
  favorites: LibraryItem[];
  playlist: LibraryItem[];
  shuffle: boolean;
  loop: boolean;
  onSelectItem: (key: string) => void;
  onSelectLibraryItem: (item: LibraryItem) => void;
  onRemoveFavorite: (videoId: string) => void;
  onRemovePlaylist: (videoId: string) => void;
  onToggleShuffle: () => void;
  onToggleLoop: () => void;
  onClose: () => void;
}) {
  return (
    <PlayerSheet
      title="Playlist"
      subtitle="Queue, favorites aur My Playlist — sab ek jagah."
      onClose={onClose}
    >
      <div className="mb-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onToggleShuffle}
          aria-pressed={shuffle}
          className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 ${
            shuffle
              ? 'border-[#ff9800]/60 bg-[#ff9800]/20 text-[#ffd08a]'
              : 'border-white/10 bg-white/[0.04] text-white/70 hover:bg-white/10 hover:text-white'
          }`}
        >
          <Shuffle className="h-3.5 w-3.5" /> Shuffle {shuffle ? 'On' : 'Off'}
        </button>
        <button
          type="button"
          onClick={onToggleLoop}
          aria-pressed={loop}
          className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 ${
            loop
              ? 'border-[#ff9800]/60 bg-[#ff9800]/20 text-[#ffd08a]'
              : 'border-white/10 bg-white/[0.04] text-white/70 hover:bg-white/10 hover:text-white'
          }`}
        >
          <Repeat className="h-3.5 w-3.5" /> Loop {loop ? 'On' : 'Off'}
        </button>
      </div>

      <SectionLabel>Queue</SectionLabel>
      <div className="space-y-0.5">
        {items.map((item) => {
          const active = item.key === activeKey;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectItem(item.key)}
              aria-current={active ? 'true' : undefined}
              className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 ${
                active ? 'bg-[#ff9800]/12' : 'hover:bg-white/[0.05]'
              }`}
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  active ? 'bg-[#ff9800] text-black' : 'bg-white/[0.06] text-white/70'
                }`}
              >
                {active ? (
                  <Play className="h-4 w-4 fill-current" />
                ) : (
                  <ListVideo className="h-4 w-4" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-white/95">{item.title}</span>
                <span className="mt-0.5 block truncate text-[11px] text-white/45">
                  {item.subtitle ?? (item.mode === 'trailer' ? 'Trailer' : item.mode === 'movie' ? 'Movie' : 'Saved video')}
                  {active ? ' · Now playing' : ''}
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <SectionLabel>Favorites</SectionLabel>
      {favorites.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/10 px-3.5 py-3 text-xs leading-relaxed text-white/40">
          Abhi koi favorite nahi. Play Options → Favorite se current video add karein.
        </p>
      ) : (
        <div className="space-y-0.5">
          {favorites.map((item) => (
            <LibraryRow
              key={item.videoId}
              item={item}
              active={item.videoId === activeYoutubeId}
              hint="Favorite · is device par saved"
              onPlay={() => onSelectLibraryItem(item)}
              onRemove={() => onRemoveFavorite(item.videoId)}
              removeLabel={`${item.title} ko favorites se hatayein`}
            />
          ))}
        </div>
      )}

      <SectionLabel>My Playlist</SectionLabel>
      {playlist.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/10 px-3.5 py-3 text-xs leading-relaxed text-white/40">
          My Playlist khaali hai. Play Options → Add to playlist se videos yahan save karein.
        </p>
      ) : (
        <div className="space-y-0.5">
          {playlist.map((item) => (
            <LibraryRow
              key={item.videoId}
              item={item}
              active={item.videoId === activeYoutubeId}
              hint="My Playlist · is device par saved"
              onPlay={() => onSelectLibraryItem(item)}
              onRemove={() => onRemovePlaylist(item.videoId)}
              removeLabel={`${item.title} ko playlist se hatayein`}
            />
          ))}
        </div>
      )}

      <p className="mt-3 px-1 text-[11px] leading-relaxed text-white/35">
        Favorites aur My Playlist sirf is device par save rehte hain.
      </p>
    </PlayerSheet>
  );
}
