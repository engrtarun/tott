// YouTube InnerTube (web client) fallback.
//
// The official Data API needs a key and a tiny daily quota; scraping the HTML
// watch/search pages from Cloudflare Workers egress is blocked with HTTP 429 or
// a "Sign in to confirm you're not a bot" interstitial. The public InnerTube
// JSON endpoints the web player itself calls keep working from Workers for
// search and return video metadata even when playback is token-gated:
//   search → videoRenderer list with title/channel/length/published
//   player → videoDetails + microformat (title, channel, duration, description,
//            publish date, live flag)
//
// The player response from a Worker often reports `UNPLAYABLE — The page needs
// to be reloaded.` for perfectly public videos because playback tokens are
// absent. That neutral status is treated as metadata-only (playable) while
// embeddability is confirmed separately through oEmbed, and a real `ERROR`
// response still yields an unavailable meta the guard rejects.

import type { VideoMeta } from "./trailer-verifier";
import { decodeHtmlEntities } from "./upcoming-quality.ts";

const INNERTUBE_BASE = "https://www.youtube.com/youtubei/v1";
const INNERTUBE_KEY = "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8";

type ClientKind = "web" | "mweb";

const CLIENTS: Record<
  ClientKind,
  { clientName: string; clientVersion: string; hl: string; gl: string }
> = {
  web: {
    clientName: "WEB",
    clientVersion: "2.20241202.07.00",
    hl: "en",
    gl: "IN",
  },
  mweb: {
    clientName: "MWEB",
    clientVersion: "2.20241202.07.00",
    hl: "en",
    gl: "IN",
  },
};

const USER_AGENTS: Record<ClientKind, string> = {
  web: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  mweb: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

async function innertubePost(
  kind: ClientKind,
  endpoint: "search" | "player",
  body: Record<string, unknown>,
  timeoutMs = 20_000,
): Promise<unknown> {
  const response = await fetch(
    `${INNERTUBE_BASE}/${endpoint}?key=${INNERTUBE_KEY}&prettyPrint=false`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": USER_AGENTS[kind],
        Origin: "https://www.youtube.com",
        "Accept-Language": "en-US,en;q=0.9",
      },
      body: JSON.stringify({ context: { client: CLIENTS[kind] }, ...body }),
      signal: AbortSignal.timeout(timeoutMs),
    },
  );
  if (!response.ok) {
    let detail = "";
    try {
      const error = asRecord(asRecord(await response.json())?.error);
      if (typeof error?.message === "string") detail = error.message;
    } catch {
      // Non-JSON error body.
    }
    throw new Error(
      `YouTube InnerTube ${endpoint} returned HTTP ${response.status}${detail ? ` (${detail})` : ""}`,
    );
  }
  return response.json();
}

/* -------------------------------------------------------------------------- */
/* Search                                                                      */
/* -------------------------------------------------------------------------- */

type InnerTubeVideoRenderer = {
  videoId?: string;
  title?: { runs?: Array<{ text?: string }>; simpleText?: string };
  ownerText?: { runs?: Array<{ text?: string }> };
  longBylineText?: { runs?: Array<{ text?: string }> };
  publishedTimeText?: { simpleText?: string };
  lengthText?: { simpleText?: string };
};

function collectVideoRenderers(
  node: unknown,
  out: InnerTubeVideoRenderer[] = [],
): InnerTubeVideoRenderer[] {
  if (!node || typeof node !== "object") return out;
  const record = node as Record<string, unknown>;
  if (record.videoRenderer && typeof record.videoRenderer === "object") {
    out.push(record.videoRenderer as InnerTubeVideoRenderer);
  }
  for (const value of Object.values(record)) {
    if (Array.isArray(value)) {
      for (const child of value) collectVideoRenderers(child, out);
    } else if (value && typeof value === "object") {
      collectVideoRenderers(value, out);
    }
  }
  return out;
}

export type InnerTubeSearchVideo = {
  videoId: string;
  title: string;
  channel: string;
  published: string;
  length: string;
};

/** Pure parser for an InnerTube `/search` JSON payload (exported for tests). */
export function parseInnerTubeSearchPayload(
  payload: unknown,
): InnerTubeSearchVideo[] {
  const out: InnerTubeSearchVideo[] = [];
  const seen = new Set<string>();
  for (const video of collectVideoRenderers(payload)) {
    const videoId = typeof video.videoId === "string" ? video.videoId : "";
    if (!/^[\w-]{11}$/.test(videoId) || seen.has(videoId)) continue;
    const title = decodeHtmlEntities(
      video.title?.runs?.map((run) => run.text ?? "").join("") ||
        video.title?.simpleText ||
        "",
    ).trim();
    if (!title) continue;
    seen.add(videoId);
    out.push({
      videoId,
      title,
      channel: decodeHtmlEntities(
        video.ownerText?.runs?.[0]?.text ??
          video.longBylineText?.runs?.[0]?.text ??
          "",
      ).trim(),
      published: video.publishedTimeText?.simpleText ?? "",
      length: video.lengthText?.simpleText ?? "",
    });
  }
  return out;
}

