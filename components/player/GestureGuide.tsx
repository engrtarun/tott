'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  FastForward,
  Gauge,
  MoveHorizontal,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sun,
  Volume2,
  X,
  ZoomIn,
} from 'lucide-react';

type GuideStep = {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
  accent: string;
  icon: React.ReactNode;
  demo: React.ReactNode;
  tips: string[];
};

function SeekDemo() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      <div className="relative h-12 overflow-hidden rounded-lg border border-white/10 bg-gradient-to-r from-[#1b1622] via-[#2a1f36] to-[#1b1622]">
        <div className="absolute inset-y-0 left-1/2 w-px bg-white/15" />
        <span className="guide-demo-seek-chip absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 px-2 py-1 text-[10px] font-bold text-white/85">
          -10s
        </span>
        <span className="guide-demo-seek-chip absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 px-2 py-1 text-[10px] font-bold text-white/85">
          +10s
        </span>
        <span className="guide-demo-seek-dot absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <MoveHorizontal className="h-5 w-5 text-[#ffb74d]" />
        </span>
      </div>
      <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.14em] text-white/40">
        <span>◀ Rewind</span>
        <span>Swipe left / right</span>
        <span>Forward ▶</span>
      </div>
    </div>
  );
}

function SideDemo() {
  return (
    <div aria-hidden="true" className="grid grid-cols-2 gap-3">
      <div className="relative overflow-hidden rounded-xl border border-white/10 bg-white/[0.04] p-3">
        <div className="flex items-center gap-2 text-[11px] font-bold text-[#ffd08a]">
          <Sun className="h-4 w-4" /> Left side
        </div>
        <p className="mt-0.5 text-[10px] leading-snug text-white/45">Drag up / down for brightness</p>
        <div className="mx-auto mt-3 flex h-16 w-8 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-black/40">
          <span className="guide-demo-fill w-full bg-gradient-to-t from-[#ff9800] to-[#ffd08a]" />
        </div>
      </div>
      <div className="relative overflow-hidden rounded-xl border border-white/10 bg-white/[0.04] p-3">
        <div className="flex items-center gap-2 text-[11px] font-bold text-[#c4b5fd]">
          <Volume2 className="h-4 w-4" /> Right side
        </div>
        <p className="mt-0.5 text-[10px] leading-snug text-white/45">Drag up / down for volume</p>
        <div className="mx-auto mt-3 flex h-16 w-8 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-black/40">
          <span className="guide-demo-fill guide-demo-fill-alt w-full bg-gradient-to-t from-[#8b5cf6] to-[#d8b4fe]" />
        </div>
      </div>
    </div>
  );
}

function DoubleTapDemo() {
  return (
    <div aria-hidden="true" className="grid grid-cols-3 gap-2">
      <div className="guide-demo-tap flex flex-col items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2 py-4 text-center">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/85">
          <RotateCcw className="h-4 w-4" />
        </span>
        <span className="text-[11px] font-bold">Rewind</span>
        <span className="text-[10px] text-white/45">Left double-tap</span>
      </div>
      <div className="guide-demo-tap flex flex-col items-center gap-1.5 rounded-xl border border-[#ff9800]/35 bg-[#ff9800]/10 px-2 py-4 text-center">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#ff9800] text-black">
          <span className="relative flex items-center">
            <Play className="h-3.5 w-3.5 fill-current" />
            <Pause className="ml-0.5 h-3.5 w-3.5 fill-current" />
          </span>
        </span>
        <span className="text-[11px] font-bold">Play / Pause</span>
        <span className="text-[10px] text-white/45">Center double-tap</span>
      </div>
      <div className="guide-demo-tap flex flex-col items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2 py-4 text-center">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/85">
          <RotateCw className="h-4 w-4" />
        </span>
        <span className="text-[11px] font-bold">Forward</span>
        <span className="text-[10px] text-white/45">Right double-tap</span>
      </div>
    </div>
  );
}

