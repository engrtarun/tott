"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  FileCode2,
  ImageIcon,
  Loader2,
  PencilLine,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import JobCard from "./JobCard";
import type { AssistantJob } from "@/lib/admin-assistant/jobs";
import type { AssistantProposal, ProposalRisk } from "@/lib/admin-assistant/types";

type Props = {
  proposal: AssistantProposal;
  onUpdate: (proposal: AssistantProposal) => void;
  onToast?: (text: string, tone?: "ok" | "info" | "error") => void;
};

const RISK_STYLE: Record<ProposalRisk, string> = {
  low: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
  medium: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  high: "border-red-400/35 bg-red-400/10 text-red-200",
};

const STATUS_STYLE: Record<AssistantProposal["status"], string> = {
  pending: "border-amber-400/35 bg-amber-400/10 text-amber-200",
  applied: "border-emerald-400/35 bg-emerald-400/10 text-emerald-200",
  rejected: "border-zinc-500/35 bg-zinc-500/10 text-zinc-300",
  failed: "border-red-400/35 bg-red-400/10 text-red-200",
  expired: "border-zinc-500/35 bg-zinc-500/10 text-zinc-400",
};

function toolIcon(tool: string) {
  if (tool === "code_change") return <FileCode2 className="h-3.5 w-3.5" aria-hidden />;
  if (tool.startsWith("kohinoor")) return <Sparkles className="h-3.5 w-3.5" aria-hidden />;
  if (tool === "update_settings") return <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />;
  if (tool === "update_movie" || tool === "delete_movie" || tool === "health_action") {
    return <PencilLine className="h-3.5 w-3.5" aria-hidden />;
  }
  return <ImageIcon className="h-3.5 w-3.5" aria-hidden />;
}

function shortValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") {
    const text = value.replace(/\s+/g, " ").trim();
    return text.length > 140 ? `"${text.slice(0, 137)}…"` : `"${text}"`;
  }
  if (Array.isArray(value)) {
    const texts = value.map((entry) => (typeof entry === "string" ? entry : JSON.stringify(entry)));
    const joined = texts.join(", ");
    return joined.length > 140 ? `${joined.slice(0, 137)}…` : joined;
  }
  if (typeof value === "object") {
    const raw = JSON.stringify(value);
    return raw.length > 140 ? `${raw.slice(0, 137)}…` : raw;
  }
  return String(value);
}

