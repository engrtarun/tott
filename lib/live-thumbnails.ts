// Browser-safe live-news thumbnail helpers.
//
// YouTube exposes every video frame at a predictable URL keyed by the 11-char
// video ID. Live TV broadcasts are 16:9, so cards request the 1280x720
// `maxresdefault` image derived from the video ID instead of downgrading to the
// 480x360 `hqdefault` image. When a broadcast has no maxres frame, the UI falls
// back to `hqdefault` on image error.

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_ID_PATTERNS = [
  /(?:youtube\.com\/watch\?(?:[^#]*&)?v=|youtube\.com\/(?:embed|shorts|live)\/|youtu\.be\/)([A-Za-z0-9_-]{11})/,
  /(?:i\.ytimg\.com|img\.youtube\.com)\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//,
];

export type LiveThumbnailSize = "maxresdefault" | "hqdefault";

/**
 * YouTube returns a 120x90 gray-dots placeholder image with HTTP 200/404 for
 * dead or unavailable streams. Treat anything smaller than `mqdefault`
 * (320x180) as unusable so the card can fall back to a logo tile and refresh
 * the channel's live ID instead of rendering the placeholder.
 */
export function isUsableLiveThumbnailSize(width: number, height: number): boolean {
  return (
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width >= 320 &&
    height >= 180
  );
}

/** Extract an 11-char YouTube video ID from a video ID, watch link or thumbnail URL. */
export function liveThumbnailVideoId(
  ...values: Array<string | null | undefined>
): string | null {
  for (const value of values) {
    const raw = String(value ?? "").trim();
    if (!raw) continue;
    if (VIDEO_ID_RE.test(raw)) return raw;
    for (const pattern of YOUTUBE_ID_PATTERNS) {
      const match = raw.match(pattern);
      if (match) return match[1];
    }
  }
  return null;
}

function queryStringFrom(value?: string | null): string {
  if (!value) return "";
  const queryIndex = value.indexOf("?");
  return queryIndex >= 0 ? value.slice(queryIndex) : "";
}

function isYouTubeThumbnailHost(value?: string | null): boolean {
  return Boolean(value && /(?:^|\/\/)(?:i\.ytimg\.com|img\.youtube\.com)\//i.test(value));
}

/** Build a YouTube thumbnail URL of the requested size, keeping CDN cache-busting query. */
export function youtubeThumbnailUrl(
  videoId: string,
  size: LiveThumbnailSize = "maxresdefault",
  sourceUrl?: string | null,
): string {
  const query = isYouTubeThumbnailHost(sourceUrl) ? queryStringFrom(sourceUrl) : "";
  return `https://i.ytimg.com/vi/${videoId}/${size}.jpg${query}`;
}

/**
 * High-quality 16:9 thumbnail URL derived from the video ID (or an existing
 * YouTube thumbnail URL). Non-YouTube URLs pass through untouched.
 */
export function liveThumbnailUrl(
  videoId?: string | null,
  thumbnailUrl?: string | null,
): string | null {
  const id = liveThumbnailVideoId(videoId, thumbnailUrl);
  if (id) return youtubeThumbnailUrl(id, "maxresdefault", thumbnailUrl);
  return thumbnailUrl?.trim() || null;
}

/**
 * Last-resort 480x360 thumbnail URL used only when the high-quality image fails
 * to load or the video has no maxres frame.
 */
export function liveThumbnailFallback(
  videoId?: string | null,
  thumbnailUrl?: string | null,
): string | null {
  const id = liveThumbnailVideoId(videoId, thumbnailUrl);
  if (id) return youtubeThumbnailUrl(id, "hqdefault", thumbnailUrl);
  return thumbnailUrl?.trim() || null;
}
