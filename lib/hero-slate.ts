// Hero daily slate rules — pure, deterministic, no I/O.
//
// The hero carousel used to be a fixed seed lineup that was only re-verified.
// This module owns the rules that keep it fresh without a human:
//   - release stage awareness (upcoming / theatrical / ott / catalog)
//   - expiry windows per stage
//   - ranking by audience fit + YouTube hype signals (views/likes)
//   - lineup rotation under a cap (pinned slides are never removed)
//   - explicit keep / remove reasons for every decision
//   - discovery query rotation + official channel allow-list
//
// lib/hero-refresh.ts owns the network/storage side. Keeping these rules pure
// lets `node --test` load the module directly.

import type { HeroItem, HeroReleaseStage } from "./hero-types.ts";

export const HERO_LINEUP_LIMIT = 18;
/** Theatrical exclusivity window before a film is treated as catalog. */
export const THEATRICAL_WINDOW_DAYS = 42;
/** Upcoming trailers die 30 days after release; released titles 56 days after. */
export const UPCOMING_GRACE_DAYS = 30;
export const RELEASED_GRACE_DAYS = 56;
/** Newly discovered titles without a release date rotate out after this. */
export const DISCOVERY_TTL_DAYS = 45;
/** A new candidate must beat the weakest current slide by this much. */
export const HERO_ROTATE_MARGIN = 4;
/** Minimum score a discovered candidate needs to enter the lineup. */
export const HERO_MIN_ADD_SCORE = 30;

const DAY_MS = 86_400_000;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * Official Hindi/Indian studio, label and streaming channels. Generic YouTube
 * search only discovers trailers that pass `verifyCandidate` with this list,
 * so re-uploads, reaction channels and fan edits never enter the hero.
 */
export const HERO_DISCOVERY_CHANNELS = [
  "T-Series",
  "T-Series Bollywood Classics",
  "Saregama Music",
  "Saregama",
  "Sony Music India",
  "Sony Pictures Entertainment India",
  "Sony Pictures India",
  "Sony Pictures Networks India",
  "Zee Music Company",
  "Zee Studios",
  "Zee TV",
  "ZEE5",
  "Maddock Films",
  "Excel Movies",
  "Excel Entertainment",
  "Dharma Productions",
  "Dharma Movies",
  "Yash Raj Films",
  "YRF",
  "Salman Khan Films",
  "Salman Khan Television",
  "Rajshri",
  "Rajshri Productions",
  "Tips Official",
  "Tips Films",
  "Tips Industries",
  "TIPS",
  "Viacom18 Studios",
  "Jio Studios",
  "JioHotstar",
  "Disney+ Hotstar",
  "Hotstar",
  "Netflix India",
  "Prime Video India",
  "Amazon Prime Video India",
  "SonyLIV",
  "MX Player",
  "Amazon MX Player",
  "B4U Movies",
  "Goldmines",
  "Goldmines Telefilms",
  "Hombale Films",
  "Pen Studios",
  "Pen Marudhar",
  "PVR INOX Pictures",
  "PVR Pictures",
  "AA Films",
  "Nadiadwala Grandson",
  "Nadiadwala Grandson Entertainment",
  "Cape of Good Films",
  "Rajkumar Hirani Films",
  "Warner Bros. India",
  "Warner Bros. Pictures India",
  "Universal Pictures India",
  "Paramount Pictures India",
  "IndiaMarvel",
  "Marvel India",
  "Bhansali Music",
  "Bhansali Productions",
  "Star Studios",
  "Fox Star Studios",
  "Balaji Telefilms",
  "ALTBalaji",
  "The Viral Fever",
  "TVF",
  "Dharmatic Entertainment",
  "Aha",
  "Eros Now",
  "Shemaroo",
  "Shemaroo Movies",
  "Ultra Bollywood",
  "B4U",
];

function toMs(input: Date | number | string | undefined): number {
  if (input instanceof Date) return input.getTime();
  if (typeof input === "number") return input;
  if (typeof input === "string" && input.trim()) return Date.parse(input);
  return Date.now();
}

function validMs(value: string | undefined): number | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function formatCompact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

export type HeroStageInfo = {
  stage: HeroReleaseStage;
  label: string;
  reason: string;
};

/**
 * Release-aware stage. Dates win over stale stored labels: an "upcoming" title
 * automatically becomes theatrical on release day and catalog once its
 * theatrical window ends.
 */
