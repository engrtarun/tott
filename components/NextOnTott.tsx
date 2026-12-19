"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Play,
  X,
} from "lucide-react";
import ArcPlayer from "@/components/player/ArcPlayer";
import { loadYouTubeApi } from "@/components/player/youtube";
import {
  dropClockLabel,
  formatCountdownClock,
  formatIstDateTime,
  premiereLabel,
  type UpcomingPublicItem,
} from "@/lib/upcoming-schedule";
import { gsap, prefersReducedMotion } from "@/lib/gsap";

export type NextOnTottPayload = {
  items: UpcomingPublicItem[];
  nextPublishAt: string | null;
  serverNow: string;
  storage: string;
};

type NextOnTottProps = {
  initial: NextOnTottPayload;
};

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

/**
 * Counts down to `targetIso` on the server-derived clock. Calls `onDue` once
 * the target is reached (throttled to 15s while the drop is still pending).
 */
function useCountdown(targetIso: string, serverNow: string, onDue?: () => void): number {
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

  return remaining;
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
  const remaining = useCountdown(targetIso, serverNow, onDue);
  return <span className={className}>{formatCountdownClock(remaining)}</span>;
}

/** 0-9 twice: the strip rolls through the duplicate copy on a 0 -> 9 wrap. */
const TIMER_DIGIT_CELLS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
/** Strip has 20 equal cells, so one digit step is 5% of the strip height. */
const TIMER_DIGIT_STEP = 100 / TIMER_DIGIT_CELLS.length;

/**
 * One odometer digit of the countdown card. The strip holds two copies of
 * 0-9 and rolls down one cell whenever the countdown digit drops, with a short
 * vertical blur like the reference countdown's motion blur. Under
 * prefers-reduced-motion it keeps/uses a plain CSS transform and snaps without
 * any GSAP tween or blur.
 */
