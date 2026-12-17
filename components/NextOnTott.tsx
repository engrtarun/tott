"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Play,
  X,
} from "lucide-react";
import {
  dropClockLabel,
  formatCountdownClock,
  formatIstDateTime,
  premiereLabel,
  type UpcomingPublicItem,
} from "@/lib/upcoming-schedule";

export type NextOnTottPayload = {
  items: UpcomingPublicItem[];
  nextPublishAt: string | null;
  serverNow: string;
  storage: string;
};

type NextOnTottProps = {
  initial: NextOnTottPayload;
};

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Current time derived from the server clock so the countdown stays right even
 * when the visitor's device clock is off. Initial state is the server
 * timestamp, which keeps SSR and the first client render identical.
 */
function useServerNow(serverNow: string): number {
  const [nowMs, setNowMs] = useState(() => Date.parse(serverNow));
  useEffect(() => {
    const offset = Date.now() - Date.parse(serverNow);
    const timer = window.setInterval(() => setNowMs(Date.now() - offset), 1000);
    return () => window.clearInterval(timer);
  }, [serverNow]);
  return nowMs;
}

function CountdownClock({
  targetIso,
  serverNow,
  onDue,
  className,
}: {
  targetIso: string;
  serverNow: string;
  /** Called once the target time is reached (and retried every ~15s while still due). */
  onDue?: () => void;
  className?: string;
}) {
  const nowMs = useServerNow(serverNow);
  const remaining = Math.max(0, Date.parse(targetIso) - nowMs);
  const lastFiredRef = useRef(0);

  useEffect(() => {
    if (!onDue || remaining > 0) return;
    const wall = Date.now();
    if (wall - lastFiredRef.current < 15_000) return;
    lastFiredRef.current = wall;
    onDue();
  }, [onDue, remaining, nowMs]);

  return <span className={className}>{formatCountdownClock(remaining)}</span>;
}

