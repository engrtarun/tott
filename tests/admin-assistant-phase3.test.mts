import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTimeContext,
  detectUserLanguage,
  formatIstDateTime,
  istDateOf,
  languageInstruction,
  resolveIstDay,
  shiftIstDate,
} from "../lib/admin-assistant/language.ts";
import {
  CHAT_PROVIDER_ORDER,
  PROVIDER_BUDGETS,
  budgetForProvider,
  isChatProviderId,
  providerBudgetSummaries,
  resolveBudgetProvider,
} from "../lib/admin-assistant/budgets.ts";
import { buildUpcomingDigest } from "../lib/admin-assistant/upcoming-digest.ts";
import { buildTimelineItems } from "../lib/admin-assistant/timeline.ts";
import { normalizeToolCalls } from "../lib/admin-assistant/protocol.ts";
import {
  buildTurnPrompt,
  fitRequestMessages,
  formatObservation,
} from "../lib/admin-assistant/context.ts";
import { buildSystemPrompt } from "../lib/admin-assistant/knowledge.ts";
import type { AssistantChatMessage } from "../lib/admin-assistant/types.ts";

// 2026-12-17 15:30 IST (Thursday).
const FIXED_NOW = new Date("2026-12-17T10:00:00.000Z");

test("detectUserLanguage mirrors Hinglish, Hindi and English prompts", () => {
  assert.equal(detectUserLanguage("kal ka schedule batao, kaunsi movies aayengi?"), "hinglish");
  assert.equal(detectUserLanguage("Next on ToTT kal kya hai?"), "hinglish");
  assert.equal(detectUserLanguage("कल का शेड्यूल बताओ"), "hindi");
  assert.equal(detectUserLanguage("Show the health status of movies"), "english");
  assert.match(languageInstruction("hinglish"), /Reply in natural Hinglish/);
  assert.match(languageInstruction("hindi"), /Reply in Hindi/);
  assert.match(languageInstruction("english"), /Reply in concise English/);
});

test("IST date helpers resolve calendar days on the IST clock", () => {
  assert.equal(istDateOf(FIXED_NOW), "2026-12-17");
  assert.equal(shiftIstDate(FIXED_NOW, 1), "2026-12-18");
  assert.equal(formatIstDateTime("2026-12-18T02:30:00.000Z"), "Fri, 18 Dec 2026, 8:00 am IST");
  // 19:00 UTC on Dec 17 is already 00:30 IST on Dec 18.
  assert.equal(istDateOf("2026-12-17T19:00:00.000Z"), "2026-12-18");
  assert.match(buildTimeContext(FIXED_NOW), /tomorrow = 2026-12-18/);
});

test("resolveIstDay maps aaj/kal/parso and ISO dates to IST windows", () => {
  const today = resolveIstDay("aaj", FIXED_NOW);
  assert.equal(today.window?.label, "today");
  assert.equal(today.window?.dateIst, "2026-12-17");
  assert.equal(new Date(today.window!.startMs).toISOString(), "2026-12-16T18:30:00.000Z");

  const tomorrow = resolveIstDay("kal", FIXED_NOW);
  assert.equal(tomorrow.window?.dateIst, "2026-12-18");
  assert.equal(new Date(tomorrow.window!.startMs).toISOString(), "2026-12-17T18:30:00.000Z");
  assert.equal(new Date(tomorrow.window!.endMs).toISOString(), "2026-12-18T18:30:00.000Z");

  assert.equal(resolveIstDay("parso", FIXED_NOW).window?.dateIst, "2026-12-19");
  assert.equal(resolveIstDay("tomorrow", FIXED_NOW).window?.dateIst, "2026-12-18");
  assert.equal(resolveIstDay("2026-12-20", FIXED_NOW).window?.dateIst, "2026-12-20");
  assert.equal(resolveIstDay("all", FIXED_NOW).window, null);
  assert.match(resolveIstDay("2026-02-31", FIXED_NOW).error ?? "", /Invalid day/);
});

