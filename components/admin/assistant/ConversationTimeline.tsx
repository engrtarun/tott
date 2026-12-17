"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { TimelineItem } from "@/lib/admin-assistant/timeline";

type Props = {
  items: TimelineItem[];
  scrollRef: React.RefObject<HTMLDivElement | null>;
  reduceMotion?: boolean;
};

type Tip = { text: string; top: number; left: number };

function queryMessage(scroller: HTMLDivElement, id: string): HTMLElement | null {
  try {
    return scroller.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
  } catch {
    return scroller.querySelector<HTMLElement>(`[data-message-id="${id}"]`);
  }
}

/**
 * WhatsApp/ChatGPT-style conversation minimap: one tick per admin prompt on
 * the right edge. Desktop hover expands a dark jump list with excerpts and a
 * tooltip with the full prompt; click scrolls to that message. Touch devices
 * can scrub the rail or open a bottom sheet, so it works without hover.
 */
export default function ConversationTimeline({ items, scrollRef, reduceMotion }: Props) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const jumpLockRef = useRef<{ id: string; until: number } | null>(null);
  const jumpTimerRef = useRef<number | null>(null);
  const openedAtRef = useRef(0);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    moved: boolean;
    hovered: string | null;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const dense = items.length > 16;
  const itemIndex = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
      setHoveredId(null);
      setTip(null);
    }, 160);
  }, [clearCloseTimer]);

  const computeActive = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller || items.length === 0) return;
    const lock = jumpLockRef.current;
    if (lock && Date.now() < lock.until) {
      setActiveId((current) => (current === lock.id ? current : lock.id));
      return;
    }
    if (lock) jumpLockRef.current = null;
    if (scroller.scrollTop <= 4) {
      setActiveId((current) => (current === items[0].id ? current : items[0].id));
      return;
    }
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 6) {
      const lastId = items[items.length - 1].id;
      setActiveId((current) => (current === lastId ? current : lastId));
      return;
    }
    const scrollerRect = scroller.getBoundingClientRect();
    const markerY = scrollerRect.top + Math.min(scrollerRect.height * 0.38, 280);
    let bestId = items[0]?.id ?? null;
    let bestTop = -Infinity;
    for (const item of items) {
      const element = queryMessage(scroller, item.id);
      if (!element) continue;
      const top = element.getBoundingClientRect().top;
      if (top <= markerY + 12 && top >= bestTop) {
        bestTop = top;
        bestId = item.id;
      }
    }
    if (bestId) setActiveId((current) => (current === bestId ? current : bestId));
  }, [items, scrollRef]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || items.length === 0) return;
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        computeActive();
      });
    };
    computeActive();
    scroller.addEventListener("scroll", schedule, { passive: true });
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    resize?.observe(scroller);
    const mutation =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(schedule)
        : null;
    mutation?.observe(scroller, { childList: true, subtree: true });
    return () => {
      scroller.removeEventListener("scroll", schedule);
      resize?.disconnect();
      mutation?.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [computeActive, items, scrollRef]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const releaseLock = () => {
      if (!jumpLockRef.current) return;
      jumpLockRef.current = null;
      computeActive();
    };
    scroller.addEventListener("wheel", releaseLock, { passive: true });
    scroller.addEventListener("touchstart", releaseLock, { passive: true });
    scroller.addEventListener("keydown", releaseLock);
    return () => {
      scroller.removeEventListener("wheel", releaseLock);
      scroller.removeEventListener("touchstart", releaseLock);
      scroller.removeEventListener("keydown", releaseLock);
    };
  }, [computeActive, scrollRef]);

  useEffect(() => {
    return () => {
      clearCloseTimer();
      if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
    };
  }, [clearCloseTimer]);

  const jumpTo = useCallback(
    (id: string) => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      const element = queryMessage(scroller, id);
      if (!element) return;
      const scrollerRect = scroller.getBoundingClientRect();
      const markerOffset = Math.max(24, Math.min(scrollerRect.height * 0.38, 280) - 24);
      const top =
        element.getBoundingClientRect().top - scrollerRect.top + scroller.scrollTop - markerOffset;
      const lockMs = reduceMotion ? 160 : 760;
      jumpLockRef.current = { id, until: Date.now() + lockMs };
      if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
      jumpTimerRef.current = window.setTimeout(() => {
        if (jumpLockRef.current?.id !== id) return;
        jumpLockRef.current = null;
        computeActive();
      }, lockMs + 60);
      scroller.scrollTo({
        top: Math.max(0, top),
        behavior: reduceMotion ? "auto" : "smooth",
      });
      setActiveId(id);
      setHoveredId(id);
    },
    [computeActive, reduceMotion, scrollRef],
  );

  function showTip(item: TimelineItem, row: HTMLElement) {
    setHoveredId(item.id);
    if (typeof window === "undefined") return;
    const rect = row.getBoundingClientRect();
    const top = Math.min(Math.max(rect.top + rect.height / 2, 88), window.innerHeight - 88);
    setTip({ text: item.fullText, top, left: rect.left - 12 });
  }

  function nearestIdFromPointer(clientY: number): string | null {
    const buttons = railRef.current?.querySelectorAll<HTMLElement>("[data-tick]");
    if (!buttons || buttons.length === 0) return null;
    let nearest: string | null = null;
    let nearestDistance = Infinity;
    buttons.forEach((button) => {
      const rect = button.getBoundingClientRect();
      const distance = Math.abs(clientY - (rect.top + rect.height / 2));
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = button.dataset.tick ?? null;
      }
    });
    return nearest;
  }

  function handleRailPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse") return;
    const target = event.target as HTMLElement;
    const tick = target.closest<HTMLElement>("[data-tick]");
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      moved: false,
      hovered: tick?.dataset.tick ?? null,
    };
    railRef.current?.setPointerCapture?.(event.pointerId);
    if (!tick) {
      openedAtRef.current = Date.now();
      setSheetOpen(true);
      setHoveredId(activeId);
    }
  }

  function handleRailPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientY - drag.startY) > 6) drag.moved = true;
    const nearest = nearestIdFromPointer(event.clientY);
    if (nearest) {
      drag.hovered = nearest;
      setHoveredId(nearest);
      if (drag.moved) setSheetOpen(true);
    }
  }

  function handleRailPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (drag.moved && drag.hovered) {
      suppressClickRef.current = true;
      jumpTo(drag.hovered);
      setSheetOpen(false);
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 80);
    }
  }

  function handleTickClick(id: string) {
    if (suppressClickRef.current) return;
    jumpTo(id);
    setSheetOpen(false);
  }

  if (items.length < 2) return null;

  const highlightedId = hoveredId ?? activeId;
  const railGap = dense ? 4 : items.length > 10 ? 8 : 14;

  return (
    <>
      <div
        ref={wrapperRef}
        className="pointer-events-none absolute right-0 top-1/2 z-30 -translate-y-1/2 sm:right-1"
        onMouseEnter={() => {
          clearCloseTimer();
          setOpen(true);
        }}
        onMouseLeave={scheduleClose}
        onFocusCapture={() => {
          clearCloseTimer();
          setOpen(true);
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setOpen(false);
            setHoveredId(null);
            setTip(null);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
            setHoveredId(null);
            setTip(null);
            setSheetOpen(false);
          }
        }}
      >
        <nav aria-label="Conversation timeline">
          <div
            ref={railRef}
            onPointerDown={handleRailPointerDown}
            onPointerMove={handleRailPointerMove}
            onPointerUp={handleRailPointerUp}
            onPointerCancel={() => {
              dragRef.current = null;
            }}
            className="pointer-events-auto flex max-h-[56vh] flex-col items-center overflow-y-auto rounded-full py-3 pr-1 [scrollbar-width:none] [touch-action:none] [&::-webkit-scrollbar]:hidden"
            style={{ gap: railGap }}
            aria-label="Jump between your messages"
          >
            {items.map((item) => {
              const active = item.id === activeId;
              const hovered = item.id === hoveredId;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tick={item.id}
                  onClick={() => {
                    if (suppressClickRef.current) return;
                    // Tapping the current tick on a phone has nowhere to jump —
                    // open the excerpt sheet instead so touch users can browse.
                    if (item.id === activeId && !sheetOpen) {
                      openedAtRef.current = Date.now();
                      setSheetOpen(true);
                      setHoveredId(item.id);
                      return;
                    }
                    handleTickClick(item.id);
                  }}
                  onMouseEnter={(event) => {
                    setHoveredId(item.id);
                    showTip(item, event.currentTarget);
                  }}
                  onMouseLeave={() => setHoveredId(activeId)}
                  onFocus={() => {
                    setOpen(true);
                    setHoveredId(item.id);
                  }}
                  aria-label={`Message ${item.index + 1}: ${item.preview}`}
                  aria-current={active ? "true" : undefined}
                  className="group flex h-[18px] w-6 shrink-0 items-center justify-end rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5b9dff]/70"
                >
                  <span
                    className={`block rounded-full transition-all duration-150 ${
                      active
                        ? "h-[3px] w-4 bg-[#5b9dff]"
                        : hovered
                          ? "h-[3px] w-3 bg-zinc-400"
                          : "h-[2.5px] w-2.5 bg-zinc-600 group-hover:bg-zinc-400"
                    }`}
                    aria-hidden
                  />
                </button>
              );
            })}
          </div>
        </nav>

        {open ? (
          <div
            className="pointer-events-auto absolute right-full top-1/2 mr-2 hidden max-h-[min(62vh,520px)] w-[252px] -translate-y-1/2 flex-col overflow-y-auto rounded-2xl border border-white/[0.08] bg-[#1b1b1e]/95 p-1.5 shadow-2xl backdrop-blur sm:flex"
            role="group"
            aria-label="Message excerpts"
            onMouseEnter={clearCloseTimer}
            onMouseLeave={() => {
              setHoveredId(activeId);
              setTip(null);
              scheduleClose();
            }}
          >
            {items.map((item) => {
              const active = item.id === activeId;
              const hovered = item.id === hoveredId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleTickClick(item.id)}
                  onMouseEnter={(event) => showTip(item, event.currentTarget)}
                  onFocus={(event) => showTip(item, event.currentTarget)}
                  className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[12.5px] leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5b9dff]/60 ${
                    active
                      ? "bg-white/[0.04] text-[#7db2ff]"
                      : hovered
                        ? "bg-white/[0.04] text-zinc-100"
                        : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100"
                  }`}
                  title={item.fullText}
                >
                  <span className="min-w-0 flex-1 truncate">{item.preview}</span>
                  <span
                    className={`h-[2px] shrink-0 rounded-full ${
                      active ? "w-4 bg-[#5b9dff]" : "w-3 bg-zinc-600"
                    }`}
                    aria-hidden
                  />
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {tip && itemIndex.get(hoveredId ?? "") ? (
        <div
          className="pointer-events-none fixed z-[80] w-[264px] -translate-x-full -translate-y-1/2 rounded-xl border border-white/[0.08] bg-[#2a2a2d] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-zinc-200 shadow-2xl"
          style={{ top: tip.top, left: tip.left }}
          role="tooltip"
        >
          {tip.text}
        </div>
      ) : null}

      {sheetOpen ? (
        <div
          className="fixed inset-0 z-[75] flex items-end sm:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Conversation timeline"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/65 backdrop-blur-sm"
            aria-label="Close conversation timeline"
            onClick={(event) => {
              // The tap that opens the sheet can emit a synthetic click on the
              // freshly mounted backdrop at the same coordinates — ignore it.
              if (Date.now() - openedAtRef.current < 400) {
                event.preventDefault();
                return;
              }
              setSheetOpen(false);
            }}
          />
          <div className="relative max-h-[60vh] w-full overflow-hidden rounded-t-3xl border-t border-white/[0.09] bg-[#17171a] shadow-2xl">
            <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-white/15" aria-hidden />
            <div className="flex items-center justify-between px-5 pb-2 pt-3">
              <div>
                <p className="text-sm font-medium text-zinc-100">Jump to a message</p>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  {items.length} prompt{items.length === 1 ? "" : "s"} in this chat
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                aria-label="Close conversation timeline"
                className="rounded-full p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.07] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5b9dff]/60"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <div className="max-h-[46vh] overflow-y-auto px-2 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
              {items.map((item) => {
                const active = item.id === highlightedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      jumpTo(item.id);
                      setSheetOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-left text-[13.5px] leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5b9dff]/60 ${
                      active ? "bg-white/[0.05] text-[#7db2ff]" : "text-zinc-300 active:bg-white/[0.05]"
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">{item.preview}</span>
                    <span
                      className={`h-[2.5px] shrink-0 rounded-full ${
                        active ? "w-4 bg-[#5b9dff]" : "w-3 bg-zinc-600"
                      }`}
                      aria-hidden
                    />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
