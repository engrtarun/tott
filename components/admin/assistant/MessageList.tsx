"use client";

import { Fragment, useMemo } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  Check,
  Code2,
  Copy,
  GraduationCap,
  Image as ImageIcon,
  Loader2,
  User,
} from "lucide-react";
import type {
  AssistantChatMessage,
  AssistantContextSnapshot,
  AssistantProposal,
} from "@/lib/admin-assistant/types";
import AssistantMarkdown from "./AssistantMarkdown";
import BrandMark from "./BrandMark";
import ProviderIcon, { providerIconSrc } from "./ProviderIcon";
import ToolTraceList from "./ToolTraceList";
import ProposalCard from "./ProposalCard";
import {
  STARTERS,
  STATUS_LABELS,
  decodeProviderAttempts,
  formatClock,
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
  context: AssistantContextSnapshot | null;
  onCopyMessage: (message: AssistantChatMessage) => void;
  onProposalUpdate: (messageId: string, proposal: AssistantProposal) => void;
  onToast: (text: string, tone?: ToastTone) => void;
  onOpenImage: (image: LightboxImage) => void;
  onPickStarter: (prompt: string) => void;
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
  context,
  onCopyMessage,
  onProposalUpdate,
  onToast,
  onOpenImage,
  onPickStarter,
  startersDisabled,
  bottomRef,
}: Props) {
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

  if (messages.length === 0 && !sending) {
    return (
      <div className="relative mx-auto flex min-h-full w-full max-w-2xl flex-col items-center justify-center px-5 py-14 text-center">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-6 w-6 shrink-0 text-[#ff9800] sm:h-7 sm:w-7" />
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

        <p className="mt-8 text-[11px] text-zinc-600">
          {context
            ? `${context.tools.length} tools · ${context.knowledge.skills} skills · approvals gate writes`
            : "Approvals gate writes"}
        </p>
      </div>
    );
  }

  return (
    <div className="relative mx-auto w-full max-w-3xl space-y-7 px-4 py-6 pb-10 sm:px-6">
      {messages.map((message) => {
        const isUser = message.role === "user";
        const diagnostic = decodeProviderAttempts(message.attempts);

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
              className={isUser ? "flex scroll-mt-6 justify-end" : "scroll-mt-6"}
            >
              {isUser ? (
                <div className="max-w-[88%] sm:max-w-[78%]">
                  <div className="rounded-2xl rounded-br-md bg-white/[0.07] px-4 py-2.5">
                    <MessageAttachments message={message} onOpenImage={onOpenImage} />
                    <div className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-zinc-100">
                      {message.text}
                    </div>
                  </div>
                  <div className="mt-1 flex items-center justify-end gap-1.5 pr-1 text-[10.5px] text-zinc-600">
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
                    <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-500">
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
                      {!message.error ? (
                        <button
                          type="button"
                          onClick={() => onCopyMessage(message)}
                          aria-label="Copy reply"
                          className="rounded p-0.5 text-zinc-600 transition-opacity hover:text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                        >
                          {copiedId === message.id ? (
                            <Check className="h-3 w-3 text-emerald-400" aria-hidden />
                          ) : (
                            <Copy className="h-3 w-3" aria-hidden />
                          )}
                        </button>
                      ) : null}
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
                      <AssistantMarkdown text={message.text} />
                    )}

                    {diagnostic.length > 0 ? (
                      <div className="mt-1.5 break-words text-[10px] text-zinc-600">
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
            <p className="mt-1 text-[11px] text-zinc-500">
              Tools run server-side; traces and proposals appear with the reply.
            </p>
          </div>
        </div>
      ) : null}

      <div ref={bottomRef} />
    </div>
  );
}
