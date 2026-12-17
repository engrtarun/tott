"use client";

import { useEffect, useRef } from "react";
import { ExternalLink, Gauge, Globe, Search, X } from "lucide-react";
import type { AssistantSource } from "@/lib/admin-assistant/types";
import Favicon from "./Favicon";
import { useGsapEffect } from "./use-gsap";

type Props = {
  sources: AssistantSource[];
  /** 0-based index highlighted from an inline citation click. */
  activeIndex: number | null;
  onSelect: (index: number) => void;
  onSwitchToContext?: () => void;
  onClose?: () => void;
  reduceMotion?: boolean;
};

function formatSourceDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/** DeepSeek-style right-side "Search results" panel with numbered source cards. */
export default function SourcesPanel({
  sources,
  activeIndex,
  onSelect,
  onSwitchToContext,
  onClose,
  reduceMotion,
}: Props) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useGsapEffect(
    panelRef,
    (gsap, root) => {
      const cards = root.querySelectorAll<HTMLElement>('[data-gsap="source-card"]');
      if (cards.length === 0) return;
      const tween = gsap.fromTo(
        cards,
        { opacity: 0, y: 12, rotateX: -8 },
        {
          opacity: 1,
          y: 0,
          rotateX: 0,
          duration: 0.32,
          stagger: 0.035,
          ease: "power2.out",
          clearProps: "transform",
        },
      );
      return () => tween.kill();
    },
    [sources],
    !reduceMotion,
  );

  useEffect(() => {
    if (activeIndex === null) return;
    const scroller = listRef.current;
    if (!scroller) return;
    const target = scroller.querySelector<HTMLElement>(`[data-source-index="${activeIndex}"]`);
    target?.scrollIntoView({
      block: "nearest",
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [activeIndex, reduceMotion, sources]);

  return (
    <div ref={panelRef} className="flex h-full min-h-0 flex-col bg-[#0b0b0d]">
      <div className="flex items-start justify-between gap-2 px-4 pb-2 pt-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-500">
            <Globe className="h-3 w-3" aria-hidden />
            Search results
          </div>
          <p className="mt-0.5 text-[11px] text-zinc-600">
            {sources.length} web page{sources.length === 1 ? "" : "s"} cited by this reply
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onSwitchToContext ? (
            <button
              type="button"
              onClick={onSwitchToContext}
              aria-label="Switch to context inspector"
              title="Context inspector"
              className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
            >
              <Gauge className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close sources panel"
              className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 xl:hidden"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-5 pt-1"
        style={{ perspective: "900px" }}
      >
        {sources.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-3 py-12 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-zinc-500">
              <Search className="h-4 w-4" aria-hidden />
            </span>
            <p className="mt-3 text-xs text-zinc-400">No sources captured for this reply.</p>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-600">
              Web sources appear here when a reply uses web search or page fetches.
            </p>
          </div>
        ) : (
          <ol className="space-y-2">
            {sources.map((source, index) => {
              const active = activeIndex === index;
              return (
                <li
                  key={source.url}
                  data-source-index={index}
                  data-gsap="source-card"
                  className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3 transition-colors hover:border-white/[0.14] hover:bg-white/[0.04] data-[active=true]:border-[#ff9800]/45 data-[active=true]:bg-[#ff9800]/[0.06]"
                  data-active={active ? "true" : "false"}
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className={`mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-semibold ring-1 ${
                        active
                          ? "bg-[#ff9800]/20 text-[#ffb74d] ring-[#ff9800]/40"
                          : "bg-white/[0.06] text-zinc-300 ring-white/[0.06]"
                      }`}
                      aria-label={`Source ${index + 1}`}
                    >
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
                        <Favicon
                          domain={source.domain}
                          className="h-3.5 w-3.5 shrink-0 rounded-full bg-[#1b1b20] object-cover ring-1 ring-white/10"
                        />
                        <span className="truncate">{source.domain}</span>
                        {source.date ? (
                          <>
                            <span aria-hidden>·</span>
                            <span className="shrink-0">{formatSourceDate(source.date)}</span>
                          </>
                        ) : null}
                        {source.kind === "page" || source.source ? (
                          <span className="ml-auto shrink-0 rounded bg-white/[0.05] px-1 py-px font-mono text-[9px] uppercase tracking-wider text-zinc-500">
                            {source.kind === "page" ? "page" : source.source}
                          </span>
                        ) : null}
                      </div>
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        onClick={() => onSelect(index)}
                        className="mt-1 block rounded text-[12.5px] font-medium leading-snug text-zinc-100 decoration-[#ff9800]/50 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
                      >
                        {source.title}
                      </a>
                      {source.snippet ? (
                        <p className="mt-1 line-clamp-3 text-[11.5px] leading-relaxed text-zinc-400">
                          {source.snippet}
                        </p>
                      ) : null}
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[9.5px] text-zinc-600">
                          {source.url.replace(/^https?:\/\//, "").slice(0, 54)}
                        </span>
                        <a
                          href={source.url}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          aria-label={`Open source ${index + 1} in a new tab`}
                          className="inline-flex shrink-0 items-center gap-1 rounded text-[10.5px] text-zinc-500 transition-colors hover:text-[#ff9800] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
                        >
                          Open
                          <ExternalLink className="h-3 w-3" aria-hidden />
                        </a>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