export function resolveHeroStage(
  item: Pick<HeroItem, "releaseDate" | "releaseType" | "tags" | "stage">,
  nowInput: Date | number | string = Date.now(),
): HeroStageInfo {
  const now = toMs(nowInput);
  const releaseAt = validMs(item.releaseDate);
  const kinds = `${item.releaseType ?? ""} ${(item.tags ?? []).join(" ")}`.toLowerCase();
  const ottOnly = /ott|streaming|web series|series|digital/.test(kinds);
  const upcomingTag = /\bupcoming\b/.test(kinds);

  if (releaseAt !== null) {
    if (releaseAt > now) {
      const date = isoDay(releaseAt);
      return {
        stage: "upcoming",
        label: ottOnly ? `Streaming ${date}` : `In cinemas ${date}`,
        reason: `Release date ${date} is in the future`,
      };
    }
    const daysSinceRelease = (now - releaseAt) / DAY_MS;
    if (ottOnly) {
      return {
        stage: "ott",
        label: "Streaming now",
        reason: `Streaming release was ${isoDay(releaseAt)}`,
      };
    }
    if (daysSinceRelease <= THEATRICAL_WINDOW_DAYS) {
      return {
        stage: "theatrical",
        label: "In theatres now",
        reason: `Released ${isoDay(releaseAt)} (within the ${THEATRICAL_WINDOW_DAYS}-day theatrical window)`,
      };
    }
    return {
      stage: "catalog",
      label: "Catalogue",
      reason: `Theatrical window ended (${Math.floor(daysSinceRelease)} days since release)`,
    };
  }

  if (item.stage === "upcoming" || item.stage === "theatrical" || item.stage === "ott" || item.stage === "catalog") {
    return {
      stage: item.stage,
      label: STAGE_LABELS[item.stage],
      reason: `Stored stage "${item.stage}" (no release date set)`,
    };
  }
  if (ottOnly) {
    return { stage: "ott", label: "Streaming now", reason: "Tagged as OTT / web series" };
  }
  if (upcomingTag) {
    return { stage: "upcoming", label: "Upcoming", reason: "Tagged Upcoming" };
  }
  return { stage: "catalog", label: "Catalogue", reason: "Existing catalog title" };
}

const STAGE_LABELS: Record<HeroReleaseStage, string> = {
  upcoming: "Upcoming",
  theatrical: "In theatres now",
  ott: "Streaming now",
  catalog: "Catalogue",
};

/**
 * When the slide should leave the hero automatically. Explicit `expiresAt`
 * always wins; otherwise release-aware windows apply, and newly discovered
 * undated titles get a 45-day TTL. Seed items with no dates never expire.
 */
export function heroExpiryAt(
  item: Pick<HeroItem, "expiresAt" | "releaseDate" | "releaseType" | "discoveredAt" | "tags">,
  nowInput: Date | number | string = Date.now(),
): string | undefined {
  const explicit = validMs(item.expiresAt);
  if (explicit !== null) return new Date(explicit).toISOString();
  const now = toMs(nowInput);
  const releaseAt = validMs(item.releaseDate);
  if (releaseAt !== null) {
    const kinds = `${item.releaseType ?? ""} ${(item.tags ?? []).join(" ")}`.toLowerCase();
    const ottOnly = /ott|streaming|web series|series|digital/.test(kinds);
    const expiry =
      releaseAt > now
        ? releaseAt + UPCOMING_GRACE_DAYS * DAY_MS
        : releaseAt + (ottOnly ? 60 : RELEASED_GRACE_DAYS) * DAY_MS;
    return new Date(expiry).toISOString();
  }
  const discovered = validMs(item.discoveredAt);
  if (discovered !== null) {
    return new Date(discovered + DISCOVERY_TTL_DAYS * DAY_MS).toISOString();
  }
  return undefined;
}

export function isHeroItemExpired(
  item: HeroItem,
  nowInput: Date | number | string = Date.now(),
): boolean {
  const expiry = validMs(heroExpiryAt(item, nowInput));
  return expiry !== null && expiry <= toMs(nowInput);
}

export type HypeScore = {
  score: number;
  reasons: string[];
};

/** YouTube demand signals: views, likes and trailer recency. */
export function heroHypeScore(
  item: HeroItem,
  nowInput: Date | number | string = Date.now(),
): HypeScore {
  const now = toMs(nowInput);
  const trailer = item.trailer;
  const views = Number(trailer.viewCount ?? item.viewCount ?? 0);
  const likes = Number(trailer.likeCount ?? item.likeCount ?? 0);
  const reasons: string[] = [];
  const hasStats = (Number.isFinite(views) && views > 0) || (Number.isFinite(likes) && likes > 0);
  if (!hasStats) {
    return { score: 20, reasons: ["No YouTube statistics fetched yet"] };
  }
  const viewScore = views > 0 ? Math.min(100, (Math.log10(views + 1) / 8) * 100) : 0;
  const likeScore = likes > 0 ? Math.min(100, (Math.log10(likes + 1) / 6) * 100) : 0;
  const publishedAt = validMs(trailer.publishedAt);
  const ageDays = publishedAt !== null ? Math.max(0, (now - publishedAt) / DAY_MS) : null;
  const recency =
    ageDays === null ? 30 : ageDays <= 30 ? 100 : ageDays <= 90 ? 70 : ageDays <= 365 ? 40 : 10;
  if (views > 0) reasons.push(`${formatCompact(views)} views`);
  if (likes > 0) reasons.push(`${formatCompact(likes)} likes`);
  if (ageDays !== null) {
    reasons.push(ageDays <= 1 ? "published today" : `trailer is ${Math.floor(ageDays)}d old`);
  }
  const score = clampScore(viewScore * 0.55 + likeScore * 0.25 + recency * 0.2);
  return { score, reasons };
}

