// Pure planning-quality rules for "Next on ToTT".
//
// No I/O and no runtime imports, so `node --test` can load this module
// directly. lib/upcoming-planner.ts and lib/movie-facts.ts own the network
// calls; this file owns the deterministic decisions:
//   - clean candidate title validation (no fake "[review]" / upload junk)
//   - cross-run exclusion history (catalog + queue + rejected attempts)
//   - sequel-safe title matching (Jannat must not accept Jannat 2)
//   - full-movie authenticity scoring against verified runtime/facts
//   - Wikipedia infobox / runtime / film-facts parsing
//   - poster source quality assessment (keep vs generate vs skip)

export type QualityFacts = {
  source: string;
  title: string;
  year?: string;
  runtimeMinutes?: number;
  director?: string;
  stars?: string;
  overview?: string;
  language?: string;
  genre?: string;
  url?: string;
  /** Official poster from the same Wikipedia/OMDb record (zero extra lookup). */
  posterUrl?: string;
};

export type CandidateLike = {
  title: string;
  year: string;
  description?: string;
  language: string;
  genre?: string;
  director?: string;
  stars?: string;
};

/* -------------------------------------------------------------------------- */
/* Title keys + candidate title sanity                                         */
/* -------------------------------------------------------------------------- */

export function normalizeTitleKey(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\u0900-\u097F]+/g, "");
}

/** Exclusion variants so "The Dark Knight" and "Dark Knight" collide. */
export function candidateExclusionVariants(title: string): string[] {
  const base = normalizeTitleKey(title);
  if (!base) return [];
  const variants = new Set<string>([base]);
  if (base.startsWith("the") && base.length > 4) variants.add(base.slice(3));
  return [...variants];
}

export function isTitleExcluded(title: string, keys: Set<string>): boolean {
  return candidateExclusionVariants(title).some((key) => keys.has(key));
}

export type HistoryExclusionInput = {
  catalogTitles?: string[];
  items?: Array<{ title?: unknown }>;
  runs?: Array<{
    startedAt?: unknown;
    kind?: unknown;
    items?: Array<{ title?: unknown; action?: unknown; reason?: unknown }>;
  }>;
  /** Rejected/attempted run titles are remembered for this many days. */
  nowMs?: number;
  rejectedRetentionDays?: number;
};

/**
 * Failures caused by rate limits, scraper blocks or network/platform outages
 * say nothing about the film's quality. Those titles must not enter the
 * cross-run rejection history, otherwise one quota-exhausted hour would
 * blacklist perfectly good movies for a week.
 */
const TRANSIENT_REJECTION_PATTERN =
  /\b(?:4006|401|402|403|429|500|502|503|504|timeout|timed\s*out|aborted|network|fetch\s*failed|econnreset|etimedout|rate[\s-]*limit|quota|too\s+many\s+requests|service\s+unavailable|temporarily\s+unavailable|metadata\s+unavailable|metadata\s+blocked|inner\s*tuple|innertube|page\s+scrape|scrape\s+blocked|bot[\s-]*verification|sign[\s-]*in|sign[\s-]*to[\s-]*confirm|neurons?|allocation|exhausted|qwen[_\s-]*token|anonymous\s+guest|risk\s+control|authentication(?:_error)?|bridge\s+fallback|workers\s+ai\s+failed|poster\s+generation\s+failed|image\s+generator\s+returned)\b/i;

export function isTransientRejectionReason(reason: unknown): boolean {
  return typeof reason === "string" && TRANSIENT_REJECTION_PATTERN.test(reason);
}

function isTransientRejectedItem(item: {
  action?: unknown;
  reason?: unknown;
}): boolean {
  if (item.action !== "rejected" && item.action !== "failed") return false;
  return isTransientRejectionReason(item.reason);
}

/**
 * Every title TOTT already has or has already tried in a planner run.
 * Rejected attempts are included on purpose: otherwise Groq re-proposes the
 * same rejected films on every hourly tick and the next day. Run history is
 * time-bounded so an old rejection (for example a film rejected because of an
 * earlier verifier bug) can be retried after a week instead of being blacklisted
 * forever.
 */
export function buildHistoryExclusionKeys(input: HistoryExclusionInput): Set<string> {
  const keys = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== "string") return;
    for (const key of candidateExclusionVariants(value)) keys.add(key);
  };
  for (const title of input.catalogTitles ?? []) add(title);
  for (const item of input.items ?? []) add(item?.title);
  const nowMs = Number.isFinite(input.nowMs) ? (input.nowMs as number) : Date.now();
  const maxAgeMs =
    Math.max(1, input.rejectedRetentionDays ?? 7) * 24 * 60 * 60 * 1000;
  const runs = [...(input.runs ?? [])].sort((a, b) => {
    const at = typeof a.startedAt === "string" ? Date.parse(a.startedAt) : 0;
    const bt = typeof b.startedAt === "string" ? Date.parse(b.startedAt) : 0;
    return (Number.isFinite(bt) ? bt : 0) - (Number.isFinite(at) ? at : 0);
  });
  for (const run of runs) {
    const startedAt = typeof run.startedAt === "string" ? Date.parse(run.startedAt) : NaN;
    if (Number.isFinite(startedAt) && nowMs - startedAt > maxAgeMs) continue;
    // Items already queued are covered by input.items, but scheduled/published
    // run rows keep the exclusion alive even if the queue row was later removed.
    for (const item of run.items ?? []) {
      if (isTransientRejectedItem(item ?? {})) continue;
      add(item?.title);
    }
  }
  return keys;
}

/** Unique, readable titles for the Groq exclusion prompt (queue/attempts first). */
export function collectPromptExclusionTitles(input: {
  items?: Array<{ title?: unknown }>;
  runs?: Array<{
    startedAt?: unknown;
    kind?: unknown;
    items?: Array<{ title?: unknown; action?: unknown; reason?: unknown }>;
  }>;
  catalogTitles?: string[];
  limit?: number;
  recentRunLimit?: number;
  nowMs?: number;
  rejectedRetentionDays?: number;
}): { existing: string[]; recentRejected: string[] } {
  const limit = Math.max(20, Math.min(900, Math.trunc(input.limit ?? 600)));
  const recentRunLimit = Math.max(0, Math.trunc(input.recentRunLimit ?? 14));
  const seen = new Set<string>();
  const existing: string[] = [];
  const recentRejected: string[] = [];
  const push = (target: string[], value: unknown) => {
    if (typeof value !== "string") return;
    const title = value.trim().replace(/\s+/g, " ");
    if (!title) return;
    const key = normalizeTitleKey(title);
    if (!key || seen.has(key)) return;
    seen.add(key);
    target.push(title);
  };

  for (const item of input.items ?? []) push(existing, item?.title);
  const nowMs = Number.isFinite(input.nowMs) ? (input.nowMs as number) : Date.now();
  const maxAgeMs =
    Math.max(1, input.rejectedRetentionDays ?? 7) * 24 * 60 * 60 * 1000;
  const runs = [...(input.runs ?? [])].sort((a, b) => {
    const at = typeof a.startedAt === "string" ? Date.parse(a.startedAt) : 0;
    const bt = typeof b.startedAt === "string" ? Date.parse(b.startedAt) : 0;
    return (Number.isFinite(bt) ? bt : 0) - (Number.isFinite(at) ? at : 0);
  });
  let recentRuns = 0;
  for (const run of runs) {
    if (run.kind !== "prepare") continue;
    const startedAt = typeof run.startedAt === "string" ? Date.parse(run.startedAt) : NaN;
    if (Number.isFinite(startedAt) && nowMs - startedAt > maxAgeMs) continue;
    if (recentRuns >= recentRunLimit) break;
    recentRuns += 1;
    for (const item of run.items ?? []) {
      if (isTransientRejectedItem(item ?? {})) continue;
      if (item?.action === "rejected" || item?.action === "failed") {
        push(recentRejected, item.title);
      }
      push(existing, item?.title);
    }
  }
  for (const title of input.catalogTitles ?? []) push(existing, title);
  return {
    existing: existing.slice(0, limit),
    recentRejected: recentRejected.slice(0, 120),
  };
}

