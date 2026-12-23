"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Database,
  ExternalLink,
  HeartPulse,
  KeyRound,
  Loader2,
  Pin,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";

type ProviderId = "openrouter" | "qwen" | "groq" | "gemini" | "grok";

type ProviderView = {
  configured: boolean;
  source: "admin" | "env" | "none";
  hint: string;
  model: string;
  updatedAt?: string;
};

type SettingsView = {
  storage: "mongodb" | "dev-file" | "unavailable" | "error";
  writable: boolean;
  encryptionReady: boolean;
  activeProvider: "auto" | ProviderId;
  autoRefresh: boolean;
  providers: Record<ProviderId, ProviderView>;
  env: Record<ProviderId, boolean>;
  updatedAt?: string;
  error?: string;
};

type Rejected = {
  videoId: string;
  title?: string;
  channel?: string;
  reason: string;
};

type RunItem = {
  id: string;
  title: string;
  action:
    | "kept"
    | "replaced"
    | "pinned"
    | "skipped"
    | "error"
    | "added"
    | "removed"
    | "unlisted"
    | "restored"
    | "suspect";
  from?: string;
  to?: string;
  currentScore?: number;
  candidateScore?: number;
  stage?: "upcoming" | "theatrical" | "ott" | "catalog";
  score?: number;
  keepReasons?: string[];
  removeReasons?: string[];
  reason: string;
  rejected: Rejected[];
};

type Run = {
  id: string;
  startedAt: string;
  finishedAt: string;
  trigger: string;
  provider: string;
  model?: string;
  status: "ok" | "partial" | "error" | "locked";
  summary: {
    total: number;
    kept: number;
    replaced: number;
    pinned: number;
    errors: number;
    added?: number;
    removed?: number;
  };
  discovery?: {
    query?: string;
    found: number;
    added: number;
    skipped: number;
    reason?: string;
  };
  providerError?: string;
  items: RunItem[];
};

type HeroInfo = {
  source: string;
  updatedAt: string;
  count: number;
  slate?: {
    limit: number;
    total: number;
    stages: Record<"upcoming" | "theatrical" | "ott" | "catalog", number>;
    expiringSoon: Array<{
      id: string;
      title: string;
      expiresAt: string;
      daysLeft: number;
      stage: "upcoming" | "theatrical" | "ott" | "catalog";
    }>;
    ranked: Array<{
      id: string;
      title: string;
      stage: "upcoming" | "theatrical" | "ott" | "catalog";
      stageLabel: string;
      score: number;
      audienceScore: number;
      hypeScore: number;
      keepReasons: string[];
      expiresAt?: string;
    }>;
  };
  items: Array<{
    id: string;
    title: string;
    badge?: string;
    pinned: boolean;
    youtubeId: string;
    durationSeconds?: number;
    verifiedAt?: string;
    score?: number;
    channel?: string;
    stage?: "upcoming" | "theatrical" | "ott" | "catalog";
    releaseDate?: string;
    releaseType?: string;
    expiresAt?: string;
    viewCount?: number;
    likeCount?: number;
    slateReason?: string;
  }>;
};

type StatusResponse = {
  storage: string;
  hero: HeroInfo;
  settings: SettingsView;
  runs: Run[];
};

type TestResult = {
  ok: boolean;
  provider: ProviderId;
  model: string;
  models: string[];
  error?: string;
};

const BRAND = "#ff9800";

const PROVIDERS: ProviderId[] = ["openrouter", "qwen", "groq", "gemini", "grok"];
const PROVIDER_LABELS: Record<ProviderId, string> = {
  openrouter: "OpenRouter",
  qwen: "Qwen",
  groq: "Groq",
  gemini: "Google Gemini",
  grok: "xAI Grok",
};
const PROVIDER_PLACEHOLDERS: Record<ProviderId, string> = {
  openrouter: "sk-or-... (OpenRouter API key)",
  qwen: "sk-... (DashScope / Qwen API key)",
  groq: "gsk_... (Groq API key)",
  gemini: "AIza... (Gemini API key)",
  grok: "xai-... (Grok API key)",
};

