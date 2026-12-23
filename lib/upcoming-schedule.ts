// Pure rules for "Next on ToTT": IST schedule math, Groq slate parsing,
// verification gate, strip selection and queue normalization.
//
// Only pure relative imports (no I/O), so `node --test` can load this module
// directly. lib/upcoming-store.ts owns storage, lib/upcoming-planner.ts owns
// Groq + YouTube lookups, lib/upcoming-publish.ts owns publishing.

import { validateCandidateTitle } from "./upcoming-quality.ts";

export type UpcomingStatus = "scheduled" | "published" | "cancelled" | "failed";

export type UpcomingSettings = {
  /** Cron-driven daily slate preparation. */
  autoPrepare: boolean;
  /** Cron/lazy publishing at the scheduled drop time. */
  autoPublish: boolean;
  /** IST hour (0-23) when the prepared slate goes live. */
  dropHourIst: number;
  /** IST hour (0-23) from which the hourly cron may prepare the next slate. */
  prepareHourIst: number;
  /** Movies prepared per daily drop (7-8; minimum 7-title slate). */
  batchSize: number;
};

export const DEFAULT_UPCOMING_SETTINGS: UpcomingSettings = {
  autoPrepare: true,
  autoPublish: true,
  dropHourIst: 8,
  prepareHourIst: 9,
  batchSize: 7,
};

export const MIN_BATCH_SIZE = 7;
export const MAX_BATCH_SIZE = 8;

/** 9:16 vertical poster: width/height ≈ 0.5625 (accepts small model rounding). */
export const POSTER_TARGET_RATIO = 9 / 16;
export const POSTER_RATIO_TOLERANCE = 0.045;

export function isNineSixteenPoster(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return false;
  }
  if (width < 180 || height < 320 || height <= width) return false;
  return Math.abs(width / height - POSTER_TARGET_RATIO) <= POSTER_RATIO_TOLERANCE;
}
export const LIVE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const TERMINAL_ITEM_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_RUNS = 30;
export const IST_OFFSET_MS = 330 * 60 * 1000;

export const RAIL_TAGS = [
  "Christmas",
  "Hollywood",
  "Haryanvi",
  "Korean",
  "Bold Animated",
  "Bollywood Classics",
] as const;
export const ALLOWED_STATUSES: UpcomingStatus[] = [
  "scheduled",
  "published",
  "cancelled",
  "failed",
];

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/* -------------------------------------------------------------------------- */
/* Settings + normalization                                                    */
/* -------------------------------------------------------------------------- */

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  if (!Number.isFinite(parsed)) return fallback;
  const rounded = Math.round(parsed);
  return Math.max(min, Math.min(max, rounded));
}

export function normalizeUpcomingSettings(value: unknown): UpcomingSettings {
  const raw =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return {
    autoPrepare: raw.autoPrepare !== false,
    autoPublish: raw.autoPublish !== false,
    dropHourIst: clampInt(raw.dropHourIst, 0, 23, DEFAULT_UPCOMING_SETTINGS.dropHourIst),
    prepareHourIst: clampInt(
      raw.prepareHourIst,
      0,
      23,
      DEFAULT_UPCOMING_SETTINGS.prepareHourIst,
    ),
    batchSize: clampInt(
      raw.batchSize,
      MIN_BATCH_SIZE,
      MAX_BATCH_SIZE,
      DEFAULT_UPCOMING_SETTINGS.batchSize,
    ),
  };
}

/* -------------------------------------------------------------------------- */
/* IST calendar math                                                           */
/* -------------------------------------------------------------------------- */

function toDateMs(value: Date | number | string): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return Date.parse(value);
}

export function istParts(value: Date | number | string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const ms = toDateMs(value);
  const date = new Date((Number.isFinite(ms) ? ms : 0) + IST_OFFSET_MS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
  };
}

/** Whole IST calendar days since the epoch (safe for day-diff math). */
export function istDayNumber(value: Date | number | string): number {
  const ms = toDateMs(value);
  return Math.floor(((Number.isFinite(ms) ? ms : 0) + IST_OFFSET_MS) / 86_400_000);
}

export function istHour(value: Date | number | string): number {
  return istParts(value).hour;
}

/** UTC instant for an IST wall-clock time (India has no DST). */
export function istInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0,
): Date {
  return new Date(Date.UTC(year, month - 1, day, hour, minute, 0, 0) - IST_OFFSET_MS);
}

/**
 * The next daily drop at `dropHourIst` IST, strictly after `now`.
 * 09:00 IST on day D -> tomorrow 08:00 IST (the default day-ahead plan).
 */
export function nextDropAt(now: Date | number | string, dropHourIst: number): Date {
  const ms = toDateMs(now);
  const current = Number.isFinite(ms) ? ms : Date.now();
  const p = istParts(current);
  const today = istInstant(p.year, p.month, p.day, dropHourIst, 0);
  if (today.getTime() > current) return today;
  return istInstant(p.year, p.month, p.day + 1, dropHourIst, 0);
}

