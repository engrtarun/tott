"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, Download, ImageIcon, Loader2, RefreshCw } from "lucide-react";
import type { AssistantJob } from "@/lib/admin-assistant/jobs";

type Props = {
  initialJob: AssistantJob;
  onToast?: (text: string, tone?: "ok" | "info" | "error") => void;
};

type Candidate = {
  style: string;
  prompt: string;
  ratio: string;
  provider: string;
  contentType: string;
  bytes: number;
  dataUrl: string;
  url?: string;
};

function extFor(contentType: string): string {
  if (contentType === "image/jpeg") return "jpg";
  if (contentType === "image/webp") return "webp";
  return "png";
}

function StatusBadge({ status }: { status: AssistantJob["status"] }) {
  const map: Record<AssistantJob["status"], string> = {
    queued: "border-zinc-500/30 bg-zinc-500/10 text-zinc-300",
    running: "border-sky-400/30 bg-sky-400/10 text-sky-200",
    done: "border-emerald-400/30 bg-emerald-400/10 text-emerald-200",
    failed: "border-red-400/30 bg-red-400/10 text-red-200",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.16em] ${map[status]}`}
    >
      {status === "running" || status === "queued" ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : null}
      {status}
    </span>
  );
}

export default function JobCard({ initialJob, onToast }: Props) {
  const [job, setJob] = useState<AssistantJob>(initialJob);
  const [pollError, setPollError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const active = job.status === "running" || job.status === "queued";

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const controller = new AbortController();
    const tick = async () => {
      try {
        const response = await fetch(`/api/admin/assistant/jobs/${encodeURIComponent(initialJob.id)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = (await response.json().catch(() => ({}))) as { job?: AssistantJob; error?: { message?: string } };
        if (cancelled) return;
        if (!response.ok || !data.job) {
          setPollError(data.error?.message ?? `Poll failed (${response.status})`);
          return;
        }
        setPollError(null);
        setJob(data.job);
      } catch (error) {
        if (cancelled || (error as Error).name === "AbortError") return;
        setPollError("Network error while polling job");
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 2600);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [active, initialJob.id]);

  const copyPrompt = async (key: string, prompt: string) => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedKey(key);
      onToast?.("Prompt copied", "ok");
      window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1500);
    } catch {
      onToast?.("Could not copy prompt", "error");
    }
  };

  const kohinoor =
    job.result?.kind === "kohinoor" ? (job.result.candidates as Candidate[]) : [];

  return (
    <div className="mt-2.5 rounded-xl border border-white/[0.08] bg-[#0b0b0e]/90 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {job.kind === "kohinoor_poster" ? (
            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#ff9800]" aria-hidden />
          ) : (
            <RefreshCw className="h-3.5 w-3.5 shrink-0 text-[#ff9800]" aria-hidden />
          )}
          <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-400">
            {job.kind === "kohinoor_poster" ? "Kohinoor · Qwen render" : "yt-dlp job"}
          </span>
          <span className="truncate font-mono text-[10px] text-zinc-600">{job.id}</span>
        </div>
        <StatusBadge status={job.status} />
      </div>

      <div className="mt-1.5 flex items-center gap-2 text-xs text-zinc-300">
        {active ? <Loader2 className="h-3 w-3 shrink-0 animate-spin text-sky-300" aria-hidden /> : null}
        <span className="min-w-0 flex-1 truncate" aria-live="polite">
          {job.progress}
        </span>
      </div>

      {pollError ? (
        <p className="mt-1 font-mono text-[10px] text-amber-300/90">{pollError} — retrying…</p>
      ) : null}

      {job.status === "failed" ? (
        <div className="mt-2 flex items-start gap-2 rounded-lg border border-red-500/25 bg-red-500/[0.06] px-2.5 py-2 text-xs text-red-200" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden />
          <span className="min-w-0 break-words">{job.error ?? "Job failed"}</span>
        </div>
      ) : null}

      {kohinoor.length > 0 ? (
        <div className={`mt-3 grid gap-3 ${kohinoor.length > 1 ? "sm:grid-cols-2" : "max-w-xs"}`}>
          {kohinoor.map((candidate, index) => (
            <figure
              key={`${candidate.style}-${index}`}
              className="group overflow-hidden rounded-lg border border-white/[0.08] bg-[#08080a]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={candidate.dataUrl}
                alt={`Qwen ${candidate.style} ${candidate.ratio} candidate ${index + 1}: ${candidate.prompt.slice(0, 120)}`}
                className="aspect-[2/3] w-full object-contain"
              />
              <figcaption className="space-y-1.5 border-t border-white/[0.06] p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-300">
                    {candidate.style} · {candidate.ratio}
                  </span>
                  <span className="rounded border border-emerald-400/30 bg-emerald-400/10 px-1 py-px font-mono text-[9px] uppercase tracking-wider text-emerald-200">
                    {candidate.provider}
                  </span>
                </div>
                <details className="text-[11px] text-zinc-500">
                  <summary className="cursor-pointer select-none hover:text-zinc-300">Prompt</summary>
                  <p className="mt-1 whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed text-zinc-400">
                    {candidate.prompt}
                  </p>
                </details>
                <div className="flex items-center gap-1.5">
                  <a
                    href={candidate.dataUrl}
                    download={`kohinoor-${candidate.style}-${candidate.ratio.replace(":", "x")}.${extFor(candidate.contentType)}`}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-200 transition-colors hover:border-[#ff9800]/40 hover:text-[#ff9800] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
                  >
                    <Download className="h-3 w-3" aria-hidden />
                    Download
                  </a>
                  <button
                    type="button"
                    onClick={() => void copyPrompt(`${candidate.style}-${index}`, candidate.prompt)}
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:border-[#ff9800]/40 hover:text-[#ff9800] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
                  >
                    {copiedKey === `${candidate.style}-${index}` ? (
                      <Check className="h-3 w-3 text-emerald-400" aria-hidden />
                    ) : (
                      <Copy className="h-3 w-3" aria-hidden />
                    )}
                    Copy prompt
                  </button>
                </div>
              </figcaption>
            </figure>
          ))}
        </div>
      ) : null}

      {job.status === "done" && job.kind === "ytdlp_download" ? (
        <div className="mt-2 rounded-lg border border-emerald-400/20 bg-emerald-400/[0.05] p-2 text-[11px] text-zinc-300">
          <p className="font-medium text-emerald-200">Runner reported the download finished.</p>
          {job.result?.kind === "ytdlp" ? (
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] text-zinc-400">
              {JSON.stringify(job.result.result ?? job.result, null, 2).slice(0, 2000)}
            </pre>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