const GENRE_WEIGHTS: Array<[RegExp, number]> = [
  [/\baction\b/, 10],
  [/\bsuperhero\b/, 8],
  [/\bhorror\b/, 8],
  [/\bcomedy\b/, 8],
  [/\bthriller\b/, 6],
  [/\bromance\b/, 6],
  [/\bsci[- ]?fi\b/, 5],
  [/\bwar\b/, 4],
  [/\bfamily\b/, 4],
  [/\bcrime\b/, 4],
  [/\bfantasy\b/, 4],
  [/\badventure\b/, 4],
  [/\bdrama\b/, 3],
];

export type AudienceScore = {
  score: number;
  reasons: string[];
  source: "telemetry" | "heuristic";
};

/**
 * Audience preference: an explicit telemetry score when one has been recorded
 * (favorites/watchlist/clicks aggregated server-side), otherwise the site's
 * deterministic audience-fit heuristic: Hindi/Haryanvi/Indian and dubbed
 * signals plus the genres the ToTT audience actually opens.
 */
export function heroAudienceScore(item: HeroItem): AudienceScore {
  if (typeof item.audienceScore === "number" && Number.isFinite(item.audienceScore)) {
    return {
      score: clampScore(item.audienceScore),
      reasons: [`Audience telemetry ${clampScore(item.audienceScore)}/100`],
      source: "telemetry",
    };
  }
  const text = `${(item.tags ?? []).join(" ")} ${item.genre ?? ""}`.toLowerCase();
  let score = 50;
  const reasons: string[] = [];
  if (/\bhindi\b|\bharyanvi\b|\bbollywood\b|\bindian\b/.test(text)) {
    score += 15;
    reasons.push("Hindi/Indian audience");
  }
  if (/\bhindi dubbed\b|\bdubbed\b/.test(text)) {
    score += 10;
    reasons.push("Hindi dubbed");
  }
  if (/\bkorean\b|\bk[- ]?drama\b|\banime\b|\bhollywood\b/.test(text)) {
    score += 6;
    reasons.push("popular foreign-language rail");
  }
  let genreBonus = 0;
  let applied = 0;
  for (const [pattern, bonus] of GENRE_WEIGHTS) {
    if (pattern.test(text)) {
      genreBonus += bonus;
      reasons.push(pattern.source.replace(/\\b|\[|\]|\?/g, ""));
      applied += 1;
      if (applied >= 2) break;
    }
  }
  score += Math.min(20, genreBonus);
  return { score: clampScore(score), reasons, source: "heuristic" };
}

export type HeroItemScore = {
  total: number;
  audience: number;
  hype: number;
  relevance: number;
  stage: HeroReleaseStage;
  stageLabel: string;
  keepReasons: string[];
  expiry?: string;
};

/** Ranking score (0-100): 40% audience fit, 40% YouTube hype, 20% release relevance. */
export function scoreHeroItem(
  item: HeroItem,
  nowInput: Date | number | string = Date.now(),
): HeroItemScore {
  const now = toMs(nowInput);
  const stageInfo = resolveHeroStage(item, now);
  const audience = heroAudienceScore(item);
  const hype = heroHypeScore(item, now);
  let relevance = 0;
  const reasons: string[] = [];
  if (stageInfo.stage === "theatrical") {
    relevance += 18;
    reasons.push("in theatres now");
  } else if (stageInfo.stage === "upcoming") {
    relevance += 14;
    reasons.push("upcoming release");
  } else if (stageInfo.stage === "ott") {
    relevance += 12;
    reasons.push("streaming now");
  }
  const releaseAt = validMs(item.releaseDate);
  if (releaseAt !== null) {
    const days = (releaseAt - now) / DAY_MS;
    if (days >= 0 && days <= 30) relevance += 8;
    else if (days > 30 && days <= 90) relevance += 4;
    else if (days < 0 && days >= -14) relevance += 4;
  }
  relevance = Math.min(26, relevance);
  const total = clampScore(audience.score * 0.4 + hype.score * 0.4 + relevance);
  const keepReasons = [
    `${stageInfo.label} (${stageInfo.reason})`,
    `Audience ${audience.score}/100: ${audience.reasons.join(", ") || "neutral fit"}`,
    `Hype ${hype.score}/100: ${hype.reasons.join(", ")}`,
    `Release relevance +${relevance}${reasons.length > 0 ? ` (${reasons.join(", ")})` : ""}`,
  ];
  const expiry = heroExpiryAt(item, now);
  return {
    total,
    audience: audience.score,
    hype: hype.score,
    relevance,
    stage: stageInfo.stage,
    stageLabel: stageInfo.label,
    keepReasons,
    ...(expiry ? { expiry } : {}),
  };
}