function FieldDiff({ proposal }: { proposal: AssistantProposal }) {
  const before = proposal.before && typeof proposal.before === "object" ? (proposal.before as Record<string, unknown>) : null;
  const after = proposal.after && typeof proposal.after === "object" ? (proposal.after as Record<string, unknown>) : null;
  const keys = before ? Object.keys(before) : after ? Object.keys(after).filter((key) => key !== "id") : [];
  if (keys.length === 0) return null;
  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-white/[0.07]">
      <table className="w-full table-fixed text-left text-[11px]">
        <thead className="bg-white/[0.03] font-mono text-[9px] uppercase tracking-[0.16em] text-zinc-500">
          <tr>
            <th className="w-24 px-2.5 py-1.5 font-normal">Field</th>
            <th className="px-2.5 py-1.5 font-normal">Before</th>
            <th className="px-2.5 py-1.5 font-normal">After</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.05]">
          {keys.slice(0, 12).map((key) => {
            const prev = before?.[key];
            const next = after?.[key];
            const unchanged = JSON.stringify(prev) === JSON.stringify(next);
            return (
              <tr key={key} className="align-top">
                <td className="px-2.5 py-1.5 font-mono text-[10px] text-zinc-400">{key}</td>
                <td className="break-words px-2.5 py-1.5 text-zinc-500 line-through decoration-zinc-600/60">
                  {before ? shortValue(prev) : "—"}
                </td>
                <td className={`break-words px-2.5 py-1.5 ${unchanged ? "text-zinc-500" : "text-zinc-100"}`}>
                  {after ? shortValue(next) : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {keys.length > 12 ? (
        <p className="border-t border-white/[0.05] px-2.5 py-1 font-mono text-[10px] text-zinc-600">
          +{keys.length - 12} more fields
        </p>
      ) : null}
    </div>
  );
}

function DiffPreview({ proposal, onToast }: { proposal: AssistantProposal; onToast?: Props["onToast"] }) {
  const data = (proposal.preview?.data ?? {}) as { path?: string; diff?: string; source?: string };
  const diff = typeof data.diff === "string" ? data.diff : "";
  const lines = diff.split("\n");
  const [copied, setCopied] = useState(false);
  const added = lines.filter((line) => line.startsWith("+") && !line.startsWith("+++")).length;
  const removed = lines.filter((line) => line.startsWith("-") && !line.startsWith("---")).length;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(diff);
      setCopied(true);
      onToast?.("Diff copied", "ok");
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      onToast?.("Could not copy diff", "error");
    }
  };

  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-white/[0.08] bg-[#070709]">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[11px] text-zinc-200">{data.path ?? "file"}</span>
          <span className="shrink-0 font-mono text-[10px] text-emerald-300">+{added}</span>
          <span className="shrink-0 font-mono text-[10px] text-red-300">-{removed}</span>
          {data.source ? (
            <span className="hidden shrink-0 rounded border border-white/10 px-1 font-mono text-[9px] uppercase tracking-wider text-zinc-500 sm:inline">
              {data.source}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex shrink-0 items-center gap-1 rounded p-1 font-mono text-[10px] text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
          aria-label="Copy diff"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
        </button>
      </div>
      <pre className="max-h-64 overflow-auto p-0 font-mono text-[11px] leading-[1.55]">
        {lines.map((line, index) => {
          const marker = line[0];
          const cls =
            marker === "+" && !line.startsWith("+++")
              ? "bg-emerald-500/[0.09] text-emerald-200"
              : marker === "-" && !line.startsWith("---")
                ? "bg-red-500/[0.09] text-red-200"
                : line.startsWith("@@")
                  ? "text-sky-300/90"
                  : "text-zinc-500";
          return (
            <span key={index} className={`block whitespace-pre px-2.5 ${cls}`}>
              {line || " "}
            </span>
          );
        })}
      </pre>
    </div>
  );
}

function ImagePreview({ proposal }: { proposal: AssistantProposal }) {
  const data = (proposal.preview?.data ?? {}) as {
    prompt?: string;
    ratio?: string;
    style?: string;
    prompts?: Array<{ style?: string; prompt?: string }>;
  };
  const prompts = Array.isArray(data.prompts) && data.prompts.length > 0 ? data.prompts : [{ style: data.style, prompt: data.prompt }];
  return (
    <div className="mt-2 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-zinc-400">
        <span className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5">{data.ratio ?? "2:3"}</span>
        <span className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5">{data.style ?? "standard"}</span>
        <span className="text-zinc-600">Qwen · {prompts.length} render{prompts.length > 1 ? "s" : ""} after approval</span>
      </div>
      <div className="space-y-1.5">
        {prompts.map((entry, index) => (
          <details
            key={`${entry.style ?? "style"}-${index}`}
            className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5"
            open={prompts.length === 1}
          >
            <summary className="cursor-pointer select-none font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400">
              {entry.style ?? "prompt"}
            </summary>
            <p className="mt-1 whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed text-zinc-500">
              {(entry.prompt ?? "").slice(0, 1400)}
            </p>
          </details>
        ))}
      </div>
    </div>
  );
}

export default function ProposalCard({ proposal, onUpdate, onToast }: Props) {
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [job, setJob] = useState<AssistantJob | null>(null);

  const pending = proposal.status === "pending";

  const approve = async () => {
    if (busy || !pending) return;
    if (proposal.risk === "high" && !confirming) {
      setConfirming(true);
      return;
    }
    setBusy("approve");
    setError(null);
    try {
      const response = await fetch("/api/admin/assistant/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposalId: proposal.id,
          ...(proposal.risk === "high" ? { confirm: "DELETE" } : {}),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        proposal?: AssistantProposal;
        job?: AssistantJob;
        error?: { message?: string };
      };
      if (!response.ok || !data.proposal) {
        const message = data.error?.message ?? `Request failed (${response.status})`;
        setError(message);
        const status = response.status === 410 ? "expired" : /already (applied|rejected|failed|expired)/i.test(message) ? "expired" : "failed";
        onUpdate({ ...proposal, status, error: message, updatedAt: new Date().toISOString() });
        onToast?.(message, "error");
        return;
      }
      onUpdate(data.proposal);
      if (data.job) setJob(data.job);
      setConfirming(false);
      setConfirmText("");
      onToast?.(
        data.job ? "Approved — job started" : "Proposal applied",
        "ok",
      );
    } catch {
      setError("Network error — the proposal was not applied.");
      onToast?.("Network error while approving", "error");
    } finally {
      setBusy(null);
    }
  };

  const reject = async () => {
    if (busy || !pending) return;
    setBusy("reject");
    setError(null);
    try {
      const response = await fetch(`/api/admin/assistant/proposals/${encodeURIComponent(proposal.id)}`, {
        method: "DELETE",
      });
      const data = (await response.json().catch(() => ({}))) as {
        proposal?: AssistantProposal;
        error?: { message?: string };
      };
      if (!response.ok || !data.proposal) {
        const message = data.error?.message ?? `Request failed (${response.status})`;
        setError(message);
        onToast?.(message, "error");
        return;
      }
      onUpdate(data.proposal);
      setConfirming(false);
      onToast?.("Proposal rejected", "info");
    } catch {
      setError("Network error — the proposal was not rejected.");
      onToast?.("Network error while rejecting", "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className={`mt-2.5 overflow-hidden rounded-xl border bg-[#0c0c10]/95 ${
        proposal.status === "applied"
          ? "border-emerald-400/25"
          : proposal.status === "failed"
            ? "border-red-400/25"
            : proposal.status === "pending"
              ? "border-[#ff9800]/25"
              : "border-white/[0.08]"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/[0.06] bg-white/[0.02] px-3 py-2">
        <div className="flex min-w-0 items-start gap-2">
          <span
            className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
              proposal.status === "applied"
                ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                : "border-[#ff9800]/30 bg-[#ff9800]/10 text-[#ff9800]"
            }`}
          >
            {proposal.status === "applied" ? <Check className="h-3.5 w-3.5" aria-hidden /> : toolIcon(proposal.tool)}
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-zinc-100">{proposal.title}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-zinc-500">
              <span>{proposal.tool}</span>
              <span className="text-zinc-700">·</span>
              <span>{proposal.id}</span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] ${RISK_STYLE[proposal.risk]}`}>
            {proposal.risk} risk
          </span>
          <span className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] ${STATUS_STYLE[proposal.status]}`}>
            {proposal.status}
          </span>
        </div>
      </div>

      <div className="px-3 py-2.5">
        <p className="text-xs leading-relaxed text-zinc-300">{proposal.summary}</p>

        {proposal.preview?.kind === "fields" ? <FieldDiff proposal={proposal} /> : null}
        {proposal.preview?.kind === "diff" ? <DiffPreview proposal={proposal} onToast={onToast} /> : null}
        {proposal.preview?.kind === "image" ? <ImagePreview proposal={proposal} /> : null}

        {proposal.status === "pending" ? (
          <div className="mt-3 space-y-2">
            {confirming && proposal.risk === "high" ? (
              <div className="rounded-lg border border-red-400/30 bg-red-500/[0.06] p-2.5">
                <div className="flex items-start gap-2 text-[11px] text-red-200">
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden />
                  <span>
                    High-risk action. Type <strong className="font-mono text-red-100">DELETE</strong> to confirm this
                    cannot be undone.
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    value={confirmText}
                    onChange={(event) => setConfirmText(event.target.value)}
                    aria-label="Type DELETE to confirm"
                    placeholder="DELETE"
                    autoFocus
                    className="w-32 rounded-md border border-red-400/30 bg-black/40 px-2 py-1.5 font-mono text-xs uppercase tracking-widest text-red-100 placeholder:text-red-900/70 focus:border-red-400/70 focus:outline-none"
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && confirmText === "DELETE") void approve();
                      if (event.key === "Escape") {
                        setConfirming(false);
                        setConfirmText("");
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={busy !== null || confirmText !== "DELETE"}
                    onClick={() => void approve()}
                    className="inline-flex items-center gap-1 rounded-md bg-red-500 px-2.5 py-1.5 text-[11px] font-semibold text-black transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {busy === "approve" ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
                    Confirm delete
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirming(false);
                      setConfirmText("");
                    }}
                    className="rounded-md border border-white/10 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void approve()}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-black transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0c0c10] disabled:cursor-not-allowed disabled:opacity-50"
                  style={{ backgroundColor: "#ff9800" }}
                  aria-label={`Approve ${proposal.title}`}
                >
                  {busy === "approve" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : proposal.risk === "high" ? (
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
                  ) : (
                    <Check className="h-3.5 w-3.5" aria-hidden />
                  )}
                  {busy === "approve" ? "Applying…" : proposal.risk === "high" ? "Approve…" : "Approve"}
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void reject()}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-xs text-zinc-300 transition-colors hover:border-red-400/40 hover:text-red-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60 disabled:cursor-not-allowed disabled:opacity-50"
                  aria-label={`Reject ${proposal.title}`}
                >
                  {busy === "reject" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <X className="h-3.5 w-3.5" aria-hidden />}
                  Reject
                </button>
                <span className="font-mono text-[10px] text-zinc-600">
                  Nothing changes until you approve.
                </span>
              </div>
            )}
          </div>
        ) : null}

        {error ? (
          <div className="mt-2 flex items-start gap-1.5 text-[11px] text-red-300" role="alert">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{error}</span>
          </div>
        ) : null}

        {proposal.status === "applied" && proposal.result !== undefined ? (
          <div className="mt-2.5 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.05] px-2.5 py-2 text-[11px] text-zinc-300">
            <div className="flex items-center gap-1.5 font-medium text-emerald-200">
              <Check className="h-3.5 w-3.5" aria-hidden />
              Applied{proposal.appliedAt ? ` · ${new Date(proposal.appliedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : ""}
            </div>
            <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] text-zinc-400">
              {JSON.stringify(proposal.result, null, 2).slice(0, 1200)}
            </pre>
          </div>
        ) : null}

        {proposal.status === "failed" && proposal.error ? (
          <div className="mt-2 flex items-start gap-1.5 text-[11px] text-red-300" role="alert">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words">{proposal.error}</span>
          </div>
        ) : null}

        {proposal.status === "expired" ? (
          <p className="mt-2 font-mono text-[10px] text-amber-300/80">
            Proposal expired (30 min TTL). Ask the assistant to create it again.
          </p>
        ) : null}

        {job ? <JobCard initialJob={job} onToast={onToast} /> : null}
      </div>
    </div>
  );
}
