// Daily AI Ops Brief - pure rules, prompt and response validation.
//
// No I/O or runtime imports here so `node --test` can load this file
// directly. lib/ops-digest-run.ts gathers the runtime state, asks the
// provider chain for a short Hinglish brief and stores the result; this
// module owns the deterministic fallback so the automation still produces a
// useful brief when no AI provider is configured or every provider fails.

export type OpsDigestSeverity = "high" | "medium" | "low" | "info";

export type OpsDigestPriority = {
  title: string;
  detail: string;
  severity: OpsDigestSeverity;
};

export type OpsDigestRunRef = {
  kind: string;
  status: string;
  provider: string;
  trigger: string;
  finishedAt: string;
  error?: string;
};

export type OpsDigestPendingTitle = {
  id: string;
  title: string;
  source: "dead-link" | "audit";
  reason: string;
};

export type OpsDigestFacts = {
  generatedAt: string;
  dateIst: string;
  timeIst: string;
  storage: string;
  activeProvider: string;
  configuredProviders: string[];
  queue: {
    total: number;
    scheduled: number;
    published: number;
    other: number;
    overdue: number;
    nextPublishAt: string | null;
    nextPublishAtIst: string | null;
  };
  health: {
    entries: number;
    ok: number;
    dead: number;
    healed: number;
    unverified: number;
    hidden: number;
    pendingDecision: number;
    pendingAudit: number;
    pendingDead: number;
    lastRun: {
      finishedAt: string;
      checked: number;
      ok: number;
      dead: number;
      healed: number;
      unverified: number;
      hidden: number;
      provider: string;
      error?: string;
    } | null;
  };
  audit: {
    lastRun: {
      finishedAt: string;
      checked: number;
      unlisted: number;
      restored: number;
      suspects: number;
      provider: string;
      error?: string;
    } | null;
  };
  hero: {
    lastRunAt: string | null;
    lastRunAtIst: string | null;
    hoursSinceLastRun: number | null;
    runs24h: number;
    failed24h: number;
  };
  pendingTitles: OpsDigestPendingTitle[];
  recentFailures: OpsDigestRunRef[];
};

export type OpsDigest = {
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
  facts: OpsDigestFacts;
};

export type OpsDigestBrief = {
  headline: string;
  summary: string;
  priorities: OpsDigestPriority[];
};

const IST_OFFSET_MS = 330 * 60 * 1000;
const MAX_PRIORITIES = 6;
const MAX_AI_PRIORITIES = 5;
const SEVERITIES: OpsDigestSeverity[] = ["high", "medium", "low", "info"];
const STOP_WORDS = new Set([
  "title",
  "titles",
  "with",
  "from",
  "that",
  "this",
  "have",
  "been",
  "about",
  "into",
  "over",
  "more",
]);

function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Date/time on the IST clock (Asia/Kolkata has no DST). */
export function formatIstParts(value: Date | number | string): {
  dateIst: string;
  timeIst: string;
} {
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === "number"
        ? value
        : Date.parse(value);
  const safe = Number.isFinite(ms) ? ms : Date.now();
  const shifted = new Date(safe + IST_OFFSET_MS).toISOString();
  return {
    dateIst: shifted.slice(0, 10),
    timeIst: `${shifted.slice(11, 16)} IST`,
  };
}

function pendingPreview(facts: OpsDigestFacts): string {
  const names = facts.pendingTitles.slice(0, 4).map((item) => item.title);
  if (names.length === 0) return "";
  const extra = facts.pendingTitles.length - names.length;
  return `Pending: ${names.join(", ")}${extra > 0 ? ` +${extra} more` : ""}.`;
}