export type HeroSlateDecision = {
  id: string;
  title: string;
  action: "kept" | "added" | "removed" | "skipped";
  stage: HeroReleaseStage;
  score: number;
  reasons: string[];
  keepReasons?: string[];
  removeReasons?: string[];
};

export type HeroSlatePlan = {
  items: HeroItem[];
  decisions: HeroSlateDecision[];
  kept: number;
  added: number;
  removed: number;
  changed: boolean;
  stages: Record<HeroReleaseStage, number>;
};

function withSlateFields(item: HeroItem, score: HeroItemScore): HeroItem {
  return {
    ...item,
    stage: score.stage,
    ...(score.expiry ? { expiresAt: score.expiry } : {}),
    slateReason: score.stageLabel,
  };
}

function stageCounts(
  items: HeroItem[],
  nowInput: Date | number | string = Date.now(),
): Record<HeroReleaseStage, number> {
  const counts: Record<HeroReleaseStage, number> = {
    upcoming: 0,
    theatrical: 0,
    ott: 0,
    catalog: 0,
  };
  for (const item of items) {
    const { stage } = resolveHeroStage(item, nowInput);
    counts[stage] += 1;
  }
  return counts;
}

function normalizeHeroTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\u0900-\u097F]+/g, " ")
    .trim();
}

export type HeroSlateInput = {
  current: HeroItem[];
  /** Verified candidates found by this run's discovery step. */
  discovered?: HeroItem[];
  now?: Date | number | string;
  limit?: number;
};

/**
 * Build the next hero lineup:
 *   1. pinned slides always stay (unless the admin removes them manually)
 *   2. expired slides leave with an expiry reason
 *   3. discovered candidates enter only when they beat the cap or fill room
 *   4. over the cap, the weakest non-pinned slide is rotated out only when a
 *      new candidate beats it by HERO_ROTATE_MARGIN
 *   5. survivors are ranked pinned-first, then by score (audience + hype)
 *
 * Every kept/added/removed slide carries explicit reasons.
 */
