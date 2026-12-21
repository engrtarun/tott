import assert from "node:assert/strict";
import test from "node:test";
import {
  buildOpsDigestPrompt,
  buildRuleBrief,
  composeOpsDigest,
  formatIstParts,
  normalizeOpsDigest,
  parseOpsDigestBrief,
  type OpsDigestFacts,
} from "../lib/ops-digest.ts";

function facts(overrides: Partial<OpsDigestFacts> = {}): OpsDigestFacts {
  const base: OpsDigestFacts = {
    generatedAt: "2026-12-21T05:30:00.000Z",
    dateIst: "2026-12-21",
    timeIst: "11:00 IST",
    storage: "github",
    activeProvider: "auto",
    configuredProviders: ["groq"],
    queue: {
      total: 21,
      scheduled: 8,
      published: 13,
      other: 0,
      overdue: 0,
      nextPublishAt: "2026-12-21T02:30:00.000Z",
      nextPublishAtIst: "21 Dec 2026, 8:00 AM IST",
    },
    health: {
      entries: 264,
      ok: 250,
      dead: 0,
      healed: 10,
      unverified: 14,
      hidden: 18,
      pendingDecision: 18,
      pendingAudit: 18,
      pendingDead: 0,
      lastRun: {
        finishedAt: "2026-12-20T09:54:47.834Z",
        checked: 250,
        ok: 240,
        dead: 0,
        healed: 10,
        unverified: 14,
        hidden: 18,
        provider: "search",
      },
    },
    audit: {
      lastRun: {
        finishedAt: "2026-12-21T01:55:59.265Z",
        checked: 277,
        unlisted: 0,
        restored: 0,
        suspects: 0,
        provider: "groq",
      },
    },
    hero: {
      lastRunAt: "2026-12-18T11:32:27.000Z",
      lastRunAtIst: "18 Dec 2026, 5:02 PM IST",
      hoursSinceLastRun: 66,
      runs24h: 3,
      failed24h: 0,
    },
    pendingTitles: [
      { id: "stree", title: "Stree", source: "audit", reason: "audit unlisted: english-only" },
      { id: "bhediya", title: "Bhediya", source: "audit", reason: "audit unlisted: english-only" },
      { id: "munjya", title: "Munjya", source: "dead-link", reason: "Video unavailable" },
    ],
    recentFailures: [],
  };
  return { ...base, ...overrides };
}

test("formatIstParts converts UTC to the IST calendar and clock", () => {
  assert.deepEqual(formatIstParts("2026-12-21T01:55:59.000Z"), {
    dateIst: "2026-12-21",
    timeIst: "07:25 IST",
  });
  assert.deepEqual(formatIstParts("2026-12-20T20:00:00.000Z"), {
    dateIst: "2026-12-21",
    timeIst: "01:30 IST",
  });
});

test("rule brief turns pending Keep/Hide decisions into the top priority", () => {
  const brief = buildRuleBrief(facts());
  assert.match(brief.headline, /18.*Keep\/Hide decision/);
  assert.equal(brief.priorities[0].severity, "high");
  assert.match(brief.priorities[0].title, /18 pending Keep\/Hide/);
  assert.match(brief.priorities[0].detail, /Stree, Bhediya, Munjya/);
  assert.match(brief.summary, /Next on ToTT: 8 scheduled, 13 published/);
  assert.match(brief.summary, /18 pending decision/);
  assert.match(brief.summary, /Movie audit: 277 checked/);
  assert.match(brief.summary, /Hero refresh: last run/);
  const drop = brief.priorities.find((item) => /Next drop/.test(item.title));
  assert.ok(drop, "next scheduled drop should be surfaced");
  assert.equal(drop.severity, "info");
});

test("rule brief reports failures, stale hero and unavailable storage", () => {
  const brief = buildRuleBrief(
    facts({
      storage: "unavailable",
      queue: {
        total: 2,
        scheduled: 1,
        published: 0,
        other: 1,
        overdue: 1,
        nextPublishAt: null,
        nextPublishAtIst: null,
      },
      health: {
        ...facts().health,
        dead: 1,
        pendingDecision: 0,
        pendingAudit: 0,
        pendingDead: 0,
      },
      pendingTitles: [],
      recentFailures: [
        {
          kind: "dead-link",
          status: "error",
          provider: "groq",
          trigger: "cron",
          finishedAt: "2026-12-21T04:00:00.000Z",
          error: "Groq 429",
        },
      ],
      hero: {
        lastRunAt: null,
        lastRunAtIst: null,
        hoursSinceLastRun: null,
        runs24h: 0,
        failed24h: 1,
      },
    }),
  );
  assert.equal(brief.priorities[0].title, "Writable storage unavailable");
  assert.ok(brief.priorities.some((item) => /dead link/.test(item.title)));
  assert.ok(brief.priorities.some((item) => /automation failure/.test(item.title)));
  assert.ok(brief.priorities.some((item) => /overdue/.test(item.title)));
  assert.ok(brief.priorities.some((item) => /Hero trailer refresh ka koi record nahi/.test(item.title)));
  assert.equal(brief.priorities.length <= 6, true);
});

