import type { HeroItem, RejectedCandidate } from "./hero-types";

export type RegionRestriction = {
  allowed?: string[];
  blocked?: string[];
};

export type VideoMeta = {
  videoId: string;
  title: string;
  channel: string;
  durationSeconds: number;
  publishedAt: string;
  description?: string;
  defaultAudioLanguage?: string;
  playable: boolean;
  live?: boolean;
  embeddable?: boolean;
  error?: string;
  /** YouTube Data API statistics (also scraped when present). */
  viewCount?: number;
  likeCount?: number;
  commentCount?: number;
  /** Playability / policy restrictions detected from the API or player. */
  ageRestricted?: boolean;
  requiresSignIn?: boolean;
  botBlocked?: boolean;
  regionBlocked?: boolean;
  regionRestriction?: RegionRestriction;
};

export type VerifyOptions = {
  now?: Date;
  confidence?: number;
  source?: "ai" | "search" | "seed";
};

export type Verification = {
  accepted: boolean;
  score: number;
  failures: string[];
  warnings: string[];
  signals: {
    channelRank: number;
    isTrailer: boolean;
    isTeaser: boolean;
    hindi: boolean;
    freshDays: number | null;
    publishYear: number | null;
  };
};

export const DEFAULT_EXCLUDE = [
  "reaction",
  "reacts",
  "review",
  "breakdown",
  "explained",
  "fan made",
  "fanmade",
  "fan-made",
  "fan edit",
  "parody",
  "spoof",
  "whatsapp",
  "status video",
  "full movie",
  "full film",
  "movie scene",
  "best scene",
  "interview",
  "making of",
  "behind the scenes",
  "mashup",
  "concept trailer",
  "ai trailer",
  "trailer mix",
  "public review",
  "press meet",
  "audio launch",
  "lyrical",
  "jukebox",
  "episode",
];

const TRAILER_WORDS = ["trailer", "ट्रेलर", "official trailer", "promo", "प्रोमो"];
const TEASER_WORDS = ["teaser", "टीज़र", "टीजर"];

export function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\u0900-\u097F]+/g, "");
}

export function channelRank(channel: string, allowlist: string[] | undefined): number {
  if (!allowlist || allowlist.length === 0) return 0;
  const normalized = normalizeText(channel);
  for (let index = 0; index < allowlist.length; index += 1) {
    const allowed = normalizeText(allowlist[index]);
    // Exact match, or a YouTube collaboration byline such as
    // "Excel Movies and 3 more". "T - Series Trailer Movie" must not pass.
    if (normalized === allowed || normalized.startsWith(`${allowed}and`)) {
      return index;
    }
  }
  return -1;
}

export function containsPhrase(title: string, phrase: string): boolean {
  const haystack = normalizeText(title);
  const needle = normalizeText(phrase);
  if (!needle) return true;
  return haystack.includes(needle);
}

