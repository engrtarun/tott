"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  Globe,
  ImagePlus,
  Loader2,
  Minimize2,
  Send,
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

function ProviderSelect({
  value,
  onChange,
  disabled,
  context,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  context: AssistantContextSnapshot | null;
}) {
  const openRouterReady = Boolean(context?.providers.openrouter.configured);
  const qwenReady = Boolean(context?.providers.qwen.configured && context.providers.qwen.chatEnabled);
  return (
    <label className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
      <span className="sr-only">Provider</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        aria-label="Assistant provider"
        className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1.5 font-mono text-[11px] normal-case tracking-normal text-zinc-300 focus:border-[#ff9800]/50 focus:outline-none disabled:opacity-50"
      >
        <option value="auto">Auto · Groq first</option>
        <option value="groq">Groq only</option>
        <option value="openrouter" disabled={!openRouterReady}>
          OpenRouter {openRouterReady ? "" : "(not set)"}
        </option>
        <option value="qwen" disabled={!qwenReady}>
          Qwen {qwenReady ? "via bridge" : "(bridge off)"}
        </option>
      </select>
    </label>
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
    <div className="shrink-0 border-t border-white/[0.08] bg-[#0b0b0e] px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-4">
      <div className="mx-auto w-full max-w-3xl">
        {noProviderReady ? (
          <div className="mb-2 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              No AI provider is configured. Set <code className="font-mono text-amber-100">GROQ_API_KEY</code> or{" "}
              <code className="font-mono text-amber-100">OPENROUTER_API_KEY</code> on the server (or save a Groq key in
              Admin → Trailer Automation → Settings).
            </span>
          </div>
        ) : providerBlocked ? (
          <div className="mb-2 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              Groq is not configured. Pick Auto or another configured provider, or set{" "}
              <code className="font-mono text-amber-100">GROQ_API_KEY</code>.
            </span>
          </div>
        ) : null}
        {lastError ? (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-red-500/25 bg-red-500/[0.06] px-3 py-2 text-xs text-red-200">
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
          className={`rounded-xl border bg-[#101014] transition-colors ${
            dragging
              ? "border-[#ff9800]/70 bg-[#ff9800]/[0.045]"
              : "border-white/[0.1] focus-within:border-[#ff9800]/45"
          }`}
        >
          {attachments.length > 0 || attaching ? (
            <div className="flex flex-wrap items-center gap-2 px-3 pt-2.5">
              {attachments.map((attachment) => (
                <div
                  key={attachment.id}
                  className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-black/40"
                >
                  <button
                    type="button"
                    onClick={() => onOpenAttachment({ dataUrl: attachment.dataUrl, name: attachment.name })}
                    aria-label={`Preview ${attachment.name}`}
                    className="block h-full w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={attachment.dataUrl} alt={attachment.name} className="h-full w-full object-cover" />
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
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-dashed border-white/15 text-zinc-500">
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
                  : "Ask about code, database, health — or request a change…"
            }
            className="block max-h-[180px] w-full resize-none bg-transparent px-3.5 pt-3 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:outline-none disabled:opacity-60"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-2.5 pt-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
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
                aria-label="Attach screenshot (or paste / drop)"
                title="Attach screenshot — paste or drop also works (max 2, ≤ 3 MB each)"
                className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1.5 font-mono text-[11px] text-zinc-300 transition-colors hover:border-[#ff9800]/40 hover:text-[#ff9800] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {attaching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <ImagePlus className="h-3.5 w-3.5" aria-hidden />
                )}
                <span className="hidden sm:inline">Image</span>
              </button>
              <ProviderSelect
                value={provider}
                onChange={onProviderChange}
                disabled={sending}
                context={context}
              />
              <button
                type="button"
                onClick={onToggleWeb}
                aria-pressed={allowWebSearch}
                disabled={sending}
                title="Allow web search and page fetch for this chat"
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1.5 font-mono text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:opacity-50 ${
                  allowWebSearch
                    ? "border-emerald-400/25 bg-emerald-400/[0.07] text-emerald-200"
                    : "border-white/[0.08] bg-white/[0.03] text-zinc-500"
                }`}
              >
                <Globe className="h-3 w-3" aria-hidden />
                Web {allowWebSearch ? "on" : "off"}
              </button>
              {messageCount > 6 ? (
                <button
                  type="button"
                  onClick={onCompact}
                  disabled={busy}
                  title="Summarize older turns into a rolling summary now"
                  className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1.5 font-mono text-[11px] text-zinc-400 transition-colors hover:border-[#ff9800]/40 hover:text-[#ff9800] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {compacting ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                  ) : (
                    <Minimize2 className="h-3 w-3" aria-hidden />
                  )}
                  Compact
                </button>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {input.length > 3000 ? (
                <span className="font-mono text-[10px] text-amber-400">{input.length}/4000</span>
              ) : null}
              <span className="hidden font-mono text-[10px] text-zinc-600 lg:inline">
                Enter ↵ send · Shift+Enter newline
              </span>
              <button
                type="submit"
                disabled={sendDisabled}
                className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-black transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0b0e] disabled:cursor-not-allowed disabled:opacity-40"
                style={{ backgroundColor: BRAND }}
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Send className="h-3.5 w-3.5" aria-hidden />
                )}
                {sending ? "Working" : "Send"}
              </button>
            </div>
          </div>
        </form>
        <p className="mt-2 text-center font-mono text-[10px] text-zinc-600">
          Reads auto-run with traces · writes need your approval · /compact summarizes older turns
        </p>
      </div>
    </div>
  );
}
