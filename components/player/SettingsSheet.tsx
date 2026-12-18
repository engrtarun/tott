'use client';

import React from 'react';
import { Hand, RotateCcw, Sun } from 'lucide-react';
import {
  ASPECT_OPTIONS,
  RESUME_OPTIONS,
  SEEK_TIME_OPTIONS,
  type AspectRatioMode,
  type PlayerSettings,
  type ResumeMode,
} from '@/lib/player-settings';
import { OptionRow, PlayerSheet, SectionLabel, ToggleRow } from './PlayerSheet';

export default function SettingsSheet({
  settings,
  brightness,
  aspect,
  onUpdate,
  onBrightnessChange,
  onAspectChange,
  onReplayGuide,
  onReset,
  onClose,
}: {
  settings: PlayerSettings;
  brightness: number;
  aspect: AspectRatioMode;
  onUpdate: (patch: Partial<PlayerSettings>) => void;
  onBrightnessChange: (value: number) => void;
  onAspectChange: (mode: AspectRatioMode) => void;
  onReplayGuide: () => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const subToggleClass = settings.gesturesEnabled ? '' : 'opacity-45';

  return (
    <PlayerSheet
      title="Player settings"
      subtitle="Preferences is device par save rehti hain — bilkul Arc Player ki tarah."
      onClose={onClose}
    >
      <SectionLabel>Playback</SectionLabel>
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-2 py-1">
        <p className="px-2 pt-2 text-sm font-semibold text-white/95">Resume playback</p>
        <div className="-mx-1">
          {RESUME_OPTIONS.map((option) => (
            <OptionRow
              key={option.value}
              label={option.label}
              hint={option.hint}
              selected={settings.resumeMode === option.value}
              onClick={() => onUpdate({ resumeMode: option.value as ResumeMode })}
            />
          ))}
        </div>
      </div>

      <div className="mt-2 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
        <p className="text-sm font-semibold text-white/95">Double-tap seek time</p>
        <p className="mt-0.5 text-xs text-white/45">Double-tap par kitne seconds aage/peeche jump ho.</p>
        <div className="mt-2.5 grid grid-cols-4 gap-2">
          {SEEK_TIME_OPTIONS.map((seconds) => {
            const selected = settings.seekTime === seconds;
            return (
              <button
                key={seconds}
                type="button"
                onClick={() => onUpdate({ seekTime: seconds })}
                aria-pressed={selected}
                className={`h-10 rounded-xl border text-sm font-bold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 ${
                  selected
                    ? 'border-[#ff9800] bg-[#ff9800] text-black'
                    : 'border-white/10 bg-white/[0.05] text-white/85 hover:bg-white/10'
                }`}
              >
                {seconds}s
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-1 rounded-2xl border border-white/10 bg-white/[0.03] px-3">
        <ToggleRow
          label="Remember speed"
          description="Remember speed for all videos."
          checked={settings.rememberSpeed}
          onChange={(next) => onUpdate({ rememberSpeed: next })}
        />
        <div className="h-px bg-white/[0.06]" />
        <ToggleRow
          label="Autoplay next"
          description="When turned off, exit the playback after video ends."
          checked={settings.autoPlayNext}
          onChange={(next) => onUpdate({ autoPlayNext: next })}
        />
      </div>

      <SectionLabel>Display</SectionLabel>
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
        <p className="text-sm font-semibold text-white/95">Aspect ratio</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {ASPECT_OPTIONS.map((option) => {
            const selected = aspect === option.value;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => onAspectChange(option.value)}
                aria-pressed={selected}
                title={option.hint}
                className={`h-10 rounded-xl border px-3.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 ${
                  selected
                    ? 'border-[#ff9800] bg-[#ff9800] text-black'
                    : 'border-white/10 bg-white/[0.05] text-white/85 hover:bg-white/10'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <ToggleRow
          label="Remember aspect ratio"
          description="Remember aspect ratio for all videos."
          checked={settings.rememberAspect}
          onChange={(next) => onUpdate({ rememberAspect: next })}
        />
      </div>

      <div className="mt-2 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-white/95">
            <Sun className="h-4 w-4 text-[#ffd08a]" /> Brightness
          </span>
          <span className="text-xs font-bold tabular-nums text-[#ffd08a]">{Math.round(brightness)}%</span>
        </div>
        <input
          type="range"
          min={20}
          max={100}
          step={1}
          value={Math.round(brightness)}
          onChange={(event) => onBrightnessChange(Number(event.target.value))}
          aria-label="Brightness"
          className="mt-2.5 h-1.5 w-full cursor-pointer accent-[#ff9800]"
        />
        <ToggleRow
          label="Remember brightness"
          description="Off par har naye video me brightness 100% se shuru hogi."
          checked={settings.rememberBrightness}
          onChange={(next) => onUpdate({ rememberBrightness: next })}
        />
        <div className="h-px bg-white/[0.06]" />
        <ToggleRow
          label="Night mode"
          description="Video par dim night overlay lagao."
          checked={settings.nightMode}
          onChange={(next) => onUpdate({ nightMode: next })}
        />
        <div className="h-px bg-white/[0.06]" />
        <ToggleRow
          label="Mirror"
          description="Video ko horizontally flip karein."
          checked={settings.mirror}
          onChange={(next) => onUpdate({ mirror: next })}
        />
      </div>

      <SectionLabel>Screenshot</SectionLabel>
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-1">
        <OptionRow
          label="System time"
          hint="Screenshot_20261218-153045"
          selected={settings.screenshotNameMode === 'time'}
          onClick={() => onUpdate({ screenshotNameMode: 'time' })}
        />
        <div className="h-px bg-white/[0.06]" />
        <OptionRow
          label="Video name and playback time"
          hint="Screenshot_Movie-000512"
          selected={settings.screenshotNameMode === 'video'}
          onClick={() => onUpdate({ screenshotNameMode: 'video' })}
        />
        <div className="h-px bg-white/[0.06]" />
        <div className="flex items-center gap-2 px-3 py-3">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white/95">Format</span>
            <span className="mt-0.5 block text-xs text-white/45">
              {settings.screenshotFormat === 'png'
                ? 'Lossless PNG - badi file'
                : 'JPG 90% quality - chhoti file'}
            </span>
          </span>
          {(['jpg', 'png'] as const).map((format) => {
            const selected = settings.screenshotFormat === format;
            return (
              <button
                key={format}
                type="button"
                onClick={() => onUpdate({ screenshotFormat: format })}
                aria-pressed={selected}
                className={`h-9 rounded-xl border px-3.5 text-xs font-bold uppercase transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 ${
                  selected
                    ? 'border-[#ff9800] bg-[#ff9800] text-black'
                    : 'border-white/10 bg-white/[0.05] text-white/85 hover:bg-white/10'
                }`}
              >
                {format}
              </button>
            );
          })}
        </div>
        <div className="h-px bg-white/[0.06]" />
        <p className="px-3 py-2.5 text-[11px] leading-relaxed text-white/35">
          Screenshot current tab ka video frame capture karke player area crop karta hai (desktop
          Chrome/Edge). Camera icon dabane par tab share prompt aayega.
        </p>
      </div>

      <SectionLabel>Display during playback</SectionLabel>
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3">
        <ToggleRow
          label="Remaining Time"
          description="Controls chhupne par bacha hua time dikhao."
          checked={settings.displayRemaining}
          onChange={(next) => onUpdate({ displayRemaining: next })}
        />
        <div className="h-px bg-white/[0.06]" />
        <ToggleRow
          label="Clock"
          description="Current clock time overlay me dikhao."
          checked={settings.displayClock}
          onChange={(next) => onUpdate({ displayClock: next })}
        />
        <div className="h-px bg-white/[0.06]" />
        <ToggleRow
          label="Battery Percentage"
          description="Device battery % overlay me dikhao (supported browsers)."
          checked={settings.displayBattery}
          onChange={(next) => onUpdate({ displayBattery: next })}
        />
      </div>

      <SectionLabel>Gesture control</SectionLabel>
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3">
        <ToggleRow
          label="Gesture control"
          description="Turn on or off gesture controls for brightness, volume, etc."
          checked={settings.gesturesEnabled}
          onChange={(next) => onUpdate({ gesturesEnabled: next })}
        />
        <div className="h-px bg-white/[0.06]" />
        <div className={subToggleClass}>
          <ToggleRow
            label="Brightness drag (left side)"
            checked={settings.gestureBrightness}
            onChange={(next) => onUpdate({ gestureBrightness: next })}
          />
          <div className="h-px bg-white/[0.06]" />
          <ToggleRow
            label="Volume drag (right side)"
            checked={settings.gestureVolume}
            onChange={(next) => onUpdate({ gestureVolume: next })}
          />
          <div className="h-px bg-white/[0.06]" />
          <ToggleRow
            label="Swipe to seek"
            checked={settings.gestureSeek}
            onChange={(next) => onUpdate({ gestureSeek: next })}
          />
          <div className="h-px bg-white/[0.06]" />
          <ToggleRow
            label="Double-tap seek / play-pause"
            checked={settings.gestureDoubleTap}
            onChange={(next) => onUpdate({ gestureDoubleTap: next })}
          />
          <div className="h-px bg-white/[0.06]" />
          <ToggleRow
            label="Long press 2x speed"
            checked={settings.gestureLongPress2x}
            onChange={(next) => onUpdate({ gestureLongPress2x: next })}
          />
          <div className="h-px bg-white/[0.06]" />
          <ToggleRow
            label="Pinch to zoom & pan"
            checked={settings.gesturePinchZoom}
            onChange={(next) => onUpdate({ gesturePinchZoom: next })}
          />
        </div>
      </div>

      <div className="mt-2 flex flex-col gap-2">
        <button
          type="button"
          onClick={onReplayGuide}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] text-sm font-bold text-white/85 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
        >
          <Hand className="h-4 w-4" /> Gesture guide dobara dekhein
        </button>
        <button
          type="button"
          onClick={onReset}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-red-400/20 bg-red-500/[0.06] text-sm font-bold text-red-300/85 transition-colors hover:bg-red-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60"
        >
          <RotateCcw className="h-4 w-4" /> Reset player settings
        </button>
      </div>
    </PlayerSheet>
  );
}
