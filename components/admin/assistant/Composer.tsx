"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  Globe,
  Loader2,
  Minimize2,
  Plus,
  X,
} from "lucide-react";
import type { AssistantContextSnapshot } from "@/lib/admin-assistant/types";
import { BRAND } from "./page-helpers";
import type { LocalAttachment } from "./client-image";
import type { LightboxImage } from "./ImageLightbox";

type Props = {
  input: string;
  onInputChange: (value: string) => void;
  onSend: () => void;
  onCompact: () => void;
  sending: boolean;
  compacting: boolean;
  provider: string;
  onProviderChange: (value: string) => void;
  context: AssistantContextSnapshot | null;
  allowWebSearch: boolean;
  onToggleWeb: () => void;
  attachments: LocalAttachment[];
  attaching: boolean;
  onAddFiles: (files: File[]) => void;
  onRemoveAttachment: (id: string) => void;
  onOpenAttachment: (image: LightboxImage) => void;
  messageCount: number;
  lastError: string | null;
  onDismissError: () => void;
  providerBlocked: boolean;
  noProviderReady: boolean;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
};

type ProviderId = "auto" | "groq" | "openrouter" | "qwen" | "gemini";
type IconProps = { className?: string };

function SparkIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden className={className}>
      <path d="M8 1.1c.58 3.34 1.96 4.72 5.3 5.3-3.34.58-4.72 1.96-5.3 5.3-.58-3.34-1.96-4.72-5.3-5.3 3.34-.58 4.72-1.96 5.3-5.3Z" />
    </svg>
  );
}

function GroqIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      aria-hidden
      className={className}
    >
      <path d="M12.9 5.5A5.1 5.1 0 1 0 13.1 9.8H8.7" />
      <circle cx="12.9" cy="9.8" r="0.95" fill="currentColor" stroke="none" />
    </svg>
  );
}

function RouterIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      <circle cx="3.1" cy="4" r="1.35" />
      <circle cx="3.1" cy="12" r="1.35" />
      <path d="M4.45 4h2.2c1 0 1.7.55 2.25 1.45l1.1 1.8c.5.85 1.2 1.35 2.2 1.35h1.55" />
      <path d="M4.45 12h2.2c1 0 1.7-.5 2.2-1.35l1.1-1.8C10.5 7.95 11.2 7.4 12.2 7.4h1.55" />
    </svg>
  );
}

function QwenIcon({ className }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      aria-hidden
      className={className}
    >
      <circle cx="7.4" cy="7.4" r="4.9" />
      <path d="m10.9 10.9 3 3" />
    </svg>
  );
}

function GeminiIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden className={className}>
      <path d="M8 .8c.7 3.9 2.3 5.5 6.2 6.2-3.9.7-5.5 2.3-6.2 6.2-.7-3.9-2.3-5.5-6.2-6.2C5.7 6.3 7.3 4.7 8 .8Z" />
    </svg>
  );
}

const PROVIDERS: Array<{
  id: ProviderId;
  label: string;
  Icon: (props: IconProps) => React.ReactElement;
}> = [
  { id: "auto", label: "Auto", Icon: SparkIcon },
  { id: "groq", label: "Groq", Icon: GroqIcon },
  { id: "openrouter", label: "OpenRouter", Icon: RouterIcon },
  { id: "qwen", label: "Qwen", Icon: QwenIcon },
  { id: "gemini", label: "Gemini", Icon: GeminiIcon },
];

function providerReady(id: ProviderId, context: AssistantContextSnapshot | null): boolean {
  if (!context) return true;
  switch (id) {
    case "auto":
      return true;
    case "groq":
      return context.providers.groq.configured;
    case "openrouter":
      return context.providers.openrouter.configured;
    case "qwen":
      return context.providers.qwen.configured && context.providers.qwen.chatEnabled;
    case "gemini":
      return context.providers.gemini.configured;
  }
}

function providerDetail(id: ProviderId, context: AssistantContextSnapshot | null): string {
  switch (id) {
    case "auto":
      return "Groq → OpenRouter → Qwen → Gemini";
    case "groq":
      return context?.providers.groq.model ?? "Llama on Groq";
    case "openrouter":
      return context?.providers.openrouter.model ?? "OpenRouter auto";
    case "qwen":
      return context?.providers.qwen.model ?? "Qwen bridge";
    case "gemini":
      return context?.providers.gemini.model ?? "Gemini Flash";
  }
}

function providerReason(id: ProviderId): string {
  return id === "qwen" ? "bridge chat is off" : "not configured";
}

