"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  ChevronDown,
  Clock,
  Loader2,
  ShieldCheck,
  Sparkles,
} from "lucide-react";

type ChangedSlide = { title: string; action: string; reason: string };

type WorkSlide = {
  title: string;
  action: string;
  reason: string;
  currentScore?: number;
  candidateScore?: number;
  proposed: Array<{ videoId: string; confidence: number; reason: string; source: string }>;
  rejected: Array<{ videoId: string; title?: string; channel?: string; reason: string }>;
};

type Activity5W1H = {
  id: string;
  day: string;
  who: { provider: string; model: string; label: string };
  what: { headline: string; total: number; replaced: number; kept: number; pinned: number; errors: number };
  when: { startedAt: string; finishedAt: string; durationMs: number };
  where: { scope: string; changed: ChangedSlide[] };
  why: { trigger: string; note?: string };
  how: { status: string; headline: string; details: string[] };
  work: WorkSlide[];
};

type ActivityResponse = {
  storage: string;
  retentionDays: number;
  generatedAt: string;
  activities: Activity5W1H[];
};

const BRAND = "#ff9800";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "groq", label: "Groq" },
  { id: "gemini", label: "Gemini" },
  { id: "grok", label: "Grok" },
  { id: "search", label: "Search" },
] as const;

const PROVIDER_STYLE: Record<string, string> = {
  groq: "border-[#ff9800]/40 bg-[#ff9800]/10 text-[#ff9800]",
  gemini: "border-blue-500/40 bg-blue-500/10 text-blue-300",
  grok: "border-violet-500/40 bg-violet-500/10 text-violet-300",
  search: "border-zinc-600 bg-zinc-800 text-zinc-300",
  none: "border-red-500/40 bg-red-500/10 text-red-300",
};

const ACTION_STYLE: Record<string, string> = {
  replaced: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  error: "border-red-500/30 bg-red-500/10 text-red-300",
  kept: "border-zinc-700 bg-zinc-900 text-zinc-300",
  pinned: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  skipped: "border-zinc-700 bg-zinc-900 text-zinc-400",
};

