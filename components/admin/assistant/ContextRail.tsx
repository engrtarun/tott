"use client";

import { Database, FolderCode, Plug, RefreshCw, Server, Wrench, X } from "lucide-react";
import type { AssistantContextSnapshot } from "@/lib/admin-assistant/types";

type Props = {
  context: AssistantContextSnapshot | null;
  loading: boolean;
  onRefresh: () => void;
  onClose?: () => void;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function StatusDot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  const color = ok ? "bg-emerald-400" : warn ? "bg-amber-400" : "bg-zinc-600";
  return <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${color}`} aria-hidden />;
}

function SectionLabel({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-500">
      {icon}
      {children}
    </div>
  );
}

function Row({ label, value, ok }: { label: string; value: string; ok?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1 text-xs">
      <span className="flex min-w-0 items-center gap-1.5 text-zinc-400">
        {ok !== undefined ? <StatusDot ok={ok} /> : null}
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 font-mono text-[11px] text-zinc-200">{value}</span>
    </div>
  );
}

export default function ContextRail({ context, loading, onRefresh, onClose }: Props) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0c0c0f]">
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
        <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-400">
          Context inspector
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh context"
            className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close context inspector"
              className="rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 lg:hidden"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {!context ? (
          <div className="space-y-2">
            {[0, 1, 2, 3, 4].map((row) => (
              <div key={row} className="h-8 animate-pulse rounded-md bg-white/[0.04]" />
            ))}
            <p className="pt-2 text-xs text-zinc-500">Loading context…</p>
          </div>
        ) : (
          <>
            <section>
              <SectionLabel icon={<FolderCode className="h-3 w-3" />}>Knowledge</SectionLabel>
              <Row label="Snapshot files" value={String(context.knowledge.files)} />
              <Row label="Snapshot size" value={formatBytes(context.knowledge.bytes)} />
              <Row
                label="Generated"
                value={new Date(context.knowledge.generatedAt).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "short",
                  year: "2-digit",
                })}
              />
              {context.knowledge.skipped > 0 ? (
                <Row label="Skipped files" value={String(context.knowledge.skipped)} />
              ) : null}
              <p className="mt-1 font-mono text-[10px] text-zinc-600">npm run assistant:index</p>
            </section>

            <section>
              <SectionLabel icon={<Plug className="h-3 w-3" />}>Providers</SectionLabel>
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
              />
              <Row
                label={`OpenRouter · ${context.providers.openrouter.model}`}
                value={context.providers.openrouter.configured ? "configured" : "phase 2"}
                ok={context.providers.openrouter.configured}
              />
              <Row
                label={`Qwen · ${context.providers.qwen.model}`}
                value={context.providers.qwen.configured ? "bridge set" : "phase 2"}
                ok={false}
              />
              <p className="mt-1 text-[11px] leading-snug text-zinc-500">{context.providers.qwen.note}</p>
            </section>

            <section>
              <SectionLabel icon={<Server className="h-3 w-3" />}>Storage</SectionLabel>
              <Row label="MongoDB" value={context.storage.mongodb ? "configured" : "not set"} ok={context.storage.mongodb} />
              <Row label="GitHub state" value={context.storage.github ? "configured" : "not set"} ok={context.storage.github} />
              <Row label="Local dev file" value={context.storage.devFile ? "available" : "off"} ok={context.storage.devFile} />
              <Row label="Chat history" value="browser local" ok={false} />
            </section>

            <section>
              <SectionLabel icon={<Database className="h-3 w-3" />}>Database</SectionLabel>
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
            </section>

            <section>
              <SectionLabel icon={<Wrench className="h-3 w-3" />}>
                Read tools · {context.tools.length}
              </SectionLabel>
              <ul className="space-y-1.5">
                {context.tools.map((tool) => (
                  <li key={tool.name} className="rounded-md border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-zinc-200">{tool.name}</span>
                      <span className="rounded border border-white/10 px-1 py-px font-mono text-[9px] uppercase tracking-wider text-zinc-500">
                        read
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] leading-snug text-zinc-500">{tool.description}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-lg border border-[#ff9800]/20 bg-[#ff9800]/[0.05] px-3 py-2.5">
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#ff9800]">
                Phase 1 · read-only
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                Chat uses Groq and runs read-only tools on the server. Web search, the 281-skill vault,
                GitHub chat storage, Qwen image generation and yt-dlp arrive in later phases.
              </p>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
