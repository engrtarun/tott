'use client';

import React, { useState } from 'react';
import { AudioLines, Copy, ExternalLink, Lock, SlidersVertical, Timer, X } from 'lucide-react';
import {
  ASPECT_OPTIONS,
  QUALITY_ORDER,
  SPEED_OPTIONS,
  formatRemaining,
  formatTime,
  qualityLabel,
  type AspectRatioMode,
} from '@/lib/player-settings';
import { OptionRow, PlayerSheet, ToggleRow } from './PlayerSheet';
import type { CaptionTrack } from './types';
import { youtubeWatchUrl } from './youtube';

const TIMER_MINUTES = [5, 10, 15, 30, 45, 60];

export function SpeedSheet({
  rate,
  rememberSpeed,
  onSelect,
  onToggleRemember,
  onClose,
}: {
  rate: number;
  rememberSpeed: boolean;
  onSelect: (rate: number) => void;
  onToggleRemember: (next: boolean) => void;
  onClose: () => void;
}) {
  return (
    <PlayerSheet
      title="Playback speed"
      subtitle="YouTube embed 0.25x se 2x tak speed support karta hai."
      onClose={onClose}
    >
      <div className="mb-3 flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
        <span className="text-xs font-semibold text-white/55">Current speed</span>
        <span className="text-2xl font-black tabular-nums text-[#ff9800]">{rate}x</span>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {SPEED_OPTIONS.map((speed) => {
          const selected = Math.abs(rate - speed) < 0.001;
          return (
            <button
              key={speed}
              type="button"
              onClick={() => onSelect(speed)}
              aria-pressed={selected}
              className={`h-11 rounded-xl border text-sm font-bold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 ${
                selected
                  ? 'border-[#ff9800] bg-[#ff9800] text-black'
                  : 'border-white/10 bg-white/[0.05] text-white/85 hover:bg-white/10'
              }`}
            >
              {speed}x
            </button>
          );
        })}
      </div>
      <p className="px-1 pt-2 text-[11px] text-white/40">1x = Normal speed</p>
      <div className="mt-2 border-t border-white/10 pt-1">
        <ToggleRow
          label="Remember speed"
          description="Remember speed for all videos."
          checked={rememberSpeed}
          onChange={onToggleRemember}
        />
      </div>
    </PlayerSheet>
  );
}

