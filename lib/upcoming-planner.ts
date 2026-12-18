// Groq day-ahead planner for the "Next on ToTT" strip.
//
// The model only proposes titles + metadata. Every asset that reaches the
// queue is then found and verified by deterministic code:
//   trailer → YouTube search + verifyCandidate (lib/trailer-verifier.ts)
//   movie   → YouTube search + verifyReupload (lib/dead-link.ts)
//   poster  → TMDB / OMDb when configured, else the verified YouTube thumb
// An item is only queued when all three pass lib/upcoming-schedule.ts's gate.

import { generateStructuredText } from "./ai-providers";
import { judgePosterImage } from "./admin-assistant/vision";
import { loadArchiveMovies } from "./archive-movies";
import { storeMoviePoster } from "./artwork-store";
import { verifyReupload } from "./dead-link";
import { generateImage, posterPrompt } from "./image-gen";
import { imageMimeType, readImageDimensions } from "./image-meta";
import { lookupMovieFacts, type FactsLookupResult } from "./movie-facts";
import { resolveGroqFirstProvider } from "./settings-store";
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
  uploadTitleMatchesMovie,
  type PosterAssessment,
  type PosterVisionVerdict,
  type QualityFacts,
} from "./upcoming-quality";
import {
  checkEmbeddable,
  fetchVideoMeta,
  fetchVideoMetas,
  usesYouTubeApi,
} from "./youtube-meta";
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
  type UpcomingRunItem,
  type UpcomingState,
  type VideoAssetCheck,
} from "./upcoming-schedule";
import {
  loadUpcomingState,
  saveUpcomingState,
  withUpcomingLock,
} from "./upcoming-store";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const MAX_TRAILER_CANDIDATES = 5;
const MAX_MOVIE_CANDIDATES = 5;
// Seven titles can take ~2 minutes each when Qwen generates 9:16 posters, so
// the lock has to outlive the whole run instead of expiring mid-slate.
const PREPARE_LOCK_TTL_MS = 50 * 60 * 1000;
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
  const bollywoodQuota = Math.max(2, Math.round(only * 0.28));
  const hollywoodQuota = Math.max(1, Math.round(only * 0.2));
  const haryanviQuota = Math.max(1, Math.round(only * 0.2));
  const koreanQuota = Math.max(1, Math.round(only * 0.18));
  return [
    'You are the content planner for TOTT, an Indian movie streaming website.',
    `Pick ${only} real feature films for the "Next on ToTT" slate that premieres on ${dateLabel} at ${clock} IST.`,
    "",
    "Rules:",
    "- Only real, already-released feature films that exist and match the stated release year. The server cross-checks every title against Wikipedia/OMDb and rejects unverifiable or wrong-year entries.",
    "- The COMPLETE movie must be available to watch for FREE on YouTube right now, on a public upload with embedding enabled - not a rent/buy YouTube Movies title, not premium/members-only, not a trailer, scene, song, clip, review, reaction, explainer, recap or commentary video. The upload must be the actual full feature film, in Hindi audio or Hindi-dubbed/subtitled for non-Hindi films. TOTT embeds the full movie, so paid, non-embeddable, fake or commentary uploads are useless.",
    "- Build a MIXED slate across film industries - never return only Hindi/Bollywood films. Across the slate aim for roughly: " +
      `${bollywoodQuota} Bollywood/Hindi, ${hollywoodQuota} Hollywood/English, ${haryanviQuota} Haryanvi, ${koreanQuota} Korean (original or Hindi-dubbed), and the remaining picks from other Indian regional cinema (Tamil, Telugu, Punjabi, Malayalam, Bhojpuri, etc.). ` +
      "Only include a category when you know a real eligible film for it; if a category has no eligible free/embeddable film, substitute another category and still return the full count.",
    "- Every pick needs an official trailer AND a free, embeddable full-movie upload on YouTube (Hindi-dubbed or subtitled versions are fine when that is the free upload).",
    "- Never repeat a title that is already on TOTT, already in the queue, or was already tried/rejected in recent runs (both lists below) - not even with a different year, punctuation or sequel suffix.",
    "- Use the exact, clean, real film title only. Never add upload words or tags such as 'Full Movie', 'Review', '[review]', 'HD', '(2024)', 'Explained', 'Trailer', brackets, pipe separators or URLs to the title field.",
    "- description must be a realistic spoiler-free 1-2 sentence synopsis (max 220 chars) of the actual film, not a review/explainer/upload description, not clickbait and not invented awards/box-office claims.",
    "- Return titles + metadata only. Never invent URLs; the server resolves and verifies poster, trailer and movie links itself and rejects anything that is not free and embeddable on YouTube.",
    '- language must be accurate, e.g. "Hindi", "Haryanvi", "Korean", "English", "Tamil", "Telugu", "Punjabi", "Malayalam", "Bhojpuri".',
    '- tags may contain only: "Christmas", "Hollywood", "Haryanvi", "Korean" (use only when accurate; mark Korean films with "Korean", English/Hollywood films with "Hollywood", Haryanvi films with "Haryanvi").',
    '- quality must be one of: "4K", "1080p", "720p", "HD".',
    ...(input.retryAttempt && input.retryAttempt > 0
      ? [
          "- Your previous response only repeated used/rejected titles or gave invalid entries. Return completely different, verifiable films this time.",
        ]
      : []),
    "",
    "Return ONLY strict JSON in this shape:",
    '{"items":[{"title":"Exact Movie Title","year":2024,"description":"1-2 sentence spoiler-free synopsis (max 220 chars)","language":"Hindi","genre":"Action","quality":"1080p","tags":["Hollywood"],"director":"Name","stars":"Lead Actor, Lead Actress"}]}',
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
  const result = new Map<string, VideoMeta>();
  if (unique.length === 0) return result;

  if (usesYouTubeApi()) {
    try {
      return await fetchVideoMetas(unique);
    } catch (error) {
      console.warn("YouTube metadata batch failed:", (error as Error).message);
      return result;
    }
  }

  for (const id of unique) {
    try {
      result.set(id, await fetchVideoMeta(id));
    } catch {
      // Unavailable or unreadable upload: skip it, the guard would reject it.
    }
  }
  return result;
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
          Number(/\bfull\s*(movie|film)\b/i.test(b.title)) -
          Number(/\bfull\s*(movie|film)\b/i.test(a.title));
        if (full !== 0) return full;
        if (!hindiOrigin) {
          return Number(/\bhindi\b/i.test(b.title)) - Number(/\bhindi\b/i.test(a.title));
        }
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
 * Qwen generates a 9:16 poster from an official poster / thumbnail reference.
 * The returned bytes are verified to actually be 9:16 and large enough before
 * they are stored, and when poster vision is available an ugly output is
 * rejected so the caller can retry another reference instead of pinning bad
 * art to the homepage.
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
    if (!bytes) return { ok: false, note: "Qwen returned an unusable image" };
    const dims = readImageDimensions(bytes);
    if (!dims) return { ok: false, note: "Qwen returned an image with unreadable dimensions" };
    const dimensionCheck = evaluateGeneratedPoster({
      width: dims.width,
      height: dims.height,
      bytes: bytes.length,
    });
    if (!dimensionCheck.ok) {
      return {
        ok: false,
        note: dimensionCheck.reason || `Qwen output ${dims.width}x${dims.height} failed 9:16 checks`,
      };
    }
    const vision = await judgePosterDataUrl(generated.dataUrl, {
      name: `${typeof input.item.title === "string" ? input.item.title : "poster"}-qwen`,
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
    const storedUrl = await storeMoviePoster(input.itemId, generated);
    const visionNote = vision?.ok
      ? `; art-direction score ${vision.score}/100${vision.reason ? ` (${vision.reason.slice(0, 120)})` : ""}`
      : "";
    return {
      ok: true,
      check: {
        ok: true,
        url: storedUrl,
        source: "qwen",
        aspectRatio: "9:16",
        width: dims.width,
        height: dims.height,
        reference: input.reference.url,
        note: `9:16 poster generated from ${input.reference.source} reference (${input.reference.width}x${input.reference.height})${visionNote}`,
      },
    };
  } catch (error) {
    return {
      ok: false,
      note: `Qwen poster failed: ${(error as Error).message.slice(0, 240)}`,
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
  trailerVideoId: string,
  movieVideoId: string,
  itemId: string,
): Promise<PosterCheck> {
  const notes: string[] = [];
  const sources: Array<{ url: string; source: string }> = [];
  const push = (url: string | null, source: string) => {
    if (url) sources.push({ url, source });
  };

  push(await tmdbPosterUrl(candidate.title, candidate.year), "tmdb");
  push(await omdbPosterUrl(candidate.title, candidate.year), "omdb");
  for (const videoId of [trailerVideoId, movieVideoId]) {
    for (const size of ["maxresdefault", "hqdefault"] as const) {
      push(`https://i.ytimg.com/vi/${videoId}/${size}.jpg`, "youtube");
    }
  }

  // Hybrid poster decision:
  //  1. Fetch/assess every reference (resolution, ratio, file size).
  //  2. A native 9:16 source is kept only when it is sharp enough and the
  //     art-direction check (when vision is configured) agrees.
  //  3. Otherwise the highest quality official/thumbnail reference becomes the
  //     Qwen outpainting input; the generated 9:16 result is dimension-checked
  //     and art-direction-checked before it can enter the queue.
  const seen = new Set<string>();
  const generationPool: Array<{
    reference: PosterReference;
    assessment: PosterAssessment;
  }> = [];
  let fetchedCount = 0;

  for (const entry of sources) {
    if (seen.has(entry.url)) continue;
    seen.add(entry.url);
    if (fetchedCount >= 6) break;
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
    } else {
      notes.push(
        `${entry.source} ${reference.width}x${reference.height}: ${assessment.reasons.join(", ") || "unusable poster"}`,
      );
    }
  }

  generationPool.sort((a, b) => b.assessment.score - a.assessment.score);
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
  }

  return {
    ok: false,
    url: "",
    source: "none",
    note: notes.slice(0, 3).join("; ") || "no verified 9:16 poster generated",
  };
}

/** Upgrade legacy scheduled rows whose stored poster was not verified 9:16. */
async function upgradeScheduledPosters(
  items: UpcomingMovie[],
  targetPublishAt: string,
): Promise<UpcomingMovie[]> {
  let changed = false;
  const next: UpcomingMovie[] = [];
  for (const item of items) {
    if (
      item.status !== "scheduled" ||
      item.publishAt !== targetPublishAt ||
      !posterNeedsVerticalUpgrade(item.checks.poster) ||
      !/^https:\/\//i.test(item.poster)
    ) {
      next.push(item);
      continue;
    }
    const fetched = await fetchPosterReference(item.poster, "existing");
    if (!fetched.ok) {
      console.warn(`Legacy poster upgrade skipped for ${item.title}: ${fetched.note}`);
      next.push(item);
      continue;
    }
    const assessment = evaluatePosterSource({
      source: "existing",
      width: fetched.reference.width,
      height: fetched.reference.height,
      bytes: fetched.reference.bytes,
    });
    let action: "keep" | "generate" | "skip" = decidePosterAction({ assessment });
    if (assessment.canKeepDirectly) {
      const vision = await judgePosterDataUrl(fetched.reference.dataUrl, {
        name: `${item.title}-existing`,
        width: fetched.reference.width,
        height: fetched.reference.height,
        bytes: fetched.reference.bytes,
        format: fetched.reference.format,
      });
      action = decidePosterAction({ assessment, vision });
    }
    if (action === "keep") {
      changed = true;
      next.push({
        ...item,
        checks: {
          ...item.checks,
          poster: {
            ...item.checks.poster,
            ok: true,
            url: item.poster,
            aspectRatio: "9:16",
            width: fetched.reference.width,
            height: fetched.reference.height,
            note: `kept existing 9:16 poster (quality ${assessment.score}/100)`,
          },
        },
      });
      continue;
    }
    if (action === "skip") {
      console.warn(
        `Legacy poster upgrade skipped for ${item.title}: ${assessment.reasons.join(", ") || "unusable poster"}`,
      );
      next.push(item);
      continue;
    }
    const generated = await generateNineSixteenPosterFromReference({
      item: { title: item.title, year: item.year },
      reference: fetched.reference,
      itemId: item.id,
    });
    if (!generated.ok) {
      console.warn(`Legacy poster upgrade failed for ${item.title}: ${generated.note}`);
      next.push(item);
      continue;
    }
    changed = true;
    next.push({
      ...item,
      poster: generated.check.url,
      checks: { ...item.checks, poster: generated.check },
    });
  }
  return changed ? next : items;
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
  const queries = [
    `hindi full movie ${year}`,
    `hindi full movie ${year - 1}`,
    "new hindi full movie",
    "haryanvi full movie",
    "hollywood movie hindi dubbed full movie",
    "korean movie hindi dubbed full movie",
    "south indian movie hindi dubbed full movie",
    `tamil full movie hindi dubbed ${year}`,
    `telugu full movie hindi dubbed ${year}`,
    `punjabi full movie ${year}`,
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
/* One candidate end-to-end                                                    */
/* -------------------------------------------------------------------------- */

type CandidateOutcome = {
  item: UpcomingMovie | null;
  runItem: UpcomingRunItem;
  failures: string[];
};

async function verifyCandidateAssets(
  candidate: UpcomingCandidate,
  context: {
    now: Date;
    publishAt: string;
    usedVideoIds: Set<string>;
    provider: string;
    model?: string;
    trigger: string;
    facts?: QualityFacts | null;
  },
): Promise<CandidateOutcome> {
  const trailer = await resolveTrailer(candidate, context.now);
  if (!trailer.ok) {
    return {
      item: null,
      failures: trailer.failures,
      runItem: {
        title: candidate.title,
        year: candidate.year,
        action: "rejected",
        reason: `Trailer not verified: ${trailer.failures[0] ?? "no official trailer found"}`,
        failures: trailer.failures,
      },
    };
  }

  const movie = await resolveMovie(
    candidate,
    context.facts ?? null,
    context.usedVideoIds,
    trailer.check.videoId,
  );
  if (!movie.ok) {
    return {
      item: null,
      failures: movie.failures,
      runItem: {
        title: candidate.title,
        year: candidate.year,
        action: "rejected",
        reason: `Full movie not verified: ${movie.failures[0] ?? "no upload passed the guard"}`,
        trailerVideoId: trailer.check.videoId,
        failures: movie.failures,
      },
    };
  }

  const nowIso = context.now.toISOString();
  const stamp = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 6);
  const slug = slugifyTitle(candidate.title).slice(0, 24) || "movie";
  const itemId = `up-${stamp}${random}-${slug}`;

  const poster = await resolvePoster(
    candidate,
    trailer.check.videoId,
    movie.check.videoId,
    itemId,
  );
  const gate = evaluateUpcomingAssets({
    poster,
    trailer: trailer.check,
    movie: movie.check,
  });
  if (!gate.accepted) {
    return {
      item: null,
      failures: gate.failures,
      runItem: {
        title: candidate.title,
        year: candidate.year,
        action: "rejected",
        reason: `Asset gate rejected: ${gate.failures.join("; ")}`,
        trailerVideoId: trailer.check.videoId,
        movieVideoId: movie.check.videoId,
        failures: gate.failures,
      },
    };
  }

  const description =
    candidate.description ||
    (trailer.meta.description ?? "").trim().slice(0, 500) ||
    `${candidate.title} (${candidate.year}) premieres on TOTT.`;

  const item = normalizeUpcomingItem({
    id: itemId,
    title: candidate.title,
    year: candidate.year,
    description,
    language: candidate.language,
    genre: candidate.genre,
    quality: candidate.quality,
    tags: candidate.tags,
    ...(candidate.director ? { director: candidate.director } : {}),
    ...(candidate.stars ? { stars: candidate.stars } : {}),
    poster: poster.url,
    trailerVideoId: trailer.check.videoId,
    movieVideoId: movie.check.videoId,
    publishAt: context.publishAt,
    preparedAt: nowIso,
    status: "scheduled",
    source: {
      provider: context.provider,
      ...(context.model ? { model: context.model } : {}),
      trigger: context.trigger,
    },
    checks: { poster, trailer: trailer.check, movie: movie.check },
  });

  if (!item || item.status !== "scheduled") {
    const failures = item?.error ? [item.error] : ["normalized queue item was invalid"];
    return {
      item: null,
      failures,
      runItem: {
        title: candidate.title,
        year: candidate.year,
        action: "rejected",
        reason: failures[0],
        trailerVideoId: trailer.check.videoId,
        movieVideoId: movie.check.videoId,
        failures,
      },
    };
  }

  context.usedVideoIds.add(trailer.check.videoId);
  context.usedVideoIds.add(movie.check.videoId);

  const posterSource = poster.source;
  const posterSize =
    typeof poster.width === "number" && typeof poster.height === "number"
      ? ` ${poster.width}x${poster.height}`
      : "";
  const trailerScore = trailer.check.score ?? 0;
  const movieScore = movie.check.score ?? 0;
  const minutes = Math.round((movie.meta.durationSeconds || 0) / 60);
  return {
    item,
    failures: [],
    runItem: {
      title: item.title,
      year: item.year,
      action: "scheduled",
      reason: `Verified 9:16 poster (${posterSource}${posterSize}), trailer (score ${trailerScore}) and free/embeddable full movie (${minutes}m, score ${movieScore})`,
      poster: poster.url,
      trailerVideoId: trailer.check.videoId,
      movieVideoId: movie.check.videoId,
    },
  };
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
};

export type UpcomingPrepareOutcome = {
  run: UpcomingRun | null;
  queued: number;
  items: UpcomingMovie[];
  skipped?: string;
  locked?: boolean;
  dryRun?: boolean;
  targetPublishAt?: string;
};

function lastPrepareRun(state: UpcomingState): UpcomingRun | null {
  return state.runs.find((run) => run.kind === "prepare") ?? null;
}

function finishRun(
  run: UpcomingRun,
  state: UpcomingState,
  acceptedItems: UpcomingMovie[],
  dryRun: boolean,
  message: string,
): Promise<UpcomingState> {
  const next: UpcomingState = {
    ...state,
    runs: [run, ...state.runs],
    items: dryRun ? state.items : [...state.items, ...acceptedItems],
  };
  return saveUpcomingState(next, message);
}

export async function runUpcomingPrepare(
  options: UpcomingPrepareOptions = {},
): Promise<UpcomingPrepareOutcome> {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const startedAt = new Date(nowMs).toISOString();
  const dryRun = options.dryRun === true;
  const initialTrigger = (options.trigger || "manual").slice(0, 40);
  const owner = `prepare-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  const outcome = await withUpcomingLock(
    owner,
    async (): Promise<UpcomingPrepareOutcome> => {
      const state = await loadUpcomingState();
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
      const wantFromModel = Math.min(20, Math.max(targetCount, 1) + 4);
      const devFixture =
        process.env.NODE_ENV === "development" && options.devSlate !== undefined
          ? options.devSlate
          : undefined;

      let rawText = "";
      let provider = "groq";
      let model = "";
      let resolvedProvider: Awaited<ReturnType<typeof resolveGroqFirstProvider>> = null;

      if (devFixture !== undefined) {
        provider = "dev-fixture";
        model = "fixture";
        rawText = JSON.stringify(
          Array.isArray(devFixture) ? { items: devFixture } : devFixture,
        );
      } else {
        try {
          resolvedProvider = await resolveGroqFirstProvider();
        } catch (error) {
          run.providerError = (error as Error).message.slice(0, 500);
        }
        if (!resolvedProvider) {
          run.providerError =
            run.providerError ||
            "No AI provider key is configured. Add a Groq key in Admin → Settings or set GROQ_API_KEY.";
          run.finishedAt = new Date().toISOString();
          await finishRun(run, state, [], dryRun, "chore(upcoming): record failed prepare run").catch(
            (error) => console.warn("Upcoming run could not be recorded:", (error as Error).message),
          );
          return { run, queued: 0, items: [], targetPublishAt };
        }
        provider = resolvedProvider.provider;
        model = resolvedProvider.model;
        const prompt = buildSlatePrompt({
          count: wantFromModel,
          targetPublishAt,
          existingTitles: promptTitles.existing,
          recentRejected: promptTitles.recentRejected,
        });
        try {
          const result = await generateStructuredText(resolvedProvider, prompt);
          rawText = result.text;
          model = result.model || model;
        } catch (error) {
          run.provider = resolvedProvider.provider;
          run.model = model;
          run.providerError = (error as Error).message.slice(0, 500);
          run.finishedAt = new Date().toISOString();
          await finishRun(run, state, [], dryRun, "chore(upcoming): record failed prepare run").catch(
            (error) => console.warn("Upcoming run could not be recorded:", (error as Error).message),
          );
          return { run, queued: 0, items: [], targetPublishAt };
        }
      }

      run.provider = provider;
      if (model) run.model = model;

      // 2) Parse + filter the model's titles (the model never supplies URLs).
      let parsed = parseSlate(rawText, wantFromModel);
      let fresh = filterNewCandidates(parsed, existingKeys).filter(
        (candidate) => !isTitleExcluded(candidate.title, existingKeys),
      );

      // Stale/duplicate slate: push the model once more with every title it
      // just proposed listed as rejected before falling back to discovery.
      if (fresh.length === 0 && devFixture === undefined && resolvedProvider) {
        try {
          const retry = await generateStructuredText(
            resolvedProvider,
            buildSlatePrompt({
              count: wantFromModel,
              targetPublishAt,
              existingTitles: [
                ...promptTitles.existing,
                ...parsed.map((candidate) => candidate.title),
              ],
              recentRejected: [
                ...promptTitles.recentRejected,
                ...parsed.map((candidate) => candidate.title),
              ],
              retryAttempt: 1,
            }),
          );
          model = retry.model || model;
          const retryParsed = parseSlate(retry.text, wantFromModel);
          const retryFresh = filterNewCandidates(retryParsed, existingKeys).filter(
            (candidate) => !isTitleExcluded(candidate.title, existingKeys),
          );
          parsed = [...parsed, ...retryParsed];
          if (retryFresh.length > 0) {
            fresh = retryFresh;
            rawText = retry.text;
          }
        } catch (error) {
          console.warn("Upcoming slate retry failed:", (error as Error).message);
        }
      }

      // Hybrid fallback: discover genuine full-movie uploads on YouTube when
      // Groq only repeated used/rejected titles, returned fakes that fail web
      // checks, or did not leave enough candidates for a full slate.
      let discoveryExhausted = false;
      const tryDiscovery = async (): Promise<number> => {
        if (discoveryExhausted) return 0;
        try {
          const freshKeys = new Set<string>();
          for (const candidate of fresh) {
            for (const key of candidateExclusionVariants(candidate.title)) freshKeys.add(key);
          }
          const discovered = await discoverFullMovieCandidates({
            now,
            historyKeys: existingKeys,
            existingTitleKeys: freshKeys,
            maxCandidates: Math.max(12, wantFromModel * 2),
          });
          if (discovered.length === 0) discoveryExhausted = true;
          if (discovered.length > 0) fresh = [...fresh, ...discovered];
          return discovered.length;
        } catch (error) {
          discoveryExhausted = true;
          console.warn("Hybrid full-movie discovery failed:", (error as Error).message);
          return 0;
        }
      };

      if (fresh.length === 0 && devFixture === undefined) await tryDiscovery();
      run.summary.proposed = fresh.length;

      if (fresh.length === 0) {
        run.providerError = "Planner and YouTube discovery returned no new usable titles.";
        run.status = "error";
        run.finishedAt = new Date().toISOString();
        await finishRun(run, state, [], dryRun, "chore(upcoming): record empty prepare run").catch(
          (error) => console.warn("Upcoming run could not be recorded:", (error as Error).message),
        );
        return { run, queued: 0, items: [], targetPublishAt };
      }

      // 3) Deterministically verify assets and queue the accepted titles,
      // interleaving language/industry buckets so the slate stays mixed.
      const accepted: UpcomingMovie[] = [];
      const target = targetCount;
      const processedKeys = new Set<string>();
      let queue = orderCandidatesForMix(fresh);
      let discoveryAfterExhaustion = false;
      while (accepted.length < target) {
        if (queue.length === 0) {
          if (discoveryAfterExhaustion || devFixture !== undefined) break;
          discoveryAfterExhaustion = true;
          const added = await tryDiscovery();
          if (added === 0) break;
          queue = orderCandidatesForMix(
            fresh.filter((candidate) => {
              const candidateKey = titleKey(candidate.title);
              return candidateKey.length > 0 && !processedKeys.has(candidateKey);
            }),
          );
          continue;
        }
        const candidate = queue.shift()!;
        const key = titleKey(candidate.title);
        if (!key || processedKeys.has(key)) continue;
        processedKeys.add(key);
        let verifiedCandidate = candidate;
        let verifiedFacts: QualityFacts | null = null;
        try {
          const factsResult = await verifyCandidateFacts(candidate);
          if (!factsResult.ok) {
            run.items.push({
              title: candidate.title,
              ...(candidate.year ? { year: candidate.year } : {}),
              action: "rejected",
              reason: `Web check failed: ${factsResult.failures[0] ?? "film not verified"}`,
              failures: factsResult.failures,
            });
            run.summary.rejected += 1;
            continue;
          }
          verifiedCandidate = factsResult.candidate;
          verifiedFacts = factsResult.facts;
        } catch (error) {
          const failures = [`web facts lookup failed: ${(error as Error).message}`];
          run.items.push({
            title: candidate.title,
            ...(candidate.year ? { year: candidate.year } : {}),
            action: "rejected",
            reason: failures[0],
            failures,
          });
          run.summary.rejected += 1;
          continue;
        }
        let outcomeItem: CandidateOutcome;
        try {
          outcomeItem = await verifyCandidateAssets(verifiedCandidate, {
            now,
            publishAt: targetPublishAt,
            usedVideoIds,
            provider,
            model: model || undefined,
            trigger: run.trigger,
            facts: verifiedFacts,
          });
        } catch (error) {
          const failures = [`asset verification failed: ${(error as Error).message}`];
          outcomeItem = {
            item: null,
            failures,
            runItem: {
              title: verifiedCandidate.title,
              year: verifiedCandidate.year,
              action: "rejected",
              reason: failures[0],
              failures,
            },
          };
        }
        run.items.push(outcomeItem.runItem);
        if (outcomeItem.item) {
          accepted.push(outcomeItem.item);
        } else {
          run.summary.rejected += 1;
        }
      }

      run.summary.accepted = accepted.length;
      run.status =
        accepted.length === 0
          ? "error"
          : accepted.length >= Math.max(1, target)
            ? "ok"
            : "partial";
      if (accepted.length === 0) {
        run.providerError = "No proposed title passed free/embeddable trailer + movie + 9:16 poster verification.";
      }
      run.finishedAt = new Date().toISOString();

      // Existing scheduled rows created before the 9:16 rule keep their queue
      // slot; upgrade their posters in place so deploying this rule never
      // wipes or hides titles already scheduled for the next drop.
      let stateForSave = state;
      if (!dryRun) {
        try {
          const upgraded = await upgradeScheduledPosters(state.items, targetPublishAt);
          if (upgraded !== state.items) stateForSave = { ...state, items: upgraded };
        } catch (error) {
          console.warn("Legacy poster upgrade pass failed:", (error as Error).message);
        }
      }

      await finishRun(
        run,
        stateForSave,
        accepted,
        dryRun,
        accepted.length > 0
          ? `chore(upcoming): schedule ${accepted.length} title(s) for ${formatIstDate(targetPublishAt)}`
          : "chore(upcoming): record prepare run",
      );
      if (dryRun) {
        // Keep the run history, drop the fixture items.
        return { run, queued: 0, items: accepted, dryRun: true, targetPublishAt };
      }
      return { run, queued: accepted.length, items: accepted, targetPublishAt };
    },
    PREPARE_LOCK_TTL_MS,
  );

  if (outcome === null) {
    return {
      run: null,
      queued: 0,
      items: [],
      locked: true,
    };
  }
  return outcome;
}