export function planHeroSlate(input: HeroSlateInput): HeroSlatePlan {
  const now = toMs(input.now);
  const limit = Math.max(1, Math.min(40, Math.floor(input.limit ?? HERO_LINEUP_LIMIT)));
  const current = Array.isArray(input.current) ? input.current : [];
  const discovered = Array.isArray(input.discovered) ? input.discovered : [];

  const scoredCurrent = current.map((item, index) => ({
    item,
    index,
    score: scoreHeroItem(item, now),
  }));
  const decisions = new Map<string, HeroSlateDecision>();

  const pinned = scoredCurrent.filter(({ item }) => item.pin === true);
  for (const entry of pinned) {
    decisions.set(entry.item.id, {
      id: entry.item.id,
      title: entry.item.title,
      action: "kept",
      stage: entry.score.stage,
      score: entry.score.total,
      reasons: ["Pinned slide — automation never removes or replaces it"],
      keepReasons: ["Pinned by admin", ...entry.score.keepReasons],
    });
  }

  const keepers: typeof scoredCurrent = [];
  for (const entry of scoredCurrent) {
    if (entry.item.pin === true) continue;
    if (isHeroItemExpired(entry.item, now)) {
      const expiry = heroExpiryAt(entry.item, now);
      const removeReasons = [
        `Expired at ${expiry ?? "unknown"} — ${entry.score.stageLabel} window ended`,
      ];
      decisions.set(entry.item.id, {
        id: entry.item.id,
        title: entry.item.title,
        action: "removed",
        stage: entry.score.stage,
        score: entry.score.total,
        reasons: removeReasons,
        removeReasons,
        keepReasons: entry.score.keepReasons,
      });
      continue;
    }
    keepers.push(entry);
  }

  const usedIds = new Set<string>([...pinned, ...keepers].map(({ item }) => item.id));
  const usedVideos = new Set<string>(
    [...pinned, ...keepers].map(({ item }) => item.trailer?.youtubeId ?? "").filter(Boolean),
  );
  const usedTitles = new Set<string>(
    [...pinned, ...keepers].map(({ item }) => normalizeHeroTitle(item.title)),
  );

  const scoredDiscovered = discovered
    .filter((item) => item && item.id && item.title && item.trailer?.youtubeId)
    .map((item, index) => ({ item, index, score: scoreHeroItem(item, now) }))
    .sort((a, b) => b.score.total - a.score.total || a.index - b.index);

  let totalSlots = pinned.length + keepers.length;

  for (const entry of scoredDiscovered) {
    const { item, score } = entry;
    const titleKey = normalizeHeroTitle(item.title);
    const videoId = item.trailer.youtubeId;
    if (usedIds.has(item.id) || usedVideos.has(videoId) || usedTitles.has(titleKey)) {
      // Never overwrite an existing slide's decision with the duplicate's skip.
      const duplicateOfCurrent =
        pinned.some((entry) => entry.item.id === item.id) ||
        keepers.some((entry) => entry.item.id === item.id);
      const decisionKey =
        duplicateOfCurrent || decisions.has(item.id) ? `${item.id}::discovery` : item.id;
      decisions.set(decisionKey, {
        id: item.id,
        title: item.title,
        action: "skipped",
        stage: score.stage,
        score: score.total,
        reasons: ["Skipped discovery duplicate: same id, trailer or title is already in the lineup"],
        keepReasons: [],
        removeReasons: ["Duplicate of an existing slide"],
      });
      continue;
    }
    if (score.total < HERO_MIN_ADD_SCORE) {
      decisions.set(item.id, {
        id: item.id,
        title: item.title,
        action: "skipped",
        stage: score.stage,
        score: score.total,
        reasons: [`Skipped: score ${score.total} is below the ${HERO_MIN_ADD_SCORE} entry threshold`],
        keepReasons: [],
        removeReasons: [`score ${score.total} below ${HERO_MIN_ADD_SCORE}`],
      });
      continue;
    }

    if (totalSlots >= limit) {
      const weakest = keepers
        .filter(({ item: kept }) => kept.pin !== true)
        .slice()
        .sort((a, b) => a.score.total - b.score.total || a.index - b.index)[0];
      if (!weakest) {
        decisions.set(item.id, {
          id: item.id,
          title: item.title,
          action: "skipped",
          stage: score.stage,
          score: score.total,
          reasons: ["Skipped: lineup is full of pinned slides"],
          keepReasons: [],
          removeReasons: ["No removable slot: all slots pinned"],
        });
        continue;
      }
      if (score.total < weakest.score.total + HERO_ROTATE_MARGIN) {
        decisions.set(item.id, {
          id: item.id,
          title: item.title,
          action: "skipped",
          stage: score.stage,
          score: score.total,
          reasons: [
            `Skipped: score ${score.total} does not beat weakest slide ${weakest.score.total} + ${HERO_ROTATE_MARGIN} margin`,
          ],
          keepReasons: [],
          removeReasons: ["Below rotation margin against the weakest current slide"],
        });
        continue;
      }
      const position = keepers.indexOf(weakest);
      if (position >= 0) keepers.splice(position, 1);
      decisions.set(weakest.item.id, {
        id: weakest.item.id,
        title: weakest.item.title,
        action: "removed",
        stage: weakest.score.stage,
        score: weakest.score.total,
        reasons: [
          `Rotated out: score ${weakest.score.total} replaced by "${item.title}" (${score.total})`,
          `Rotation margin ${HERO_ROTATE_MARGIN} cleared; lineup cap ${limit}`,
        ],
        removeReasons: [
          `Lower ranked than new discovery "${item.title}" (${score.total} vs ${weakest.score.total})`,
          `Lineup cap ${limit} reached`,
        ],
        keepReasons: weakest.score.keepReasons,
      });
      usedIds.delete(weakest.item.id);
      usedVideos.delete(weakest.item.trailer?.youtubeId ?? "");
      usedTitles.delete(normalizeHeroTitle(weakest.item.title));
      totalSlots -= 1;
    }

    keepers.push(entry);
    usedIds.add(item.id);
    usedVideos.add(videoId);
    usedTitles.add(titleKey);
    totalSlots += 1;
    decisions.set(item.id, {
      id: item.id,
      title: item.title,
      action: "added",
      stage: score.stage,
      score: score.total,
      reasons: [`Added by daily discovery: ${score.keepReasons.join(" | ")}`],
      keepReasons: score.keepReasons,
    });
  }

  // Rank survivors: pinned first (stable), then score descending.
  const sortedKeepers = keepers
    .slice()
    .sort(
      (a, b) =>
        b.score.total - a.score.total ||
        a.index - b.index ||
        a.item.title.localeCompare(b.item.title),
    );
  let finalEntries = [...pinned, ...sortedKeepers].map((entry) => ({
    ...entry,
    nextItem: withSlateFields(entry.item, entry.score),
  }));
  if (finalEntries.length > limit) {
    // Pinned slides are never dropped; trim lowest-scoring non-pinned leftovers.
    let overflow = finalEntries.length - limit;
    const removedIds = new Set<string>();
    const remaining = [...finalEntries].sort((a, b) => {
      const aPin = a.item.pin === true ? 1 : 0;
      const bPin = b.item.pin === true ? 1 : 0;
      if (aPin !== bPin) return aPin - bPin;
      return a.score.total - b.score.total;
    });
    for (const entry of remaining) {
      if (overflow <= 0) break;
      if (entry.item.pin === true) continue;
      removedIds.add(entry.item.id);
      overflow -= 1;
      decisions.set(entry.item.id, {
        id: entry.item.id,
        title: entry.item.title,
        action: "removed",
        stage: entry.score.stage,
        score: entry.score.total,
        reasons: [`Trimmed to lineup cap ${limit}`],
        removeReasons: [`Lineup cap ${limit} exceeded`],
        keepReasons: entry.score.keepReasons,
      });
    }
    finalEntries = finalEntries.filter((entry) => !removedIds.has(entry.item.id));
  }

  // Never let the carousel go empty because of expiry/rotation. Restore the
  // strongest survivor (prefer a non-expired one) with an explicit reason.
  if (finalEntries.length === 0 && current.length > 0) {
    const fallback = scoredCurrent
      .slice()
      .sort((a, b) => {
        const aExpired = isHeroItemExpired(a.item, now) ? 1 : 0;
        const bExpired = isHeroItemExpired(b.item, now) ? 1 : 0;
        if (aExpired !== bExpired) return aExpired - bExpired;
        return b.score.total - a.score.total || a.index - b.index;
      })[0];
    if (fallback) {
      const reason = "Kept as fallback: no replacement was available, refusing to empty the carousel";
      decisions.set(fallback.item.id, {
        id: fallback.item.id,
        title: fallback.item.title,
        action: "kept",
        stage: fallback.score.stage,
        score: fallback.score.total,
        reasons: [reason],
        keepReasons: [reason, ...fallback.score.keepReasons],
      });
      finalEntries = [
        { ...fallback, nextItem: withSlateFields(fallback.item, fallback.score) },
      ];
    }
  }

  const items = finalEntries.map((entry) => entry.nextItem);
  for (const entry of finalEntries) {
    const existing = decisions.get(entry.item.id);
    if (!existing) {
      decisions.set(entry.item.id, {
        id: entry.item.id,
        title: entry.item.title,
        action: "kept",
        stage: entry.score.stage,
        score: entry.score.total,
        reasons: entry.score.keepReasons,
        keepReasons: entry.score.keepReasons,
      });
    } else if (existing.action === "kept" && !existing.keepReasons?.length) {
      decisions.set(entry.item.id, {
        ...existing,
        reasons: entry.score.keepReasons,
        keepReasons: entry.score.keepReasons,
      });
    }
  }

  const decisionsList = [...decisions.values()];
  const added = decisionsList.filter((decision) => decision.action === "added").length;
  const removed = decisionsList.filter((decision) => decision.action === "removed").length;
  const kept = finalEntries.length - added;
  const orderChanged =
    items.length !== current.length ||
    items.some((item, index) => item.id !== current[index]?.id);
  const fieldsChanged = items.some((item) => {
    const before = current.find((entry) => entry.id === item.id);
    if (!before) return true;
    return (
      (before.stage ?? "") !== (item.stage ?? "") ||
      (before.expiresAt ?? "") !== (item.expiresAt ?? "") ||
      (before.slateReason ?? "") !== (item.slateReason ?? "")
    );
  });

  return {
    items,
    decisions: decisionsList,
    kept,
    added,
    removed,
    changed: orderChanged || fieldsChanged,
    stages: stageCounts(items, now),
  };
}