export async function searchYouTubeInnerTube(
  query: string,
  limit = 8,
): Promise<InnerTubeSearchVideo[]> {
  let lastError: Error | null = null;
  for (const kind of ["web", "mweb"] as const) {
    try {
      const payload = await innertubePost(kind, "search", {
        query,
        params: "",
      });
      const videos = parseInnerTubeSearchPayload(payload);
      if (videos.length > 0) return videos.slice(0, limit);
      lastError = new Error("InnerTube search returned no videos");
    } catch (error) {
      lastError = error as Error;
    }
  }
  throw lastError ?? new Error("YouTube InnerTube search failed");
}

/* -------------------------------------------------------------------------- */
/* Player metadata                                                             */
/* -------------------------------------------------------------------------- */

export type InnerTubePlayerOutcome =
  | { kind: "meta"; meta: VideoMeta }
  | { kind: "blocked"; reason: string };

function unavailableMeta(videoId: string, error: string): VideoMeta {
  return {
    videoId,
    title: "",
    channel: "",
    durationSeconds: 0,
    publishedAt: "",
    description: "",
    playable: false,
    live: false,
    embeddable: false,
    error,
  };
}

/** Pure parser for an InnerTube `/player` JSON payload (exported for tests). */
export function parseInnerTubePlayerPayload(
  payload: unknown,
  videoId: string,
): InnerTubePlayerOutcome {
  const root = asRecord(payload) ?? {};
  const playability = asRecord(root.playabilityStatus) ?? {};
  const details = asRecord(root.videoDetails);
  const micro =
    asRecord(asRecord(root.microformat)?.playerMicroformatRenderer) ?? {};
  const status =
    typeof playability.status === "string" ? playability.status : "";
  const reason =
    typeof playability.reason === "string" ? playability.reason : "";

  if (!details || typeof details.title !== "string" || !details.title) {
    const unavailable =
      status === "ERROR" || /unavailable|private|removed/i.test(reason);
    if (!unavailable) {
      return {
        kind: "blocked",
        reason: reason || status || "no player metadata",
      };
    }
    return {
      kind: "meta",
      meta: unavailableMeta(
        videoId,
        reason || `YouTube status: ${status || "unknown"}`,
      ),
    };
  }

  // A Worker player response without playback tokens reports this neutral
  // "reload" status for public videos; real playback problems carry a
  // different reason/status. oEmbed separately confirms embeddability.
  const reloadArtifact =
    status === "UNPLAYABLE" && /needs to be reloaded/i.test(reason);
  const playable = status === "OK" || reloadArtifact;
  const lengthSeconds = Number(details.lengthSeconds ?? 0);
  const liveDetails = asRecord(micro.liveBroadcastDetails);
  const publishedDate =
    typeof micro.publishDate === "string" && micro.publishDate
      ? micro.publishDate
      : typeof micro.uploadDate === "string"
        ? micro.uploadDate
        : "";
  const embeddableRaw = playability.playableInEmbed;

  return {
    kind: "meta",
    meta: {
      videoId,
      title: details.title,
      channel:
        typeof details.author === "string" && details.author
          ? details.author
          : typeof micro.ownerChannelName === "string"
            ? micro.ownerChannelName
            : "",
      durationSeconds: Number.isFinite(lengthSeconds) ? lengthSeconds : 0,
      publishedAt: publishedDate,
      description:
        typeof details.shortDescription === "string"
          ? details.shortDescription
          : "",
      defaultAudioLanguage:
        typeof details.defaultAudioLanguage === "string"
          ? details.defaultAudioLanguage
          : undefined,
      playable,
      live:
        Boolean(details.isLiveContent) || Boolean(liveDetails?.isLiveNow),
      embeddable:
        typeof embeddableRaw === "boolean" ? embeddableRaw : undefined,
      ...(playable ? {} : { error: reason || `YouTube status: ${status || "unknown"}` }),
    },
  };
}

export async function fetchInnerTubeVideoMeta(
  videoId: string,
): Promise<VideoMeta> {
  let lastBlocked = "";
  let lastError: Error | null = null;
  for (const kind of ["web", "mweb"] as const) {
    try {
      const payload = await innertubePost(kind, "player", {
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      });
      const outcome = parseInnerTubePlayerPayload(payload, videoId);
      if (outcome.kind === "meta") return outcome.meta;
      lastBlocked = outcome.reason;
    } catch (error) {
      lastError = error as Error;
    }
  }
  if (lastBlocked) {
    throw new Error(`YouTube InnerTube metadata blocked: ${lastBlocked}`);
  }
  throw lastError ?? new Error("YouTube InnerTube metadata failed");
}