const SUSPICIOUS_TITLE =
  /\b(review|reviews|reaction|reacts|explained|explanation|explain|recap|summary|breakdown|trailer|teaser|promo|full\s*movie|full\s*film|watch\s*online|download|downloads|facts|commentary|analysis|spoiler|spoilers|public\s*review|video\s*essay|audio\s*launch|press\s*meet|behind\s*the\s*scenes|making\s*of|lyrical|jukebox)\b|समीक्षा|रिव्यू|ट्रेलर|टीज़र|टीजर|फुल\s*मूवी|पूरी\s*फिल्म/i;

/**
 * Upload-style words that describe a release/format rather than a film title.
 * A title made only of these ("New Released Hindi", "South Action") is junk;
 * a real title that happens to contain one ("Hindi Medium", "New York",
 * "Action Jackson") still has a meaningful token and passes.
 */
const UPLOAD_DESCRIPTOR_WORDS = new Set([
  "new",
  "latest",
  "released",
  "release",
  "south",
  "indian",
  "hindi",
  "haryanvi",
  "bhojpuri",
  "urdu",
  "korean",
  "tamil",
  "telugu",
  "malayalam",
  "kannada",
  "punjabi",
  "english",
  "hollywood",
  "bollywood",
  "action",
  "thriller",
  "comedy",
  "horror",
  "romantic",
  "drama",
  "movie",
  "movies",
  "film",
  "films",
  "full",
  "hd",
  "4k",
  "1080p",
  "720p",
  "480p",
  "dubbed",
  "superhit",
  "blockbuster",
  "watch",
  "online",
  "official",
  "video",
  "cinema",
]);

const UPLOAD_DESCRIPTOR_PHRASE =
  /\b(?:hindi\s*dubbed|hindi\s*dub|dual\s*audio|new\s+(?:hindi|hollywood|south\s+indian|released)|south\s+indian\s+(?:movie|action)|(?:action|thriller|comedy|horror|romantic|drama)\s+movie|full\s*hd|1080p|720p|480p)\b/i;

/** "Pawan Kalyan's ..." / "Bellamkonda Sreenivas's ..." are credit lines, not titles. */
const TWO_NAME_POSSESSIVE = /\b[\p{Lu}][\p{L}]+(?:\s+[\p{Lu}][\p{L}]+)+['’]s\b/u;

function hasMeaningfulTitleToken(title: string): boolean {
  return title
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .some((token) => !/^\d+$/.test(token) && !UPLOAD_DESCRIPTOR_WORDS.has(token));
}

export function cleanCandidateTitle(raw: string): string {
  return decodeHtmlEntities(String(raw ?? ""))
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'\u201c\u201d\u2018\u2019]+|["'\u201c\u201d\u2018\u2019]+$/g, "")
    .replace(/\s*\(\s*(?:19|20)\d{2}\s*\)\s*$/i, "")
    // "Lucky Baskhar Hindi" / "Raththam Hindi" -> drop the trailing language
    // label the model appends as if it were a YouTube upload title. Leading
    // language words in real titles ("Hindi Medium") are untouched.
    .replace(
      /\s+(?:hindi|haryanvi|tamil|telugu|malayalam|kannada|punjabi|bhojpuri|korean|english|dubbed)\s*$/i,
      "",
    )
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Strip a trailing year that duplicates the candidate year, e.g. "Jannat 2008". */
export function stripTrailingCandidateYear(title: string, year: string): string {
  const match = title.match(/\s+((?:19|20)\d{2})$/);
  if (!match) return title;
  if (year && match[1] !== year) return title;
  const candidate = title.slice(0, match.index).replace(/[\s\-:–—]+$/g, "").trim();
  return candidate.length >= 2 ? candidate : title;
}

export function validateCandidateTitle(raw: string): {
  ok: boolean;
  title: string;
  reason?: string;
} {
  const title = cleanCandidateTitle(raw);
  if (title.length < 2) return { ok: false, title, reason: "title is too short" };
  if (title.length > 80) return { ok: false, title, reason: "title is too long" };
  if (/[\[\]|]|https?:\/\/|www\./i.test(title)) {
    return { ok: false, title, reason: "title contains upload/bracket/URL junk" };
  }
  if (/#[A-Za-z0-9]/u.test(title)) {
    return { ok: false, title, reason: "title looks like a hashtag/upload label, not a film title" };
  }
  const openParens = (title.match(/\(/g) ?? []).length;
  const closeParens = (title.match(/\)/g) ?? []).length;
  if (openParens !== closeParens) {
    return { ok: false, title, reason: "title has unbalanced brackets" };
  }
  if (SUSPICIOUS_TITLE.test(title)) {
    return { ok: false, title, reason: "title looks like a review/explainer/upload title, not a film title" };
  }
  if (UPLOAD_DESCRIPTOR_PHRASE.test(title)) {
    return { ok: false, title, reason: "title is an upload/release descriptor, not a film title" };
  }
  if (TWO_NAME_POSSESSIVE.test(title)) {
    return { ok: false, title, reason: "title looks like a cast credit line, not a film title" };
  }
  if (!hasMeaningfulTitleToken(title)) {
    return { ok: false, title, reason: "title has no distinctive film-name token" };
  }
  if (!/[\p{L}]/u.test(title)) {
    return { ok: false, title, reason: "title has no letters" };
  }
  return { ok: true, title };
}

/**
 * Sequel-safe "does the upload mention this movie" check.
 * `Jannat` must not match `Jannat 2 Full Movie`, while `Jannat 2` does.
 * Chaptered titles also match common upload forms ("K.G.F: Chapter 1" ↔
 * "KGF Full Movie" / "KGF Chapter 1 Full Movie" / Devanagari "केजीएफ
 * चैप्टर १"), while a different chapter/sequel never matches chapter 1.
 */
const DEVANAGARI_DIGITS = "०१२३४५६७८९";

function canonicalizeTitleMatchText(title: string): string {
  return String(title ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[०-९]/g, (digit) => String(DEVANAGARI_DIGITS.indexOf(digit)))
    // Hindi transliterations commonly used in film/upload titles.
    .replace(/के\s*\.?\s*जी\s*\.?\s*एफ़?/g, " kgf ")
    .replace(/चैप्टर|चाप्टर|चेप्टर/g, " chapter ")
    .replace(/भाग|पार्ट/g, " part ");
}

function normalizeMatchKey(title: string): string {
  return normalizeTitleKey(canonicalizeTitleMatchText(title));
}

