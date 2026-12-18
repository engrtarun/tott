"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  Database,
  ExternalLink,
  FlaskConical,
  History,
  Loader2,
  Play,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  evaluateUpcomingAssets,
  formatCountdown,
  formatHourIst,
  formatIstDateTime,
  nextDropAt,
  premiereLabel,
  type UpcomingMovie,
  type UpcomingRun,
  type UpcomingRunItem,
  type UpcomingSettings,
} from "@/lib/upcoming-schedule";

type StatusResponse = {
  ok: boolean;
  storage: string;
  writable: boolean;
  catalogPersists: boolean;
  storageNote?: string;
  error?: string;
  serverNow: string;
  nextDropAt: string;
  settings: UpcomingSettings;
  items: UpcomingMovie[];
  runs: UpcomingRun[];
  updatedAt?: string;
  provider: {
    available: boolean;
    provider?: string;
    model?: string;
    source?: string;
    note?: string;
  };
};

type PrepareResult = {
  ok?: boolean;
  error?: string;
  locked?: boolean;
  skipped?: string;
  dryRun?: boolean;
  queued?: number;
  targetPublishAt?: string;
  run?: UpcomingRun | null;
  items?: UpcomingMovie[];
  jobId?: string;
  done?: boolean;
  phase?: string;
  progress?: string;
  stale?: boolean;
};

const BRAND = "#ff9800";
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const BATCH_SIZES = [7, 8];

const ITEM_STATUS_LABEL: Record<UpcomingMovie["status"], string> = {
  scheduled: "Scheduled",
  published: "Now Live",
  failed: "Failed",
  cancelled: "Cancelled",
};

const ITEM_STATUS_STYLE: Record<UpcomingMovie["status"], string> = {
  scheduled: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  published: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  failed: "border-red-500/30 bg-red-500/10 text-red-300",
  cancelled: "border-zinc-700 bg-zinc-900 text-zinc-400",
};

const RUN_STATUS_STYLE: Record<UpcomingRun["status"], string> = {
  ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  partial: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  error: "border-red-500/30 bg-red-500/10 text-red-300",
  skipped: "border-zinc-700 bg-zinc-900 text-zinc-400",
  locked: "border-zinc-700 bg-zinc-900 text-zinc-400",
};

const RUN_ITEM_STYLE: Record<UpcomingRunItem["action"], string> = {
  scheduled: "text-sky-300",
  published: "text-emerald-300",
  rejected: "text-amber-300",
  failed: "text-red-300",
};

function storageLabel(storage: string): string {
  if (storage === "mongodb") return "MongoDB";
  if (storage === "github") return "GitHub repo JSON";
  if (storage === "dev-file") return "Local dev file";
  if (storage === "unavailable") return "Not configured";
  return storage;
}

function formatStamp(value?: string): string {
  if (!value) return "—";
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  return formatIstDateTime(ms);
}

function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return "";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function CountdownInline({ targetIso, serverNow }: { targetIso: string; serverNow: string }) {
  const [now, setNow] = useState(() => Date.parse(serverNow));
  useEffect(() => {
    const offset = Date.now() - Date.parse(serverNow);
    const timer = window.setInterval(() => setNow(Date.now() - offset), 1000);
    return () => window.clearInterval(timer);
  }, [serverNow]);
  const remaining = Math.max(0, Date.parse(targetIso) - now);
  return <>{remaining > 0 ? `in ${formatCountdown(remaining)}` : "due now"}</>;
}

function CheckChip({
  label,
  ok,
  note,
  href,
}: {
  label: string;
  ok: boolean;
  note?: string;
  href?: string;
}) {
  const Icon = ok ? CheckCircle2 : XCircle;
  const className = `inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
    ok
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
      : "border-red-500/30 bg-red-500/10 text-red-300"
  }`;
  const content = (
    <>
      <Icon className="h-3 w-3" aria-hidden="true" />
      {label}
      {href && <ExternalLink className="h-2.5 w-2.5 opacity-60" aria-hidden="true" />}
    </>
  );
  if (href) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={note}
        className={`${className} hover:brightness-125`}
      >
        {content}
      </a>
    );
  }
  return (
    <span title={note} className={className}>
      {content}
    </span>
  );
}

