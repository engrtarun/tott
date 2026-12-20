"use client";

import {
  Clapperboard,
  Cloud,
  Database,
  FolderCode,
  Gauge,
  GraduationCap,
  Plug,
  RefreshCw,
  Server,
  ShieldCheck,
  Wrench,
  X,
} from "lucide-react";
import type { AssistantContextSnapshot } from "@/lib/admin-assistant/types";

export type ContextUsage = {
  tokens: number;
  compactAt: number;
  windowTokens?: number;
  messages: number;
  covered: number;
  summaryChars: number;
  lastTurn?: {
    estimatedTokens: number;
    historyMessages: number;
    systemChars: number;
    compacted?: boolean;
    summaryApplied?: boolean;
  } | null;
};

type Props = {
  context: AssistantContextSnapshot | null;
  loading: boolean;
  usage: ContextUsage;
  onRefresh: () => void;
  onClose?: () => void;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortDate(iso: string | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" });
}

function shortTokens(value: number): string {
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(2))}M`;
  if (value >= 1_000) return `${Number((value / 1_000).toFixed(1))}K`;
  return String(value);
}

function StatusDot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  const color = ok ? "bg-emerald-400" : warn ? "bg-amber-400" : "bg-zinc-600";
  return <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${color}`} aria-hidden />;
}

function Row({
  label,
  value,
  ok,
  warn,
  title,
}: {
  label: string;
  value: string;
  ok?: boolean;
  warn?: boolean;
  title?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1 text-xs" title={title}>
      <span className="flex min-w-0 items-center gap-1.5 text-zinc-400">
        {ok !== undefined ? <StatusDot ok={ok} warn={warn} /> : null}
        <span className="truncate">{label}</span>
      </span>
      <span className="max-w-[52%] shrink-0 truncate text-right font-mono text-[11px] text-zinc-200">
        {value}
      </span>
    </div>
  );
}

/**
 * Closed by default: the rail only shows what is live (the context meter and
 * anything waiting for approval). Every diagnostic block sits behind one click.
 */
function Disclosure({
  icon,
  label,
  meta,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  meta?: string;
  children: React.ReactNode;
}) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md px-1 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-500 transition-colors hover:bg-white/[0.04] hover:text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 [&::-webkit-details-marker]:hidden">
        <svg
          viewBox="0 0 12 12"
          className="h-2.5 w-2.5 shrink-0 fill-none stroke-current stroke-1.5 transition-transform [details[open]_&]:rotate-90"
          aria-hidden
        >
          <path d="M4.5 2.5 8 6l-3.5 3.5" />
        </svg>
        {icon}
        <span className="truncate">{label}</span>
        {meta ? (
          <span className="ml-auto shrink-0 font-mono text-[10px] normal-case tracking-normal text-zinc-600">
            {meta}
          </span>
        ) : null}
      </summary>
      <div className="space-y-0.5 pb-2 pl-5 pr-1 pt-1">{children}</div>
    </details>
  );
}

