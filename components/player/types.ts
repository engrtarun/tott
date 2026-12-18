import type { AspectRatioMode, ResumeMode } from '@/lib/player-settings';

export type PlayerMode = 'movie' | 'trailer' | 'saved';

export interface PlayerItem {
  /** Stable key inside the queue. */
  key: string;
  youtubeId: string;
  title: string;
  subtitle?: string;
  mode: PlayerMode;
  /** Watch-history id for movies (omit for trailers / library extras). */
  watchId?: string;
  poster?: string;
  tags?: string[];
}

export type PlayerSheetId =
  | 'playOptions'
  | 'speed'
  | 'quality'
  | 'captions'
  | 'audio'
  | 'equalizer'
  | 'timer'
  | 'abRepeat'
  | 'aspect'
  | 'properties'
  | 'settings'
  | 'playlist'
  | 'feedback'
  | null;

export interface CaptionTrack {
  languageCode: string;
  languageName?: string;
  displayName?: string;
  kind?: string;
}

export interface GestureHud {
  id: number;
  kind: 'seek' | 'brightness' | 'volume' | 'speed' | 'zoom' | 'flash' | 'info';
  text: string;
  progress?: number;
}

export interface SleepTimerState {
  mode: 'off' | 'duration' | 'end';
  /** Epoch ms when a duration timer expires. */
  endsAt: number | null;
  /** Seconds left for display (updated by the ticker). */
  remaining: number;
  /** Total minutes chosen, used to draw/describe the active timer. */
  totalMinutes: number;
}

export interface ResumePromptState {
  seconds: number;
}

export interface PlayerQueueProps {
  /** Optional extra items appended to the built-in movie/trailer queue. */
  queue?: PlayerItem[];
  youtubeId: string;
  title: string;
  trailerId?: string;
  watchId?: string;
  poster?: string;
  tags?: string[];
  initialMode: 'movie' | 'trailer';
}

export type { AspectRatioMode, ResumeMode };