function uploadMatchVariants(movieTitle: string): string[] {
  const base = normalizeMatchKey(movieTitle);
  if (!base) return [];
  const variants = new Set<string>([base]);
  if (base.startsWith("the") && base.length > 4) variants.add(base.slice(3));
  for (const key of [...variants]) {
    const chapter = /^(.+?)chapter(\d+)$/.exec(key);
    if (chapter) {
      const [, stem, index] = chapter;
      variants.add(`${stem}${index}`);
      variants.add(`${stem}part${index}`);
      // "K.G.F: Chapter 1" is often uploaded as simply "KGF Full Movie".
      if (index === "1") variants.add(stem);
      continue;
    }
    const part = /^(.+?)part(\d+)$/.exec(key);
    if (part) {
      const [, stem, index] = part;
      variants.add(`${stem}${index}`);
      variants.add(`${stem}chapter${index}`);
      if (index === "1") variants.add(stem);
      continue;
    }
    const numbered = /^(.+?)(\d+)$/.exec(key);
    if (numbered && /[\p{L}]/u.test(numbered[1])) {
      const [, stem, index] = numbered;
      variants.add(`${stem}chapter${index}`);
      variants.add(`${stem}part${index}`);
    }
  }
  return [...variants];
}

export function uploadTitleMatchesMovie(movieTitle: string, uploadTitle: string): boolean {
  const upload = normalizeMatchKey(uploadTitle);
  if (!upload) return false;
  return uploadMatchVariants(movieTitle).some((wanted) => {
    let from = 0;
    while (from <= upload.length - wanted.length) {
      const index = upload.indexOf(wanted, from);
      if (index < 0) return false;
      const before = index > 0 ? upload[index - 1] : "";
      const rest = upload.slice(index + wanted.length);
      const after = rest[0] ?? "";
      // A 4-digit release year right after the title ("Jannat 2008 Full
      // Movie") is not a sequel number; any other leading digit is.
      const afterDigits = rest.match(/^\d+/)?.[0] ?? "";
      const afterIsYear = /^(?:19|20)\d{2}$/.test(afterDigits);
      // Reject a following sequel number ("jannat" inside "jannat2...",
      // "jannat2" inside "jannat20...") and a leading sequel digit unless
      // the wanted title itself starts with it.
      const nextIsSequelDigit = /\d/.test(after) && !afterIsYear;
      const beforeIsSequelDigit = /\d/.test(before) && !/^\d/.test(wanted);
      // A base-title match ("kgf") followed by "Chapter 2"/"Part 2" is a
      // different instalment, not the chapter-1 movie.
      const nextIsOtherInstalment = /^(?:chapter|part)\d+/.test(rest);
      if (!nextIsSequelDigit && !beforeIsSequelDigit && !nextIsOtherInstalment) {
        return true;
      }
      from = index + 1;
    }
    return false;
  });
}

/* -------------------------------------------------------------------------- */
/* Full-movie authenticity gate                                               */
/* -------------------------------------------------------------------------- */

const FULL_MOVIE_MARKER =
  /\bfull\s+(?:[a-z0-9]+\s+){0,4}(?:movie|film)\b|\bcomplete\s+(?:[a-z0-9]+\s+){0,3}(?:movie|film)\b|\bwatch\s+full\s+(?:movie|film)\b|पूरी\s*फिल्म|फुल\s*मूवी|सम्पूर्ण\s*फिल्म/i;

const MOVIE_NEGATIVE_TITLE =
  /\b(trailer|teaser|promo|review|reviews|reaction|reacts|explained|explanation|explain|recap|summary|breakdown|commentary|analysis|movie\s+facts|plot\s+summary|story\s+explained|scene|scenes|clip|clips|lyrical|jukebox|interview|making\s+of|behind\s+the\s+scenes|fan\s*made|fanmade|fan\s*edit|parody|spoof|mashup|short\s+film|public\s+review|audio\s+launch|press\s+meet|podcast|discussion|tribute|compilation|glimpse|video\s+essay|theory|ending\s+explained|episode|episodes|part\s*[1-9]|gameplay|walkthrough)\b|\bfull\s*(?:movie|film)\s*(?:song|songs|video\s*song|clip|scene)s?\b|समीक्षा|रिव्यू|ट्रेलर|टीज़र|टीजर/i;

const MOVIE_NEGATIVE_DESCRIPTION_PHRASES = [
  "this is not a full movie",
  "this is not a full film",
  "not a full movie",
  "not the full movie",
  "just a review",
  "just a movie review",
  "movie review",
  "full movie story explained",
  "complete story hindi mein explained",
  "movie story explained",
  "story explained",
  "we have commentary",
  "commentary on this movie",
  "movie explanation",
  "plot breakdown",
  "we will talk about movie",
  "we will discuss the movie",
  "in this video we have commentary",
];

const MOVIE_NEGATIVE_DESCRIPTION_RE =
  /\b(in this video\b[\s\S]{0,120}\b(commentary|review|explained|facts|story|plot|analysis))\b|\b(commentary|reaction|video essay|plot summary|plot breakdown|full movie explained|movie explained|film explained|story explained)\b/i;

const TRUSTED_MOVIE_CHANNEL =
  /official|films?|movies?|pictures?|studios?|cinema|entertainment|productions?|goldmines|shemaroo|pen\s*movies|t-?series|zee|eros|yash\s*raj|dharma|saregama|ultra|rajshri|sun\s*tv|star\s*plus|sony|viacom|b4u|wave|manish|tips|nh\s*studioz|excel|red\s*chillies|reliance|maddock|balaji|drishyam|manorama|sri\s*balaji|poornodaya/i;

const HINDI_MARKER_RE = /[\u0900-\u097F]|\bhindi\b|\bhindee\b/i;

export function hasHindiSignal(input: {
  title?: string;
  description?: string;
  defaultAudioLanguage?: string;
}): boolean {
  if (input.defaultAudioLanguage && /^hi\b/i.test(input.defaultAudioLanguage)) return true;
  return HINDI_MARKER_RE.test(`${input.title ?? ""} ${input.description ?? ""}`);
}

export type PlannerMovieCandidate = {
  title: string;
  year: string;
  language: string;
  description?: string;
  genre?: string;
};

export type PlannerMovieUpload = {
  videoId: string;
  title: string;
  description?: string;
  channel?: string;
  durationSeconds: number;
  playable?: boolean;
  embeddable?: boolean;
  live?: boolean;
  defaultAudioLanguage?: string;
  error?: string;
};

export type PlannerMovieSignals = {
  fullMovieMarker: boolean;
  titleStarts: boolean;
  yearMatch: boolean;
  runtimeRatio: number | null;
  hindiSignal: boolean;
  trustedChannel: boolean;
  durationMinutes: number;
};

export type PlannerMovieVerdict = {
  accepted: boolean;
  score: number;
  failures: string[];
  signals: PlannerMovieSignals;
};

export const PLANNER_MOVIE_MIN_SECONDS = 45 * 60;
export const PLANNER_MOVIE_MAX_SECONDS = 4 * 60 * 60;
export const PLANNER_MOVIE_MIN_SCORE = 75;

function parseYearValue(value: string | number | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value !== "string") return null;
  const match = value.match(/(19|20)\d{2}/);
  return match ? Number(match[0]) : null;
}

function languageNeedsHindi(language: string): boolean {
  const lower = (language || "").trim().toLowerCase();
  if (!lower) return true;
  return !/^(hindi|haryanvi|bhojpuri|urdu)\b/.test(lower);
}

