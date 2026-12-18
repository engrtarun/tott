// Persistent preferences for the custom Arc-style YouTube embed player.
// Everything lives in localStorage (best-effort) so a viewer's speed,
// aspect ratio, brightness, gestures and display choices survive reloads.

import type { ScreenshotFormat, ScreenshotNameMode } from './player-capture';

export type AspectRatioMode = 'fit' | 'fill' | 'stretch' | 'original' | '16:9';
export type ResumeMode = 'ask' | 'always' | 'off';

export interface PlayerSettings {
  // Playback
  speed: number;
  rememberSpeed: boolean;
  volume: number;
  muted: boolean;
  resumeMode: ResumeMode;
  seekTime: number;
  autoPlayNext: boolean;

  // Video surface
  aspect: AspectRatioMode;
  rememberAspect: boolean;
  brightness: number;
  rememberBrightness: boolean;
  nightMode: boolean;
  mirror: boolean;

  // Play options
  loop: boolean;
  shuffle: boolean;

  // Gesture control
  gesturesEnabled: boolean;
  gestureBrightness: boolean;
  gestureVolume: boolean;
  gestureSeek: boolean;
  gestureDoubleTap: boolean;
  gestureLongPress2x: boolean;
  gesturePinchZoom: boolean;

  // Overlay shown during playback
  displayRemaining: boolean;
  displayClock: boolean;
  displayBattery: boolean;

  // Onboarding
  gestureGuideSeen: boolean;

  // Captions preference (language code, null = off)
  captionsLanguage: string | null;

  // Screenshot output (Arc-style filename + format)
  screenshotNameMode: ScreenshotNameMode;
  screenshotFormat: ScreenshotFormat;

  // Floating pop-up (mini) geometry persisted after drag / resize.
  popupWidth: number | null;
  popupX: number | null;
  popupY: number | null;
}

export const PLAYER_SETTINGS_KEY = 'tott-player-settings-v1';

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  speed: 1,
  rememberSpeed: true,
  volume: 80,
  muted: false,
  resumeMode: 'ask',
  seekTime: 10,
  autoPlayNext: true,

  aspect: 'fit',
  rememberAspect: true,
  brightness: 100,
  rememberBrightness: true,
  nightMode: false,
  mirror: false,

  loop: false,
  shuffle: false,

  gesturesEnabled: true,
  gestureBrightness: true,
  gestureVolume: true,
  gestureSeek: true,
  gestureDoubleTap: true,
  gestureLongPress2x: true,
  gesturePinchZoom: true,

  displayRemaining: false,
  displayClock: false,
  displayBattery: false,

  gestureGuideSeen: false,

  captionsLanguage: null,

  screenshotNameMode: 'time',
  screenshotFormat: 'jpg',

  popupWidth: null,
  popupX: null,
  popupY: null,
};

export const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export const SEEK_TIME_OPTIONS = [5, 10, 15, 30] as const;

export const ASPECT_OPTIONS: { value: AspectRatioMode; label: string; hint: string }[] = [
  { value: 'fit', label: 'Fit', hint: 'Video ko screen me fit kare (letterbox)' },
  { value: 'fill', label: 'Fill', hint: 'Screen bharne ke liye crop / zoom kare' },
  { value: '16:9', label: '16:9', hint: 'Standard widescreen frame' },
  { value: 'original', label: 'Original', hint: 'Player ka default frame' },
  { value: 'stretch', label: 'Stretch', hint: 'Poora viewport stretch kare' },
];

export const RESUME_OPTIONS: { value: ResumeMode; label: string; hint: string }[] = [
  { value: 'ask', label: 'Ask every time', hint: 'Har baar resume ka prompt dikhao' },
  { value: 'always', label: 'Always resume playback', hint: 'Seedha pichhli jagah se chalu karo' },
  { value: 'off', label: 'Always start over', hint: 'Hamesha shuru se chalao' },
];

const QUALITY_LABELS: Record<string, string> = {
  highres: 'Highres (4K+)',
  hd2160: '2160p (4K)',
  hd1440: '1440p',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
  tiny: '144p',
  auto: 'Auto',
  default: 'Auto',
};

export const QUALITY_ORDER = [
  'highres',
  'hd2160',
  'hd1440',
  'hd1080',
  'hd720',
  'large',
  'medium',
  'small',
  'tiny',
] as const;