export default function ContextRail({ context, loading, usage, onRefresh, onClose }: Props) {
  const ratio = usage.compactAt > 0 ? usage.tokens / usage.compactAt : 0;
  const meterColor = ratio >= 0.9 ? "bg-red-400" : ratio >= 0.6 ? "bg-amber-400" : "bg-emerald-400";
  const meterWidth = Math.min(100, Math.round(ratio * 100));
  const readCount = context?.tools.filter((tool) => tool.class === "read").length ?? 0;
  const proposalCount = context?.tools.filter((tool) => tool.class === "proposal").length ?? 0;
  const pending = context?.integrations.proposals.pending ?? 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0b0b0d]">
      <div className="flex items-center justify-between gap-2 px-4 pb-1 pt-3">
        <div className="text-[11px] font-medium uppercase tracking-[0.16em] text-zinc-500">
          Context inspector
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh context"
            className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden />
          </button>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close context inspector"
              className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 xl:hidden"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-4 pb-5 pt-3">
        {!context ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="h-8 animate-pulse rounded-md bg-white/[0.04]" />
            ))}
            <p className="pt-2 text-xs text-zinc-500">Loading context…</p>
          </div>
        ) : (
          <>
            <section
              aria-label="Context window"
              className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-2.5"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-[11px] text-zinc-200">
                  ~{usage.tokens.toLocaleString("en-IN")} tokens
                </span>
                <span className="font-mono text-[10px] text-zinc-500">
                  compact {shortTokens(usage.compactAt)}
                </span>
              </div>
              <div
                className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/[0.06]"
                role="meter"
                aria-label="Estimated context tokens versus compaction threshold"
                aria-valuemin={0}
                aria-valuemax={usage.compactAt}
                aria-valuenow={Math.min(usage.tokens, usage.compactAt)}
              >
                <div
                  className={`h-full rounded-full transition-[width] duration-300 ${meterColor}`}
                  style={{ width: `${Math.max(usage.tokens > 0 ? 2 : 0, meterWidth)}%` }}
                />
              </div>
              {ratio >= 0.6 ? (
                <p className="mt-1.5 font-mono text-[10px] text-amber-300/90">
                  {ratio >= 0.9
                    ? "compaction triggers next turn"
                    : "auto-compaction approaching"}
                </p>
              ) : null}
            </section>

            {pending > 0 ? (
              <p className="flex items-center gap-1.5 rounded-md border border-[#ff9800]/25 bg-[#ff9800]/[0.06] px-2.5 py-1.5 text-[11px] leading-snug text-[#ffb74d]">
                <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden />
                {pending} proposal{pending === 1 ? "" : "s"} awaiting approval
              </p>
            ) : null}

            <Disclosure icon={<Gauge className="h-3 w-3" aria-hidden />} label="Window">
              <Row label="Messages" value={String(usage.messages)} />
              <Row
                label={usage.covered > 0 ? `Covered by summary` : "Rolling summary"}
                value={usage.covered > 0 ? `${usage.covered} msg · ${usage.summaryChars} chars` : "none"}
              />
              {usage.lastTurn ? (
                <Row
                  label="Last turn"
                  value={`~${usage.lastTurn.estimatedTokens.toLocaleString("en-IN")} tok · ${usage.lastTurn.historyMessages} hist`}
                  title={`System prompt ${usage.lastTurn.systemChars} chars${
                    usage.lastTurn.compacted ? " · auto-compacted" : ""
                  }${usage.lastTurn.summaryApplied ? " · summary applied" : ""}`}
                />
              ) : null}
            </Disclosure>

            <Disclosure icon={<Plug className="h-3 w-3" aria-hidden />} label="Providers">
              <Row
                label={`Groq · ${context.providers.groq.model}`}
                value={
                  context.providers.groq.configured
                    ? context.providers.groq.source === "admin"
                      ? "admin key"
                      : "env key"
                    : "missing"
                }
                ok={context.providers.groq.configured}
                title={`Vision: ${context.providers.groq.visionModel}`}
              />
              <Row
                label={`OpenRouter · ${context.providers.openrouter.model}`}
                value={context.providers.openrouter.configured ? "configured" : "not set"}
                ok={context.providers.openrouter.configured}
              />
              <Row
                label={`Qwen · ${context.providers.qwen.model}`}
                value={
                  !context.providers.qwen.configured
                    ? "bridge off"
                    : context.providers.qwen.chatEnabled
                      ? "chat on"
                      : "chat opt-in"
                }
                ok={context.providers.qwen.configured && context.providers.qwen.chatEnabled}
                warn={context.providers.qwen.configured && !context.providers.qwen.chatEnabled}
              />
              <p className="mt-1 text-[11px] leading-snug text-zinc-500">{context.providers.qwen.note}</p>
              <div className="mt-1.5">
                <Row
                  label={`Gemini · ${context.providers.gemini.model}`}
                  value={
                    !context.providers.gemini.configured
                      ? "not set"
                      : context.providers.gemini.source === "admin"
                        ? "admin key"
                        : "env key"
                  }
                  ok={context.providers.gemini.configured}
                />
                <Row
                  label={`Web search · ${context.web.provider}`}
                  value={context.web.configured ? (context.web.keyed ? "keyed" : "keyless") : "off"}
                  ok={context.web.configured}
                  warn={!context.web.keyed}
                />
              </div>
            </Disclosure>

            <Disclosure icon={<Clapperboard className="h-3 w-3" aria-hidden />} label="Integrations">
              <Row
                label={`Qwen bridge${context.integrations.qwen.model ? ` · ${context.integrations.qwen.model}` : ""}`}
                value={
                  !context.integrations.qwen.configured
                    ? "not set"
                    : !context.integrations.qwen.online
                      ? "offline"
                      : context.integrations.qwen.qwenAuthenticated === false
                        ? "session revoked"
                        : "online"
                }
                ok={
                  context.integrations.qwen.configured &&
                  context.integrations.qwen.online &&
                  context.integrations.qwen.qwenAuthenticated !== false
                }
                warn={context.integrations.qwen.configured && !context.integrations.qwen.online}
                title={context.integrations.qwen.error}
              />
              {context.integrations.qwen.error ? (
                <p className="mb-1 text-[11px] leading-snug text-amber-300/80">
                  {context.integrations.qwen.error}
                </p>
              ) : null}
              <Row
                label={`yt-dlp runner${context.integrations.ytdlp.ytdlpVersion ? ` · ${context.integrations.ytdlp.ytdlpVersion}` : ""}`}
                value={
                  !context.integrations.ytdlp.configured
                    ? "not set"
                    : !context.integrations.ytdlp.online
                      ? "offline"
                      : context.integrations.ytdlp.downloadEnabled === false
                        ? "info only"
                        : "online"
                }
                ok={context.integrations.ytdlp.configured && context.integrations.ytdlp.online}
                warn={context.integrations.ytdlp.configured && !context.integrations.ytdlp.online}
                title={context.integrations.ytdlp.error}
              />
              {context.integrations.ytdlp.error ? (
                <p className="mb-1 text-[11px] leading-snug text-amber-300/80">
                  {context.integrations.ytdlp.error}
                </p>
              ) : null}
              <Row
                label="Proposals"
                value={`${context.integrations.proposals.pending} pending${
                  context.integrations.proposals.persistent ? " · mongo" : " · memory"
                }`}
                ok={context.integrations.proposals.persistent}
                warn={!context.integrations.proposals.persistent}
              />
            </Disclosure>

            <Disclosure icon={<Server className="h-3 w-3" aria-hidden />} label="Storage">
              <Row label="MongoDB" value={context.storage.mongodb ? "configured" : "not set"} ok={context.storage.mongodb} />
              <Row label="GitHub state" value={context.storage.github ? "configured" : "not set"} ok={context.storage.github} />
              <Row label="Local dev file" value={context.storage.devFile ? "available" : "off"} ok={context.storage.devFile} />
              <Row
                label="Chat history"
                value={context.storage.chats.mode === "github" ? "GitHub sync" : "local browser"}
                ok={context.storage.chats.mode === "github"}
                warn={context.storage.chats.mode !== "github"}
              />
              {context.storage.chats.repo ? (
                <p className="mt-0.5 truncate font-mono text-[10px] text-zinc-600" title={`${context.storage.chats.repo}/${context.storage.chats.path ?? ""}`}>
                  <Cloud className="mr-1 inline h-2.5 w-2.5" aria-hidden />
                  {context.storage.chats.repo}/{context.storage.chats.path ?? "admin-chats"}
                </p>
              ) : null}
              {context.storage.chats.reason ? (
                <p className="mt-0.5 text-[11px] leading-snug text-zinc-500">{context.storage.chats.reason}</p>
              ) : null}
            </Disclosure>

            <Disclosure
              icon={<Database className="h-3 w-3" aria-hidden />}
              label="Database"
              meta={
                context.database.configured && context.database.collections
                  ? String(context.database.collections.length)
                  : undefined
              }
            >
              {context.database.configured && context.database.collections ? (
                context.database.collections.map((collection) => (
                  <Row
                    key={collection.name}
                    label={collection.name}
                    value={collection.count >= 0 ? String(collection.count) : "n/a"}
                    ok={collection.count >= 0}
                  />
                ))
              ) : (
                <p className="text-xs text-zinc-500">
                  MongoDB not configured. Tools fall back to the bundled static catalogue.
                </p>
              )}
            </Disclosure>

            <Disclosure icon={<FolderCode className="h-3 w-3" aria-hidden />} label="Knowledge">
              <Row label="Snapshot files" value={String(context.knowledge.files)} />
              <Row label="Snapshot size" value={formatBytes(context.knowledge.bytes)} />
              <Row label="Generated" value={shortDate(context.knowledge.generatedAt)} />
              {context.knowledge.skipped > 0 ? (
                <Row label="Skipped files" value={String(context.knowledge.skipped)} />
              ) : null}
              <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5">
                <span className="flex items-center gap-1.5 text-xs text-zinc-400">
                  <GraduationCap className="h-3 w-3 text-[#ff9800]" aria-hidden />
                  Vault skills
                </span>
                <span className="font-mono text-[11px] text-zinc-200">
                  {context.knowledge.skills} · {shortDate(context.knowledge.skillsGeneratedAt)}
                </span>
              </div>
              <p className="mt-1 font-mono text-[10px] text-zinc-600">
                npm run assistant:index · assistant:skills
              </p>
            </Disclosure>

            <Disclosure
              icon={<Wrench className="h-3 w-3" aria-hidden />}
              label="Tools"
              meta={`${context.tools.length} · ${readCount} read · ${proposalCount} approval`}
            >
              <ul className="space-y-1.5">
                {context.tools.map((tool) => (
                  <li
                    key={tool.name}
                    className="rounded-md border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[11px] text-zinc-200">{tool.name}</span>
                      <span
                        className={`shrink-0 rounded border px-1 py-px font-mono text-[9px] uppercase tracking-wider ${
                          tool.class === "proposal"
                            ? "border-[#ff9800]/30 bg-[#ff9800]/10 text-[#ff9800]"
                            : "border-white/10 text-zinc-500"
                        }`}
                      >
                        {tool.class === "proposal" ? "approval" : "auto-read"}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-zinc-500">{tool.description}</p>
                  </li>
                ))}
              </ul>
            </Disclosure>
          </>
        )}
      </div>
    </div>
  );
}