function RunItemsList({ items }: { items: UpcomingRunItem[] }) {
  if (items.length === 0) {
    return <p className="text-xs text-zinc-500">No per-title outcomes recorded.</p>;
  }
  return (
    <ul className="space-y-2">
      {items.map((entry, index) => (
        <li
          key={`${entry.title}-${index}`}
          className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className={`font-bold uppercase tracking-wider ${RUN_ITEM_STYLE[entry.action]}`}>
              {entry.action}
            </span>
            <span className="font-semibold text-zinc-200">
              {entry.title}
              {entry.year ? ` (${entry.year})` : ""}
            </span>
            {entry.trailerVideoId && (
              <a
                href={`https://www.youtube.com/watch?v=${entry.trailerVideoId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-zinc-400 hover:text-white"
              >
                trailer <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
              </a>
            )}
            {entry.movieVideoId && (
              <a
                href={`https://www.youtube.com/watch?v=${entry.movieVideoId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-zinc-400 hover:text-white"
              >
                movie <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
              </a>
            )}
          </div>
          {entry.reason && <p className="mt-1 text-zinc-400">{entry.reason}</p>}
          {entry.failures && entry.failures.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-zinc-500">
              {entry.failures.slice(0, 4).map((failure, failureIndex) => (
                <li key={failureIndex}>{failure}</li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function ReleaseQueuePage() {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<PrepareResult | null>(null);
  const [form, setForm] = useState<UpcomingSettings>({
    autoPrepare: true,
    autoPublish: true,
    dropHourIst: 8,
    prepareHourIst: 9,
    batchSize: 7,
  });

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/upcoming/manage", { cache: "no-store" });
      if (response.status === 401) {
        setAuthRequired(true);
        setLoading(false);
        return;
      }
      const data = (await response.json()) as StatusResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load the Next on ToTT queue");
      setStatus(data);
      setForm(data.settings);
      setAuthRequired(false);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // The initial auth probe intentionally hydrates client state from the API.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function saveSettings() {
    setBusy("settings");
    setMessage("");
    try {
      const response = await fetch("/api/upcoming/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "settings", settings: form }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        settings?: UpcomingSettings;
      };
      if (!response.ok || data.ok === false) throw new Error(data.error || "Could not save settings");
      if (data.settings) setForm(data.settings);
      setMessage("Schedule settings saved.");
      await load();
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function runPlanner(dryRun: boolean) {
    setBusy(dryRun ? "preview" : "prepare");
    setMessage("");
    try {
      let response = await fetch("/api/upcoming/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dryRun ? { dryRun: true } : {}),
      });
      let data = (await response.json()) as PrepareResult;
      if (response.status === 409 || data.locked) {
        setMessage(data.error || "A planner run is already in progress. Try again shortly.");
        return;
      }
      if (!response.ok) throw new Error(data.error || "Planner run failed");

      // The planner runs as small persisted steps so every Worker invocation
      // stays below Cloudflare's subrequest limit; keep advancing until the
      // job reports done.
      let guard = 0;
      while (data.done === false && data.jobId && guard < 240) {
        if (data.run) setPreview(data);
        guard += 1;
        setMessage(data.progress ? `Planner running: ${data.progress}` : "Planner running...");
        await new Promise((resolve) => setTimeout(resolve, 500));
        response = await fetch("/api/upcoming/prepare", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jobId: data.jobId }),
        });
        data = (await response.json()) as PrepareResult;
        if (response.status === 409 || data.locked) {
          setMessage(data.error || "A planner run is already in progress. Try again shortly.");
          return;
        }
        if (!response.ok) throw new Error(data.error || "Planner run failed");
      }
      if (data.done === false) {
        throw new Error("Planner is still running in the background. Try Run planner now again shortly.");
      }
      if (data.stale) {
        throw new Error("Planner job expired or was replaced. Start the planner again.");
      }

      setPreview(data);
      if (data.skipped) {
        setMessage(data.skipped);
      } else if (data.run?.providerError && (data.run.status === "error" || (data.queued ?? 0) === 0)) {
        setMessage(`Planner run failed: ${data.run.providerError}`);
      } else {
        const accepted = data.run?.summary.accepted ?? 0;
        setMessage(
          dryRun
            ? `Dry run finished: ${accepted} title(s) passed verification (nothing queued).`
            : `Planner run finished: ${data.queued ?? 0} title(s) queued${
                data.targetPublishAt ? ` for ${formatIstDateTime(data.targetPublishAt)}` : ""
              }.`,
        );
      }
      await load();
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function publishDue() {
    setBusy("publish-due");
    setMessage("");
    try {
      const response = await fetch("/api/upcoming/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run-due" }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        error?: string;
        status?: string;
        published?: number;
        failed?: number;
        skipped?: string;
      };
      if (!response.ok) throw new Error(data.error || "Publish failed");
      if (data.status === "locked") {
        setMessage("Another queue job is running. Try again shortly.");
      } else if (data.published) {
        setMessage(`Published ${data.published} title(s)${data.failed ? `, ${data.failed} failed` : ""}.`);
      } else if (data.skipped) {
        setMessage(data.skipped);
      } else {
        setMessage("No scheduled titles are due right now.");
      }
      await load();
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function itemAction(
    action: "publish-now" | "cancel" | "remove",
    item: UpcomingMovie,
  ) {
    if (action === "cancel" && !window.confirm(`Cancel "${item.title}"? It will leave the schedule.`)) {
      return;
    }
    if (action === "remove" && !window.confirm(`Remove "${item.title}" from the queue?`)) {
      return;
    }
    setBusy(`${action}-${item.id}`);
    setMessage("");
    try {
      const response = await fetch("/api/upcoming/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id: item.id }),
      });
      const data = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || data.ok === false) throw new Error(data.error || "Action failed");
      setMessage(
        action === "publish-now"
          ? `"${item.title}" is now live on ToTT.`
          : action === "cancel"
            ? `Cancelled "${item.title}".`
            : `Removed "${item.title}" from the queue.`,
      );
      await load();
    } catch (error) {
      setMessage((error as Error).message);
      await load();
    } finally {
      setBusy(null);
    }
  }

  if (authRequired) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-black p-6 text-white">
        <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-zinc-900 p-8 text-center">
          <ShieldCheck className="mx-auto mb-4 h-12 w-12" style={{ color: BRAND }} />
          <h1 className="mb-2 text-2xl font-bold">Admin login required</h1>
          <p className="mb-6 text-zinc-400">
            Sign in from the studio first, then come back to the Next on ToTT release queue.
          </p>
          <Link
            href="/admin"
            className="inline-flex items-center justify-center rounded-lg px-5 py-3 font-bold text-black"
            style={{ backgroundColor: BRAND }}
          >
            Go to Studio login
          </Link>
        </div>
      </main>
    );
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-black text-white">
        <Loader2 className="h-8 w-8 animate-spin" style={{ color: BRAND }} />
      </main>
    );
  }

  const items = status?.items ?? [];
  const runs = status?.runs ?? [];
  const writable = status?.writable === true;
  const provider = status?.provider;
  const scheduledCount = items.filter((item) => item.status === "scheduled").length;
  const failedCount = items.filter((item) => item.status === "failed").length;
  const liveCount = items.filter((item) => item.status === "published").length;
  const previewDrop = status
    ? formatIstDateTime(nextDropAt(Date.parse(status.serverNow), form.dropHourIst))
    : "—";

  return (
    <main className="min-h-screen bg-black p-4 text-white md:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <Link
              href="/admin"
              className="mb-3 inline-flex items-center gap-2 text-sm text-zinc-400 hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Studio
            </Link>
            <h1 className="text-3xl font-bold" style={{ color: BRAND }}>
              Next on ToTT Studio
            </h1>
            <p className="mt-1 text-zinc-400">
              Groq plans tomorrow&apos;s slate daily, code verifies a free &amp; embeddable YouTube
              full movie plus poster and trailer, and the queue goes live at the scheduled drop.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/#next-on-tott"
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-zinc-300 hover:bg-zinc-900"
            >
              <Play className="h-4 w-4" />
              View strip
            </Link>
            <button
              type="button"
              onClick={() => void load()}
              disabled={busy !== null}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-zinc-300 hover:bg-zinc-900 disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" />
              Reload
            </button>
            <button
              type="button"
              onClick={() => void publishDue()}
              disabled={busy !== null || !writable}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-zinc-200 hover:bg-zinc-900 disabled:opacity-50"
            >
              {busy === "publish-due" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Rocket className="h-4 w-4" />
              )}
              Publish due now
            </button>
            <button
              type="button"
              onClick={() => void runPlanner(true)}
              disabled={busy !== null || !writable}
              className="inline-flex items-center gap-2 rounded-lg border border-[#ff9800]/40 bg-[#ff9800]/10 px-4 py-2.5 text-sm font-semibold text-[#ff9800] hover:bg-[#ff9800]/20 disabled:opacity-50"
            >
              {busy === "preview" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FlaskConical className="h-4 w-4" />
              )}
              Dry-run preview
            </button>
            <button
              type="button"
              onClick={() => void runPlanner(false)}
              disabled={busy !== null || !writable}
              className="inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-bold text-black disabled:opacity-50"
              style={{ backgroundColor: BRAND }}
            >
              {busy === "prepare" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {busy === "prepare" ? "Planning..." : "Run planner now"}
            </button>
          </div>
        </div>

        {message && (
          <div
            aria-live="polite"
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-zinc-200"
          >
            {message}
          </div>
        )}

        {!writable && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 flex-none" />
              <p>
                {status?.error ||
                  "No writable storage. Next on ToTT needs MONGODB_URI or GITHUB_TOKEN + GITHUB_REPO to save its queue."}
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-500">
              <Database className="h-4 w-4" /> Storage
            </div>
            <p className="mt-2 font-bold">{storageLabel(status?.storage ?? "unavailable")}</p>
            <p className="mt-1 text-xs text-zinc-500">
              {status?.storageNote || "Queue state and publication target"}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-500">
              <Sparkles className="h-4 w-4" /> Planner provider
            </div>
            <p className="mt-2 font-bold capitalize">
              {provider?.available ? provider.provider : "Not configured"}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              {provider?.available
                ? `${provider.model} · ${provider.source} key`
                : provider?.note || "Add a Groq key in Settings or set GROQ_API_KEY."}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-500">
              <CalendarClock className="h-4 w-4" /> Next drop
            </div>
            <p className="mt-2 font-bold">{formatStamp(status?.nextDropAt)}</p>
            <p className="mt-1 text-xs text-zinc-500">
              {status?.nextDropAt ? (
                <CountdownInline
                  key={status.nextDropAt}
                  targetIso={status.nextDropAt}
                  serverNow={status.serverNow}
                />
              ) : (
                "—"
              )}
              {" · "}
              {status?.settings.autoPublish ? "auto-publish on" : "auto-publish off"}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-500">
              <Clock className="h-4 w-4" /> Queue
            </div>
            <p className="mt-2 font-bold">
              {scheduledCount} scheduled · {liveCount} live
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              {failedCount > 0 ? `${failedCount} failed · ` : ""}
              batch size {status?.settings.batchSize ?? 7} (min 7)
            </p>
          </div>
        </div>

        {/* Release queue */}
        <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <CalendarClock className="h-5 w-5" style={{ color: BRAND }} />
              Release Queue
            </h2>
            <span className="text-xs text-zinc-500">
              {items.length} row{items.length === 1 ? "" : "s"} · queue updates {formatStamp(status?.updatedAt)}
            </span>
          </div>

          {items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-700 px-4 py-8 text-center text-sm text-zinc-400">
              The queue is empty. Run the planner (or let the hourly cron prepare tomorrow&apos;s
              slate) to verify and schedule titles.
            </div>
          ) : (
            <div className="space-y-3">
              {items.map((item) => {
                const gate = evaluateUpcomingAssets(item.checks);
                const live = item.status === "published";
                const moviePage = `/movie/${item.publishedMovieId || item.id}`;
                const canRemove =
                  item.status !== "scheduled" &&
                  !(item.status === "published" && !status?.catalogPersists);
                return (
                  <article
                    key={item.id}
                    className="flex flex-col gap-4 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 md:flex-row"
                  >
                    <div className="relative aspect-[2/3] w-[72px] flex-none overflow-hidden rounded-md border border-zinc-800 bg-zinc-900">
                      {item.poster && (
                        <Image
                          src={item.poster}
                          alt=""
                          fill
                          unoptimized
                          sizes="72px"
                          className="object-cover"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-white">
                          {item.title}{" "}
                          <span className="font-medium text-zinc-400">({item.year})</span>
                        </h3>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${ITEM_STATUS_STYLE[item.status]}`}
                        >
                          {ITEM_STATUS_LABEL[item.status]}
                        </span>
                        <span className="text-[11px] font-medium text-zinc-500">
                          {[item.language, item.genre, item.quality].filter(Boolean).join(" · ")}
                        </span>
                      </div>

                      <p className="text-xs text-zinc-400">
                        {live && item.publishedAt
                          ? `Went live ${formatStamp(item.publishedAt)}`
                          : `Premieres ${formatIstDateTime(item.publishAt)} · ${premiereLabel(item.publishAt, Date.parse(status?.serverNow ?? new Date().toISOString()))}`}
                        <span className="text-zinc-600"> · </span>
                        via {item.source.provider}
                        {item.source.model ? ` (${item.source.model})` : ""}
                        {item.source.trigger ? ` · ${item.source.trigger}` : ""}
                        <span className="text-zinc-600"> · </span>
                        prepared {formatStamp(item.preparedAt)}
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <CheckChip
                          label="Poster"
                          ok={item.checks.poster.ok}
                          note={item.checks.poster.note || `Source: ${item.checks.poster.source}`}
                          href={item.checks.poster.url || item.poster}
                        />
                        <CheckChip
                          label="Trailer"
                          ok={item.checks.trailer.ok}
                          note={
                            item.checks.trailer.note ||
                            `${item.checks.trailer.channel || "YouTube"} · score ${item.checks.trailer.score ?? 0}`
                          }
                          href={
                            /^[\w-]{11}$/.test(item.checks.trailer.videoId)
                              ? `https://www.youtube.com/watch?v=${item.checks.trailer.videoId}`
                              : undefined
                          }
                        />
                        <CheckChip
                          label="Free movie"
                          ok={item.checks.movie.ok}
                          note={
                            item.checks.movie.note ||
                            `Free & embeddable YouTube upload · ${item.checks.movie.channel || "YouTube"} · score ${item.checks.movie.score ?? 0}`
                          }
                          href={
                            /^[\w-]{11}$/.test(item.checks.movie.videoId)
                              ? `https://www.youtube.com/watch?v=${item.checks.movie.videoId}`
                              : undefined
                          }
                        />
                        {item.tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>

                      <div className="space-y-0.5 text-[11px] text-zinc-500">
                        <p className="line-clamp-1">
                          Trailer: {item.checks.trailer.title || item.checks.trailer.videoId}
                          {item.checks.trailer.channel ? ` — ${item.checks.trailer.channel}` : ""}
                          {item.checks.trailer.durationSeconds
                            ? ` · ${formatDuration(item.checks.trailer.durationSeconds)}`
                            : ""}
                          {typeof item.checks.trailer.score === "number"
                            ? ` · score ${item.checks.trailer.score}`
                            : ""}
                        </p>
                        <p className="line-clamp-1">
                          Movie: {item.checks.movie.title || item.checks.movie.videoId}
                          {item.checks.movie.channel ? ` — ${item.checks.movie.channel}` : ""}
                          {item.checks.movie.durationSeconds
                            ? ` · ${formatDuration(item.checks.movie.durationSeconds)}`
                            : ""}
                          {typeof item.checks.movie.score === "number"
                            ? ` · score ${item.checks.movie.score}`
                            : ""}
                        </p>
                        {item.checks.poster.note && (
                          <p className="text-amber-300/80">Poster note: {item.checks.poster.note}</p>
                        )}
                      </div>

                      {item.error && (
                        <p className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-300">
                          {item.error}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-start gap-2 md:w-[168px] md:flex-col">
                      {item.status === "scheduled" && (
                        <>
                          <button
                            type="button"
                            onClick={() => void itemAction("publish-now", item)}
                            disabled={busy !== null || !writable}
                            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-black disabled:opacity-50"
                            style={{ backgroundColor: BRAND }}
                          >
                            {busy === `publish-now-${item.id}` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Play className="h-3.5 w-3.5 fill-current" />
                            )}
                            Publish now
                          </button>
                          <button
                            type="button"
                            onClick={() => void itemAction("cancel", item)}
                            disabled={busy !== null || !writable}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            Cancel
                          </button>
                        </>
                      )}

                      {item.status === "failed" && (
                        <>
                          <button
                            type="button"
                            onClick={() => void itemAction("publish-now", item)}
                            disabled={busy !== null || !writable || !gate.accepted}
                            title={
                              gate.accepted
                                ? "Retry publishing this title to the catalog"
                                : `Cannot retry: ${gate.failures.join("; ")}`
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
                            style={{ backgroundColor: BRAND }}
                          >
                            {busy === `publish-now-${item.id}` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3.5 w-3.5" />
                            )}
                            Retry
                          </button>
                          <button
                            type="button"
                            onClick={() => void itemAction("cancel", item)}
                            disabled={busy !== null || !writable}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            Cancel
                          </button>
                        </>
                      )}

                      {live && (
                        <Link
                          href={moviePage}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <Play className="h-3.5 w-3.5" />
                          View movie
                        </Link>
                      )}

                      {canRemove && (
                        <button
                          type="button"
                          onClick={() => void itemAction("remove", item)}
                          disabled={busy !== null || !writable}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-400 hover:border-red-500/40 hover:text-red-300 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </button>
                      )}
                      {live && !status?.catalogPersists && (
                        <p className="text-[10px] leading-snug text-zinc-500">
                          Published queue rows are the movie catalog on this storage tier.
                        </p>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Settings */}
          <section className="space-y-5 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <Clock className="h-5 w-5" style={{ color: BRAND }} />
                Schedule &amp; Automation
              </h2>
              <p className="mt-1 text-xs text-zinc-500">
                Times are IST. The hourly workflow calls publish + prepare; the homepage also
                publishes due titles on render.
              </p>
            </div>

            <div className="space-y-3">
              <label className="flex items-start gap-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
                <input
                  type="checkbox"
                  checked={form.autoPrepare}
                  onChange={(event) =>
                    setForm((previous) => ({ ...previous, autoPrepare: event.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 accent-[#ff9800]"
                />
                <span>
                  <span className="block text-sm font-semibold text-zinc-100">
                    Auto-prepare tomorrow&apos;s slate with Groq
                  </span>
                  <span className="mt-0.5 block text-xs text-zinc-500">
                    Hourly cron asks Groq for tomorrow&apos;s slate from{" "}
                    {formatHourIst(form.prepareHourIst)} IST for the next drop, then verifies every
                    free, embeddable YouTube link before queuing.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
                <input
                  type="checkbox"
                  checked={form.autoPublish}
                  onChange={(event) =>
                    setForm((previous) => ({ ...previous, autoPublish: event.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 accent-[#ff9800]"
                />
                <span>
                  <span className="block text-sm font-semibold text-zinc-100">
                    Auto-publish at drop time
                  </span>
                  <span className="mt-0.5 block text-xs text-zinc-500">
                    Cron and homepage lazy ticks publish due titles at{" "}
                    {formatHourIst(form.dropHourIst)} IST. Admin actions still work when off.
                  </span>
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Drop time (IST)
                <select
                  value={form.dropHourIst}
                  onChange={(event) =>
                    setForm((previous) => ({
                      ...previous,
                      dropHourIst: Number(event.target.value),
                    }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-medium text-white focus:border-[#ff9800] focus:outline-none"
                >
                  {HOURS.map((hour) => (
                    <option key={hour} value={hour}>
                      {formatHourIst(hour)} IST
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Planner opens (IST)
                <select
                  value={form.prepareHourIst}
                  onChange={(event) =>
                    setForm((previous) => ({
                      ...previous,
                      prepareHourIst: Number(event.target.value),
                    }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-medium text-white focus:border-[#ff9800] focus:outline-none"
                >
                  {HOURS.map((hour) => (
                    <option key={hour} value={hour}>
                      {formatHourIst(hour)} IST
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Batch size
                <select
                  value={form.batchSize}
                  onChange={(event) =>
                    setForm((previous) => ({ ...previous, batchSize: Number(event.target.value) }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm font-medium text-white focus:border-[#ff9800] focus:outline-none"
                >
                  {BATCH_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size} movies / drop
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <p className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-400">
              With these values the next drop is{" "}
              <span className="font-semibold text-zinc-200">{previewDrop}</span>{" "}
              (prepared from {formatHourIst(form.prepareHourIst)} IST the day before).
            </p>

            <button
              type="button"
              onClick={() => void saveSettings()}
              disabled={busy !== null || !writable}
              className="inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-bold text-black disabled:opacity-50"
              style={{ backgroundColor: BRAND }}
            >
              {busy === "settings" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              Save settings
            </button>
          </section>

          {/* Planner preview */}
          <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-bold">
                  <FlaskConical className="h-5 w-5" style={{ color: BRAND }} />
                  Planner Preview
                </h2>
                <p className="mt-1 text-xs text-zinc-500">
                  Dry run asks Groq for titles and runs the real poster / trailer / free &amp;
                  embeddable movie verification, but keeps accepted titles out of the queue.
                </p>
              </div>
              {preview && (
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="text-xs text-zinc-500 hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>

            {!preview ? (
              <div className="rounded-lg border border-dashed border-zinc-700 px-4 py-6 text-center text-sm text-zinc-500">
                No preview yet. Use “Dry-run preview” to see what the planner would queue.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {preview.run ? (
                    <>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                          RUN_STATUS_STYLE[preview.run.status]
                        }`}
                      >
                        {preview.run.status}
                      </span>
                      <span className="text-zinc-400">
                        {preview.run.trigger} · {preview.run.provider}
                        {preview.run.model ? ` (${preview.run.model})` : ""}
                      </span>
                      <span className="text-zinc-500">
                        proposed {preview.run.summary.proposed} · accepted{" "}
                        {preview.run.summary.accepted} · rejected {preview.run.summary.rejected}
                      </span>
                    </>
                  ) : (
                    <span className="text-zinc-400">{preview.skipped || "No run recorded."}</span>
                  )}
                </div>
                {preview.targetPublishAt && (
                  <p className="text-xs text-zinc-400">
                    Target drop:{" "}
                    <span className="font-semibold text-zinc-200">
                      {formatIstDateTime(preview.targetPublishAt)}
                    </span>
                  </p>
                )}
                {preview.skipped && preview.run && (
                  <p className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs text-zinc-400">
                    {preview.skipped}
                  </p>
                )}
                {preview.run?.providerError && (
                  <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                    {preview.run.providerError}
                  </p>
                )}
                {preview.run && preview.run.items.length > 0 && (
                  <RunItemsList items={preview.run.items} />
                )}
                {preview.dryRun && preview.items && preview.items.length > 0 && (
                  <p className="text-xs text-amber-300/90">
                    {preview.items.length} verified title(s) would be queued (dry run — none were
                    saved).
                  </p>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Run history */}
        <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <History className="h-5 w-5" style={{ color: BRAND }} />
              Run History
            </h2>
            <span className="text-xs text-zinc-500">Showing the latest {Math.min(runs.length, 12)}</span>
          </div>

          {runs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-zinc-700 px-4 py-6 text-center text-sm text-zinc-500">
              No planner or publish runs recorded yet.
            </div>
          ) : (
            <div className="space-y-2">
              {runs.slice(0, 12).map((run) => {
                const summary =
                  run.kind === "prepare"
                    ? `requested ${run.summary.requested} · proposed ${run.summary.proposed} · accepted ${run.summary.accepted} · rejected ${run.summary.rejected}`
                    : `requested ${run.summary.requested} · published ${run.summary.published} · failed ${run.summary.failed}`;
                return (
                  <details
                    key={run.id}
                    className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs"
                  >
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-zinc-300 marker:text-zinc-600">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${RUN_STATUS_STYLE[run.status]}`}
                      >
                        {run.status}
                      </span>
                      <span className="font-bold uppercase tracking-wider text-zinc-200">
                        {run.kind}
                      </span>
                      <span className="text-zinc-400">
                        {run.trigger} · {run.provider}
                        {run.model ? ` (${run.model})` : ""}
                      </span>
                      <span className="text-zinc-500">{formatStamp(run.startedAt)}</span>
                      <span className="text-zinc-500">{summary}</span>
                      {run.targetPublishAt && (
                        <span className="text-zinc-500">
                          target {formatStamp(run.targetPublishAt)}
                        </span>
                      )}
                    </summary>
                    <div className="mt-3 space-y-2">
                      {run.providerError && (
                        <p className="rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-red-300">
                          {run.providerError}
                        </p>
                      )}
                      <RunItemsList items={run.items} />
                    </div>
                  </details>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
