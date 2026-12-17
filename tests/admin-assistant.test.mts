import assert from "node:assert/strict";
import test from "node:test";
import {
  deriveTitle,
  errorClassFor,
  extractJsonObject,
  parseAssistantReply,
  redactSecrets,
} from "../lib/admin-assistant/protocol.ts";
import {
  buildTurnPrompt,
  estimateTokens,
  fitRequestMessages,
  formatObservation,
  formatToolError,
  selectHistory,
} from "../lib/admin-assistant/context.ts";
import {
  buildSystemPrompt,
  getProjectMapSection,
  PROJECT_MAP_INDEX,
  PROJECT_MAP_SECTION_KEYS,
} from "../lib/admin-assistant/knowledge.ts";
import {
  MAX_ACTIONS_PER_ROUND,
  MAX_MESSAGE_CHARS,
  MAX_OBSERVATION_CHARS,
  MAX_TOOL_ROUNDS,
  type AssistantChatMessage,
} from "../lib/admin-assistant/types.ts";

test("parseAssistantReply reads the JSON protocol with actions and title", () => {
  const raw = '{"reply":"Checking the file.","actions":[{"tool":"read_file","args":{"path":"lib/dead-link.ts"}}],"title":"Dead link logic"}';
  const parsed = parseAssistantReply(raw);
  assert.equal(parsed.reply, "Checking the file.");
  assert.equal(parsed.title, "Dead link logic");
  assert.deepEqual(parsed.actions, [{ tool: "read_file", args: { path: "lib/dead-link.ts" } }]);
});

test("parseAssistantReply unwraps fenced JSON and surrounding prose", () => {
  const raw = [
    "Sure, here is the call:",
    "```json",
    '{"reply":"","actions":[{"tool":"get_health","args":{"status":"dead"}}]}',
    "```",
    "Done.",
  ].join("\n");
  const parsed = parseAssistantReply(raw);
  assert.equal(parsed.actions.length, 1);
  assert.equal(parsed.actions[0].tool, "get_health");
  assert.deepEqual(parsed.actions[0].args, { status: "dead" });
});

test("parseAssistantReply falls back to prose when JSON is missing or broken", () => {
  const prose = "Dead links are tracked in lib/movie-health.ts.";
  assert.deepEqual(parseAssistantReply(prose), { reply: prose, actions: [] });
  assert.deepEqual(parseAssistantReply('{"reply": "unterminated'), {
    reply: '{"reply": "unterminated',
    actions: [],
  });
  assert.deepEqual(parseAssistantReply("   "), { reply: "", actions: [] });
});

test("parseAssistantReply drops unusable actions and keeps valid ones", () => {
  const raw = JSON.stringify({
    reply: "ok",
    actions: [
      { tool: "list_movies", args: { limit: 5 } },
      { tool: "", args: {} },
      { tool: "read_file", args: ["not", "an", "object"] },
      null,
      { tool: "get_settings" },
    ],
  });
  const parsed = parseAssistantReply(raw);
  assert.equal(parsed.actions.length, 3);
  assert.deepEqual(parsed.actions[0], { tool: "list_movies", args: { limit: 5 } });
  assert.deepEqual(parsed.actions[1], { tool: "read_file", args: {} });
  assert.deepEqual(parsed.actions[2], { tool: "get_settings", args: {} });
});

test("extractJsonObject handles braces inside strings", () => {
  const text = 'prefix {"reply":"use {braces} carefully","actions":[]} suffix';
  assert.equal(extractJsonObject(text), '{"reply":"use {braces} carefully","actions":[]}');
  assert.equal(extractJsonObject("no json here"), null);
});

test("deriveTitle normalizes whitespace and truncates long input", () => {
  assert.equal(deriveTitle("  hello   world  "), "hello world");
  assert.equal(deriveTitle(""), "New chat");
  const long = deriveTitle("a".repeat(120));
  assert.equal(long.length, 46);
  assert.ok(long.endsWith("…"));
});

test("errorClassFor maps HTTP statuses to stable classes", () => {
  assert.equal(errorClassFor(401, "bad key"), "auth");
  assert.equal(errorClassFor(429, "slow down"), "rate_limit");
  assert.equal(errorClassFor(404, "gone"), "unavailable");
  assert.equal(errorClassFor(503, "overloaded"), "upstream");
  assert.equal(errorClassFor(0, "fetch failed"), "network");
  assert.equal(errorClassFor(0, "The operation was aborted"), "timeout");
  assert.equal(errorClassFor(400, "bad request"), "error");
});

test("redactSecrets hides key-shaped strings", () => {
  const cleaned = redactSecrets("failed with gsk_abcdefghijklmnop and Bearer abcdefghijklmnop");
  assert.equal(cleaned.includes("gsk_abcdefghijklmnop"), false);
  assert.equal(cleaned.includes("abcdefghijklmnop"), false);
  assert.ok(cleaned.includes("[redacted]"));
});