const STATUS_STYLE: Record<string, string> = {
  ok: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  partial: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  error: "border-red-500/30 bg-red-500/10 text-red-300",
  locked: "border-zinc-600 bg-zinc-800 text-zinc-400",
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dayLabel(day: string): string {
  const today = new Date();
  if (day === localDayKey(today)) return "Aaj";
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === localDayKey(yesterday)) return "Kal";
  const parsed = new Date(`${day}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return day;
  return parsed.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

function formatDuration(ms: number): string {
  if (ms <= 0) return "<1s";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
}

const ROW_LABEL = "w-16 shrink-0 text-[11px] font-bold uppercase tracking-wider text-zinc-500 pt-0.5";

function WRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className={ROW_LABEL}>{label}</span>
      <div className="min-w-0 flex-1 text-sm text-zinc-200">{children}</div>
    </div>
  );
}

export default function ActivityLogPage() {
  const [data, setData] = useState<ActivityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  const [openWork, setOpenWork] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/activity", { cache: "no-store" });
      if (response.status === 401) {
        setAuthRequired(true);
        setLoading(false);
        return;
      }
      const body = (await response.json()) as ActivityResponse & { error?: string };
      if (!response.ok) throw new Error(body.error || "Could not load activity");
      setData(body);
      setAuthRequired(false);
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

  const visible = useMemo(() => {
    const activities = data?.activities ?? [];
    return filter === "all" ? activities : activities.filter((entry) => entry.who.provider === filter);
  }, [data, filter]);

  const groups = useMemo(() => {
    const buckets = new Map<string, Activity5W1H[]>();
    for (const activity of visible) {
      const date = new Date(activity.when.startedAt);
      const key = Number.isNaN(date.getTime()) ? activity.day : localDayKey(date);
      const list = buckets.get(key);
      if (list) list.push(activity);
      else buckets.set(key, [activity]);
    }
    return [...buckets.entries()].sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
  }, [visible]);

  const todayCount = useMemo(() => {
    const today = localDayKey(new Date());
    return (data?.activities ?? []).filter((entry) => {
      const date = new Date(entry.when.startedAt);
      return !Number.isNaN(date.getTime()) && localDayKey(date) === today;
    }).length;
  }, [data]);

  if (authRequired) {
    return (
      <main className="min-h-screen bg-black text-white flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-xl border border-zinc-800 bg-zinc-900 p-8 text-center">
          <ShieldCheck className="w-12 h-12 mx-auto mb-4" style={{ color: BRAND }} />
          <h1 className="text-2xl font-bold mb-2">Admin login required</h1>
          <p className="text-zinc-400 mb-6">
            Sign in from the studio first, then come back to the activity log.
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

  const allCount = data?.activities.length ?? 0;
  const visibleCount = visible.length;

  return (
    <main className="min-h-screen bg-black text-white p-4 md:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <Link href="/admin" className="inline-flex items-center gap-2 text-sm text-zinc-400 hover:text-white mb-3">
            <ArrowLeft className="w-4 h-4" />
            Back to Studio
          </Link>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-3xl font-bold flex items-center gap-2" style={{ color: BRAND }}>
                <Activity className="w-7 h-7" /> AI Activity Log
              </h1>
              <p className="text-zinc-400 mt-1">
                Groq (and friends) ne kya kaam kiya — 5W1H me, last {data?.retentionDays ?? 15} din.
              </p>
            </div>
            <Link
              href="/admin/automation"
              className="inline-flex items-center gap-2 rounded-lg border border-[#ff9800]/40 bg-[#ff9800]/10 px-4 py-2 text-sm font-bold text-[#ff9800] hover:bg-[#ff9800]/20 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              Trailer Automation
            </Link>
          </div>
        </div>

        {/* Today strip + filter chips */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-3">
          <span className="inline-flex items-center gap-2 text-sm">
            <CalendarClock className="w-4 h-4" style={{ color: BRAND }} />
            <strong className="text-white">{todayCount}</strong>
            <span className="text-zinc-400">run{todayCount === 1 ? "" : "s"} today</span>
          </span>
          <span className="text-sm text-zinc-400">
            {allCount} run{allCount === 1 ? "" : "s"} in the last {data?.retentionDays ?? 15} days
          </span>
          <div className="ml-auto flex flex-wrap gap-1.5">
            {FILTERS.map((option) => (
              <button
                key={option.id}
                onClick={() => setFilter(option.id)}
                className={`px-3 py-1 rounded-full text-xs font-bold border transition-colors ${
                  filter === option.id
                    ? "border-[#ff9800] bg-[#ff9800] text-black"
                    : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-white hover:border-zinc-500"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </div>
        )}

        {!error && visibleCount === 0 && (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-10 text-center">
            <Clock className="w-10 h-10 mx-auto mb-3 text-zinc-600" />
            <p className="text-zinc-300 font-medium">
              {filter === "all"
                ? "15 din me koi AI run nahi mila."
                : `Last ${data?.retentionDays ?? 15} din me koi ${filter} run nahi hua.`}
            </p>
            <p className="text-zinc-500 text-sm mt-2">
              Trailer Automation se &quot;Run now&quot; dabao — run yahan 5W1H me aa jayega.
            </p>
          </div>
        )}

        {groups.map(([day, activities]) => (
          <section key={day} className="space-y-4">
            <div className="flex items-center gap-3">
              <h2 className="text-lg font-bold text-white">{dayLabel(day)}</h2>
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                {new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long" })}
              </span>
              <div className="h-px flex-1 bg-zinc-800" />
              <span className="text-xs text-zinc-500">
                {activities.length} run{activities.length === 1 ? "" : "s"}
              </span>
            </div>

            {activities.map((activity) => (
              <article key={activity.id} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 md:p-5 space-y-3">
                {/* Card head: status, time range, duration, provider */}
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase border ${
                      STATUS_STYLE[activity.how.status] ?? STATUS_STYLE.locked
                    }`}
                  >
                    {activity.how.status}
                  </span>
                  <span className="text-sm text-zinc-300">
                    {formatClock(activity.when.startedAt)} → {formatClock(activity.when.finishedAt)}
                  </span>
                  <span className="text-xs text-zinc-500">({formatDuration(activity.when.durationMs)})</span>
                  <span
                    className={`ml-auto px-2 py-0.5 rounded text-[11px] font-bold border ${
                      PROVIDER_STYLE[activity.who.provider] ?? PROVIDER_STYLE.none
                    }`}
                  >
                    {activity.who.provider}
                  </span>
                </div>

                <div className="space-y-2.5">
                  <WRow label="Who">
                    <span className="font-semibold text-white">{activity.who.label}</span>
                  </WRow>

                  <WRow label="What">
                    <span className="font-medium">{activity.what.headline}</span>
                    <span className="text-zinc-500"> · {activity.where.scope}</span>
                  </WRow>

                  <WRow label="When">
                    <span className="text-zinc-300">{formatTime(activity.when.startedAt)}</span>
                    <span className="text-zinc-500"> → {formatTime(activity.when.finishedAt)}</span>
                  </WRow>

                  <WRow label="Where">
                    {activity.where.changed.length === 0 ? (
                      <span className="text-zinc-500">Koi slide change nahi hui.</span>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {activity.where.changed.map((slide) => (
                          <span
                            key={`${slide.title}-${slide.action}`}
                            title={slide.reason}
                            className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                              ACTION_STYLE[slide.action] ?? ACTION_STYLE.skipped
                            }`}
                          >
                            {slide.title} · {slide.action}
                          </span>
                        ))}
                      </div>
                    )}
                  </WRow>

                  <WRow label="Why">
                    <span className="text-zinc-300">{activity.why.trigger}</span>
                    {activity.why.note && (
                      <span className="mt-1 flex items-start gap-1.5 text-amber-300/90 text-xs">
                        <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                        <span>{activity.why.note}</span>
                      </span>
                    )}
                  </WRow>

                  <WRow label="How">
                    <span className="text-zinc-300">{activity.how.headline}</span>
                    {activity.how.details.length > 0 && (
                      <ul className="mt-1.5 space-y-1">
                        {activity.how.details.map((detail) => (
                          <li
                            key={detail}
                            className="text-xs text-zinc-500 border-l-2 border-zinc-800 pl-2 line-clamp-2"
                          >
                            {detail}
                          </li>
                        ))}
                      </ul>
                    )}
                  </WRow>
                </div>

                {/* Full per-slide work log: what was proposed, rejected and decided */}
                <div className="border-t border-zinc-800 pt-3">
                  <button
                    onClick={() =>
                      setOpenWork((previous) => ({
                        ...previous,
                        [activity.id]: !previous[activity.id],
                      }))
                    }
                    aria-expanded={openWork[activity.id] === true}
                    className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-500 hover:text-[#ff9800] transition-colors"
                  >
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${
                        openWork[activity.id] ? "rotate-180" : ""
                      }`}
                    />
                    Poora kaam — {(activity.work ?? []).length} slides
                  </button>

                  {openWork[activity.id] && (
                    <ol className="mt-2.5 space-y-2">
                      {(activity.work ?? []).map((slide) => (
                        <li
                          key={`${activity.id}-${slide.title}`}
                          className="rounded-lg border border-zinc-800 bg-black/40 p-3 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-bold uppercase ${
                                ACTION_STYLE[slide.action] ?? ACTION_STYLE.skipped
                              }`}
                            >
                              {slide.action}
                            </span>
                            <span className="text-sm font-semibold text-white">{slide.title}</span>
                            {typeof slide.currentScore === "number" && (
                              <span className="text-[11px] text-zinc-600">
                                score {slide.currentScore}
                                {typeof slide.candidateScore === "number" &&
                                  ` → ${slide.candidateScore}`}
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-zinc-400">{slide.reason}</p>

                          {slide.proposed.map((proposal) => (
                            <p key={proposal.videoId} className="text-xs text-zinc-500 flex flex-wrap items-baseline gap-x-1.5">
                              <span className="text-emerald-400/80 font-bold">→ {proposal.source}</span>
                              <span className="text-zinc-400 font-semibold">
                                {Math.round(proposal.confidence * 100)}%
                              </span>
                              <code className="text-[10px] text-zinc-600">{proposal.videoId}</code>
                              <span>— {proposal.reason}</span>
                            </p>
                          ))}

                          {slide.rejected.map((candidate, index) => (
                            <p key={`${candidate.videoId}-${index}`} className="text-xs text-zinc-600">
                              <span className="text-red-400/70 font-bold">✗ rejected</span>{" "}
                              {candidate.title ?? candidate.videoId}
                              {candidate.channel ? ` (${candidate.channel})` : ""}: {candidate.reason}
                            </p>
                          ))}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </article>
            ))}
          </section>
        ))}

        <p className="text-xs text-zinc-600 text-center pb-6">
          History server pe {data?.retentionDays ?? 15} din rakhi jaati hai — uske baad apne aap clear ho
          jaati hai (read + write dono pe prune hoti hai).
        </p>
      </div>
    </main>
  );
}