function PowerDemo() {
  return (
    <div aria-hidden="true" className="grid grid-cols-2 gap-3">
      <div className="relative overflow-hidden rounded-xl border border-white/10 bg-white/[0.04] p-3">
        <div className="flex items-center gap-2 text-[11px] font-bold text-[#ffd08a]">
          <Gauge className="h-4 w-4" /> Long press
        </div>
        <p className="mt-0.5 text-[10px] leading-snug text-white/45">Hold for 2× speed, release to return</p>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10">
          <span className="guide-demo-hold block h-full w-1/3 rounded-full bg-[#ff9800]" />
        </div>
        <p className="mt-2 text-[10px] font-bold tracking-wider text-[#ffb74d]">2× SPEED</p>
      </div>
      <div className="relative overflow-hidden rounded-xl border border-white/10 bg-white/[0.04] p-3">
        <div className="flex items-center gap-2 text-[11px] font-bold text-[#c4b5fd]">
          <ZoomIn className="h-4 w-4" /> Pinch
        </div>
        <p className="mt-0.5 text-[10px] leading-snug text-white/45">Zoom in and drag to pan around</p>
        <div className="mx-auto mt-2.5 flex h-9 w-16 items-center justify-center rounded-md border border-white/15 bg-black/40">
          <span className="guide-demo-pinch flex h-6 w-6 items-center justify-center rounded border border-[#d8b4fe]/60 bg-[#8b5cf6]/20">
            <ZoomIn className="h-3 w-3 text-[#d8b4fe]" />
          </span>
        </div>
      </div>
    </div>
  );
}

const STEPS: GuideStep[] = [
  {
    id: 'seek',
    eyebrow: 'Step 1 · Seek',
    title: 'Swipe left or right',
    description:
      'Video ke upar horizontally swipe karke aage-peeche jayein. Double-tap left/right bhi 10 seconds jump karta hai.',
    accent: 'from-[#ff9800]/20 to-transparent',
    icon: <MoveHorizontal className="h-5 w-5" />,
    demo: <SeekDemo />,
    tips: ['Horizontal drag = seek; release to jump', 'Works with one thumb in portrait'],
  },
  {
    id: 'sides',
    eyebrow: 'Step 2 · Sides',
    title: 'Brightness & volume',
    description:
      'Screen ke left side par upar/neeche drag karein brightness ke liye, right side par volume ke liye.',
    accent: 'from-[#8b5cf6]/25 to-transparent',
    icon: <Sun className="h-5 w-5" />,
    demo: <SideDemo />,
    tips: ['Left half = brightness', 'Right half = volume'],
  },
  {
    id: 'double-tap',
    eyebrow: 'Step 3 · Double-tap',
    title: 'Play, pause & skip',
    description:
      'Center par double-tap se play/pause hota hai. Left double-tap rewind aur right double-tap forward karta hai.',
    accent: 'from-[#22c55e]/20 to-transparent',
    icon: <FastForward className="h-5 w-5" />,
    demo: <DoubleTapDemo />,
    tips: ['Two quick taps — no need to aim precisely', 'Seek time Settings me change ho sakta hai'],
  },
  {
    id: 'power',
    eyebrow: 'Step 4 · Pro moves',
    title: '2× speed & zoom',
    description:
      'Long press karke 2× speed par dekhein. Pinch karke zoom karein aur drag se pan karein.',
    accent: 'from-[#ff9800]/20 to-transparent',
    icon: <Gauge className="h-5 w-5" />,
    demo: <PowerDemo />,
    tips: ['Controls top & bottom safe areas me rehte hain', 'Lock button screen ko accidental taps se bachata hai'],
  },
];

/**
 * Mobile-first gesture onboarding inside the player. Multi-step with live CSS
 * demos, clear icons, safe-area-aware padding and big touch targets; the
 * same overlay works on desktop (centered card on the blurred player).
 */
