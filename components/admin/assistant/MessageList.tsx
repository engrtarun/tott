"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Download,
  GraduationCap,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Share2,
  ThumbsDown,
  ThumbsUp,
  User,
  Volume2,
  VolumeX,
} from "lucide-react";
import type {
  AssistantChatMessage,
  AssistantProposal,
  AssistantSource,
} from "@/lib/admin-assistant/types";
import AssistantMarkdown from "./AssistantMarkdown";
import BrandMark from "./BrandMark";
import Favicon from "./Favicon";
import ProviderIcon, { providerIconSrc } from "./ProviderIcon";
import ToolTraceList from "./ToolTraceList";
import ProposalCard from "./ProposalCard";
import { useGsapEffect } from "./use-gsap";
import {
  STARTERS,
  STATUS_LABELS,
  decodeProviderAttempts,
  downloadText,
  formatClock,
  stripMarkdown,
  type ToastTone,
} from "./page-helpers";
import type { LightboxImage } from "./ImageLightbox";

type Props = {
  messages: AssistantChatMessage[];
  summary?: string;
  summaryCoveredCount?: number;
  sending: boolean;
  statusIndex: number;
  elapsed: number;
  compacting: boolean;
  loadingChat: boolean;
  reduceMotion: boolean;
  copiedId: string | null;
  onCopyMessage: (message: AssistantChatMessage) => void;
  onProposalUpdate: (messageId: string, proposal: AssistantProposal) => void;
  onToast: (text: string, tone?: ToastTone) => void;
  onOpenImage: (image: LightboxImage) => void;
  onPickStarter: (prompt: string) => void;
  onOpenSources: (message: AssistantChatMessage, sourceIndex?: number) => void;
  activeSourcesMessageId?: string | null;
  onRegenerate?: (message: AssistantChatMessage) => void;
  startersDisabled: boolean;
  bottomRef: React.RefObject<HTMLDivElement | null>;
};

const STARTER_ICONS = [Code2, CalendarClock, Activity, GraduationCap];

function CompactionDivider({ covered, summary }: { covered: number; summary?: string }) {
  const label = `${covered} earlier message${covered === 1 ? "" : "s"} summarized`;
  return (
    <div className="flex items-center gap-3 py-1" role="separator" aria-label={label}>
      <div className="h-px flex-1 bg-white/[0.06]" />
      {summary ? (
        <details className="min-w-0 max-w-[92%] text-center">
          <summary className="cursor-pointer list-none rounded-full px-2.5 py-1 text-[11px] text-zinc-500 transition-colors hover:text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 [&::-webkit-details-marker]:hidden">
            {label}
          </summary>
          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-white/[0.06] bg-[#101012] px-3 py-2 text-left font-mono text-[11px] leading-relaxed text-zinc-400">
            {summary}
          </pre>
        </details>
      ) : (
        <span className="px-2.5 py-1 text-[11px] text-zinc-500">{label}</span>
      )}
      <div className="h-px flex-1 bg-white/[0.06]" />
    </div>
  );
}

function MessageAttachments({
  message,
  onOpenImage,
}: {
  message: AssistantChatMessage;
  onOpenImage: (image: LightboxImage) => void;
}) {
  if (!message.attachments || message.attachments.length === 0) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-2">
      {message.attachments.map((attachment) =>
        attachment.dataUrl ? (
          <button
            key={attachment.id}
            type="button"
            onClick={() =>
              onOpenImage({
                dataUrl: attachment.dataUrl!,
                name: attachment.name,
                ...(attachment.description ? { description: attachment.description } : {}),
              })
            }
            aria-label={`Open image ${attachment.name}`}
            title={attachment.description ?? attachment.name}
            className="relative h-20 w-20 overflow-hidden rounded-xl border border-white/10 bg-black/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={attachment.dataUrl}
              alt={attachment.description ?? attachment.name}
              className="h-full w-full object-cover"
            />
            {attachment.description ? (
              <span className="absolute bottom-0 right-0 rounded-tl bg-black/70 px-1 py-px font-mono text-[8px] uppercase tracking-wider text-emerald-300">
                vision
              </span>
            ) : null}
          </button>
        ) : (
          <span
            key={attachment.id}
            title={attachment.description ?? attachment.name}
            className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-white/[0.04] px-2 py-1 text-[11px] text-zinc-400"
          >
            <ImageIcon className="h-3 w-3 shrink-0 text-zinc-500" aria-hidden />
            <span className="truncate">{attachment.name}</span>
          </span>
        ),
      )}
    </div>
  );
}