export function ordinal(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}TH`;
  switch (day % 10) {
    case 1:
      return `${day}ST`;
    case 2:
      return `${day}ND`;
    case 3:
      return `${day}RD`;
    default:
      return `${day}TH`;
  }
}

export function formatHourIst(hour: number, minute = 0): string {
  const safeHour = ((Math.trunc(hour) % 24) + 24) % 24;
  const twelve = safeHour % 12 === 0 ? 12 : safeHour % 12;
  const suffix = safeHour < 12 ? "AM" : "PM";
  const mins = Math.trunc(minute) === 0 ? "00" : String(Math.abs(Math.trunc(minute)) % 60).padStart(2, "0");
  return `${twelve}:${mins} ${suffix}`;
}

export function premiereLabel(publishAt: string | number | Date, now: string | number | Date): string {
  const publishMs = toDateMs(publishAt);
  const nowMs = toDateMs(now);
  if (!Number.isFinite(publishMs)) return "PREMIERES SOON";
  const diff = istDayNumber(publishMs) - istDayNumber(nowMs);
  if (diff <= 0) return "PREMIERES TODAY";
  if (diff === 1) return "PREMIERES TOMORROW";
  const p = istParts(publishMs);
  return `PREMIERES ${ordinal(p.day)} ${MONTHS[p.month - 1].toUpperCase()}`;
}

/** "8:00 AM IST" clock of the drop instant in IST. */
export function dropClockLabel(publishAt: string | number | Date): string {
  const ms = toDateMs(publishAt);
  if (!Number.isFinite(ms)) return "";
  const p = istParts(ms);
  return `${formatHourIst(p.hour, p.minute)} IST`;
}

/** "PREMIERES TOMORROW · 8:00 AM IST" for poster labels. */
export function premiereLine(publishAt: string | number | Date, now: string | number | Date): string {
  const clock = dropClockLabel(publishAt);
  const label = premiereLabel(publishAt, now);
  return clock ? `${label} · ${clock}` : label;
}

/** "17 Dec 2026, 8:00 AM IST" */
export function formatIstDateTime(value: string | number | Date): string {
  const ms = toDateMs(value);
  if (!Number.isFinite(ms)) return "—";
  const p = istParts(ms);
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}, ${formatHourIst(p.hour, p.minute)} IST`;
}

/** Short "17 Dec" label. */
export function formatIstDate(value: string | number | Date): string {
  const ms = toDateMs(value);
  if (!Number.isFinite(ms)) return "—";
  const p = istParts(ms);
  return `${p.day} ${MONTHS[p.month - 1]}`;
}

export function countdownParts(remainingMs: number): {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  return {
    days: Math.floor(totalSeconds / 86_400),
    hours: Math.floor((totalSeconds % 86_400) / 3600),
    minutes: Math.floor((totalSeconds % 3600) / 60),
    seconds: totalSeconds % 60,
  };
}

/** "12h 04m" / "1d 03h 20m" / "under a minute". */
export function formatCountdown(remainingMs: number): string {
  const { days, hours, minutes } = countdownParts(remainingMs);
  if (days > 0) return `${days}d ${String(hours).padStart(2, "0")}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m`;
  return "under a minute";
}

