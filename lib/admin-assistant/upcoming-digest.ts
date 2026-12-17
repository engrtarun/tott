// Digest builder for the `list_upcoming` tool and schedule answers.
//
// Pure module: the tool loads the live "Next on ToTT" queue and hands the
// items here, so the IST-day filtering and sorting logic stays unit-testable
// without MongoDB/GitHub imports.

import { formatIstDateTime, istDateOf, resolveIstDay } from "./language.ts";

export type UpcomingDigestItemInput = {
  id: string;
  title: string;
  year?: string;
  status: string;
  publishAt: string;
  publishedAt?: string;
  publishedMovieId?: string;
  quality?: string;
  genre?: string;
};

export type UpcomingDigestOptions = {
  day?: string;
  now?: Date | number | string;
};

export type UpcomingDigestRow = {
  id: string;
  title: string;
  year?: string;
  status: "scheduled" | "published";
  publishAt: string;
  publishAtIst: string;
  publishedAt?: string;
  publishedAtIst?: string;
  movieId?: string;
  quality?: string;
  genre?: string;
};

export type UpcomingDigest = {
  nowIst: string;
  day: string;
  dateIst: string | null;
  window: {
    label: string;
    dateIst: string;
    startAt: string;
    endAt: string;
    startIst: string;
    endIst: string;
  } | null;
  nextPublishAt: string | null;
  nextPublishAtIst: string | null;
  scheduledCount: number;
  publishedCount: number;
  items: UpcomingDigestRow[];
  summary: string;
};

function toMs(value: Date | number | string): number {
  const ms =
    value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : Date.now();
}

export function buildUpcomingDigest(
  items: UpcomingDigestItemInput[],
  options: UpcomingDigestOptions = {},
): UpcomingDigest {
  const nowMs = options.now !== undefined ? toMs(options.now) : Date.now();
  const now = new Date(nowMs);
  const resolution = resolveIstDay(options.day, now);
  if (resolution.error) throw new Error(resolution.error);
  const window = resolution.window;

  const rows: UpcomingDigestRow[] = [];
  for (const item of items) {
    if (item.status !== "scheduled" && item.status !== "published") continue;
    const publishMs = Date.parse(item.publishAt);
    if (!Number.isFinite(publishMs)) continue;
    const publishedMs = item.publishedAt ? Date.parse(item.publishedAt) : Number.NaN;
    const effectiveAt =
      item.status === "published" && Number.isFinite(publishedMs)
        ? item.publishedAt!
        : item.publishAt;
    if (window && istDateOf(effectiveAt) !== window.dateIst) continue;
    rows.push({
      id: item.id,
      title: item.title,
      ...(item.year ? { year: item.year } : {}),
      status: item.status,
      publishAt: item.publishAt,
      publishAtIst: formatIstDateTime(item.publishAt),
      ...(item.publishedAt
        ? { publishedAt: item.publishedAt, publishedAtIst: formatIstDateTime(item.publishedAt) }
        : {}),
      ...(item.publishedMovieId ? { movieId: item.publishedMovieId } : {}),
      ...(item.quality ? { quality: item.quality } : {}),
      ...(item.genre ? { genre: item.genre } : {}),
    });
  }

  rows.sort(
    (a, b) => Date.parse(a.publishAt) - Date.parse(b.publishAt) || a.title.localeCompare(b.title),
  );

  let nextMs: number | null = null;
  for (const item of items) {
    if (item.status !== "scheduled") continue;
    const ms = Date.parse(item.publishAt);
    if (!Number.isFinite(ms) || ms <= nowMs) continue;
    if (nextMs === null || ms < nextMs) nextMs = ms;
  }

  const scheduledCount = rows.filter((row) => row.status === "scheduled").length;
  const publishedCount = rows.length - scheduledCount;
  const titles = rows.map((row) => row.title).join(", ");
  const summary = window
    ? `${scheduledCount} scheduled + ${publishedCount} published for ${window.label} (${window.dateIst} IST): ${titles || "none"}`
    : `${scheduledCount} scheduled + ${publishedCount} published in the Next on ToTT queue: ${titles || "none"}`;

  return {
    nowIst: formatIstDateTime(now),
    day: window ? window.label : "all",
    dateIst: window?.dateIst ?? null,
    window: window
      ? {
          label: window.label,
          dateIst: window.dateIst,
          startAt: new Date(window.startMs).toISOString(),
          endAt: new Date(window.endMs).toISOString(),
          startIst: formatIstDateTime(window.startMs),
          endIst: formatIstDateTime(window.endMs),
        }
      : null,
    nextPublishAt: nextMs === null ? null : new Date(nextMs).toISOString(),
    nextPublishAtIst: nextMs === null ? null : formatIstDateTime(nextMs),
    scheduledCount,
    publishedCount,
    items: rows,
    summary,
  };
}