function ProviderMenu({
  value,
  onChange,
  context,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  context: AssistantContextSnapshot | null;
  disabled: boolean;
}) {
  const current = (PROVIDERS.some((entry) => entry.id === value) ? value : "auto") as ProviderId;
  const currentMeta = PROVIDERS.find((entry) => entry.id === current) ?? PROVIDERS[0];
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();
  const optionId = (index: number) => `${menuId}-option-${index}`;

  useEffect(() => {
    if (open) listRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (listRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  function openMenu() {
    const index = PROVIDERS.findIndex((entry) => entry.id === current);
    setActiveIndex(index >= 0 ? index : 0);
    setOpen(true);
  }

  function closeMenu(returnFocus = false) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function choose(id: ProviderId) {
    if (!providerReady(id, context)) return;
    onChange(id);
    closeMenu(true);
  }

  function handleListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const last = PROVIDERS.length - 1;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(last, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(last);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(PROVIDERS[activeIndex].id);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  }

  const CurrentIcon = currentMeta.Icon;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            openMenu();
          }
        }}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${menuId}-list` : undefined}
        aria-label={`Provider: ${currentMeta.label}. ${providerDetail(current, context)}`}
        title={`Provider · ${providerDetail(current, context)}`}
        className="inline-flex h-8 items-center gap-1.5 rounded-full px-2 text-[11.5px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.05] hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <CurrentIcon className="h-3.5 w-3.5" />
        <span>{currentMeta.label}</span>
        <ChevronDown
          className={`h-3 w-3 text-zinc-600 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>

      {open ? (
        <div className="absolute bottom-full left-0 z-50 mb-2 w-[276px] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1c1c1f] p-1.5 shadow-2xl shadow-black/60">
          <p className="px-2.5 pb-1.5 pt-1 font-mono text-[9.5px] uppercase tracking-[0.16em] text-zinc-500">
            Provider
          </p>
          <div
            ref={listRef}
            id={`${menuId}-list`}
            role="listbox"
            aria-label="Assistant provider"
            tabIndex={-1}
            aria-activedescendant={optionId(activeIndex)}
            onKeyDown={handleListKeyDown}
            className="space-y-0.5 focus:outline-none"
          >
            {PROVIDERS.map((entry, index) => {
              const selected = entry.id === current;
              const ready = providerReady(entry.id, context);
              const active = index === activeIndex;
              const Icon = entry.Icon;
              return (
                <div
                  key={entry.id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={selected}
                  aria-disabled={!ready}
                  onClick={() => choose(entry.id)}
                  onMouseEnter={() => setActiveIndex(index)}
                  className={`flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors ${
                    active ? "bg-white/[0.06]" : ""
                  } ${ready ? "cursor-pointer" : "cursor-not-allowed opacity-45"}`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-zinc-400" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] leading-tight text-zinc-100">
                      {entry.label}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] leading-tight text-zinc-500">
                      {ready ? providerDetail(entry.id, context) : providerReason(entry.id)}
                    </span>
                  </span>
                  {selected ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[#ff9800]" aria-hidden />
                  ) : null}
                </div>
              );
            })}
          </div>
          <p className="mt-1 border-t border-white/[0.05] px-2.5 pb-1 pt-1.5 text-[10px] leading-snug text-zinc-600">
            Auto falls through the chain when a provider fails.
          </p>
        </div>
      ) : null}
    </div>
  );
}

