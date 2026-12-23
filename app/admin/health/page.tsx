"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  HeartPulse,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Undo2,
  Video,
  Wrench,
} from "lucide-react";

type Replacement = {
  videoId: string;
  title: string;
  channel: string;
  durationSeconds: number;
  score: number;
  reason: string;
  source: string;
  foundAt: string;
};

type HealthEntry = {
  id: string;
  title: string;
  year?: number | string;
  videoId: string;
  effectiveVideoId: string;
  status: "ok" | "dead" | "unverified";
  reason: string;
  restriction?: {
    kind:
      | "age-restricted"
      | "sign-in-required"
      | "bot-check"
      | "region-blocked"
      | "wrong-language";
    blocking: boolean;
    detail: string;
  };
  checkedAt: string;
  replacement?: Replacement;
  decision: "pending" | "keep" | "hide";
  decidedAt?: string;
  /** Movie quality audit verdict — unlisted titles wait for keep/hide here. */
  audit?: {
    unlisted: boolean;
    findings: { kind: "no-watch-link" | "english-only" | "misleading"; detail: string }[];
    checkedAt: string;
  };
  hidden: boolean;
};

type HealthRun = {
  id: string;
  startedAt: string;
  finishedAt: string;
  trigger: string;
  provider: string;
  model?: string;
  checked: number;
  ok: number;
  dead: number;
  healed: number;
  unverified: number;
  hidden: number;
  providerError?: string;
};

type HealthView = {
  storage: string;
  updatedAt: string;
  lastRun?: HealthRun;
  catalog: { total: number; checkable: number; skipped: number };
  counts: {
    ok: number;
    dead: number;
    healed: number;
    unverified: number;
    hidden: number;
    pendingDecision: number;
    entries: number;
  };
  entries: HealthEntry[];
};

type TabId = "attention" | "healed" | "ok" | "unverified" | "all";

type OpsDigestPriority = {
  title: string;
  detail: string;
  severity: "high" | "medium" | "low" | "info";
};

type OpsDigest = {
  id: string;
  generatedAt: string;
  dateIst: string;
  trigger: string;
  source: "ai" | "rules";
  provider: string;
  model?: string;
  providerError?: string;
  headline: string;
  summary: string;
  priorities: OpsDigestPriority[];
};

type SystemCheckStatus = "ok" | "warn" | "fail" | "unknown";

type SystemCheck = {
  id: string;
  label: string;
  status: SystemCheckStatus;
  summary: string;
  detail?: string;
  slaHours?: number;
  lastSuccessAt?: string | null;
  ageMinutes?: number | null;
  nextDueAt?: string | null;
  evidence: string[];
};

type SystemHealthSnapshot = {
  generatedAt: string;
  overall: "healthy" | "degraded" | "down";
  summary: { ok: number; warn: number; fail: number; unknown: number };
  checks: SystemCheck[];
};

const SYSTEM_STATUS_STYLE: Record<SystemCheckStatus, string> = {
  ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  warn: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  fail: "border-red-500/30 bg-red-500/10 text-red-300",
  unknown: "border-zinc-600 bg-zinc-800 text-zinc-300",
};

const SYSTEM_OVERALL_STYLE: Record<SystemHealthSnapshot["overall"], string> = {
  healthy: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  degraded: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  down: "border-red-500/40 bg-red-500/10 text-red-300",
};

const BRAND = "#ff9800";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "attention", label: "Needs attention" },
  { id: "healed", label: "Healed" },
  { id: "ok", label: "OK" },
  { id: "unverified", label: "Unverified" },
  { id: "all", label: "All" },
];

const STATUS_STYLE: Record<string, string> = {
  ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  dead: "border-red-500/30 bg-red-500/10 text-red-300",
  unverified: "border-amber-500/30 bg-amber-500/10 text-amber-300",
};

const RESTRICTION_LABELS: Record<string, string> = {
  "age-restricted": "Age restricted",
  "sign-in-required": "Sign-in required",
  "bot-check": "Bot check (retry)",
  "region-blocked": "Region blocked",
  "wrong-language": "Wrong language",
};

const SEVERITY_STYLE: Record<string, string> = {
  high: "border-red-500/40 bg-red-500/10 text-red-300",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  low: "border-sky-500/40 bg-sky-500/10 text-sky-300",
  info: "border-zinc-700 bg-zinc-900 text-zinc-400",
};

