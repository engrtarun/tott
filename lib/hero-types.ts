export type HeroReleaseStage = "upcoming" | "theatrical" | "ott" | "catalog";

export type TrailerConfig = {
  youtubeId: string;
  title?: string;
  channel?: string;
  /** Human label such as "2w ago"; kept for backwards compatibility. */
  published?: string;
  /** ISO timestamp from YouTube, used for the old-trailer guard. */
  publishedAt?: string;
  durationSeconds?: number;
  verified?: boolean;
  verifiedAt?: string;
  score?: number;
  source?: "seed" | "ai" | "search";
  /** Search query used when the AI has no candidate. */
  query?: string;
  /** Every phrase must appear in the candidate title. */
  match?: string[];
  /** Official YouTube channels allowed for this title. */
  channels?: string[];
  prefer?: string[];
  exclude?: string[];
  /** English-origin titles must have a Hindi trailer. */
  requireHindi?: boolean;
  /** Content origin, e.g. "Korean", "Japanese anime", "Chinese". Used in the AI prompt. */
  origin?: string;
  /** Teasers are rejected unless this is explicitly true. */
  allowTeaser?: boolean;
  /** Reject anything published before this ISO date. */
  minPublishedAt?: string;
  /** YouTube Data API statistics for hype ranking (view/like counts). */
  viewCount?: number;
  likeCount?: number;
  commentCount?: number;
  statsFetchedAt?: string;
};

export type HeroItem = {
  id: string;
  title: string;
  badge: string;
  genre: string;
  description: string;
  certification: string;
  year?: number | string;
  director?: string;
  stars?: string;
  synopsis?: string;
  tags?: string[];
  /**
   * Artwork for the slide. YouTube's hqdefault is only 480x360, so a generated
   * backdrop takes over when one exists.
   */
  poster?: string;
  /** Pinned slides are never replaced automatically. */
  pin?: boolean;
  /** Release awareness (ISO date + kind); drives upcoming/theatrical/OTT stage. */
  releaseDate?: string;
  releaseType?: "theatrical" | "ott" | "series";
  stage?: HeroReleaseStage;
  /** Auto-expiry timestamp (computed from stage/release when omitted). */
  expiresAt?: string;
  discoveredAt?: string;
  source?: "seed" | "ai" | "search" | "discovery" | "upcoming";
  /** Optional audience telemetry score (0-100); fallback is audience-fit derived. */
  audienceScore?: number;
  viewCount?: number;
  likeCount?: number;
  /** Latest keep/remove explanation written by the slate planner. */
  slateReason?: string;
  trailer: TrailerConfig;
};

export type HeroDocument = {
  updatedAt: string;
  source?: string;
  items: HeroItem[];
};

export type RunAction =
  | "kept"
  | "replaced"
  | "pinned"
  | "skipped"
  | "error"
  | "unlisted"
  | "restored"
  | "suspect"
  | "added"
  | "removed";

export type RejectedCandidate = {
  videoId: string;
  title?: string;
  channel?: string;
  reason: string;
};

/** What the AI (or search fallback) offered for one slide before the guard judged it. */
export type ProposedCandidate = {
  videoId: string;
  confidence: number;
  reason: string;
  source: "ai" | "search";
};

export type HeroRunItem = {
  id: string;
  title: string;
  action: RunAction;
  from?: string;
  to?: string;
  currentScore?: number;
  candidateScore?: number;
  reason: string;
  rejected: RejectedCandidate[];
  /** Candidates examined for this slide — the actual work the provider did. */
  proposed?: ProposedCandidate[];
  /** Slate ranking / keep-remove reasons. */
  stage?: HeroReleaseStage;
  score?: number;
  audienceScore?: number;
  hypeScore?: number;
  keepReasons?: string[];
  removeReasons?: string[];
};

export type HeroRun = {
  id: string;
  startedAt: string;
  finishedAt: string;
  trigger: string;
  provider: string;
  model?: string;
  /** What this run touched; older records are hero refreshes. */
  kind?: "hero" | "dead-link" | "movie-audit";
  /** Human scope label for the 5W1H "where" row. */
  scope?: string;
  status: "ok" | "partial" | "error" | "locked";
  summary: {
    total: number;
    kept: number;
    replaced: number;
    pinned: number;
    errors: number;
    added?: number;
    removed?: number;
  };
  providerError?: string;
  /** Hero backdrops generated during this run, when a bridge was configured. */
  artwork?: { generated: number };
  /** Daily discovery step outcome (search query + accepted/skipped counts). */
  discovery?: {
    query?: string;
    found: number;
    added: number;
    skipped: number;
    reason?: string;
  };
  items: HeroRunItem[];
};

export function normalizeHeroItem(value: unknown): HeroItem | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<HeroItem>;
  if (!item.id || !item.title || !item.trailer?.youtubeId) return null;
  if (!/^[\w-]{11}$/.test(item.trailer.youtubeId)) return null;
  return item as HeroItem;
}

export function normalizeHeroItems(values: unknown): HeroItem[] {
  if (!Array.isArray(values)) return [];
  return values
    .map((value) => normalizeHeroItem(value))
    .filter((value): value is HeroItem => value !== null);
}