function Avatar({ provider }: { provider?: string }) {
  const key = (provider ?? "").trim().toLowerCase();
  const identity = key || "admin";
  const raster = Boolean(providerIconSrc(identity));
  return (
    <span
      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full ${
        raster
          ? "bg-black ring-1 ring-white/10"
          : "border border-white/10 bg-white/[0.05] text-zinc-200"
      }`}
    >
      <ProviderIcon provider={identity} className="h-full w-full" />
    </span>
  );
}

function ActionButton({
  label,
  onClick,
  active,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      {...(active !== undefined ? { "aria-pressed": active } : {})}
      disabled={disabled}
      className={`rounded-md p-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-40 ${
        active
          ? "bg-[#ff9800]/[0.12] text-[#ffb74d]"
          : "text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
      }`}
    >
      {children}
    </button>
  );
}

function SourcesPill({
  sources,
  active,
  onClick,
}: {
  sources: AssistantSource[];
  active: boolean;
  onClick: () => void;
}) {
  const icons = sources.slice(0, 4);
  const label = `${sources.length} web page${sources.length === 1 ? "" : "s"}`;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={active}
      aria-label={`${label} — open sources`}
      className={`group/pill inline-flex items-center gap-2 rounded-full border py-1 pl-1.5 pr-2.5 text-[11.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 ${
        active
          ? "border-[#ff9800]/45 bg-[#ff9800]/[0.08] text-zinc-100"
          : "border-white/[0.09] bg-white/[0.03] text-zinc-300 hover:border-white/[0.18] hover:bg-white/[0.06] hover:text-zinc-100"
      }`}
    >
      <span className="flex items-center -space-x-1.5" aria-hidden>
        {icons.map((source, index) => (
          <Favicon
            key={`${source.url}-${index}`}
            domain={source.domain}
            className="h-[18px] w-[18px] rounded-full bg-[#1b1b20] object-cover ring-1 ring-white/15"
          />
        ))}
      </span>
      <span className="font-medium">{label}</span>
      <ChevronDown
        className={`h-3 w-3 transition-transform ${
          active ? "rotate-180 text-[#ff9800]" : "text-zinc-500 group-hover/pill:text-zinc-300"
        }`}
        aria-hidden
      />
    </button>
  );
}

export default function MessageList({
  messages,
  summary,
  summaryCoveredCount,
  sending,
  statusIndex,
  elapsed,
  compacting,
  loadingChat,
  reduceMotion,
  copiedId,
  onCopyMessage,
  onProposalUpdate,
  onToast,
  onOpenImage,
  onPickStarter,
  onOpenSources,
  activeSourcesMessageId,
  onRegenerate,
  startersDisabled,
  bottomRef,
}: Props) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [feedback, setFeedback] = useState<Record<string, "up" | "down">>({});
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  const coveredCount = useMemo(() => {
    if (!summaryCoveredCount || summaryCoveredCount <= 0) return 0;
    const total = messages.filter((message) => !message.error).length;
    return Math.min(summaryCoveredCount, total);
  }, [messages, summaryCoveredCount]);
  const dividerId = useMemo(() => {
    if (coveredCount <= 0) return null;
    let seen = 0;
    for (const message of messages) {
      if (message.error) continue;
      if (seen === coveredCount) return message.id;
      seen += 1;
    }
    return null;
  }, [messages, coveredCount]);

  const lastAssistantId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.role === "assistant" && !message.error) return message.id;
    }
    return null;
  }, [messages]);

  const showEmpty = messages.length === 0 && !sending && !loadingChat;

  useGsapEffect(
    rootRef,
    (gsap, root) => {
      const mark = root.querySelector<HTMLElement>('[data-gsap="empty-mark"]');
      if (!mark) return;
      const starters = root.querySelectorAll<HTMLElement>('[data-gsap="starter-row"]');
      const tl = gsap.timeline();
      tl.fromTo(
        mark,
        { rotateY: -170, rotateX: 12, scale: 0.5, opacity: 0 },
        {
          rotateY: 0,
          rotateX: 0,
          scale: 1,
          opacity: 1,
          duration: 0.75,
          ease: "back.out(1.7)",
        },
      );
      if (starters.length > 0) {
        tl.fromTo(
          starters,
          { opacity: 0, y: 10 },
          { opacity: 1, y: 0, duration: 0.26, stagger: 0.05, ease: "power2.out", clearProps: "transform" },
          "-=0.4",
        );
      }
      const float = gsap.to(mark, {
        y: -5,
        rotateY: 16,
        rotateX: -5,
        duration: 2.6,
        ease: "sine.inOut",
        repeat: -1,
        yoyo: true,
        delay: 0.8,
      });
      return () => {
        tl.kill();
        float.kill();
      };
    },
    [showEmpty],
    showEmpty && !reduceMotion,
  );

  useEffect(
    () => () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    },
    [],
  );

  function toggleFeedback(id: string, value: "up" | "down") {
    setFeedback((prev) => {
      const next = { ...prev };
      if (next[id] === value) delete next[id];
      else next[id] = value;
      return next;
    });
  }

  function toggleSpeech(message: AssistantChatMessage) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      onToast("Speech playback is not supported in this browser.", "info");
      return;
    }
    const synth = window.speechSynthesis;
    if (speakingId === message.id) {
      synth.cancel();
      setSpeakingId(null);
      return;
    }
    synth.cancel();
    const spoken = stripMarkdown(message.text).slice(0, 3800);
    if (!spoken) return;
    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = /[\u0900-\u097F]/.test(spoken) ? "hi-IN" : "en-IN";
    utterance.onend = () => setSpeakingId((current) => (current === message.id ? null : current));
    utterance.onerror = () => setSpeakingId((current) => (current === message.id ? null : current));
    synth.speak(utterance);
    setSpeakingId(message.id);
  }

  async function shareMessage(message: AssistantChatMessage) {
    const plain = stripMarkdown(message.text);
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "AdminAssistant reply", text: plain.slice(0, 2000) });
        return;
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(message.text);
      onToast("Reply copied — share it from the clipboard.", "ok");
    } catch {
      onToast("Could not copy the reply to share.", "error");
    }
  }

  function saveMessage(message: AssistantChatMessage) {
    downloadText(`reply-${message.id}.md`, message.text, "text/markdown;charset=utf-8");
    onToast("Reply saved as Markdown.", "ok");
  }

  if (loadingChat) {
    return (
      <div className="relative mx-auto w-full max-w-3xl space-y-5 px-4 py-10 sm:px-6">
        <div className="h-4 w-36 animate-pulse rounded bg-white/[0.05]" />
        <div className="ml-auto h-16 w-2/3 animate-pulse rounded-2xl bg-white/[0.04]" />
        <div className="h-24 w-full animate-pulse rounded-2xl bg-white/[0.04]" />
        <p className="flex items-center gap-2 text-[11px] text-zinc-500">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          Loading chat from GitHub…
        </p>
      </div>
    );
  }

  if (showEmpty) {
    return (
      <div
        ref={rootRef}
        className="relative mx-auto flex min-h-full w-full max-w-2xl flex-col items-center justify-center px-5 py-14 text-center"
        style={{ perspective: "900px" }}
      >
        <div className="flex items-center gap-2.5">
          <span
            data-gsap="empty-mark"
            className="inline-flex"
            style={{ transformStyle: "preserve-3d" }}
          >
            <BrandMark className="h-6 w-6 shrink-0 text-[#ff9800] sm:h-7 sm:w-7" />
          </span>
          <h1 className="text-[26px] font-semibold tracking-[-0.03em] text-zinc-100 sm:text-[32px]">
            What should we look into?
          </h1>
        </div>
        <p className="mt-2.5 max-w-sm text-[13px] leading-relaxed text-zinc-500">
          Code, catalogue, link health or Next on ToTT — poochho kuch bhi.
        </p>

        <div className="mt-8 w-full max-w-sm space-y-0.5 text-left">
          {STARTERS.map((starter, index) => {
            const Icon = STARTER_ICONS[index] ?? Code2;
            return (
              <button
                key={starter.label}
                type="button"
                data-gsap="starter-row"
                onClick={() => onPickStarter(starter.prompt)}
                disabled={startersDisabled}
                title={starter.prompt}
                className="group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13.5px] text-zinc-400 transition-colors hover:bg-white/[0.04] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Icon
                  className="h-4 w-4 shrink-0 text-zinc-500 transition-colors group-hover:text-zinc-300"
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate">{starter.label}</span>
                <span
                  className="shrink-0 text-[10px] text-zinc-700 opacity-0 transition-opacity group-hover:opacity-100"
                  aria-hidden
                >
                  ↵
                </span>
              </button>
            );
          })}
        </div>

        <p className="mt-8 text-[11px] text-zinc-600">Approvals gate writes</p>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative mx-auto w-full max-w-3xl space-y-7 px-4 py-6 pb-10 sm:px-6">
      {messages.map((message) => {
        const isUser = message.role === "user";
        const diagnostic = decodeProviderAttempts(message.attempts);
        // Keep the action row quiet until the reply is pointed at; an active
        // state (copied, reading aloud, rated) stays visible on its own.
        const actionRowActive =
          copiedId === message.id ||
          speakingId === message.id ||
          feedback[message.id] !== undefined;

        return (
          <Fragment key={message.id}>
            {dividerId === message.id ? (
              <CompactionDivider covered={coveredCount} summary={summary} />
            ) : null}
            <motion.div
              data-message-id={message.id}
              initial={reduceMotion ? false : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
              className={`group scroll-mt-6 ${isUser ? "flex justify-end" : ""}`}
            >
              {isUser ? (
                <div className="max-w-[88%] sm:max-w-[78%]">
                  <div className="rounded-2xl rounded-br-md bg-white/[0.07] px-4 py-2.5">
                    <MessageAttachments message={message} onOpenImage={onOpenImage} />
                    <div className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-zinc-100">
                      {message.text}
                    </div>
                  </div>
                  <div className="mt-1 flex items-center justify-end gap-1.5 pr-1 text-[10.5px] text-zinc-600 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    <User className="h-2.5 w-2.5" aria-hidden />
                    <span title={new Date(message.at).toLocaleString("en-IN")}>
                      {formatClock(message.at)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="group flex gap-3">
                  <Avatar provider={message.provider} />
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-500 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                      <span className="font-medium text-zinc-300">AdminAssistant</span>
                      {message.provider ? (
                        <span
                          className="max-w-[220px] truncate text-zinc-600"
                          title={`${message.provider}/${message.model ?? ""}`}
                        >
                          {message.provider}/{message.model}
                        </span>
                      ) : null}
                      <span className="text-zinc-600" title={new Date(message.at).toLocaleString("en-IN")}>
                        {formatClock(message.at)}
                      </span>
                    </div>

                    {message.error ? (
                      <div
                        className="flex items-start gap-2.5 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-4 py-3 text-[13.5px] text-red-200"
                        role="alert"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden />
                        <div className="min-w-0 space-y-1">
                          <p className="font-medium text-red-100">Assistant could not answer</p>
                          <p className="break-words text-red-200/90">{message.text}</p>
                        </div>
                      </div>
                    ) : (
                      <>
                        <AssistantMarkdown
                          text={message.text}
                          sources={message.sources}
                          onCitationClick={
                            message.sources && message.sources.length > 0
                              ? (index) => onOpenSources(message, index)
                              : undefined
                          }
                        />

                        {message.sources && message.sources.length > 0 ? (
                          <div className="mt-2">
                            <SourcesPill
                              sources={message.sources}
                              active={activeSourcesMessageId === message.id}
                              onClick={() => onOpenSources(message)}
                            />
                          </div>
                        ) : null}

                        <div
                          className={`mt-1 flex flex-wrap items-center gap-0.5 transition-opacity ${
                            actionRowActive
                              ? "opacity-100"
                              : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                          }`}
                        >
                          <ActionButton
                            label={copiedId === message.id ? "Copied reply" : "Copy reply"}
                            onClick={() => onCopyMessage(message)}
                          >
                            {copiedId === message.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden />
                            ) : (
                              <Copy className="h-3.5 w-3.5" aria-hidden />
                            )}
                          </ActionButton>
                          {onRegenerate && lastAssistantId === message.id && !sending ? (
                            <ActionButton
                              label="Regenerate reply"
                              onClick={() => onRegenerate(message)}
                            >
                              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                            </ActionButton>
                          ) : null}
                          <ActionButton
                            label="Helpful"
                            active={feedback[message.id] === "up"}
                            onClick={() => toggleFeedback(message.id, "up")}
                          >
                            <ThumbsUp className="h-3.5 w-3.5" aria-hidden />
                          </ActionButton>
                          <ActionButton
                            label="Not helpful"
                            active={feedback[message.id] === "down"}
                            onClick={() => toggleFeedback(message.id, "down")}
                          >
                            <ThumbsDown className="h-3.5 w-3.5" aria-hidden />
                          </ActionButton>
                          <ActionButton
                            label={speakingId === message.id ? "Stop reading aloud" : "Read aloud"}
                            active={speakingId === message.id}
                            onClick={() => toggleSpeech(message)}
                          >
                            {speakingId === message.id ? (
                              <VolumeX className="h-3.5 w-3.5" aria-hidden />
                            ) : (
                              <Volume2 className="h-3.5 w-3.5" aria-hidden />
                            )}
                          </ActionButton>
                          <ActionButton label="Share reply" onClick={() => void shareMessage(message)}>
                            <Share2 className="h-3.5 w-3.5" aria-hidden />
                          </ActionButton>
                          <ActionButton
                            label="Save reply as Markdown"
                            onClick={() => saveMessage(message)}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden />
                          </ActionButton>
                        </div>
                      </>
                    )}

                    {diagnostic.length > 0 ? (
                      <div className="mt-1.5 break-words text-[10px] text-zinc-600 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                        attempts · {diagnostic.join(" → ")}
                      </div>
                    ) : null}

                    {message.traces && message.traces.length > 0 ? (
                      <ToolTraceList traces={message.traces} />
                    ) : null}

                    {message.proposals && message.proposals.length > 0 ? (
                      <div>
                        {message.proposals.map((proposal) => (
                          <ProposalCard
                            key={proposal.id}
                            proposal={proposal}
                            onUpdate={(updated) => onProposalUpdate(message.id, updated)}
                            onToast={onToast}
                          />
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              )}
            </motion.div>
          </Fragment>
        );
      })}

      {coveredCount > 0 && !dividerId ? (
        <CompactionDivider covered={coveredCount} summary={summary} />
      ) : null}

      {compacting && !sending ? (
        <div className="flex items-start gap-3" aria-live="polite">
          <Avatar />
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[12.5px] text-zinc-300">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Summarizing older turns…
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              Falls back to a compact heuristic summary if the provider is unavailable.
            </p>
          </div>
        </div>
      ) : null}

      {sending ? (
        <div className="flex items-start gap-3" aria-live="polite">
          <Avatar />
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[12.5px] text-zinc-300">
              <span>{STATUS_LABELS[statusIndex % STATUS_LABELS.length]}</span>
              <motion.span
                className="inline-flex gap-0.5"
                aria-hidden
                animate={reduceMotion ? undefined : { opacity: [0.35, 1, 0.35] }}
                transition={{ duration: 1.2, repeat: Infinity }}
              >
                <span>.</span>
                <span>.</span>
                <span>.</span>
              </motion.span>
              <span className="text-zinc-600">{elapsed}s</span>
            </div>
          </div>
        </div>
      ) : null}

      <div ref={bottomRef} />
    </div>
  );
}
