"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import type { LiveFeed, LiveFeedItem } from "@/lib/live-resolver";
import { loadYouTubeApi } from "@/components/player/youtube";
import { sortLiveChannels } from "@/lib/live-priority";
import { mergeFreshLiveChannel, selectRailItems } from "@/lib/live-feed";
import ChannelLogo from "./ChannelLogo";
import LiveOfflineBadge from "./LiveOfflineBadge";
import LivePlayer from "./LivePlayer";
import LiveThumbnail from "./LiveThumbnail";

type Filter = "all" | "national" | "regional" | "business";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "All Channels" },
  { id: "national", label: "National" },
  { id: "regional", label: "Regional Hindi" },
  { id: "business", label: "Business" },
];

/** Warm the YouTube IFrame API during hover/press so play is instant on click. */
function warmYouTubeApi() {
  void loadYouTubeApi().catch(() => {});
}

function ChannelCard({
  item,
  onSelect,
  onThumbnailUnavailable,
  compact = false,
}: {
  item: LiveFeedItem;
  onSelect: (item: LiveFeedItem) => void;
  onThumbnailUnavailable?: (item: LiveFeedItem) => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      onPointerEnter={warmYouTubeApi}
      onPointerDown={warmYouTubeApi}
      onFocus={warmYouTubeApi}
      aria-label={`Watch ${item.name} ${item.isLive ? "live" : "channel"}`}
      className={`group relative shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#121014] text-left transition-all duration-300 hover:z-10 hover:-translate-y-1 hover:border-white/30 hover:shadow-[0_14px_30px_rgba(0,0,0,0.85)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800] ${
        compact
          ? "w-[172px] sm:w-[208px] md:w-[236px] lg:w-[252px] snap-start"
          : "w-full snap-start"
      }`}
    >
      {/* Live frame: 16:9 broadcast ratio with high-quality YouTube thumbnails */}
      <div className="relative aspect-video w-full overflow-hidden bg-black">
        <LiveThumbnail
          videoId={item.videoId}
          thumbnail={item.thumbnail}
          alt={`${item.name} live TV`}
          className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 ${
            item.isLive ? "" : "opacity-50 grayscale"
          }`}
          onUnavailable={
            item.isLive ? () => onThumbnailUnavailable?.(item) : undefined
          }
          fallback={
            <div
              className="flex h-full w-full items-center justify-center pb-8"
              style={{ background: `linear-gradient(145deg, ${item.accent}, #0a0a0a)` }}
            >
              <ChannelLogo
                logo={item.logo}
                name={item.name}
                accent={item.accent}
                className="h-12 w-12 rounded-xl shadow-2xl ring-1 ring-white/20"
                textClassName="text-lg"
              />
            </div>
          }
        />

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/30 via-transparent to-black" />

        {/* LIVE / animated OFFLINE badge */}
        {item.isLive ? (
          <span className="absolute right-2 top-2 inline-flex items-center gap-1.5 rounded-full bg-black/80 px-2.5 py-1 text-[10px] font-extrabold tracking-wide text-white ring-1 ring-red-500/40 backdrop-blur-md sm:text-[11px]">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75 motion-reduce:animate-none" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
            </span>
            LIVE
          </span>
        ) : (
          <LiveOfflineBadge />
        )}

        {/* Channel brand footer */}
        <div
          className={`absolute inset-x-0 bottom-0 flex items-center gap-2.5 px-3 ${
            compact ? "py-2" : "py-2.5"
          }`}
          style={{
            background: `linear-gradient(90deg, ${item.accent} 0%, color-mix(in srgb, ${item.accent} 55%, #0b0a0d) 78%, #0b0a0d 100%)`,
          }}
        >
          <ChannelLogo
            logo={item.logo}
            name={item.name}
            accent={item.accent}
            className={`${compact ? "h-7 w-7 rounded-md" : "h-9 w-9 rounded-lg"} ring-1 ring-white/25`}
            textClassName={compact ? "text-[11px]" : "text-xs"}
          />
          <span className="min-w-0">
            <span
              className={`block truncate font-bold leading-tight text-white drop-shadow ${
                compact ? "text-[13px]" : "text-sm sm:text-[15px]"
              }`}
            >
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
  /** Channels already auto-refreshed once because their thumbnail failed. */
  const healedChannelsRef = useRef<Set<string>>(new Set());

  // Feed order already puts every live channel before offline channels; keep
  // that priority when filtering/searching.
  const sortedChannels = useMemo(() => sortLiveChannels(channels), [channels]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortedChannels.filter((item) => {
      if (filter !== "all" && item.category !== filter) return false;
      if (q && !`${item.name} ${item.region}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [sortedChannels, filter, query]);

  const liveCount = useMemo(() => channels.filter((c) => c.isLive).length, [channels]);

  // Homepage rail shows every currently live channel (all ~90), not a 20-card cap.
  const railItems = useMemo(() => selectRailItems(visible), [visible]);

  // A stale seeded video ID can make YouTube return a 120x90 placeholder (or
  // 404) for both thumbnail sizes. Refresh that single channel once so the
  // card recovers with the current live ID/thumbnail.
  const healThumbnail = useCallback((item: LiveFeedItem) => {
    if (!item.isLive) return;
    const key = item.channelId;
    if (healedChannelsRef.current.has(key)) return;
    healedChannelsRef.current.add(key);
    void (async () => {
      try {
        const res = await fetch(
          `/api/live?channel=${encodeURIComponent(key)}&refresh=1`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const data = (await res.json()) as { channel?: LiveFeedItem };
        const fresh = data.channel;
        if (fresh?.videoId) {
          setChannels((previous) => mergeFreshLiveChannel(previous, fresh));
        }
      } catch {
        // Keep the logo fallback; a later snapshot reload can retry.
      }
    })();
  }, []);

  const reload = useCallback(async (manual = false) => {
    setRefreshing(true);
    try {
      // Background polls read the cached snapshot (the server revalidates a
      // small batch after responding); only an explicit click asks for force.
      const res = await fetch(manual ? "/api/live?refresh=1" : "/api/live", {
        cache: "no-store",
      });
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
      if (document.visibilityState === "visible" && !selected) void reload(false);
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
        className="px-4 md:px-8 pb-4 max-w-[1600px] mx-auto"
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
              View all {channels.length} channels ›
            </Link>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--text-muted)]">{liveCount} live now</span>
            <button
              type="button"
              onClick={() => void reload(true)}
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
          {railItems.map((item) => (
            <ChannelCard
              key={item.channelId}
              item={item}
              onSelect={setSelected}
              onThumbnailUnavailable={healThumbnail}
              compact
            />
          ))}
        </div>

        {selected && (
          <LivePlayer
            item={selected}
            onClose={() => setSelected(null)}
            onSelect={setSelected}
            channels={channels}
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
            {channels.length} Hindi news channels · live streams play in TOTT&apos;s own custom player, one at a time.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-red-500/15 px-3 py-1 text-xs font-bold text-red-400 ring-1 ring-red-500/30">
            {liveCount} LIVE NOW
          </span>
          <button
            type="button"
            onClick={() => void reload(true)}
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

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {visible.map((item) => (
          <ChannelCard
            key={item.channelId}
            item={item}
            onSelect={setSelected}
            onThumbnailUnavailable={healThumbnail}
          />
        ))}
      </div>

      {visible.length === 0 && (
        <p className="py-16 text-center text-sm text-[var(--text-muted)]">
          No channels match your filter.
        </p>
      )}

      {selected && (
        <LivePlayer
          item={selected}
          onClose={() => setSelected(null)}
          onSelect={setSelected}
          channels={channels}
        />
      )}
    </section>
  );
}
