// Dead-link & copyright-takedown guard for the movie catalog.
//
// Pure module — no I/O and no runtime imports — so tests can load it directly.
// lib/movie-health.ts owns storage, YouTube lookups and the Groq search; this
// file owns the deterministic rules: what counts as a dead link, what counts
// as a safe re-upload, and when a movie must be hidden from users.

export type MovieCheckStatus = "ok" | "dead" | "unverified";

/** Admin's call when the original video is gone and no re-upload was found. */
export type HealthDecision = "pending" | "keep" | "hide";

export type ReplacementCandidate = {
  videoId: string;
  title: string;
  channel: string;
  durationSeconds: number;
  score: number;
  reason: string;
  source: "ai" | "search";
  foundAt: string;
};

export type MovieHealthEntry = {
  /** Catalog id (the /movie/<id> route). */
  id: string;
  title: string;
  year?: number | string;
  /** The YouTube id that was checked (catalog id with any _N suffix removed). */
  videoId: string;
  status: MovieCheckStatus;
  reason: string;
  checkedAt: string;
  /** Working full-movie re-upload found by Groq/search and cleared by the guard. */
  replacement?: ReplacementCandidate;
  decision: HealthDecision;
  decidedAt?: string;
  /** Quality-audit verdict (no watch link / English-only / misleading). */
  audit?: MovieAuditState;
};

/** One reason the movie quality audit (lib/movie-audit-run.ts) flagged a title. */
export type MovieAuditFinding = {
  kind: "no-watch-link" | "english-only" | "misleading";
  detail: string;
};

/**
 * Audit verdict carried on a health entry. Unlike a dead-link decision it
 * survives every health run (buildEntry copies it forward), so an unlisted
 * movie stays unlisted until the audit clears the findings or the admin
 * overrides with "keep".
 */
export type MovieAuditState = {
  unlisted: boolean;
  findings: MovieAuditFinding[];
  checkedAt: string;
};

/** Summary of the last movie audit run, stored next to lastRun. */
export type MovieAuditRun = {
  id: string;
  startedAt: string;
  finishedAt: string;
  trigger: string;
  checked: number;
  unlisted: number;
  restored: number;
  suspects: number;
  provider: string;
  model?: string;
  providerError?: string;
  items: Array<{
    id: string;
    title: string;
    action: "unlisted" | "restored" | "kept" | "suspect" | "skipped";
    reason: string;
  }>;
};

export type MovieHealthRun = {
  id: string;
  startedAt: string;
  finishedAt: string;
  trigger: string;
  provider: string;
  model?: string;
  checked: number;
  ok: number;
  dead: number;
  healed: number;
  unverified: number;
  hidden: number;
  providerError?: string;
};

export type MovieHealthState = {
  updatedAt: string;
  lastRun?: MovieHealthRun;
  lastAuditRun?: MovieAuditRun;
  movies: Record<string, MovieHealthEntry>;
  /** Rotating window for the no-API-key path (oEmbed checks are capped). */
  checkedCursor?: number;
  /** Where the movie audit's rotating oEmbed window left off. */
  auditCursor?: number;
};

/**
 * Build the next health state while carrying the movie audit's metadata
 * forward. Daily health runs rewrite the state from scratch; without this the
 * last audit summary and rotating oEmbed cursor would be erased on every run.
 */
export function withCarriedAuditState(
  next: Omit<MovieHealthState, "lastAuditRun" | "auditCursor">,
  previous?: Pick<MovieHealthState, "lastAuditRun" | "auditCursor"> | null,
): MovieHealthState {
  return {
    ...next,
    ...(previous?.lastAuditRun ? { lastAuditRun: previous.lastAuditRun } : {}),
    ...(typeof previous?.auditCursor === "number" ? { auditCursor: previous.auditCursor } : {}),
  };
}

/** A movie as the catalog stores it. */
export type MovieIdentity = {
  id: string;
  title: string;
  year?: number | string;
  studio?: string;
};

/** The subset of YouTube metadata the re-upload guard needs. */
export type ReuploadMeta = {
  videoId: string;
  title: string;
  channel: string;
  durationSeconds: number;
  playable: boolean;
  embeddable?: boolean;
  error?: string;
};

export type ReuploadVerdict = {
  accepted: boolean;
  score: number;
  failures: string[];
};

/** A real movie is at least this long; shorter uploads are scenes/songs. */
export const FULL_MOVIE_MIN_SECONDS = 20 * 60;
/** Nothing legitimate is longer than four hours as a single upload. */
export const FULL_MOVIE_MAX_SECONDS = 4 * 60 * 60;
/** Below this match score the guard refuses the replacement. */
export const REUPLOAD_ACCEPT_SCORE = 65;

/**
 * Words that mean the upload is not the complete movie. "full movie" is not
 * here on purpose — that is exactly what we want.
 */
const NOT_FULL_MOVIE = [
  "trailer",
  "teaser",
  "review",
  "reaction",
  "explained",
  "breakdown",
  "clip",
  "scene",
  "song",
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

/**
 * Same normalization the trailer guard uses: lowercase, strip punctuation,
 * keep Devanagari. Duplicated here (instead of importing trailer-verifier) so
 * this module stays loadable by `node --test` without extension resolution.
 */
export function normalizeTitle(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\u0900-\u097F]+/g, "");
}

/**
 * Catalog ids are either a bare YouTube id (`5DIVobt06Eg`) or a YouTube id
 * with a re-list suffix (`ePO5M5DE01I_1`). Mirrors lib/video-id.ts; health
 * checks must resolve ids exactly the same way the player does.
 */
