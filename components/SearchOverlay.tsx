'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { Search, X, ArrowLeft, Clock, Trash2, Film, SearchX } from 'lucide-react';
import { gsap, prefersReducedMotion } from '@/lib/gsap';
import type { SearchHit } from '@/app/api/search/route';

const RECENT_KEY = 'tott-recent-searches';
const DEBOUNCE_MS = 160;

function loadRecent(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string').slice(0, 8) : [];
  } catch {
    return [];
  }
}

function rememberSearch(term: string) {
  try {
    const next = [term, ...loadRecent().filter((v) => v.toLowerCase() !== term.toLowerCase())].slice(0, 8);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Storage full/blocked: recent searches are a nicety, not a requirement.
  }
}

function posterFor(hit: SearchHit): string | null {
  if (hit.poster) return hit.poster;
  if (/^[\w-]{11}$/.test(hit.id)) return `https://i.ytimg.com/vi/${hit.id}/hqdefault.jpg`;
  return null;
}

/** Wrap the matched part of a title in the accent colour. */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const index = text.toLowerCase().indexOf(q.toLowerCase());
  if (index < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, index)}
      <mark className="bg-transparent text-[#ff9800]">{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length)}
    </>
  );
}

/**
 * Full-screen Netflix-style search: instant debounced results, GSAP open/close
 * timelines, staggered poster grid, keyboard navigation, recent searches.
 * Replaces the old GET-form overlay that caused a full page reload.
 */
