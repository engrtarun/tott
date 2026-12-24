'use client';

import React, { useRef, useState } from 'react';
import {
  Captions,
  CirclePlay,
  Gauge,
  Headphones,
  LockOpen,
  Music,
  Pause,
  Play,
  RectangleHorizontal,
  RotateCcw,
  RotateCw,
  Scaling,
  Settings,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { clamp } from '@/lib/player-settings';

/** Arc's seekbar clock is zero-padded (00:04 / 00:14) rather than 0:04. */
function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const ss = String(secs).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${ss}`;
  return `${String(minutes).padStart(2, '0')}:${ss}`;
}

function OptionIcon({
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

export default function PlayerBottomBar({
  compact,
  visible,
  isPlaying,
  currentTime,
  duration,
  rate,
  captionsOn,
  fullscreen,
  seekTime,
  canPrev,
  canNext,
  ab,
  buffered,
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
  onOpenCaptions,
  onOpenPlayOptions,
  onOpenEqualizer,
  onHeadphonesUnavailable,
  onKick,
}: {
  compact: boolean;
  visible: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  rate: number;
  captionsOn: boolean;
  fullscreen: boolean;
  seekTime: number;
  canPrev: boolean;
  canNext: boolean;
  ab: { a: number | null; b: number | null };
  buffered: number;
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
  onOpenCaptions: () => void;
  onOpenPlayOptions: () => void;
  onOpenEqualizer: () => void;
  onHeadphonesUnavailable: () => void;
  onKick: () => void;
}) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const scrubValueRef = useRef(0);
  const [scrubSec, setScrubSec] = useState<number | null>(null);

  const value = scrubSec ?? currentTime;
  const safeDuration = duration > 0 ? duration : 0;
  const progress = safeDuration > 0 ? clamp((value / safeDuration) * 100, 0, 100) : 0;
  const bufferedPct =
    safeDuration > 0 ? clamp((Number.isFinite(buffered) ? buffered : 0) * 100, 0, 100) : 0;
  const abA = ab.a !== null && safeDuration > 0 ? clamp((ab.a / safeDuration) * 100, 0, 100) : null;
  const abB = ab.b !== null && safeDuration > 0 ? clamp((ab.b / safeDuration) * 100, 0, 100) : null;

  if (compact) {
    // Arc Pop-up Play style: a small translucent pill with prev / play / next.
    return (
      <div
        inert={!visible}
        aria-hidden={!visible}
        className={`absolute inset-x-0 bottom-0 z-30 flex justify-center bg-gradient-to-t from-black/55 via-black/15 to-transparent px-2 pb-2 pt-10 transition-opacity duration-200 ${
          visible ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <div className="flex items-center gap-1 rounded-full border border-white/[0.06] bg-[#18191c]/90 px-1.5 py-1 shadow-[0_8px_24px_rgba(0,0,0,0.45)] backdrop-blur-md">
          <button
            type="button"
            onClick={onPrev}
            disabled={!canPrev}
            aria-label="Previous video"
            title="Previous"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 disabled:opacity-30"
          >
            <SkipBack className="h-4 w-4 fill-current" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            title={isPlaying ? 'Pause' : 'Play'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            {isPlaying ? (
              <Pause className="h-[18px] w-[18px] fill-current" />
            ) : (
              <Play className="h-[18px] w-[18px] translate-x-[1px] fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            disabled={!canNext}
            aria-label="Next video"
            title="Next"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/15 disabled:opacity-30"
          >
            <SkipForward className="h-4 w-4 fill-current" />
          </button>
        </div>
      </div>
    );
  }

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

  return (
    <div
      inert={!visible}
      aria-hidden={!visible}
      className={`pointer-events-none absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/80 via-black/30 to-transparent px-2 pb-1.5 pt-2 transition-opacity duration-200 sm:px-3 sm:pb-2 sm:pt-14 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* Arc-style contextual icon row, right aligned above the seekbar. */}
      <div className="-mr-1.5 mb-0.5 flex justify-end sm:mb-1">
        <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-white/[0.06] bg-black/80 px-1.5 py-0.5 backdrop-blur-md sm:gap-1">
          <OptionIcon label="Equalizer" onClick={onOpenEqualizer}>
            <Music className="h-[19px] w-[19px]" />
          </OptionIcon>
          <OptionIcon
            label={captionsOn ? 'Captions on' : 'Captions'}
            onClick={onOpenCaptions}
            active={captionsOn}
          >
            <Captions className="h-[19px] w-[19px]" />
          </OptionIcon>
          <OptionIcon
            label="Background audio (web par available nahi)"
            onClick={onHeadphonesUnavailable}
            dim
          >
            <Headphones className="h-[19px] w-[19px]" />
          </OptionIcon>
          <OptionIcon label="Aspect ratio" onClick={onOpenAspect}>
            <Scaling className="h-[19px] w-[19px]" />
          </OptionIcon>
          <OptionIcon
            label={`Playback speed ${rate}x`}
            onClick={onOpenSpeed}
            active={rate !== 1}
          >
            <Gauge className="h-[19px] w-[19px]" />
          </OptionIcon>
          <OptionIcon label="Play options" onClick={onOpenPlayOptions}>
            <span className="relative inline-flex h-[19px] w-[19px] items-center justify-center">
              <CirclePlay className="h-[19px] w-[19px]" />
              <Settings
                className="absolute -bottom-1 -right-1 h-[10px] w-[10px] rounded-full bg-black"
                strokeWidth={2.4}
              />
            </span>
          </OptionIcon>
        </div>
      </div>

      {/* Thin white seekbar. */}
      <div
        ref={barRef}
        role="slider"
        tabIndex={0}
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(value)}
        aria-valuetext={`${formatClock(value)} of ${formatClock(safeDuration)}`}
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
        className="group/bar pointer-events-auto relative flex h-5 w-full cursor-pointer touch-none select-none items-center focus-visible:outline-none sm:h-6"
      >
        <div className="relative h-[3px] w-full rounded-full bg-white/25 transition-[height] duration-150 group-hover/bar:h-1 group-focus-visible/bar:h-1">
          {bufferedPct > 0 ? (
            <span
              aria-hidden="true"
              className="absolute inset-y-0 left-0 rounded-full bg-white/30"
              style={{ width: `${bufferedPct}%` }}
            />
          ) : null}
          {abA !== null && abB !== null && abB > abA ? (
            <span
              aria-hidden="true"
              className="absolute inset-y-0 bg-white/25"
              style={{ left: `${abA}%`, width: `${abB - abA}%` }}
            />
          ) : null}
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 rounded-full bg-white"
            style={{ width: `${progress}%` }}
          />
          {abA !== null ? (
            <span
              aria-hidden="true"
              title={`A: ${formatClock(ab.a ?? 0)}`}
              className="absolute top-1/2 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ff9800]"
              style={{ left: `${abA}%` }}
            />
          ) : null}
          {abB !== null ? (
            <span
              aria-hidden="true"
              title={`B: ${formatClock(ab.b ?? 0)}`}
              className="absolute top-1/2 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#a855f7]"
              style={{ left: `${abB}%` }}
            />
          ) : null}
          <span
            aria-hidden="true"
            className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.65)] transition-all ${
              scrubSec !== null
                ? 'h-4 w-4'
                : 'h-3.5 w-3.5 group-hover/bar:h-4 group-hover/bar:w-4'
            }`}
            style={{ left: `${progress}%` }}
          />
        </div>
      </div>

      {/* Times + centered control capsule. */}
      <div className="mt-0.5 flex flex-wrap items-center justify-between gap-y-1 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:items-center">
        <span className="text-[10px] font-medium tabular-nums text-white/80 sm:text-xs">
          {formatClock(value)}
        </span>

        <div className="order-3 flex w-full justify-center sm:order-none sm:w-auto">
          <div className="pointer-events-auto flex items-center gap-0 rounded-full border border-white/[0.06] bg-[#18191c]/90 p-0.5 shadow-[0_10px_30px_rgba(0,0,0,0.55)] backdrop-blur-md sm:gap-1 sm:p-1">
            <button
              type="button"
              onClick={onToggleLock}
              aria-label="Screen lock karein"
              title="Lock controls"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:h-11 sm:w-14"
            >
              <LockOpen className="h-5 w-5" />
            </button>
            <span aria-hidden="true" className="hidden h-7 w-px shrink-0 bg-white/10 sm:block" />
            <button
              type="button"
              onClick={() => onSeekBy(-seekTime)}
              aria-label={`Rewind ${seekTime} seconds`}
              title={`Rewind ${seekTime}s`}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:h-11 sm:w-14"
            >
              <RotateCcw className="h-5 w-5 sm:h-[22px] sm:w-[22px]" />
              <span className="absolute translate-y-[1.5px] text-[8px] font-extrabold leading-none">
                {seekTime}
              </span>
            </button>
            <button
              type="button"
              onClick={onPrev}
              disabled={!canPrev}
              aria-label="Previous video"
              title="Previous"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30 sm:h-11 sm:w-14"
            >
              <SkipBack className="h-[18px] w-[18px] fill-current sm:h-5 sm:w-5" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title={isPlaying ? 'Pause' : 'Play'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:h-11 sm:w-14"
            >
              {isPlaying ? (
                <Pause className="h-5 w-5 fill-current sm:h-6 sm:w-6" />
              ) : (
                <Play className="h-5 w-5 translate-x-[1px] fill-current sm:h-6 sm:w-6" />
              )}
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!canNext}
              aria-label="Next video"
              title="Next"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30 sm:h-11 sm:w-14"
            >
              <SkipForward className="h-[18px] w-[18px] fill-current sm:h-5 sm:w-5" />
            </button>
            <button
              type="button"
              onClick={() => onSeekBy(seekTime)}
              aria-label={`Forward ${seekTime} seconds`}
              title={`Forward ${seekTime}s`}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:h-11 sm:w-14"
            >
              <RotateCw className="h-5 w-5 sm:h-[22px] sm:w-[22px]" />
              <span className="absolute translate-y-[1.5px] text-[8px] font-extrabold leading-none">
                {seekTime}
              </span>
            </button>
            <span aria-hidden="true" className="hidden h-7 w-px shrink-0 bg-white/10 sm:block" />
            <button
              type="button"
              onClick={onToggleFullscreen}
              aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              aria-pressed={fullscreen}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 sm:h-11 sm:w-14 ${
                fullscreen
                  ? 'text-[#ff9800] hover:bg-white/10'
                  : 'text-white/90 hover:bg-white/10 hover:text-white'
              }`}
            >
              <RectangleHorizontal className="h-[19px] w-[19px] sm:h-5 sm:w-5" />
            </button>
          </div>
        </div>

        <span className="text-right text-[10px] font-medium tabular-nums text-white/60 sm:text-xs">
          {formatClock(safeDuration)}
        </span>
      </div>
    </div>
  );
}
