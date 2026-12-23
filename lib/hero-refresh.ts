import { proposeTrailers, type AiCandidate } from "./ai-providers";
import { storeHeroArtwork } from "./artwork-store";
import { artworkPrompt, generateImage, imageGenAvailable } from "./image-gen";
import {
  acquireLock,
  getHeroState,
  recordRun,
  releaseLock,
  saveHeroItems,
  storageKind,
} from "./hero-store";
import type { HeroItem, HeroRun, HeroRunItem, RejectedCandidate } from "./hero-types";
import { resolveProviders } from "./settings-store";
import {
  channelRank,
  pickSearchCandidates,
  shouldReplace,
  verifyCandidate,
  type Verification,
  type VideoMeta,
} from "./trailer-verifier";
import { checkEmbeddable, fetchVideoMeta, fetchVideoMetas, usesYouTubeApi } from "./youtube-meta";
import { searchQueryFor, searchYouTube } from "./youtube-search";
import { heroSearchTurn } from "./hero-search-plan";
import { heroArtworkTargets } from "./hero-artwork-plan";
import {
  HERO_DISCOVERY_CHANNELS,
  buildDiscoveredHeroItem,
  heroDiscoveryQueries,
  planHeroSlate,
} from "./hero-slate";

const CURRENT_TRUST_MS = 3 * 24 * 60 * 60 * 1000;
const METADATA_BUDGET = 48;
const EMBED_BUDGET = 8;
// 18 slides share one invocation's 50-subrequest budget (GitHub storage
// writes, the AI proposal call and artwork backfill all count too). Each
// search costs 2 subrequests (search.list + candidate videos.list), so cap
// searches and rotate which slides are eligible over 48h cycles.
const SEARCH_BUDGET = 8;
// Without YOUTUBE_API_KEY every metadata check costs up to 4 subrequests
// (InnerTube web/mweb + two watch-page attempts), and Cloudflare IPs get429'd
// after a handful. Keep that path's budgets small enough that a full run stays
// under the Workers 50-subrequest limit - the guard then safe-keeps whatever
// it could not re-check instead of crashing the invocation with a500.
const SCRAPE_METADATA_BUDGET = 4;
const SCRAPE_EMBED_BUDGET = 2;
const SCRAPE_SEARCH_BUDGET = 2;
const MAX_CANDIDATES = 2;
const SCORE_THRESHOLD = 90;
const REPLACE_MARGIN = 10;

type Candidate = {
  videoId: string;
  confidence: number;
  reason: string;
  source: "ai" | "search";
};