export function QualitySheet({
  quality,
  available,
  onSelect,
  onClose,
}: {
  quality: string;
  available: string[];
  onSelect: (quality: string) => void;
  onClose: () => void;
}) {
  const detected = available.length > 0;
  const ordered = QUALITY_ORDER.filter((level) => available.includes(level));
  const extra = available.filter((level) => !(QUALITY_ORDER as readonly string[]).includes(level));
  const levels = detected
    ? ['auto', ...ordered, ...extra]
    : ['auto', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small'];

  return (
    <PlayerSheet
      title="Video quality"
      subtitle="Quality sirf YouTube ko suggest ki jaati hai — final pick YouTube karta hai."
      onClose={onClose}
    >
      <div className="space-y-0.5">
        {levels.map((level) => (
          <OptionRow
            key={level}
            label={qualityLabel(level)}
            hint={
              level === 'auto'
                ? 'YouTube khud best quality chunti hai'
                : level === quality
                  ? 'Currently selected'
                  : undefined
            }
            selected={quality === level}
            onClick={() => onSelect(level)}
          />
        ))}
      </div>
      {!detected ? (
        <p className="mt-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-white/45">
          Video ke available quality levels abhi detect nahi hue, isliye common list dikhayi gayi
          hai. Embed playback par ye sirf suggestion ki tarah jaati hai.
        </p>
      ) : null}
    </PlayerSheet>
  );
}

export function CaptionsSheet({
  selectedLanguage,
  tracks,
  supported,
  onSelect,
  onClose,
}: {
  selectedLanguage: string | null;
  tracks: CaptionTrack[];
  supported: boolean;
  onSelect: (languageCode: string | null) => void;
  onClose: () => void;
}) {
  return (
    <PlayerSheet
      title="Captions"
      subtitle="YouTube captions on/off karein. Font, size ya color styling embed me possible nahi hai."
      onClose={onClose}
    >
      <div className="space-y-0.5">
        <OptionRow
          label="Off"
          hint="Captions band karein"
          selected={selectedLanguage === null}
          onClick={() => onSelect(null)}
        />
        {tracks.map((track) => (
          <OptionRow
            key={`${track.languageCode}-${track.kind ?? 'manual'}`}
            label={track.displayName || track.languageName || track.languageCode}
            hint={
              track.kind === 'asr'
                ? `Auto-generated · ${track.languageCode}`
                : track.languageCode
            }
            selected={selectedLanguage === track.languageCode}
            onClick={() => onSelect(track.languageCode)}
          />
        ))}
      </div>
      <p className="mt-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-white/45">
        {!supported
          ? 'Is browser/video me caption track list nahi mili. YouTube ke andar wala CC control tab bhi kaam karta hai.'
          : tracks.length === 0
            ? 'Is video ke liye koi caption track nahi mila — video me captions nahi hain ya YouTube ne list nahi di.'
            : 'Track select karte hi YouTube captions apply karne ki koshish karta hai.'}
      </p>
    </PlayerSheet>
  );
}

export function TimerSheet({
  mode,
  remaining,
  totalMinutes,
  onStart,
  onEndOfVideo,
  onTurnOff,
  onClose,
}: {
  mode: 'off' | 'duration' | 'end';
  remaining: number;
  totalMinutes: number;
  onStart: (minutes: number) => void;
  onEndOfVideo: () => void;
  onTurnOff: () => void;
  onClose: () => void;
}) {
  return (
    <PlayerSheet title="Timer" subtitle="Sleep timer — playback apne aap pause ho jayega." onClose={onClose}>
      {mode !== 'off' ? (
        <div className="mb-3 flex items-center gap-3 rounded-2xl border border-[#ff9800]/35 bg-[#ff9800]/10 px-3.5 py-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#ff9800]/20 text-[#ffd08a]">
            <Timer className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#ffd08a]">
              {mode === 'end'
                ? 'Video end hone par playback rukega'
                : `Playback ${formatRemaining(remaining)} me ruk jayega`}
            </p>
            <p className="mt-0.5 text-[11px] text-white/45">
              {mode === 'end' ? 'Stop at the end of the video.' : 'Timer chalu hai — off karne ke liye Off chunein.'}
            </p>
          </div>
        </div>
      ) : null}

      <OptionRow label="Off" hint="Timer turned off." selected={mode === 'off'} onClick={onTurnOff} />

      <div className="grid grid-cols-3 gap-2 px-1 pb-2 pt-1">
        {TIMER_MINUTES.map((minutes) => {
          const selected = mode === 'duration' && totalMinutes === minutes;
          return (
            <button
              key={minutes}
              type="button"
              onClick={() => onStart(minutes)}
              aria-pressed={selected}
              className={`h-11 rounded-xl border text-sm font-bold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 ${
                selected
                  ? 'border-[#ff9800] bg-[#ff9800] text-black'
                  : 'border-white/10 bg-white/[0.05] text-white/85 hover:bg-white/10'
              }`}
            >
              {minutes} min
            </button>
          );
        })}
      </div>

      <OptionRow
        label="End of video"
        hint="Stop at the end of the video."
        selected={mode === 'end'}
        onClick={onEndOfVideo}
      />
    </PlayerSheet>
  );
}

export function AbRepeatSheet({
  currentTime,
  duration,
  a,
  b,
  onSetA,
  onSetB,
  onClear,
  onClose,
}: {
  currentTime: number;
  duration: number;
  a: number | null;
  b: number | null;
  onSetA: () => void;
  onSetB: () => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const active = a !== null && b !== null && b > a;
  const canSetB = a !== null && currentTime > a + 0.5;
  const safeDuration = duration > 0 ? duration : 0;

  return (
    <PlayerSheet
      title="AB Repeat"
      subtitle="A aur B ke beech ka hissa baar-baar loop hoga — jaise Arc Player me."
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl border border-[#ff9800]/35 bg-[#ff9800]/[0.08] px-3.5 py-3">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[#ff9800] text-[11px] font-black text-black">
            A
          </span>
          <p className="mt-1.5 text-lg font-black tabular-nums text-white">
            {a !== null ? formatTime(a) : '--:--'}
          </p>
          <p className="text-[11px] text-white/45">Start point</p>
        </div>
        <div className="rounded-2xl border border-[#a855f7]/35 bg-[#a855f7]/[0.08] px-3.5 py-3">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[#a855f7] text-[11px] font-black text-white">
            B
          </span>
          <p className="mt-1.5 text-lg font-black tabular-nums text-white">
            {b !== null ? formatTime(b) : '--:--'}
          </p>
          <p className="text-[11px] text-white/45">End point</p>
        </div>
      </div>

      {active ? (
        <p className="mt-2.5 rounded-xl border border-[#a855f7]/30 bg-[#a855f7]/10 px-3 py-2 text-[11px] font-semibold text-[#d8b4fe]">
          A–B repeat active hai: {formatTime(a ?? 0)} → {formatTime(b ?? 0)}
        </p>
      ) : (
        <p className="mt-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-white/45">
          Pehle A set karein, phir video ko aage le jaakar B set karein. Abhi position:{' '}
          <span className="font-bold tabular-nums text-white/80">{formatTime(currentTime)}</span>
          {safeDuration > 0 ? ` / ${formatTime(safeDuration)}` : ''}
        </p>
      )}

      <div className="mt-3 space-y-2">
        <button
          type="button"
          onClick={onSetA}
          className="flex h-12 w-full items-center justify-between rounded-2xl border border-[#ff9800]/45 bg-[#ff9800]/10 px-4 text-sm font-bold text-[#ffd08a] transition-colors hover:bg-[#ff9800]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
        >
          <span>Set A at current time</span>
          <span className="tabular-nums text-xs text-white/55">{formatTime(currentTime)}</span>
        </button>
        <button
          type="button"
          onClick={onSetB}
          disabled={!canSetB}
          className="flex h-12 w-full items-center justify-between rounded-2xl border border-[#a855f7]/45 bg-[#a855f7]/10 px-4 text-sm font-bold text-[#d8b4fe] transition-colors hover:bg-[#a855f7]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a855f7]/70 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span>Set B at current time</span>
          <span className="tabular-nums text-xs text-white/55">{formatTime(currentTime)}</span>
        </button>
        {!canSetB ? (
          <p className="px-1 text-[11px] text-white/40">
            {a === null
              ? 'B set karne se pehle A set karein.'
              : 'Video ko A ke aage le jaakar B set karein.'}
          </p>
        ) : null}
        {a !== null || b !== null ? (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-2xl px-4 py-2.5 text-xs font-bold text-white/55 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          >
            <X className="h-3.5 w-3.5" /> Clear A–B repeat
          </button>
        ) : null}
      </div>
    </PlayerSheet>
  );
}

export function AspectSheet({
  aspect,
  onSelect,
  onClose,
}: {
  aspect: AspectRatioMode;
  onSelect: (aspect: AspectRatioMode) => void;
  onClose: () => void;
}) {
  return (
    <PlayerSheet
      title="Aspect ratio"
      subtitle="Fill/Stretch ka asar fullscreen aur popup layout me dikhta hai."
      onClose={onClose}
    >
      <div className="space-y-0.5">
        {ASPECT_OPTIONS.map((option) => (
          <OptionRow
            key={option.value}
            label={option.label}
            hint={option.hint}
            selected={aspect === option.value}
            onClick={() => onSelect(option.value)}
          />
        ))}
      </div>
    </PlayerSheet>
  );
}

function NativeOnlySheetActions({
  videoId,
  onCopyLink,
}: {
  videoId: string;
  onCopyLink: () => void;
}) {
  return (
    <div className="grid gap-2">
      <a
        href={youtubeWatchUrl(videoId)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#ff9800] text-sm font-bold text-black transition-colors hover:bg-[#ffb133] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        <ExternalLink className="h-4 w-4" /> YouTube par kholein
      </a>
      <button
        type="button"
        onClick={onCopyLink}
        className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full border border-white/20 text-sm font-bold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
      >
        <Copy className="h-4 w-4" /> Link copy karein
      </button>
    </div>
  );
}

export function AudioSheet({
  videoId,
  onCopyLink,
  onClose,
}: {
  videoId: string;
  onCopyLink: () => void;
  onClose: () => void;
}) {
  return (
    <PlayerSheet
      title="Audio"
      subtitle="Multi-audio tracks (English, Hindi, etc.) aur sync offset sirf YouTube ke apne player me milte hain."
      onClose={onClose}
      footer={<NativeOnlySheetActions videoId={videoId} onCopyLink={onCopyLink} />}
    >
      <div className="flex items-start gap-3 rounded-2xl border border-dashed border-white/12 bg-white/[0.025] p-3.5">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-white/45">
          <Lock className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-white/85">
            <AudioLines className="h-4 w-4 text-[#ff9800]" /> Track switch web embed me locked hai
          </p>
          <p className="mt-1 text-xs leading-relaxed text-white/45">
            YouTube IFrame API audio tracks ya synchronization offset control expose nahi karta.
            Cross-origin embed ke andar audio track badalna Arc Player ke native decoder jaisa yahan
            possible nahi hai - isliye hum fake radio buttons nahi dikhate.
          </p>
        </div>
      </div>

      <div className="mt-2 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/40">
          YouTube par aise badlein
        </p>
        <ol className="mt-2 space-y-2 text-xs leading-relaxed text-white/65">
          <li>1. Neeche &ldquo;YouTube par kholein&rdquo; dabayein.</li>
          <li>2. Player ke gear icon me Audio track option chunein.</li>
          <li>3. Hindi / English jaise available track par switch karein.</li>
        </ol>
      </div>

      <p className="mt-2.5 px-1 text-[11px] leading-relaxed text-white/35">
        Captions, playback speed, quality aur seek controls is custom player me directly available
        hain.
      </p>
    </PlayerSheet>
  );
}

export function EqualizerSheet({
  videoId,
  onCopyLink,
  onClose,
}: {
  videoId: string;
  onCopyLink: () => void;
  onClose: () => void;
}) {
  const nativeFeatures = [
    'Presets (Normal, Rock, Jazz...)',
    '5-band equalizer sliders',
    'Reverb presets',
    'Virtualizer surround',
    'Bass boost',
  ];
  return (
    <PlayerSheet
      title="Equalizer"
      subtitle="Equalizer sirf Arc ke native Android player (AudioFX) me chalta hai."
      onClose={onClose}
      footer={<NativeOnlySheetActions videoId={videoId} onCopyLink={onCopyLink} />}
    >
      <div className="flex items-start gap-3 rounded-2xl border border-dashed border-white/12 bg-white/[0.025] p-3.5">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-white/45">
          <Lock className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-white/85">
            <SlidersVertical className="h-4 w-4 text-[#ff9800]" /> Web Audio equalizer possible nahi
          </p>
          <p className="mt-1 text-xs leading-relaxed text-white/45">
            YouTube embed cross-origin iframe me chalta hai, isliye browser uska audio stream Web
            Audio API me nahi de sakta. Equalizer, bass boost ya virtualizer apply karne ke liye
            native player ya device equalizer hi kaam karega.
          </p>
        </div>
      </div>

      <div className="mt-2 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/40">
          Native Arc Player me available
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {nativeFeatures.map((feature) => (
            <span
              key={feature}
              className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-white/12 px-2.5 py-1 text-[11px] font-semibold text-white/40"
            >
              <Lock className="h-3 w-3" /> {feature}
            </span>
          ))}
        </div>
        <p className="mt-2.5 text-xs leading-relaxed text-white/50">
          Android/Windows system equalizer se device ka audio tune karein, ya YouTube app me native
          playback use karein. Hum fake sliders dikha kar equalizer working hone ka dawa nahi karte.
        </p>
      </div>
    </PlayerSheet>
  );
}

export function PropertiesSheet({
  rows,
  videoId,
  onCopyLink,
  onClose,
}: {
  rows: { label: string; value: string }[];
  videoId: string;
  onCopyLink: () => void;
  onClose: () => void;
}) {
  return (
    <PlayerSheet
      title="Properties"
      onClose={onClose}
      footer={
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCopyLink}
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-[#ff9800] text-sm font-bold text-black transition-colors hover:bg-[#ffb133] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
          >
            <Copy className="h-4 w-4" /> Copy link
          </button>
          <a
            href={youtubeWatchUrl(videoId)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full border border-white/20 text-sm font-bold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <ExternalLink className="h-4 w-4" /> Open in YouTube
          </a>
        </div>
      }
    >
      <dl className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
        {rows.map((row, index) => (
          <div
            key={row.label}
            className={`flex items-start justify-between gap-4 px-4 py-3 ${
              index > 0 ? 'border-t border-white/[0.06]' : ''
            }`}
          >
            <dt className="shrink-0 text-xs font-semibold text-white/45">{row.label}</dt>
            <dd className="min-w-0 break-words text-right text-xs font-semibold text-white/90">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2.5 px-1 text-[11px] leading-relaxed text-white/35">
        Note: Local file features (rename, delete, equalizer, decoder) YouTube stream par applicable
        nahi hote.
      </p>
    </PlayerSheet>
  );
}

export function FeedbackSheet({
  videoId,
  errorCode,
  onCopy,
  onClose,
}: {
  videoId: string;
  errorCode?: number | null;
  onCopy: (message: string) => void;
  onClose: () => void;
}) {
  const [message, setMessage] = useState('');
  return (
    <PlayerSheet
      title="Feedback"
      subtitle="Issue ya suggestion likhein — details copy karke support ko bhej sakte hain."
      onClose={onClose}
      footer={
        <button
          type="button"
          onClick={() => onCopy(message.trim())}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#ff9800] text-sm font-bold text-black transition-colors hover:bg-[#ffb133] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        >
          <Copy className="h-4 w-4" /> Copy feedback
        </button>
      }
    >
      <textarea
        rows={4}
        value={message}
        onChange={(event) => setMessage(event.target.value)}
        placeholder="Kya problem aayi ya kya feature chahiye? (optional)"
        aria-label="Feedback message"
        className="w-full resize-none rounded-2xl border border-white/10 bg-white/[0.04] p-3.5 text-sm leading-relaxed text-white placeholder:text-white/30 focus:border-[#ff9800]/60 focus:outline-none focus:ring-1 focus:ring-[#ff9800]/40"
      />
      <div className="mt-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-3 text-[11px] leading-relaxed text-white/50">
        <p>
          Video ID: <span className="font-semibold text-white/80">{videoId || '—'}</span>
        </p>
        <p>
          Player error: <span className="font-semibold text-white/80">{errorCode ?? 'None'}</span>
        </p>
        <p className="mt-1 text-white/35">
          Copy karne par message, video id, page link aur browser details clipboard me aa jayengi.
        </p>
      </div>
    </PlayerSheet>
  );
}
