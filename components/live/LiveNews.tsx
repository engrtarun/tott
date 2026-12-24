"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Radio,
  RefreshCw,
  Search,
  Volume2,
  X,
} from "lucide-react";
import type { LiveFeed, LiveFeedItem } from "@/lib/live-resolver";

type Filter = "all" | "national" | "regional" | "business";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "All Channels" },
  { id: "national", label: "National" },
  { id: "regional", label: "Regional Hindi" },
  { id: "business", label: "Business" },
];

function ChannelCard({
  item,
  onSelect,
  compact = false,
}: {
  item: LiveFeedItem;
  onSelect: (item: LiveFeedItem) => void;
  compact?: boolean;
}) {
  const initials = item.name
    .split(/\s+/)
    .filter((word) => /^[A-Za-z0-9]/.test(word))
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("");

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      aria-label={`Watch ${item.name} ${item.isLive ? "live" : "channel"}`}
      className={`group relative shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#121014] text-left transition-all duration-300 hover:z-10 hover:-translate-y-1 hover:border-white/30 hover:shadow-[0_14px_30px_rgba(0,0,0,0.85)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800] ${
        compact
          ? "w-[158px] sm:w-[184px] md:w-[204px] snap-start"
          : "w-full snap-start"
      }`}
    >
      {/* Live frame: 4:5 portrait card like the Zee5 live strip */}
      <div className="relative aspect-[4/5] w-full overflow-hidden bg-black">
        {item.thumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={item.thumbnail}
            alt={`${item.name} live TV`}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 ${
              item.isLive ? "" : "opacity-50 grayscale"
            }`}
          />
        ) : (
          <div
            className="flex h-full w-full items-center justify-center text-4xl font-black"
            style={{ background: `linear-gradient(145deg, ${item.accent}, #0a0a0a)` }}
          >
            {initials}
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black" />

        {/* LIVE pill */}
        <span
          className={`absolute right-2 top-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-extrabold tracking-wide backdrop-blur-md ${
            item.isLive
              ? "bg-black/80 text-white ring-1 ring-red-500/40"
              : "bg-black/75 text-gray-300 ring-1 ring-white/15"
          }`}
        >
          {item.isLive ? (
            <>
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75 motion-reduce:animate-none" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
              </span>
              LIVE
            </>
          ) : (
            "RECONNECT"
          )}
        </span>

        {/* Channel brand footer */}
        <div
          className="absolute inset-x-0 bottom-0 flex items-center gap-2.5 px-3 py-2.5"
          style={{
            background: `linear-gradient(90deg, ${item.accent} 0%, color-mix(in srgb, ${item.accent} 55%, #0b0a0d) 78%, #0b0a0d 100%)`,
          }}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-black/35 text-sm font-black text-white ring-1 ring-white/25">
            {initials}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold leading-tight text-white drop-shadow">
              {item.name}
            </span>
            <span className="block truncate text-[10px] font-medium text-white/80">
              {item.region} · Hindi
            </span>
          </span>
        </div>

        {/* Play overlay on hover */}
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-300 group-hover:opacity-100">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/70 ring-1 ring-white/40">
            <svg viewBox="0 0 24 24" className="ml-0.5 h-5 w-5 fill-white" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
          </span>
        </span>
      </div>
    </button>
  );
}

async function fetchLatestLive(
  channelId: string,
  signal?: AbortSignal,
): Promise<LiveFeedItem | null> {
  try {
    const res = await fetch(
      `/api/live?channel=${encodeURIComponent(channelId)}&refresh=1`,
      { cache: "no-store", signal },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { channel?: LiveFeedItem };
    return data.channel ?? null;
  } catch {
    return null;
  }
}

function LivePlayer({
  item,
  onClose,
  onSelect,
  channels,
}: {
  item: LiveFeedItem;
  onClose: () => void;
  onSelect: (item: LiveFeedItem) => void;
  channels: LiveFeedItem[];
}) {
  // Start with no iframe: resolve the current live video ID first so a rotated
  // broadcast never shows "Video unavailable" on the first frame.
  const [videoId, setVideoId] = useState<string | null>(null);
  const [title, setTitle] = useState(item.title);
  const [iframeKey, setIframeKey] = useState(0);
  const [retrying, setRetrying] = useState(true);
  const [origin] = useState(() =>
    typeof window !== "undefined" ? window.location.origin : "",
  );
  const currentIndex = channels.findIndex((c) => c.channelId === item.channelId);
  const prev = currentIndex > 0 ? channels[currentIndex - 1] : null;
  const next = currentIndex >= 0 && currentIndex < channels.length - 1 ? channels[currentIndex + 1] : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  // Resolve on mount (and when switching channels via `key`). State updates
  // happen in the async callback, never synchronously inside the effect.
  useEffect(() => {
    const controller = new AbortController();
    void fetchLatestLive(item.channelId, controller.signal).then((fresh) => {
      if (controller.signal.aborted) return;
      const nextId = fresh?.videoId || item.videoId;
      if (nextId) {
        setVideoId(nextId);
        setIframeKey((k) => k + 1);
      }
      if (fresh?.title) setTitle(fresh.title);
      setRetrying(false);
    });
    return () => controller.abort();
  }, [item.channelId, item.videoId]);

  const retry = useCallback(() => {
    void fetchLatestLive(item.channelId).then((fresh) => {
      const nextId = fresh?.videoId || item.videoId;
      if (nextId) {
        setVideoId(nextId);
        setIframeKey((k) => k + 1);
      }
      if (fresh?.title) setTitle(fresh.title);
      setRetrying(false);
    });
  }, [item.channelId, item.videoId]);

  const src = videoId
    ? `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&mute=1&playsinline=1&rel=0&hl=hi&modestbranding=1${origin ? `&origin=${encodeURIComponent(origin)}` : ""}`
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${item.name} live stream`}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/95 p-3 backdrop-blur-md sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-6xl overflow-hidden rounded-2xl border border-white/15 bg-[#0d0c10] shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-xs font-black text-white" style={{ backgroundColor: item.accent }}>
              {item.name.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-white sm:text-base">{item.name}</h2>
              <p className="truncate text-[11px] text-[#aaa4af]">{title}</p>
            </div>
            <span className="hidden items-center gap-1.5 rounded-full bg-red-600/20 px-2.5 py-1 text-[10px] font-extrabold text-red-400 ring-1 ring-red-500/30 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-red-500" /> ON AIR
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close live player"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="relative aspect-video w-full bg-black">
          {src ? (
            <iframe
              key={`${item.channelId}-${iframeKey}`}
              src={src}
              title={`${item.name} live news`}
              className="absolute inset-0 h-full w-full border-0"
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen; accelerometer; gyroscope"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : retrying ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <RefreshCw className="h-9 w-9 animate-spin text-[#ff9800] motion-reduce:animate-none" />
              <p className="text-sm text-gray-300">Connecting to {item.name} live…</p>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <Radio className="h-10 w-10 text-gray-500" />
              <p className="text-sm text-gray-300">This channel is not broadcasting right now.</p>
              <button
                type="button"
                onClick={() => {
                  setRetrying(true);
                  retry();
                }}
                className="rounded-lg bg-[#ff9800] px-4 py-2 text-sm font-bold text-black hover:bg-[#ffb13b]"
              >
                Check again
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2 text-[11px] text-[#aaa4af]">
            <Volume2 className="h-4 w-4 text-[#ff9800]" />
            <span>Autoplay starts muted — use the player&apos;s speaker button for sound.</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setRetrying(true);
                retry();
              }}
              disabled={retrying}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-60"
              title="Resolve the latest live stream ID for this channel"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${retrying ? "animate-spin" : ""}`} />
              {retrying ? "Refreshing" : "Refresh stream"}
            </button>
            {videoId && (
              <a
                href={`https://www.youtube.com/watch?v=${videoId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/10"
              >
                YouTube <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            {prev && (
              <button
                type="button"
                onClick={() => onSelect(prev)}
                className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                ← Prev
              </button>
            )}
            {next && (
              <button
                type="button"
                onClick={() => onSelect(next)}
                className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20"
              >
                Next →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LiveNews({
  initial,
  variant = "page",
}: {
  initial: LiveFeed;
  variant?: "rail" | "page";
}) {
  const [channels, setChannels] = useState<LiveFeedItem[]>(initial.channels);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<LiveFeedItem | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const railRef = useRef<HTMLDivElement | null>(null);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return channels.filter((item) => {
      if (filter !== "all" && item.category !== filter) return false;
      if (q && !`${item.name} ${item.region}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [channels, filter, query]);

  const liveCount = useMemo(() => channels.filter((c) => c.isLive).length, [channels]);

  const reload = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/live?refresh=1", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as LiveFeed;
        if (Array.isArray(data.channels)) setChannels(data.channels);
      }
    } catch {
      // Keep the current cached list.
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Lazy background refresh every 5 minutes so rotated broadcast IDs stay current.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !selected) void reload();
    }, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [reload, selected]);

  const scrollRail = (direction: -1 | 1) => {
    railRef.current?.scrollBy({ left: direction * 460, behavior: "smooth" });
  };

  if (variant === "rail") {
    return (
      <section
        id="news-that-matters"
        className="px-4 md:px-8 pt-8 pb-4 max-w-[1600px] mx-auto"
        aria-label="News That Matters"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="flex items-center gap-2 text-xl md:text-2xl font-bold text-[var(--foreground)]">
              <span className="inline-flex h-2.5 w-2.5 rounded-full bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.8)]" />
              News That Matters
            </h2>
            <Link
              href="/live"
              className="text-sm font-semibold text-[#ff9800] hover:underline"
            >
              View all 50 channels ›
            </Link>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--text-muted)]">{liveCount} live now</span>
            <button
              type="button"
              onClick={reload}
              disabled={refreshing}
              aria-label="Refresh live channels"
              className="rounded-full border border-white/15 p-1.5 text-gray-300 hover:bg-white/10 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => scrollRail(-1)}
              aria-label="Scroll channels left"
              className="hidden rounded-full border border-white/15 p-1.5 text-gray-300 hover:bg-white/10 md:block"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollRail(1)}
              aria-label="Scroll channels right"
              className="hidden rounded-full border border-white/15 p-1.5 text-gray-300 hover:bg-white/10 md:block"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          ref={railRef}
          className="hide-scrollbar flex gap-3 overflow-x-auto scroll-smooth pb-2 snap-x"
        >
          {visible.map((item) => (
            <ChannelCard key={item.channelId} item={item} onSelect={setSelected} compact />
          ))}
        </div>

        {selected && (
          <LivePlayer
            key={selected.channelId}
            item={selected}
            onClose={() => setSelected(null)}
            onSelect={setSelected}
            channels={visible}
          />
        )}
      </section>
    );
  }

  return (
    <section className="px-4 md:px-8 py-8 max-w-[1600px] mx-auto" aria-label="Live Hindi news channels">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-3 text-2xl md:text-3xl font-black text-[var(--foreground)]">
            <span className="inline-flex h-3 w-3 rounded-full bg-red-500 shadow-[0_0_12px_rgba(239,68,68,0.85)]" />
            News That Matters
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            50 Hindi news channels · live streams embedded directly, one player at a time.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-red-500/15 px-3 py-1 text-xs font-bold text-red-400 ring-1 ring-red-500/30">
            {liveCount} LIVE NOW
          </span>
          <button
            type="button"
            onClick={reload}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:bg-white/10 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Refreshing…" : "Refresh live"}
          </button>
        </div>
      </div>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
                filter === f.id
                  ? "bg-[#ff9800] text-black"
                  : "border border-white/15 text-[var(--foreground)] hover:bg-white/10"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <label className="flex w-full items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 sm:w-64">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search channel or state…"
            aria-label="Search Hindi news channels"
            className="w-full bg-transparent text-sm text-[var(--foreground)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {visible.map((item) => (
          <ChannelCard key={item.channelId} item={item} onSelect={setSelected} />
        ))}
      </div>

      {visible.length === 0 && (
        <p className="py-16 text-center text-sm text-[var(--text-muted)]">
          No channels match your filter.
        </p>
      )}

      {selected && (
        <LivePlayer
          key={selected.channelId}
          item={selected}
          onClose={() => setSelected(null)}
          onSelect={setSelected}
          channels={visible}
        />
      )}
    </section>
  );
}