function hasWord(title: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z])${escaped}([^a-z]|$)`, "i").test(title);
}

export function isTrailerTitle(title: string): boolean {
  return TRAILER_WORDS.some((word) => hasWord(title, word));
}

export function isTeaserTitle(title: string): boolean {
  return TEASER_WORDS.some((word) => hasWord(title, word));
}

export function hasHindiSignal(meta: Pick<VideoMeta, "title" | "description" | "defaultAudioLanguage">): boolean {
  if (meta.defaultAudioLanguage && /^hi\b/i.test(meta.defaultAudioLanguage)) return true;
  const text = `${meta.title} ${meta.description ?? ""}`;
  if (/[\u0900-\u097F]/.test(text)) return true;
  return /\bhindi\b/i.test(text);
}

function parseYear(value: string | number | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value !== "string") return null;
  const match = value.match(/(19|20)\d{2}/);
  return match ? Number(match[0]) : null;
}

function publishedYear(iso: string): number | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.getUTCFullYear();
}

function daysBetween(a: Date, b: Date): number {
  return Math.abs(a.getTime() - b.getTime()) / 86_400_000;
}

function isExcluded(title: string, tokens: string[]): string | null {
  const lower = title.toLowerCase();
  const hit = tokens.find((token) => token && lower.includes(token.toLowerCase()));
  return hit ?? null;
}

/**
 * Deterministic gate between the AI and the live carousel.
 *
 * The AI is only allowed to propose a video id. Nothing reaches the site
 * unless the video is playable, on an approved official channel, actually
 * about this title, a real trailer (not a teaser/clip), in a sane duration
 * range, published around the title's release year, and — for English films —
 * actually Hindi.
 */
export function verifyCandidate(
  item: HeroItem,
  meta: VideoMeta,
  options: VerifyOptions = {},
): Verification {
  const now = options.now ?? new Date();
  const failures: string[] = [];
  const warnings: string[] = [];
  const rank = channelRank(meta.channel, item.trailer.channels);
  const trailer = isTrailerTitle(meta.title);
  const teaser = isTeaserTitle(meta.title);
  const hindi = hasHindiSignal(meta);
  const publishYear = publishedYear(meta.publishedAt);
  const itemYear = parseYear(item.year);
  const publishDate = new Date(meta.publishedAt);
  const freshDays = Number.isNaN(publishDate.getTime())
    ? null
    : daysBetween(now, publishDate);

  if (!/^[\w-]{11}$/.test(meta.videoId)) failures.push("invalid YouTube id");
  if (meta.error) failures.push(meta.error);
  if (meta.botBlocked) failures.push("YouTube bot check blocked verification");
  if (meta.ageRestricted) failures.push("video is age-restricted");
  if (meta.requiresSignIn) failures.push("video requires sign-in");
  if (meta.regionBlocked) failures.push("video is region-blocked in India");
  if (!meta.playable) failures.push("video is not playable");
  if (meta.embeddable === false) failures.push("video does not allow embedding");
  if (meta.live) failures.push("live stream, not a trailer");
  if (rank < 0) {
    failures.push(`channel "${meta.channel || "unknown"}" is not an approved official channel`);
  }

  const matchPhrases = item.trailer.match ?? [];
  for (const phrase of matchPhrases) {
    if (!containsPhrase(meta.title, phrase)) {
      failures.push(`title is missing required phrase "${phrase}"`);
    }
  }

  const excluded = isExcluded(meta.title, [...DEFAULT_EXCLUDE, ...(item.trailer.exclude ?? [])]);
  if (excluded) failures.push(`title contains blocked word "${excluded}"`);

  if (teaser && !item.trailer.allowTeaser) failures.push("teaser, not a trailer");
  if (!trailer && !teaser) failures.push("title does not identify a trailer");

  if (!Number.isFinite(meta.durationSeconds) || meta.durationSeconds < 45) {
    failures.push("duration is too short to be a trailer");
  } else if (meta.durationSeconds > 600) {
    failures.push("duration is too long to be a trailer");
  }

  if (!publishYear) {
    failures.push("publish date is missing or invalid");
  } else if (itemYear) {
    // Recent/upcoming releases keep the strict ±1 year window so a fake or
    // recycled old upload cannot pass as a new film's trailer. Older catalogue
    // films are often re-uploaded years after release (an official channel's
    // archive upload in 2015 for a 1958 film is legitimate), so for them only
    // a pre-release upload is rejected.
    const recentRelease = itemYear >= now.getUTCFullYear() - 1;
    if (publishYear < itemYear - 1 || (recentRelease && publishYear > itemYear + 1)) {
      failures.push(
        `published in ${publishYear}, outside the ${itemYear - 1}\u2013${itemYear + 1} release window`,
      );
    } else if (!recentRelease && publishYear > itemYear + 1) {
      warnings.push(
        `archive upload from ${publishYear} for a ${itemYear} film accepted`,
      );
    }
  }

  if (item.trailer.minPublishedAt) {
    const minimum = new Date(item.trailer.minPublishedAt);
    if (!Number.isNaN(minimum.getTime()) && publishDate.getTime() < minimum.getTime()) {
      failures.push(`published before ${item.trailer.minPublishedAt}`);
    }
  }

  if (item.trailer.requireHindi && !hindi) {
    failures.push("Hindi audio/title not detected");
  }

  if (!item.trailer.requireHindi && !hindi) {
    warnings.push("no explicit Hindi marker; accepted because the title is Hindi-origin");
  }

  let score = 50;
  if (trailer) score += 25;
  if (rank === 0) score += 25;
  else if (rank > 0) score += 15;
  if (hindi) score += 10;
  if (freshDays !== null && freshDays <= 120) score += 10;
  if (/\bofficial\b/i.test(meta.title)) score += 5;
  score += Math.max(0, Math.min(10, Math.round((options.confidence ?? 0) * 10)));

  return {
    accepted: failures.length === 0,
    score,
    failures,
    warnings,
    signals: {
      channelRank: rank,
      isTrailer: trailer,
      isTeaser: teaser,
      hindi,
      freshDays,
      publishYear,
    },
  };
}

export function rejected(
  meta: VideoMeta,
  verification: Verification,
): RejectedCandidate {
  return {
    videoId: meta.videoId,
    title: meta.title,
    channel: meta.channel,
    reason: verification.failures.join("; ") || "rejected by guard",
  };
}

/**
 * Search is only a fallback, so spend the metadata budget on uploads that are
 * already on the title's official-channel list. If none match (channel naming
 * varies), fall back to the raw results and let the validator explain why.
 */
export function pickSearchCandidates<T extends { videoId: string; channel: string }>(
  item: HeroItem,
  videos: T[],
  limit = 2,
): T[] {
  const alternatives = videos.filter((video) => video.videoId !== item.trailer.youtubeId);
  const approved = alternatives.filter(
    (video) => channelRank(video.channel, item.trailer.channels) >= 0,
  );
  return (approved.length > 0 ? approved : alternatives).slice(0, limit);
}

/**
 * A verified current trailer is sticky: a new candidate must beat it by a
 * clear margin, so a mis-labelled "trailer 2" or a re-upload cannot silently
 * replace a good trailer.
 */
export function shouldReplace(
  currentValid: boolean,
  currentScore: number,
  candidateScore: number,
  threshold = 90,
  margin = 10,
): boolean {
  if (!currentValid) return candidateScore >= threshold;
  return candidateScore >= currentScore + margin && candidateScore >= threshold;
}
