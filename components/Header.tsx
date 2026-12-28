'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { Search, Moon, Sun, ChevronDown, Menu, X } from 'lucide-react';
import InstallButton from './InstallButton';
import SearchOverlay from './SearchOverlay';

const MOBILE_LINKS = [
  { href: '/', label: 'Home' },
  { href: '/live', label: 'Live News' },
  { href: '/category/movies/index.html', label: 'Movies' },
  { href: '/category/series/index.html', label: 'Web Series' },
  { href: '/category/netflix/index.html', label: 'OTT' },
  { href: '/category/anime/index.html', label: 'Anime' },
  { href: '/category/2160p-HDR/index.html', label: '4K HDR' },
  { href: '/category/imdb/index.html', label: 'Top IMDb' },
];

const MOBILE_DOCS_LINKS = [
  { href: '/docs/whatsnew', label: "What's New" },
];

export default function Header() {
  const [theme, setTheme] = useState('dark');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const savedTheme = localStorage.getItem('theme') || 'dark';
    // Persisted theme can only be read after mount; the server always renders dark.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(savedTheme);
    document.documentElement.setAttribute('data-theme', savedTheme);
  }, []);

  const toggleTheme = () => {
    const newTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(newTheme);
    localStorage.setItem('theme', newTheme);
    document.documentElement.setAttribute('data-theme', newTheme);
  };

  // Ctrl/Cmd + K (or "/" inside the player) opens search.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setIsSearchOpen(true);
      }
    };
    const onOpenSearch = () => setIsSearchOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('tott:open-search', onOpenSearch);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('tott:open-search', onOpenSearch);
    };
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileOpen]);

  return (
    <>
      <header className="sticky top-0 z-50 px-4 sm:px-6 flex items-center justify-between bg-[var(--background)]/95 backdrop-blur-sm border-b border-[var(--border-color)] h-14">
        <div className="flex items-center gap-8 h-full">
          <Link href="/" className="flex items-center gap-0.5" aria-label="TOTT Home">
            <span className="text-[var(--logo-white)] text-3xl font-black tracking-tighter">T</span>
            <span className="text-[#ff9800] text-3xl font-black tracking-tighter">OTT</span>
          </Link>

          {/* Nav Links */}
          <nav className="hidden xl:flex items-center gap-5 text-sm font-semibold text-[var(--foreground)] h-full">
            <Link href="/" className="hover:text-[#ff9800] transition-colors py-4">Home</Link>
            <Link href="/live" className="flex items-center gap-1.5 hover:text-[#ff9800] transition-colors py-4">
              <span className="h-1.5 w-1.5 rounded-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.9)]" />
              Live News
            </Link>

            <div className="relative group h-full flex items-center">
              <button className="flex items-center gap-1 hover:text-[#ff9800] transition-colors py-4">
                Movies <ChevronDown className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#ff9800] transition-colors" />
              </button>
              <ul className="absolute top-full left-0 w-48 bg-[#1f1f1f] border border-[#333] rounded shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50 py-2 mt-0">
                <li><Link href="/category/movies/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Latest Movies</Link></li>
                <li><Link href="/category/hindi-movies/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Hindi Movies</Link></li>
                <li><Link href="/category/english-movies/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">English Movies</Link></li>
                <li><Link href="/#korean" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Korean Movies</Link></li>
                <li><Link href="/#hollywood" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Hollywood Movies</Link></li>
                <li><Link href="/#apna-haryana" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Apna Haryana</Link></li>
                <li><Link href="/#bold-animated-movies" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Bold Animated Movies</Link></li>
                <li><Link href="/#bollywood-classics" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Bollywood Classics</Link></li>
              </ul>
            </div>

            <div className="relative group h-full flex items-center">
              <button className="flex items-center gap-1 hover:text-[#ff9800] transition-colors py-4">
                Web Series <ChevronDown className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#ff9800] transition-colors" />
              </button>
              <ul className="absolute top-full left-0 w-48 bg-[#1f1f1f] border border-[#333] rounded shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50 py-2 mt-0">
                <li><Link href="/category/series/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Latest Episodes</Link></li>
                <li><Link href="/category/korean-series/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Korean</Link></li>
                <li><Link href="/category/drama-series/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Drama</Link></li>
                <li><Link href="/category/hindi-series/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Hindi Series</Link></li>
                <li><Link href="/category/english-series/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">English Series</Link></li>
              </ul>
            </div>

            <div className="relative group h-full flex items-center">
              <button className="flex items-center gap-1 hover:text-[#ff9800] transition-colors py-4">
                OTT <ChevronDown className="w-3.5 h-3.5 text-gray-400 group-hover:text-[#ff9800] transition-colors" />
              </button>
              <ul className="absolute top-full left-0 w-48 bg-[#1f1f1f] border border-[#333] rounded shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-50 py-2 mt-0">
                <li><Link href="/category/netflix/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Netflix</Link></li>
                <li><Link href="/category/amazon_prime_video/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Amazon Prime Video</Link></li>
                <li><Link href="/category/jiohotstar/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">JioHotstar</Link></li>
                <li><Link href="/category/disney/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Disney+</Link></li>
                <li><Link href="/category/apple_tv/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Apple TV+</Link></li>
                <li><Link href="/category/hbo_max/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">HBO Max</Link></li>
                <li><Link href="/category/hulu/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Hulu</Link></li>
                <li><Link href="/category/crave/index.html" className="block px-4 py-2 text-sm text-gray-200 hover:bg-[#ff9800] hover:text-black transition-colors">Crave</Link></li>
              </ul>
            </div>

            <Link href="/category/anime/index.html" className="hover:text-[#ff9800] transition-colors py-4">Anime</Link>
            <Link href="/category/2160p-HDR/index.html" className="hover:text-[#ff9800] transition-colors py-4">4K HDR</Link>
            <Link href="/category/imdb/index.html" className="hover:text-[#ff9800] transition-colors py-4">Top IMDb</Link>
            <Link href="/docs/whatsnew" className="hover:text-[#ff9800] transition-colors py-4">What&apos;s New</Link>
          </nav>
        </div>

        <div className="flex items-center gap-3 sm:gap-4 text-[var(--foreground)] h-full">
          {/* Install app (PWA) */}
          <InstallButton />
          {/* Search Icon */}
          <button onClick={() => setIsSearchOpen(true)} className="hover:text-[#ff9800] transition-colors focus:outline-none py-4" aria-label="Open search">
            <Search className="w-5 h-5" />
          </button>
          {/* Theme Toggle */}
          <button onClick={toggleTheme} className="hover:text-[#ff9800] transition-colors focus:outline-none py-4" aria-label="Toggle theme">
            {theme === 'dark' ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
          </button>
          {/* Mobile menu */}
          <button
            type="button"
            onClick={() => setMobileOpen((open) => !open)}
            className="xl:hidden hover:text-[#ff9800] transition-colors focus:outline-none py-4"
            aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={mobileOpen}
            aria-controls={mobileOpen ? 'mobile-site-nav' : undefined}
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {mobileOpen ? (
        <div
          id="mobile-site-nav"
          className="fixed inset-0 top-14 z-40 xl:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Site navigation"
        >
          <button
            type="button"
            className="absolute inset-0 h-full w-full cursor-default bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
            tabIndex={-1}
          />
          <nav
            aria-label="Mobile"
            className="absolute inset-y-0 right-0 flex w-[min(20rem,86vw)] flex-col gap-1 overflow-y-auto border-l border-[#2a2a2a] bg-[#0b0b0b] p-4 shadow-2xl"
          >
            <p className="px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#737373]">
              Browse
            </p>
            {MOBILE_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2.5 text-sm font-semibold text-[#ededed] transition-colors hover:bg-white/[0.06] hover:text-[#ff9800]"
              >
                {link.label}
              </Link>
            ))}
            <p className="px-3 pb-2 pt-4 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#737373]">
              Releases
            </p>
            {MOBILE_DOCS_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2.5 text-sm font-semibold text-[#ededed] transition-colors hover:bg-white/[0.06] hover:text-[#ff9800]"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      ) : null}

      {/* Search Overlay: full-screen Netflix-style, GSAP-driven */}
      {isSearchOpen && <SearchOverlay onClose={() => setIsSearchOpen(false)} />}
    </>
  );
}
