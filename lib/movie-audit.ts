// Movie quality audit — deterministic rules.
//
// A title must not be live on the site when it has no playable watch link,
// when it is English-only (the site serves Hindi/Haryanvi/dubbed content), or
// when the video behind it is clearly a different work (misleading). This
// module owns the pure rules only — no I/O — mirroring lib/dead-link.ts so
// tests can load it directly. lib/movie-audit-run.ts owns storage, oEmbed
// lookups, the provider (Groq) mismatch verdict and the unlist/restore write
// path; the admin approves the result from the health dashboard (keep =
// put back live, hide = confirm the unlist) or through the assistant's
// propose_movie_audit / get_audit tools.

import {
  isCatalogVideoCheckable,
  type MovieAuditFinding,
} from "./dead-link.ts";

export type MovieAuditTarget = {
  /** Route id: catalogue id, Mongo _id or queue id. */
  id: string;
  title: string;
  year?: number | string;
  tags?: string[];
  /** Mongo/queue language field when the source carries one. */
  language?: string;
  watchUrl?: string;
  source: "catalog" | "db" | "queue";
};

/** Below this title-token overlap the video becomes a mismatch suspect. */
export const TITLE_MATCH_MIN = 0.5;

const INDIAN_LANGUAGE =
  /\b(hindi|haryanvi|bhojpuri|punjabi|bollywood|tamil|telugu|malayalam|kannada|marathi|bengali|bangla|urdu|oriya|assamese|konkani)\b/i;
const ENGLISH_SIGNAL = /\b(english|hollywood)\b/i;

/** Words that carry no title signal on either side of a comparison. */
const TITLE_STOPWORDS = new Set([
  "the",
  "a",
  "an",
  "of",
  "and",
  "or",
  "to",
  "in",
  "on",
  "at",
  "part",
  "movie",
  "film",
]);

/** The YouTube id any watch URL shape the site accepts resolves to. */
export function youtubeIdFrom(value?: string): string {
  if (!value) return "";
  const match = value.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/,
  );
  if (match) return match[1];
  return /^[\w-]{11}$/.test(value) ? value : "";
}

/** Catalogue ids are bare YouTube ids (optionally with a `_N` relist suffix). */
export function hasWatchLink(target: MovieAuditTarget): boolean {
  if (target.source === "catalog") return isCatalogVideoCheckable(target.id);
  return Boolean(youtubeIdFrom(target.watchUrl));
}

/**
 * English-only means: an English/Hollywood signal exists and no Indian
 * language does. "Hollywood + Hindi Dubbed" is the site's normal dubbed
 * upload and stays listed; `language: "English"` on a Mongo movie flags.
 */
export function isEnglishOnly(target: MovieAuditTarget): boolean {
  const words = [target.language ?? "", ...(target.tags ?? [])].join(" ");
  if (!ENGLISH_SIGNAL.test(words)) return false;
  return !INDIAN_LANGUAGE.test(words);
}

export function auditMovie(target: MovieAuditTarget): MovieAuditFinding[] {
  const findings: MovieAuditFinding[] = [];
  if (!hasWatchLink(target)) {
    findings.push({
      kind: "no-watch-link",
      detail:
        target.source === "catalog"
          ? `Catalogue id "${target.id}" is a placeholder slug, not a playable YouTube id`
          : "No playable YouTube watch link is set",
    });
  }
  if (isEnglishOnly(target)) {
    const signals = [target.language, ...(target.tags ?? [])].filter(Boolean).join(", ");
    findings.push({
      kind: "english-only",
      detail: `English-only title (${signals}) — no Hindi/regional language signal`,
    });
  }
  return findings;
}

function titleTokens(value: string): string[] {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .split(/[^a-z0-9\u0900-\u097F]+/)
    .filter((token) => token.length > 1 && !TITLE_STOPWORDS.has(token));
}

/**
 * Shared-token overlap between the catalogue title and the live video title.
 * score = shared tokens / catalogue tokens; below TITLE_MATCH_MIN the video
 * is a *suspect* only — the runner still asks the provider to confirm before
 * anyone gets unlisted (single-word titles like "War" match too easily to
 * act on alone).
 */
export function assessTitleMatch(
  catalogTitle: string,
  videoTitle: string,
): { score: number; mismatch: boolean } {
  const want = titleTokens(catalogTitle);
  if (want.length === 0) return { score: 1, mismatch: false };
  const got = new Set(titleTokens(videoTitle));
  let shared = 0;
  for (const token of want) {
    if (got.has(token)) shared += 1;
  }
  const score = shared / want.length;
  return { score, mismatch: score < TITLE_MATCH_MIN };
}
