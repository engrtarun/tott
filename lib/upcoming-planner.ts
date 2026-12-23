// Groq day-ahead planner for the "Next on ToTT" strip.
//
// The model only proposes titles + metadata. Every asset that reaches the
// queue is then found and verified by deterministic code:
//   trailer → YouTube search + verifyCandidate (lib/trailer-verifier.ts)
//   movie   → YouTube search + verifyReupload (lib/dead-link.ts)
//   poster  → official 9:16 poster (IMDb / Wikipedia / TMDB / OMDb) kept when
//             sharp, otherwise a 9:16 generation from the official poster
//             reference, with a verified official portrait poster as the
//             fallback when generation providers are unavailable; YouTube
//             thumbnails are never used as posters
// An item is only queued when all three pass lib/upcoming-schedule.ts's gate.

import { generateStructuredText } from "./ai-providers";
import { judgePosterImage } from "./admin-assistant/vision";
import { loadArchiveMovies } from "./archive-movies";
import { storeMoviePoster } from "./artwork-store";
import { verifyReupload } from "./dead-link";
import { generateImage, posterPrompt } from "./image-gen";
import { imageMimeType, readImageDimensions } from "./image-meta";
import { lookupMovieFacts, type FactsLookupResult } from "./movie-facts";
import type { ResolvedProvider } from "./settings-store";
import { resolveUpcomingProviders } from "./settings-store";
import {
  DEFAULT_EXCLUDE,
  verifyCandidate,
  type VideoMeta,
} from "./trailer-verifier";
import type { HeroItem } from "./hero-types";
import {
  buildHistoryExclusionKeys,
  candidateExclusionVariants,
  collectPromptExclusionTitles,
  decidePosterAction,
  enrichCandidateWithFacts,
  evaluateGeneratedPoster,
  evaluatePlannerMovieUpload,
  evaluatePosterSource,
  isTitleExcluded,
  matchCandidateToFacts,
  parseDiscoveryUploadTitle,
  pickImdbSuggestionPoster,
  uploadTitleMatchesMovie,
  type PosterAssessment,
  type PosterVisionVerdict,
  type QualityFacts,
} from "./upcoming-quality";
import { checkEmbeddable, fetchVideoMetas } from "./youtube-meta";
import { searchYouTube, type SearchVideo } from "./youtube-search";
import {
  MIN_BATCH_SIZE,
  autoPrepareDecision,
  emptyRunSummary,
  evaluateEmbeddability,
  evaluateUpcomingAssets,
  filterNewCandidates,
  formatHourIst,
  formatIstDate,
  isPaidStorefrontChannel,
  istParts,
  nextDropAt,
  normalizeUpcomingItem,
  orderCandidatesForMix,
  parseSlate,
  posterNeedsVerticalUpgrade,
  slugifyTitle,
  targetScheduledCount,
  titleKey,
  type PosterCheck,
  type UpcomingCandidate,
  type UpcomingMovie,
  type UpcomingRun,
  type UpcomingState,
  type VideoAssetCheck,
} from "./upcoming-schedule";
import {
  clearUpcomingPrepareJob,
  loadUpcomingPrepareJob,
  loadUpcomingState,
  saveUpcomingPrepareJob,
  saveUpcomingState,
  withUpcomingLock,
} from "./upcoming-store";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_TRAILER_CANDIDATES = 2;
const MAX_MOVIE_CANDIDATES = 3;
// Each HTTP invocation on the Workers Free plan is limited to 50 subrequests.
// The planner therefore runs as small persisted job steps: each tick verifies
// at most one candidate, and the GitHub Actions / admin UI loops the endpoint
// until `done` is true. The lock only needs to cover the quick start/finish
// writes now, not the whole slate.
const PREPARE_LOCK_TTL_MS = 5 * 60 * 1000;
const PREPARE_JOB_LEASE_MS = 20 * 60 * 1000;
const MAX_DISCOVERY_ROUNDS = 2;
const MAX_POSTER_SOURCES = 3;
const MAX_POSTER_REFERENCES = 2;
const MAX_POSTER_REFERENCE_BYTES = 3 * 1024 * 1024;
const MAX_POSTER_GENERATION_ATTEMPTS = 2;

const NOT_FULL_MOVIE_HINTS = [
  "trailer",
  "teaser",
  "review",
  "reaction",
  "explained",
  "breakdown",
  "scene",
  "clip",
  "lyrical",
  "interview",
  "making of",
  "behind the scenes",
  "fan made",
  "fanmade",
  "parody",
  "mashup",
  "short film",
  "public review",
  "audio launch",
  "press meet",
];

/* -------------------------------------------------------------------------- */
/* Prompt                                                                      */
/* -------------------------------------------------------------------------- */

export function buildSlatePrompt(input: {
  count: number;
  targetPublishAt: string;
  existingTitles: string[];
  recentRejected?: string[];
  /** 2nd ask after a stale/duplicate slate; pushes the model off its repeats. */
  retryAttempt?: number;
}): string {
  const p = istParts(input.targetPublishAt);
  const dateLabel = `${formatIstDate(input.targetPublishAt)} ${p.year}`;
  const clock = formatHourIst(p.hour, p.minute);
  const existing = input.existingTitles
    .map((title) => title.trim())
    .filter(Boolean)
    .slice(0, 500)
    .join(" | ");
  const rejected = (input.recentRejected ?? [])
    .map((title) => title.trim())
    .filter(Boolean)
    .slice(0, 160)
    .join(" | ");
  const only = Math.max(1, Math.trunc(input.count));
  return [
    'You are the content planner for TOTT, an Indian movie streaming website.',
    `Pick ${only} real feature films for the "Next on ToTT" slate that premieres on ${dateLabel} at ${clock} IST.`,
    "",
    "Rules:",
    "- Do not refuse or return an error object. Always return your best-effort JSON slate of real feature films that are likely to have a free full-movie upload on YouTube; the server verifies every title and link and rejects anything that fails, so a guess that fails verification is harmless while a refusal leaves the slate empty.",
    "- Only real, already-released feature films. Every pick MUST have an English Wikipedia article about the film itself with the exact title and release year you state. Before answering, check each pick against what you know of Wikipedia: exact film title, real first release year, and it is a feature film (not a song, actor, web series or upcoming project). Never invent sequels, remakes, future films or titles you are unsure about — if in doubt, pick a more famous film instead.",
    "- Release year must be 2023 or earlier; strongly prefer well-known films from roughly 1990-2022. Never propose anything released in 2024, 2025 or 2026, unreleased/upcoming films, or very recent OTT releases that will not have a free full-movie YouTube upload.",
    "- The title field must be the film's actual title, spelled exactly as its Wikipedia article title (without a trailing year). NEVER output a YouTube video title, channel name, actor/actress name, director credit, possessive credit line (e.g. \"Actor Name's Film\"), hashtag, ALL-CAPS upload label, or upload/format words such as \"New\", \"Latest\", \"Released\", \"Hindi Dubbed\", \"South Action\", \"Korean Thriller Movie\", \"Full Movie\", \"Review\", \"HD\", \"1080p\" or \"4K\". If you would not find it as a Wikipedia film article, do not include it.",
    "- The COMPLETE movie must be available to watch for FREE on YouTube right now, on a public upload with embedding enabled - not a rent/buy YouTube Movies title, not premium/members-only, not a trailer, scene, song, clip, review, reaction, explainer, recap or commentary video. The upload MUST be in Hindi: Hindi audio, or a Hindi-dubbed full upload for a film whose original language is not Hindi. Never propose a film whose complete upload is only in its original language (English-only, Korean-only, Chinese-only, Tamil-only, etc.) with no Hindi audio or Hindi dub. TOTT embeds the full movie, so paid, non-embeddable, fake or commentary uploads are useless.",
    "- Any film industry, country or language of origin is allowed - Bollywood/Hindi, Hollywood, Tollywood/Telugu, Tamil, Malayalam, Kannada, Haryanvi, Punjabi, Bhojpuri, Bengali, Marathi, animated films, Korean, Chinese, Japanese/anime, Turkish, Spanish and so on - as long as the complete full-movie upload is in Hindi (Hindi audio or Hindi-dubbed) and every other rule here is met.",
    "- Every pick also needs an official trailer on YouTube; prefer a Hindi or Hindi-dubbed official trailer for non-Hindi-origin films when one exists.",
    "- Build a varied slate across different industries/origins instead of only Hindi/Bollywood films whenever you know real eligible films from other industries. Every pick must pass the same rules; if an industry has no eligible film you are sure about, substitute another eligible film and still return the full count.",
    "- Never repeat a title that is already on TOTT, already in the queue, or was already tried/rejected in recent runs (both lists below) - not even with a different year, punctuation or sequel suffix.",
    "- Use the exact, clean, real film title only. Never add upload words or tags such as 'Full Movie', 'Review', '[review]', 'HD', '(2024)', 'Explained', 'Trailer', 'Hindi Dubbed', 'New', 'South', brackets, pipe separators, quotes, hashtags, apostrophe credit lines or URLs to the title field. The title must contain at least one distinctive word from the film's actual name.",
    "- description must be a realistic spoiler-free 1-2 sentence synopsis (max 220 chars) of the actual film, not a review/explainer/upload description, not clickbait and not invented awards/box-office claims.",
    "- Return titles + metadata only. Never invent URLs; the server resolves and verifies poster, trailer and movie links itself and rejects anything that is not free and embeddable on YouTube.",
    '- language must be the film\'s original language (not its dub language), e.g. "Hindi", "English", "Korean", "Chinese", "Japanese", "Tamil", "Telugu", "Haryanvi", "Punjabi", "Malayalam".',
    '- tags may contain only: "Christmas", "Hollywood", "Haryanvi", "Korean", "Bollywood Classics" (optional; use only when accurate: mark Korean films with "Korean", English/Hollywood films with "Hollywood", Haryanvi films with "Haryanvi", Christmas films with "Christmas", and old Hindi-language Bollywood classics released in 2009 or earlier with "Bollywood Classics").',
    '- quality must be one of: "4K", "1080p", "720p", "HD".',
    ...(input.retryAttempt && input.retryAttempt > 0
      ? [
          "- Your previous response only repeated used/rejected titles or gave invalid entries. Return completely different, verifiable films this time.",
        ]
      : []),
    "",
    "Return ONLY strict JSON in this shape:",
    '{"items":[{"title":"Exact Movie Title","year":2015,"description":"1-2 sentence spoiler-free synopsis (max 220 chars)","language":"English","genre":"Action","quality":"1080p","tags":["Hollywood"],"director":"Name","stars":"Lead Actor, Lead Actress"}]}',
    "",
    `Already on TOTT / queued (do NOT pick these): ${existing || "(none)"}`,
    `Already tried and rejected recently (do NOT propose these again): ${rejected || "(none)"}`,
  ].join("\n");
}

