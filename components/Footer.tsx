'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowUp } from 'lucide-react';

const BROWSE_LINKS = [
  { label: 'Home', href: '/' },
  { label: 'Latest Movies', href: '/category/movies/index.html' },
  { label: 'Hindi Movies', href: '/category/hindi-movies/index.html' },
  { label: 'Web Series', href: '/category/series/index.html' },
  { label: 'Anime', href: '/category/anime/index.html' },
  { label: '4K HDR', href: '/category/2160p-HDR/index.html' },
  { label: 'Top IMDb', href: '/category/imdb/index.html' },
];

const QUICK_LINKS = [
  { label: 'About Us', href: '/about/index.html' },
  { label: 'Contact Us', href: '/contact/index.html' },
  { label: 'DMCA', href: '/dmca/index.html' },
  { label: 'Privacy Policy', href: '/privacy-policy/index.html' },
];

const FORMAT_BADGES = ['HD', '4K', 'HDR'];

function scrollToTop() {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
}

export default function Footer() {
  return (
    <footer className="mt-16 border-t border-[var(--border-color)] bg-[var(--footer-bg)]">
      {/* Brand accent hairline: orange → purple, same sweep as the loading bar */}
      <div
        aria-hidden="true"
        className="h-px bg-gradient-to-r from-transparent via-[#ff9800]/50 to-[#a855f7]/40"
      />

      <div className="max-w-6xl mx-auto px-6 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr] gap-10 text-left">
        {/* Brand */}
        <div className="flex flex-col items-start gap-3">
          <Link href="/" className="flex items-center gap-0.5" aria-label="TOTT Home">
            <span className="text-[var(--logo-white)] text-3xl font-black tracking-tighter">T</span>
            <span className="text-[#ff9800] text-3xl font-black tracking-tighter">OTT</span>
          </Link>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed max-w-[260px]">
            Your one-stop destination for movies, web series and anime in HD, 4K and HDR.
          </p>
          <div className="flex gap-1.5" aria-hidden="true">
            {FORMAT_BADGES.map((badge) => (
              <span
                key={badge}
                className="rounded border border-white/10 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[var(--text-muted)]"
              >
                {badge}
              </span>
            ))}
          </div>
        </div>

        {/* Browse — the real catalog routes from the header */}
        <nav aria-label="Browse">
          <h4 className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">
            Browse
          </h4>
          <ul className="mt-4 flex flex-col gap-2.5">
            {BROWSE_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="text-sm text-gray-300 hover:text-[#ff9800] transition-colors rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9800]"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/* Quick Links — vertical, no mid-word wrapping */}
        <nav aria-label="Quick Links">
          <h4 className="text-[11px] font-bold uppercase tracking-[0.18em] text-[var(--text-muted)]">
            Quick Links
          </h4>
          <ul className="mt-4 flex flex-col gap-2.5">
            {QUICK_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="text-sm text-gray-300 hover:text-[#ff9800] transition-colors rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9800]"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      {/* Bottom bar: one line, back-to-top on the right */}
      <div className="border-t border-[var(--border-color)]">
        <div className="max-w-6xl mx-auto px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-[11px] font-semibold text-[var(--text-muted)]">
          <p>© 2026 TOTT · All rights reserved — Made by the TOTT Team</p>
          <button
            type="button"
            onClick={scrollToTop}
            aria-label="Back to top"
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-color)] px-3 py-1.5 transition-colors hover:border-[#ff9800] hover:text-[#ff9800] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9800]"
          >
            <ArrowUp className="w-3 h-3" aria-hidden="true" />
            Top
          </button>
        </div>
      </div>
    </footer>
  );
}