/**
 * Whether a pick must prove Hindi audio/dub on its full upload. Both the
 * planner's language label and the verified Wikipedia/OMDb origin language are
 * checked, so any industry/country is eligible (Hollywood, Tollywood, Korean,
 * Chinese, animated, Haryanvi, ...) while a non-Hindi-origin film can never
 * slip through just because the model labelled it "Hindi".
 */
export function plannerNeedsHindiSignal(input: {
  language?: string | null;
  factsLanguage?: string | null;
}): boolean {
  const candidateNeedsHindi = languageNeedsHindi(input.language ?? "");
  // Only trust verified facts about the original language when they exist;
  // a missing/unverified fact must not turn every Hindi pick into a reject.
  const factsLanguage = (input.factsLanguage ?? "").trim();
  const factsNeedHindi = factsLanguage !== "" && languageNeedsHindi(factsLanguage);
  return candidateNeedsHindi || factsNeedHindi;
}

/**
 * Strict full-movie gate for the planner.
 *
 * A YouTube upload claiming "Full Movie" is not proof: review/explainer
 * channels use the same words (sometimes only the description admits it is
 * "just a review"). This gate requires a real full-movie marker, rejects
 * review/explainer/commentary signals in title + description, checks runtime
 * against the web-verified film runtime when available, and verifies Hindi
 * availability for non-Hindi-origin picks.
 */