export function resolveCatalogVideoId(id: string): string {
  const withoutSuffix = id.replace(/_\d+$/, "");
  if (/^[\w-]{11}$/.test(withoutSuffix)) return withoutSuffix;
  if (/^[\w-]{11}$/.test(id)) return id;
  return withoutSuffix.split("_")[0];
}

/**
 * Upcoming placeholders use slugs like "stree2" instead of a YouTube id, so
 * there is nothing to check for them.
 */
export function isCatalogVideoCheckable(id: string): boolean {
  return /^[\w-]{11}$/.test(resolveCatalogVideoId(id));
}

function yearOf(value: number | string | undefined): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(Math.trunc(value));
  if (typeof value !== "string") return "";
  return value.match(/(19|20)\d{2}/)?.[0] ?? "";
}

/**
 * Deterministic gate between Groq/search and a live movie page.
 *
 * A candidate is only accepted when it is playable, embeddable, long enough to
 * be a full movie, actually about this title, and not a trailer/scene/song.
 * The score rewards explicit "full movie" uploads, the title at the start of
 * the title, the release year, a long runtime and the original studio channel.
 */
export function verifyReupload(
  movie: MovieIdentity,
  meta: ReuploadMeta,
): ReuploadVerdict {
  const failures: string[] = [];
  const duration = meta.durationSeconds;
  const movieNorm = normalizeTitle(movie.title);
  const titleNorm = normalizeTitle(meta.title);
  const year = yearOf(movie.year);
  const lower = meta.title.toLowerCase();

  if (!/^[\w-]{11}$/.test(meta.videoId)) failures.push("invalid YouTube id");
  if (!meta.playable) failures.push(meta.error || "video is not playable");
  if (meta.embeddable === false) failures.push("video does not allow embedding");

  if (!Number.isFinite(duration) || duration < FULL_MOVIE_MIN_SECONDS) {
    failures.push("too short to be a full movie");
  } else if (duration > FULL_MOVIE_MAX_SECONDS) {
    failures.push("too long to be a single movie upload");
  }

  if (!movieNorm) {
    failures.push("movie title is empty");
  } else if (!titleNorm.includes(movieNorm)) {
    failures.push(`title is missing "${movie.title}"`);
  }

  const blocked = NOT_FULL_MOVIE.find((term) => lower.includes(term));
  if (blocked) failures.push(`title looks like a "${blocked}" upload, not the full movie`);
  if (/\bpart\s*[1-9]\b/i.test(meta.title)) {
    failures.push("looks like a multi-part upload");
  }

  let score = 40;
  if (movieNorm && titleNorm.startsWith(movieNorm)) score += 10;
  if (/\bfull\s*(movie|film)\b/i.test(meta.title)) score += 20;
  if (year && meta.title.includes(year)) score += 10;
  if (/\b(19|20)\d{2}\b/.test(meta.title)) score += 5;
  if (duration >= 70 * 60) score += 15;
  else if (duration >= 40 * 60) score += 10;
  if (
    movie.studio &&
    meta.channel &&
    normalizeTitle(meta.channel).includes(normalizeTitle(movie.studio))
  ) {
    score += 10;
  }
  score = Math.max(0, Math.min(100, score));

  if (failures.length === 0 && score < REUPLOAD_ACCEPT_SCORE) {
    failures.push(`match score ${score} is below the ${REUPLOAD_ACCEPT_SCORE} threshold`);
  }

  return { accepted: failures.length === 0, score, failures };
}

/**
 * Hidden means "do not show this movie to normal users right now":
 * - the admin explicitly hid it, or
 * - the video is dead, no replacement was found, and the admin has not
 *   decided to keep it (the default is safe: hide until a human decides).
 */
export function isMovieHidden(entry?: MovieHealthEntry | null): boolean {
  if (!entry) return false;
  // The admin's explicit call wins in both directions: "keep" puts a title
  // back live even when the audit unlisted it, "hide" takes it down.
  if (entry.decision === "keep") return false;
  if (entry.decision === "hide") return true;
  if (entry.audit?.unlisted) return true;
  return entry.status === "dead" && !entry.replacement;
}

/** The id the player should use: the verified re-upload when one exists. */
export function effectiveVideoId(
  catalogId: string,
  entry?: MovieHealthEntry | null,
): string {
  return entry?.replacement?.videoId ?? resolveCatalogVideoId(catalogId);
}

/** A dead or audit-unlisted entry the admin still has to decide about. */
export function needsDecision(entry: MovieHealthEntry): boolean {
  if (entry.decision !== "pending") return false;
  if (entry.audit?.unlisted) return true;
  return entry.status === "dead" && !entry.replacement;
}

/** Counts used by the admin panel header. */
export function healthCounts(entries: MovieHealthEntry[]) {
  let ok = 0;
  let dead = 0;
  let healed = 0;
  let unverified = 0;
  let hidden = 0;
  let pendingDecision = 0;
  for (const entry of entries) {
    if (entry.replacement) {
      // The original link is gone, but the site plays a verified re-upload.
      healed += 1;
    } else if (entry.status === "ok") {
      ok += 1;
    } else if (entry.status === "dead") {
      dead += 1;
    } else {
      unverified += 1;
    }
    // Audit-unlisted pending titles can still have status ok/unverified; count
    // every entry that actually waits for a Keep/Hide call.
    if (needsDecision(entry)) pendingDecision += 1;
    if (isMovieHidden(entry)) hidden += 1;
  }
  return { ok, dead, healed, unverified, hidden, pendingDecision };
}