function RollingDigit({
  value,
  slot,
}: {
  value: string;
  slot: "hours" | "minutes" | "seconds";
}) {
  const digit = Number(value);
  const indexRef = useRef(10 + digit);
  const previousRef = useRef(digit);
  const stripRef = useRef<HTMLSpanElement>(null);
  const tweenRef = useRef<gsap.core.Tween | null>(null);
  const mountedRef = useRef(false);
  // Constant style object: React never rewrites the strip's inline transform
  // after mount, so GSAP (or the reduced-motion branch) owns it while ticking.
  const [initialStyle] = useState(() => ({
    transform: `translateY(-${(10 + digit) * TIMER_DIGIT_STEP}%)`,
    // The odometer owns its transform (GSAP tween or reduced-motion snap);
    // never let a global CSS transition lag a digit behind the countdown.
    transition: "none",
  }));

  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const previous = previousRef.current;
    previousRef.current = digit;

    if (!mountedRef.current) {
      mountedRef.current = true;
      // Reduced motion: keep plain CSS, no GSAP. Write the transform for the
      // current digit in case the clock ticked between SSR and hydration.
      if (prefersReducedMotion()) {
        strip.style.transform = `translateY(-${indexRef.current * TIMER_DIGIT_STEP}%)`;
        return;
      }
      // Hand the SSR transform over to GSAP's yPercent model. Zeroing x/y as
      // well makes sure a matrix-parsed pixel offset can never stack on top of
      // the percentage roll (which would show the wrong digit in the window).
      strip.style.transform = "";
      gsap.set(strip, {
        x: 0,
        y: 0,
        xPercent: 0,
        yPercent: -indexRef.current * TIMER_DIGIT_STEP,
      });
      return;
    }

    if (previous === digit) return;

    // Countdown digits roll downward into the earlier cell. A 0 -> 9 wrap
    // walks into the first copy of the strip, so it never jumps backwards.
    const delta = (previous - digit + 10) % 10;
    let from = indexRef.current;
    tweenRef.current?.kill();
    if (from - delta < 0) {
      from += 10;
      if (!prefersReducedMotion()) {
        gsap.set(strip, { x: 0, y: 0, yPercent: -from * TIMER_DIGIT_STEP });
      }
    }
    const to = from - delta;
    indexRef.current = to;

    if (prefersReducedMotion()) {
      strip.style.removeProperty("filter");
      strip.style.transform = `translateY(-${to * TIMER_DIGIT_STEP}%)`;
      return;
    }

    tweenRef.current = gsap.fromTo(
      strip,
      { x: 0, y: 0, yPercent: -from * TIMER_DIGIT_STEP, filter: "blur(4px)" },
      {
        x: 0,
        y: 0,
        yPercent: -to * TIMER_DIGIT_STEP,
        filter: "blur(0px)",
        duration: 0.52,
        ease: "power3.out",
        overwrite: "auto",
      },
    );
  }, [digit]);

  useEffect(
    () => () => {
      tweenRef.current?.kill();
    },
    [],
  );

  return (
    <span
      aria-hidden="true"
      className="inline-flex h-[1.15em] w-[1ch] shrink-0 items-start justify-center overflow-hidden align-top"
    >
      <span
        ref={stripRef}
        data-timer-strip={slot}
        style={initialStyle}
        className="flex shrink-0 flex-col items-center will-change-transform"
      >
        {TIMER_DIGIT_CELLS.map((cell, index) => (
          <span
            key={index}
            className="flex h-[1.15em] w-[1ch] shrink-0 items-center justify-center leading-none"
          >
            {cell}
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * Reference-video countdown lockup adapted to ToTT's brand theme: the same
 * proportioned rounded card carrying two big lines ("New Update" / "release
 * In") with a timer pill layered on top, recolored from the site's dark /
 * orange / purple palette instead of the reference's monochrome white. Every
 * size below is in container-query units of the card width, mirroring the
 * reference's measured proportions (card 314×180, pill 240×59 at 20% from
 * top, pill radius ~1/6 height).
 */
function StripTimer({
  targetIso,
  serverNow,
  onDue,
}: {
  targetIso: string;
  serverNow: string;
  onDue?: () => void;
}) {
  const remaining = useCountdown(targetIso, serverNow, onDue);
  const clock = formatCountdownClock(remaining);
  const [hours = "00", minutes = "00", seconds = "00"] = clock.split(":");

  return (
    <div
      role="timer"
      aria-live="off"
      aria-label={`Next drop in ${hours} hours ${minutes} minutes ${seconds} seconds`}
      data-timer-root=""
      className="@container w-[clamp(136px,43vw,148px)] shrink-0 sm:w-full"
    >
      <div
        data-timer-card=""
        style={{
          border: "1px solid transparent",
          background:
            "radial-gradient(78% 95% at 8% 0%, rgba(255,152,0,0.42), transparent 58%) padding-box, radial-gradient(72% 90% at 96% 100%, rgba(168,85,247,0.48), transparent 60%) padding-box, linear-gradient(155deg, #22151a 0%, #130f19 48%, #1a1026 100%) padding-box, linear-gradient(135deg, #ffb300 0%, #ff9800 28%, #f59e0b 46%, #a855f7 100%) border-box",
          boxShadow:
            "0 18px 38px -14px rgba(0,0,0,0.95), 0 0 30px -12px rgba(168,85,247,0.65), 0 0 24px -14px rgba(255,152,0,0.7), inset 0 1px 0 rgba(255,255,255,0.08)",
        }}
        className="relative flex aspect-[314/180] w-full items-center justify-center overflow-hidden rounded-[12.7cqw]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 select-none font-sans"
        >
          <span
            data-timer-text="top"
            className="absolute inset-x-0 top-[9.7cqw] bg-gradient-to-r from-[#ffd493] via-[#ff9d1a] to-[#ff6a00] bg-clip-text text-center text-[13.1cqw] font-semibold leading-none tracking-[-0.015em] whitespace-nowrap text-transparent"
          >
            New Update
          </span>
          <span
            data-timer-text="bottom"
            className="absolute inset-x-0 top-[34.9cqw] bg-gradient-to-r from-[#ead9ff] via-[#c084fc] to-[#8b5cf6] bg-clip-text text-center text-[13.1cqw] font-semibold leading-none tracking-[-0.015em] whitespace-nowrap text-transparent"
          >
            release In
          </span>
        </div>

        <div
          aria-hidden="true"
          data-timer-pill=""
          data-timer-value={clock}
          style={{
            background:
              "linear-gradient(96deg, #ffb300 0%, #ff9800 36%, #f59e0b 64%, #b66df8 100%)",
            boxShadow:
              "0 8px 20px -6px rgba(255,152,0,0.55), 0 4px 14px -4px rgba(168,85,247,0.45), 0 2px 4px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.35), inset 0 -1px 0 rgba(0,0,0,0.18)",
          }}
          className="absolute left-1/2 top-[20.06cqw] z-10 inline-flex h-[18.8cqw] w-[76.4cqw] -translate-x-1/2 select-none items-center justify-center rounded-[5.1cqw] font-sans text-[10.9cqw] font-bold leading-none tabular-nums text-[#150e08]"
        >
          <span className="inline-flex items-center">
            {hours.split("").map((digit, index) => (
              <RollingDigit key={`hours-${index}`} value={digit} slot="hours" />
            ))}
          </span>
          <span className="mx-[0.34em] inline-flex h-[1.15em] items-center justify-center text-[#150e08]">
            :
          </span>
          <span className="inline-flex items-center">
            <RollingDigit value={minutes[0] ?? "0"} slot="minutes" />
            <RollingDigit value={minutes[1] ?? "0"} slot="minutes" />
          </span>
          <span className="mx-[0.34em] inline-flex h-[1.15em] items-center justify-center text-[#150e08]">
            :
          </span>
          <span className="inline-flex items-center">
            <RollingDigit value={seconds[0] ?? "0"} slot="seconds" />
            <RollingDigit value={seconds[1] ?? "0"} slot="seconds" />
          </span>
        </div>
      </div>
    </div>
  );
}

function PreviewModal({
  item,
  serverNow,
  onPlay,
  onClose,
}: {
  item: UpcomingPublicItem;
  serverNow: string;
  onPlay: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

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
        className="relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-white/10 bg-[#121116] text-white shadow-2xl outline-none sm:max-w-3xl sm:rounded-2xl"
      >
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close preview"
          className="absolute right-3 top-3 z-20 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-black/70 text-white transition-colors hover:bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800] focus-visible:ring-offset-2 focus-visible:ring-offset-[#121116] motion-safe:transition"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>

        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-start sm:gap-6 sm:p-6">
          <button
            type="button"
            onClick={onPlay}
            aria-label={`Watch ${item.title} trailer on ToTT`}
            className="group relative mx-auto block aspect-[9/16] w-[190px] flex-none overflow-hidden rounded-xl border border-white/15 bg-black shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800] focus-visible:ring-offset-2 focus-visible:ring-offset-[#121116] sm:mx-0 sm:w-[220px]"
          >
            <Image
              src={item.poster}
              alt={`${item.title} poster`}
              fill
              unoptimized
              sizes="220px"
              className="object-cover"
            />
            <span
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent"
            />
            <span
              aria-hidden="true"
              className="absolute left-1/2 top-1/2 inline-flex h-14 w-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#ff9800] text-black shadow-2xl transition-transform duration-200 group-hover:scale-110 motion-reduce:transition-none"
            >
              <Play className="h-6 w-6 fill-current" />
            </span>
            <span className="absolute inset-x-0 bottom-0 p-3 text-left text-[11px] font-bold uppercase tracking-[0.16em] text-white/90">
              Watch trailer on ToTT
            </span>
          </button>

          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2 pr-10">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[#ff9800]/40 bg-[#ff9800]/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-[#ffb74d]">
                <CalendarClock className="h-3 w-3" aria-hidden="true" />
                {premiereLabel(item.publishAt, nowMs)}
              </span>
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

            <div className="pt-1">
              <button
                type="button"
                onClick={onPlay}
                className="inline-flex items-center gap-2 rounded-lg bg-[#ff9800] px-5 py-2.5 text-sm font-extrabold text-black transition-colors hover:bg-[#ffa726] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#121116]"
              >
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                Watch trailer on ToTT
              </button>
            </div>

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
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * "Next on ToTT": Zee5-style premiere strip. The left block carries the brand
 * label and a live ticking countdown to the drop; the horizontal rail shows
 * 9:16 poster cards with a clean name + year caption. Any title opens an
 * accessible trailer preview. The strip hides itself when the queue is empty
 * and refreshes the moment a drop is due.
 */
export default function NextOnTott({ initial }: NextOnTottProps) {
  const router = useRouter();
  const [live, setLive] = useState<NextOnTottPayload | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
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
  const playing = playerId
    ? (items.find((item) => item.id === playerId) ?? null)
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
  const closePlayer = useCallback(() => setPlayerId(null), []);

  const playTrailer = useCallback((item: UpcomingPublicItem) => {
    // Warm the YouTube IFrame API during the click gesture so the default
    // ToTT player (ArcPlayer) can autoplay the trailer unmuted.
    void loadYouTubeApi().catch(() => {});
    setSelectedId(item.id);
    setPlayerId(item.id);
  }, []);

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
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:gap-5 md:gap-7 xl:gap-8">
          {/* Left column: ToTT wordmark above a reference-style countdown card */}
          <div className="flex items-center justify-between gap-2 sm:w-[160px] sm:shrink-0 sm:flex-col sm:items-start sm:justify-center sm:gap-4 md:w-[174px] lg:w-[188px] xl:w-[204px] xl:gap-5">
            <h2
              id="next-on-tott-heading"
              className="text-[20px] font-extrabold leading-[1.02] tracking-tight text-white min-[380px]:text-[22px] sm:text-[28px] xl:text-[32px]"
            >
              <span className="sm:block">Next on</span>{" "}
              <span className="text-[#ff9800] sm:block">ToTT</span>
            </h2>
            {active.nextPublishAt && (
              <StripTimer
                key={`${active.nextPublishAt}:${active.serverNow}`}
                targetIso={active.nextPublishAt}
                serverNow={active.serverNow}
                onDue={refreshStrip}
              />
            )}
          </div>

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
                const ariaLabel = `${item.title} (${item.year}) — ${premiereLabel(item.publishAt, nowMs)} at ${dropClockLabel(item.publishAt)}. Open preview.`;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={(event) => {
                      triggerRef.current = event.currentTarget;
                      setSelectedId(item.id);
                    }}
                    aria-label={ariaLabel}
                    className="group flex w-[132px] flex-none snap-start flex-col text-left focus-visible:outline-none sm:w-[148px] md:w-[166px] lg:w-[176px] xl:w-[190px]"
                  >
                    <div className="relative aspect-[9/16] w-full overflow-hidden rounded-lg border border-white/15 bg-white/5 shadow-lg ring-offset-2 ring-offset-[#0b0a0f] group-focus-visible:ring-2 group-focus-visible:ring-[#ff9800] motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:-translate-y-1">
                      <Image
                        src={item.poster}
                        alt=""
                        fill
                        unoptimized
                        sizes="(max-width: 640px) 132px, (max-width: 768px) 148px, (max-width: 1024px) 166px, (max-width: 1280px) 176px, 190px"
                        className="object-cover"
                      />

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
                      <h3 className="truncate text-sm font-semibold leading-snug text-white transition-colors group-hover:text-[#ff9800] group-focus-visible:text-[#ff9800] sm:text-[15px] xl:text-base">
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

      {playing && (
        <ArcPlayer
          key={`${playing.id}:${playing.trailerVideoId}`}
          youtubeId={playing.movieVideoId}
          trailerId={playing.trailerVideoId}
          title={playing.title}
          watchId={playing.id}
          poster={playing.poster}
          tags={playing.tags}
          initialMode="trailer"
          onClose={closePlayer}
        />
      )}

      {selected &&
        !playing &&
        typeof document !== "undefined" &&
        createPortal(
          <PreviewModal
            key={selected.id}
            item={selected}
            serverNow={active.serverNow}
            onPlay={() => playTrailer(selected)}
            onClose={closeModal}
          />,
          document.body,
        )}
    </section>
  );
}