export default function Composer({
  input,
  onInputChange,
  onSend,
  onCompact,
  sending,
  compacting,
  provider,
  onProviderChange,
  context,
  allowWebSearch,
  onToggleWeb,
  attachments,
  attaching,
  onAddFiles,
  onRemoveAttachment,
  onOpenAttachment,
  messageCount,
  lastError,
  onDismissError,
  providerBlocked,
  noProviderReady,
  textareaRef,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 180)}px`;
  }, [input, textareaRef]);

  const busy = sending || compacting;
  const sendDisabled = sending || attaching || !input.trim() || providerBlocked || noProviderReady;
  const attachmentFull = attachments.length >= 2;
  const currentLabel =
    PROVIDERS.find((entry) => entry.id === provider)?.label ?? "This provider";

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!sendDisabled) onSend();
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files: File[] = [];
    for (const item of Array.from(event.clipboardData.items)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length > 0) {
      event.preventDefault();
      onAddFiles(files);
    }
  }

  function handleDragOver(event: DragEvent<HTMLFormElement>) {
    if (Array.from(event.dataTransfer.types).includes("Files")) {
      event.preventDefault();
      setDragging(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLFormElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLFormElement>) {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files);
    if (files.length) onAddFiles(files);
  }

  return (
    <div className="shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-4">
      <div className="mx-auto w-full max-w-3xl">
        {noProviderReady ? (
          <div className="mb-2 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-[11.5px] leading-relaxed text-amber-200/90">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              No provider configured. Set{" "}
              <code className="font-mono text-amber-100">GROQ_API_KEY</code>,{" "}
              <code className="font-mono text-amber-100">OPENROUTER_API_KEY</code> or{" "}
              <code className="font-mono text-amber-100">GEMINI_API_KEY</code> on the server.
            </span>
          </div>
        ) : providerBlocked ? (
          <div className="mb-2 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-[11.5px] leading-relaxed text-amber-200/90">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>{currentLabel} is not configured — pick Auto or another provider.</span>
          </div>
        ) : null}
        {lastError ? (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-red-500/25 bg-red-500/[0.06] px-3 py-2 text-[11.5px] text-red-200">
            <span className="min-w-0 break-words">{lastError}</span>
            <button
              type="button"
              onClick={onDismissError}
              className="shrink-0 font-mono text-[10px] uppercase tracking-widest text-red-300 hover:text-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!sendDisabled) onSend();
          }}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`rounded-[24px] border bg-[#141416] p-2 transition-colors ${
            dragging
              ? "border-[#ff9800]/60 bg-[#ff9800]/[0.04]"
              : "border-white/[0.07] focus-within:border-white/[0.16]"
          }`}
        >
          {attachments.length > 0 || attaching ? (
            <div className="flex flex-wrap items-center gap-2 px-1 pb-1 pt-0.5">
              {attachments.map((attachment) => (
                <div
                  key={attachment.id}
                  className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-black/40"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onOpenAttachment({ dataUrl: attachment.dataUrl, name: attachment.name })
                    }
                    aria-label={`Preview ${attachment.name}`}
                    className="block h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={attachment.dataUrl}
                      alt={attachment.name}
                      className="h-full w-full object-cover"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(attachment.id)}
                    disabled={sending}
                    aria-label={`Remove ${attachment.name}`}
                    className="absolute right-0.5 top-0.5 rounded-full border border-white/20 bg-black/70 p-0.5 text-zinc-200 transition-colors hover:bg-red-500/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:opacity-40"
                  >
                    <X className="h-2.5 w-2.5" aria-hidden />
                  </button>
                </div>
              ))}
              {attaching ? (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-dashed border-white/15 text-zinc-500">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                </div>
              ) : null}
              <span className="font-mono text-[10px] text-zinc-600">
                {attachments.length}/2 · {dragging ? "drop to attach" : "vision will describe"}
              </span>
            </div>
          ) : null}

          <label htmlFor="assistant-input" className="sr-only">
            Message AdminAssistant
          </label>
          <textarea
            id="assistant-input"
            ref={textareaRef}
            value={input}
            onChange={(event) => onInputChange(event.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            rows={1}
            maxLength={4000}
            disabled={sending}
            placeholder={
              dragging
                ? "Drop screenshots to attach…"
                : providerBlocked || noProviderReady
                  ? "Configure a provider to start chatting…"
                  : "Ask about code, catalogue or Next on ToTT…"
            }
            className="block max-h-[180px] w-full resize-none bg-transparent px-2.5 pb-1 pt-2 text-[14px] leading-6 text-zinc-100 placeholder:text-zinc-600 focus:outline-none disabled:opacity-60"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-0.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="hidden"
                tabIndex={-1}
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = "";
                  if (files.length) onAddFiles(files);
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={sending || attaching || attachmentFull}
                aria-label="Attach screenshot"
                title="Attach screenshot — paste or drop also works (max 2, ≤ 3 MB each)"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {attaching ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Plus className="h-4 w-4" aria-hidden />
                )}
              </button>

              <ProviderMenu
                value={provider}
                onChange={onProviderChange}
                context={context}
                disabled={sending}
              />

              <button
                type="button"
                onClick={onToggleWeb}
                aria-pressed={allowWebSearch}
                aria-label={`Web search ${allowWebSearch ? "on" : "off"}`}
                title={`Web search ${allowWebSearch ? "on" : "off"} — allow page fetch for this chat`}
                className={`relative inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:opacity-40 ${
                  allowWebSearch
                    ? "text-zinc-200 hover:bg-white/[0.06]"
                    : "text-zinc-600 hover:bg-white/[0.06] hover:text-zinc-400"
                }`}
                disabled={sending}
              >
                <Globe className="h-4 w-4" aria-hidden />
                {allowWebSearch ? (
                  <span
                    className="absolute right-1.5 top-1.5 h-1 w-1 rounded-full bg-emerald-400"
                    aria-hidden
                  />
                ) : null}
              </button>

              {messageCount > 6 ? (
                <button
                  type="button"
                  onClick={onCompact}
                  disabled={busy}
                  aria-label="Compact older turns"
                  title="Summarize older turns into a rolling summary now"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {compacting ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <Minimize2 className="h-4 w-4" aria-hidden />
                  )}
                </button>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {input.length > 3000 ? (
                <span className="font-mono text-[10px] text-amber-400">{input.length}/4000</span>
              ) : null}
              <button
                type="submit"
                disabled={sendDisabled}
                aria-label={sending ? "Sending" : "Send message"}
                title={sending ? "Working…" : "Send · Enter"}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-black transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#08080a] disabled:cursor-not-allowed disabled:bg-white/[0.06] disabled:text-zinc-600"
                style={sendDisabled ? undefined : { backgroundColor: BRAND }}
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <ArrowUp className="h-4 w-4" strokeWidth={2.4} aria-hidden />
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