test("estimateTokens scales with text length", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("abcdefghij"), 3);
  assert.ok(estimateTokens("a".repeat(360)) === 100);
});

test("selectHistory keeps the recent window and enforces the char budget", () => {
  const history: AssistantChatMessage[] = Array.from({ length: 20 }, (_, index) => ({
    id: `m${index}`,
    role: index % 2 === 0 ? "user" : "assistant",
    text: `message ${index} ${"x".repeat(40)}`,
    at: new Date(2026, 0, 1, 0, index).toISOString(),
  }));

  const selected = selectHistory(history, 6);
  assert.equal(selected.messages.length, 6);
  assert.equal(selected.dropped, 14);
  assert.ok(selected.messages[5].content.startsWith("message 19"));

  const tight = selectHistory(history, 12, 120);
  assert.ok(tight.messages.length < 12);
  assert.ok(tight.messages.every((message) => message.content.length <= 4000));
});

test("formatObservation caps large payloads and marks them untrusted", () => {
  const big = formatObservation("read_file", { content: "y".repeat(MAX_OBSERVATION_CHARS * 2) });
  assert.ok(big.startsWith("OBSERVATION (tool: read_file; untrusted data"));
  assert.ok(big.includes("observation truncated"));
  assert.ok(big.length < MAX_OBSERVATION_CHARS + 300);

  const failure = formatToolError("read_file", "File not found");
  assert.ok(failure.includes("failed"));
  assert.ok(failure.includes("File not found"));
});

test("buildTurnPrompt assembles system, history, observations and user message", () => {
  const history: AssistantChatMessage[] = [
    { id: "1", role: "user", text: "hi", at: "2026-01-01T00:00:00.000Z" },
    { id: "2", role: "assistant", text: "hello", at: "2026-01-01T00:00:01.000Z" },
  ];
  const prompt = buildTurnPrompt({
    system: "SYSTEM RULES",
    history,
    userMessage: "current question",
    extraObservations: ["OBSERVATION x"],
  });
  assert.equal(prompt.messages[0].role, "system");
  assert.equal(prompt.messages.at(-1)?.content, "current question");
  assert.equal(prompt.messages.at(-2)?.content, "OBSERVATION x");
  assert.equal(prompt.historyMessages, 2);
  assert.ok(prompt.estimatedTokens > 0);
  assert.ok(prompt.systemChars === "SYSTEM RULES".length);
});

test("project map covers every documented section", () => {
  for (const key of PROJECT_MAP_SECTION_KEYS) {
    const section = getProjectMapSection(key);
    assert.ok(section.length > 40, `section ${key} should be populated`);
  }
  assert.equal(getProjectMapSection("unknown-section"), PROJECT_MAP_INDEX);
  assert.ok(PROJECT_MAP_INDEX.includes("lib/admin-auth.ts"));
  assert.ok(PROJECT_MAP_INDEX.includes("tott_movies"));
  assert.ok(PROJECT_MAP_INDEX.includes("npm run assistant:index"));
});

test("system prompt embeds the tool manifest, protocol and hard rules", () => {
  const prompt = buildSystemPrompt({
    toolManifest: "- project_map\n  curated map",
    now: new Date("2026-12-16T10:00:00.000Z"),
  });
  assert.ok(prompt.includes("2026-12-16"));
  assert.ok(prompt.includes("approval"));
  assert.ok(prompt.includes("action"));
  assert.ok(prompt.includes("- project_map"));
  assert.ok(prompt.includes("project_map"));
  assert.ok(!prompt.includes("## Stack"));
  assert.ok(prompt.length < 4000);
});

test("fitRequestMessages clamps accumulated tool observations without dropping messages", () => {
  const messages = [
    { role: "system" as const, content: "SYS" },
    { role: "user" as const, content: "question" },
    {
      role: "assistant" as const,
      content: "",
      tool_calls: [
        { id: "c1", type: "function" as const, function: { name: "read_file", arguments: '{"path":"a.ts"}' } },
        { id: "c2", type: "function" as const, function: { name: "read_file", arguments: '{"path":"b.ts"}' } },
      ],
    },
    { role: "tool" as const, tool_call_id: "c1", name: "read_file", content: "A".repeat(5000) },
    { role: "tool" as const, tool_call_id: "c2", name: "read_file", content: "B".repeat(5000) },
  ];
  const fitted = fitRequestMessages(messages);
  assert.equal(fitted.length, messages.length);
  assert.equal(fitted[2].tool_calls?.length, 2);
  const toolContents = fitted.filter((message) => message.role === "tool").map((message) => message.content);
  assert.equal(toolContents.length, 2);
  for (const content of toolContents) {
    assert.ok(content.includes("truncated"));
    assert.ok(content.length < 2700);
  }
});

test("phase 1 limits are sane", () => {
  assert.equal(MAX_TOOL_ROUNDS, 4);
  assert.equal(MAX_ACTIONS_PER_ROUND, 6);
  assert.equal(MAX_MESSAGE_CHARS, 4000);
});