export default function GestureGuide({ onFinish }: { onFinish: () => void }) {
  const [step, setStep] = useState(0);
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const total = STEPS.length;
  const current = STEPS[Math.min(step, total - 1)];
  const isLast = step === total - 1;

  useEffect(() => {
    primaryRef.current?.focus();
  }, [step]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="gesture-guide-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 px-3 pt-3 backdrop-blur-md sm:items-center sm:p-6"
    >
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-0 h-56 bg-gradient-to-b ${current.accent} opacity-70`}
      />

      <div className="relative flex max-h-[calc(100dvh-1.5rem)] w-full max-w-md flex-col overflow-hidden rounded-[26px] border border-white/10 bg-[#121016] text-white shadow-[0_24px_80px_rgba(0,0,0,0.65)] sm:max-h-[86dvh]">
        {/* Header */}
        <div className="flex shrink-0 items-start gap-3 px-5 pb-2 pt-5">
          <div className="min-w-0 flex-1">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#ffb74d]">
              <span className="flex h-4 w-4 items-center justify-center">{current.icon}</span>
              {current.eyebrow}
            </p>
            <h2
              id="gesture-guide-title"
              className="mt-2 text-xl font-black leading-tight tracking-tight sm:text-2xl"
            >
              {current.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onFinish}
            aria-label="Guide band karein"
            className="-mr-1 -mt-1 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="hide-scrollbar min-h-0 flex-1 overflow-y-auto px-5 pb-3">
          <p className="text-[13px] leading-relaxed text-white/60">{current.description}</p>

          <div className="mt-4">{current.demo}</div>

          <ul className="mt-4 space-y-1.5">
            {current.tips.map((tip) => (
              <li key={tip} className="flex items-start gap-2 text-[11.5px] leading-snug text-white/50">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#ffb74d]/80" aria-hidden="true" />
                <span>{tip}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Footer — respects home-indicator / safe area */}
        <div className="shrink-0 border-t border-white/10 bg-[#0e0c12]/80 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3.5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              {STEPS.map((item, index) => (
                <span
                  key={item.id}
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    index === step
                      ? 'w-5 bg-[#ff9800]'
                      : index < step
                        ? 'w-1.5 bg-[#ffb74d]/60'
                        : 'w-1.5 bg-white/20'
                  }`}
                />
              ))}
            </div>
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-white/40">
              {step + 1} / {total}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onFinish}
              className="inline-flex min-h-11 items-center rounded-full px-4 text-xs font-bold text-white/55 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
            >
              Skip
            </button>
            <div className="flex items-center gap-2">
              {step > 0 ? (
                <button
                  type="button"
                  onClick={() => setStep((value) => Math.max(0, value - 1))}
                  className="inline-flex min-h-11 items-center rounded-full border border-white/10 px-4 text-xs font-bold text-white/75 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
                >
                  Back
                </button>
              ) : null}
              <button
                ref={primaryRef}
                type="button"
                onClick={() => {
                  if (isLast) onFinish();
                  else setStep((value) => Math.min(total - 1, value + 1));
                }}
                className="inline-flex min-h-11 min-w-[116px] items-center justify-center rounded-full bg-[#ff9800] px-6 text-sm font-bold text-black transition-colors hover:bg-[#ffb133] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              >
                {isLast ? 'Got it' : 'Next'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <style jsx>{`
        :global(.guide-demo-seek-dot) {
          animation: guide-seek-dot 2.4s ease-in-out infinite;
        }
        :global(.guide-demo-seek-chip) {
          opacity: 0.55;
          animation: guide-seek-chip 2.4s ease-in-out infinite;
        }
        :global(.guide-demo-fill) {
          height: 45%;
          animation: guide-demo-fill 2.2s ease-in-out infinite;
          transform-origin: bottom;
        }
        :global(.guide-demo-fill-alt) {
          animation-delay: 0.5s;
        }
        :global(.guide-demo-tap) {
          animation: guide-demo-tap 2.8s ease-in-out infinite;
        }
        :global(.guide-demo-tap:nth-child(2)) {
          animation-delay: 0.35s;
        }
        :global(.guide-demo-tap:nth-child(3)) {
          animation-delay: 0.7s;
        }
        :global(.guide-demo-hold) {
          animation: guide-demo-hold 2.4s ease-in-out infinite;
        }
        :global(.guide-demo-pinch) {
          animation: guide-demo-pinch 2.4s ease-in-out infinite;
        }
        @keyframes guide-seek-dot {
          0%,
          100% {
            transform: translate(-50%, -50%) translateX(-56px);
          }
          50% {
            transform: translate(-50%, -50%) translateX(56px);
          }
        }
        @keyframes guide-seek-chip {
          0%,
          100% {
            opacity: 0.95;
          }
          50% {
            opacity: 0.35;
          }
        }
        @keyframes guide-demo-fill {
          0%,
          100% {
            height: 28%;
          }
          50% {
            height: 82%;
          }
        }
        @keyframes guide-demo-tap {
          0%,
          70%,
          100% {
            transform: scale(1);
          }
          35% {
            transform: scale(0.94);
          }
        }
        @keyframes guide-demo-hold {
          0%,
          100% {
            width: 28%;
          }
          50% {
            width: 96%;
          }
        }
        @keyframes guide-demo-pinch {
          0%,
          100% {
            transform: scale(1);
          }
          50% {
            transform: scale(1.35);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          :global(.guide-demo-seek-dot),
          :global(.guide-demo-seek-chip),
          :global(.guide-demo-fill),
          :global(.guide-demo-tap),
          :global(.guide-demo-hold),
          :global(.guide-demo-pinch) {
            animation: none !important;
          }
        }
      `}</style>
    </div>
  );
}