const QUEUE = [
  {
    id: "u1",
    title: "Interstellar",
    year: "2014",
    status: "scheduled",
    publishAt: "2026-12-18T02:30:00.000Z",
    quality: "1080p",
  },
  {
    id: "u2",
    title: "Inception",
    year: "2010",
    status: "scheduled",
    publishAt: "2026-12-18T02:30:00.000Z",
  },
  {
    id: "u3",
    title: "Kantara",
    year: "2022",
    status: "published",
    publishAt: "2026-12-17T02:30:00.000Z",
    publishedAt: "2026-12-17T02:35:00.000Z",
    publishedMovieId: "mv_kantara",
  },
  {
    id: "u4",
    title: "Jannat",
    year: "2008",
    status: "scheduled",
    publishAt: "2026-12-19T02:30:00.000Z",
  },
];

test("buildUpcomingDigest answers 'kal' from the live queue, not releaseDate", () => {
  const kal = buildUpcomingDigest(QUEUE, { day: "kal", now: FIXED_NOW });
  assert.equal(kal.window?.dateIst, "2026-12-18");
  assert.deepEqual(
    kal.items.map((item) => item.title),
    ["Inception", "Interstellar"],
  );
  assert.equal(kal.scheduledCount, 2);
  assert.equal(kal.publishedCount, 0);
  assert.equal(kal.nextPublishAtIst, "Fri, 18 Dec 2026, 8:00 am IST");
  assert.match(
    kal.summary,
    /2 scheduled \+ 0 published for tomorrow \(2026-12-18 IST\): Inception, Interstellar/,
  );

  const aaj = buildUpcomingDigest(QUEUE, { day: "aaj", now: FIXED_NOW });
  assert.deepEqual(
    aaj.items.map((item) => item.title),
    ["Kantara"],
  );
  assert.equal(aaj.publishedCount, 1);
  assert.equal(aaj.items[0].status, "published");
  assert.equal(aaj.items[0].publishedAtIst, "Thu, 17 Dec 2026, 8:05 am IST");

  const all = buildUpcomingDigest(QUEUE, { day: "all", now: FIXED_NOW });
  assert.equal(all.items.length, 4);
  assert.equal(all.scheduledCount, 3);
  assert.throws(
    () => buildUpcomingDigest(QUEUE, { day: "not-a-day", now: FIXED_NOW }),
    /Invalid day/,
  );
});

test("provider budgets keep Groq small and let OpenRouter/Qwen/Gemini use 1M windows", () => {
  assert.deepEqual(CHAT_PROVIDER_ORDER, ["groq", "openrouter", "qwen", "gemini"]);
  assert.equal(PROVIDER_BUDGETS.groq.contextWindowTokens, 8_000);
  assert.equal(PROVIDER_BUDGETS.groq.compactAtTokens, 3_500);
  for (const id of ["openrouter", "qwen", "gemini"] as const) {
    assert.equal(PROVIDER_BUDGETS[id].contextWindowTokens, 1_000_000);
    assert.equal(PROVIDER_BUDGETS[id].compactAtTokens, 800_000);
  }
  assert.equal(
    resolveBudgetProvider("auto", { groq: false, openrouter: true, qwen: false, gemini: true }),
    "openrouter",
  );
  assert.equal(
    resolveBudgetProvider("auto", { groq: false, openrouter: false, qwen: false, gemini: true }),
    "gemini",
  );
  assert.equal(
    resolveBudgetProvider("auto", { groq: false, openrouter: false, qwen: false, gemini: false }),
    "groq",
  );
  assert.equal(
    resolveBudgetProvider("gemini", { groq: true, openrouter: false, qwen: false, gemini: false }),
    "gemini",
  );
  assert.equal(budgetForProvider("qwen").maxObservationChars, 24_000);
  assert.equal(providerBudgetSummaries().gemini.contextWindowTokens, 1_000_000);
  assert.equal(isChatProviderId("gemini"), true);
  assert.equal(isChatProviderId("auto"), false);
});