export type HeroSlateSummary = {
  limit: number;
  total: number;
  stages: Record<HeroReleaseStage, number>;
  expiringSoon: Array<{
    id: string;
    title: string;
    expiresAt: string;
    daysLeft: number;
    stage: HeroReleaseStage;
  }>;
  ranked: Array<{
    id: string;
    title: string;
    stage: HeroReleaseStage;
    stageLabel: string;
    score: number;
    audienceScore: number;
    hypeScore: number;
    keepReasons: string[];
    expiresAt?: string;
  }>;
};

/** Read-only dashboard view of the current lineup under the slate rules. */
export function summarizeHeroSlate(
  items: HeroItem[],
  nowInput: Date | number | string = Date.now(),
): HeroSlateSummary {
  const now = toMs(nowInput);
  const scored = items.map((item, index) => ({ item, index, score: scoreHeroItem(item, now) }));
  const ranked = scored
    .slice()
    .sort((a, b) => {
      const aPin = a.item.pin === true ? 1 : 0;
      const bPin = b.item.pin === true ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      return b.score.total - a.score.total || a.index - b.index;
    })
    .map(({ item, score }) => ({
      id: item.id,
      title: item.title,
      stage: score.stage,
      stageLabel: score.stageLabel,
      score: score.total,
      audienceScore: score.audience,
      hypeScore: score.hype,
      keepReasons: score.keepReasons,
      ...(score.expiry ? { expiresAt: score.expiry } : {}),
    }));
  const expiringSoon = scored
    .filter(({ score }) => Boolean(score.expiry))
    .map(({ item, score }) => {
      const at = validMs(score.expiry);
      return {
        id: item.id,
        title: item.title,
        expiresAt: score.expiry as string,
        daysLeft: at === null ? 0 : Math.ceil((at - now) / DAY_MS),
        stage: score.stage,
      };
    })
    .filter((entry) => entry.daysLeft <= 7)
    .sort((a, b) => a.daysLeft - b.daysLeft);
  return {
    limit: HERO_LINEUP_LIMIT,
    total: items.length,
    stages: stageCounts(items, now),
    expiringSoon,
    ranked,
  };
}