export function buildRuleBrief(facts: OpsDigestFacts): OpsDigestBrief {
  const priorities: OpsDigestPriority[] = [];
  const push = (priority: OpsDigestPriority) => {
    if (priorities.length < MAX_PRIORITIES) priorities.push(priority);
  };

  if (facts.storage === "unavailable" || facts.storage === "error") {
    push({
      title: "Writable storage unavailable",
      detail:
        "AI ops brief aur automation state save nahi ho sakti jab tak MONGODB_URI ya GITHUB_TOKEN + GITHUB_REPO configure nahi hote.",
      severity: "high",
    });
  }

  if (facts.health.pendingDecision > 0) {
    const preview = pendingPreview(facts);
    push({
      title: `${facts.health.pendingDecision} pending Keep/Hide decision(s)`,
      detail: `${preview} Health dashboard me Keep ya Hide choose karo; pending titles users se hidden rehte hain.`.trim(),
      severity: "high",
    });
  }

  if (facts.health.dead > 0) {
    push({
      title: `${facts.health.dead} dead link(s) without a verified re-upload`,
      detail:
        "Link monitor ne in titles ko dead paya aur koi safe replacement nahi mila. Users se hidden hain; Recheck ya Keep/Hide admin action chahiye.",
      severity: "high",
    });
  }

  const failureCount = Math.max(
    facts.recentFailures.length,
    facts.hero.failed24h,
  );
  if (failureCount > 0) {
    const first = facts.recentFailures[0];
    push({
      title: `${failureCount} recent automation failure(s)`,
      detail: first
        ? `${first.kind} run (${first.provider}, ${first.status}) failed: ${first.error ?? "see activity log"}.`
        : "Recent automation runs failed; AI Activity Log check karo.",
      severity: "high",
    });
  }

  if (facts.queue.overdue > 0) {
    push({
      title: `${facts.queue.overdue} scheduled title(s) overdue`,
      detail:
        "Publish time nikal chuka hai par status scheduled hai. Agla hourly workflow publish karega, ya /admin/releases se Publish due now dabao.",
      severity: "high",
    });
  }

  if (facts.audit.lastRun && facts.audit.lastRun.suspects > 0) {
    push({
      title: `${facts.audit.lastRun.suspects} audit suspect(s) review pending`,
      detail:
        "Movie quality audit ne title/video mismatch suspects flag kiye hain; health dashboard par verify karo.",
      severity: "medium",
    });
  }

  if (facts.health.unverified > 0) {
    push({
      title: `${facts.health.unverified} link(s) unverified`,
      detail:
        "YouTube ne metadata nahi diya, isliye yeh titles hide nahi hue. Agla health run inhe phir check karega.",
      severity: "low",
    });
  }

  if (facts.hero.lastRunAt === null) {
    push({
      title: "Hero trailer refresh ka koi record nahi",
      detail:
        "Activity log me abhi tak koi hero-kind refresh run nahi hai; automation schedule aur provider keys check karo.",
      severity: "medium",
    });
  } else if (
    facts.hero.hoursSinceLastRun !== null &&
    facts.hero.hoursSinceLastRun > 60
  ) {
    push({
      title: `Hero trailers ${Math.round(facts.hero.hoursSinceLastRun)}h se refresh nahi hue`,
      detail:
        "Scheduled refresh har 12h chalta hai aur 48h me ek baar act karta hai; /admin/automation aur activity log check karo.",
      severity: "medium",
    });
  }

  if (facts.queue.scheduled > 0 && facts.queue.nextPublishAtIst) {
    push({
      title: `Next drop: ${facts.queue.nextPublishAtIst}`,
      detail: `${facts.queue.scheduled} scheduled title(s) ready; queue me total ${facts.queue.total} rows hain.`,
      severity: "info",
    });
  }

  if (priorities.length === 0) {
    push({
      title: "Sab automations clear hain",
      detail:
        "Queue, link health, movie audit aur hero refresh me koi pending action nahi mila.",
      severity: "info",
    });
  }

  const queued = `${facts.queue.scheduled} scheduled, ${facts.queue.published} published`;
  const lastAudit = facts.audit.lastRun;
  const auditLine = lastAudit
    ? `Movie audit: ${lastAudit.checked} checked, ${lastAudit.unlisted} unlisted, ${lastAudit.restored} restored, ${lastAudit.suspects} suspect.`
    : "Movie audit: abhi tak koi run record nahi hua.";
  const heroLine = facts.hero.lastRunAt
    ? `Hero refresh: last run ${facts.hero.lastRunAtIst ?? facts.hero.lastRunAt}${
        facts.hero.hoursSinceLastRun !== null
          ? ` (${Math.round(facts.hero.hoursSinceLastRun)}h ago)`
          : ""
      }.`
    : "Hero refresh: koi run record nahi.";
  const providers =
    facts.configuredProviders.length > 0
      ? facts.configuredProviders.join(", ")
      : "none";
  const nextDrop = facts.queue.nextPublishAtIst
    ? `, next drop ${facts.queue.nextPublishAtIst}`
    : "";

  const headline =
    facts.health.pendingDecision > 0
      ? `${facts.health.pendingDecision} title(s) admin Keep/Hide decision ka intezaar`
      : facts.health.dead > 0
        ? `${facts.health.dead} dead link(s) ka dhyan do`
        : failureCount > 0
          ? `${failureCount} recent automation failure(s) mile`
          : facts.queue.scheduled > 0
            ? `Queue ready: ${facts.queue.scheduled} title(s) scheduled`
            : "Automation report: sab clear";

  const summary = [
    `Next on ToTT: ${queued}${nextDrop}.`,
    `Link health: ${facts.health.ok} ok, ${facts.health.dead} dead, ${facts.health.healed} healed, ${facts.health.unverified} unverified, ${facts.health.hidden} hidden, ${facts.health.pendingDecision} pending decision.`,
    auditLine,
    heroLine,
    `Provider: ${facts.activeProvider} (configured: ${providers}); storage: ${facts.storage}.`,
  ].join(" ");

  return { headline, summary, priorities };
}