function PreviewModal({
  item,
  serverNow,
  onClose,
}: {
  item: UpcomingPublicItem;
  serverNow: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const isLive = item.status === "published";

  useEffect(() => {
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const root = dialogRef.current;
      if (!root) return;
      const focusable = Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getAttribute("aria-hidden") !== "true");
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === root) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const moviePage = `/movie/${item.publishedMovieId || item.id}`;
  const nowMs = Date.parse(serverNow);
  const metaLine = [item.year, item.language, item.genre].filter(Boolean).join(" · ");

  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center sm:items-center sm:p-6">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/80 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="next-on-tott-modal-title"
        tabIndex={-1}
        className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-white/10 bg-[#121116] text-white shadow-2xl outline-none sm:max-w-2xl sm:rounded-2xl"
      >
        <div className="relative aspect-video w-full overflow-hidden bg-black sm:rounded-t-2xl">
          <iframe
            className="absolute inset-0 h-full w-full"
            src={`https://www.youtube-nocookie.com/embed/${item.trailerVideoId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`}
            title={`${item.title} official trailer`}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
          />
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="absolute right-3 top-3 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white transition-colors hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800] focus-visible:ring-offset-2 focus-visible:ring-offset-black motion-safe:transition"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-3 p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            {isLive ? (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#ff9800] px-2 py-1 text-[10px] font-extrabold uppercase tracking-wider text-black">
                <span className="h-1.5 w-1.5 rounded-full bg-black" aria-hidden="true" />
                Now Live
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#ff9800]/40 bg-[#ff9800]/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#ffb74d]">
                <CalendarClock className="h-3 w-3" aria-hidden="true" />
                {premiereLabel(item.publishAt, nowMs)}
              </span>
            )}
            {metaLine && (
              <span className="text-[11px] font-medium text-white/50">{metaLine}</span>
            )}
          </div>

          <h3
            id="next-on-tott-modal-title"
            className="text-xl font-extrabold leading-tight text-white sm:text-2xl"
          >
            {item.title}
          </h3>

          {item.description && (
            <p className="text-sm leading-relaxed text-white/70">{item.description}</p>
          )}

          {isLive ? (
            <div className="pt-1">
              <Link
                href={moviePage}
                onClick={onClose}
                className="inline-flex items-center gap-2 rounded-lg bg-[#ff9800] px-5 py-2.5 text-sm font-extrabold text-black transition-colors hover:bg-[#ffa726] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#121116]"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                Watch now on ToTT
              </Link>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.04] px-4 py-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/50">
                  Premieres in
                </p>
                <CountdownClock
                  key={`${item.publishAt}:${serverNow}`}
                  targetIso={item.publishAt}
                  serverNow={serverNow}
                  className="font-mono text-lg font-bold tabular-nums text-[#ffb74d]"
                />
              </div>
              <p className="text-xs font-medium text-white/60">
                {formatIstDateTime(item.publishAt)}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * "Next on ToTT": minimal Zee5-style premiere strip. Just the brand label,
 * 2:3 poster cards and a clean name + year caption; any scheduled title opens
 * an accessible trailer preview with the drop countdown. The strip hides
 * itself when the queue is empty and refreshes the moment a drop is due.
 */
export default function NextOnTott({ initial }: NextOnTottProps) {
  const router = useRouter();
  const [live, setLive] = useState<NextOnTottPayload | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const refreshingRef = useRef(false);
  const lastRefreshRef = useRef(0);
  const wasOpenRef = useRef(false);

  const active =
    live && Date.parse(live.serverNow) >= Date.parse(initial.serverNow) ? live : initial;
  const items = active.items;
  const nowMs = Date.parse(active.serverNow);

  const selected = selectedId
    ? (items.find((item) => item.id === selectedId) ?? null)
    : null;

  const refreshStrip = useCallback(async () => {
    if (refreshingRef.current) return;
    const wall = Date.now();
    if (wall - lastRefreshRef.current < 10_000) return;
    lastRefreshRef.current = wall;
    refreshingRef.current = true;
    try {
      const response = await fetch("/api/upcoming", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as NextOnTottPayload;
      if (Array.isArray(data.items) && typeof data.serverNow === "string") {
        setLive(data);
        router.refresh();
      }
    } catch {
      // Offline / transient failure: the countdown keeps ticking and retries.
    } finally {
      refreshingRef.current = false;
    }
  }, [router]);

  const closeModal = useCallback(() => setSelectedId(null), []);

  // Return focus to the card that opened the preview once the dialog closes.
  useEffect(() => {
    if (wasOpenRef.current && !selected) {
      triggerRef.current?.focus?.();
    }
    wasOpenRef.current = Boolean(selected);
  }, [selected]);

  const updateArrows = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const frame = window.requestAnimationFrame(updateArrows);
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateArrows) : null;
    observer?.observe(el);
    window.addEventListener("resize", updateArrows);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", updateArrows);
    };
  }, [updateArrows, items.length]);

  const scrollByDir = useCallback((direction: 1 | -1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const amount = Math.max(220, Math.round(el.clientWidth * 0.8));
    el.scrollBy({
      left: direction * amount,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, []);

  const handleScrollerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const behavior = prefersReducedMotion() ? "auto" : "smooth";
    if (event.key === "ArrowRight") {
      event.preventDefault();
      scrollByDir(1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      scrollByDir(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      scrollerRef.current?.scrollTo({ left: 0, behavior });
    } else if (event.key === "End") {
      event.preventDefault();
      const el = scrollerRef.current;
      if (el) el.scrollTo({ left: el.scrollWidth, behavior });
    }
  };

  if (items.length === 0) return null;

  return (
    <section
      id="next-on-tott"
      aria-labelledby="next-on-tott-heading"
      data-reveal
      className="next-on-tott-band relative scroll-mt-20 overflow-hidden border-y border-white/10 text-white"
    >
      <div className="relative mx-auto max-w-[1400px] px-4 py-6 md:px-8 md:py-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-7 xl:gap-8">
          {/* Minimal left label, like Zee5's "Next on Zee 5" */}
          <h2
            id="next-on-tott-heading"
            className="shrink-0 text-[22px] font-extrabold leading-none tracking-tight text-white sm:text-2xl lg:whitespace-nowrap lg:text-[24px] xl:text-[26px]"
          >
            Next on <span className="text-[#ff9800]">ToTT</span>
          </h2>

          {/* Poster strip */}
          <div className="relative min-w-0 flex-1">
            <div
              ref={scrollerRef}
              tabIndex={0}
              role="region"
              aria-label="Next on ToTT premieres"
              onScroll={updateArrows}
              onKeyDown={handleScrollerKeyDown}
              className="hide-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto rounded-lg px-0.5 pb-1 pt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/80 focus-visible:ring-offset-4 focus-visible:ring-offset-[#0b0a0f] md:gap-4"
            >
              {items.map((item) => {
                const isLive = item.status === "published";
                const ariaLabel = isLive
                  ? `${item.title} (${item.year}) — Now live on ToTT. Open preview.`
                  : `${item.title} (${item.year}) — ${premiereLabel(item.publishAt, nowMs)} at ${dropClockLabel(item.publishAt)}. Open preview.`;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={(event) => {
                      triggerRef.current = event.currentTarget;
                      setSelectedId(item.id);
                    }}
                    aria-label={ariaLabel}
                    className="group flex w-[138px] flex-none snap-start flex-col text-left focus-visible:outline-none sm:w-[156px] md:w-[172px] lg:w-[188px]"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-white/10 bg-white/5 shadow-lg ring-offset-2 ring-offset-[#0b0a0f] group-focus-visible:ring-2 group-focus-visible:ring-[#ff9800] motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:-translate-y-1">
                      <Image
                        src={item.poster}
                        alt=""
                        fill
                        unoptimized
                        sizes="(max-width: 640px) 138px, (max-width: 768px) 156px, 188px"
                        className="object-cover"
                      />

                      {isLive && (
                        <span className="absolute left-2 top-2 z-10 inline-flex items-center gap-1 rounded-md bg-[#ff9800] px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-black shadow-md">
                          <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                            <span className="absolute inline-flex h-full w-full rounded-full bg-black/60 motion-safe:animate-ping" />
                            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-black" />
                          </span>
                          Now Live
                        </span>
                      )}

                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-black/25 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-1/2 top-1/2 inline-flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#ff9800] text-black opacity-0 shadow-lg transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
                      >
                        <Play className="h-4 w-4 fill-current" />
                      </span>
                    </div>

                    <div className="mt-2 flex items-baseline gap-1.5 px-0.5">
                      <h3 className="truncate text-sm font-semibold leading-snug text-white transition-colors group-hover:text-[#ff9800] group-focus-visible:text-[#ff9800] md:text-[15px]">
                        {item.title}
                      </h3>
                      <span className="shrink-0 text-xs font-medium tabular-nums text-white/45">
                        {item.year}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Edge fades + arrows (desktop; mobile swipes, keyboard works via the region) */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-[#0b0a0f] to-transparent transition-opacity ${
                canLeft ? "opacity-100" : "opacity-0"
              }`}
            />
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[#0b0a0f] to-transparent transition-opacity ${
                canRight ? "opacity-100" : "opacity-0"
              }`}
            />
            <button
              type="button"
              onClick={() => scrollByDir(-1)}
              disabled={!canLeft}
              aria-label="Scroll Next on ToTT left"
              className="absolute left-1.5 top-[42%] z-20 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/70 text-white backdrop-blur hover:bg-[#ff9800] hover:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0a0f] disabled:pointer-events-none disabled:opacity-0 md:inline-flex motion-safe:transition"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => scrollByDir(1)}
              disabled={!canRight}
              aria-label="Scroll Next on ToTT right"
              className="absolute right-1.5 top-[42%] z-20 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/70 text-white backdrop-blur hover:bg-[#ff9800] hover:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0a0f] disabled:pointer-events-none disabled:opacity-0 md:inline-flex motion-safe:transition"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Invisible ticker: refreshes the strip (and flips cards live) at drop time */}
      {active.nextPublishAt && (
        <span className="hidden" aria-hidden="true">
          <CountdownClock
            key={`${active.nextPublishAt}:${active.serverNow}`}
            targetIso={active.nextPublishAt}
            serverNow={active.serverNow}
            onDue={refreshStrip}
          />
        </span>
      )}

      {selected &&
        typeof document !== "undefined" &&
        createPortal(
          <PreviewModal
            key={selected.id}
            item={selected}
            serverNow={active.serverNow}
            onClose={closeModal}
          />,
          document.body,
        )}
    </section>
  );
}