test("rule brief says all clear when nothing needs attention", () => {
  const brief = buildRuleBrief(
    facts({
      queue: {
        total: 2,
        scheduled: 0,
        published: 2,
        other: 0,
        overdue: 0,
        nextPublishAt: null,
        nextPublishAtIst: null,
      },
      health: {
        ...facts().health,
        unverified: 0,
        hidden: 0,
        pendingDecision: 0,
        pendingAudit: 0,
        pendingDead: 0,
      },
      pendingTitles: [],
      hero: {
        lastRunAt: "2026-12-20T09:00:00.000Z",
        lastRunAtIst: "20 Dec 2026, 2:30 PM IST",
        hoursSinceLastRun: 20.5,
        runs24h: 2,
        failed24h: 0,
      },
    }),
  );
  assert.equal(brief.priorities.length, 1);
  assert.equal(brief.priorities[0].severity, "info");
  assert.match(brief.priorities[0].title, /Sab automations clear/);
  assert.match(brief.headline, /sab clear/);
});

test("prompt carries strict JSON instructions and the exact facts", () => {
  const sample = facts();
  const prompt = buildOpsDigestPrompt(sample);
  assert.match(prompt, /Return ONLY valid JSON/);
  assert.match(prompt, /Never invent counts/);
  assert.match(prompt, /pendingTitles is only a preview capped at 12 entries/);
  assert.match(prompt, /high\|medium\|low\|info/);
  assert.ok(prompt.includes('"pendingDecision": 18'));
  assert.ok(prompt.includes("Stree"));
});

test("parseOpsDigestBrief accepts fenced JSON and sanitizes bad fields", () => {
  const parsed = parseOpsDigestBrief(
    "```json\n" +
      JSON.stringify({
        headline: "  Aaj  18 decisions pending hain ",
        summary: "Queue ready hai.\nAdmin keep/hide choose kare.",
        priorities: [
          { title: "Pending decisions", detail: "18 titles wait kar rahe hain.", severity: "high" },
          { title: "Bad severity", detail: "Should become info.", severity: "urgent" },
          { title: "", detail: "dropped" },
          { title: "Missing detail" },
        ],
      }) +
      "\n```",
  );
  assert.ok(parsed);
  assert.equal(parsed.headline, "Aaj 18 decisions pending hain");
  assert.equal(parsed.summary, "Queue ready hai. Admin keep/hide choose kare.");
  assert.equal(parsed.priorities.length, 2);
  assert.equal(parsed.priorities[1].severity, "info");

  assert.equal(parseOpsDigestBrief("not json"), null);
  assert.equal(parseOpsDigestBrief(JSON.stringify({ headline: "x" })), null);
  assert.equal(
    parseOpsDigestBrief(JSON.stringify({ headline: "x", summary: "y", priorities: [] })),
    null,
  );
});

test("composeOpsDigest keeps critical rule priorities even when AI omits them", () => {
  const sample = facts();
  const digest = composeOpsDigest({
    facts: sample,
    ai: {
      headline: "AI headline",
      summary: "AI summary",
      priorities: [
        {
          title: "Queue timing",
          detail: "8 titles 8:00 AM IST par live honge.",
          severity: "info",
        },
      ],
    },
    meta: { id: "d1", trigger: "cron", provider: "groq", model: "openai/gpt-oss-120b" },
  });
  assert.equal(digest.source, "ai");
  assert.equal(digest.provider, "groq");
  assert.equal(digest.model, "openai/gpt-oss-120b");
  assert.equal(digest.headline, "AI headline");
  assert.ok(digest.priorities.some((item) => /Keep\/Hide/.test(item.title)));
  assert.ok(digest.priorities.some((item) => /Queue timing/.test(item.title)));

  // If the AI already covered the pending-decision item, it is not duplicated.
  const covered = composeOpsDigest({
    facts: sample,
    ai: {
      headline: "AI headline",
      summary: "AI summary",
      priorities: [
        {
          title: "18 pending Keep/Hide decisions",
          detail: "Admin ko health dashboard par Keep ya Hide choose karna hai.",
          severity: "high",
        },
        {
          title: "Queue timing",
          detail: "8 titles 8:00 AM IST par live honge.",
          severity: "info",
        },
      ],
    },
    meta: { id: "d2", trigger: "cron", provider: "groq" },
  });
  assert.equal(
    covered.priorities.filter((item) => /Keep\/Hide/.test(item.title)).length,
    1,
  );

  const fallback = composeOpsDigest({
    facts: sample,
    ai: null,
    meta: { id: "d3", trigger: "cron", provider: "rules", providerError: "Groq 429" },
  });
  assert.equal(fallback.source, "rules");
  assert.equal(fallback.provider, "rules");
  assert.equal(fallback.providerError, "Groq 429");
  assert.match(fallback.headline, /Keep\/Hide/);
});

test("normalizeOpsDigest rejects corrupt files and accepts a stored digest", () => {
  const digest = composeOpsDigest({
    facts: facts(),
    ai: null,
    meta: { id: "d4", trigger: "cron", provider: "rules" },
  });
  const normalized = normalizeOpsDigest(JSON.parse(JSON.stringify(digest)));
  assert.ok(normalized);
  assert.equal(normalized.id, "d4");
  assert.equal(normalized.priorities[0].severity, "high");

  assert.equal(normalizeOpsDigest(null), null);
  assert.equal(normalizeOpsDigest({}), null);
  assert.equal(
    normalizeOpsDigest({ id: "x", generatedAt: "now", headline: "h", summary: "s" }),
    null,
  );
});
