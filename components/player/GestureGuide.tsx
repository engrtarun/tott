'use client';

import React, { useState } from 'react';
import {
  FastForward,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Sun,
  Volume2,
  X,
  ZoomIn,
} from 'lucide-react';

export default function GestureGuide({ onFinish }: { onFinish: () => void }) {
  const [page, setPage] = useState(0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Gesture Control guide"
      className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-black/88 px-5 py-6 text-center text-white backdrop-blur-sm"
    >
      <button
        type="button"
        onClick={onFinish}
        aria-label="Guide band karein"
        className="absolute right-3 top-3 rounded-full p-2 text-white/60 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
      >
        <X className="h-4 w-4" />
      </button>

      <div className="flex items-center gap-1.5" aria-hidden="true">
        <span className="h-1.5 w-1.5 rounded-full bg-white/25" />
        <span className="h-1.5 w-1.5 rounded-full bg-white/25" />
        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#ff9800]/20">
          <span
            className={`block h-1.5 rounded-full bg-[#ff9800] transition-all ${
              page === 0 ? 'w-3' : 'w-1.5'
            }`}
          />
        </span>
        <span className="h-1.5 w-1.5 rounded-full bg-white/25" />
      </div>

      {page === 0 ? (
        <>
          <div>
            <h3 className="text-lg font-black tracking-tight">Gesture Control</h3>
            <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-white/60">
              Drag to change brightness, volume and seek progress.
            </p>
          </div>
          <div className="grid w-full max-w-sm grid-cols-3 gap-2.5">
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-2 py-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#ff9800]/15 text-[#ffd08a]">
                <Sun className="h-5 w-5" />
              </span>
              <span className="text-[11px] font-bold">Brightness</span>
              <span className="text-[10px] leading-tight text-white/45">Left side par upar/neeche</span>
            </div>
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-2 py-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#a855f7]/15 text-[#d8b4fe]">
                <RotateCw className="h-5 w-5" />
              </span>
              <span className="text-[11px] font-bold">Seek</span>
              <span className="text-[10px] leading-tight text-white/45">Screen par left/right swipe</span>
            </div>
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-2 py-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#ff9800]/15 text-[#ffd08a]">
                <Volume2 className="h-5 w-5" />
              </span>
              <span className="text-[11px] font-bold">Volume</span>
              <span className="text-[10px] leading-tight text-white/45">Right side par upar/neeche</span>
            </div>
          </div>
        </>
      ) : (
        <>
          <div>
            <h3 className="text-lg font-black tracking-tight">Double-tap &amp; more</h3>
            <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-white/60">
              Double-tap to fast forward, rewind and play/pause.
            </p>
          </div>
          <div className="grid w-full max-w-sm grid-cols-3 gap-2.5">
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-2 py-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10">
                <RotateCcw className="h-5 w-5" />
              </span>
              <span className="text-[11px] font-bold">Rewind</span>
              <span className="text-[10px] leading-tight text-white/45">Left side double-tap</span>
            </div>
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-2 py-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#ff9800]/20 text-[#ffd08a]">
                <span className="relative flex items-center">
                  <Play className="h-4 w-4 fill-current" />
                  <Pause className="ml-0.5 h-4 w-4 fill-current" />
                </span>
              </span>
              <span className="text-[11px] font-bold">Play / Pause</span>
              <span className="text-[10px] leading-tight text-white/45">Center double-tap</span>
            </div>
            <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-2 py-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10">
                <RotateCw className="h-5 w-5" />
              </span>
              <span className="text-[11px] font-bold">Forward</span>
              <span className="text-[10px] leading-tight text-white/45">Right side double-tap</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] font-semibold text-white/60">
            <span className="inline-flex items-center gap-1.5">
              <FastForward className="h-3.5 w-3.5 text-[#ffd08a]" /> Long press = 2x speed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <ZoomIn className="h-3.5 w-3.5 text-[#ffd08a]" /> Pinch = zoom &amp; pan
            </span>
          </div>
        </>
      )}

      <div className="mt-1 flex w-full max-w-sm items-center justify-between gap-3">
        <button
          type="button"
          onClick={onFinish}
          className="rounded-full px-4 py-2 text-xs font-bold text-white/55 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
        >
          Skip
        </button>
        <button
          type="button"
          onClick={() => {
            if (page === 0) setPage(1);
            else onFinish();
          }}
          className="min-w-[118px] rounded-full bg-[#ff9800] px-6 py-2.5 text-sm font-bold text-black transition-colors hover:bg-[#ffb133] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
        >
          {page === 0 ? 'Next' : 'Got it'}
        </button>
      </div>
    </div>
  );
}
