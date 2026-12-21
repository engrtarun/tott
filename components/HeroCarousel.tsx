'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Play, Volume2, VolumeX, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import Link from 'next/link';
import type { HeroItem } from '@/lib/hero-types';

function embedUrl(videoId: string) {
  const params = new URLSearchParams({
    autoplay: '1',
    mute: '1',
    controls: '0',
    loop: '1',
    playlist: videoId,
    playsinline: '1',
    modestbranding: '1',
    rel: '0',
    iv_load_policy: '3',
    disablekb: '1',
    fs: '0',
    enablejsapi: '1',
    color: 'white',
  });
  // youtube-nocookie.com serves the player without the tracking-cookie dance,
  // which is what trips YouTube's "Sign in to confirm you're not a bot" gate
  // on privacy-hardened browsers (Brave Shields, strict cookie blocking).
  return `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
}

export default function HeroCarousel({ items }: { items: HeroItem[] }) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isMuted, setIsMuted] = useState(true);
  // Per-video load tracking: one shared flag made every slide's glow and
  // fade-in depend on whichever iframe happened to load first.
  const [loadedIds, setLoadedIds] = useState<Set<string>>(new Set());
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  // Swipe logic states
  const [touchStart, setTouchStart] = useState<number | null>(null);
  const [touchEnd, setTouchEnd] = useState<number | null>(null);
  const minSwipeDistance = 50;

  const handleNext = useCallback(() => {
    setIsMuted(true);
    setCurrentIndex((prev) => (prev + 1) % items.length);
  }, [items.length]);

  const handlePrev = () => {
    setIsMuted(true);
    setCurrentIndex((prev) => (prev - 1 + items.length) % items.length);
  };

  const goTo = (index: number) => {
    if (index === currentIndex) return;
    setIsMuted(true);
    setCurrentIndex(index);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    setTouchEnd(null);
    setTouchStart(e.targetTouches[0].clientX);
  };

  const onTouchMove = (e: React.TouchEvent) => {
    setTouchEnd(e.targetTouches[0].clientX);
  };

  const onTouchEnd = () => {
    if (!touchStart || !touchEnd) return;
    const distance = touchStart - touchEnd;
    const isLeftSwipe = distance > minSwipeDistance;
    const isRightSwipe = distance < -minSwipeDistance;
    if (isLeftSwipe) {
      handleNext();
    }
    if (isRightSwipe) {
      handlePrev();
    }
  };

  // Every new trailer starts muted (autoplay-safe) and fades in once ready.
  // The reset lives in the navigation helpers above so changing slides does not
  // trigger a cascading setState from an effect.
  const sendPlayerCommand = useCallback((func: string, args: unknown[] = []) => {
    iframeRef.current?.contentWindow?.postMessage(
      JSON.stringify({ event: 'command', func, args }),
      '*',
    );
  }, []);

  // YouTube shows its end screen (video suggestions) as soon as a trailer
  // finishes. Restart two seconds before that so the suggestions never appear,
  // even when the visitor unmuted the trailer and auto-slide is paused. The
  // timer repeats because the trailer loops and would otherwise end again.
  useEffect(() => {
    const currentId = items[currentIndex]?.trailer.youtubeId ?? '';
    if (!currentId || !loadedIds.has(currentId)) return;
    const seconds = items[currentIndex]?.trailer.durationSeconds ?? 0;
    if (seconds < 8) return;

    const timer = setInterval(() => {
      sendPlayerCommand('seekTo', [0, true]);
      sendPlayerCommand('playVideo');
    }, Math.max(3000, (seconds - 2) * 1000));

    return () => clearInterval(timer);
  }, [currentIndex, loadedIds, items, sendPlayerCommand]);

  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    sendPlayerCommand(next ? 'mute' : 'unMute');
  };

  // Auto-slide every 30 seconds if muted
  useEffect(() => {
    if (!isMuted) return; // If unmuted, let the user watch the full trailer without interrupting

    const timer = setInterval(() => {
      handleNext();
    }, 30000);
    return () => clearInterval(timer);
  }, [currentIndex, isMuted, handleNext]);

  if (items.length === 0) return null;
  const currentItem = items[currentIndex] ?? items[0];
  const currentVideoId = currentItem.trailer.youtubeId;
  const frameLoaded = loadedIds.has(currentVideoId);

  const markLoaded = (videoId: string) =>
    setLoadedIds((prev) => (prev.has(videoId) ? prev : new Set(prev).add(videoId)));

  return (
    <div 
      className="relative w-full flex flex-col md:block md:h-[80vh] lg:h-[85vh] bg-[#0a0a0a] overflow-hidden group"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      
      {/* Video Container (16:9 on mobile, absolute full-screen on desktop) */}
      <div className="relative w-full aspect-video md:absolute md:inset-0 md:h-full md:aspect-auto z-10 bg-black" style={{ backgroundImage: 'radial-gradient(circle at 30% 40%, #2a1a10 0%, #000000 60%)' }}>
        {items.map((item, index) => (
          <div
            key={item.id}
            className={`absolute inset-0 transition-opacity duration-1000 ease-in-out ${
              index === currentIndex ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
            }`}
          >
            {/* Ambient Mode Glow (blurred trailer still, all screens) */}
            <div
              aria-hidden="true"
              className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[140%] h-[160%] bg-cover bg-center blur-[60px] saturate-[1.5] pointer-events-none transition-opacity duration-700 ${
                loadedIds.has(item.trailer.youtubeId) ? 'opacity-80' : 'opacity-0'
              }`}
              style={{
                backgroundImage: `url(${
                  item.poster ||
                  `https://i.ytimg.com/vi/${item.trailer.youtubeId}/hqdefault.jpg`
                })`,
              }}
            />

            {/* Main YouTube trailer */}
            {index === currentIndex && item.trailer.youtubeId ? (
              <iframe
                key={item.trailer.youtubeId}
                ref={iframeRef}
                src={embedUrl(item.trailer.youtubeId)}
                title={`${item.title} — official trailer`}
                aria-hidden="true"
                tabIndex={-1}
                allow="autoplay; encrypted-media; picture-in-picture"
                referrerPolicy="origin"
                onLoad={() => markLoaded(item.trailer.youtubeId)}
                className={`yt-hero-frame transition-opacity duration-700 ${
                  loadedIds.has(item.trailer.youtubeId) ? 'opacity-100' : 'opacity-0'
                }`}
              />
            ) : null}
          </div>
        ))}

        {/* Ambient edge bleed: the current trailer's colours washing out from
            behind the video (masked centre keeps the picture crisp). Sits above
            the video and the darkening gradients, below the content. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 z-[25] pointer-events-none blur-[40px] saturate-[1.6] scale-110 transition-opacity duration-700"
          style={{
            backgroundImage: `url(${
              currentItem.poster ||
              `https://i.ytimg.com/vi/${currentVideoId}/hqdefault.jpg`
            })`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            mixBlendMode: 'screen',
            opacity: frameLoaded ? 0.5 : 0,
            WebkitMaskImage:
              'radial-gradient(ellipse 70% 60% at 50% 50%, transparent 55%, black 100%)',
            maskImage:
              'radial-gradient(ellipse 70% 60% at 50% 50%, transparent 55%, black 100%)',
          }}
        />
        
        {/* Desktop Gradients inside video container */}
        <div className="absolute inset-0 z-20 bg-gradient-to-r from-[#0a0a0a] via-[#0a0a0a]/40 to-transparent pointer-events-none hidden md:block" />
        <div className="absolute inset-0 z-20 bg-gradient-to-t from-[#0a0a0a] via-transparent to-transparent pointer-events-none hidden md:block" />
        <div className="absolute top-0 left-0 w-full h-32 z-20 bg-gradient-to-b from-black/80 to-transparent pointer-events-none hidden md:block" />
        
        {/* Mobile Gradient */}
        <div className="absolute inset-0 z-20 bg-gradient-to-t from-[#0a0a0a] via-transparent to-transparent pointer-events-none md:hidden" />



        {/* U/A Badge */}
        <div className="absolute top-2 left-2 md:top-8 md:left-12 lg:left-20 z-30">
          <div className="border border-[#ff9800]/60 bg-black/60 text-[#ff9800] px-1.5 py-0.5 md:px-2 md:py-0.5 text-[8px] md:text-xs font-bold rounded-sm backdrop-blur-md inline-block shadow-lg">
            {currentItem.certification}
          </div>
        </div>

        {/* Mobile Left/Right Navigation Buttons */}
        <button 
          onClick={handlePrev}
          className="absolute left-2 top-1/2 -translate-y-1/2 z-30 md:hidden w-8 h-8 rounded-full bg-black/40 backdrop-blur-sm border border-white/20 flex items-center justify-center text-white"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <button 
          onClick={handleNext}
          className="absolute right-2 top-1/2 -translate-y-1/2 z-30 md:hidden w-8 h-8 rounded-full bg-black/40 backdrop-blur-sm border border-white/20 flex items-center justify-center text-white"
        >
          <ChevronRight className="w-5 h-5" />
        </button>

        {/* Mobile Mute Button */}
        <div className="absolute right-2 bottom-2 md:hidden z-30">
          <button 
            onClick={toggleMute}
            aria-label={isMuted ? 'Unmute trailer' : 'Mute trailer'}
            className="w-8 h-8 rounded-full border border-white/30 bg-black/40 backdrop-blur-sm flex items-center justify-center text-white"
          >
            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Content Container (Below video on mobile, absolute over video on desktop) */}
      <div className="relative md:absolute md:inset-0 z-30 flex flex-col justify-end px-4 py-4 md:px-12 lg:px-20 md:pb-24">
        <div className="w-full md:w-2/3 lg:w-1/2 flex flex-col gap-2 md:gap-4 transition-all duration-700 translate-y-0 opacity-100" key={currentIndex}>
          
          {/* Badge */}
          <div className="flex items-center gap-2">
            <span className="bg-[#ff9800] text-black text-[10px] md:text-xs font-bold px-2 py-1 rounded-sm uppercase tracking-wider">
              {currentItem.badge}
            </span>
            <span className="text-white text-xs md:text-sm font-semibold hidden md:inline-block">TOTT original</span>
          </div>

          {/* Title */}
          <h1 className="text-3xl md:text-6xl lg:text-7xl font-black text-white uppercase tracking-tighter drop-shadow-2xl leading-none">
            {currentItem.title}
          </h1>

          {/* Genres */}
          <div className="text-gray-300 text-xs md:text-sm font-medium">
            {currentItem.genre}
          </div>

          {/* Branding (Production) */}
          <div className="text-gray-400 text-[10px] md:text-sm font-medium uppercase tracking-widest mt-1">
            {currentItem.description}
          </div>

          {/* Buttons */}
          <div className="flex flex-wrap items-center gap-3 md:gap-4 mt-2 md:mt-4">
            <Link 
              href={`/movie/${currentItem.id}`}
              className="flex items-center justify-center gap-1.5 md:gap-2 bg-[#ff9800] hover:bg-[#e68a00] text-black px-4 md:px-8 py-2 md:py-2.5 rounded text-sm md:text-base font-bold transition-colors shadow-lg"
            >
              <Play className="w-4 h-4 md:w-5 md:h-5 fill-black" />
              Play
            </Link>
            <Link
              href={`/movie/${currentItem.id}`}
              className="flex items-center justify-center gap-2 bg-[#2f2f2f]/80 hover:bg-[#404040]/90 text-white px-3 md:px-6 py-2 md:py-2.5 rounded text-sm md:text-base font-bold transition-colors backdrop-blur-sm border border-white/10"
            >
              More Info
            </Link>
            <button className="flex items-center justify-center gap-1 text-white/90 hover:text-white px-2 py-2 rounded text-sm md:text-base font-bold transition-colors group">
              <Plus className="w-5 h-5 group-hover:scale-110 transition-transform" />
              <span className="hidden md:inline-block">Add to My List</span>
            </button>
          </div>
        </div>
      </div>

      {/* Desktop Controls (Right Bottom) */}
      <div className="hidden md:flex absolute right-12 lg:right-20 bottom-24 z-30 items-center gap-4 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
        <button 
          onClick={toggleMute}
          aria-label={isMuted ? 'Unmute trailer' : 'Mute trailer'}
          className="w-12 h-12 rounded-full border border-white/30 bg-black/40 backdrop-blur-sm flex items-center justify-center text-white hover:bg-white/20 transition-colors"
        >
          {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
        </button>
        <div className="flex items-center gap-2">
          <button 
            onClick={handlePrev}
            className="w-12 h-12 rounded bg-black/40 backdrop-blur-sm border border-white/30 flex items-center justify-center text-white hover:bg-white/20 transition-colors"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          <button 
            onClick={handleNext}
            className="w-12 h-12 rounded bg-black/40 backdrop-blur-sm border border-white/30 flex items-center justify-center text-white hover:bg-white/20 transition-colors"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        </div>
      </div>

      {/* Pagination Dots (Bottom Center on desktop, below content on mobile) */}
      <div className="relative md:absolute md:bottom-6 left-0 w-full flex items-center justify-center gap-2 pb-4 pt-2 md:pb-0 md:pt-0 z-30">
        {items.map((_, index) => (
          <button
            key={index}
            onClick={() => goTo(index)}
            className={`transition-all duration-300 ${
              index === currentIndex 
                ? 'w-6 md:w-10 h-1 md:h-1.5 bg-[#ff9800] md:bg-white rounded-full' 
                : 'w-1 md:w-1.5 h-1 md:h-1.5 bg-gray-600 md:bg-white/40 hover:bg-white/70 rounded-full'
            }`}
          />
        ))}
      </div>
    </div>
  );
}