type CheckedCandidate = {
  meta: VideoMeta;
  verification: Verification;
  candidate: Candidate;
};

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `run-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function relativePublished(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const days = Math.max(0, Math.floor((Date.now() - date.getTime()) / 86_400_000));
  if (days === 0) return "today";
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function sameTrailer(a: HeroItem["trailer"], b: HeroItem["trailer"]): boolean {
  return (
    a.youtubeId === b.youtubeId &&
    a.title === b.title &&
    a.channel === b.channel &&
    a.durationSeconds === b.durationSeconds &&
    a.publishedAt === b.publishedAt &&
    a.verifiedAt === b.verifiedAt &&
    a.score === b.score &&
    a.viewCount === b.viewCount &&
    a.likeCount === b.likeCount
  );
}

function statsFields(meta: VideoMeta, now: string) {
  const hasStats =
    typeof meta.viewCount === "number" ||
    typeof meta.likeCount === "number" ||
    typeof meta.commentCount === "number";
  return {
    ...(typeof meta.viewCount === "number" ? { viewCount: meta.viewCount } : {}),
    ...(typeof meta.likeCount === "number" ? { likeCount: meta.likeCount } : {}),
    ...(typeof meta.commentCount === "number" ? { commentCount: meta.commentCount } : {}),
    ...(hasStats ? { statsFetchedAt: now } : {}),
  };
}

function updateFromMeta(item: HeroItem, meta: VideoMeta, verification: Verification, now: string) {
  item.trailer = {
    ...item.trailer,
    title: meta.title,
    channel: meta.channel,
    published: relativePublished(meta.publishedAt),
    publishedAt: meta.publishedAt,
    durationSeconds: meta.durationSeconds,
    verified: true,
    verifiedAt: now,
    score: verification.score,
    source: item.trailer.source ?? "seed",
    ...statsFields(meta, now),
  };
}

function replaceTrailer(
  item: HeroItem,
  checked: CheckedCandidate,
  now: string,
): HeroItem["trailer"] {
  return {
    ...item.trailer,
    youtubeId: checked.meta.videoId,
    title: checked.meta.title,
    channel: checked.meta.channel,
    published: relativePublished(checked.meta.publishedAt),
    publishedAt: checked.meta.publishedAt,
    durationSeconds: checked.meta.durationSeconds,
    verified: true,
    verifiedAt: now,
    score: checked.verification.score,
    source: checked.candidate.source,
    ...statsFields(checked.meta, now),
  };
}

function emptySummary(total: number): HeroRun["summary"] {
  return { total, kept: 0, replaced: 0, pinned: 0, errors: 0, added: 0, removed: 0 };
}

/**
 * Artwork backfill. YouTube only serves a 480x360 thumbnail for most trailers,
 * which looks soft behind a full-screen hero. When a bridge is configured,
 * generate a proper backdrop for a few slides per run and commit the bytes to
 * the repo so the poster survives the generator's temporary CDN links. Failures
 * are non-fatal: the slide keeps the YouTube thumbnail.
 */
async function ensureHeroArtwork(items: HeroItem[]): Promise<number> {
  if (!(await imageGenAvailable())) return 0;
  const configured = Number(process.env.QWEN_ARTWORK_LIMIT ?? "1");
  const targets = heroArtworkTargets(items, configured);
  let generated = 0;
  for (const item of targets) {
    try {
      const image = await generateImage({
        prompt: artworkPrompt(item),
        aspectRatio: "16:9",
      });
      item.poster = await storeHeroArtwork(item.id, image);
      generated += 1;
    } catch (error) {
      console.warn(
        `Artwork for "${item.title}" could not be generated: ${(error as Error).message}`,
      );
    }
  }
  return generated;
}

/** Cap the per-slide proposal log so a run record stays small. */
function proposeLog(candidates: Candidate[]): HeroRunItem["proposed"] {
  const list = candidates.slice(0, 4).map((candidate) => ({
    videoId: candidate.videoId,
    confidence: candidate.confidence,
    reason: candidate.reason.slice(0, 300),
    source: candidate.source,
  }));
  return list.length > 0 ? list : undefined;
}

export type RefreshOptions = {
  trigger?: string;
  dryRun?: boolean;
};

export async function runHeroRefresh(options: RefreshOptions = {}): Promise<HeroRun> {
  const trigger = options.trigger ?? "manual";
  const dryRun = options.dryRun === true;
  const storage = storageKind();
  if (storage === "unavailable") {
    throw new Error(
      "No writable storage. Hero automation needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO to publish updates.",
    );
  }

  const owner = newId();
  const startedAt = new Date().toISOString();
  const locked = await acquireLock(owner);
  if (!locked) {
    return {
      id: owner,
      startedAt,
      finishedAt: new Date().toISOString(),
      trigger,
      provider: "none",
      status: "locked",
      summary: emptySummary(0),
      items: [],
    };
  }

  try {
    const state = await getHeroState();
    let items: HeroItem[] = structuredClone(state.items);
    const chain = await resolveProviders();
    let provider = "search";
    let model: string | undefined;
    let providerError: string | undefined;

    let proposal = new Map<string, AiCandidate[]>();
    const failures: string[] = [];
    for (const candidate of chain) {
      const ai = await proposeTrailers(candidate, items);
      provider = ai.provider;
      model = ai.model;
      if (ai.ok) {
        proposal = ai.candidates;
        failures.length = 0;
        break;
      }
      failures.push(
        `${ai.provider}${ai.model ? ` (${ai.model})` : ""}: ${ai.error ?? "failed"}`,
      );
    }
    if (failures.length > 0) providerError = failures.join(" | ");

    // With YOUTUBE_API_KEY every lookup goes through the official API, so the
    // run prefatches all current trailers and AI candidates in one batched
    // videos.list call. That keeps the whole refresh well under the Workers
    //50-subrequest limit and off the watch-page scraper that Cloudflare IPs
    // get429'd on. Without a key nothing is prefetched and the old per-id
    // budgeted path runs unchanged (local dev).
    const apiMode = usesYouTubeApi();
    const metaCache = new Map<string, VideoMeta>();
    // Once a batched videos.list call fails (quota exhausted, network blip),
    // stop calling the YouTube API for the rest of the run: per-id retries
    // would burn the subrequest budget one failure at a time. Slides then
    // safe-keep exactly as if they were unverifiable.
    let youtubeApiDown = false;
    const fillCache = async (ids: string[]) => {
      if (!apiMode || youtubeApiDown) return;
      const missing = ids.filter(
        (id) => /^[\w-]{11}$/.test(id) && !metaCache.has(id),
      );
      if (missing.length === 0) return;
      try {
        // Strict API-only batch: never let a failed videos.list fall into
        // fetchVideoMetas' per-video InnerTube/watch-page fallback. With 18
        // slides that loop burns the entire Workers 50-subrequest budget in
        // seconds. On failure every slide safe-keeps instead.
        const metas = await fetchVideoMetas(missing, { fallback: false });
        for (const [id, meta] of metas) metaCache.set(id, meta);
      } catch {
        youtubeApiDown = true;
      }
    };

    if (apiMode) {
      const prefetchIds: string[] = [];
      for (const item of items) {
        if (item.pin) continue;
        const verifiedAt = item.trailer.verifiedAt ? Date.parse(item.trailer.verifiedAt) : NaN;
        const currentFresh =
          item.trailer.verified === true &&
          Number.isFinite(verifiedAt) &&
          Date.now() - verifiedAt < CURRENT_TRUST_MS &&
          typeof item.trailer.score === "number";
        if (!currentFresh) prefetchIds.push(item.trailer.youtubeId);
      }
      for (const candidates of proposal.values()) {
        for (const candidate of candidates) prefetchIds.push(candidate.videoId);
      }
      await fillCache(prefetchIds);
    }

    const itemResults: HeroRunItem[] = [];
    const summary = emptySummary(items.length);
    let metadataBudget = apiMode ? METADATA_BUDGET : SCRAPE_METADATA_BUDGET;
    let embedBudget = apiMode ? EMBED_BUDGET : SCRAPE_EMBED_BUDGET;
    let searchBudget = apiMode ? SEARCH_BUDGET : SCRAPE_SEARCH_BUDGET;
    const searchEligible = new Set(
      heroSearchTurn({
        ids: items.filter((item) => !item.pin).map((item) => item.id),
        cycle: Math.floor(Date.now() / (48 * 60 * 60 * 1000)),
        budget: searchBudget,
      }),
    );
    let changed = false;

    for (const item of items) {
      const now = new Date().toISOString();
      const rejected: RejectedCandidate[] = [];

      if (item.pin) {
        summary.pinned += 1;
        itemResults.push({
          id: item.id,
          title: item.title,
          action: "pinned",
          from: item.trailer.youtubeId,
          reason: "Pinned slide — never replaced automatically",
          rejected: [],
        });
        continue;
      }

      const before = { ...item.trailer };
      let sawCurrentCandidate = false;
      let currentValid = true;
      let currentScore = item.trailer.score ?? SCORE_THRESHOLD;
      let currentMeta: VideoMeta | null = null;
      let currentReason = "Current trailer is still valid";
      let currentWasChecked = false;

      const verifiedAt = item.trailer.verifiedAt ? Date.parse(item.trailer.verifiedAt) : NaN;
      const currentFresh =
        item.trailer.verified === true &&
        Number.isFinite(verifiedAt) &&
        Date.now() - verifiedAt < CURRENT_TRUST_MS &&
        typeof item.trailer.score === "number";

      if (currentFresh) {
        currentValid = true;
        currentScore = item.trailer.score ?? SCORE_THRESHOLD;
      } else if (apiMode && youtubeApiDown) {
        currentReason = "Current trailer could not be re-checked (YouTube API unavailable); kept";
      } else if (metadataBudget > 0 || metaCache.has(item.trailer.youtubeId)) {
        try {
          const cached = metaCache.get(item.trailer.youtubeId);
          if (cached) {
            currentMeta = cached;
          } else {
            metadataBudget -= 1;
            currentMeta = await fetchVideoMeta(item.trailer.youtubeId);
          }
          currentWasChecked = true;
          const verification = verifyCandidate(item, currentMeta, {
            now: new Date(),
            confidence: 0,
          });
          currentValid = verification.accepted;
          currentScore = verification.score;
          if (currentValid) {
            updateFromMeta(item, currentMeta, verification, now);
          } else {
            currentReason = `Current trailer failed the guard: ${verification.failures.join("; ")}`;
          }
        } catch (error) {
          // A blocked scrape must not be mistaken for a bad trailer. Keep the
          // current slide and try again next run.
          currentReason = `Current trailer could not be re-checked (${(error as Error).message}); kept`;
        }
      } else {
        currentReason = "Current trailer kept (verification budget exhausted)";
      }

      const aiCandidates: Candidate[] = (proposal.get(item.id) ?? [])
        .slice(0, MAX_CANDIDATES)
        .map((candidate) => ({
          videoId: candidate.videoId,
          confidence: candidate.confidence,
          reason: candidate.reason,
          source: "ai",
        }));

      let candidates = aiCandidates;
      let usedSearch = false;
      if (
        candidates.length === 0 &&
        searchBudget > 1 &&
        (searchEligible.has(item.id) || !currentValid) &&
        metadataBudget > 4 &&
        !(apiMode && youtubeApiDown)
      ) {
        searchBudget -= 1;
        usedSearch = true;
        try {
          const found = await searchYouTube(searchQueryFor(item), 12);
          candidates = pickSearchCandidates(item, found).map((video) => ({
            videoId: video.videoId,
            confidence: 0.3,
            reason: `YouTube search: ${video.channel || "unknown channel"}`,
            source: "search",
          }));
          await fillCache(candidates.map((candidate) => candidate.videoId));
        } catch (error) {
          rejected.push({
            videoId: "",
            reason: `YouTube search failed: ${(error as Error).message}`,
          });
        }
      } else if (candidates.length === 0) {
        rejected.push({
          videoId: "",
          reason: providerError
            ? `AI failed (${providerError}) and search fallback was skipped`
            : "No AI candidates and search fallback was skipped",
        });
      }

      const checked: CheckedCandidate[] = [];
      const seen = new Set<string>();

      // API mode: verify this slide's candidates in one batched call.
      await fillCache(candidates.map((candidate) => candidate.videoId));

      const examine = async (candidate: Candidate) => {
        if (seen.has(candidate.videoId)) return;
        seen.add(candidate.videoId);
        if (candidate.videoId === item.trailer.youtubeId) {
          sawCurrentCandidate = true;
          if (currentMeta) {
            const verification = verifyCandidate(item, currentMeta, {
              now: new Date(),
              confidence: candidate.confidence,
            });
            if (verification.accepted) {
              checked.push({ meta: currentMeta, verification, candidate });
            }
          }
          return;
        }
        const cached = metaCache.get(candidate.videoId);
        if (!cached && apiMode && youtubeApiDown) {
          rejected.push({
            videoId: candidate.videoId,
            reason: "Skipped: YouTube API unavailable this run",
          });
          return;
        }
        if (!cached && metadataBudget <= 0) {
          rejected.push({
            videoId: candidate.videoId,
            reason: "Skipped: run budget exhausted",
          });
          return;
        }
        if (!cached) metadataBudget -= 1;
        try {
          const meta = cached ?? (await fetchVideoMeta(candidate.videoId));
          const verification = verifyCandidate(item, meta, {
            now: new Date(),
            confidence: candidate.confidence,
          });
          if (!verification.accepted) {
            rejected.push({
              videoId: candidate.videoId,
              title: meta.title,
              channel: meta.channel,
              reason: verification.failures.join("; "),
            });
            return;
          }
          checked.push({ meta, verification, candidate });
        } catch (error) {
          rejected.push({
            videoId: candidate.videoId,
            reason: `Could not verify video: ${(error as Error).message}`,
          });
        }
      };

      for (const candidate of candidates) {
        await examine(candidate);
      }

      // If every AI proposal was wrong, try YouTube search once as a safety net.
      if (
        checked.length === 0 &&
        !usedSearch &&
        !sawCurrentCandidate &&
        searchBudget > 1 &&
        (searchEligible.has(item.id) || !currentValid) &&
        metadataBudget > 2 &&
        !(apiMode && youtubeApiDown)
      ) {
        searchBudget -= 1;
        try {
          const found = await searchYouTube(searchQueryFor(item), 12);
          const fallbackPicks = pickSearchCandidates(item, found).map((video) => ({
            videoId: video.videoId,
            confidence: 0.3,
            reason: `YouTube search fallback: ${video.channel || "unknown channel"}`,
            source: "search" as const,
          }));
          await fillCache(fallbackPicks.map((candidate) => candidate.videoId));
          for (const candidate of fallbackPicks) {
            await examine(candidate);
          }
        } catch (error) {
          rejected.push({
            videoId: "",
            reason: `YouTube search fallback failed: ${(error as Error).message}`,
          });
        }
      }

      checked.sort((a, b) => {
        if (b.verification.score !== a.verification.score) {
          return b.verification.score - a.verification.score;
        }
        return (
          new Date(b.meta.publishedAt).getTime() - new Date(a.meta.publishedAt).getTime()
        );
      });

      const best = checked[0];

      // API mode already knows the real embeddable flag from videos.list, and
      // the guard rejects embeddable:false candidates, so the oEmbed
      // confirmation request is only needed on the scrape path.
      if (best && best.meta.videoId !== item.trailer.youtubeId && !apiMode) {
        if (embedBudget > 0) {
          embedBudget -= 1;
          const embeddable = await checkEmbeddable(best.meta.videoId);
          if (embeddable === false) {
            rejected.push({
              videoId: best.meta.videoId,
              title: best.meta.title,
              channel: best.meta.channel,
              reason: "Embedding is disabled for this video",
            });
            checked.shift();
          }
        }
      }

      const winner = checked[0];
      if (
        winner &&
        winner.meta.videoId !== item.trailer.youtubeId &&
        shouldReplace(currentValid, currentScore, winner.verification.score, SCORE_THRESHOLD, REPLACE_MARGIN)
      ) {
        item.trailer = replaceTrailer(item, winner, now);
        changed = changed || !sameTrailer(before, item.trailer);
        summary.replaced += 1;
        itemResults.push({
          id: item.id,
          title: item.title,
          action: "replaced",
          from: before.youtubeId,
          to: winner.meta.videoId,
          currentScore,
          candidateScore: winner.verification.score,
          reason: `Replaced with a verified official trailer (${winner.verification.score} vs ${currentScore})`,
          rejected,
          proposed: proposeLog(candidates),
        });
        continue;
      }

      if (!currentValid && !winner) {
        summary.errors += 1;
        itemResults.push({
          id: item.id,
          title: item.title,
          action: "error",
          from: item.trailer.youtubeId,
          currentScore,
          reason: `${currentReason}. No safe replacement was found, so the old slide was kept.`,
          rejected,
          proposed: proposeLog(candidates),
        });
        continue;
      }

      const after = { ...item.trailer };
      changed = changed || !sameTrailer(before, after);
      summary.kept += 1;
      const winnerIsCurrent = winner?.meta.videoId === item.trailer.youtubeId;
      itemResults.push({
        id: item.id,
        title: item.title,
        action: "kept",
        from: item.trailer.youtubeId,
        currentScore,
        candidateScore: winnerIsCurrent ? undefined : winner?.verification.score,
        reason: winner
          ? winnerIsCurrent
            ? currentWasChecked
              ? `${currentReason}. Re-verified; no better candidate found.`
              : `${currentReason}. The current trailer is still the best match.`
            : currentWasChecked
              ? `${currentReason}. Best candidate scored ${winner.verification.score}, not enough to replace ${currentScore}.`
              : `${currentReason}. Best candidate scored ${winner.verification.score}.`
          : currentReason,
        rejected,
        proposed: proposeLog(candidates),
      });
    }

    // Daily auto-discovery + slate rotation/expiry/ranking.
    //
    // One rotating YouTube query finds fresh official trailers on approved
    // channels; every candidate is checked by the same deterministic guard as
    // AI proposals before it can enter the lineup. The pure slate planner then
    // expires stale slides, adds winners, rotates the weakest slide when the
    // cap is hit, ranks by audience fit + YouTube hype and records explicit
    // keep/remove reasons for the run log.
    const discoveryNotes: string[] = [];
    const discovered: HeroItem[] = [];
    let discovery: HeroRun["discovery"];
    const discoveryNow = Date.now();
    const discoveryQuery = heroDiscoveryQueries({ now: discoveryNow, count: 1 })[0];
    if (discoveryQuery && searchBudget > 0 && !(apiMode && youtubeApiDown)) {
      searchBudget -= 1;
      try {
        const found = await searchYouTube(discoveryQuery, 10);
        const approved = found.filter(
          (video) =>
            /^[\w-]{11}$/.test(video.videoId) &&
            channelRank(video.channel, HERO_DISCOVERY_CHANNELS) >= 0 &&
            !/live/i.test(video.length),
        );
        const shortlist = approved.slice(0, 4);
        await fillCache(shortlist.map((video) => video.videoId));
        let skipped = 0;
        for (const video of shortlist) {
          if (discovered.length >= 2) break;
          if (apiMode && youtubeApiDown) break;
          const provisional = buildDiscoveredHeroItem({
            meta: {
              videoId: video.videoId,
              title: video.title,
              channel: video.channel,
              publishedAt: video.published || "",
              durationSeconds: 0,
            },
            now: discoveryNow,
            query: discoveryQuery,
            channels: HERO_DISCOVERY_CHANNELS,
          });
          if (!provisional) {
            skipped += 1;
            discoveryNotes.push(`${video.videoId}: could not derive a title`);
            continue;
          }
          if (
            items.some(
              (item) =>
                item.id === provisional.id ||
                item.trailer.youtubeId === video.videoId ||
                item.title.toUpperCase() === provisional.title,
            ) ||
            discovered.some(
              (item) =>
                item.id === provisional.id ||
                item.trailer.youtubeId === video.videoId ||
                item.title === provisional.title,
            )
          ) {
            skipped += 1;
            continue;
          }
          let meta = metaCache.get(video.videoId) ?? null;
          if (!meta) {
            if (metadataBudget <= 0) {
              skipped += 1;
              discoveryNotes.push(`${video.videoId}: metadata budget exhausted`);
              continue;
            }
            metadataBudget -= 1;
            try {
              meta = await fetchVideoMeta(video.videoId);
              if (apiMode) metaCache.set(video.videoId, meta);
            } catch (error) {
              skipped += 1;
              discoveryNotes.push(`${video.videoId}: ${(error as Error).message}`);
              continue;
            }
          }
          const verification = verifyCandidate(provisional, meta, {
            now: new Date(discoveryNow),
            confidence: 0.6,
            source: "search",
          });
          if (!verification.accepted) {
            skipped += 1;
            discoveryNotes.push(
              `${video.videoId}: ${verification.failures.slice(0, 2).join("; ")}`,
            );
            continue;
          }
          const candidate = buildDiscoveredHeroItem({
            meta: {
              videoId: meta.videoId,
              title: meta.title,
              channel: meta.channel,
              publishedAt: meta.publishedAt,
              durationSeconds: meta.durationSeconds,
              ...(typeof meta.viewCount === "number" ? { viewCount: meta.viewCount } : {}),
              ...(typeof meta.likeCount === "number" ? { likeCount: meta.likeCount } : {}),
              ...(typeof meta.commentCount === "number" ? { commentCount: meta.commentCount } : {}),
            },
            now: discoveryNow,
            query: discoveryQuery,
            verificationScore: verification.score,
            source: "search",
            channels: HERO_DISCOVERY_CHANNELS,
          });
          if (!candidate) {
            skipped += 1;
            continue;
          }
          if (
            items.some(
              (item) =>
                item.id === candidate.id ||
                item.trailer.youtubeId === candidate.trailer.youtubeId ||
                item.title.toUpperCase() === candidate.title,
            ) ||
            discovered.some(
              (item) =>
                item.id === candidate.id ||
                item.trailer.youtubeId === candidate.trailer.youtubeId ||
                item.title === candidate.title,
            )
          ) {
            skipped += 1;
            continue;
          }
          discovered.push(candidate);
        }
        discovery = {
          query: discoveryQuery,
          found: found.length,
          added: 0,
          skipped,
          ...(discoveryNotes.length > 0
            ? { reason: discoveryNotes.join(" | ").slice(0, 400) }
            : {}),
        };
      } catch (error) {
        discovery = {
          query: discoveryQuery,
          found: 0,
          added: 0,
          skipped: 0,
          reason: `Discovery search failed: ${(error as Error).message}`.slice(0, 400),
        };
      }
    } else if (discoveryQuery && apiMode && youtubeApiDown) {
      discovery = {
        query: discoveryQuery,
        found: 0,
        added: 0,
        skipped: 0,
        reason: "YouTube API unavailable this run; discovery deferred",
      };
    }

    const plan = planHeroSlate({
      current: items,
      discovered,
      now: discoveryNow,
    });
    const decisionById = new Map(
      plan.decisions.map((decision) => [decision.id, decision] as const),
    );
    const addedDecisions = plan.decisions.filter(
      (decision) => decision.action === "added",
    );
    const skippedDecisions = plan.decisions.filter(
      (decision) => decision.action === "skipped",
    );
    for (const decision of addedDecisions) {
      const addedItem = plan.items.find((item) => item.id === decision.id);
      itemResults.push({
        id: decision.id,
        title: decision.title,
        action: "added",
        to: addedItem?.trailer.youtubeId,
        stage: decision.stage,
        score: decision.score,
        keepReasons: decision.keepReasons ?? decision.reasons,
        reason: `Added by daily auto-discovery: score ${decision.score} (${decision.stage}). ${(
          decision.keepReasons ?? decision.reasons
        )
          .slice(0, 2)
          .join("; ")}`,
        rejected: [],
        proposed: [],
      });
    }
    for (const decision of skippedDecisions) {
      const removeReasons = decision.removeReasons ?? decision.reasons;
      itemResults.push({
        id: decision.id,
        title: decision.title,
        action: "skipped",
        to: discovered.find((item) => item.id === decision.id)?.trailer.youtubeId,
        stage: decision.stage,
        score: decision.score,
        removeReasons,
        reason: `Not added by daily auto-discovery: ${removeReasons.join("; ")}`,
        rejected: [],
        proposed: [],
      });
    }
    for (const result of itemResults) {
      const decision = decisionById.get(result.id);
      if (!decision) continue;
      result.stage = decision.stage;
      result.score = decision.score;
      if (decision.action === "removed" && result.action !== "added") {
        result.action = "removed";
        result.removeReasons = decision.removeReasons ?? decision.reasons;
        result.keepReasons = decision.keepReasons;
        result.reason = `${result.reason}. Removed from lineup: ${(
          decision.removeReasons ?? decision.reasons
        ).join("; ")}`;
      } else if (result.action === "kept") {
        const keepReasons = decision.keepReasons ?? decision.reasons;
        result.keepReasons = keepReasons;
        result.reason = `${result.reason}. Slate: ${decision.stage} · score ${decision.score}${
          keepReasons[0] ? ` (${keepReasons[0]})` : ""
        }`;
      } else if (result.action === "pinned") {
        result.keepReasons = decision.keepReasons ?? decision.reasons;
      }
    }
    summary.kept = itemResults.filter((result) => result.action === "kept").length;
    summary.replaced = itemResults.filter((result) => result.action === "replaced").length;
    summary.pinned = itemResults.filter((result) => result.action === "pinned").length;
    summary.errors = itemResults.filter((result) => result.action === "error").length;
    summary.added = addedDecisions.length;
    summary.removed = itemResults.filter((result) => result.action === "removed").length;
    summary.total = plan.items.length;
    if (discovery) discovery.added = addedDecisions.length;
    items = plan.items;
    if (plan.changed) changed = true;

    let artworkGenerated = 0;
    if (!dryRun) {
      artworkGenerated = await ensureHeroArtwork(items);
      if (artworkGenerated > 0) changed = true;
    }

    if (changed && !dryRun) {
      await saveHeroItems(items, { source: `agent:${provider}` });
    }

    const finishedAt = new Date().toISOString();
    const run: HeroRun = {
      id: newId(),
      startedAt,
      finishedAt,
      trigger,
      provider,
      model,
      status:
        summary.errors === items.length && items.length > 0
          ? "error"
          : summary.errors > 0 || providerError
            ? "partial"
            : "ok",
      summary,
      providerError,
      ...(discovery ? { discovery } : {}),
      ...(artworkGenerated > 0 ? { artwork: { generated: artworkGenerated } } : {}),
      items: itemResults,
    };
    if (!dryRun) await recordRun(run);
    return run;
  } finally {
    await releaseLock(owner);
  }
}