function formatDate(value?: string): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function storageLabel(storage: string): string {
  if (storage === "mongodb") return "MongoDB";
  if (storage === "github") return "GitHub repo";
  if (storage === "dev-file") return "Local dev file";
  if (storage === "error") return "Storage error";
  return "Not configured";
}

const ACTION_STYLE: Record<RunItem["action"], string> = {
  replaced: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  kept: "border-zinc-700 bg-zinc-900 text-zinc-300",
  pinned: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  skipped: "border-zinc-700 bg-zinc-900 text-zinc-400",
  error: "border-red-500/30 bg-red-500/10 text-red-300",
  added: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  removed: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  unlisted: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  restored: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  suspect: "border-amber-500/30 bg-amber-500/10 text-amber-300",
};

const STAGE_LABELS: Record<string, string> = {
  upcoming: "Upcoming",
  theatrical: "In theatres",
  ott: "Streaming",
  catalog: "Catalogue",
};

export default function TrailerAutomationPage() {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [models, setModels] = useState<Record<ProviderId, string>>({
    openrouter: "",
    qwen: "",
    groq: "",
    gemini: "",
    grok: "",
  });
  const [keys, setKeys] = useState<Record<ProviderId, string>>({
    openrouter: "",
    qwen: "",
    groq: "",
    gemini: "",
    grok: "",
  });
  const [activeProvider, setActiveProvider] = useState<"auto" | ProviderId>("auto");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const [lastRun, setLastRun] = useState<Run | null>(null);
  const [tests, setTests] = useState<Partial<Record<ProviderId, TestResult>>>({});

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/hero/status", { cache: "no-store" });
      if (response.status === 401) {
        setAuthRequired(true);
        setLoading(false);
        return;
      }
      const data = (await response.json()) as StatusResponse;
      if (!response.ok) throw new Error((data as unknown as { error?: string }).error || "Could not load status");
      setStatus(data);
      setAuthRequired(false);
      setModels((previous) => ({
        ...previous,
        openrouter: previous.openrouter || data.settings.providers.openrouter.model,
        qwen: previous.qwen || data.settings.providers.qwen.model,
        groq: previous.groq || data.settings.providers.groq.model,
        gemini: previous.gemini || data.settings.providers.gemini.model,
        grok: previous.grok || data.settings.providers.grok.model,
      }));
      setActiveProvider(data.settings.activeProvider);
      setAutoRefresh(data.settings.autoRefresh);
      setLastRun((previous) => previous ?? data.runs[0] ?? null);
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

  async function saveProvider(provider: ProviderId) {
    setBusy(`save-${provider}`);
    setMessage("");
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          apiKey: keys[provider] || undefined,
          model: models[provider],
        }),
      });
      const data = (await response.json()) as SettingsView & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save");
      setStatus((previous) => (previous ? { ...previous, settings: data } : previous));
      setKeys((previous) => ({ ...previous, [provider]: "" }));
      setMessage(`${PROVIDER_LABELS[provider]} settings saved.`);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function testProvider(provider: ProviderId) {
    setBusy(`test-${provider}`);
    setMessage("");
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "test",
          provider,
          apiKey: keys[provider] || undefined,
          model: models[provider],
        }),
      });
      const data = (await response.json()) as TestResult & { error?: string };
      if (!response.ok) throw new Error(data.error || "Key test failed");
      setTests((previous) => ({ ...previous, [provider]: data }));
      setMessage(
        data.ok
          ? `Key works. ${data.models.length} model(s) available.`
          : `Key test failed: ${data.error}`,
      );
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function removeKey(provider: ProviderId) {
    if (!confirm(`Remove the saved ${provider} API key?`)) return;
    setBusy(`remove-${provider}`);
    setMessage("");
    try {
      const response = await fetch(`/api/settings?provider=${provider}`, { method: "DELETE" });
      const data = (await response.json()) as SettingsView & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not remove key");
      setStatus((previous) => (previous ? { ...previous, settings: data } : previous));
      setMessage(`${PROVIDER_LABELS[provider]} key removed.`);
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function savePreferences() {
    setBusy("preferences");
    setMessage("");
    try {
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ activeProvider, autoRefresh }),
      });
      const data = (await response.json()) as SettingsView & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save preferences");
      setStatus((previous) => (previous ? { ...previous, settings: data } : previous));
      setMessage("Automation preferences saved.");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function runNow() {
    setRunning(true);
    setMessage("");
    try {
      const response = await fetch("/api/hero/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trigger: "admin" }),
      });
      const data = (await response.json()) as { ok?: boolean; run?: Run; error?: string };
      if (!response.ok) throw new Error(data.error || "Refresh failed");
      if (data.run) setLastRun(data.run);
      setMessage(
        data.run
          ? `Refresh finished: ${data.run.summary.replaced} replaced, ${data.run.summary.kept} kept, ${data.run.summary.errors} error(s).`
          : "Refresh finished.",
      );
      await load();
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setRunning(false);
    }
  }

  if (authRequired) {
    return (
      <main className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-zinc-800 bg-zinc-900 p-8 text-center">
          <ShieldCheck className="w-12 h-12 mx-auto mb-4" style={{ color: BRAND }} />
          <h1 className="text-2xl font-bold mb-2">Admin login required</h1>
          <p className="text-zinc-400 mb-6">
            Sign in from the studio first, then come back to trailer automation.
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

  const settings = status?.settings;
  const latest = lastRun ?? status?.runs[0] ?? null;
  const writable = settings?.writable === true;

  return (
    <main className="min-h-screen bg-black text-white p-4 md:p-8">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <Link href="/admin" className="inline-flex items-center gap-2 text-sm text-zinc-400 hover:text-white mb-3">
              <ArrowLeft className="w-4 h-4" />
              Back to Studio
            </Link>
            <h1 className="text-3xl font-bold" style={{ color: BRAND }}>
              Trailer Automation
            </h1>
            <p className="text-zinc-400 mt-1">
              AI proposes, the guard verifies, and only a clean official trailer goes live.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/admin/health"
              className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-red-300 hover:bg-red-500/20"
            >
              <HeartPulse className="w-4 h-4" />
              Link Health
            </Link>
            <Link
              href="/admin/activity"
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-zinc-300 hover:bg-zinc-900"
            >
              <Activity className="w-4 h-4" />
              Activity Log
            </Link>
            <button
              onClick={() => void load()}
              disabled={running}
              className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-4 py-2.5 text-sm font-semibold text-zinc-300 hover:bg-zinc-900 disabled:opacity-50"
            >
              <RefreshCw className="w-4 h-4" />
              Reload
            </button>
            <button
              onClick={() => void runNow()}
              disabled={running || !writable}
              className="inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-bold text-black disabled:opacity-50"
              style={{ backgroundColor: BRAND }}
            >
              {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {running ? "Checking trailers..." : "Run now"}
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

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-500">
              <Database className="w-4 h-4" /> Storage
            </div>
            <p className="mt-2 font-bold">{storageLabel(settings?.storage ?? "unavailable")}</p>
            <p className="text-xs text-zinc-500 mt-1">
              {settings?.storage === "mongodb" ? "Production data" : "Local development data"}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-500">
              <Sparkles className="w-4 h-4" /> Provider
            </div>
            <p className="mt-2 font-bold capitalize">{latest?.provider || "Not run yet"}</p>
            <p className="text-xs text-zinc-500 mt-1">{latest?.model || "Add an OpenRouter, Qwen, Groq, Gemini or Grok key"}</p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-500">
              <Clock className="w-4 h-4" /> Last run
            </div>
            <p className="mt-2 font-bold">{formatDate(latest?.startedAt)}</p>
            <p className="text-xs text-zinc-500 mt-1">
              {latest
                ? `${latest.summary.replaced} replaced · ${latest.summary.kept} kept${
                    latest.summary.added ? ` · ${latest.summary.added} added` : ""
                  }${latest.summary.removed ? ` · ${latest.summary.removed} removed` : ""}`
                : "No runs yet"}
            </p>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-500">
              <ShieldCheck className="w-4 h-4" /> Hero slides
            </div>
            <p className="mt-2 font-bold">{status?.hero.count ?? 0}</p>
            <p className="text-xs text-zinc-500 mt-1">
              {status?.hero.source === "mongodb" || status?.hero.source === "dev-file"
                ? "Live runtime data"
                : "Seed file fallback"}
            </p>
          </div>
        </div>

        {status?.hero.slate && (
          <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <Sparkles className="w-5 h-5" style={{ color: BRAND }} />
                  Hero slate (release-aware)
                </h2>
                <p className="text-xs text-zinc-500 mt-1">
                  Har slide ka stage, audience + YouTube hype score, expiry aur keep reason daily
                  planner se aata hai. Pinned slides kabhi auto-remove nahi hote.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px] font-bold uppercase">
                {(["upcoming", "theatrical", "ott", "catalog"] as const).map((stage) => (
                  <span
                    key={stage}
                    className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-300"
                  >
                    {STAGE_LABELS[stage]} {status.hero.slate?.stages[stage] ?? 0}
                  </span>
                ))}
              </div>
            </div>
            {status.hero.slate.expiringSoon.length > 0 && (
              <p className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                Expiring within 7 days:{" "}
                {status.hero.slate.expiringSoon
                  .map((entry) => `${entry.title} (${entry.daysLeft}d)`)
                  .join(", ")}
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wider text-zinc-500 border-b border-zinc-800">
                    <th className="py-2 pr-3">Slide</th>
                    <th className="py-2 pr-3">Stage</th>
                    <th className="py-2 pr-3">Score</th>
                    <th className="py-2">Why it is in the hero</th>
                  </tr>
                </thead>
                <tbody>
                  {status.hero.slate.ranked.map((entry) => (
                    <tr key={entry.id} className="border-b border-zinc-800/60 align-top">
                      <td className="py-2 pr-3">
                        <div className="font-semibold">{entry.title}</div>
                        <div className="text-[11px] text-zinc-500">
                          {entry.id}
                          {entry.expiresAt
                            ? ` · expires ${entry.expiresAt.slice(0, 10)}`
                            : " · no expiry"}
                        </div>
                      </td>
                      <td className="py-2 pr-3 text-xs text-zinc-300">{entry.stageLabel}</td>
                      <td className="py-2 pr-3 text-xs text-zinc-400">
                        {entry.score}
                        <span className="text-zinc-600">
                          {" "}
                          ({entry.audienceScore} aud + {entry.hypeScore} hype)
                        </span>
                      </td>
                      <td className="py-2 text-xs text-zinc-400 max-w-xl">
                        <ul className="space-y-0.5">
                          {entry.keepReasons.map((reason, index) => (
                            <li key={index}>· {reason}</li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {(!settings?.writable || !settings?.encryptionReady) && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 mt-0.5 flex-none" />
              <div className="space-y-1">
                {!settings?.writable && (
                  <p>
                    API keys need writable storage. Set <code className="text-amber-100">MONGODB_URI</code>{" "}
                    or <code className="text-amber-100">GITHUB_TOKEN</code> +{" "}
                    <code className="text-amber-100">GITHUB_REPO</code> and redeploy, or use the local
                    dev server.
                  </p>
                )}
                {!settings?.encryptionReady && (
                  <p>
                    Set <code className="text-amber-100">SETTINGS_SECRET</code> (or{" "}
                    <code className="text-amber-100">ADMIN_SESSION_SECRET</code>) before saving keys.
                  </p>
                )}
                {settings?.error && <p>{settings.error}</p>}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {PROVIDERS.map((provider) => {
            const view = settings?.providers[provider];
            const test = tests[provider];
            const label = PROVIDER_LABELS[provider];
            const placeholder = PROVIDER_PLACEHOLDERS[provider];
            return (
              <section key={provider} className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold flex items-center gap-2">
                      <KeyRound className="w-5 h-5" style={{ color: BRAND }} />
                      {label}
                    </h2>
                    <p className="text-xs text-zinc-500 mt-1">
                      {view?.configured
                        ? `Key active (${view.source === "env" ? "environment" : "admin"}): ${view.hint}`
                        : "No key configured"}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider ${
                      view?.configured
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-zinc-800 text-zinc-400"
                    }`}
                  >
                    {view?.configured ? "Ready" : "Off"}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5" htmlFor={`${provider}-key`}>
                    API key
                  </label>
                  <input
                    id={`${provider}-key`}
                    type="password"
                    value={keys[provider]}
                    onChange={(event) =>
                      setKeys((previous) => ({ ...previous, [provider]: event.target.value }))
                    }
                    placeholder={view?.configured ? "Paste a new key to replace the saved one" : placeholder}
                    autoComplete="off"
                    className="w-full rounded-lg border border-zinc-700 bg-black px-3 py-2.5 text-sm text-white outline-none focus:border-[#ff9800]"
                  />
                  <p className="text-[11px] text-zinc-500 mt-1">
                    Stored encrypted. The full key is never sent back to this page.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-400 mb-1.5" htmlFor={`${provider}-model`}>
                    Model
                  </label>
                  <input
                    id={`${provider}-model`}
                    type="text"
                    value={models[provider]}
                    onChange={(event) =>
                      setModels((previous) => ({ ...previous, [provider]: event.target.value }))
                    }
                    list={`${provider}-models`}
                    className="w-full rounded-lg border border-zinc-700 bg-black px-3 py-2.5 text-sm text-white outline-none focus:border-[#ff9800]"
                  />
                  <datalist id={`${provider}-models`}>
                    {(test?.models ?? []).map((model) => (
                      <option key={model} value={model} />
                    ))}
                  </datalist>
                  {test?.models?.length ? (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {test.models.slice(0, 8).map((model) => (
                        <button
                          key={model}
                          type="button"
                          onClick={() =>
                            setModels((previous) => ({ ...previous, [provider]: model }))
                          }
                          className="rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:border-[#ff9800] hover:text-white"
                        >
                          {model}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => void saveProvider(provider)}
                    disabled={!writable || !settings?.encryptionReady || busy !== null}
                    className="rounded-lg px-4 py-2 text-sm font-bold text-black disabled:opacity-40"
                    style={{ backgroundColor: BRAND }}
                  >
                    {busy === `save-${provider}` ? "Saving..." : "Save"}
                  </button>
                  <button
                    onClick={() => void testProvider(provider)}
                    disabled={busy !== null || (!view?.configured && !keys[provider])}
                    className="rounded-lg border border-zinc-700 px-4 py-2 text-sm font-semibold text-zinc-200 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    {busy === `test-${provider}` ? "Testing..." : "Test key"}
                  </button>
                  {view?.source === "admin" && (
                    <button
                      onClick={() => void removeKey(provider)}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-2 text-sm font-semibold text-red-300 hover:bg-red-500/10 disabled:opacity-40"
                    >
                      <Trash2 className="w-4 h-4" /> Remove
                    </button>
                  )}
                </div>

                {test && (
                  <p className={`text-xs ${test.ok ? "text-emerald-300" : "text-red-300"}`}>
                    {test.ok
                      ? `Key works · ${test.models.length} model(s) · suggested ${test.model}`
                      : `Test failed: ${test.error}`}
                  </p>
                )}
              </section>
            );
          })}
        </div>

        <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5" style={{ color: BRAND }} />
            <h2 className="text-lg font-bold">Automation preferences</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5" htmlFor="active-provider">
                Active AI provider
              </label>
              <select
                id="active-provider"
                value={activeProvider}
                onChange={(event) => setActiveProvider(event.target.value as "auto" | ProviderId)}
                className="w-full rounded-lg border border-zinc-700 bg-black px-3 py-2.5 text-sm text-white outline-none focus:border-[#ff9800]"
              >
                <option value="auto">Auto (OpenRouter → Qwen → Groq → Gemini → Grok, then search)</option>
                <option value="openrouter">OpenRouter only</option>
                <option value="qwen">Qwen only</option>
                <option value="groq">Groq only</option>
                <option value="gemini">Gemini only</option>
                <option value="grok">xAI Grok only</option>
              </select>
            </div>
            <label className="flex items-start gap-3 rounded-lg border border-zinc-800 bg-black/40 p-4 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(event) => setAutoRefresh(event.target.checked)}
                className="mt-1 h-4 w-4 accent-[#ff9800]"
              />
              <span>
                <span className="block text-sm font-semibold">Daily automatic refresh</span>
                <span className="block text-xs text-zinc-500 mt-1">
                  The scheduler Worker calls <code>/api/hero/refresh</code> every 15 minutes and the
                  run is throttled to once per ~20 hours. Auto mode tries OpenRouter, Qwen, Groq,
                  Gemini and Grok in order, then falls back to deterministic YouTube search.
                  Disable this only if you want runs to be manual.
                </span>
              </span>
            </label>
          </div>
          <button
            onClick={() => void savePreferences()}
            disabled={!writable || busy !== null}
            className="rounded-lg px-4 py-2 text-sm font-bold text-black disabled:opacity-40"
            style={{ backgroundColor: BRAND }}
          >
            {busy === "preferences" ? "Saving..." : "Save preferences"}
          </button>
        </section>

        {latest && (
          <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-lg font-bold">Latest run</h2>
                <p className="text-xs text-zinc-500 mt-1">
                  {formatDate(latest.startedAt)} → {formatDate(latest.finishedAt)} · trigger:{" "}
                  {latest.trigger} · {latest.provider} {latest.model ? `(${latest.model})` : ""}
                </p>
              </div>
              <span
                className={`self-start rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider ${
                  latest.status === "ok"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : latest.status === "partial"
                      ? "bg-amber-500/15 text-amber-300"
                      : "bg-red-500/15 text-red-300"
                }`}
              >
                {latest.status}
              </span>
            </div>

            {latest.providerError && (
              <p className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                AI error, deterministic search fallback was used: {latest.providerError}
              </p>
            )}

            {latest.discovery && (
              <p className="mb-4 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-300">
                Auto-discovery: &ldquo;{latest.discovery.query ?? "none"}&rdquo; ·{" "}
                {latest.discovery.found} found · {latest.discovery.added} added ·{" "}
                {latest.discovery.skipped} skipped
                {latest.discovery.reason ? ` · ${latest.discovery.reason}` : ""}
              </p>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wider text-zinc-500 border-b border-zinc-800">
                    <th className="py-2 pr-3">Slide</th>
                    <th className="py-2 pr-3">Result</th>
                    <th className="py-2 pr-3">Trailer</th>
                    <th className="py-2 pr-3">Score</th>
                    <th className="py-2">Why</th>
                  </tr>
                </thead>
                <tbody>
                  {latest.items.map((item) => {
                    const videoId = item.to || item.from;
                    return (
                      <tr key={item.id} className="border-b border-zinc-800/60 align-top">
                        <td className="py-3 pr-3">
                          <div className="font-semibold">{item.title}</div>
                          <div className="text-[11px] text-zinc-500">
                            {item.id}
                            {item.stage ? ` · ${STAGE_LABELS[item.stage] ?? item.stage}` : ""}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <span className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-bold uppercase ${ACTION_STYLE[item.action]}`}>
                            {item.action}
                          </span>
                        </td>
                        <td className="py-3 pr-3">
                          {videoId ? (
                            <a
                              href={`https://youtu.be/${videoId}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[#ff9800] hover:underline font-mono text-xs"
                            >
                              {videoId}
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <span className="text-zinc-600">—</span>
                          )}
                          {item.action === "replaced" && item.from && (
                            <div className="text-[11px] text-zinc-500 mt-1">was {item.from}</div>
                          )}
                        </td>
                        <td className="py-3 pr-3 text-xs text-zinc-400">
                          {item.candidateScore ?? item.score ?? "—"}
                          {item.currentScore !== undefined && (
                            <span className="text-zinc-600"> / {item.currentScore}</span>
                          )}
                        </td>
                        <td className="py-3 text-xs text-zinc-400 max-w-md">
                          <div>{item.reason}</div>
                          {item.keepReasons && item.keepReasons.length > 0 && (
                            <ul className="mt-1.5 space-y-0.5 text-[11px] text-emerald-300/80">
                              {item.keepReasons.slice(0, 4).map((reason, index) => (
                                <li key={`keep-${index}`}>+ {reason}</li>
                              ))}
                            </ul>
                          )}
                          {item.removeReasons && item.removeReasons.length > 0 && (
                            <ul className="mt-1.5 space-y-0.5 text-[11px] text-amber-300/80">
                              {item.removeReasons.slice(0, 4).map((reason, index) => (
                                <li key={`remove-${index}`}>- {reason}</li>
                              ))}
                            </ul>
                          )}
                          {item.rejected.length > 0 && (
                            <details className="mt-2">
                              <summary className="cursor-pointer text-zinc-500 hover:text-zinc-300">
                                {item.rejected.length} rejected candidate(s)
                              </summary>
                              <ul className="mt-2 space-y-1">
                                {item.rejected.map((candidate, index) => (
                                  <li key={`${candidate.videoId}-${index}`} className="text-[11px] text-zinc-500">
                                    <span className="font-mono">{candidate.videoId || "search"}</span>
                                    {candidate.title ? ` · ${candidate.title}` : ""}
                                    {candidate.channel ? ` · ${candidate.channel}` : ""}
                                    <span className="block text-red-300/80">{candidate.reason}</span>
                                  </li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <h2 className="text-lg font-bold flex items-center gap-2 mb-3">
              <ShieldCheck className="w-5 h-5" style={{ color: BRAND }} />
              Fake / old trailer guard
            </h2>
            <ul className="space-y-2 text-sm text-zinc-400">
              <li className="flex gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 flex-none" />
                AI sirf candidate id deta hai. Publish hone se pehle YouTube metadata, official
                channel, title match, duration, release-year aur (English titles ke liye) Hindi
                audio — sab verify hota hai.
              </li>
              <li className="flex gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 flex-none" />
                Teaser, clip, review, reaction, fan-made, AI trailer, full movie — sab hard reject.
              </li>
              <li className="flex gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 flex-none" />
                Current verified trailer tabhi replace hota hai jab naya candidate score me 10+
                aage ho. Isliye re-upload ya galat “trailer 2” purana sahi trailer nahi hata sakta.
              </li>
              <li className="flex gap-2">
                <Pin className="w-4 h-4 text-sky-400 mt-0.5 flex-none" />
                Pinned slides (Maalik, Love Aaj Kal 2, An Action Hero) automation
                se bilkul safe hain — unhe kabhi nahi badlega.
              </li>
              <li className="flex gap-2">
                <Clock className="w-4 h-4 text-amber-400 mt-0.5 flex-none" />
                Har run ka audit log (kaun aaya, kyun reject hua) niche runs me save rehta hai.
              </li>
            </ul>
          </section>

          <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <h2 className="text-lg font-bold flex items-center gap-2 mb-3">
              <Clock className="w-5 h-5" style={{ color: BRAND }} />
              Recent runs
            </h2>
            {(status?.runs.length ?? 0) === 0 ? (
              <p className="text-sm text-zinc-500">No runs yet. Add a key and press Run now.</p>
            ) : (
              <ul className="space-y-2">
                {status?.runs.slice(0, 6).map((run) => (
                  <li key={run.id} className="rounded-lg border border-zinc-800 bg-black/40 px-3 py-2 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-zinc-300">{formatDate(run.startedAt)}</span>
                      <span
                        className={`text-[11px] font-bold uppercase ${
                          run.status === "ok"
                            ? "text-emerald-300"
                            : run.status === "partial"
                              ? "text-amber-300"
                              : "text-red-300"
                        }`}
                      >
                        {run.status}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-500 mt-1">
                      {run.provider} · {run.summary.replaced} replaced · {run.summary.kept} kept ·{" "}
                      {run.summary.errors} errors
                      {run.summary.added ? ` · ${run.summary.added} added` : ""}
                      {run.summary.removed ? ` · ${run.summary.removed} removed` : ""}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <p className="text-xs text-zinc-600 pb-4">
          Trailer ids are written to MongoDB at runtime. The JSON file is only the seed/fallback, so
          no commit or redeploy is needed after a refresh.
        </p>
      </div>
    </main>
  );
}