function formatDateTime(iso?: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRuntime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  if (hours <= 0) return `${minutes}m`;
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

function watchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export default function LinkHealthPage() {
  const [data, setData] = useState<HealthView | null>(null);
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<TabId>("attention");
  const [busyId, setBusyId] = useState("");
  const [running, setRunning] = useState(false);
  const [runNote, setRunNote] = useState("");
  const [digest, setDigest] = useState<OpsDigest | null>(null);
  const [system, setSystem] = useState<SystemHealthSnapshot | null>(null);
  const [briefBusy, setBriefBusy] = useState(false);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const response = await fetch("/api/admin/health", { cache: "no-store" });
      if (response.status === 401) {
        setAuthRequired(true);
        return;
      }
      const body = (await response.json()) as HealthView & { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load link health");
      setData(body);
      setAuthRequired(false);
      setError("");
      try {
        const briefResponse = await fetch("/api/ops/digest", { cache: "no-store" });
        if (briefResponse.ok) {
          const briefBody = (await briefResponse.json()) as { digest?: OpsDigest | null };
          setDigest(briefBody.digest ?? null);
        }
      } catch {
        // The ops brief is optional; never fail the health view over it.
      }
      try {
        const systemResponse = await fetch("/api/ops/health", { cache: "no-store" });
        if (systemResponse.ok) {
          setSystem((await systemResponse.json()) as SystemHealthSnapshot);
        }
      } catch {
        // The trust snapshot is optional for the link list itself.
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // The initial auth probe intentionally hydrates client state from the API.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const runNow = useCallback(async () => {
    setRunning(true);
    setRunNote("Checking the whole catalog. Groq can take a minute or two…");
    setError("");
    try {
      const response = await fetch("/api/movies/health", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trigger: "admin" }),
      });
      const body = (await response.json()) as { error?: string; run?: HealthRun; skipped?: string };
      if (!response.ok) throw new Error(body.error || "Link check failed");
      if (body.skipped) {
        setRunNote(body.skipped);
      } else if (body.run) {
        setRunNote(
          `Done: ${body.run.checked} checked · ${body.run.dead} dead · ${body.run.healed} healed · ${body.run.hidden} hidden`,
        );
      }
      await load(true);
    } catch (err) {
      setError((err as Error).message);
      setRunNote("");
    } finally {
      setRunning(false);
    }
  }, [load]);

  const generateBrief = useCallback(async () => {
    setBriefBusy(true);
    setError("");
    try {
      const response = await fetch("/api/ops/digest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trigger: "admin" }),
      });
      const body = (await response.json()) as { digest?: OpsDigest; error?: string };
      if (!response.ok) throw new Error(body.error || "Could not generate ops brief");
      setDigest(body.digest ?? null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBriefBusy(false);
    }
  }, []);

  const act = useCallback(
    async (id: string, action: "keep" | "hide" | "revert" | "recheck") => {
      setBusyId(id);
      setError("");
      try {
        const response = await fetch("/api/admin/health/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, action }),
        });
        const body = (await response.json()) as { error?: string };
        if (!response.ok) throw new Error(body.error || "Action failed");
        await load(true);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusyId("");
      }
    },
    [load],
  );

  const filtered = useMemo(() => {
    const entries = data?.entries ?? [];
    switch (tab) {
      case "attention":
        // Dead links without a heal AND titles the movie audit unlisted
        // (no watch link / English-only / misleading) both need a call.
        return entries.filter(
          (entry) =>
            (entry.status === "dead" && !entry.replacement) ||
            (entry.audit?.unlisted === true && entry.decision !== "keep"),
        );
      case "healed":
        return entries.filter((entry) => entry.replacement);
      case "ok":
        return entries.filter((entry) => entry.status === "ok" && !entry.replacement);
      case "unverified":
        return entries.filter((entry) => entry.status === "unverified");
      default:
        return entries;
    }
  }, [data, tab]);

  if (authRequired) {
    return (
      <main className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-zinc-800 bg-zinc-900 p-8 text-center">
          <ShieldCheck className="w-12 h-12 mx-auto mb-4" style={{ color: BRAND }} />
          <h1 className="text-2xl font-bold mb-2">Admin login required</h1>
          <p className="text-zinc-400 mb-6">
            Sign in from the studio first, then come back to link health.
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
      <main className="min-h-screen bg-black text-white flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin" style={{ color: BRAND }} />
      </main>
    );
  }

  const counts = data?.counts;
  const lastRun = data?.lastRun;

  return (
    <main className="min-h-screen bg-black text-white p-4 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <Link
            href="/admin"
            className="inline-flex items-center gap-2 text-sm text-zinc-400 hover:text-white mb-3"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Studio
          </Link>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold flex items-center gap-2" style={{ color: BRAND }}>
                <HeartPulse className="w-7 h-7" /> Link Health Monitor
              </h1>
              <p className="text-zinc-400 mt-1 max-w-2xl">
                YouTube takedowns ke against auto-healing: Groq re-upload dhoondta hai, guard
                verify karta hai, aur jo movie nahi milti wo admin decision tak users se hidden
                rehti hai.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/admin/activity"
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-300 hover:bg-zinc-900"
              >
                <Activity className="w-4 h-4" />
                Activity Log
              </Link>
              <Link
                href="/admin/automation"
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-300 hover:bg-zinc-900"
              >
                <Video className="w-4 h-4" />
                Trailers
              </Link>
              <button
                onClick={() => void load()}
                disabled={running}
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-300 hover:bg-zinc-900 disabled:opacity-50"
              >
                <RefreshCw className="w-4 h-4" />
                Reload
              </button>
              <button
                onClick={() => void runNow()}
                disabled={running}
                className="inline-flex items-center gap-2 rounded-lg px-5 py-2 text-sm font-bold text-black disabled:opacity-50"
                style={{ backgroundColor: BRAND }}
              >
                {running ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
                {running ? "Checking…" : "Run check now"}
              </button>
            </div>
          </div>
        </div>

        {/* System trust / watchdog */}
        {system && (
          <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p
                  className="text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                  style={{ color: BRAND }}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  System Trust / Watchdog
                </p>
                <h2 className="text-lg font-bold text-white mt-1">
                  {system.overall === "healthy"
                    ? "Sab subsystems green hain"
                    : system.overall === "degraded"
                      ? "System degraded hai - neeche attention items dekho"
                      : "System down hai - critical checks fail hain"}
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Snapshot: {formatDateTime(system.generatedAt)} · ok {system.summary.ok} · warn{" "}
                  {system.summary.warn} · fail {system.summary.fail} · unknown {system.summary.unknown}
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold uppercase ${SYSTEM_OVERALL_STYLE[system.overall]}`}
              >
                {system.overall === "healthy" ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                {system.overall}
              </span>
            </div>
            <ul className="space-y-2">
              {system.checks.map((check) => (
                <li
                  key={check.id}
                  className="rounded-lg border border-zinc-800 bg-black/30 px-3 py-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${SYSTEM_STATUS_STYLE[check.status]}`}
                      >
                        {check.status}
                      </span>
                      <p className="text-sm font-semibold text-zinc-100">{check.label}</p>
                    </div>
                    <span className="text-[11px] text-zinc-500">
                      {check.slaHours ? `SLA ${check.slaHours}h` : "outcome check"}
                      {check.ageMinutes !== null && check.ageMinutes !== undefined
                        ? ` · last success ${Math.round(check.ageMinutes)}m ago`
                        : ""}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300 mt-1">{check.summary}</p>
                  {check.detail && (
                    <p className="text-[11px] text-zinc-500 mt-0.5">{check.detail}</p>
                  )}
                  {check.evidence.length > 0 && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-[11px] text-zinc-500 hover:text-zinc-300">
                        Evidence ({check.evidence.length})
                      </summary>
                      <ul className="mt-1 space-y-0.5">
                        {check.evidence.map((line, index) => (
                          <li key={`${check.id}-${index}`} className="text-[11px] text-zinc-500 break-words">
                            {line}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {[
            { label: "OK", value: counts?.ok ?? 0, tone: "text-emerald-300" },
            { label: "Dead", value: counts?.dead ?? 0, tone: "text-red-300" },
            { label: "Healed", value: counts?.healed ?? 0, tone: "text-sky-300" },
            { label: "Hidden", value: counts?.hidden ?? 0, tone: "text-zinc-300" },
            {
              label: "Needs decision",
              value: counts?.pendingDecision ?? 0,
              tone: "text-amber-300",
            },
            { label: "Unverified", value: counts?.unverified ?? 0, tone: "text-zinc-400" },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3"
            >
              <div className={`text-2xl font-bold ${item.tone}`}>{item.value}</div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                {item.label}
              </div>
            </div>
          ))}
        </div>

        {/* Last run + notes */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 space-y-2">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-zinc-400">
            <span className="inline-flex items-center gap-2">
              <Clock className="w-4 h-4" style={{ color: BRAND }} />
              Last check:{" "}
              <strong className="text-zinc-200">{formatDateTime(lastRun?.finishedAt)}</strong>
            </span>
            {lastRun && (
              <span>
                {lastRun.checked} checked · {lastRun.dead} dead · {lastRun.healed} healed ·{" "}
                {lastRun.hidden} hidden
              </span>
            )}
            {lastRun?.provider && (
              <span className="rounded border border-zinc-700 bg-black/40 px-2 py-0.5 text-xs font-bold text-zinc-300">
                {lastRun.provider}
                {lastRun.model ? ` · ${lastRun.model}` : ""}
              </span>
            )}
            <span className="text-xs text-zinc-600">
              {data?.catalog.checkable ?? 0} checkable · {data?.catalog.skipped ?? 0} upcoming
              (no YouTube id)
            </span>
          </div>
          {lastRun?.providerError && (
            <p className="flex items-start gap-1.5 text-xs text-amber-300/90">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>{lastRun.providerError}</span>
            </p>
          )}
          {runNote && <p className="text-xs text-zinc-300">{runNote}</p>}
        </div>

        {/* Daily AI Ops Brief */}
        <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p
                className="text-[11px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5"
                style={{ color: BRAND }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                AI Ops Brief
              </p>
              {digest ? (
                <>
                  <h2 className="text-lg font-bold text-white mt-1">{digest.headline}</h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {formatDateTime(digest.generatedAt)} ·{" "}
                    {digest.source === "ai"
                      ? `${digest.provider}${digest.model ? ` (${digest.model})` : ""}`
                      : "rules fallback"}{" "}
                    · trigger: {digest.trigger}
                  </p>
                </>
              ) : (
                <p className="text-sm text-zinc-400 mt-1">
                  Daily 11:00 AM IST par automatic brief banta hai; abhi pehla brief save nahi hua.
                </p>
              )}
            </div>
            <button
              onClick={() => void generateBrief()}
              disabled={briefBusy}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-300 hover:bg-zinc-900 disabled:opacity-50"
            >
              {briefBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {briefBusy ? "Generating..." : digest ? "Refresh brief" : "Generate brief"}
            </button>
          </div>
          {digest && (
            <>
              <p className="text-sm text-zinc-300">{digest.summary}</p>
              {digest.priorities.length > 0 && (
                <ul className="space-y-2">
                  {digest.priorities.map((item) => (
                    <li
                      key={`${item.title}-${item.detail}`}
                      className="flex items-start gap-2 rounded-lg border border-zinc-800 bg-black/30 px-3 py-2"
                    >
                      <span
                        className={`mt-0.5 shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          SEVERITY_STYLE[item.severity] ?? SEVERITY_STYLE.info
                        }`}
                      >
                        {item.severity}
                      </span>
                      <div>
                        <p className="text-sm font-semibold text-zinc-100">{item.title}</p>
                        <p className="text-xs text-zinc-400 mt-0.5">{item.detail}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {digest.providerError && (
                <p className="text-xs text-amber-300/80">AI fallback: {digest.providerError}</p>
              )}
            </>
          )}
        </section>

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </div>
        )}

        {/* Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {TABS.map((option) => (
            <button
              key={option.id}
              onClick={() => setTab(option.id)}
              className={`px-3 py-1 rounded-full text-xs font-bold border transition-colors ${
                tab === option.id
                  ? "border-[#ff9800] bg-[#ff9800] text-black"
                  : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-white hover:border-zinc-500"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        {filtered.length === 0 && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-10 text-center">
            <CheckCircle2 className="w-10 h-10 mx-auto mb-3 text-emerald-500/70" />
            <p className="text-zinc-300 font-medium">
              {tab === "attention"
                ? "Koi dead link pending nahi hai — sab clean."
                : tab === "healed"
                  ? "Abhi tak koi link auto-heal nahi hua."
                  : tab === "unverified"
                    ? "Sab checked videos ka status clear hai."
                    : "Is tab me koi entry nahi hai."}
            </p>
            <p className="text-zinc-500 text-sm mt-2">
              &quot;Run check now&quot; dabao ya GitHub Action ka daily run wait karo.
            </p>
          </div>
        )}

        <div className="space-y-3">
          {filtered.map((entry) => {
            const busy = busyId === entry.id;
            return (
              <article
                key={entry.id}
                className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase border ${
                      STATUS_STYLE[entry.status] ?? STATUS_STYLE.unverified
                    }`}
                  >
                    {entry.status}
                  </span>
                  {entry.replacement && (
                    <span className="px-2 py-0.5 rounded text-[11px] font-bold uppercase border border-sky-500/30 bg-sky-500/10 text-sky-300">
                      healed
                    </span>
                  )}
                  {entry.restriction && (
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase border ${
                        entry.restriction.blocking
                          ? "border-red-500/40 bg-red-500/10 text-red-300"
                          : "border-amber-500/40 bg-amber-500/10 text-amber-300"
                      }`}
                    >
                      {RESTRICTION_LABELS[entry.restriction.kind] ?? entry.restriction.kind}
                    </span>
                  )}
                  {entry.audit?.unlisted && (
                    <span className="px-2 py-0.5 rounded text-[11px] font-bold uppercase border border-amber-500/40 bg-amber-500/10 text-amber-300">
                      audit unlisted
                    </span>
                  )}
                  {entry.hidden && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold uppercase border border-zinc-700 bg-zinc-950 text-zinc-400">
                      <EyeOff className="w-3 h-3" /> hidden
                    </span>
                  )}
                  {entry.decision !== "pending" && (
                    <span className="px-2 py-0.5 rounded text-[11px] font-bold uppercase border border-zinc-700 bg-zinc-950 text-zinc-300">
                      admin: {entry.decision}
                    </span>
                  )}
                  <span className="ml-auto text-xs text-zinc-500">
                    checked {formatDateTime(entry.checkedAt)}
                  </span>
                </div>

                <div>
                  <h2 className="text-lg font-bold text-white">
                    {entry.title}
                    {entry.year ? (
                      <span className="text-zinc-500 font-medium"> ({entry.year})</span>
                    ) : null}
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    catalog id <code className="text-zinc-400">{entry.id}</code> · youtube{" "}
                    <a
                      href={watchUrl(entry.effectiveVideoId)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-0.5 text-[#ff9800] hover:underline"
                    >
                      {entry.effectiveVideoId}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </p>
                </div>

                <p className="text-sm text-zinc-300">{entry.reason}</p>
                {entry.restriction && (
                  <p className="text-xs text-zinc-500">
                    YouTube restriction: <span className="text-zinc-300">{entry.restriction.kind}</span> ·{" "}
                    {entry.restriction.blocking
                      ? "blocking — auto-hidden until healed or admin decides"
                      : "non-blocking — left visible and retried next run"}
                  </p>
                )}

                {entry.audit && entry.audit.findings.length > 0 && (
                  <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                      Audit findings
                    </p>
                    {entry.audit.findings.map((finding) => (
                      <p key={finding.kind + finding.detail} className="text-xs text-zinc-300">
                        <span className="font-bold text-amber-200">{finding.kind}</span> —{" "}
                        {finding.detail}
                      </p>
                    ))}
                  </div>
                )}

                {entry.replacement && (
                  <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 p-3 space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                      Replacement found
                    </p>
                    <p className="text-sm font-semibold text-white">{entry.replacement.title}</p>
                    <p className="text-xs text-zinc-400">
                      {entry.replacement.channel || "unknown channel"} ·{" "}
                      {formatRuntime(entry.replacement.durationSeconds)} · score{" "}
                      {entry.replacement.score} · {entry.replacement.source}
                    </p>
                    <a
                      href={watchUrl(entry.replacement.videoId)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-sky-300 hover:underline"
                    >
                      <ExternalLink className="w-3 h-3" />
                      youtube.com/watch?v={entry.replacement.videoId}
                    </a>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {(entry.status === "dead" && !entry.replacement) ||
                  (entry.audit?.unlisted === true && entry.decision !== "keep") ? (
                    <>
                      <button
                        onClick={() => void act(entry.id, "keep")}
                        disabled={busy || entry.decision === "keep"}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {entry.decision === "keep"
                          ? "Kept"
                          : entry.audit?.unlisted
                            ? "Keep (list anyway)"
                            : "Keep (show anyway)"}
                      </button>
                      <button
                        onClick={() => void act(entry.id, "hide")}
                        disabled={busy || entry.decision === "hide"}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-600 bg-zinc-900 px-3 py-1.5 text-xs font-bold text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        {entry.decision === "hide"
                          ? "Hidden"
                          : entry.audit?.unlisted
                            ? "Confirm unlist"
                            : "Hide from users"}
                      </button>
                    </>
                  ) : null}
                  {entry.replacement && (
                    <button
                      onClick={() => void act(entry.id, "revert")}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-bold text-red-300 hover:bg-red-500/20 disabled:opacity-40"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      Reject replacement
                    </button>
                  )}
                  <button
                    onClick={() => void act(entry.id, "recheck")}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-bold text-zinc-300 hover:bg-zinc-900 disabled:opacity-40"
                  >
                    {busy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wrench className="w-3.5 h-3.5" />
                    )}
                    Recheck
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        <p className="text-xs text-zinc-600 text-center pb-6">
          GitHub Action har 24 ghante check chalata hai. Dead link + koi replacement nahi →
          movie users se hidden; yahan se Keep ya Hide decide karo. Auto-heal hone par player
          replacement video use karta hai.
        </p>
      </div>
    </main>
  );
}
