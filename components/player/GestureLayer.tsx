'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react';
import { clamp } from '@/lib/player-settings';

type GestureMode =
  | 'pending'
  | 'seek'
  | 'brightness'
  | 'volume'
  | 'longpress'
  | 'pinch'
  | 'done';

type ActiveGesture = {
  pointerId: number;
  mode: GestureMode;
  startX: number;
  startY: number;
  rectWidth: number;
  rectHeight: number;
  startTime: number;
  startValue: number;
  lastValue: number;
  lastTarget: number;
  seekRange: number;
  startTs: number;
  moved: boolean;
  longPressFired: boolean;
  startDist: number;
  startZoom: number;
  lastZoom: number;
  startPanX: number;
  startPanY: number;
  lastPanX: number;
  lastPanY: number;
  midX: number;
  midY: number;
};

export default function GestureLayer({
  enabled,
  seekEnabled,
  brightnessEnabled,
  volumeEnabled,
  doubleTapEnabled,
  longPressEnabled,
  pinchEnabled,
  duration,
  currentTime,
  getCurrentTime,
  isPlaying,
  brightness,
  volume,
  zoom,
  panX,
  panY,
  onSingleTap,
  onDoubleTap,
  onSeekScrub,
  onSeekCommit,
  onSeekCancel,
  onBrightnessChange,
  onVolumeChange,
  onLongPressChange,
  onZoomChange,
  onPanChange,
  onInteractionEnd,
}: {
  enabled: boolean;
  seekEnabled: boolean;
  brightnessEnabled: boolean;
  volumeEnabled: boolean;
  doubleTapEnabled: boolean;
  longPressEnabled: boolean;
  pinchEnabled: boolean;
  duration: number;
  currentTime: number;
  getCurrentTime: () => number;
  isPlaying: boolean;
  brightness: number;
  volume: number;
  zoom: number;
  panX: number;
  panY: number;
  onSingleTap: () => void;
  onDoubleTap: (zone: 'left' | 'middle' | 'right') => void;
  onSeekScrub: (target: number) => void;
  onSeekCommit: (target: number) => void;
  onSeekCancel: () => void;
  onBrightnessChange: (value: number, commit: boolean) => void;
  onVolumeChange: (value: number, commit: boolean) => void;
  onLongPressChange: (active: boolean) => void;
  onZoomChange: (value: number, commit: boolean) => void;
  onPanChange: (x: number, y: number, commit: boolean) => void;
  onInteractionEnd: () => void;
}) {
  const gestureRef = useRef<ActiveGesture | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pressTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; zone: 'left' | 'middle' | 'right' } | null>(null);
  const [flash, setFlash] = useState<{ id: number; zone: 'left' | 'middle' | 'right' } | null>(null);

  useEffect(
    () => () => {
      if (pressTimerRef.current) window.clearTimeout(pressTimerRef.current);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    },
    [],
  );

  const clearPressTimer = () => {
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const triggerFlash = (zone: 'left' | 'middle' | 'right') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setFlash({ id, zone });
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setFlash(null), 560);
  };

  const zoneFor = (clientX: number, rect: DOMRect): 'left' | 'middle' | 'right' => {
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    if (ratio < 1 / 3) return 'left';
    if (ratio > 2 / 3) return 'right';
    return 'middle';
  };

  const cancelActiveDrag = () => {
    const g = gestureRef.current;
    if (!g) return;
    if (g.mode === 'seek') onSeekCancel();
    if (g.mode === 'brightness') onBrightnessChange(g.startValue, true);
    if (g.mode === 'volume') onVolumeChange(g.startValue, true);
    if (g.mode === 'longpress') onLongPressChange(false);
  };

  const finishAll = () => {
    clearPressTimer();
    pointersRef.current.clear();
    gestureRef.current = null;
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!enabled) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const layer = event.currentTarget;
    try {
      layer.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture can fail if the pointer is already gone.
    }
    const pointers = pointersRef.current;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 2) {
      // Second finger: switch to pinch-zoom/pan.
      clearPressTimer();
      const existing = gestureRef.current;
      if (existing) {
        cancelActiveDrag();
        existing.moved = true;
      }
      const list = Array.from(pointers.values());
      const a = list[0];
      const b = list[1];
      if (!a || !b) return;
      const rect = layer.getBoundingClientRect();
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2 - rect.left;
      const midY = (a.y + b.y) / 2 - rect.top;
      if (!pinchEnabled) {
        // Consume the extra pointer but don't zoom.
        if (existing) existing.mode = 'done';
        return;
      }
      const base = existing ?? {
        pointerId: event.pointerId,
        mode: 'pinch' as GestureMode,
        startX: event.clientX,
        startY: event.clientY,
        rectWidth: rect.width,
        rectHeight: rect.height,
        startTime: 0,
        startValue: 0,
        lastValue: 0,
        lastTarget: 0,
        seekRange: 0,
        startTs: Date.now(),
        moved: true,
        longPressFired: false,
        startDist: dist,
        startZoom: zoom,
        lastZoom: zoom,
        startPanX: panX,
        startPanY: panY,
        lastPanX: panX,
        lastPanY: panY,
        midX,
        midY,
      };
      base.mode = 'pinch';
      base.moved = true;
      base.pointerId = event.pointerId;
      base.startDist = dist || 1;
      base.startZoom = zoom;
      base.lastZoom = zoom;
      base.startPanX = panX;
      base.startPanY = panY;
      base.lastPanX = panX;
      base.lastPanY = panY;
      base.midX = midX;
      base.midY = midY;
      gestureRef.current = base;
      return;
    }

    if (pointers.size > 2) return;

    const rect = layer.getBoundingClientRect();
    const liveTime = (() => {
      const t = getCurrentTime();
      return Number.isFinite(t) && t >= 0 ? t : currentTime;
    })();
    gestureRef.current = {
      pointerId: event.pointerId,
      mode: 'pending',
      startX: event.clientX,
      startY: event.clientY,
      rectWidth: rect.width || 1,
      rectHeight: rect.height || 1,
      startTime: liveTime,
      startValue: 0,
      lastValue: 0,
      lastTarget: liveTime,
      seekRange: Math.min(300, Math.max(90, duration * 0.25)),
      startTs: Date.now(),
      moved: false,
      longPressFired: false,
      startDist: 0,
      startZoom: zoom,
      lastZoom: zoom,
      startPanX: panX,
      startPanY: panY,
      lastPanX: panX,
      lastPanY: panY,
      midX: 0,
      midY: 0,
    };

    clearPressTimer();
    if (longPressEnabled) {
      pressTimerRef.current = window.setTimeout(() => {
        const g = gestureRef.current;
        if (!g || g.mode !== 'pending' || g.moved || pointersRef.current.size !== 1) return;
        g.mode = 'longpress';
        g.longPressFired = true;
        onLongPressChange(true);
      }, 480);
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    const g = gestureRef.current;
    if (!g) return;
    if (pointers.has(event.pointerId)) {
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }

    if (g.mode === 'pinch') {
      if (pointers.size < 2) return;
      event.preventDefault();
      const layer = event.currentTarget;
      const rect = layer.getBoundingClientRect();
      const list = Array.from(pointers.values());
      const a = list[0];
      const b = list[1];
      if (!a || !b) return;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const nextZoom = clamp(g.startZoom * (dist / g.startDist), 1, 3);
      const midX = (a.x + b.x) / 2 - rect.left;
      const midY = (a.y + b.y) / 2 - rect.top;
      const limitX = Math.max(0, (nextZoom - 1) * rect.width * 0.5);
      const limitY = Math.max(0, (nextZoom - 1) * rect.height * 0.5);
      const nextPanX = clamp(g.startPanX + (midX - g.midX), -limitX, limitX);
      const nextPanY = clamp(g.startPanY + (midY - g.midY), -limitY, limitY);
      g.lastZoom = nextZoom;
      g.lastPanX = nextPanX;
      g.lastPanY = nextPanY;
      onZoomChange(nextZoom, false);
      onPanChange(nextPanX, nextPanY, false);
      return;
    }

    if (event.pointerId !== g.pointerId) return;
    event.preventDefault();

    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;

    if (g.mode === 'done') return;

    if (g.mode === 'longpress') {
      if (Math.hypot(dx, dy) > 18) {
        // Sliding after a long-press cancels the temporary 2x speed.
        g.mode = 'done';
        g.longPressFired = false;
        onLongPressChange(false);
      }
      return;
    }

    if (g.mode === 'pending') {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
      g.moved = true;
      clearPressTimer();
      const horizontal = Math.abs(dx) > Math.abs(dy) * 1.15;
      if (horizontal && seekEnabled && duration > 0) {
        g.mode = 'seek';
      } else {
        const rect = event.currentTarget.getBoundingClientRect();
        const onLeft = g.startX - rect.left < rect.width / 2;
        if (onLeft && brightnessEnabled) {
          g.mode = 'brightness';
          g.startValue = brightness;
        } else if (!onLeft && volumeEnabled) {
          g.mode = 'volume';
          g.startValue = volume;
        } else if (brightnessEnabled) {
          g.mode = 'brightness';
          g.startValue = brightness;
        } else if (volumeEnabled) {
          g.mode = 'volume';
          g.startValue = volume;
        } else if (seekEnabled && duration > 0) {
          g.mode = 'seek';
        } else {
          g.mode = 'done';
          return;
        }
      }
    }

    if (g.mode === 'seek') {
      const target = clamp(
        g.startTime + (dx / g.rectWidth) * g.seekRange,
        0,
        duration > 0 ? duration : g.startTime,
      );
      g.lastTarget = target;
      onSeekScrub(target);
      return;
    }

    if (g.mode === 'brightness') {
      const next = clamp(g.startValue - (dy / g.rectHeight) * 130, 20, 100);
      g.lastValue = next;
      onBrightnessChange(next, false);
      return;
    }

    if (g.mode === 'volume') {
      const next = clamp(g.startValue - (dy / g.rectHeight) * 130, 0, 100);
      g.lastValue = next;
      onVolumeChange(next, false);
    }
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const pointers = pointersRef.current;
    const g = gestureRef.current;
    pointers.delete(event.pointerId);
    if (!g) {
      if (pointers.size === 0) clearPressTimer();
      return;
    }

    if (g.mode === 'pinch') {
      if (pointers.size < 2) {
        onZoomChange(g.lastZoom, true);
        onPanChange(g.lastPanX, g.lastPanY, true);
        g.mode = 'done';
        onInteractionEnd();
      }
      if (pointers.size === 0) {
        clearPressTimer();
        gestureRef.current = null;
      }
      return;
    }

    if (event.pointerId !== g.pointerId) return;
    clearPressTimer();

    if (g.mode === 'longpress') {
      onLongPressChange(false);
      finishAll();
      onInteractionEnd();
      return;
    }

    if (g.mode === 'seek') {
      if (cancelled) onSeekCancel();
      else onSeekCommit(g.lastTarget);
      finishAll();
      onInteractionEnd();
      return;
    }

    if (g.mode === 'brightness') {
      if (cancelled) onBrightnessChange(g.startValue, true);
      else onBrightnessChange(g.lastValue, true);
      finishAll();
      onInteractionEnd();
      return;
    }

    if (g.mode === 'volume') {
      if (cancelled) onVolumeChange(g.startValue, true);
      else onVolumeChange(g.lastValue, true);
      finishAll();
      onInteractionEnd();
      return;
    }

    // Tap / double-tap handling. Single taps are delayed slightly so a
    // double tap on the same zone never leaks a controls toggle.
    if (g.mode === 'pending' && !g.moved && !g.longPressFired && !cancelled) {
      const DOUBLE_TAP_MS = 280;
      const rect = event.currentTarget.getBoundingClientRect();
      const zone = zoneFor(event.clientX, rect);
      const now = Date.now();
      const last = lastTapRef.current;
      finishAll();
      if (doubleTapEnabled && last && now - last.time < DOUBLE_TAP_MS && last.zone === zone) {
        lastTapRef.current = null;
        if (tapTimerRef.current) {
          window.clearTimeout(tapTimerRef.current);
          tapTimerRef.current = null;
        }
        triggerFlash(zone);
        onDoubleTap(zone);
      } else {
        // A pending single tap from another zone (or a slow second tap) fires now.
        if (tapTimerRef.current) {
          window.clearTimeout(tapTimerRef.current);
          tapTimerRef.current = null;
          lastTapRef.current = null;
          onSingleTap();
        }
        if (doubleTapEnabled) {
          lastTapRef.current = { time: now, zone };
          tapTimerRef.current = window.setTimeout(() => {
            tapTimerRef.current = null;
            lastTapRef.current = null;
            onSingleTap();
          }, DOUBLE_TAP_MS);
        } else {
          lastTapRef.current = null;
          onSingleTap();
        }
      }
      onInteractionEnd();
      return;
    }

    finishAll();
  };

  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 z-10 touch-none select-none"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => handlePointerEnd(event, false)}
      onPointerCancel={(event) => handlePointerEnd(event, true)}
      onContextMenu={(event) => event.preventDefault()}
    >
      {flash ? (
        <div
          key={flash.id}
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <div
            className={`absolute top-1/2 flex -translate-y-1/2 items-center justify-center ${
              flash.zone === 'left'
                ? 'left-[16%] -translate-x-1/2'
                : flash.zone === 'right'
                  ? 'right-[16%] translate-x-1/2'
                  : 'left-1/2 -translate-x-1/2'
            }`}
          >
            <span className="player-ripple absolute h-24 w-24 rounded-full bg-white/35" />
            <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm">
              {flash.zone === 'left' ? (
                <RotateCcw className="h-7 w-7" />
              ) : flash.zone === 'right' ? (
                <RotateCw className="h-7 w-7" />
              ) : isPlaying ? (
                <Pause className="h-7 w-7 fill-white" />
              ) : (
                <Play className="h-7 w-7 translate-x-[2px] fill-white" />
              )}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