test("large-context budgets keep more history and tool output than Groq", () => {
  const history: AssistantChatMessage[] = Array.from({ length: 20 }, (_, index) => ({
    id: `m${index}`,
    role: index % 2 === 0 ? "user" : "assistant",
    text: `turn ${index} ${"x".repeat(600)}`,
    at: "2026-12-17T10:00:00.000Z",
  }));
  const groq = buildTurnPrompt({
    system: "sys",
    history,
    userMessage: "latest",
    budget: PROVIDER_BUDGETS.groq,
  });
  const gemini = buildTurnPrompt({
    system: "sys",
    history,
    userMessage: "latest",
    budget: PROVIDER_BUDGETS.gemini,
  });
  assert.ok(gemini.historyMessages > groq.historyMessages);
  assert.ok(groq.historyMessages <= 12);

  type ChatMsg = Parameters<typeof fitRequestMessages>[0][number];
  const toolMessage = (content: string) =>
    ({ role: "tool", content, tool_call_id: "call_1" }) as unknown as ChatMsg;
  const groqFit = fitRequestMessages([toolMessage("y".repeat(30_000))], PROVIDER_BUDGETS.groq);
  const geminiFit = fitRequestMessages([toolMessage("y".repeat(30_000))], PROVIDER_BUDGETS.gemini);
  assert.ok(groqFit[0].content.length < geminiFit[0].content.length);

  const big = { blob: "z".repeat(10_000) };
  const groqObs = formatObservation("list_upcoming", big, PROVIDER_BUDGETS.groq.maxObservationChars);
  const geminiObs = formatObservation(
    "list_upcoming",
    big,
    PROVIDER_BUDGETS.gemini.maxObservationChars,
  );
  assert.ok(groqObs.includes("observation truncated"));
  assert.ok(!geminiObs.includes("observation truncated"));
});

test("buildTimelineItems indexes only admin prompts with previews and attachment markers", () => {
  const long = "word ".repeat(40).trim();
  const items = buildTimelineItems([
    { id: "m1", role: "user", text: "  Kal   ka schedule batao ", at: "2026-12-17T10:00:00Z" },
    { id: "m2", role: "assistant", text: "ignored", at: "2026-12-17T10:00:05Z" },
    {
      id: "m3",
      role: "user",
      text: "",
      at: "2026-12-17T10:01:00Z",
      attachments: [{ id: "a", kind: "image", name: "shot.png", mime: "image/png" }],
    },
    { id: "m4", role: "user", text: long, at: "2026-12-17T10:02:00Z" },
  ]);
  assert.deepEqual(
    items.map((item) => item.id),
    ["m1", "m3", "m4"],
  );
  assert.deepEqual(
    items.map((item) => item.index),
    [0, 1, 2],
  );
  assert.equal(items[0].fullText, "Kal ka schedule batao");
  assert.equal(items[1].preview, "[1 image]");
  assert.equal(items[1].fullText, "[1 image]");
  assert.ok(items[2].preview.endsWith("…"));
  assert.ok(items[2].preview.length <= 78);
});

test("Gemini thought signatures survive tool-call normalization and compaction", () => {
  const [call] = normalizeToolCalls([
    {
      id: "call_1",
      type: "function",
      function: { name: "list_upcoming", arguments: '{"day":"kal"}' },
      extra_content: { google: { thought_signature: "sig_abc123" } },
    },
  ]);
  assert.equal(call.function.name, "list_upcoming");
  assert.deepEqual(call.extra_content, { google: { thought_signature: "sig_abc123" } });

  // Plain providers do not gain an extra_content key.
  const [plain] = normalizeToolCalls([
    { id: "call_2", type: "function", function: { name: "get_health", arguments: "{}" } },
  ]);
  assert.equal("extra_content" in plain, false);

  // Compaction keeps assistant tool_calls intact (signature must be echoed back).
  const compacted = fitRequestMessages(
    [
      { role: "user", content: "Next on ToTT ka kal ka schedule batao" },
      {
        role: "assistant",
        content: "",
        tool_calls: [call],
      },
      { role: "tool", tool_call_id: "call_1", name: "list_upcoming", content: "x".repeat(40_000) },
    ],
    { toolContextChars: 2_000, toolMessageChars: 2_000 },
  );
  assert.deepEqual(compacted[1].tool_calls?.[0].extra_content, {
    google: { thought_signature: "sig_abc123" },
  });
  assert.ok(compacted[2].content.length < 40_000);
});

test("system prompt carries IST time, language mirror and the list_upcoming rule", () => {
  const prompt = buildSystemPrompt({
    toolManifest: "list_upcoming",
    now: FIXED_NOW,
    userLanguage: "hinglish",
  });
  assert.match(prompt, /Current time: Thu, 17 Dec 2026, 3:30 pm IST/);
  assert.match(prompt, /Detected admin language: HINGLISH/);
  assert.match(prompt, /list_upcoming/);
  assert.match(prompt, /tomorrow = 2026-12-18/);
});