export function qualityLabel(level: string): string {
  return QUALITY_LABELS[level] ?? level;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Compact countdown for timers/remaining time, e.g. "1:02:10" or "12:04". */
export function formatRemaining(seconds: number): string {
  return formatTime(Math.max(0, seconds));
}

/** Local clock HH:MM from epoch milliseconds. */
export function formatClock(epochMs: number): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  const d = new Date(epochMs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Opacity of the black dim overlay that implements brightness + Night Mode.
 * 100% brightness with night mode off leaves the video untouched.
 */
export function dimOpacity(brightness: number, nightMode: boolean): number {
  const bright = clamp(brightness, 20, 100);
  const fromBrightness = ((100 - bright) / 80) * 0.78;
  const fromNight = nightMode ? 0.42 : 0;
  return clamp(fromBrightness + fromNight, 0, 0.9);
}

function asNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asNullableNumber(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : null;
}

function sanitize(raw: unknown): PlayerSettings {
  const base = DEFAULT_PLAYER_SETTINGS;
  if (!raw || typeof raw !== 'object') return base;
  const input = raw as Partial<Record<keyof PlayerSettings, unknown>>;
  const aspect = ASPECT_OPTIONS.some((o) => o.value === input.aspect)
    ? (input.aspect as AspectRatioMode)
    : base.aspect;
  const resumeMode = RESUME_OPTIONS.some((o) => o.value === input.resumeMode)
    ? (input.resumeMode as ResumeMode)
    : base.resumeMode;
  const seekCandidate = typeof input.seekTime === 'number' ? input.seekTime : base.seekTime;
  const seekTime = (SEEK_TIME_OPTIONS as readonly number[]).includes(seekCandidate)
    ? seekCandidate
    : base.seekTime;
  const captionsLanguage =
    typeof input.captionsLanguage === 'string' && input.captionsLanguage.length > 0
      ? input.captionsLanguage
      : null;
  const screenshotNameMode: ScreenshotNameMode =
    input.screenshotNameMode === 'video' ? 'video' : 'time';
  const screenshotFormat: ScreenshotFormat =
    input.screenshotFormat === 'png' ? 'png' : 'jpg';

  return {
    speed: asNumber(input.speed, base.speed, 0.25, 2),
    rememberSpeed: asBool(input.rememberSpeed, base.rememberSpeed),
    volume: asNumber(input.volume, base.volume, 0, 100),
    muted: asBool(input.muted, base.muted),
    resumeMode,
    seekTime,
    autoPlayNext: asBool(input.autoPlayNext, base.autoPlayNext),

    aspect,
    rememberAspect: asBool(input.rememberAspect, base.rememberAspect),
    brightness: asNumber(input.brightness, base.brightness, 20, 100),
    rememberBrightness: asBool(input.rememberBrightness, base.rememberBrightness),
    nightMode: asBool(input.nightMode, base.nightMode),
    mirror: asBool(input.mirror, base.mirror),

    loop: asBool(input.loop, base.loop),
    shuffle: asBool(input.shuffle, base.shuffle),

    gesturesEnabled: asBool(input.gesturesEnabled, base.gesturesEnabled),
    gestureBrightness: asBool(input.gestureBrightness, base.gestureBrightness),
    gestureVolume: asBool(input.gestureVolume, base.gestureVolume),
    gestureSeek: asBool(input.gestureSeek, base.gestureSeek),
    gestureDoubleTap: asBool(input.gestureDoubleTap, base.gestureDoubleTap),
    gestureLongPress2x: asBool(input.gestureLongPress2x, base.gestureLongPress2x),
    gesturePinchZoom: asBool(input.gesturePinchZoom, base.gesturePinchZoom),

    displayRemaining: asBool(input.displayRemaining, base.displayRemaining),
    displayClock: asBool(input.displayClock, base.displayClock),
    displayBattery: asBool(input.displayBattery, base.displayBattery),

    gestureGuideSeen: asBool(input.gestureGuideSeen, base.gestureGuideSeen),
    captionsLanguage,

    screenshotNameMode,
    screenshotFormat,

    popupWidth: asNullableNumber(input.popupWidth, 120, 4000),
    popupX: asNullableNumber(input.popupX, 0, 1),
    popupY: asNullableNumber(input.popupY, 0, 1),
  };
}

export function loadPlayerSettings(): PlayerSettings {
  if (typeof window === 'undefined') return DEFAULT_PLAYER_SETTINGS;
  try {
    const raw = window.localStorage.getItem(PLAYER_SETTINGS_KEY);
    if (!raw) return DEFAULT_PLAYER_SETTINGS;
    return sanitize(JSON.parse(raw) as unknown);
  } catch {
    return DEFAULT_PLAYER_SETTINGS;
  }
}

export function savePlayerSettings(settings: PlayerSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PLAYER_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private mode / quota: preferences simply won't persist.
  }
}
