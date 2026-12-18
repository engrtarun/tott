'use client';

import React, { useRef, useState } from 'react';
import {
  FlipHorizontal2,
  Gauge,
  Lock,
  Maximize,
  Minimize,
  MonitorPlay,
  Moon,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Subtitles,
  Timer,
  Volume2,
  VolumeX,
  ZoomOut,
} from 'lucide-react';
import { clamp, formatTime } from '@/lib/player-settings';

function QuickChip({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-semibold backdrop-blur-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 ${
        active
          ? 'border-[#ff9800]/60 bg-[#ff9800]/25 text-[#ffd08a]'
          : 'border-white/10 bg-black/45 text-white/85 hover:bg-white/15 hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

export default function PlayerBottomBar({
  compact,
  visible,
  isPlaying,
  currentTime,
  duration,
  rate,
  qualityText,
  captionsOn,
  timerActive,
  timerLabel,
  nightMode,
  mirrorOn,
  loopOn,
  shuffleOn,
  ab,
  zoom,
  volume,
  muted,
  aspectLabel,
  fullscreen,
  seekTime,
  canPrev,
  canNext,
  onTogglePlay,
  onPrev,
  onNext,
  onSeekTo,
  onSeekBy,
  onScrubStart,
  onScrubEnd,
  onToggleLock,
  onOpenAspect,
  onToggleFullscreen,
  onOpenSpeed,
  onOpenQuality,
  onOpenCaptions,
  onOpenTimer,
  onOpenAbRepeat,
  onToggleNight,
  onToggleMirror,
  onToggleLoop,
  onToggleShuffle,
  onResetZoom,
  onOpenPlayOptions,
  onToggleMute,
  onVolumeChange,
  onKick,
}: {
  compact: boolean;
  visible: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  rate: number;
  qualityText: string;
  captionsOn: boolean;
  timerActive: boolean;
  timerLabel: string | null;
  nightMode: boolean;
  mirrorOn: boolean;
  loopOn: boolean;
  shuffleOn: boolean;
  ab: { a: number | null; b: number | null };
  zoom: number;
  volume: number;
  muted: boolean;
  aspectLabel: string;
  fullscreen: boolean;
  seekTime: number;
  canPrev: boolean;
  canNext: boolean;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekTo: (seconds: number) => void;
  onSeekBy: (delta: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
  onToggleLock: () => void;
  onOpenAspect: () => void;
  onToggleFullscreen: () => void;
  onOpenSpeed: () => void;
  onOpenQuality: () => void;
  onOpenCaptions: () => void;
  onOpenTimer: () => void;
  onOpenAbRepeat: () => void;
  onToggleNight: () => void;
  onToggleMirror: () => void;
  onToggleLoop: () => void;
  onToggleShuffle: () => void;
  onResetZoom: () => void;
  onOpenPlayOptions: () => void;
  onToggleMute: () => void;
  onVolumeChange: (value: number) => void;
  onKick: () => void;
}) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const scrubValueRef = useRef(0);
  const [scrubSec, setScrubSec] = useState<number | null>(null);

  const shown = compact || visible;
  const value = scrubSec ?? currentTime;
  const safeDuration = duration > 0 ? duration : 0;
  const progress = safeDuration > 0 ? clamp((value / safeDuration) * 100, 0, 100) : 0;
  const abA = ab.a !== null && safeDuration > 0 ? clamp((ab.a / safeDuration) * 100, 0, 100) : null;
  const abB = ab.b !== null && safeDuration > 0 ? clamp((ab.b / safeDuration) * 100, 0, 100) : null;

  const secondsFromX = (clientX: number): number => {
    const bar = barRef.current;
    if (!bar || safeDuration <= 0) return 0;
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return ratio * safeDuration;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (safeDuration <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    scrubbingRef.current = true;
    const target = secondsFromX(event.clientX);
    scrubValueRef.current = target;
    setScrubSec(target);
    onScrubStart();
    onSeekTo(target);
    onKick();
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    event.preventDefault();
    const target = secondsFromX(event.clientX);
    scrubValueRef.current = target;
    setScrubSec(target);
  };

  const finishScrub = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    const target = secondsFromX(event.clientX);
    scrubValueRef.current = target;
    setScrubSec(null);
    onScrubEnd();
    onSeekTo(target);
    onKick();
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const seekBar = (
    <>
      <div
        ref={barRef}
        role="slider"
        tabIndex={0}
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(value)}
        aria-valuetext={`${formatTime(value)} of ${formatTime(safeDuration)}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishScrub}
        onPointerCancel={finishScrub}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            event.stopPropagation();
            onSeekBy(-5);
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            event.stopPropagation();
            onSeekBy(5);
          } else if (event.key === 'Home') {
            event.preventDefault();
            event.stopPropagation();
            onSeekTo(0);
          } else if (event.key === 'End') {
            event.preventDefault();
            event.stopPropagation();
            onSeekTo(safeDuration);
          }
        }}
        className="group/bar relative flex h-7 min-w-0 flex-1 cursor-pointer touch-none select-none items-center focus-visible:outline-none"
      >
        <div className="relative h-1.5 w-full rounded-full bg-white/20 transition-[height] duration-150 group-hover/bar:h-2 group-focus-visible/bar:h-2">
          {abA !== null && abB !== null && abB > abA ? (
            <span
              aria-hidden="true"
              className="absolute inset-y-0 rounded-full bg-white/25"
              style={{ left: `${abA}%`, width: `${abB - abA}%` }}
            />
          ) : null}
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-[#ff9800] to-[#a855f7]"
            style={{ width: `${progress}%` }}
          />
          {abA !== null ? (
            <span
              aria-hidden="true"
              title={`A: ${formatTime(ab.a ?? 0)}`}
              className="absolute top-1/2 h-4 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ff9800] ring-2 ring-black/60"
              style={{ left: `${abA}%` }}
            />
          ) : null}
          {abB !== null ? (
            <span
              aria-hidden="true"
              title={`B: ${formatTime(ab.b ?? 0)}`}
              className="absolute top-1/2 h-4 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#a855f7] ring-2 ring-black/60"
              style={{ left: `${abB}%` }}
            />
          ) : null}
          <span
            aria-hidden="true"
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ff9800] shadow-[0_0_0_3px_rgba(255,152,0,0.22)] transition-all ${
              scrubSec !== null ? 'h-4 w-4' : 'h-3 w-3 group-hover/bar:h-4 group-hover/bar:w-4'
            }`}
            style={{ left: `${progress}%` }}
          />
        </div>
      </div>
    </>
  );

  return (
    <div
      inert={!shown && !compact ? true : undefined}
      aria-hidden={!shown}
      className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black via-black/85 to-transparent transition-opacity duration-200 ${
        compact ? 'px-2 pb-1.5 pt-8' : 'px-3 pb-2 pt-16'
      } ${shown ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
    >
      {!compact ? (
        <div className="hide-scrollbar -mx-1 mb-1.5 flex items-center gap-1.5 overflow-x-auto px-1 pb-1">
          <QuickChip label="Play options" onClick={onOpenPlayOptions}>
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </QuickChip>
          <QuickChip label={`Playback speed ${rate}x`} onClick={onOpenSpeed} active={rate !== 1}>
            <Gauge className="h-3.5 w-3.5" />
            {rate}x
          </QuickChip>
          <QuickChip label={`Video quality: ${qualityText}`} onClick={onOpenQuality}>
            <MonitorPlay className="h-3.5 w-3.5" />
            {qualityText}
          </QuickChip>
          <QuickChip
            label={captionsOn ? 'Captions on' : 'Captions'}
            onClick={onOpenCaptions}
            active={captionsOn}
          >
            <Subtitles className="h-3.5 w-3.5" />
            CC
          </QuickChip>
          <QuickChip
            label={timerLabel ? `Sleep timer: ${timerLabel}` : 'Sleep timer'}
            onClick={onOpenTimer}
            active={timerActive}
          >
            <Timer className="h-3.5 w-3.5" />
            {timerLabel ?? 'Timer'}
          </QuickChip>
          <QuickChip label="Night mode" onClick={onToggleNight} active={nightMode}>
            <Moon className="h-3.5 w-3.5" />
            Night
          </QuickChip>
          <QuickChip label="Mirror video" onClick={onToggleMirror} active={mirrorOn}>
            <FlipHorizontal2 className="h-3.5 w-3.5" />
            Mirror
          </QuickChip>
          <QuickChip label="Loop video" onClick={onToggleLoop} active={loopOn}>
            <Repeat className="h-3.5 w-3.5" />
            Loop
          </QuickChip>
          <QuickChip label="Shuffle queue" onClick={onToggleShuffle} active={shuffleOn}>
            <Shuffle className="h-3.5 w-3.5" />
            Shuffle
          </QuickChip>
          <QuickChip
            label="AB Repeat"
            onClick={onOpenAbRepeat}
            active={ab.a !== null || ab.b !== null}
          >
            <span className="text-[10px] font-black leading-none tracking-tight">A·B</span>
            Repeat
          </QuickChip>
          {zoom > 1.01 ? (
            <QuickChip label="Zoom reset karein" onClick={onResetZoom} active>
              <ZoomOut className="h-3.5 w-3.5" />
              {zoom.toFixed(1)}x
            </QuickChip>
          ) : null}
        </div>
      ) : null}

      {/* Seek row */}
      <div className="flex items-center gap-2">
        <span
          className={`shrink-0 font-semibold tabular-nums text-white/90 ${
            compact ? 'w-9 text-[10px]' : 'w-11 text-[11px]'
          }`}
        >
          {formatTime(value)}
        </span>
        {seekBar}
        <span
          className={`shrink-0 text-right font-semibold tabular-nums text-white/55 ${
            compact ? 'w-9 text-[10px]' : 'w-11 text-[11px]'
          }`}
        >
          {formatTime(safeDuration)}
        </span>
      </div>

      {compact ? (
        <div className="mt-0.5 flex h-9 items-center justify-center gap-4">
          <button
            type="button"
            onClick={onPrev}
            disabled={!canPrev}
            aria-label="Previous video"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 disabled:opacity-30"
          >
            <SkipBack className="h-4 w-4 fill-current" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#ff9800] text-black shadow-md transition-colors hover:bg-[#ffb133]"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-black" />
            ) : (
              <Play className="h-4 w-4 translate-x-[1px] fill-black" />
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            disabled={!canNext}
            aria-label="Next video"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 disabled:opacity-30"
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>
        </div>
      ) : (
        <div className="relative mt-1 flex h-12 items-center justify-center">
          <button
            type="button"
            onClick={onToggleLock}
            aria-label="Screen lock karein"
            title="Lock controls"
            className="absolute left-0 inline-flex h-9 w-9 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 sm:h-10 sm:w-10"
          >
            <Lock className="h-[18px] w-[18px]" />
          </button>

          <div className="flex items-center gap-0.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => onSeekBy(-seekTime)}
              aria-label={`Rewind ${seekTime} seconds`}
              title={`Rewind ${seekTime}s`}
              className="relative hidden h-10 w-10 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 sm:inline-flex"
            >
              <RotateCcw className="h-5 w-5" />
              <span className="absolute -bottom-0.5 text-[8px] font-black leading-none">{seekTime}</span>
            </button>
            <button
              type="button"
              onClick={onPrev}
              disabled={!canPrev}
              aria-label="Previous video"
              title="Previous"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-30 sm:h-10 sm:w-10"
            >
              <SkipBack className="h-4 w-4 fill-current sm:h-5 sm:w-5" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title={isPlaying ? 'Pause' : 'Play'}
              className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#ff9800] text-black shadow-[0_6px_20px_rgba(0,0,0,0.55)] transition-all hover:scale-[1.04] hover:bg-[#ffb133] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 sm:h-14 sm:w-14"
            >
              {isPlaying ? (
                <Pause className="h-5 w-5 fill-black sm:h-6 sm:w-6" />
              ) : (
                <Play className="h-5 w-5 translate-x-[1px] fill-black sm:h-6 sm:w-6" />
              )}
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!canNext}
              aria-label="Next video"
              title="Next"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-30 sm:h-10 sm:w-10"
            >
              <SkipForward className="h-4 w-4 fill-current sm:h-5 sm:w-5" />
            </button>
            <button
              type="button"
              onClick={() => onSeekBy(seekTime)}
              aria-label={`Forward ${seekTime} seconds`}
              title={`Forward ${seekTime}s`}
              className="relative hidden h-10 w-10 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 sm:inline-flex"
            >
              <RotateCw className="h-5 w-5" />
              <span className="absolute -bottom-0.5 text-[8px] font-black leading-none">{seekTime}</span>
            </button>
          </div>

          <div className="absolute right-0 flex items-center gap-0.5">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
              title={muted || volume === 0 ? 'Unmute' : 'Mute'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 sm:h-10 sm:w-10"
            >
              {muted || volume === 0 ? <VolumeX className="h-4 w-4 sm:h-5 sm:w-5" /> : <Volume2 className="h-4 w-4 sm:h-5 sm:w-5" />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={muted ? 0 : Math.round(volume)}
              onChange={(event) => onVolumeChange(Number(event.target.value))}
              aria-label="Volume"
              title={`Volume ${muted ? 0 : Math.round(volume)}%`}
              className="hidden h-1 w-16 cursor-pointer accent-[#ff9800] md:block lg:w-20"
            />
            <button
              type="button"
              onClick={onOpenAspect}
              aria-label={`Aspect ratio: ${aspectLabel}`}
              title={`Aspect ratio: ${aspectLabel}`}
              className="inline-flex h-9 items-center gap-1 rounded-full px-1.5 text-[11px] font-bold text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 sm:h-10 sm:px-2"
            >
              <span className="rounded border border-white/40 px-1 py-px text-[9px] font-black leading-none">
                {aspectLabel}
              </span>
            </button>
            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 sm:h-10 sm:w-10"
            >
              {fullscreen ? <Minimize className="h-4 w-4 sm:h-5 sm:w-5" /> : <Maximize className="h-4 w-4 sm:h-5 sm:w-5" />}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
