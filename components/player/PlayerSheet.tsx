'use client';

import React from 'react';
import { Check, X } from 'lucide-react';

export function PlayerSheet({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Wider desktop dialog (keyboard shortcuts grid) while staying a bottom sheet on phones. */
  wide?: boolean;
}) {
  return (
    <div
      className="player-sheet-backdrop pointer-events-auto fixed inset-0 z-[140] flex items-end justify-center sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`player-sheet-panel relative flex max-h-[86vh] w-full flex-col overflow-hidden rounded-t-[28px] border border-white/10 bg-[#121016] text-[#f7f7f8] shadow-[0_-20px_60px_rgba(0,0,0,0.65)] sm:rounded-[28px] ${
          wide ? 'sm:max-w-3xl' : 'sm:max-w-md'
        }`}
      >
        {/* Drag handle */}
        <div className="flex shrink-0 justify-center pt-2.5 pb-1" aria-hidden="true">
          <span className="h-1.5 w-10 rounded-full bg-white/20" />
        </div>

        <div className="flex shrink-0 items-start gap-3 px-5 pb-3 pt-1">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-bold tracking-tight">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-xs leading-relaxed text-white/50">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Sheet band karein"
            className="-mr-1 -mt-1 rounded-full p-2 text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="hide-scrollbar min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
        {footer ? <div className="shrink-0 border-t border-white/10 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#121016] ${
        checked ? 'bg-[#ff9800]' : 'bg-white/15'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

export function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl px-1 py-3">
      <button
        type="button"
        onClick={() => onChange(!checked)}
        className="min-w-0 flex-1 text-left focus-visible:outline-none"
      >
        <span className="block text-sm font-semibold text-white/95">{label}</span>
        {description ? <span className="mt-0.5 block text-xs leading-relaxed text-white/45">{description}</span> : null}
      </button>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export function OptionRow({
  label,
  hint,
  selected,
  onClick,
  right,
  disabled,
}: {
  label: string;
  hint?: string;
  selected?: boolean;
  onClick: () => void;
  right?: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 disabled:cursor-not-allowed disabled:opacity-40 ${
        selected ? 'bg-[#ff9800]/12 text-white' : 'text-white/85 hover:bg-white/[0.06]'
      }`}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{label}</span>
        {hint ? <span className="mt-0.5 block text-xs leading-relaxed text-white/45">{hint}</span> : null}
      </span>
      {right}
      {selected ? (
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#ff9800] text-black">
          <Check className="h-3.5 w-3.5" strokeWidth={3} />
        </span>
      ) : null}
    </button>
  );
}

export function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-1 pb-1.5 pt-4 text-[11px] font-bold uppercase tracking-[0.14em] text-white/40 first:pt-1">
      {children}
    </p>
  );
}
