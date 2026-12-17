"use client";

import { Fragment, useMemo } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  Check,
  Copy,
  Image as ImageIcon,
  Loader2,
  Minimize2,
  ShieldCheck,
  User,
} from "lucide-react";
import type {
  AssistantChatMessage,
  AssistantContextSnapshot,
  AssistantProposal,
} from "@/lib/admin-assistant/types";
import AssistantMarkdown from "./AssistantMarkdown";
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

function CompactionDivider({ covered, summary }: { covered: number; summary?: string }) {
  const label = `Context compacted · ${covered} earlier message${covered === 1 ? "" : "s"} summarized`;
  return (
    <div
      className="flex items-center gap-3"
      role="separator"
      aria-label={label}
    >
      <div className="h-px flex-1 bg-white/[0.08]" />
      {summary ? (
        <details className="min-w-0 max-w-[94%] text-center">
          <summary className="cursor-pointer list-none rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500 transition-colors hover:border-[#ff9800]/30 hover:text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 [&::-webkit-details-marker]:hidden">
            {label}
          </summary>
          <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-white/[0.06] bg-[#0c0c10] px-3 py-2 text-left font-mono text-[11px] leading-relaxed text-zinc-400">
            {summary}
          </pre>
        </details>
      ) : (
        <span className="rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
          {label}
        </span>
      )}
      <div className="h-px flex-1 bg-white/[0.08]" />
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
            className="relative h-20 w-20 overflow-hidden rounded-lg border border-white/10 bg-black/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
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
            className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 font-mono text-[10px] text-zinc-400"
          >
            <ImageIcon className="h-3 w-3 shrink-0 text-zinc-500" aria-hidden />
            <span className="truncate">{attachment.name}</span>
          </span>
        ),
      )}
    </div>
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
      <div className="relative mx-auto w-full max-w-3xl space-y-4 px-4 py-8 sm:px-6">
        <div className="h-4 w-40 animate-pulse rounded bg-white/[0.05]" />
        <div className="ml-auto h-20 w-2/3 animate-pulse rounded-2xl bg-white/[0.04]" />
        <div className="h-28 w-full animate-pulse rounded-2xl bg-white/[0.04]" />
        <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          Loading chat from GitHub…
        </p>
      </div>
    );
  }

  if (messages.length === 0 && !sending) {
    return (
      <div className="relative mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-4 py-10 sm:px-6">
        <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.24em] text-[#ff9800]/80">
          TOTT · mission control
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
          Ask the codebase.
        </h1>
        <p className="mt-3 max-w-xl text-sm leading-relaxed text-zinc-400">
          Grounded answers about TOTT&apos;s code, MongoDB catalogue, link health, automation and
          integrations. Reads run automatically with visible traces; every change becomes a proposal you
          approve.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
          <span className="inline-flex items-center gap-1 rounded border border-emerald-400/20 bg-emerald-400/[0.05] px-2 py-1 text-emerald-200/90">
            <ShieldCheck className="h-3 w-3" aria-hidden />
            Approvals gate writes
          </span>
          <span className="rounded border border-white/[0.08] bg-white/[0.02] px-2 py-1">
            {context ? `${context.knowledge.files} files indexed` : "Loading snapshot…"}
          </span>
          <span className="rounded border border-white/[0.08] bg-white/[0.02] px-2 py-1">
            {context ? `${context.knowledge.skills} skills` : "…"}
          </span>
          <span className="rounded border border-white/[0.08] bg-white/[0.02] px-2 py-1">
            {context ? `${context.tools.length} tools` : "…"}
          </span>
          <span className="rounded border border-white/[0.08] bg-white/[0.02] px-2 py-1">
            {context ? `web · ${context.web.provider}` : "…"}
          </span>
        </div>

        <div className="mt-8 grid gap-2 sm:grid-cols-2">
          {STARTERS.map((starter) => (
            <button
              key={starter.label}
              type="button"
              onClick={() => onPickStarter(starter.prompt)}
              disabled={startersDisabled}
              className="group rounded-xl border border-white/[0.08] bg-[#0e0e11]/80 p-3.5 text-left transition-colors hover:border-[#ff9800]/35 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-500 transition-colors group-hover:text-[#ff9800]">
                {starter.label}
              </div>
              <div className="mt-1.5 text-[13px] leading-snug text-zinc-300">{starter.prompt}</div>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="relative mx-auto w-full max-w-3xl space-y-6 px-4 py-6 sm:px-6">
      {messages.map((message) => {
        const isUser = message.role === "user";
        const diagnostic = decodeProviderAttempts(message.attempts);

        return (
          <Fragment key={message.id}>
            {dividerId === message.id ? (
              <CompactionDivider covered={coveredCount} summary={summary} />
            ) : null}
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className={isUser ? "flex justify-end" : ""}
            >
              {isUser ? (
                <div className="max-w-[92%] rounded-2xl rounded-br-md border border-white/[0.08] bg-white/[0.055] px-4 py-3">
                  <div className="mb-1 flex items-center justify-end gap-1.5 font-mono text-[10px] uppercase tracking-widest text-zinc-500">
                    You · {formatClock(message.at)}
                    <User className="h-3 w-3" aria-hidden />
                  </div>
                  <MessageAttachments message={message} onOpenImage={onOpenImage} />
                  <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-zinc-100">
                    {message.text}
                  </div>
                </div>
              ) : (
                <div className="group">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#ff9800]/90">
                      Assistant
                    </span>
                    {message.provider ? (
                      <span
                        className="max-w-[200px] truncate rounded border border-white/[0.08] bg-white/[0.02] px-1.5 py-0.5 font-mono text-[10px] text-zinc-500"
                        title={`${message.provider}/${message.model ?? ""}`}
                      >
                        {message.provider}/{message.model}
                      </span>
                    ) : null}
                    <span className="font-mono text-[10px] text-zinc-600">{formatClock(message.at)}</span>
                    {!message.error ? (
                      <button
                        type="button"
                        onClick={() => onCopyMessage(message)}
                        aria-label="Copy reply"
                        className="rounded p-1 text-zinc-600 transition-opacity hover:bg-white/[0.06] hover:text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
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
                      className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/[0.07] px-4 py-3 text-sm text-red-200"
                      role="alert"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden />
                      <div className="min-w-0 space-y-1">
                        <p className="font-medium text-red-100">Assistant could not answer</p>
                        <p className="break-words text-[13px] text-red-200/90">{message.text}</p>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl rounded-tl-md border border-white/[0.08] bg-[#0e0e11]/85 px-4 py-3">
                      <AssistantMarkdown text={message.text} />
                    </div>
                  )}

                  {diagnostic.length > 0 ? (
                    <div className="mt-1.5 break-words font-mono text-[10px] text-zinc-600">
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
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#ff9800]/30 bg-[#ff9800]/10 text-[#ff9800]">
            <Minimize2 className="h-3.5 w-3.5" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-mono text-xs text-zinc-300">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Summarizing older turns into a rolling summary…
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              Falls back to a compact heuristic summary if the provider is unavailable.
            </p>
          </div>
        </div>
      ) : null}

      {sending ? (
        <div className="flex items-start gap-3" aria-live="polite">
          <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[#ff9800]/30 bg-[#ff9800]/10 text-[#ff9800]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-mono text-xs text-zinc-300">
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
              Tools run server-side; observations and any proposals appear with the reply.
            </p>
          </div>
        </div>
      ) : null}

      <div ref={bottomRef} />
    </div>
  );
}