export function buildOpsDigestPrompt(facts: OpsDigestFacts): string {
  return [
    "You are the daily operations analyst for TOTT, an Indian movie streaming catalogue.",
    "Write a short Hinglish (Latin script) ops brief for the admin using ONLY the facts below.",
    "Never invent counts, titles, providers, dates or actions that are not in the facts.",
    "pendingTitles is only a preview capped at 12 entries; for totals always use health.pendingDecision (all pending), health.pendingAudit and health.pendingDead. Never use the preview array length as a total.",
    "Pending Keep/Hide decisions always need a human admin - never claim they are auto-resolved.",
    "If everything is clean, say so plainly. Put the most urgent item first (max 4 priorities).",
    "",
    "Return ONLY valid JSON, no markdown fences or explanation:",
    '{"headline":"one short line (max 120 chars)","summary":"2-4 short sentences (max 500 chars)","priorities":[{"title":"short action title","detail":"one or two sentences","severity":"high|medium|low|info"}]}',
    "",
    "Facts:",
    JSON.stringify(facts, null, 2),
  ].join("\n");
}

export function parseOpsDigestBrief(text: string): OpsDigestBrief | null {
  if (typeof text !== "string") return null;
  const cleaned = text.replace(/```(?:json)?/gi, "").replace(/```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const raw = parsed as Record<string, unknown>;
  const headline = cleanText(raw.headline, 160);
  const summary = cleanText(raw.summary, 900);
  if (!headline || !summary) return null;

  const priorities: OpsDigestPriority[] = [];
  if (Array.isArray(raw.priorities)) {
    for (const item of raw.priorities.slice(0, MAX_AI_PRIORITIES)) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const title = cleanText(record.title, 120);
      const detail = cleanText(record.detail, 300);
      if (!title || !detail) continue;
      const severity = SEVERITIES.includes(record.severity as OpsDigestSeverity)
        ? (record.severity as OpsDigestSeverity)
        : "info";
      priorities.push({ title, detail, severity });
    }
  }
  if (priorities.length === 0) return null;
  return { headline, summary, priorities };
}

function words(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 4 && !STOP_WORDS.has(word));
}