export function evaluatePlannerMovieUpload(input: {
  candidate: PlannerMovieCandidate;
  facts?: QualityFacts | null;
  upload: PlannerMovieUpload;
}): PlannerMovieVerdict {
  const { candidate, upload } = input;
  const facts = input.facts ?? null;
  const failures: string[] = [];
  const title = upload.title ?? "";
  const description = upload.description ?? "";
  const lowerTitle = title.toLowerCase();
  const lowerDescription = description.toLowerCase();
  const yearNum = parseYearValue(candidate.year);
  const factYear = parseYearValue(facts?.year);
  const runtimeMinutes = upload.durationSeconds / 60;
  const fullMovieMarker = FULL_MOVIE_MARKER.test(title);
  const titleStarts = uploadTitleMatchesMovie(candidate.title, title) &&
    normalizeTitleKey(title).startsWith(normalizeTitleKey(candidate.title));
  const trustedChannel = TRUSTED_MOVIE_CHANNEL.test(upload.channel ?? "");
  const hindiSignal = hasHindiSignal({
    title,
    description,
    defaultAudioLanguage: upload.defaultAudioLanguage,
  });

  if (!/^[\w-]{11}$/.test(upload.videoId)) failures.push("invalid YouTube id");
  if (upload.error) failures.push(upload.error);
  if (upload.playable === false) failures.push("video is not playable");
  if (upload.embeddable === false) failures.push("video does not allow embedding");
  if (upload.live) failures.push("live stream, not a movie upload");
  if (!uploadTitleMatchesMovie(candidate.title, title)) {
    failures.push(`upload title is missing "${candidate.title}" (or is a different sequel)`);
  }
  if (!fullMovieMarker) {
    failures.push("upload title has no explicit Full Movie marker");
  }
  const negativeTitle = title.match(MOVIE_NEGATIVE_TITLE)?.[0];
  if (negativeTitle) {
    failures.push(`upload title looks like a "${negativeTitle}" clip, not the full movie`);
  }
  const negativePhrase = MOVIE_NEGATIVE_DESCRIPTION_PHRASES.find((phrase) =>
    lowerDescription.includes(phrase),
  );
  if (negativePhrase) {
    failures.push(`upload description admits it is not the full movie ("${negativePhrase}")`);
  } else if (MOVIE_NEGATIVE_DESCRIPTION_RE.test(description)) {
    failures.push("upload description contains review/explainer/commentary markers");
  }
  if (!Number.isFinite(upload.durationSeconds) || upload.durationSeconds < PLANNER_MOVIE_MIN_SECONDS) {
    failures.push(
      `runtime ${Math.round(runtimeMinutes)}m is too short for a feature film (>=${PLANNER_MOVIE_MIN_SECONDS / 60}m required)`,
    );
  } else if (upload.durationSeconds > PLANNER_MOVIE_MAX_SECONDS) {
    failures.push("runtime is too long for a single movie upload");
  }

  let runtimeRatio: number | null = null;
  const expectedRuntime = facts?.runtimeMinutes;
  if (!expectedRuntime || !Number.isFinite(expectedRuntime) || expectedRuntime <= 0) {
    // Verified runtime unavailable: threshold above is the only duration check.
  } else if (Number.isFinite(upload.durationSeconds)) {
    runtimeRatio = upload.durationSeconds / 60 / expectedRuntime;
    if (runtimeRatio < 0.88 || runtimeRatio > 1.15) {
      failures.push(
        `runtime ${Math.round(runtimeMinutes)}m is ${Math.round(runtimeRatio * 100)}% of the verified ${Math.round(expectedRuntime)}m film runtime`,
      );
    }
  }

  if (
    plannerNeedsHindiSignal({
      language: candidate.language,
      factsLanguage: facts?.language,
    }) &&
    !hindiSignal
  ) {
    const origin = [candidate.language, facts?.language].filter(Boolean).join(" / ");
    failures.push(`no Hindi title/description/audio signal for ${origin || "non-Hindi"} pick`);
  }

  const uploadYear = parseYearValue(title);
  let yearMatch = false;
  if (factYear && uploadYear) yearMatch = Math.abs(factYear - uploadYear) <= 1;
  else if (yearNum && uploadYear) yearMatch = Math.abs(yearNum - uploadYear) <= 1;
  else if (factYear && lowerTitle.includes(String(factYear))) yearMatch = true;

  let score = 30;
  if (titleStarts) score += 10;
  else if (uploadTitleMatchesMovie(candidate.title, title)) score += 5;
  if (fullMovieMarker) score += 20;
  if (yearMatch) score += 10;
  if (expectedRuntime && runtimeRatio !== null) {
    if (runtimeRatio >= 0.95 && runtimeRatio <= 1.08) score += 20;
    else if (runtimeRatio >= 0.88 && runtimeRatio <= 1.15) score += 12;
  } else if (runtimeMinutes >= 90) score += 15;
  else if (runtimeMinutes >= 60) score += 10;
  else if (runtimeMinutes >= 45) score += 5;
  if (runtimeMinutes >= 90) score += 5;
  if (trustedChannel) score += 10;
  if (hindiSignal) score += 5;
  score = Math.max(0, Math.min(100, score));
  if (failures.length === 0 && score < PLANNER_MOVIE_MIN_SCORE) {
    failures.push(`movie quality score ${score} is below ${PLANNER_MOVIE_MIN_SCORE}`);
  }

  return {
    accepted: failures.length === 0,
    score,
    failures,
    signals: {
      fullMovieMarker,
      titleStarts,
      yearMatch,
      runtimeRatio,
      hindiSignal,
      trustedChannel,
      durationMinutes: Math.round(runtimeMinutes),
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Web facts matching + enrichment                                            */
/* -------------------------------------------------------------------------- */

function titlesPartiallyMatch(wantedKey: string, factKey: string): boolean {
  if (wantedKey.length < 5 || factKey.length < 5) return false;
  // Only a leading-title match counts ("drishyam" prefix of "drishyam3" is
  // still rejected by the digit rule below). A title that merely appears
  // inside a longer unrelated title ("mummy" inside "americanmummy") is a
  // different film and must never match.
  const shorter = wantedKey.length <= factKey.length ? wantedKey : factKey;
  const longer = wantedKey.length <= factKey.length ? factKey : wantedKey;
  if (!longer.startsWith(shorter)) return false;
  // "Jannat" vs "Jannat 2" is a different film; a digit difference is never a
  // partial title match.
  const extra = longer.slice(shorter.length);
  return !/\d/.test(extra);
}

export function matchCandidateToFacts(
  candidate: Pick<CandidateLike, "title" | "year">,
  facts: QualityFacts | null,
): { ok: boolean; failures: string[] } {
  if (!facts) return { ok: true, failures: [] };
  const failures: string[] = [];
  const wanted = candidateExclusionVariants(candidate.title);
  const got = candidateExclusionVariants(facts.title);
  const titleMatches =
    got.some((key) => wanted.includes(key)) ||
    got.some((key) => wanted.some((wantedKey) => titlesPartiallyMatch(wantedKey, key)));
  if (!titleMatches) {
    failures.push(`web result "${facts.title}" does not match "${candidate.title}"`);
  }
  const candidateYear = parseYearValue(candidate.year);
  const factsYear = parseYearValue(facts.year);
  if (candidateYear && factsYear && Math.abs(candidateYear - factsYear) > 1) {
    failures.push(
      `release year mismatch: planner said ${candidateYear}, web says ${factsYear} (${facts.source})`,
    );
  }
  return { ok: failures.length === 0, failures };
}

function cleanDescriptionText(value: string, maxLength = 320): string {
  let text = String(value ?? "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength + 1);
  const lastSpace = cut.lastIndexOf(" ");
  text = (lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut.slice(0, maxLength)).trim();
  return text.replace(/[,;:\-\s]+$/, "") + "…";
}

export function isSuspiciousDescription(description: string): boolean {
  const text = (description || "").trim();
  if (!text) return true;
  if (/(https?:\/\/|www\.)/i.test(text)) return true;
  if (/[\[\]|]/.test(text)) return true;
  if (/\b(full movie|full film|movie review|review|explained|trailer|teaser|watch online|download|click here|subscribe)\b/i.test(text)) {
    return true;
  }
  return text.length < 25;
}

export function enrichCandidateWithFacts<T extends CandidateLike>(
  candidate: T,
  facts: QualityFacts | null,
): T {
  if (!facts) return { ...candidate, description: cleanDescriptionText(candidate.description || "", 320) };
  const title = candidate.title;
  const year = facts.year && /^(19|20)\d{2}$/.test(facts.year) ? facts.year : candidate.year;
  const verifiedOverview = facts.overview ? cleanDescriptionText(facts.overview, 320) : "";
  const candidateDescription = candidate.description?.trim() ?? "";
  const description =
    verifiedOverview ||
    (isSuspiciousDescription(candidateDescription) ? "" : cleanDescriptionText(candidateDescription, 320)) ||
    `${title}${year ? ` (${year})` : ""}${facts.genre || candidate.genre ? ` is a ${facts.genre || candidate.genre} film` : " is a feature film"}.`;
  return {
    ...candidate,
    title,
    year,
    description,
    ...(facts.director ? { director: facts.director } : {}),
    ...(facts.stars ? { stars: facts.stars } : {}),
    ...(!candidate.genre && facts.genre ? { genre: facts.genre } : {}),
  } as T;
}

/* -------------------------------------------------------------------------- */
/* Wikipedia / web facts parsing                                              */
/* -------------------------------------------------------------------------- */

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, code) => {
      const value = Number(code);
      return Number.isFinite(value) && value > 0 && value < 0x110000 ? String.fromCodePoint(value) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => {
      const value = parseInt(code, 16);
      return Number.isFinite(value) && value > 0 && value < 0x110000 ? String.fromCodePoint(value) : "";
    });
}

export function cleanWikiMarkup(raw: string): string {
  let text = String(raw ?? "");
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/<ref[^>]*\/>/gi, " ");
  text = text.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, " ");
  // Templates: keep useful list/label parameters, drop the rest.
  let previous = "";
  let guard = 0;
  while (text !== previous && guard < 8) {
    previous = text;
    guard += 1;
    text = text.replace(/\{\{([^{}]*)\}\}/g, (_, inner: string) => {
      const parts = inner.split("|");
      const name = (parts[0] ?? "").trim().toLowerCase();
      const args = parts.slice(1).map((part) => part.trim());
      const positional = args.filter((part) => part && !/^[a-z0-9_\-\s]+=/i.test(part));
      if (/(hlist|plainlist|ubl|unbulleted list|flatlist|collapsible list)/.test(name)) {
        return positional.join(", ");
      }
      if (/(nowrap|nobr|small|big|center|blockquote)/.test(name)) {
        return positional.join(" ");
      }
      if (name === "lang" || name === "transl" || name === "transliteration") {
        return positional.length >= 2 ? positional[positional.length - 1] : (positional[0] ?? "");
      }
      if (/(birth date|death date|film date|start date)/.test(name)) {
        return positional.join(" ");
      }
      if (/(flag|flagicon|country)/.test(name)) return "";
      return positional.length > 0 ? positional.join(" ") : "";
    });
  }
  text = text.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
  text = text.replace(/\[\[([^\]]+)\]\]/g, "$1");
  text = text.replace(/\[https?:\/\/[^\s\]]+\s+([^\]]+)\]/gi, "$1");
  text = text.replace(/\[https?:\/\/[^\]]+\]/gi, "");
  text = text.replace(/<\/?[a-z][^>]*>/gi, " ");
  text = text.replace(/'''?/g, "");
  return decodeHtmlEntities(text).replace(/\s+/g, " ").trim();
}

function infoboxField(wikitext: string, field: string): string {
  const escaped = field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(
    `(?:^|\\n)\\s*\\|\\s*${escaped}\\s*=\\s*([\\s\\S]*?)(?=\\n\\s*\\|\\s*[a-z0-9_\\- ]+\\s*=|\\n\\}\\})`,
    "i",
  );
  const match = wikitext.match(regex);
  return match ? match[1].trim() : "";
}

export function parseRuntimeMinutes(raw: string | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  const text = cleanWikiMarkup(String(raw)).toLowerCase();
  if (!text) return null;
  if (/^\d{1,3}(?:\.\d+)?$/.test(text)) {
    const value = Math.round(Number(text));
    return value >= 5 && value <= 600 ? value : null;
  }
  const hm = text.match(/(\d{1,2})\s*(?:hours?|hrs?|h)\b[\s,]*(\d{1,2})?\s*(?:minutes?|mins?|m\b)?/);
  if (hm) {
    const value = Number(hm[1]) * 60 + Number(hm[2] ?? 0);
    if (value >= 5 && value <= 600) return value;
  }
  const minutes = text.match(/(\d{1,3})\s*(?:minutes?|mins?|min\b|m\b)/);
  if (minutes) {
    const value = Number(minutes[1]);
    if (value >= 5 && value <= 600) return value;
  }
  const clock = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (clock) {
    const value = clock[3]
      ? Number(clock[1]) * 60 + Number(clock[2])
      : Number(clock[1]) + Number(clock[2]) / 60;
    const rounded = Math.round(value);
    if (rounded >= 5 && rounded <= 600) return rounded;
  }
  return null;
}

function cleanWikiPageTitle(pageTitle: string): string {
  return String(pageTitle ?? "")
    .replace(/\s*\((?:[^)]*\b(?:film|movie|cinema)\b[^)]*|\d{4}(?:\s+film)?)\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractYear(text: string): string | undefined {
  const matches = [...String(text ?? "").matchAll(/\b(19[0-5]\d|19[6-9]\d|20[0-3]\d)\b/g)];
  if (matches.length === 0) return undefined;
  return matches[0][1];
}

export function parseWikipediaFilmFacts(input: {
  pageTitle: string;
  extract: string;
  wikitext: string;
  source: string;
  url?: string;
  posterUrl?: string;
}): QualityFacts | null {
  const wikitext = input.wikitext || "";
  const extract = cleanWikiMarkup(input.extract || "");
  const infoboxFilm = /\{\{\s*infobox\s+film\b/i.test(wikitext);
  const extractFilm = /\b(19|20)\d{2}\b[\s\S]{0,160}\bfilm\b|\bfilm\b[\s\S]{0,100}\b(19|20)\d{2}\b/i.test(extract);
  if (!infoboxFilm && !extractFilm) return null;
  if (!infoboxFilm && /\{\{\s*infobox\s+(album|book|person|television|song|single)\b/i.test(wikitext)) {
    return null;
  }
  const title = cleanWikiPageTitle(input.pageTitle);
  if (!title) return null;
  const released = cleanWikiMarkup(infoboxField(wikitext, "released") || infoboxField(wikitext, "release_date"));
  const year = extractYear(released) || extractYear(extract);
  const runtimeMinutes =
    parseRuntimeMinutes(cleanWikiMarkup(infoboxField(wikitext, "runtime"))) ?? undefined;
  const director = cleanWikiMarkup(
    infoboxField(wikitext, "director") || infoboxField(wikitext, "directors"),
  ).slice(0, 160);
  const starringRaw = cleanWikiMarkup(
    infoboxField(wikitext, "starring") || infoboxField(wikitext, "cast"),
  );
  const stars = starringRaw
    .split(/\s*(?:,|;|\n|\u2022)\s*/)
    .map((name) => name.replace(/^[*\-]\s*/, "").trim())
    .filter((name) => name.length >= 2 && name.length <= 60)
    .slice(0, 5)
    .join(", ")
    .slice(0, 200);
  const language = cleanWikiMarkup(infoboxField(wikitext, "language")).slice(0, 80);
  const genre = cleanWikiMarkup(infoboxField(wikitext, "genre")).slice(0, 80);
  const overview = cleanDescriptionText(extract, 320);
  if (!overview && !year && runtimeMinutes === undefined && !director) return null;
  const posterUrl =
    input.posterUrl && /^https:\/\/upload\.wikimedia\.org\//i.test(input.posterUrl)
      ? input.posterUrl
      : undefined;
  return {
    source: input.source,
    title,
    ...(year ? { year } : {}),
    ...(runtimeMinutes !== undefined ? { runtimeMinutes } : {}),
    ...(director ? { director } : {}),
    ...(stars ? { stars } : {}),
    ...(overview ? { overview } : {}),
    ...(language ? { language } : {}),
    ...(genre ? { genre } : {}),
    ...(input.url ? { url: input.url } : {}),
    ...(posterUrl ? { posterUrl } : {}),
  };
}

export function parseOmdbFacts(input: {
  title?: string;
  year?: string;
  runtime?: string;
  director?: string;
  actors?: string;
  plot?: string;
  language?: string;
  genre?: string;
  poster?: string;
}): QualityFacts | null {
  const title = String(input.title ?? "").trim();
  if (!title || title.toLowerCase() === "n/a") return null;
  const yearMatch = String(input.year ?? "").match(/(19|20)\d{2}/);
  const runtimeMinutes = parseRuntimeMinutes(input.runtime);
  const clean = (value: string | undefined) => {
    const text = String(value ?? "").trim();
    return !text || text.toLowerCase() === "n/a" ? "" : text;
  };
  const director = clean(input.director).slice(0, 160);
  const stars = clean(input.actors)
    .split(/\s*,\s*/)
    .filter((name) => name.length >= 2 && name.length <= 60)
    .slice(0, 5)
    .join(", ")
    .slice(0, 200);
  const overview = clean(input.plot) ? cleanDescriptionText(clean(input.plot), 320) : "";
  const language = clean(input.language).slice(0, 80);
  const genre = clean(input.genre).split(/\s*,\s*/)[0]?.slice(0, 60) ?? "";
  const posterUrl =
    input.poster && /^https?:\/\/m\.media-amazon\.com\//i.test(input.poster)
      ? input.poster
      : undefined;
  if (!yearMatch && runtimeMinutes === null && !director && !overview) return null;
  return {
    source: "omdb",
    title,
    ...(yearMatch ? { year: yearMatch[0] } : {}),
    ...(runtimeMinutes !== null ? { runtimeMinutes } : {}),
    ...(director ? { director } : {}),
    ...(stars ? { stars } : {}),
    ...(overview ? { overview } : {}),
    ...(language ? { language } : {}),
    ...(genre ? { genre } : {}),
    ...(posterUrl ? { posterUrl } : {}),
  };
}

export function rankWikipediaFilmPages(
  candidate: { title: string; year?: string },
  pages: Array<{ title: string; extract: string; wikitext: string; url?: string; posterUrl?: string }>,
  source: string,
): { facts: QualityFacts; score: number } | null {
  const wantedVariants = candidateExclusionVariants(candidate.title);
  const candidateYear = parseYearValue(candidate.year);
  let best: { facts: QualityFacts; score: number } | null = null;
  for (const page of pages) {
    const facts = parseWikipediaFilmFacts({
      pageTitle: page.title,
      extract: page.extract,
      wikitext: page.wikitext,
      source,
      ...(page.url ? { url: page.url } : {}),
      ...(page.posterUrl ? { posterUrl: page.posterUrl } : {}),
    });
    if (!facts) continue;
    const gotVariants = candidateExclusionVariants(facts.title);
    const exactTitle = gotVariants.some((key) => wantedVariants.includes(key));
    const partialTitle = gotVariants.some((key) =>
      wantedVariants.some((wanted) => titlesPartiallyMatch(wanted, key)),
    );
    if (!exactTitle && !partialTitle) continue;
    let score = exactTitle ? 100 : 60;
    const factsYear = parseYearValue(facts.year);
    if (candidateYear && factsYear) {
      if (candidateYear === factsYear) score += 40;
      else if (Math.abs(candidateYear - factsYear) === 1) score += 20;
      else score -= 40;
    } else if (candidateYear && !factsYear) {
      score -= 10;
    } else if (!candidateYear) {
      score += 10;
    }
    if (facts.overview) score += 5;
    if (facts.runtimeMinutes) score += 5;
    if (!best || score > best.score) best = { facts, score };
  }
  return best;
}

/* -------------------------------------------------------------------------- */
/* YouTube discovery title parsing (hybrid fallback)                          */
/* -------------------------------------------------------------------------- */

const DISCOVERY_GENERIC_TITLES = new Set([
  "full movie",
  "full movies",
  "movie",
  "movies",
  "film",
  "films",
  "hindi movie",
  "hindi movies",
  "new movie",
  "new movies",
  "latest movie",
  "latest movies",
  "south movie",
  "south movies",
  "south indian movie",
  "south indian movies",
  "bollywood movie",
  "bollywood movies",
  "action movie",
  "action movies",
  "superhit movie",
  "superhit movies",
  "blockbuster movie",
  "blockbuster movies",
  "comedy movie",
  "comedy movies",
  "new hindi movie",
  "new south indian movie",
  "hindi full movie",
  "hindi dubbed movie",
  "watch",
  "video",
  "official",
  "movie name",
  "full hd movie",
  "hd movie",
]);

function titleCaseWords(title: string): string {
  if (title !== title.toUpperCase()) return title;
  return title
    .split(" ")
    .map((word) => {
      const bare = word.replace(/[^A-Za-z]/g, "");
      if (bare.length <= 3) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

const DISCOVERY_ORIGIN_LANGUAGES: Array<[RegExp, string, string[]]> = [
  [/\bharyanvi\b/, "Haryanvi", ["Haryanvi"]],
  [/\bkorean\b/, "Korean", ["Korean"]],
  [/\bhollywood\b|\benglish movie\b/, "English", ["Hollywood"]],
  [/\bchinese\b|\bmandarin\b|\bcantonese\b/, "Chinese", []],
  [/\bjapanese\b|\banime\b/, "Japanese", []],
  [/\bthai\b/, "Thai", []],
  [/\bturkish\b/, "Turkish", []],
  [/\bspanish\b/, "Spanish", []],
  [/\brussian\b/, "Russian", []],
  [/\bfrench\b/, "French", []],
  [/\bgerman\b/, "German", []],
  [/\bindonesian\b/, "Indonesian", []],
  [/\btamil\b/, "Tamil", []],
  [/\btelugu\b/, "Telugu", []],
  [/\bmalayalam\b/, "Malayalam", []],
  [/\bkannada\b/, "Kannada", []],
  [/\bpunjabi\b/, "Punjabi", []],
  [/\bbhojpuri\b/, "Bhojpuri", []],
  [/\bbengali\b/, "Bengali", []],
  [/\bmarathi\b/, "Marathi", []],
  [/\bgujarati\b/, "Gujarati", []],
  [/\bodia\b|\bassamese\b|\brajasthani\b/, "Regional", []],
];

function inferDiscoveryLanguage(uploadTitle: string): { language: string; tags: string[] } {
  const lower = uploadTitle.toLowerCase();
  for (const [pattern, language, tags] of DISCOVERY_ORIGIN_LANGUAGES) {
    if (pattern.test(lower)) return { language, tags };
  }
  return { language: "Hindi", tags: [] };
}

export type ParsedDiscoveryUpload = {
  title: string;
  year?: string;
  language: string;
  tags: string[];
};

/**
 * Turns a YouTube full-movie upload title into a clean candidate film title:
 *   "Main Ladega (2024) Full Movie HD | Official Hindi Movie | ..." -> Main Ladega
 *   "BAGHEERA Full Movie | New South Indian ... 2026"             -> Bagheera
 */
export function parseDiscoveryUploadTitle(
  uploadTitle: string,
  nowYear = new Date().getUTCFullYear(),
): ParsedDiscoveryUpload | null {
  const raw = String(uploadTitle ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return null;
  if (!FULL_MOVIE_MARKER.test(raw)) return null;
  if (MOVIE_NEGATIVE_TITLE.test(raw)) return null;
  const segments = raw.split("|").map((segment) => segment.trim());
  const markerIndex = segments.findIndex((segment) => FULL_MOVIE_MARKER.test(segment));
  if (markerIndex < 0) return null;
  const markerSegment = segments[markerIndex];
  const markerMatch = markerSegment.match(FULL_MOVIE_MARKER);
  const markerPos = markerMatch && markerMatch.index !== undefined ? markerMatch.index : 0;
  let titleText = markerSegment.slice(0, markerPos).replace(/[\s\-:–—,]+$/g, "").trim();
  if (normalizeTitleKey(titleText).length < 2) {
    const previous = markerIndex > 0 ? segments[markerIndex - 1] : "";
    titleText = previous.replace(FULL_MOVIE_MARKER, "").replace(/[\s\-:–—,]+$/g, "").trim();
  }
  if (normalizeTitleKey(titleText).length < 2) return null;
  // "Chandrawal Haryanvi Full Movie" / "The Wandering Earth Chinese Full Movie"
  // -> drop trailing language labels from the title, but keep real titles like
  // "Hindi Medium" or "The English Patient".
  titleText = titleText
    .replace(
      /^(.+?)\s+(?:(?:hindi|haryanvi|tamil|telugu|malayalam|kannada|punjabi|bhojpuri|korean|chinese|mandarin|cantonese|japanese|anime|english|thai|turkish|spanish|russian|french|german|indonesian|bengali|marathi|gujarati|odia|assamese|rajasthani|dubbed|hd|4k)(?:\s+|$))+$/i,
      "$1",
    )
    .trim();
  // Remove trailing year + quality tokens from the title segment.
  const turnYear = titleText.match(/\b(19[0-5]\d|19[6-9]\d|20[0-3]\d)\b/);
  titleText = titleText
    .replace(/\s*\(\s*(?:19|20)\d{2}\s*\)\s*/g, " ")
    .replace(/\b(?:full\s*hd|full|hd|4k|1080p|720p|480p)\b/gi, " ")
    .replace(/\s*[-:–—,]+\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  titleText = titleCaseWords(titleText);
  const validation = validateCandidateTitle(titleText);
  if (!validation.ok) return null;
  const clean = validation.title;
  if (clean.length > 70 || clean.split(/\s+/).length > 8) return null;
  if (DISCOVERY_GENERIC_TITLES.has(clean.toLowerCase())) return null;
  if (/\b(full|hd|4k|movie|film|trailer|teaser|hindi|dubbed|south|new|latest|superhit|blockbuster)\b/i.test(clean)) {
    // Titles that still carry pure upload descriptors are not film names.
    const meaningful = clean
      .toLowerCase()
      .split(/\s+/)
      .filter(
        (word) =>
          !/^(full|hd|4k|movie|movies|film|films|hindi|dubbed|south|indian|new|latest|superhit|blockbuster|watch|online)$/.test(
            word,
          ),
      );
    if (meaningful.length === 0) return null;
  }
  const fullTitleYear =
    turnYear?.[1] ??
    extractYear(markerSegment) ??
    extractYear(segments.slice(0, markerIndex + 1).join(" ")) ??
    undefined;
  let year = fullTitleYear;
  if (year) {
    const numeric = Number(year);
    if (!Number.isFinite(numeric) || numeric < 1930 || numeric > nowYear + 2) year = undefined;
  }
  const inferred = inferDiscoveryLanguage(raw);
  return {
    title: clean,
    ...(year ? { year } : {}),
    language: inferred.language,
    tags: inferred.tags,
  };
}

/* -------------------------------------------------------------------------- */
/* Poster quality assessment                                                  */
/* -------------------------------------------------------------------------- */

export const POSTER_TARGET_RATIO = 9 / 16;
export const POSTER_RATIO_TOLERANCE = 0.045;

export function isVerticalNineSixteen(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
  if (width < 180 || height < 320 || height <= width) return false;
  return Math.abs(width / height - POSTER_TARGET_RATIO) <= POSTER_RATIO_TOLERANCE;
}

export type PosterAssessment = {
  score: number;
  isVertical: boolean;
  canKeepDirectly: boolean;
  usableAsReference: boolean;
  /**
   * A sharp official portrait poster (2:3 / 3:4, never YouTube) that can be
   * kept temporarily when 9:16 generation is unavailable. The card crops it
   * with `object-cover` and a later prepare run upgrades it to a 9:16 render.
   */
  canFallbackToPortrait: boolean;
  reasons: string[];
};

/**
 * Deterministic quality assessment of a poster/thumbnail reference.
 * Drives the hybrid decision: a sharp 9:16 source can be kept (after optional
 * vision review), while a 16:9 thumbnail or low-res 9:16 needs Qwen outpaint.
 */
export function evaluatePosterSource(input: {
  source: string;
  width: number;
  height: number;
  bytes: number;
}): PosterAssessment {
  const { source, width, height, bytes } = input;
  const reasons: string[] = [];
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {
      score: 0,
      isVertical: false,
      canKeepDirectly: false,
      usableAsReference: false,
      canFallbackToPortrait: false,
      reasons: ["image dimensions unavailable"],
    };
  }
  const vertical = isVerticalNineSixteen(width, height);
  const ratio = width / height;
  const isTwoThree = !vertical && Math.abs(ratio - 2 / 3) <= 0.07;
  const isLandscape = width > height;
  const minSide = Math.min(width, height);
  let score = 0;

  let resolutionPoints = 0;
  if (minSide >= 700) resolutionPoints = 30;
  else if (minSide >= 500) resolutionPoints = 25;
  else if (minSide >= 400) resolutionPoints = 18;
  else if (minSide >= 300) resolutionPoints = 12;
  else if (minSide >= 220) resolutionPoints = 6;
  else reasons.push(`low resolution ${width}x${height}`);
  score += resolutionPoints;

  let sizePoints = 0;
  if (bytes >= 60000) sizePoints = 20;
  else if (bytes >= 30000) sizePoints = 15;
  else if (bytes >= 15000) sizePoints = 10;
  else if (bytes >= 8000) sizePoints = 5;
  else reasons.push(`tiny image file (${Math.round(bytes / 1024)} KB)`);
  score += sizePoints;

  if (vertical) score += 25;
  else if (isTwoThree) score += 22;
  else if (!isLandscape) score += 10;
  else {
    score += 5;
    reasons.push("landscape 16:9 still needs vertical generation");
  }

  const trustedSource =
    source === "tmdb" || source === "omdb" || source === "wikipedia" || source === "imdb"
      ? 10
      : source === "qwen" || source === "workers-ai"
        ? 8
        : 0;
  score += trustedSource;
  score = Math.max(0, Math.min(100, Math.round(score)));

  // YouTube thumbnails/backdrops are never posters: they are 16:9 video
  // stills, often soft, and must not be kept directly or used as the
  // reference for a generated poster. Only official/web poster artwork is
  // allowed to become a poster (directly when it is a sharp 9:16 source, or
  // as the reference for a 9:16 generation).
  const isYoutube = source === "youtube";
  const trustedPosterSource =
    source === "tmdb" || source === "omdb" || source === "wikipedia" || source === "imdb";
  const canKeepDirectly =
    vertical &&
    !isYoutube &&
    width >= 450 &&
    height >= 760 &&
    bytes >= 18000 &&
    score >= 65;
  if (vertical && !canKeepDirectly) reasons.push(`vertical source quality too low (score ${score})`);
  if (isYoutube) reasons.push("YouTube thumbnail/backdrop is not a poster");
  // Official Wikipedia/TMDB/OMDb/IMDb poster files are often small non-free
  // thumbnails (~250x375); they are still the best portrait reference for a
  // 9:16 outpaint, so trusted sources may use a slightly smaller floor.
  // Landscape references must be high-resolution, otherwise the outpaint
  // turns soft.
  const usableAsReference =
    !isYoutube &&
    bytes >= 8000 &&
    score >= 30 &&
    (!isLandscape || width >= 1000) &&
    ((width >= 300 && height >= 300) ||
      (trustedPosterSource && width >= 220 && height >= 300));

  // Official portrait artwork (typically 2:3) is a safe last-resort poster
  // when every image-generation provider is down or out of quota. YouTube
  // thumbnails stay excluded, and the bar is high enough (sharp pixels, real
  // file size, trusted film-record source) that the cropped card still looks
  // deliberate instead of blurry.
  const canFallbackToPortrait =
    trustedPosterSource &&
    !vertical &&
    !isLandscape &&
    height > width &&
    width >= 360 &&
    height >= 540 &&
    bytes >= 15000 &&
    ratio >= 0.52 &&
    ratio <= 0.82 &&
    score >= 60;

  return {
    score,
    isVertical: vertical,
    canKeepDirectly,
    usableAsReference,
    canFallbackToPortrait,
    reasons,
  };
}

export type ImdbSuggestionPoster = {
  id: string;
  url: string;
};

/**
 * Picks the official IMDb poster for the exact film from the public IMDb
 * suggestion payload. Title and year must both match so a similarly named
 * remake or an unrelated film can never donate its poster.
 */
export function pickImdbSuggestionPoster(
  data: unknown,
  input: { title: string; year?: string | number },
): ImdbSuggestionPoster | null {
  const entries = (data as { d?: unknown } | null)?.d;
  if (!Array.isArray(entries)) return null;
  const wantedTitle = normalizeTitleKey(input.title);
  const wantedYear = String(input.year ?? "").trim();
  if (!wantedTitle) return null;
  for (const raw of entries) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as {
      id?: unknown;
      l?: unknown;
      y?: unknown;
      qid?: unknown;
      i?: { imageUrl?: unknown } | null;
    };
    const qid = typeof entry.qid === "string" ? entry.qid : "";
    if (qid !== "movie" && qid !== "tvMovie") continue;
    if (typeof entry.l !== "string" || normalizeTitleKey(entry.l) !== wantedTitle) continue;
    if (wantedYear && String(entry.y ?? "") !== wantedYear) continue;
    const id = typeof entry.id === "string" ? entry.id : "";
    const url = typeof entry.i?.imageUrl === "string" ? entry.i.imageUrl : "";
    if (!/^tt\d+$/.test(id) || !/^https:\/\/m\.media-amazon\.com\//i.test(url)) continue;
    return { id, url };
  }
  return null;
}

export type PosterVisionVerdict = {
  ok: boolean;
  verdict: "keep" | "regenerate";
  score: number;
  reason: string;
};

export function decidePosterAction(input: {
  assessment: PosterAssessment;
  vision?: PosterVisionVerdict | null;
}): "keep" | "generate" | "skip" {
  const { assessment, vision } = input;
  if (assessment.canKeepDirectly) {
    if (vision?.ok && (vision.verdict === "regenerate" || vision.score < 55)) {
      return assessment.usableAsReference ? "generate" : "skip";
    }
    return "keep";
  }
  if (assessment.usableAsReference) return "generate";
  return "skip";
}

export function evaluateGeneratedPoster(input: {
  width: number;
  height: number;
  bytes: number;
}): { ok: boolean; reason?: string } {
  if (!isVerticalNineSixteen(input.width, input.height)) {
    return { ok: false, reason: `output ${input.width}x${input.height} is not 9:16 vertical` };
  }
  if (input.width < 360 || input.height < 640) {
    return { ok: false, reason: `output ${input.width}x${input.height} is too small` };
  }
  if (input.bytes < 15000) {
    return { ok: false, reason: `output file is too small (${Math.round(input.bytes / 1024)} KB)` };
  }
  return { ok: true };
}