export default function SearchOverlay({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  // Mounted only after a click, so the lazy initializer never runs on the server.
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<string[]>(() => loadRecent());
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [status, setStatus] = useState<'loading' | 'done' | 'empty'>('loading');
  const [active, setActive] = useState(0);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const pulseRef = useRef<HTMLDivElement | null>(null);
  const closingRef = useRef(false);
  const requestRef = useRef(0);

  const trimmed = query.trim();

  // --- Open timeline (DOM only; no setState in the effect body) -------------
  useEffect(() => {
    inputRef.current?.focus();
    if (prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      const tl = gsap.timeline();
      tl.fromTo(backdropRef.current, { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'power2.out' })
        .fromTo(
          panelRef.current,
          { y: -34, opacity: 0, scale: 0.975 },
          { y: 0, opacity: 1, scale: 1, duration: 0.5, ease: 'power3.out' },
          '-=0.18',
        )
        .fromTo(
          '.search-anim',
          { y: -14, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.4, stagger: 0.05, ease: 'power3.out' },
          '-=0.3',
        );
    });
    return () => ctx.revert();
  }, []);

  // --- Debounced search -----------------------------------------------------
  useEffect(() => {
    const id = window.setTimeout(() => {
      const requestId = ++requestRef.current;
      setStatus('loading');
      const url = `/api/search?q=${encodeURIComponent(trimmed)}`;
      fetch(url)
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((data: { hits?: SearchHit[] }) => {
          if (requestId !== requestRef.current) return; // stale response
          const next = Array.isArray(data.hits) ? data.hits : [];
          setHits(next);
          setActive(0);
          setStatus(next.length > 0 ? 'done' : trimmed ? 'empty' : 'done');
        })
        .catch(() => {
          if (requestId !== requestRef.current) return;
          setHits([]);
          setActive(0);
          setStatus(trimmed ? 'empty' : 'done');
        });
    }, DEBOUNCE_MS);

    return () => window.clearTimeout(id);
  }, [trimmed]);

  // --- Staggered grid on every result change --------------------------------
  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid || prefersReducedMotion()) return;
    gsap.fromTo(
      grid.children,
      { opacity: 0, y: 26, scale: 0.96 },
      { opacity: 1, y: 0, scale: 1, duration: 0.42, stagger: 0.035, ease: 'power3.out', overwrite: true },
    );
  }, [hits, status]);

  // --- Loading pulse --------------------------------------------------------
  useLayoutEffect(() => {
    const pulse = pulseRef.current;
    if (status !== 'loading' || !pulse || prefersReducedMotion()) return;
    const tween = gsap.fromTo(
      pulse,
      { xPercent: -100 },
      { xPercent: 100, duration: 0.85, ease: 'power1.inOut', repeat: -1 },
    );
    return () => {
      tween.kill();
    };
  }, [status]);

  // --- Close (animated) -----------------------------------------------------
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (prefersReducedMotion()) {
      onClose();
      return;
    }
    const tl = gsap.timeline({ onComplete: onClose });
    tl.to(panelRef.current, { y: -24, opacity: 0, scale: 0.98, duration: 0.28, ease: 'power2.in' }).to(
      backdropRef.current,
      { opacity: 0, duration: 0.26, ease: 'power2.in' },
      '<',
    );
  }, [onClose]);

  // --- Body scroll lock -----------------------------------------------------
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const openHit = useCallback(
    (hit: SearchHit) => {
      if (trimmed) rememberSearch(trimmed);
      onClose();
      router.push(`/movie/${hit.id}`);
    },
    [trimmed, onClose, router],
  );

  const runRecent = useCallback((term: string) => {
    setQuery(term);
    inputRef.current?.focus();
  }, []);

  // --- Keyboard: Esc close, ↑↓ navigate, Enter open --------------------------
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);

      if (event.key === 'Escape') {
        event.preventDefault();
        // Keep the player's global Escape handler from closing underneath.
        event.stopPropagation();
        requestClose();
        return;
      }
      if (hits.length === 0) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActive((index) => Math.min(hits.length - 1, index + 1));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((index) => Math.max(0, index - 1));
      } else if (event.key === 'Enter' && (typing || document.activeElement === inputRef.current)) {
        event.preventDefault();
        const hit = hits[active];
        if (hit) openHit(hit);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [hits, active, requestClose, openHit]);

  const clearRecent = () => {
    setRecent([]);
    try {
      localStorage.removeItem(RECENT_KEY);
    } catch {
      // Ignore: nothing to clear if storage is unavailable.
    }
  };

  const showTopSearches = trimmed.length === 0;

  // Portal out of <header>: its backdrop-blur makes the header a containing
  // block for fixed descendants, which would trap this overlay inside the
  // 56px bar instead of covering the viewport.
  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[200]" role="dialog" aria-modal="true" aria-label="Search TOTT">
      {/* Backdrop */}
      <div ref={backdropRef} className="absolute inset-0 bg-black/96 backdrop-blur-md" onClick={requestClose} />

      {/* Panel */}
      <div
        ref={panelRef}
        className="relative h-full overflow-y-auto overscroll-contain pb-24"
        onClick={(event) => {
          // Click on empty panel space closes, like Netflix.
          if (event.target === event.currentTarget) requestClose();
        }}
      >
        {/* Top bar */}
        <div className="sticky top-0 z-10 bg-gradient-to-b from-black via-black/95 to-transparent pt-5 pb-4 px-4 md:px-10">
          <div className="mx-auto max-w-6xl flex items-center gap-3 md:gap-5 search-anim">
            <button
              onClick={requestClose}
              aria-label="Close search"
              className="flex-none p-2 rounded-full text-white/80 hover:text-[#ff9800] hover:bg-white/10 transition-colors"
            >
              <ArrowLeft className="w-6 h-6" />
            </button>

            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(event) => {
                  // Flip to loading in the handler (not the effect) so the
                  // heading never shows the previous result count during the
                  // debounce window.
                  setQuery(event.target.value);
                  setStatus('loading');
                }}
                placeholder="Movies, web series, actors, directors…"
                autoComplete="off"
                spellCheck={false}
                aria-label="Search"
                className="w-full bg-[#141414] border border-[#333] focus:border-[#ff9800] text-white placeholder-gray-500 rounded-lg py-3.5 pl-12 pr-12 text-base md:text-lg outline-none transition-colors"
              />
              {query && (
                <button
                  onClick={() => setQuery('')}
                  aria-label="Clear query"
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Loading pulse: yellow → purple sweep */}
          <div className="mx-auto max-w-6xl mt-3 h-[3px] overflow-hidden rounded-full bg-white/5">
            <div
              ref={pulseRef}
              className={`h-full w-1/2 rounded-full bg-gradient-to-r from-[#ff9800] via-[#f59e0b] to-[#a855f7] ${
                status === 'loading' ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </div>

          {/* Recent searches */}
          {showTopSearches && recent.length > 0 && (
            <div className="mx-auto max-w-6xl mt-4 search-anim">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                  Recent searches
                </span>
                <button
                  onClick={clearRecent}
                  className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[#ff9800] transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recent.map((term) => (
                  <button
                    key={term}
                    onClick={() => runRecent(term)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#333] bg-[#141414] px-3 py-1.5 text-sm text-gray-200 hover:border-[#ff9800] hover:text-[#ff9800] transition-colors"
                  >
                    <Clock className="w-3.5 h-3.5 text-gray-500" />
                    {term}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Results */}
        <div className="mx-auto max-w-6xl px-4 md:px-10">
          <h2 className="search-anim text-sm font-bold uppercase tracking-wider text-[var(--text-muted)] mb-4">
            {showTopSearches
              ? 'Top searches'
              : status === 'loading'
                ? 'Searching…'
                : `${hits.length} result${hits.length === 1 ? '' : 's'}`}
          </h2>

          {status === 'empty' ? (
            <div className="search-anim flex flex-col items-center justify-center gap-3 py-20 text-center">
              <SearchX className="w-12 h-12 text-[#a855f7]" />
              <p className="text-lg font-bold text-white">“{trimmed}” ke liye kuch nahi mila</p>
              <p className="text-sm text-[var(--text-muted)]">
                Title, actor ya director se try karo — jaise “Akshay Kumar” ya “Hera Pheri”.
              </p>
            </div>
          ) : hits.length > 0 ? (
            <div
              ref={gridRef}
              className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-x-4 gap-y-6"
            >
              {hits.map((hit, index) => {
                const src = posterFor(hit);
                return (
                  <button
                    key={hit.id}
                    onClick={() => openHit(hit)}
                    onMouseEnter={() => setActive(index)}
                    onFocus={() => setActive(index)}
                    aria-current={index === active}
                    className={`group text-left rounded-lg overflow-hidden transition-shadow ${
                      index === active ? 'ring-2 ring-[#ff9800]' : 'ring-1 ring-white/5'
                    }`}
                  >
                    <div className="relative aspect-[2/3] w-full bg-[#18151b]">
                      {src ? (
                        <Image
                          src={src}
                          alt={hit.title}
                          fill
                          unoptimized
                          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 16vw"
                          className="object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-gray-500">
                          <Film className="w-8 h-8" />
                          <span className="text-[10px] font-bold uppercase">No poster</span>
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
                      <span className="absolute top-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-extrabold uppercase text-[#f59e0b]">
                        {hit.quality || 'HD'}
                      </span>
                      <div className="absolute inset-x-0 bottom-0 p-2 opacity-0 group-hover:opacity-100 transition-opacity">
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-white/80">
                          {hit.matchedOn === 'title' ? hit.genre || 'Movie' : `Match: ${hit.matchedOn}`}
                        </span>
                      </div>
                    </div>
                    <div className="px-1 py-2">
                      <h3 className="text-[13px] font-bold text-white line-clamp-2 leading-snug">
                        <Highlight text={hit.title} query={trimmed} />
                      </h3>
                      <p className="text-[11px] text-[var(--text-muted)] mt-0.5">{hit.year}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Keyboard hints */}
          <p className="search-anim mt-8 hidden md:block text-[11px] text-white/35">
            ↑ ↓ navigate · Enter open · Esc close
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}