function priorityCovers(
  existing: OpsDigestPriority,
  candidate: OpsDigestPriority,
): boolean {
  const haystack = `${existing.title} ${existing.detail}`.toLowerCase();
  const tokens = words(candidate.title);
  if (tokens.length === 0) return haystack.includes(candidate.title.toLowerCase());
  const needed = Math.min(2, tokens.length);
  let matched = 0;
  for (const token of tokens) {
    if (haystack.includes(token)) {
      matched += 1;
      if (matched >= needed) return true;
    }
  }
  return false;
}

export function composeOpsDigest(input: {
  facts: OpsDigestFacts;
  ai?: OpsDigestBrief | null;
  meta: {
    id: string;
    trigger: string;
    provider: string;
    model?: string;
    providerError?: string;
  };
}): OpsDigest {
  const { facts, ai, meta } = input;
  const rule = buildRuleBrief(facts);
  let source: "ai" | "rules" = "rules";
  let headline = rule.headline;
  let summary = rule.summary;
  let priorities = rule.priorities;

  if (ai) {
    source = "ai";
    headline = ai.headline;
    summary = ai.summary;
    const merged = [...ai.priorities];
    for (const critical of rule.priorities) {
      if (critical.severity !== "high") continue;
      if (merged.some((item) => priorityCovers(item, critical))) continue;
      merged.unshift(critical);
    }
    priorities = merged.slice(0, MAX_PRIORITIES);
  }

  return {
    id: meta.id,
    generatedAt: facts.generatedAt,
    dateIst: facts.dateIst,
    trigger: meta.trigger,
    source,
    provider: meta.provider,
    ...(meta.model ? { model: meta.model } : {}),
    ...(meta.providerError
      ? { providerError: meta.providerError.slice(0, 300) }
      : {}),
    headline,
    summary,
    priorities,
    facts,
  };
}

/** Validate a stored digest before showing it in the admin panel. */
export function normalizeOpsDigest(value: unknown): OpsDigest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Partial<OpsDigest>;
  if (
    typeof raw.id !== "string" ||
    typeof raw.generatedAt !== "string" ||
    typeof raw.headline !== "string" ||
    typeof raw.summary !== "string" ||
    !raw.facts ||
    typeof raw.facts !== "object"
  ) {
    return null;
  }
  const facts = raw.facts as Partial<OpsDigestFacts>;
  if (
    !facts.queue ||
    typeof facts.queue !== "object" ||
    !facts.health ||
    typeof facts.health !== "object" ||
    !facts.audit ||
    typeof facts.audit !== "object" ||
    !facts.hero ||
    typeof facts.hero !== "object"
  ) {
    return null;
  }
  const priorities: OpsDigestPriority[] = [];
  if (Array.isArray(raw.priorities)) {
    for (const item of raw.priorities.slice(0, MAX_PRIORITIES)) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const title = cleanText(record.title, 120);
      const detail = cleanText(record.detail, 300);
      if (!title || !detail) continue;
      const severity = SEVERITIES.includes(record.severity as OpsDigestSeverity)
        ? (record.severity as OpsDigestSeverity)
        : "info";
      priorities.push({ title, detail, severity });
    }
  }
  return {
    id: raw.id,
    generatedAt: raw.generatedAt,
    dateIst: typeof raw.dateIst === "string" ? raw.dateIst : "",
    trigger: typeof raw.trigger === "string" ? raw.trigger : "unknown",
    source: raw.source === "ai" ? "ai" : "rules",
    provider: typeof raw.provider === "string" ? raw.provider : "rules",
    ...(typeof raw.model === "string" && raw.model ? { model: raw.model } : {}),
    ...(typeof raw.providerError === "string" && raw.providerError
      ? { providerError: raw.providerError.slice(0, 300) }
      : {}),
    headline: cleanText(raw.headline, 160),
    summary: cleanText(raw.summary, 900),
    priorities,
    facts: facts as OpsDigestFacts,
  };
}
