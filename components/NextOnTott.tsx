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
  Clock,
  ExternalLink,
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

function shortPremiereLabel(publishAt: string, nowMs: number): string {
  return premiereLabel(publishAt, nowMs).replace(/^PREMIERES\s+/i, "");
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

        <div className="space-y-4 p-5 sm:p-6">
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
            <span className="text-[11px] font-medium text-white/60">
              {[item.year, item.language, item.genre, item.quality].filter(Boolean).join(" · ")}
            </span>
          </div>

          <h3
            id="next-on-tott-modal-title"
            className="text-xl font-extrabold leading-tight text-white sm:text-2xl"
          >
            {item.title}
          </h3>

          {item.description && (
            <p className="text-sm leading-relaxed text-white/75">{item.description}</p>
          )}

          {(item.director || item.stars) && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs text-white/60">
              {item.director && (
                <>
                  <dt className="font-bold uppercase tracking-wider text-white/40">Director</dt>
                  <dd>{item.director}</dd>
                </>
              )}
              {item.stars && (
                <>
                  <dt className="font-bold uppercase tracking-wider text-white/40">Stars</dt>
                  <dd>{item.stars}</dd>
                </>
              )}
            </dl>
          )}

          {item.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {item.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white/70"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}

          {isLive ? (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href={moviePage}
                onClick={onClose}
                className="inline-flex items-center gap-2 rounded-lg bg-[#ff9800] px-5 py-2.5 text-sm font-extrabold text-black transition-colors hover:bg-[#ffa726] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#121116]"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                Watch now on ToTT
              </Link>
              <a
                href={`https://www.youtube.com/watch?v=${item.trailerVideoId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/65 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800] focus-visible:ring-offset-2 focus-visible:ring-offset-[#121116]"
              >
                Trailer on YouTube
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          ) : (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-white/10 bg-white/[0.04] px-4 py-3">
                <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/55">
                  Premieres in
                </span>
                <CountdownClock
                  key={`${item.publishAt}:${serverNow}`}
                  targetIso={item.publishAt}
                  serverNow={serverNow}
                  className="font-mono text-lg font-bold tabular-nums text-[#ffb74d]"
                />
                <span className="text-xs font-medium text-white/60">
                  {formatIstDateTime(item.publishAt)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className="inline-flex cursor-default items-center gap-2 rounded-lg border border-white/15 bg-white/[0.06] px-4 py-2.5 text-sm font-bold text-white/70"
                  aria-disabled="true"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  Unlocks at drop time
                </span>
                <a
                  href={`https://www.youtube.com/watch?v=${item.trailerVideoId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/65 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800] focus-visible:ring-offset-2 focus-visible:ring-offset-[#121116]"
                >
                  Trailer on YouTube
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * "Next on ToTT": Zee5-style premiere band. Recently published titles (last
 * 24h) show NOW LIVE, scheduled titles show their premiere date; clicking a
 * card opens an accessible trailer preview. The strip hides itself when the
 * queue is empty and refreshes itself the moment the countdown hits zero.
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
      <div className="relative mx-auto max-w-[1400px] px-4 py-7 md:px-8 md:py-9">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 lg:flex-nowrap lg:items-stretch lg:justify-start lg:gap-8">
          {/* Left label block */}
          <div className="flex shrink-0 flex-col justify-between gap-4 lg:w-[228px]">
            <div>
              <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.24em] text-[#ff9800]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#ff9800]" aria-hidden="true" />
                Premieres daily
              </p>
              <h2
                id="next-on-tott-heading"
                className="mt-2 text-[26px] font-extrabold leading-[1.02] tracking-tight text-white md:text-[30px]"
              >
                Next on <span className="text-[#ff9800]">ToTT</span>
              </h2>
              <p className="mt-2 hidden max-w-[190px] text-xs leading-relaxed text-white/60 lg:block">
                Free full movies drop every morning at 8:00 AM IST. Watch them first on ToTT.
              </p>
            </div>

            <div>
              {active.nextPublishAt ? (
                <div className="inline-flex w-fit flex-col rounded-xl border border-white/10 bg-white/[0.06] px-3.5 py-2.5 backdrop-blur-sm">
                  <span className="flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-[0.18em] text-white/55">
                    <Clock className="h-3 w-3 text-[#ff9800]" aria-hidden="true" />
                    Next drop in
                  </span>
                  <CountdownClock
                    key={`${active.nextPublishAt}:${active.serverNow}`}
                    targetIso={active.nextPublishAt}
                    serverNow={active.serverNow}
                    onDue={refreshStrip}
                    className="mt-0.5 font-mono text-xl font-bold tabular-nums tracking-tight text-white"
                  />
                  <span className="mt-0.5 text-[10px] font-medium text-white/60">
                    {formatIstDateTime(active.nextPublishAt)}
                  </span>
                </div>
              ) : (
                <div className="inline-flex w-fit items-center gap-2 rounded-full border border-[#ff9800]/30 bg-[#ff9800]/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#ffb74d]">
                  <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-[#ff9800] opacity-75 motion-safe:animate-ping" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#ff9800]" />
                  </span>
                  Streaming now on ToTT
                </div>
              )}
            </div>
          </div>

          {/* Poster strip */}
          <div className="relative min-w-0 basis-full lg:flex-1 lg:basis-auto">
            <div
              ref={scrollerRef}
              tabIndex={0}
              role="region"
              aria-label="Next on ToTT premieres"
              onScroll={updateArrows}
              onKeyDown={handleScrollerKeyDown}
              className="hide-scrollbar flex snap-x snap-mandatory gap-3.5 overflow-x-auto rounded-lg px-0.5 pb-1 pt-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/80 focus-visible:ring-offset-4 focus-visible:ring-offset-[#0b0a0f] md:gap-4"
            >
              {items.map((item) => {
                const isLive = item.status === "published";
                const ariaLabel = isLive
                  ? `${item.title} (${item.year}) — Now live on ToTT. Watch now or preview trailer.`
                  : `${item.title} (${item.year}) — ${premiereLabel(item.publishAt, nowMs)} at ${dropClockLabel(item.publishAt)}. Preview trailer.`;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={(event) => {
                      triggerRef.current = event.currentTarget;
                      setSelectedId(item.id);
                    }}
                    aria-label={ariaLabel}
                    className="group flex w-[142px] flex-none snap-start flex-col text-left focus-visible:outline-none sm:w-[156px] md:w-[176px] lg:w-[188px]"
                  >
                    <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-white/10 bg-white/5 shadow-lg ring-offset-2 ring-offset-[#0b0a0f] group-focus-visible:ring-2 group-focus-visible:ring-[#ff9800] motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:-translate-y-1">
                      <Image
                        src={item.poster}
                        alt=""
                        fill
                        unoptimized
                        sizes="(max-width: 640px) 142px, (max-width: 768px) 156px, 188px"
                        className="object-cover motion-safe:transition-opacity motion-safe:duration-300 group-hover:opacity-85"
                      />
                      <div
                        aria-hidden="true"
                        className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-80"
                      />

                      {isLive ? (
                        <span className="absolute left-2 top-2 z-10 inline-flex items-center gap-1 rounded-md bg-[#ff9800] px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wider text-black shadow-md">
                          <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                            <span className="absolute inline-flex h-full w-full rounded-full bg-black/60 motion-safe:animate-ping" />
                            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-black" />
                          </span>
                          Now Live
                        </span>
                      ) : (
                        <span className="absolute left-2 top-2 z-10 inline-flex items-center gap-1 rounded-md border border-white/15 bg-black/75 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white backdrop-blur-sm">
                          <CalendarClock className="h-2.5 w-2.5 text-[#ff9800]" aria-hidden="true" />
                          {shortPremiereLabel(item.publishAt, nowMs)}
                        </span>
                      )}

                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-gradient-to-t from-black/90 to-transparent pb-2.5 pt-8 text-[10px] font-bold uppercase tracking-wider text-white opacity-0 motion-safe:transition-opacity motion-safe:duration-200 group-hover:opacity-100 group-focus-visible:opacity-100"
                      >
                        <Play className="h-3.5 w-3.5 fill-current text-[#ff9800]" />
                        {isLive ? "Watch now" : "Preview"}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-col gap-0.5 px-0.5">
                      <h3 className="line-clamp-1 text-[13px] font-semibold leading-snug text-white motion-safe:transition-colors group-hover:text-[#ff9800] md:text-sm">
                        {item.title}
                      </h3>
                      {isLive ? (
                        <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.08em] text-[#ff9800]">
                          Streaming now
                        </p>
                      ) : (
                        <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.06em] text-[#ffb74d]">
                          {premiereLabel(item.publishAt, nowMs)}
                        </p>
                      )}
                      <p className="line-clamp-1 text-[10px] font-medium text-white/55">
                        {isLive
                          ? [item.year, item.language].filter(Boolean).join(" · ")
                          : `${dropClockLabel(item.publishAt)} · ${item.year}`}
                      </p>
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