/**
 * Rotating discovery queries. Each daily run takes one query; the list rotates
 * by day so the hero sees new Bollywood, OTT, regional-dubbed and Hollywood-
 * Hindi trailers without re-running expensive searches.
 */
export function heroDiscoveryQueries(input: {
  now?: Date | number | string;
  turn?: number;
  count?: number;
} = {}): string[] {
  const now = toMs(input.now);
  const date = new Date(now);
  const month = MONTHS[date.getUTCMonth()] ?? "";
  const year = date.getUTCFullYear();
  const queries = [
    `new hindi movie official trailer ${month} ${year}`,
    `upcoming bollywood movie official trailer ${year} hindi`,
    `new web series official trailer hindi ${year}`,
    `south indian movie hindi dubbed official trailer ${year}`,
    `hollywood movie hindi dubbed official trailer ${year}`,
  ];
  const turn = Number.isFinite(input.turn)
    ? Math.floor(input.turn as number)
    : Math.floor(now / DAY_MS);
  const start = ((turn % queries.length) + queries.length) % queries.length;
  const count = Math.max(1, Math.min(queries.length, Math.floor(input.count ?? 1)));
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) out.push(queries[(start + i) % queries.length]);
  return out;
}

/** Approximate a movie/show title from a discovered trailer video title. */
export function heroDiscoveryTitle(videoTitle: string): string {
  const cleaned = videoTitle.replace(/[\u2013\u2014]/g, "-").trim();
  const first = cleaned.split(/\s*[|]\s*|\s+[-\u2013\u2014]\s+/)[0] ?? cleaned;
  const title = first
    .replace(/\b(official|new|hindi|full|movie|film|video|trailer|teaser|song|promo|first|look|motion|poster|title|track)\b/gi, " ")
    .replace(/\b(19|20)\d{2}\b/g, " ")
    .replace(/\b(in cinemas|releasing|coming soon|watch|only on|streaming)\b/gi, " ")
    .replace(/[^\w\s\u0900-\u097F\-:&']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!title) return "";
  const words = title.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) return "";
  if (/^(trailer|teaser|caption)$/i.test(title)) return "";
  return words
    .map((word) => (word.length <= 3 && word === word.toUpperCase() ? word : word[0].toUpperCase() + word.slice(1)))
    .join(" ");
}

/** URL-safe stable id for a discovered hero slide. */
export function heroDiscoverySlug(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const kind = /\b(season|series|episode|show)\b/i.test(title) ? "series" : "movie";
  return `${base || "discovered"}-${kind}`;
}

export type ParsedReleaseInfo = {
  releaseDate?: string;
  releaseType?: "theatrical" | "ott";
};

/** Read release-date hints from a trailer title ("In Cinemas Dec 25", "Streaming from Jan 10"). */
export function parseReleaseInfoFromTitle(
  videoTitle: string,
  nowInput: Date | number | string = Date.now(),
): ParsedReleaseInfo {
  const text = videoTitle.replace(/\s+/g, " ");
  const now = new Date(toMs(nowInput));
  const monthIndex = (name: string): number =>
    MONTHS.findIndex((month) => month.toLowerCase().startsWith(name.toLowerCase().slice(0, 3)));
  const patterns = [
    /\b(?:in\s+cinemas?|in\s+theatres?|releasing(?:\s+in\s+theatres?)?|hits?\s+(?:the\s+)?(?:screens?|cinemas?))\s*(?:on|from|this)?\s*([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/i,
    /\b([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\s*(?:in\s+cinemas?|in\s+theatres?|release)/i,
    /\b(?:streaming(?:\s+from)?|streams?(?:\s+from)?|premieres?(?:\s+on)?|on)\s*([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/i,
  ];
  for (let index = 0; index < patterns.length; index += 1) {
    const pattern = patterns[index];
    const match = text.match(pattern);
    if (!match) continue;
    const month = monthIndex(match[1] ?? "");
    const day = Number(match[2]);
    const year = match[3] ? Number(match[3]) : now.getUTCFullYear();
    if (month < 0 || !Number.isFinite(day) || day < 1 || day > 31) continue;
    const candidate = Date.UTC(year, month, day, 12, 0, 0);
    if (!match[3]) {
      const nowMs = now.getTime();
      // Dates without a year belong to the next occurrence (trailers often
      // announce "In Cinemas December 25" months ahead).
      if (candidate < nowMs - 30 * DAY_MS) {
        const nextYear = Date.UTC(year + 1, month, day, 12, 0, 0);
        return {
          releaseDate: isoDay(nextYear),
          releaseType: index === 2 ? "ott" : "theatrical",
        };
      }
    }
    return {
      releaseDate: isoDay(candidate),
      releaseType: index === 2 ? "ott" : "theatrical",
    };
  }
  return {};
}

export type DiscoveredMeta = {
  videoId: string;
  title: string;
  channel: string;
  publishedAt: string;
  durationSeconds: number;
  viewCount?: number;
  likeCount?: number;
  commentCount?: number;
};

/**
 * Turn a verified discovery candidate into a hero slide. The caller has
 * already run verifyCandidate against the temporary config, so this only
 * shapes metadata and derives stage/release/expiry.
 */
export function buildDiscoveredHeroItem(input: {
  meta: DiscoveredMeta;
  now?: Date | number | string;
  query?: string;
  verificationScore?: number;
  source?: "search" | "ai";
  channels?: string[];
}): HeroItem | null {
  const meta = input.meta;
  if (!meta || !/^[\w-]{11}$/.test(meta.videoId)) return null;
  const title = heroDiscoveryTitle(meta.title);
  if (!title) return null;
  const nowMs = toMs(input.now);
  const nowIso = new Date(nowMs).toISOString();
  const parsed = parseReleaseInfoFromTitle(meta.title, nowMs);
  const releaseDate = parsed.releaseDate;
  const releaseType = parsed.releaseType;
  const year = releaseDate ? Number(releaseDate.slice(0, 4)) : new Date(nowMs).getUTCFullYear();
  const stageInput = {
    title,
    year,
    ...(releaseDate ? { releaseDate } : {}),
    ...(releaseType ? { releaseType } : {}),
    tags: ["Auto Discovered", ...(releaseType ? [] : ["Upcoming"])],
  };
  const stageInfo = resolveHeroStage(stageInput, nowMs);
  const expiry = heroExpiryAt(
    {
      ...(releaseDate ? { releaseDate } : {}),
      ...(releaseType ? { releaseType } : {}),
      discoveredAt: nowIso,
      tags: stageInput.tags,
    },
    nowMs,
  );
  const badge =
    stageInfo.stage === "theatrical"
      ? "IN CINEMAS"
      : stageInfo.stage === "ott"
        ? "STREAMING NOW"
        : stageInfo.stage === "upcoming"
          ? "UPCOMING"
          : "NEW TRAILER";
  const query =
    input.query ??
    `${title} official trailer${/\bhindi\b/i.test(meta.title) ? " hindi" : ""}`;
  const channels = input.channels && input.channels.length > 0 ? input.channels : HERO_DISCOVERY_CHANNELS;
  return {
    id: heroDiscoverySlug(title),
    title: title.toUpperCase(),
    badge,
    genre: "Hindi | Auto Discovered",
    description: "Auto-discovered from YouTube search",
    certification: "U/A 13+",
    year,
    tags: stageInput.tags,
    ...(releaseDate ? { releaseDate } : {}),
    ...(releaseType ? { releaseType } : {}),
    stage: stageInfo.stage,
    ...(expiry ? { expiresAt: expiry } : {}),
    discoveredAt: nowIso,
    source: input.source ?? "search",
    ...(typeof meta.viewCount === "number" ? { viewCount: meta.viewCount } : {}),
    ...(typeof meta.likeCount === "number" ? { likeCount: meta.likeCount } : {}),
    slateReason: stageInfo.label,
    trailer: {
      youtubeId: meta.videoId,
      title: meta.title,
      channel: meta.channel,
      publishedAt: meta.publishedAt,
      durationSeconds: meta.durationSeconds,
      verified: true,
      verifiedAt: nowIso,
      score: input.verificationScore ?? 90,
      source: input.source ?? "search",
      query,
      channels,
      match: [title],
      requireHindi: /\bhindi\b|bollywood|haryanvi|dubbed/i.test(`${query} ${meta.title}`),
      ...(typeof meta.viewCount === "number" ? { viewCount: meta.viewCount } : {}),
      ...(typeof meta.likeCount === "number" ? { likeCount: meta.likeCount } : {}),
      ...(typeof meta.commentCount === "number" ? { commentCount: meta.commentCount } : {}),
      statsFetchedAt: nowIso,
    },
  };
}