/* -------------------------------------------------------------------------- */
/* Small YouTube helpers                                                       */
/* -------------------------------------------------------------------------- */

function parseLengthSeconds(length: string): number | null {
  if (!length) return null;
  const parts = length.split(":").map((part) => Number(part.trim()));
  if (parts.some((part) => !Number.isFinite(part))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

async function loadMetas(ids: string[]): Promise<Map<string, VideoMeta>> {
  const unique = [...new Set(ids)].filter((id) => /^[\w-]{11}$/.test(id));
  if (unique.length === 0) return new Map<string, VideoMeta>();
  try {
    return await fetchVideoMetas(unique);
  } catch (error) {
    console.warn("YouTube metadata lookup failed:", (error as Error).message);
    return new Map<string, VideoMeta>();
  }
}

/**
 * Strict embeddability gate for queue assets. The full movie must be a public,
 * free YouTube upload that plays inside our iframe; rent/buy storefronts and
 * embedding-disabled uploads are rejected. The YouTube Data API's explicit
 * `embeddable` flag is authoritative when a key is configured; on the scrape
 * path (or when the API omits the flag) oEmbed must positively confirm it.
 */
async function verifyEmbeddable(meta: VideoMeta): Promise<{ ok: boolean; note?: string }> {
  if (isPaidStorefrontChannel(meta.channel || "")) {
    return { ok: false, note: "paid/rental storefront, not a free upload" };
  }
  if (meta.embeddable === false) return evaluateEmbeddability({ embeddable: false });
  if (meta.embeddable === true) return evaluateEmbeddability({ embeddable: true });
  const oembed = await checkEmbeddable(meta.videoId);
  return evaluateEmbeddability({ oembed });
}

function verificationHeroItem(candidate: UpcomingCandidate, videoId: string): HeroItem {
  return {
    id: `check-${videoId}`,
    title: candidate.title,
    badge: "",
    genre: candidate.genre || "Movie",
    description: "",
    certification: "",
    year: candidate.year,
    trailer: {
      youtubeId: videoId,
      match: [candidate.title],
      channels: [],
      exclude: [],
      requireHindi: false,
      allowTeaser: false,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Trailer verification                                                        */
/* -------------------------------------------------------------------------- */

type TrailerResolution =
  | { ok: true; check: VideoAssetCheck; meta: VideoMeta }
  | { ok: false; failures: string[]; attempted: VideoAssetCheck[] };

async function resolveTrailer(
  candidate: UpcomingCandidate,
  now: Date,
): Promise<TrailerResolution> {
  const hindi = candidate.language.toLowerCase().includes("hindi");
  const queries = [
    `${candidate.title} ${candidate.year} official trailer${hindi ? " hindi" : ""}`,
    `${candidate.title} official trailer`,
  ];
  const seen = new Set<string>();
  const failures: string[] = [];
  const attempted: VideoAssetCheck[] = [];

  for (const query of queries) {
    let videos: SearchVideo[];
    try {
      videos = await searchYouTube(query, 10);
    } catch (error) {
      failures.push(`trailer search failed: ${(error as Error).message}`);
      continue;
    }

    const shortlist = videos
      .filter((video) => {
        if (!/^[\w-]{11}$/.test(video.videoId)) return false;
        if (seen.has(video.videoId)) return false;
        if (!uploadTitleMatchesMovie(candidate.title, video.title)) return false;
        const lower = video.title.toLowerCase();
        if (DEFAULT_EXCLUDE.some((term) => lower.includes(term.toLowerCase()))) return false;
        if (/\b(full movie|full film|movie|film)\b/i.test(video.title) && !/trailer/i.test(video.title)) {
          return false;
        }
        const seconds = parseLengthSeconds(video.length);
        if (seconds !== null && (seconds < 45 || seconds > 720)) return false;
        return true;
      })
      .sort((a, b) => Number(isTrailerLike(b.title)) - Number(isTrailerLike(a.title)))
      .slice(0, MAX_TRAILER_CANDIDATES);

    if (shortlist.length === 0) continue;
    for (const video of shortlist) seen.add(video.videoId);

    const metas = await loadMetas(shortlist.map((video) => video.videoId));
    let best: { meta: VideoMeta; score: number } | null = null;

    for (const video of shortlist) {
      const meta = metas.get(video.videoId);
      if (!meta) {
        failures.push(`trailer ${video.videoId}: metadata unavailable`);
        continue;
      }
      const verification = verifyCandidate(
        verificationHeroItem(candidate, video.videoId),
        meta,
        { now, confidence: 0.5, source: "search" },
      );
      const check: VideoAssetCheck = {
        ok: verification.accepted,
        videoId: meta.videoId,
        title: meta.title.slice(0, 240),
        channel: meta.channel.slice(0, 160),
        durationSeconds: meta.durationSeconds,
        score: verification.score,
        ...(verification.accepted
          ? {}
          : { note: verification.failures.slice(0, 3).join("; ") }),
      };
      attempted.push(check);
      if (verification.accepted) {
        const embed = await verifyEmbeddable(meta);
        if (!embed.ok) {
          failures.push(`trailer ${meta.videoId}: ${embed.note ?? "embedding not verified"}`);
          continue;
        }
        if (!best || verification.score > best.score) {
          best = { meta, score: verification.score };
        }
      } else {
        failures.push(
          `trailer ${meta.videoId}: ${verification.failures.slice(0, 3).join("; ")}`,
        );
      }
    }

    if (best) {
      const hero = verificationHeroItem(candidate, best.meta.videoId);
      const verification = verifyCandidate(hero, best.meta, {
        now,
        confidence: 0.5,
        source: "search",
      });
      return {
        ok: true,
        meta: best.meta,
        check: {
          ok: true,
          videoId: best.meta.videoId,
          title: best.meta.title.slice(0, 240),
          channel: best.meta.channel.slice(0, 160),
          durationSeconds: best.meta.durationSeconds,
          score: verification.score,
        },
      };
    }
  }

  return {
    ok: false,
    failures: failures.length > 0 ? failures.slice(0, 8) : ["no matching trailer found on YouTube"],
    attempted,
  };
}

function isTrailerLike(title: string): boolean {
  return /\b(trailer|teaser|promo)\b|ट्रेलर|टीज़र|टीजर/i.test(title);
}

/* -------------------------------------------------------------------------- */
/* Full-movie verification                                                     */
/* -------------------------------------------------------------------------- */

type MovieResolution =
  | { ok: true; check: VideoAssetCheck; meta: VideoMeta }
  | { ok: false; failures: string[] };

async function resolveMovie(
  candidate: UpcomingCandidate,
  facts: QualityFacts | null,
  usedVideoIds: Set<string>,
  trailerVideoId: string,
): Promise<MovieResolution> {
  const hindiOrigin =
    /^(hindi|haryanvi|bhojpuri|urdu)\b/i.test(candidate.language || "") ||
    /hindi/i.test(facts?.language ?? "");
  const queries = hindiOrigin
    ? [
        `${candidate.title} ${candidate.year} full movie`,
        `${candidate.title} full movie hindi`,
      ]
    : [
        `${candidate.title} ${candidate.year} full movie hindi dubbed`,
        `${candidate.title} full movie hindi`,
        `${candidate.title} full movie`,
      ];
  const seen = new Set<string>();
  const failures: string[] = [];
  const expectedRuntimeSeconds =
    typeof facts?.runtimeMinutes === "number" && facts.runtimeMinutes > 0
      ? facts.runtimeMinutes * 60
      : null;
  const fullMarkerSort =
    /\bfull\s+(?:[a-z0-9]+\s+){0,4}(?:movie|film)\b/i;
  // Scraped search results include the duration; use it to try the uploads
  // whose length matches the verified film runtime first instead of arbitrary
  // results (a 4-minute clip or a trimmed upload must not take the only slot).
  const runtimeRank = (video: SearchVideo): number => {
    if (!expectedRuntimeSeconds) return 0;
    const seconds = parseLengthSeconds(video.length);
    if (seconds === null) return 0;
    const ratio = seconds / expectedRuntimeSeconds;
    if (ratio < 0.88 || ratio > 1.15) return -2;
    return 1 - Math.min(0.9, Math.abs(ratio - 1));
  };

  for (const query of queries) {
    let videos: SearchVideo[];
    try {
      videos = await searchYouTube(query, 12);
    } catch (error) {
      failures.push(`movie search failed: ${(error as Error).message}`);
      continue;
    }

    const shortlist = videos
      .filter((video) => {
        if (!/^[\w-]{11}$/.test(video.videoId)) return false;
        if (seen.has(video.videoId)) return false;
        if (!uploadTitleMatchesMovie(candidate.title, video.title)) return false;
        const lower = video.title.toLowerCase();
        if (NOT_FULL_MOVIE_HINTS.some((term) => lower.includes(term))) return false;
        if (/\bpart\s*[1-9]\b/i.test(video.title)) return false;
        const seconds = parseLengthSeconds(video.length);
        if (seconds !== null && (seconds < 40 * 60 || seconds > 4 * 60 * 60)) return false;
        return true;
      })
      .sort((a, b) => {
        const full =
          Number(fullMarkerSort.test(b.title)) - Number(fullMarkerSort.test(a.title));
        if (full !== 0) return full;
        if (!hindiOrigin) {
          const hindi = Number(/\bhindi\b/i.test(b.title)) - Number(/\bhindi\b/i.test(a.title));
          if (hindi !== 0) return hindi;
        }
        const rank = runtimeRank(b) - runtimeRank(a);
        if (rank !== 0) return rank;
        return 0;
      })
      .slice(0, MAX_MOVIE_CANDIDATES);

    if (shortlist.length === 0) continue;
    for (const video of shortlist) seen.add(video.videoId);

    const metas = await loadMetas(shortlist.map((video) => video.videoId));
    let best: { meta: VideoMeta; score: number } | null = null;

    for (const video of shortlist) {
      const meta = metas.get(video.videoId);
      if (!meta) {
        failures.push(`movie ${video.videoId}: metadata unavailable`);
        continue;
      }
      if (meta.videoId === trailerVideoId) {
        failures.push(`movie ${meta.videoId}: same as the trailer`);
        continue;
      }
      if (usedVideoIds.has(meta.videoId)) {
        failures.push(`movie ${meta.videoId}: already used by another queued title`);
        continue;
      }
      if (meta.live) {
        failures.push(`movie ${meta.videoId}: live stream, not a movie upload`);
        continue;
      }
      const legacy = verifyReupload(
        { id: `up-${slugifyTitle(candidate.title)}`, title: candidate.title, year: candidate.year },
        {
          videoId: meta.videoId,
          title: meta.title,
          channel: meta.channel,
          durationSeconds: meta.durationSeconds,
          playable: meta.playable,
          embeddable: meta.embeddable,
          error: meta.error,
        },
      );
      const planner = evaluatePlannerMovieUpload({
        candidate: {
          title: candidate.title,
          year: candidate.year,
          language: candidate.language,
          description: candidate.description,
          genre: candidate.genre,
        },
        facts,
        upload: {
          videoId: meta.videoId,
          title: meta.title,
          description: meta.description,
          channel: meta.channel,
          durationSeconds: meta.durationSeconds,
          playable: meta.playable,
          embeddable: meta.embeddable,
          live: meta.live,
          defaultAudioLanguage: meta.defaultAudioLanguage,
          error: meta.error,
        },
      });
      const mergedFailures = [
        ...planner.failures,
        ...legacy.failures.filter((failure) => !planner.failures.includes(failure)),
      ];
      if (mergedFailures.length > 0) {
        failures.push(
          `movie ${meta.videoId}: ${mergedFailures.slice(0, 4).join("; ")}`,
        );
        continue;
      }
      const embed = await verifyEmbeddable(meta);
      if (!embed.ok) {
        failures.push(`movie ${meta.videoId}: ${embed.note ?? "embedding not verified"}`);
        continue;
      }
      if (!best || planner.score > best.score) {
        best = { meta, score: planner.score };
      }
    }

    if (best) {
      return {
        ok: true,
        meta: best.meta,
        check: {
          ok: true,
          videoId: best.meta.videoId,
          title: best.meta.title.slice(0, 240),
          channel: best.meta.channel.slice(0, 160),
          durationSeconds: best.meta.durationSeconds,
          score: best.score,
        },
      };
    }
  }

  return {
    ok: false,
    failures: failures.length > 0 ? failures.slice(0, 8) : ["no matching full movie found on YouTube"],
  };
}

/* -------------------------------------------------------------------------- */
/* Poster verification                                                         */
/* -------------------------------------------------------------------------- */

type PosterReference = {
  url: string;
  source: string;
  dataUrl: string;
  width: number;
  height: number;
  bytes: number;
  format: "png" | "jpeg" | "webp" | "gif";
};

async function fetchPosterReference(
  url: string,
  source: string,
): Promise<{ ok: true; reference: PosterReference } | { ok: false; note: string }> {
  if (!/^https:\/\//i.test(url)) return { ok: false, note: "poster URL must be https" };
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      headers: { Accept: "image/*,*/*;q=0.8", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      return { ok: false, note: `poster URL returned HTTP ${response.status}` };
    }
    const type = (response.headers.get("content-type") || "").toLowerCase();
    if (type && !type.startsWith("image/")) {
      return { ok: false, note: `poster URL is not an image (${type})` };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length < 1500) {
      return { ok: false, note: "poster image is a placeholder or too small" };
    }
    if (bytes.length > MAX_POSTER_REFERENCE_BYTES) {
      return { ok: false, note: "poster reference image is too large" };
    }
    const dims = readImageDimensions(bytes);
    if (!dims) {
      return { ok: false, note: "could not read poster image dimensions" };
    }
    const dataUrl = `data:${imageMimeType(dims.format)};base64,${Buffer.from(bytes).toString("base64")}`;
    return {
      ok: true,
      reference: {
        url,
        source,
        dataUrl,
        width: dims.width,
        height: dims.height,
        bytes: bytes.length,
        format: dims.format,
      },
    };
  } catch (error) {
    return { ok: false, note: `poster check failed: ${(error as Error).message}` };
  }
}

function dataUrlImageBytes(dataUrl: string): Uint8Array | null {
  const match = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) return null;
  const bytes = Buffer.from(match[1].replace(/\s+/g, ""), "base64");
  return bytes.length > 0 ? new Uint8Array(bytes) : null;
}

function posterVisionMime(
  format: "png" | "jpeg" | "webp" | "gif",
): "image/jpeg" | "image/png" | "image/webp" {
  if (format === "png") return "image/png";
  if (format === "webp") return "image/webp";
  return "image/jpeg";
}

/**
 * Art-direction judgement (Groq vision -> OpenRouter -> Qwen chat). Returns
 * null when vision is not configured/unavailable so the deterministic poster
 * checks alone decide; poster generation never depends on a vision key.
 */
async function judgePosterDataUrl(
  dataUrl: string,
  input: {
    name: string;
    width: number;
    height: number;
    bytes: number;
    format: "png" | "jpeg" | "webp" | "gif";
  },
): Promise<PosterVisionVerdict | null> {
  try {
    const result = await judgePosterImage({
      id: `poster-${Date.now().toString(36)}`,
      kind: "image",
      name: input.name.slice(0, 80),
      mime: posterVisionMime(input.format),
      width: input.width,
      height: input.height,
      bytes: input.bytes,
      dataUrl,
    });
    if (!result.ok) return null;
    return {
      ok: true,
      verdict: result.verdict,
      score: result.score,
      reason: result.reason,
    };
  } catch {
    return null;
  }
}

/**
 * Generates a 9:16 poster from an official poster / thumbnail reference
 * (Workers AI first, Qwen bridge as fallback). The returned bytes are verified
 * to actually be 9:16 and large enough before they are stored, and when poster
 * vision is available an ugly output is rejected so the caller can retry
 * another reference instead of pinning bad art to the homepage.
 */
async function generateNineSixteenPosterFromReference(input: {
  item: { title: string; year?: string | number };
  reference: PosterReference;
  itemId: string;
}): Promise<
  | { ok: true; check: PosterCheck }
  | { ok: false; note: string; rejectedByVision?: boolean }
> {
  try {
    const generated = await generateImage({
      prompt: posterPrompt(input.item, "clean", "9:16"),
      aspectRatio: "9:16",
      image: input.reference.dataUrl,
    });
    const bytes = dataUrlImageBytes(generated.dataUrl);
    if (!bytes) return { ok: false, note: "image generator returned an unusable image" };
    const dims = readImageDimensions(bytes);
    if (!dims) return { ok: false, note: "image generator returned unreadable dimensions" };
    const dimensionCheck = evaluateGeneratedPoster({
      width: dims.width,
      height: dims.height,
      bytes: bytes.length,
    });
    if (!dimensionCheck.ok) {
      return {
        ok: false,
        note:
          dimensionCheck.reason ||
          `generated output ${dims.width}x${dims.height} failed 9:16 checks`,
      };
    }
    const vision = await judgePosterDataUrl(generated.dataUrl, {
      name: `${typeof input.item.title === "string" ? input.item.title : "poster"}-generated`,
      width: dims.width,
      height: dims.height,
      bytes: bytes.length,
      format: dims.format,
    });
    if (vision?.ok && vision.verdict === "regenerate") {
      return {
        ok: false,
        rejectedByVision: true,
        note: `poster vision rejected generated image (score ${vision.score}/100: ${vision.reason || "low quality"})`,
      };
    }
    const storedUrl = await storeMoviePoster(input.itemId, generated, { unique: true });
    const visionNote = vision?.ok
      ? `; art-direction score ${vision.score}/100${vision.reason ? ` (${vision.reason.slice(0, 120)})` : ""}`
      : "";
    const generatorNote = generated.provider ? ` via ${generated.provider}` : "";
    return {
      ok: true,
      check: {
        ok: true,
        url: storedUrl,
        source: generated.provider || "qwen",
        aspectRatio: "9:16",
        width: dims.width,
        height: dims.height,
        reference: input.reference.url,
        note: `9:16 poster generated${generatorNote} from ${input.reference.source} reference (${input.reference.width}x${input.reference.height})${visionNote}`,
      },
    };
  } catch (error) {
    return {
      ok: false,
      note: `Poster generation failed: ${(error as Error).message.slice(0, 240)}`,
    };
  }
}

async function tmdbPosterUrl(title: string, year: string): Promise<string | null> {
  const token = (process.env.TMDB_READ_ACCESS_TOKEN || "").trim();
  const apiKey = (process.env.TMDB_API_KEY || process.env.NEXT_PUBLIC_TMDB_API_KEY || "").trim();
  if (!token && !apiKey) return null;
  try {
    const url = new URL("https://api.themoviedb.org/3/search/movie");
    url.searchParams.set("query", title);
    url.searchParams.set("include_adult", "false");
    url.searchParams.set("language", "en-US");
    if (year) url.searchParams.set("year", year);
    if (!token && apiKey) url.searchParams.set("api_key", apiKey);
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as {
      results?: Array<{ title?: string; release_date?: string; poster_path?: string }>;
    };
    const wanted = titleKey(title);
    const results = (body.results ?? []).filter(
      (entry) => typeof entry.poster_path === "string" && entry.poster_path.length > 1,
    );
    results.sort((a, b) => {
      const aTitle = titleKey(a.title ?? "") === wanted ? 0 : 1;
      const bTitle = titleKey(b.title ?? "") === wanted ? 0 : 1;
      const aYear = year && (a.release_date ?? "").startsWith(year) ? 0 : 1;
      const bYear = year && (b.release_date ?? "").startsWith(year) ? 0 : 1;
      return aTitle - bTitle || aYear - bYear;
    });
    const posterPath = results[0]?.poster_path;
    return posterPath ? `https://image.tmdb.org/t/p/w500${posterPath}` : null;
  } catch {
    return null;
  }
}

async function imdbPosterUrl(title: string, year: string): Promise<string | null> {
  try {
    const query = `${title} ${year}`.trim();
    const url = `https://v2.sg.media-imdb.com/suggestion/x/${encodeURIComponent(query)}.json`;
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as unknown;
    return pickImdbSuggestionPoster(body, { title, year })?.url ?? null;
  } catch {
    return null;
  }
}

async function omdbPosterUrl(title: string, year: string): Promise<string | null> {
  const apiKey = (process.env.OMDB_API_KEY || "").trim();
  if (!apiKey) return null;
  try {
    const url = new URL("https://www.omdbapi.com/");
    url.searchParams.set("t", title);
    if (year) url.searchParams.set("y", year);
    url.searchParams.set("apikey", apiKey);
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { Response?: string; Poster?: string };
    if (body.Response === "False") return null;
    const poster = typeof body.Poster === "string" ? body.Poster : "";
    return /^https:\/\//i.test(poster) ? poster : null;
  } catch {
    return null;
  }
}

async function resolvePoster(
  candidate: Pick<UpcomingCandidate, "title" | "year">,
  itemId: string,
  facts?: QualityFacts | null,
  options: { existingPoster?: PosterCheck | null } = {},
): Promise<PosterCheck> {
  const notes: string[] = [];
  const sources: Array<{ url: string; source: string }> = [];
  const push = (url: string | null | undefined, source: string) => {
    if (url) sources.push({ url, source });
  };

  // Official poster sources only (Wikipedia/OMDb facts poster, IMDb web
  // lookup, TMDB/OMDb when configured). YouTube thumbnails are 16:9 video
  // stills and are deliberately never used as poster references: a genuine
  // 9:16 poster is kept directly, otherwise the sharpest official portrait
  // poster becomes the reference for a 9:16 generation.
  //
  // The Wikipedia/OMDb record already verified during the facts stage carries
  // the official poster URL (zero extra lookup). IMDb web lookup adds a
  // high-resolution official poster when available; TMDB/OMDb lookups only
  // run when the facts record had no poster, keeping subrequests bounded.
  const factPosterSource =
    facts?.source === "omdb" ? "omdb" : /^wikipedia/i.test(facts?.source ?? "") ? "wikipedia" : "omdb";
  if (facts?.posterUrl) {
    push(facts.posterUrl, factPosterSource);
  }
  push(await imdbPosterUrl(candidate.title, candidate.year), "imdb");
  if (!facts?.posterUrl) {
    push(await tmdbPosterUrl(candidate.title, candidate.year), "tmdb");
    push(await omdbPosterUrl(candidate.title, candidate.year), "omdb");
  }

  // Hybrid poster decision:
  //  1. A native 9:16 official poster is kept when it is sharp enough and the
  //     art-direction check (when vision is configured) agrees.
  //  2. Otherwise a sharp official portrait reference becomes the image
  //     generation input; the 9:16 result is dimension-checked and
  //     art-direction-checked before it can enter the queue.
  //  3. If image generation fails (quota exhaustion, bridge auth outage), keep
  //     the sharpest verified official portrait poster as an explicit
  //     fallback instead of rejecting the film. YouTube thumbnails are still
  //     never accepted.
  //  4. If no official poster can be found the candidate fails poster checks
  //     instead of shipping a blurry 16:9 YouTube thumbnail.
  const seen = new Set<string>();
  const generationPool: Array<{
    reference: PosterReference;
    assessment: PosterAssessment;
  }> = [];
  const portraitFallbacks: Array<{
    reference: PosterReference;
    assessment: PosterAssessment;
  }> = [];
  let fetchedCount = 0;

  for (const entry of sources) {
    if (seen.has(entry.url)) continue;
    seen.add(entry.url);
    if (fetchedCount >= MAX_POSTER_SOURCES || generationPool.length >= MAX_POSTER_REFERENCES) {
      break;
    }
    fetchedCount += 1;
    const fetched = await fetchPosterReference(entry.url, entry.source);
    if (!fetched.ok) {
      notes.push(`${entry.source}: ${fetched.note}`);
      continue;
    }
    const reference = fetched.reference;
    const assessment = evaluatePosterSource({
      source: entry.source,
      width: reference.width,
      height: reference.height,
      bytes: reference.bytes,
    });
    if (!assessment.usableAsReference && !assessment.canKeepDirectly) {
      notes.push(
        `${entry.source} ${reference.width}x${reference.height}: ${assessment.reasons[0] ?? "below quality threshold"}`,
      );
      continue;
    }
    let vision: PosterVisionVerdict | null = null;
    if (assessment.canKeepDirectly) {
      vision = await judgePosterDataUrl(reference.dataUrl, {
        name: `${candidate.title}-${entry.source}`,
        width: reference.width,
        height: reference.height,
        bytes: reference.bytes,
        format: reference.format,
      });
      if (vision?.ok && vision.verdict === "regenerate") {
        notes.push(
          `${entry.source} 9:16 poster flagged by vision (${vision.score}/100: ${vision.reason || "low quality"})`,
        );
      }
    }
    const action = decidePosterAction({ assessment, vision });
    if (action === "keep") {
      return {
        ok: true,
        url: reference.url,
        source: entry.source,
        aspectRatio: "9:16",
        width: reference.width,
        height: reference.height,
        note: `kept native 9:16 ${entry.source} poster (${reference.width}x${reference.height}, quality ${assessment.score}/100${
          vision?.ok ? `, vision ${vision.score}/100` : ""
        })`,
      };
    }
    if (action === "generate") {
      generationPool.push({ reference, assessment });
      if (assessment.canFallbackToPortrait) {
        portraitFallbacks.push({ reference, assessment });
      }
    } else {
      notes.push(
        `${entry.source} ${reference.width}x${reference.height}: ${assessment.reasons.join(", ") || "unusable poster"}`,
      );
    }
  }

  const officialPoster = (source: string) =>
    source === "wikipedia" || source === "imdb" || source === "tmdb" || source === "omdb" ? 1 : 0;
  const rankPortrait = (
    a: { reference: PosterReference; assessment: PosterAssessment },
    b: { reference: PosterReference; assessment: PosterAssessment },
  ) =>
    officialPoster(b.reference.source) - officialPoster(a.reference.source) ||
    b.assessment.score - a.assessment.score ||
    b.reference.width * b.reference.height - a.reference.width * a.reference.height;
  generationPool.sort(rankPortrait);
  portraitFallbacks.sort(rankPortrait);
  const attempts = generationPool.slice(0, MAX_POSTER_GENERATION_ATTEMPTS);

  if (attempts.length === 0) {
    return {
      ok: false,
      url: "",
      source: "none",
      note: notes.slice(0, 3).join("; ") || "no usable poster reference found",
    };
  }

  const item = { title: candidate.title, year: candidate.year };
  const generationFailures: string[] = [];
  for (const { reference, assessment } of attempts) {
    const generated = await generateNineSixteenPosterFromReference({
      item,
      reference,
      itemId,
    });
    if (generated.ok) return generated.check;
    notes.push(
      `${reference.source} ${reference.width}x${reference.height} ref (quality ${assessment.score}): ${generated.note}`,
    );
    generationFailures.push(generated.note);
  }

  const fallback = portraitFallbacks[0];
  if (fallback) {
    return persistPortraitFallbackPoster({
      itemId,
      reference: fallback.reference,
      assessment: fallback.assessment,
      failureNote: generationFailures[0] ?? "image generation unavailable",
      existingPoster: options.existingPoster ?? null,
    });
  }

  return {
    ok: false,
    url: "",
    source: "none",
    note: notes.slice(0, 3).join("; ") || "no verified 9:16 poster generated",
  };
}

/**
 * Stores a verified official portrait poster as the queue's last-resort art
 * when AI generation is unavailable. Persisting the bytes keeps the poster
 * durable under `/api/artwork/posters/...`; if artwork storage fails we keep
 * the already-fetched official https URL instead of dropping the film.
 */
async function persistPortraitFallbackPoster(input: {
  itemId: string;
  reference: PosterReference;
  assessment: PosterAssessment;
  failureNote: string;
  existingPoster?: PosterCheck | null;
}): Promise<PosterCheck> {
  const { reference, assessment, existingPoster } = input;
  // A retry for an already-scheduled fallback row must not commit the same
  // bytes again. Reusing the existing artwork keeps the queue unchanged and
  // lets the upgrade phase move on without a write.
  if (
    existingPoster?.ok &&
    existingPoster.fallback &&
    existingPoster.url &&
    existingPoster.source === reference.source &&
    existingPoster.reference === reference.url &&
    existingPoster.width === reference.width &&
    existingPoster.height === reference.height
  ) {
    return existingPoster;
  }
  let url = reference.url;
  try {
    url = await storeMoviePoster(
      input.itemId,
      {
        url: "",
        dataUrl: reference.dataUrl,
        contentType: imageMimeType(reference.format),
        bytes: reference.bytes,
        provider: reference.source,
      },
      { unique: true },
    );
  } catch (error) {
    console.warn(
      `Portrait fallback poster could not be stored for ${input.itemId}: ${(error as Error).message}`,
    );
  }
  const reason = input.failureNote.replace(/\s+/g, " ").trim().slice(0, 140);
  return {
    ok: true,
    url,
    source: reference.source,
    aspectRatio: "portrait",
    width: reference.width,
    height: reference.height,
    fallback: true,
    reference: reference.url,
    note: `official ${reference.source} ${reference.width}x${reference.height} portrait poster (quality ${assessment.score}/100) kept because 9:16 generation failed: ${reason}`,
  };
}

function shouldUpgradeScheduledPoster(item: UpcomingMovie, targetPublishAt: string): boolean {
  return (
    item.status === "scheduled" &&
    item.publishAt === targetPublishAt &&
    posterNeedsVerticalUpgrade(item.checks.poster) &&
    /^(?:https:\/\/|\/api\/artwork\/|\/artwork\/)/i.test(item.poster)
  );
}

/** Upgrade one legacy scheduled row whose stored poster was not verified 9:16. */
async function upgradeScheduledPosterItem(
  item: UpcomingMovie,
): Promise<{ item: UpcomingMovie; changed: boolean }> {
  try {
    const poster = await resolvePoster({ title: item.title, year: item.year }, item.id, null, {
      existingPoster: item.checks.poster,
    });
    if (!poster.ok) {
      console.warn(`Legacy poster upgrade failed for ${item.title}: ${poster.note}`);
      return { item, changed: false };
    }
    // Provider is still down: resolvePoster returned the exact same official
    // portrait fallback. Skip the write (the hourly retry will try again).
    if (
      poster.fallback &&
      item.checks.poster.fallback &&
      poster.source === item.checks.poster.source &&
      poster.reference === item.checks.poster.reference
    ) {
      return { item, changed: false };
    }
    return {
      changed: true,
      item: {
        ...item,
        poster: poster.url,
        checks: { ...item.checks, poster },
      },
    };
  } catch (error) {
    console.warn(
      `Legacy poster upgrade failed for ${item.title}: ${(error as Error).message}`,
    );
    return { item, changed: false };
  }
}

/* -------------------------------------------------------------------------- */
/* Web verification + hybrid discovery                                         */
/* -------------------------------------------------------------------------- */

type FactsOutcome =
  | { ok: true; candidate: UpcomingCandidate; facts: QualityFacts }
  | { ok: false; failures: string[] };

/**
 * Confirm the proposed title against real film records (Wikipedia, OMDb when
 * keyed) before spending YouTube/vision calls on it. Also replaces the model's
 * description/director/stars with verified facts so a hallucinated synopsis
 * cannot reach the queue.
 */
async function verifyCandidateFacts(candidate: UpcomingCandidate): Promise<FactsOutcome> {
  const lookup: FactsLookupResult = await lookupMovieFacts(candidate.title, candidate.year);
  if (lookup.status !== "ok") {
    return {
      ok: false,
      failures: [
        lookup.status === "not_found"
          ? `not verified on Wikipedia/OMDb: ${lookup.detail}`
          : `web verification failed: ${lookup.detail}`,
      ],
    };
  }
  const matched = matchCandidateToFacts(candidate, lookup.facts);
  if (!matched.ok) return { ok: false, failures: matched.failures };
  const enriched = enrichCandidateWithFacts(candidate, lookup.facts);
  if (!/^(19|20)\d{2}$/.test(enriched.year)) {
    return {
      ok: false,
      failures: [`web facts for "${lookup.facts.title}" did not include a release year`],
    };
  }
  return { ok: true, candidate: enriched, facts: lookup.facts };
}

/**
 * Hybrid fallback: when Groq only repeats used/rejected titles (or returns too
 * few fresh ones), discover real "Full Movie" uploads on YouTube directly and
 * turn the upload titles into clean film candidates. Those still go through
 * the same web-fact verification, trailer search and strict movie gate.
 */
async function discoverFullMovieCandidates(input: {
  now: Date;
  historyKeys: Set<string>;
  existingTitleKeys: Set<string>;
  maxCandidates: number;
}): Promise<UpcomingCandidate[]> {
  const year = input.now.getUTCFullYear();
  // Bias discovery toward well-known older feature films: current-year upload
  // results are dominated by unverifiable regional/new titles, while famous
  // 2000s-2010s films reliably have free full-movie uploads and Wikipedia pages.
  const queries = [
    "hindi full movie 2015",
    "hindi full movie 2012",
    "hindi full movie 2008",
    "bollywood full movie 2016",
    "hollywood movie hindi dubbed full movie",
    "korean movie hindi dubbed full movie",
    "chinese movie hindi dubbed full movie",
    "japanese anime movie hindi dubbed full movie",
    "animated movie hindi dubbed full movie",
    "south indian movie hindi dubbed full movie",
    "tollywood full movie hindi dubbed",
    "tamil full movie hindi dubbed",
    "telugu full movie hindi dubbed",
    "malayalam full movie hindi dubbed",
    "kannada full movie hindi dubbed",
    "haryanvi full movie",
    "punjabi full movie",
    `hindi full movie ${year - 2}`,
  ];
  const seen = new Set<string>(input.historyKeys);
  for (const key of input.existingTitleKeys) seen.add(key);
  const discovered: UpcomingCandidate[] = [];

  for (const query of queries) {
    if (discovered.length >= input.maxCandidates) break;
    let videos: SearchVideo[];
    try {
      videos = await searchYouTube(query, 20);
    } catch {
      continue;
    }
    for (const video of videos) {
      if (discovered.length >= input.maxCandidates) break;
      const parsed = parseDiscoveryUploadTitle(video.title, year);
      if (!parsed) continue;
      if (isTitleExcluded(parsed.title, input.historyKeys)) continue;
      const key = titleKey(parsed.title);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      discovered.push({
        title: parsed.title,
        year: parsed.year ?? "",
        description: "",
        language: parsed.language,
        genre: "",
        quality: "HD",
        tags: parsed.tags,
      });
    }
  }
  return discovered;
}

/* -------------------------------------------------------------------------- */
/* Run orchestration                                                           */
/* -------------------------------------------------------------------------- */

export type UpcomingPrepareOptions = {
  trigger?: string;
  dryRun?: boolean;
  now?: Date;
  count?: number;
  /** Local development only: a fixture slate instead of calling Groq. */
  devSlate?: unknown;
  /** Resume an in-flight multi-step prepare job. */
  jobId?: string;
};

export type UpcomingPrepareOutcome = {
  run: UpcomingRun | null;
  queued: number;
  items: UpcomingMovie[];
  skipped?: string;
  locked?: boolean;
  stale?: boolean;
  dryRun?: boolean;
  targetPublishAt?: string;
  jobId?: string;
  done?: boolean;
  phase?: PrepareJobPhase;
  progress?: string;
};

type PrepareJobPhase = "candidates" | "discover" | "upgrades" | "finish";

/**
 * One candidate is verified across three small Worker invocations:
 *   1. facts (Wikipedia/OMDb) + official trailer search
 *   2. full-movie search + authenticity gate
 *   3. poster quality / 9:16 generation
 * That keeps even the no-YouTube-API (scraping) path comfortably below
 * Cloudflare's 50 external subrequests per invocation.
 */
type PendingStage = "facts_trailer" | "movie" | "poster";

type PendingCandidate = {
  candidate: UpcomingCandidate;
  stage: PendingStage;
  enriched?: UpcomingCandidate;
  facts?: QualityFacts | null;
  trailer?: { check: VideoAssetCheck; description?: string };
  movie?: { check: VideoAssetCheck; minutes: number };
  itemId?: string;
};

type PrepareJob = {
  id: string;
  owner: string;
  trigger: string;
  dryRun: boolean;
  startedAt: string;
  /** Fixed planner clock so every tick sees the same day/drop window. */
  now: string;
  updatedAt: string;
  expiresAt: string;
  targetPublishAt: string;
  targetCount: number;
  wantFromModel: number;
  provider: string;
  model: string;
  run: UpcomingRun;
  candidates: UpcomingCandidate[];
  proposedCount: number;
  historyKeys: string[];
  knownKeys: string[];
  processedKeys: string[];
  accepted: UpcomingMovie[];
  usedVideoIds: string[];
  discoveryRounds: number;
  discoveryExhausted: boolean;
  upgradedIds: string[];
  /** Set when any accepted title used the official portrait fallback. */
  posterFallbackUsed?: boolean;
  pending: PendingCandidate | null;
  phase: PrepareJobPhase;
};

function lastPrepareRun(state: UpcomingState): UpcomingRun | null {
  return state.runs.find((run) => run.kind === "prepare") ?? null;
}

/** Stable, storage-safe queue id with enough of the job's random suffix. */
function prepareItemId(jobId: string, title: string): string {
  const jobPart = jobId.replace(/[^a-z0-9]/gi, "").slice(0, 14) || "job";
  const slug = slugifyTitle(title).slice(0, 24) || "movie";
  return `up-${jobPart}-${slug}`;
}

/**
 * Records the finished run and accepted items. Idempotent: a retried finish
 * tick after a partial save must not duplicate the run or the queue rows.
 */
async function saveFinishedRun(
  run: UpcomingRun,
  state: UpcomingState,
  acceptedItems: UpcomingMovie[],
  dryRun: boolean,
  message: string,
): Promise<UpcomingState> {
  const runExists = state.runs.some((entry) => entry.id === run.id);
  const itemIds = new Set(state.items.map((item) => item.id));
  const next: UpcomingState = {
    ...state,
    runs: runExists ? state.runs : [run, ...state.runs],
    items: dryRun
      ? state.items
      : [...state.items, ...acceptedItems.filter((item) => !itemIds.has(item.id))],
  };
  return saveUpcomingState(next, message);
}

function jobInProgress(job: PrepareJob): UpcomingPrepareOutcome {
  const pending = job.pending;
  const progress = pending
    ? `${job.accepted.length}/${job.targetCount} verified, checking ${pending.enriched?.title ?? pending.candidate.title} (${pending.stage})`
    : `${job.accepted.length}/${job.targetCount} verified, ${job.candidates.length} candidate(s) left`;
  return {
    run: job.run,
    queued: 0,
    items: [],
    dryRun: job.dryRun,
    targetPublishAt: job.targetPublishAt,
    jobId: job.id,
    done: false,
    phase: job.phase,
    progress,
  };
}

function nextPhaseAfterCandidates(job: PrepareJob): PrepareJobPhase {
  if (job.accepted.length >= job.targetCount) return "upgrades";
  if (job.candidates.length > 0) return "candidates";
  if (job.discoveryRounds < MAX_DISCOVERY_ROUNDS && !job.discoveryExhausted) return "discover";
  return "upgrades";
}

function rejectPending(
  job: PrepareJob,
  title: string,
  year: string | undefined,
  reason: string,
  failures: string[],
  extra: { trailerVideoId?: string; movieVideoId?: string } = {},
): void {
  job.run.items.push({
    title,
    ...(year ? { year } : {}),
    action: "rejected",
    reason,
    failures,
    ...extra,
  });
  job.run.summary.rejected += 1;
  job.pending = null;
  job.phase = nextPhaseAfterCandidates(job);
}

async function startPrepareJob(input: {
  options: UpcomingPrepareOptions;
  now: Date;
  nowMs: number;
  startedAt: string;
  dryRun: boolean;
  initialTrigger: string;
  owner: string;
}): Promise<UpcomingPrepareOutcome> {
  const { options, now, nowMs, startedAt, dryRun, initialTrigger, owner } = input;

  const existingJob = await loadUpcomingPrepareJob<PrepareJob>();
  if (existingJob && Date.parse(existingJob.expiresAt) > nowMs) {
    if (existingJob.dryRun !== dryRun) {
      return { run: existingJob.run, queued: 0, items: [], locked: true, done: true };
    }
    // Resume an interrupted sequence (for example a cancelled workflow run).
    return jobInProgress(existingJob);
  }

  const state = await loadUpcomingState({ fresh: true });
  const settings = state.settings;
  const targetPublishAt = nextDropAt(nowMs, settings.dropHourIst).toISOString();
  const scheduledForTarget = targetScheduledCount(state.items, targetPublishAt);

  // Cron runs respect the planner window, the batch cap, the autoPrepare
  // switch and the "already prepared" backoff. Admin runs go straight in.
  if (initialTrigger === "cron" && !dryRun) {
    const decision = autoPrepareDecision({
      now: nowMs,
      settings,
      lastPrepare: lastPrepareRun(state),
      scheduledForTarget,
    });
    if (decision.skip) {
      return {
        run: null,
        queued: 0,
        items: [],
        skipped: decision.skip,
        targetPublishAt: decision.targetPublishAt,
        done: true,
      };
    }
  }

  const requested = Math.max(
    MIN_BATCH_SIZE,
    Math.min(20, Number.isFinite(options.count) ? Math.trunc(options.count as number) : settings.batchSize),
  );
  const needed = Math.max(0, requested - scheduledForTarget);
  const targetCount = dryRun ? Math.max(1, needed || requested) : needed;
  if (needed === 0 && !dryRun) {
    return {
      run: null,
      queued: 0,
      items: [],
      skipped: `${formatIstDate(targetPublishAt)} ${istParts(targetPublishAt).year} already has ${scheduledForTarget} title(s) scheduled.`,
      targetPublishAt,
      done: true,
    };
  }

  const run: UpcomingRun = {
    id: `${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    kind: "prepare",
    startedAt,
    finishedAt: startedAt,
    trigger: dryRun ? "dry-run" : initialTrigger,
    provider: "none",
    targetPublishAt,
    status: "error",
    summary: { ...emptyRunSummary(), requested: targetCount },
    items: [],
  };

  const archive = await loadArchiveMovies();
  const catalogTitles = archive.map((movie) => movie.title);
  // Cross-run exclusion: everything already on TOTT, queued/published,
  // or tried in a recent prepare run (including rejected titles). This is
  // what stops Groq from re-proposing the same rejected film every hour.
  const existingKeys = buildHistoryExclusionKeys({
    catalogTitles,
    items: state.items,
    runs: state.runs,
    nowMs,
  });
  const promptTitles = collectPromptExclusionTitles({
    catalogTitles,
    items: state.items,
    runs: state.runs,
    nowMs,
  });
  const usedVideoIds = new Set<string>();
  for (const item of state.items) {
    if (item.status === "cancelled") continue;
    if (item.trailerVideoId) usedVideoIds.add(item.trailerVideoId);
    if (item.movieVideoId) usedVideoIds.add(item.movieVideoId);
  }

  // 1) Slate from Groq (or the local dev fixture). Ask for headroom above
  // the target so rejected/unembeddable picks do not leave the slate short.
  const wantFromModel = Math.min(20, Math.max(targetCount, 1) + 8);
  const devFixture =
    process.env.NODE_ENV === "development" && options.devSlate !== undefined
      ? options.devSlate
      : undefined;

  let rawText = "";
  let provider = "search";
  let model = "";
  let resolvedProvider: ResolvedProvider | null = null;
  const providerFailures: string[] = [];

  if (devFixture !== undefined) {
    provider = "dev-fixture";
    model = "fixture";
    rawText = JSON.stringify(
      Array.isArray(devFixture) ? { items: devFixture } : devFixture,
    );
  } else {
    // Walk the whole provider chain (Groq first, then OpenRouter, Qwen, Gemini,
    // Grok via AUTOMATION_PROVIDER_ORDER). One provider's outage or stale slate
    // never stops the run: after all providers fail the job walks straight on
    // to deterministic YouTube discovery below.
    let chain: ResolvedProvider[] = [];
    try {
      chain = await resolveUpcomingProviders();
    } catch (error) {
      providerFailures.push((error as Error).message);
    }
    if (chain.length === 0) {
      providerFailures.push(
        "No AI provider key is configured. Add OpenRouter, Qwen, Groq, Gemini or Grok in Admin settings, or set OPENROUTER_API_KEY / QWEN_API_KEY / GROQ_API_KEY.",
      );
    }
    for (const candidateProvider of chain) {
      const prompt = buildSlatePrompt({
        count: wantFromModel,
        targetPublishAt,
        existingTitles: promptTitles.existing,
        recentRejected: promptTitles.recentRejected,
      });
      try {
        const result = await generateStructuredText(candidateProvider, prompt);
        const providerModel = result.model || candidateProvider.model;
        const candidateParsed = parseSlate(result.text, wantFromModel);
        const candidateFresh = filterNewCandidates(candidateParsed, existingKeys).filter(
          (candidate) => !isTitleExcluded(candidate.title, existingKeys),
        );
        if (candidateFresh.length > 0) {
          provider = candidateProvider.provider;
          model = providerModel;
          rawText = result.text;
          resolvedProvider = candidateProvider;
          break;
        }
        // Stale/duplicate slate: push this provider once more with everything
        // it just proposed listed as rejected before moving to the next one.
        const retry = await generateStructuredText(
          candidateProvider,
          buildSlatePrompt({
            count: wantFromModel,
            targetPublishAt,
            existingTitles: [
              ...promptTitles.existing,
              ...candidateParsed.map((candidate) => candidate.title),
            ],
            recentRejected: [
              ...promptTitles.recentRejected,
              ...candidateParsed.map((candidate) => candidate.title),
            ],
            retryAttempt: 1,
          }),
        );
        const retryParsed = parseSlate(retry.text, wantFromModel);
        const retryFresh = filterNewCandidates(retryParsed, existingKeys).filter(
          (candidate) => !isTitleExcluded(candidate.title, existingKeys),
        );
        if (retryFresh.length > 0) {
          provider = candidateProvider.provider;
          model = retry.model || providerModel;
          rawText = retry.text;
          resolvedProvider = candidateProvider;
          break;
        }
        providerFailures.push(
          `${candidateProvider.provider} (${providerModel}): returned no new usable titles`,
        );
      } catch (error) {
        providerFailures.push(
          `${candidateProvider.provider}${candidateProvider.model ? ` (${candidateProvider.model})` : ""}: ${(error as Error).message}`,
        );
      }
    }
    if (!resolvedProvider) {
      provider = "search";
      run.providerError = providerFailures.join(" | ").slice(0, 500);
    }
  }

  run.provider = provider;
  if (model) run.model = model;

  // 2) Parse + filter the model's titles (the model never supplies URLs).
  const parsed = parseSlate(rawText, wantFromModel);
  const fresh = filterNewCandidates(parsed, existingKeys).filter(
    (candidate) => !isTitleExcluded(candidate.title, existingKeys),
  );

  const historyKeys = [...existingKeys];
  const knownKeys = new Set<string>(existingKeys);
  for (const candidate of fresh) {
    for (const key of candidateExclusionVariants(candidate.title)) knownKeys.add(key);
  }

  const job: PrepareJob = {
    id: `${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    owner,
    trigger: run.trigger,
    dryRun,
    startedAt,
    now: now.toISOString(),
    updatedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + PREPARE_JOB_LEASE_MS).toISOString(),
    targetPublishAt,
    targetCount,
    wantFromModel,
    provider,
    model: model || "",
    run,
    candidates: orderCandidatesForMix(fresh),
    proposedCount: fresh.length,
    historyKeys,
    knownKeys: [...knownKeys],
    processedKeys: [],
    accepted: [],
    usedVideoIds: [...usedVideoIds],
    discoveryRounds: 0,
    discoveryExhausted: false,
    upgradedIds: [],
    pending: null,
    phase: fresh.length > 0 ? "candidates" : devFixture !== undefined ? "upgrades" : "discover",
  };

  await saveUpcomingPrepareJob(job);
  return jobInProgress(job);
}

async function advancePrepareJob(jobId: string): Promise<UpcomingPrepareOutcome> {
  const job = await loadUpcomingPrepareJob<PrepareJob>();
  const nowMs = Date.now();
  if (!job || job.id !== jobId) {
    return { run: null, queued: 0, items: [], stale: true, done: true };
  }
  if (Date.parse(job.expiresAt) <= nowMs) {
    await clearUpcomingPrepareJob().catch(() => {});
    return { run: job.run, queued: 0, items: [], stale: true, done: true };
  }

  job.updatedAt = new Date(nowMs).toISOString();
  job.expiresAt = new Date(nowMs + PREPARE_JOB_LEASE_MS).toISOString();
  if (!Array.isArray(job.processedKeys)) job.processedKeys = [];
  if (!Array.isArray(job.usedVideoIds)) job.usedVideoIds = [];
  if (job.pending === undefined) job.pending = null;

  if (job.phase === "candidates") {
    if (job.accepted.length >= job.targetCount) {
      job.pending = null;
      job.phase = nextPhaseAfterCandidates(job);
      await saveUpcomingPrepareJob(job);
      return jobInProgress(job);
    }

    if (!job.pending) {
      let nextCandidate: UpcomingCandidate | null = null;
      while (job.candidates.length > 0) {
        const candidate = job.candidates.shift()!;
        const key = titleKey(candidate.title);
        if (!key || job.processedKeys.includes(key)) continue;
        job.processedKeys.push(key);
        nextCandidate = candidate;
        break;
      }
      if (!nextCandidate) {
        job.pending = null;
        job.phase = nextPhaseAfterCandidates(job);
        await saveUpcomingPrepareJob(job);
        return jobInProgress(job);
      }
      job.pending = { candidate: nextCandidate, stage: "facts_trailer" };
    }

    const pending = job.pending;
    const rawCandidate = pending.candidate;
    const plannerNow = new Date(job.now);

    if (pending.stage === "facts_trailer") {
      try {
        const factsResult = await verifyCandidateFacts(rawCandidate);
        if (!factsResult.ok) {
          rejectPending(
            job,
            rawCandidate.title,
            rawCandidate.year,
            `Web check failed: ${factsResult.failures[0] ?? "film not verified"}`,
            factsResult.failures,
          );
          await saveUpcomingPrepareJob(job);
          return jobInProgress(job);
        }
        pending.enriched = factsResult.candidate;
        pending.facts = factsResult.facts;
        const trailer = await resolveTrailer(factsResult.candidate, plannerNow);
        if (!trailer.ok) {
          rejectPending(
            job,
            factsResult.candidate.title,
            factsResult.candidate.year,
            `Trailer not verified: ${trailer.failures[0] ?? "no official trailer found"}`,
            trailer.failures,
          );
          await saveUpcomingPrepareJob(job);
          return jobInProgress(job);
        }
        pending.trailer = {
          check: trailer.check,
          description: (trailer.meta.description ?? "").trim().slice(0, 500),
        };
        pending.stage = "movie";
      } catch (error) {
        const failures = [`verification failed: ${(error as Error).message}`];
        rejectPending(job, rawCandidate.title, rawCandidate.year, failures[0], failures);
      }
      await saveUpcomingPrepareJob(job);
      return jobInProgress(job);
    }

    if (pending.stage === "movie") {
      const enriched = pending.enriched ?? rawCandidate;
      if (!pending.trailer) {
        pending.stage = "facts_trailer";
        await saveUpcomingPrepareJob(job);
        return jobInProgress(job);
      }
      try {
        const movie = await resolveMovie(
          enriched,
          pending.facts ?? null,
          new Set(job.usedVideoIds),
          pending.trailer.check.videoId,
        );
        if (!movie.ok) {
          rejectPending(
            job,
            enriched.title,
            enriched.year,
            `Full movie not verified: ${movie.failures[0] ?? "no upload passed the guard"}`,
            movie.failures,
            { trailerVideoId: pending.trailer.check.videoId },
          );
        } else {
          pending.movie = {
            check: movie.check,
            minutes: Math.round((movie.meta.durationSeconds || 0) / 60),
          };
          pending.itemId = prepareItemId(job.id, enriched.title);
          pending.stage = "poster";
        }
      } catch (error) {
        const failures = [`movie verification failed: ${(error as Error).message}`];
        rejectPending(job, enriched.title, enriched.year, failures[0], failures, {
          trailerVideoId: pending.trailer.check.videoId,
        });
      }
      await saveUpcomingPrepareJob(job);
      return jobInProgress(job);
    }

    // pending.stage === "poster"
    const enriched = pending.enriched ?? rawCandidate;
    const trailerCheck = pending.trailer?.check;
    const movieCheck = pending.movie?.check;
    const minutes = pending.movie?.minutes ?? 0;
    if (!trailerCheck || !movieCheck) {
      pending.stage = "facts_trailer";
      pending.trailer = undefined;
      pending.movie = undefined;
      pending.itemId = undefined;
      await saveUpcomingPrepareJob(job);
      return jobInProgress(job);
    }
    try {
      const itemId = pending.itemId || prepareItemId(job.id, enriched.title);
      const poster = await resolvePoster(
        enriched,
        itemId,
        pending.facts ?? null,
      );
      const gate = evaluateUpcomingAssets({
        poster,
        trailer: trailerCheck,
        movie: movieCheck,
      });
      if (!gate.accepted) {
        rejectPending(
          job,
          enriched.title,
          enriched.year,
          `Asset gate rejected: ${gate.failures.join("; ")}`,
          gate.failures,
          { trailerVideoId: trailerCheck.videoId, movieVideoId: movieCheck.videoId },
        );
        await saveUpcomingPrepareJob(job);
        return jobInProgress(job);
      }

      const description =
        enriched.description ||
        pending.trailer?.description ||
        (trailerCheck.title ?? "").trim().slice(0, 500) ||
        `${enriched.title} (${enriched.year}) premieres on TOTT.`;

      const item = normalizeUpcomingItem({
        id: itemId,
        title: enriched.title,
        year: enriched.year,
        description,
        language: enriched.language,
        genre: enriched.genre,
        quality: enriched.quality,
        tags: enriched.tags,
        ...(enriched.director ? { director: enriched.director } : {}),
        ...(enriched.stars ? { stars: enriched.stars } : {}),
        poster: poster.url,
        trailerVideoId: trailerCheck.videoId,
        movieVideoId: movieCheck.videoId,
        publishAt: job.targetPublishAt,
        preparedAt: plannerNow.toISOString(),
        status: "scheduled",
        source: {
          provider: job.provider,
          ...(job.model ? { model: job.model } : {}),
          trigger: job.trigger,
        },
        checks: { poster, trailer: trailerCheck, movie: movieCheck },
      });

      if (!item || item.status !== "scheduled") {
        const failures = item?.error ? [item.error] : ["normalized queue item was invalid"];
        rejectPending(job, enriched.title, enriched.year, failures[0], failures, {
          trailerVideoId: trailerCheck.videoId,
          movieVideoId: movieCheck.videoId,
        });
        await saveUpcomingPrepareJob(job);
        return jobInProgress(job);
      }

      for (const videoId of [trailerCheck.videoId, movieCheck.videoId]) {
        if (videoId && !job.usedVideoIds.includes(videoId)) job.usedVideoIds.push(videoId);
      }
      job.accepted.push(item);
      job.run.summary.accepted = job.accepted.length;
      if (poster.fallback) job.posterFallbackUsed = true;

      const posterSize =
        typeof poster.width === "number" && typeof poster.height === "number"
          ? ` ${poster.width}x${poster.height}`
          : "";
      const trailerScore = trailerCheck.score ?? 0;
      const movieScore = movieCheck.score ?? 0;
      job.run.items.push({
        title: item.title,
        year: item.year,
        action: "scheduled",
        reason: `Verified ${poster.fallback ? "official portrait fallback" : "9:16"} poster (${poster.source}${posterSize}), trailer (score ${trailerScore}) and free/embeddable full movie (${minutes}m, score ${movieScore})`,
        poster: poster.url,
        trailerVideoId: trailerCheck.videoId,
        movieVideoId: movieCheck.videoId,
      });
      job.pending = null;
      job.phase = nextPhaseAfterCandidates(job);
    } catch (error) {
      const failures = [`poster verification failed: ${(error as Error).message}`];
      rejectPending(job, enriched.title, enriched.year, failures[0], failures, {
        trailerVideoId: trailerCheck.videoId,
        movieVideoId: movieCheck.videoId,
      });
    }
    await saveUpcomingPrepareJob(job);
    return jobInProgress(job);
  }

  if (job.phase === "discover") {
    if (job.discoveryRounds >= MAX_DISCOVERY_ROUNDS || job.discoveryExhausted) {
      job.phase = nextPhaseAfterCandidates(job);
      await saveUpcomingPrepareJob(job);
      return jobInProgress(job);
    }
    try {
      const discovered = await discoverFullMovieCandidates({
        now: new Date(job.now),
        historyKeys: new Set(job.historyKeys),
        existingTitleKeys: new Set(job.knownKeys),
        maxCandidates: Math.max(12, job.wantFromModel * 2),
      });
      job.discoveryRounds += 1;
      if (discovered.length === 0) {
        job.discoveryExhausted = true;
        if (job.candidates.length === 0 && job.accepted.length === 0 && !job.run.providerError) {
          job.run.providerError = "Planner and YouTube discovery returned no new usable titles.";
        }
      } else {
        job.candidates = orderCandidatesForMix([...job.candidates, ...discovered]);
        job.proposedCount += discovered.length;
        job.run.summary.proposed = job.proposedCount;
        for (const candidate of discovered) {
          for (const key of candidateExclusionVariants(candidate.title)) job.knownKeys.push(key);
        }
        job.knownKeys = [...new Set(job.knownKeys)];
      }
    } catch (error) {
      job.discoveryRounds += 1;
      job.discoveryExhausted = true;
      console.warn("Hybrid full-movie discovery failed:", (error as Error).message);
    }
    job.phase = nextPhaseAfterCandidates(job);
    await saveUpcomingPrepareJob(job);
    return jobInProgress(job);
  }

  if (job.phase === "upgrades") {
    // When generation was unavailable for this slate (fallback portraits were
    // used), don't immediately retry the same dead providers for every row.
    if (job.dryRun || job.posterFallbackUsed) {
      job.phase = "finish";
      await saveUpcomingPrepareJob(job);
      return jobInProgress(job);
    }
    const state = await loadUpcomingState({ fresh: true });
    const nextItem = state.items.find(
      (item) => shouldUpgradeScheduledPoster(item, job.targetPublishAt) && !job.upgradedIds.includes(item.id),
    );
    if (!nextItem) {
      job.phase = "finish";
      await saveUpcomingPrepareJob(job);
      return jobInProgress(job);
    }
    const upgraded = await upgradeScheduledPosterItem(nextItem);
    if (upgraded.changed) {
      const saved = await withUpcomingLock(
        job.owner,
        async (): Promise<boolean> => {
          const latest = await loadUpcomingState({ fresh: true });
          const items = latest.items.map((item) =>
            item.id === nextItem.id ? upgraded.item : item,
          );
          await saveUpcomingState(
            { ...latest, items },
            "chore(upcoming): upgrade scheduled poster",
          );
          return true;
        },
        PREPARE_LOCK_TTL_MS,
      );
      if (saved === null) {
        await saveUpcomingPrepareJob(job);
        return {
          ...jobInProgress(job),
          progress: "Waiting for the queue lock to save the upgraded poster",
        };
      }
    }
    job.upgradedIds.push(nextItem.id);
    await saveUpcomingPrepareJob(job);
    return jobInProgress(job);
  }

  // finish
  const run: UpcomingRun = {
    ...job.run,
    finishedAt: new Date().toISOString(),
    summary: {
      ...job.run.summary,
      requested: job.targetCount,
      proposed: job.proposedCount,
      accepted: job.accepted.length,
    },
  };
  run.status =
    job.accepted.length === 0
      ? "error"
      : job.accepted.length >= Math.max(1, job.targetCount)
        ? "ok"
        : "partial";
  if (job.accepted.length === 0 && !run.providerError) {
    run.providerError =
      "No proposed title passed free/embeddable trailer + movie + poster verification.";
  }
  const message =
    job.accepted.length > 0
      ? `chore(upcoming): schedule ${job.accepted.length} title(s) for ${formatIstDate(job.targetPublishAt)}`
      : "chore(upcoming): record prepare run";

  const saved = await withUpcomingLock(
    job.owner,
    async (): Promise<boolean> => {
      const state = await loadUpcomingState({ fresh: true });
      await saveFinishedRun(run, state, job.accepted, job.dryRun, message);
      await clearUpcomingPrepareJob();
      return true;
    },
    PREPARE_LOCK_TTL_MS,
  );
  if (saved === null) {
    await saveUpcomingPrepareJob(job).catch(() => {});
    return {
      ...jobInProgress(job),
      progress: "Waiting for the queue lock to record the finished slate",
    };
  }

  return {
    run,
    queued: job.dryRun ? 0 : job.accepted.length,
    items: job.accepted,
    dryRun: job.dryRun,
    targetPublishAt: job.targetPublishAt,
    jobId: job.id,
    done: true,
  };
}

export async function runUpcomingPrepare(
  options: UpcomingPrepareOptions = {},
): Promise<UpcomingPrepareOutcome> {
  if (options.jobId) {
    return advancePrepareJob(options.jobId);
  }

  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const startedAt = new Date(nowMs).toISOString();
  const dryRun = options.dryRun === true;
  const initialTrigger = (options.trigger || "manual").slice(0, 40);
  const owner = `prepare-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  const outcome = await withUpcomingLock(
    owner,
    () =>
      startPrepareJob({
        options,
        now,
        nowMs,
        startedAt,
        dryRun,
        initialTrigger,
        owner,
      }),
    PREPARE_LOCK_TTL_MS,
  );

  if (outcome === null) {
    return {
      run: null,
      queued: 0,
      items: [],
      locked: true,
      done: true,
    };
  }
  return outcome;
}