/** Ticking "HH:MM:SS" (25:04:33 when over 24h). */
export function formatCountdownClock(remainingMs: number): string {
  const { days, hours, minutes, seconds } = countdownParts(remainingMs);
  const totalHours = days * 24 + hours;
  return `${String(totalHours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/* -------------------------------------------------------------------------- */
/* Slate parsing + text helpers                                                */
/* -------------------------------------------------------------------------- */

export function titleKey(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\u0900-\u097F]+/g, "");
}

export function slugifyTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

export function sanitizeQuality(value: unknown): string {
  if (typeof value !== "string") return "HD";
  const lower = value.trim().toLowerCase();
  if (/(4k|2160)/.test(lower)) return "4K";
  if (/1080/.test(lower)) return "1080p";
  if (/720/.test(lower)) return "720p";
  return "HD";
}

export function normalizeRailTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const lower = entry.trim().toLowerCase();
    const match = RAIL_TAGS.find((tag) => tag.toLowerCase() === lower);
    if (match && !seen.has(match)) {
      seen.add(match);
      tags.push(match);
    }
  }
  return tags;
}

export type UpcomingCandidate = {
  title: string;
  year: string;
  description: string;
  language: string;
  genre: string;
  quality: string;
  tags: string[];
  director?: string;
  stars?: string;
};

function parseYearString(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(Math.trunc(value));
  }
  if (typeof value !== "string") return "";
  const match = value.match(/(19|20)\d{2}/);
  return match ? match[0] : "";
}

function extractJsonPayload(text: string): unknown {
  if (typeof text !== "string") return null;
  const cleaned = text.replace(/```(?:json)?/gi, "").replace(/```/g, "").trim();
  if (!cleaned) return null;
  const candidates: string[] = [];
  const objStart = cleaned.indexOf("{");
  const objEnd = cleaned.lastIndexOf("}");
  if (objStart >= 0 && objEnd > objStart) candidates.push(cleaned.slice(objStart, objEnd + 1));
  const arrStart = cleaned.indexOf("[");
  const arrEnd = cleaned.lastIndexOf("]");
  if (arrStart >= 0 && arrEnd > arrStart) candidates.push(cleaned.slice(arrStart, arrEnd + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next shape
    }
  }
  return null;
}

/** "Jannat 2008" with year 2008 -> "Jannat"; a different trailing number stays. */
function stripTrailingYear(title: string, year: string): string {
  const match = title.match(/\s+((?:19|20)\d{2})$/);
  if (!match) return title;
  if (year && match[1] !== year) return title;
  const stripped = title.slice(0, match.index).replace(/[\s\-:–—]+$/g, "").trim();
  return stripped.length >= 2 ? stripped : title;
}

/**
 * Parse the slate Groq returns. Only metadata + titles are accepted here -
 * URLs from the model are never trusted; the deterministic asset pipeline
 * resolves and verifies poster/trailer/movie links afterwards.
 */
export function parseSlate(text: string, maxItems = 12): UpcomingCandidate[] {
  const payload = extractJsonPayload(text);
  if (!payload) return [];
  const rawItems = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as { items?: unknown }).items)
      ? (payload as { items: unknown[] }).items
      : [];
  const limit = Math.max(1, Math.min(20, Math.trunc(maxItems) || 12));
  const maxYear = new Date().getUTCFullYear() + 2;
  const seen = new Set<string>();
  const result: UpcomingCandidate[] = [];

  for (const raw of rawItems) {
    if (result.length >= limit) break;
    if (!raw || typeof raw !== "object") continue;
    const record = raw as Record<string, unknown>;
    const rawTitle = typeof record.title === "string" ? record.title.trim().slice(0, 120) : "";
    const year = parseYearString(record.year ?? record.releaseYear ?? record.release_year);
    const yearNumber = Number(year);
    if (!year || !Number.isFinite(yearNumber) || yearNumber < 1930 || yearNumber > maxYear) continue;
    const cleaned = validateCandidateTitle(rawTitle);
    if (!cleaned.ok) continue;
    const title = stripTrailingYear(cleaned.title, year);
    const key = titleKey(title);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const rawDescription =
      typeof record.description === "string"
        ? record.description
        : typeof record.overview === "string"
          ? record.overview
          : typeof record.synopsis === "string"
            ? record.synopsis
            : "";
    const language =
      typeof record.language === "string" && record.language.trim()
        ? record.language.trim().slice(0, 40)
        : "Hindi";
    const genre = typeof record.genre === "string" ? record.genre.trim().slice(0, 60) : "";
    const director = typeof record.director === "string" ? record.director.trim().slice(0, 120) : "";
    const stars = typeof record.stars === "string" ? record.stars.trim().slice(0, 200) : "";
    result.push({
      title,
      year,
      description: rawDescription.trim().slice(0, 800),
      language,
      genre,
      quality: sanitizeQuality(record.quality),
      tags: normalizeRailTags(record.tags),
      ...(director ? { director } : {}),
      ...(stars ? { stars } : {}),
    });
  }

  return result;
}

function titleVariants(title: string): string[] {
  const base = titleKey(title);
  if (!base) return [];
  const variants = [base];
  if (base.startsWith("the") && base.length > 4) variants.push(base.slice(3));
  return variants;
}

/** Drop titles already in the catalog / queue (normalized title match). */
export function filterNewCandidates(
  candidates: UpcomingCandidate[],
  existingTitleKeys: Set<string>,
): UpcomingCandidate[] {
  return candidates.filter((candidate) => {
    const variants = titleVariants(candidate.title);
    return variants.length > 0 && !variants.some((key) => existingTitleKeys.has(key));
  });
}

export function existingTitleKeySet(titles: string[]): Set<string> {
  const set = new Set<string>();
  for (const title of titles) {
    for (const key of titleVariants(title)) set.add(key);
  }
  return set;
}

export type SlateCategory = "bollywood" | "haryanvi" | "korean" | "hollywood" | "regional";

/** Round-robin bucket order: every cycle covers each requested category. */
export const SLATE_MIX_ORDER: SlateCategory[] = [
  "bollywood",
  "haryanvi",
  "korean",
  "hollywood",
  "regional",
];

export function slateCategory(
  candidate: Pick<UpcomingCandidate, "language" | "tags">,
): SlateCategory {
  const language = (candidate.language || "").toLowerCase();
  const tags = (candidate.tags || []).map((tag) => tag.toLowerCase());
  if (tags.includes("haryanvi") || language.includes("haryanvi")) return "haryanvi";
  if (tags.includes("korean") || language.includes("korean")) return "korean";
  if (tags.includes("hollywood") || /\b(english|hollywood)\b/.test(language)) return "hollywood";
  if (/\b(hindi|bollywood|urdu)\b/.test(language)) return "bollywood";
  return "regional";
}

/**
 * Interleaves candidates across language/industry buckets so the first titles
 * that pass asset verification give a mixed slate instead of a single-industry
 * run. Category counts stay exactly the same; only order changes.
 */
export function orderCandidatesForMix(candidates: UpcomingCandidate[]): UpcomingCandidate[] {
  const buckets = new Map<SlateCategory, UpcomingCandidate[]>();
  for (const category of SLATE_MIX_ORDER) buckets.set(category, []);
  for (const candidate of candidates) {
    buckets.get(slateCategory(candidate))!.push(candidate);
  }
  const ordered: UpcomingCandidate[] = [];
  while (ordered.length < candidates.length) {
    let progressed = false;
    for (const category of SLATE_MIX_ORDER) {
      const next = buckets.get(category)!.shift();
      if (next) {
        ordered.push(next);
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return ordered;
}

/* -------------------------------------------------------------------------- */
/* Asset checks + flow types                                                   */
/* -------------------------------------------------------------------------- */

export type PosterCheck = {
  ok: boolean;
  url: string;
  source: string;
  note?: string;
  /** Present on verified 9:16 posters. */
  aspectRatio?: string;
  width?: number;
  height?: number;
  /** Official poster used as the Qwen reference when it was not 9:16 itself. */
  reference?: string;
  /**
   * Set when this is a verified official portrait poster (not 9:16) kept as a
   * last resort because image generation was unavailable. The homepage card
   * crops it; the upgrade phase swaps in a 9:16 render once AI recovers.
   */
  fallback?: boolean;
};

/** True when a poster check is positively verified as 9:16 vertical. */
export function posterNeedsVerticalUpgrade(poster: PosterCheck | undefined): boolean {
  if (!poster || !poster.ok) return true;
  if (poster.aspectRatio !== "9:16") return true;
  if (typeof poster.width !== "number" || typeof poster.height !== "number") return true;
  return !isNineSixteenPoster(poster.width, poster.height);
}

/**
 * A real portrait poster (2:3 / 3:4 / 4:5) has enough pixels and bytes to be
 * safely cropped to the 9:16 card without turning into mush.
 */
export function isPortraitFallbackPoster(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
  if (width < 360 || height < 540 || height <= width) return false;
  const ratio = width / height;
  return ratio >= 0.52 && ratio <= 0.82;
}

export type VideoAssetCheck = {
  ok: boolean;
  videoId: string;
  title?: string;
  channel?: string;
  durationSeconds?: number;
  score?: number;
  note?: string;
};

export type UpcomingChecks = {
  poster: PosterCheck;
  trailer: VideoAssetCheck;
  movie: VideoAssetCheck;
};

const PAID_STOREFRONT_CHANNEL =
  /\b(youtube movies|google play movies|youtube premium|youtube primetime|movies\s*&\s*tv)\b/i;

/**
 * YouTube's rent/buy storefronts serve public metadata and may still embed,
 * but they are not free full movies. Reject them by channel name before the
 * candidate can enter "Next on ToTT".
 */
export function isPaidStorefrontChannel(channel: string): boolean {
  return PAID_STOREFRONT_CHANNEL.test((channel || "").trim());
}

/**
 * Strict embeddability gate: the video must be explicitly embeddable via the
 * YouTube Data API (`embeddable: true`) or the oEmbed check (`oembed: true`).
 * A missing/failed check is a rejection, never an implicit pass.
 */
export function evaluateEmbeddability(input: {
  embeddable?: boolean;
  oembed?: boolean;
}): { ok: boolean; note?: string } {
  if (input.embeddable === false) {
    return { ok: false, note: "video does not allow embedding" };
  }
  if (input.embeddable === true || input.oembed === true) return { ok: true };
  if (input.oembed === false) {
    return { ok: false, note: "embedding is disabled or video is paid/restricted" };
  }
  return { ok: false, note: "could not confirm embedding" };
}

/**
 * Deterministic gate: an item is schedulable only when poster, trailer and
 * full-movie links are all independently verified and the movie upload is not
 * the trailer itself.
 */
export function evaluateUpcomingAssets(checks: UpcomingChecks): {
  accepted: boolean;
  failures: string[];
} {
  const failures: string[] = [];
  const posterUrl = checks.poster?.url ?? "";
  if (!checks.poster?.ok) failures.push(checks.poster?.note || "poster link is not verified");
  if (!/^https:\/\//i.test(posterUrl) && !/^\/(?!\/)/.test(posterUrl)) {
    failures.push("poster URL is missing or not a safe https/local path");
  }
  if (checks.poster?.fallback === true) {
    if (!["imdb", "tmdb", "wikipedia", "omdb"].includes(checks.poster.source)) {
      failures.push(`fallback poster source ${checks.poster.source || "unknown"} is not an official poster source`);
    }
    const width = checks.poster.width;
    const height = checks.poster.height;
    if (
      typeof width !== "number" ||
      typeof height !== "number" ||
      !isPortraitFallbackPoster(width, height)
    ) {
      failures.push(
        `fallback poster dimensions ${width ?? "?"}x${height ?? "?"} are not a valid portrait poster`,
      );
    }
  } else if (checks.poster?.aspectRatio && checks.poster.aspectRatio !== "9:16") {
    failures.push(`poster aspect ratio is ${checks.poster.aspectRatio}, expected 9:16`);
  } else if (checks.poster?.aspectRatio === "9:16") {
    if (
      typeof checks.poster.width !== "number" ||
      typeof checks.poster.height !== "number"
    ) {
      failures.push("poster dimensions are missing for the 9:16 poster");
    } else if (!isNineSixteenPoster(checks.poster.width, checks.poster.height)) {
      failures.push(
        `poster dimensions ${checks.poster.width}x${checks.poster.height} are not 9:16 vertical`,
      );
    }
  } else if (
    typeof checks.poster?.width === "number" ||
    typeof checks.poster?.height === "number"
  ) {
    const width = checks.poster.width;
    const height = checks.poster.height;
    if (
      typeof width !== "number" ||
      typeof height !== "number" ||
      !isNineSixteenPoster(width, height)
    ) {
      failures.push(
        `poster dimensions ${width ?? "?"}x${height ?? "?"} are not 9:16 vertical`,
      );
    }
  }
  if (!checks.trailer?.ok) failures.push(checks.trailer?.note || "trailer link is not verified");
  if (!/^[\w-]{11}$/.test(checks.trailer?.videoId ?? "")) {
    failures.push("trailer YouTube id is invalid");
  }
  if (!checks.movie?.ok) failures.push(checks.movie?.note || "movie link is not verified");
  if (!/^[\w-]{11}$/.test(checks.movie?.videoId ?? "")) {
    failures.push("movie YouTube id is invalid");
  }
  if (
    checks.trailer?.videoId &&
    checks.movie?.videoId &&
    checks.trailer.videoId === checks.movie.videoId
  ) {
    failures.push("trailer and full movie point at the same video");
  }
  if (
    typeof checks.trailer?.durationSeconds === "number" &&
    typeof checks.movie?.durationSeconds === "number" &&
    checks.trailer.durationSeconds > 0 &&
    checks.movie.durationSeconds > 0 &&
    checks.movie.durationSeconds <= checks.trailer.durationSeconds
  ) {
    failures.push("full movie upload is not longer than its trailer");
  }
  return { accepted: failures.length === 0, failures };
}

export type UpcomingSource = { provider: string; model?: string; trigger?: string };

export type UpcomingMovie = {
  id: string;
  title: string;
  year: string;
  description: string;
  language: string;
  genre: string;
  quality: string;
  tags: string[];
  director?: string;
  stars?: string;
  poster: string;
  trailerVideoId: string;
  movieVideoId: string;
  publishAt: string;
  preparedAt: string;
  status: UpcomingStatus;
  source: UpcomingSource;
  checks: UpcomingChecks;
  publishedAt?: string;
  publishedMovieId?: string;
  error?: string;
};

export type UpcomingRunItem = {
  title: string;
  year?: string;
  action: "scheduled" | "rejected" | "published" | "failed";
  reason: string;
  poster?: string;
  trailerVideoId?: string;
  movieVideoId?: string;
  failures?: string[];
};

export type UpcomingRun = {
  id: string;
  kind: "prepare" | "publish";
  startedAt: string;
  finishedAt: string;
  trigger: string;
  provider: string;
  model?: string;
  targetPublishAt?: string;
  status: "ok" | "partial" | "error" | "skipped" | "locked";
  summary: {
    requested: number;
    proposed: number;
    accepted: number;
    rejected: number;
    published: number;
    failed: number;
  };
  providerError?: string;
  items: UpcomingRunItem[];
};

export type UpcomingState = {
  updatedAt: string;
  settings: UpcomingSettings;
  items: UpcomingMovie[];
  runs: UpcomingRun[];
};

export function defaultUpcomingState(): UpcomingState {
  return {
    updatedAt: new Date(0).toISOString(),
    settings: { ...DEFAULT_UPCOMING_SETTINGS },
    items: [],
    runs: [],
  };
}

export function emptyRunSummary(): UpcomingRun["summary"] {
  return { requested: 0, proposed: 0, accepted: 0, rejected: 0, published: 0, failed: 0 };
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function normalizeVideoCheck(
  value: unknown,
  fallbackId: string,
  fallbackOk: boolean,
): VideoAssetCheck {
  const raw =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const videoId =
    typeof raw.videoId === "string" && /^[\w-]{11}$/.test(raw.videoId)
      ? raw.videoId
      : fallbackId;
  return {
    ok: typeof raw.ok === "boolean" ? raw.ok : fallbackOk,
    videoId,
    ...(typeof raw.title === "string" ? { title: raw.title.slice(0, 240) } : {}),
    ...(typeof raw.channel === "string" ? { channel: raw.channel.slice(0, 160) } : {}),
    ...(typeof raw.durationSeconds === "number" && Number.isFinite(raw.durationSeconds)
      ? { durationSeconds: raw.durationSeconds }
      : {}),
    ...(typeof raw.score === "number" && Number.isFinite(raw.score) ? { score: raw.score } : {}),
    ...(typeof raw.note === "string" ? { note: raw.note.slice(0, 300) } : {}),
  };
}

export function normalizeUpcomingItem(value: unknown): UpcomingMovie | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === "string" ? raw.id.trim().slice(0, 120) : "";
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 160) : "";
  const year = parseYearString(raw.year);
  if (!id || title.length < 2 || !year) return null;
  if (!isIsoDate(raw.publishAt)) return null;
  const trailerVideoId =
    typeof raw.trailerVideoId === "string" && /^[\w-]{11}$/.test(raw.trailerVideoId)
      ? raw.trailerVideoId
      : "";
  const movieVideoId =
    typeof raw.movieVideoId === "string" && /^[\w-]{11}$/.test(raw.movieVideoId)
      ? raw.movieVideoId
      : "";
  if (!trailerVideoId || !movieVideoId) return null;
  const poster = typeof raw.poster === "string" ? raw.poster.trim().slice(0, 600) : "";
  if (!poster) return null;

  const rawChecks =
    raw.checks && typeof raw.checks === "object" && !Array.isArray(raw.checks)
      ? (raw.checks as Record<string, unknown>)
      : {};
  const rawPoster =
    rawChecks.poster && typeof rawChecks.poster === "object"
      ? (rawChecks.poster as Record<string, unknown>)
      : {};
  const posterCheck: PosterCheck = {
    ok: typeof rawPoster.ok === "boolean" ? rawPoster.ok : /^(https:\/\/|\/(?!\/))/.test(poster),
    url: typeof rawPoster.url === "string" && rawPoster.url ? rawPoster.url.slice(0, 600) : poster,
    source: typeof rawPoster.source === "string" ? rawPoster.source.slice(0, 60) : "unknown",
    ...(typeof rawPoster.note === "string" ? { note: rawPoster.note.slice(0, 300) } : {}),
    ...(typeof rawPoster.aspectRatio === "string"
      ? { aspectRatio: rawPoster.aspectRatio.slice(0, 20) }
      : {}),
    ...(typeof rawPoster.width === "number" &&
    Number.isFinite(rawPoster.width) &&
    rawPoster.width > 0 &&
    typeof rawPoster.height === "number" &&
    Number.isFinite(rawPoster.height) &&
    rawPoster.height > 0
      ? { width: Math.round(rawPoster.width), height: Math.round(rawPoster.height) }
      : {}),
    ...(typeof rawPoster.reference === "string" && rawPoster.reference
      ? { reference: rawPoster.reference.slice(0, 600) }
      : {}),
    ...(rawPoster.fallback === true ? { fallback: true } : {}),
  };

  const status = ALLOWED_STATUSES.includes(raw.status as UpcomingStatus)
    ? (raw.status as UpcomingStatus)
    : "scheduled";
  const rawSource =
    raw.source && typeof raw.source === "object" ? (raw.source as Record<string, unknown>) : {};

  const item: UpcomingMovie = {
    id,
    title,
    year,
    description: typeof raw.description === "string" ? raw.description.trim().slice(0, 1200) : "",
    language:
      typeof raw.language === "string" && raw.language.trim()
        ? raw.language.trim().slice(0, 40)
        : "Hindi",
    genre: typeof raw.genre === "string" ? raw.genre.trim().slice(0, 80) : "",
    quality: sanitizeQuality(raw.quality),
    tags: normalizeRailTags(raw.tags),
    ...(typeof raw.director === "string" && raw.director.trim()
      ? { director: raw.director.trim().slice(0, 120) }
      : {}),
    ...(typeof raw.stars === "string" && raw.stars.trim()
      ? { stars: raw.stars.trim().slice(0, 200) }
      : {}),
    poster,
    trailerVideoId,
    movieVideoId,
    publishAt: new Date(raw.publishAt).toISOString(),
    preparedAt: isIsoDate(raw.preparedAt)
      ? new Date(raw.preparedAt).toISOString()
      : new Date().toISOString(),
    status,
    source: {
      provider:
        typeof rawSource.provider === "string" && rawSource.provider
          ? rawSource.provider.slice(0, 40)
          : "groq",
      ...(typeof rawSource.model === "string" && rawSource.model
        ? { model: rawSource.model.slice(0, 80) }
        : {}),
      ...(typeof rawSource.trigger === "string" && rawSource.trigger
        ? { trigger: rawSource.trigger.slice(0, 40) }
        : {}),
    },
    checks: {
      poster: posterCheck,
      trailer: normalizeVideoCheck(rawChecks.trailer, trailerVideoId, false),
      movie: normalizeVideoCheck(rawChecks.movie, movieVideoId, false),
    },
    ...(isIsoDate(raw.publishedAt)
      ? { publishedAt: new Date(raw.publishedAt).toISOString() }
      : {}),
    ...(typeof raw.publishedMovieId === "string" && raw.publishedMovieId
      ? { publishedMovieId: raw.publishedMovieId.slice(0, 120) }
      : {}),
    ...(typeof raw.error === "string" && raw.error ? { error: raw.error.slice(0, 400) } : {}),
  };

  // A scheduled/queued item can only be trusted while its asset gate passes.
  if (item.status === "scheduled") {
    const gate = evaluateUpcomingAssets(item.checks);
    if (!gate.accepted) {
      item.status = "failed";
      item.error = `Unverified assets: ${gate.failures.join("; ")}`;
    }
  }

  return item;
}

function normalizeRunItem(value: unknown): UpcomingRunItem | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const title = typeof raw.title === "string" ? raw.title.slice(0, 160) : "";
  if (!title) return null;
  const action = ["scheduled", "rejected", "published", "failed"].includes(String(raw.action))
    ? (raw.action as UpcomingRunItem["action"])
    : "rejected";
  return {
    title,
    ...(typeof raw.year === "string" ? { year: raw.year.slice(0, 8) } : {}),
    action,
    reason: typeof raw.reason === "string" ? raw.reason.slice(0, 500) : "",
    ...(typeof raw.poster === "string" ? { poster: raw.poster.slice(0, 600) } : {}),
    ...(typeof raw.trailerVideoId === "string" ? { trailerVideoId: raw.trailerVideoId } : {}),
    ...(typeof raw.movieVideoId === "string" ? { movieVideoId: raw.movieVideoId } : {}),
    ...(Array.isArray(raw.failures)
      ? { failures: raw.failures.filter((f): f is string => typeof f === "string").slice(0, 8) }
      : {}),
  };
}

function normalizeRun(value: unknown): UpcomingRun | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (!isIsoDate(raw.startedAt)) return null;
  const rawSummary =
    raw.summary && typeof raw.summary === "object" ? (raw.summary as Record<string, unknown>) : {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0);
  return {
    id: raw.id.slice(0, 120),
    kind: raw.kind === "publish" ? "publish" : "prepare",
    startedAt: new Date(raw.startedAt).toISOString(),
    finishedAt: isIsoDate(raw.finishedAt)
      ? new Date(raw.finishedAt).toISOString()
      : new Date(raw.startedAt).toISOString(),
    trigger: typeof raw.trigger === "string" ? raw.trigger.slice(0, 40) : "manual",
    provider: typeof raw.provider === "string" ? raw.provider.slice(0, 40) : "none",
    ...(typeof raw.model === "string" ? { model: raw.model.slice(0, 80) } : {}),
    ...(isIsoDate(raw.targetPublishAt)
      ? { targetPublishAt: new Date(raw.targetPublishAt).toISOString() }
      : {}),
    status: ["ok", "partial", "error", "skipped", "locked"].includes(String(raw.status))
      ? (raw.status as UpcomingRun["status"])
      : "error",
    summary: {
      requested: num(rawSummary.requested),
      proposed: num(rawSummary.proposed),
      accepted: num(rawSummary.accepted),
      rejected: num(rawSummary.rejected),
      published: num(rawSummary.published),
      failed: num(rawSummary.failed),
    },
    ...(typeof raw.providerError === "string"
      ? { providerError: raw.providerError.slice(0, 500) }
      : {}),
    items: Array.isArray(raw.items)
      ? raw.items
          .map(normalizeRunItem)
          .filter((entry): entry is UpcomingRunItem => entry !== null)
          .slice(0, 20)
      : [],
  };
}

export function normalizeUpcomingState(value: unknown): UpcomingState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return defaultUpcomingState();
  const raw = value as Record<string, unknown>;
  const items = Array.isArray(raw.items)
    ? raw.items
        .map(normalizeUpcomingItem)
        .filter((item): item is UpcomingMovie => item !== null)
    : [];
  const runs = Array.isArray(raw.runs)
    ? raw.runs.map(normalizeRun).filter((run): run is UpcomingRun => run !== null)
    : [];
  return {
    updatedAt: isIsoDate(raw.updatedAt) ? new Date(raw.updatedAt).toISOString() : new Date(0).toISOString(),
    settings: normalizeUpcomingSettings(raw.settings),
    items,
    runs,
  };
}

/* -------------------------------------------------------------------------- */
/* Queue selectors + retention                                                 */
/* -------------------------------------------------------------------------- */

export function dueScheduledItems(items: UpcomingMovie[], now: number): UpcomingMovie[] {
  return items
    .filter((item) => item.status === "scheduled" && Date.parse(item.publishAt) <= now)
    .sort((a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt) || a.title.localeCompare(b.title));
}

export function targetScheduledCount(items: UpcomingMovie[], targetPublishAt: string): number {
  const target = Date.parse(targetPublishAt);
  return items.filter(
    (item) => item.status === "scheduled" && Date.parse(item.publishAt) === target,
  ).length;
}

export function publishedWithinWindow(
  item: UpcomingMovie,
  now: number,
  windowMs = LIVE_WINDOW_MS,
): boolean {
  if (item.status !== "published" || !item.publishedAt) return false;
  const published = Date.parse(item.publishedAt);
  if (!Number.isFinite(published)) return false;
  const elapsed = now - published;
  return elapsed >= -60_000 && elapsed < windowMs;
}

/**
 * What the homepage strip serves: only upcoming scheduled titles whose drop
 * time is still in the future. Already-published movies have their own rows
 * on the homepage, so they never appear in "Next on ToTT"; stale, cancelled
 * and failed entries stay hidden as well.
 */
export function stripItems(items: UpcomingMovie[], now: number): UpcomingMovie[] {
  return items
    .filter((item) => item.status === "scheduled" && Date.parse(item.publishAt) > now)
    .sort((a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt) || a.title.localeCompare(b.title));
}

export function nextUpcomingAt(items: UpcomingMovie[], now: number): string | null {
  let earliest: number | null = null;
  for (const item of items) {
    if (item.status !== "scheduled") continue;
    const at = Date.parse(item.publishAt);
    if (!Number.isFinite(at) || at <= now) continue;
    if (earliest === null || at < earliest) earliest = at;
  }
  return earliest === null ? null : new Date(earliest).toISOString();
}

/**
 * Cron gating for the hourly auto-prepare tick. Admin-triggered runs skip
 * this and go straight to the planner.
 */
export function autoPrepareDecision(input: {
  now: number;
  settings: UpcomingSettings;
  lastPrepare?: Pick<UpcomingRun, "status" | "finishedAt" | "targetPublishAt"> | null;
  scheduledForTarget: number;
}): { targetPublishAt: string; skip?: string } {
  const { now, settings, lastPrepare, scheduledForTarget } = input;
  const target = nextDropAt(now, settings.dropHourIst).toISOString();
  if (!settings.autoPrepare) {
    return { targetPublishAt: target, skip: "Automatic preparation is turned off in Next on ToTT Studio." };
  }
  if (istHour(now) < settings.prepareHourIst) {
    return {
      targetPublishAt: target,
      skip: `Planner window opens at ${formatHourIst(settings.prepareHourIst)} IST.`,
    };
  }
  if (scheduledForTarget >= settings.batchSize) {
    return { targetPublishAt: target, skip: `${target} already has ${scheduledForTarget} title(s) scheduled.` };
  }
  if (lastPrepare && lastPrepare.targetPublishAt === target) {
    const finished = Date.parse(lastPrepare.finishedAt);
    const elapsed = Number.isFinite(finished) ? now - finished : Number.POSITIVE_INFINITY;
    if (lastPrepare.status === "ok" && elapsed < 18 * 60 * 60 * 1000) {
      return {
        targetPublishAt: target,
        skip: "Tomorrow's slate was already prepared in the last 18 hours.",
      };
    }
    // Top up on the second hourly tick after a partial run: a run finishing at
    // :01 would otherwise just miss the :00 tick two hours later and wait a
    // third hour. 1h55m aligns the retry with that 2-hour tick.
    if (lastPrepare.status === "partial" && elapsed < 115 * 60 * 1000) {
      return {
        targetPublishAt: target,
        skip: "The last slate was partially filled under 2 hours ago; topping it up on the next tick.",
      };
    }
    // Hourly ticks land at :30 and a failed run can take a minute, so a full
    // 60 minute backoff would skip the very next tick. 45 minutes keeps the
    // "retry on the next hourly tick" behaviour intact.
    if (lastPrepare.status === "error" && elapsed < 45 * 60 * 1000) {
      return { targetPublishAt: target, skip: "Last prepare failed under 45 minutes ago; retrying on the next hourly tick." };
    }
  }
  return { targetPublishAt: target };
}

export function pruneUpcomingRuns(runs: UpcomingRun[], now: number): UpcomingRun[] {
  const cutoff = now - RUN_RETENTION_MS;
  return runs
    .filter((run) => {
      const finished = Date.parse(run.finishedAt);
      return Number.isFinite(finished) && finished >= cutoff;
    })
    .slice(0, MAX_RUNS);
}

/**
 * Retention. With MongoDB the published movie lives in the `movies` collection
 * forever, so terminal queue rows can be trimmed after 30 days. Without Mongo
 * (GitHub/dev-file tier) published queue rows ARE the catalog, so they are kept.
 */
export function pruneUpcomingItems(
  items: UpcomingMovie[],
  now: number,
  catalogPersists: boolean,
): UpcomingMovie[] {
  const cutoff = now - TERMINAL_ITEM_RETENTION_MS;
  return items.filter((item) => {
    if (item.status === "published") {
      if (!catalogPersists) return true;
      const at = Date.parse(item.publishedAt ?? item.publishAt);
      return !Number.isFinite(at) || at >= cutoff;
    }
    if (item.status === "cancelled" || item.status === "failed") {
      const at = Date.parse(item.publishAt) || Date.parse(item.preparedAt);
      return !Number.isFinite(at) || at >= cutoff;
    }
    return true;
  });
}

/* -------------------------------------------------------------------------- */
/* Public strip payload                                                        */
/* -------------------------------------------------------------------------- */

export type UpcomingPublicItem = {
  id: string;
  title: string;
  year: string;
  description: string;
  language: string;
  genre: string;
  quality: string;
  tags: string[];
  director?: string;
  stars?: string;
  poster: string;
  trailerVideoId: string;
  movieVideoId: string;
  publishAt: string;
  preparedAt: string;
  status: "scheduled" | "published";
  publishedAt?: string;
  publishedMovieId?: string;
  checks: { poster: boolean; trailer: boolean; movie: boolean };
};

export function publicUpcomingItem(item: UpcomingMovie): UpcomingPublicItem {
  return {
    id: item.id,
    title: item.title,
    year: item.year,
    description: item.description,
    language: item.language,
    genre: item.genre,
    quality: item.quality,
    tags: [...item.tags],
    ...(item.director ? { director: item.director } : {}),
    ...(item.stars ? { stars: item.stars } : {}),
    poster: item.poster,
    trailerVideoId: item.trailerVideoId,
    movieVideoId: item.movieVideoId,
    publishAt: item.publishAt,
    preparedAt: item.preparedAt,
    status: item.status === "published" ? "published" : "scheduled",
    ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
    ...(item.publishedMovieId ? { publishedMovieId: item.publishedMovieId } : {}),
    checks: {
      poster: item.checks.poster.ok,
      trailer: item.checks.trailer.ok,
      movie: item.checks.movie.ok,
    },
  };
}

export function moviePageId(item: Pick<UpcomingMovie, "id" | "publishedMovieId">): string {
  return item.publishedMovieId || item.id;
}

/** Detail-page playable link for a published queue movie. */
export function publishedVideoId(item: UpcomingMovie): string {
  return item.movieVideoId;
}
