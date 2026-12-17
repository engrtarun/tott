import assert from "node:assert/strict";
import test from "node:test";
import {
  HOME_SECTION_IDS,
  QUALITY_BADGES,
  unifiedDiff,
  validateCodeChangePath,
  validateHealthAction,
  validateMoviePatch,
  validateNewContent,
  validateSettingsPatch,
} from "../lib/admin-assistant/proposal-rules.ts";
import {
  MAX_ATTACHMENT_BYTES,
  attachmentForStorage,
  validateAttachments,
  validateImageAttachment,
} from "../lib/admin-assistant/vision-rules.ts";
import {
  buildSummaryPrompt,
  heuristicSummary,
  mergeSummary,
  needsCompaction,
  splitForCompaction,
} from "../lib/admin-assistant/compact-rules.ts";
import {
  extractReadableHtml,
  validatePublicHttpUrl,
} from "../lib/admin-assistant/web.ts";
import { loadSkill, searchSkills, skillStats } from "../lib/admin-assistant/skills.ts";
import {
  isValidChatId,
  newChatId,
  redactForStorage,
} from "../lib/admin-assistant/chats.ts";
import {
  normalizeChatForSave,
  normalizeChatMessage,
  normalizeProjectName,
} from "../lib/admin-assistant/chat-payload.ts";
import {
  MAX_ASSISTANT_SOURCES,
  extractSourcesFromToolData,
  mergeAssistantSources,
  normalizeAssistantSources,
} from "../lib/admin-assistant/sources.ts";
import type { AssistantChatMessage } from "../lib/admin-assistant/types.ts";

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

test("validateMoviePatch accepts allowlisted fields and rejects everything else", () => {
  const patch = validateMoviePatch({
    title: "  Sholay  ",
    year: 1975,
    tags: ["Action", " Action ", "Drama"],
    qualityBadges: ["4k", "hdr"],
    trailerUrl: "https://youtu.be/abc",
    thumbnailType: "link",
  });
  assert.deepEqual(patch, {
    title: "Sholay",
    year: "1975",
    tags: ["Action", "Drama"],
    qualityBadges: ["4K", "HDR"],
    trailerUrl: "https://youtu.be/abc",
    thumbnailType: "link",
  });

  assert.throws(() => validateMoviePatch({}), /cannot be empty/i);
  assert.throws(() => validateMoviePatch({ _id: "x" }), /cannot be changed/i);
  assert.throws(() => validateMoviePatch({ qualityBadges: ["IMAX"] }), /Unknown badge/i);
  assert.throws(() => validateMoviePatch({ trailerUrl: "javascript:alert(1)" }), /http\(s\)/i);
  assert.throws(() => validateMoviePatch({ year: "nineteen" }), /4-digit year/i);
  assert.throws(() => validateMoviePatch({ tags: ["ok", 5] }), /only strings/i);
  assert.equal(QUALITY_BADGES.length, 6);
});

test("validateSettingsPatch resolves section order and never accepts API keys", () => {
  const patch = validateSettingsPatch({
    sectionOrder: ["latest", "christmas"],
    autoRefresh: false,
    activeProvider: "groq",
    promptTemplates: { clean: "keep title" },
  });
  assert.deepEqual(patch.sectionOrder, [
    "latest",
    "christmas",
    ...HOME_SECTION_IDS.filter((id) => id !== "latest" && id !== "christmas"),
  ]);
  assert.equal(new Set(patch.sectionOrder as string[]).size, HOME_SECTION_IDS.length);
  assert.equal(patch.autoRefresh, false);
  assert.equal(patch.activeProvider, "groq");
  assert.deepEqual(patch.promptTemplates, { clean: "keep title" });

  assert.throws(() => validateSettingsPatch({ apiKey: "sk-test" }), /API keys/i);
  assert.throws(() => validateSettingsPatch({ sectionOrder: ["nope"] }), /Unknown homepage section/i);
  assert.throws(() => validateSettingsPatch({ activeProvider: "qwen" }), /activeProvider/i);
  assert.throws(() => validateSettingsPatch({ promptTemplates: { weird: "x" } }), /Unknown prompt template/i);
  assert.throws(() => validateSettingsPatch({ autoRefresh: "yes" }), /boolean/i);
});

test("health/action/path validators are strict", () => {
  assert.equal(validateHealthAction("keep"), "keep");
  assert.equal(validateHealthAction("hide"), "hide");
  assert.equal(validateHealthAction("revert"), "revert");
  assert.throws(() => validateHealthAction("delete"), /must be/i);

  assert.equal(validateCodeChangePath("lib/dead-link.ts"), "lib/dead-link.ts");
  assert.equal(validateCodeChangePath("/app/page.tsx"), "app/page.tsx");
  assert.throws(() => validateCodeChangePath("lib/../.env"), /traversal/i);
  assert.throws(() => validateCodeChangePath("node_modules/x/index.js"), /Only source files/i);
  assert.throws(() => validateCodeChangePath("lib/secret-keys.ts"), /not editable/i);
  assert.throws(() => validateNewContent(5), /must be a string/i);
  assert.equal(validateNewContent("ok"), "ok");
});

test("unifiedDiff renders readable hunks with file headers", () => {
  const diff = unifiedDiff("line1\nline2\nline3", "line1\nchanged\nline3", "lib/x.ts");
  assert.ok(diff.startsWith("--- a/lib/x.ts"));
  assert.ok(diff.includes("+++ b/lib/x.ts"));
  assert.ok(diff.includes("-line2"));
  assert.ok(diff.includes("+changed"));
  assert.ok(diff.includes(" line1"));
  assert.equal(unifiedDiff("same", "same", "a.ts"), "(no changes)");
});

test("image attachment validation checks magic bytes, mime, size and count", () => {
  const attached = validateImageAttachment(
    {
      id: "att_1",
      name: "shot.png",
      dataUrl: `data:image/png;base64,${PNG_1X1}`,
      width: 1,
      height: 1,
    },
    0,
  );
  assert.equal(attached.mime, "image/png");
  assert.equal(attached.kind, "image");
  assert.equal(attached.bytes, 68);
  assert.equal(attached.sha256?.length, 64);
  assert.ok(attached.dataUrl.startsWith("data:image/png;base64,"));

  const stored = attachmentForStorage(attached);
  assert.equal("dataUrl" in stored, false);
  assert.equal(stored.name, "shot.png");

  assert.throws(
    () => validateImageAttachment({ dataUrl: "data:image/png;base64,PHN2Zz48L3N2Zz4=" }),
    /not a JPEG, PNG or WebP/i,
  );
  assert.throws(
    () => validateImageAttachment({ dataUrl: "data:image/svg+xml;base64,PHN2Zz4=" }),
    /SVG images/i,
  );
  assert.throws(
    () => validateImageAttachment({ dataUrl: `data:image/jpeg;base64,${PNG_1X1}` }),
    /does not match/i,
  );
  assert.throws(
    () => validateAttachments([1, 2, 3].map(() => ({ dataUrl: `data:image/png;base64,${PNG_1X1}` }))),
    /At most 2 images/i,
  );
  assert.equal(validateAttachments(undefined).length, 0);
  assert.ok(MAX_ATTACHMENT_BYTES === 3 * 1024 * 1024);
});

test("compaction rules split rolling history and keep a deterministic fallback", () => {
  const history: AssistantChatMessage[] = Array.from({ length: 15 }, (_, index) => ({
    id: `m${index}`,
    role: index % 2 === 0 ? "user" : "assistant",
    text: `turn ${index} ${"word ".repeat(12)}`,
    at: new Date(2026, 0, 1, 0, index).toISOString(),
  }));
  const split = splitForCompaction(history, 6, 0);
  assert.equal(split.older.length, 9);
  assert.equal(split.recent.length, 6);
  assert.equal(split.coveredCount, 9);

  const again = splitForCompaction(history, 6, 9);
  assert.equal(again.older.length, 0);
  assert.equal(again.recent.length, 6);
  assert.equal(again.coveredCount, 9);

  const fallback = heuristicSummary(split.older, 400);
  assert.ok(fallback.includes("Admin:"));
  assert.ok(fallback.includes("Assistant:"));
  assert.ok(fallback.length <= 460);
  assert.equal(mergeSummary("prev", "next"), "prev\nnext");

  const prompt = buildSummaryPrompt("old summary", split.older);
  assert.equal(prompt[0].role, "system");
  assert.ok(prompt[1].content.includes("old summary"));
  assert.ok(prompt[1].content.includes("ADMIN:"));

  assert.equal(needsCompaction({ messages: history.slice(0, 4), summaryCoveredCount: 0 }), false);
  assert.equal(
    needsCompaction({ messages: history, summaryCoveredCount: 0, compactAtTokens: 1 }),
    true,
  );
});

test("public URL guard blocks localhost, private ranges, credentials and odd ports", () => {
  const allowed = validatePublicHttpUrl("https://example.com/docs?x=1");
  assert.equal(allowed.hostname, "example.com");

  for (const bad of [
    "http://localhost:3000/admin",
    "http://127.0.0.1/",
    "http://10.0.0.5/",
    "http://192.168.1.10/",
    "http://169.254.169.254/latest/meta-data",
    "http://172.16.5.4/",
    "http://metadata.google.internal/",
    "http://[::1]/",
    "https://user:pass@example.com/",
    "https://example.com:8443/",
    "ftp://example.com/file",
    "not a url",
  ]) {
    assert.throws(() => validatePublicHttpUrl(bad), Error, bad);
  }
});

test("extractReadableHtml strips scripts/styles and returns page text", () => {
  const html = `<html><head><title>Hello &amp; Welcome</title><style>.x{color:red}</style></head>
    <body><script>alert("x")</script><h1>Heading</h1><p>First &lt;b&gt;line&lt;/b&gt;.</p>
    <div>Second&nbsp;line</div></body></html>`;
  const extracted = extractReadableHtml(html);
  assert.equal(extracted.title, "Hello & Welcome");
  assert.ok(extracted.text.includes("Heading"));
  assert.ok(extracted.text.includes("First <b>line</b>."));
  assert.ok(extracted.text.includes("Second line"));
  assert.equal(extracted.text.includes("alert"), false);
  assert.equal(extracted.text.includes("color:red"), false);
});

test("skill vault search, load and stats work from the bundled manifest", () => {
  const stats = skillStats();
  assert.ok(stats.total >= 200, `expected bundled skills, got ${stats.total}`);
  assert.ok(stats.categories >= 3);

  const results = searchSkills({ query: "poster" });
  assert.ok(results.length > 0);
  assert.ok(results.some((skill) => skill.description.toLowerCase().includes("poster") || skill.name.includes("poster")));

  const first = results[0];
  const loaded = loadSkill(first.name);
  assert.ok(loaded);
  assert.equal(loaded!.name, first.name);
  assert.ok(loaded!.instructions.length > 20);
  assert.equal(loadSkill("definitely-not-a-real-skill-xyz"), null);
});

test("chat storage redaction strips keys, env values, mongo URIs and image blobs", () => {
  const id = newChatId();
  assert.ok(isValidChatId(id));
  assert.equal(isValidChatId("../evil"), false);
  assert.equal(isValidChatId("chat_short"), false);

  const cleaned = redactForStorage(
    "key gsk_abcdefghijklmnopqrstu and Bearer abcdefghijklmnop1234 mongodb+srv://user:pass@cluster.example/db ADMIN_PASSWORD=hunter2hunter2 " +
      `data:image/png;base64,${"A".repeat(400)}`,
  );
  assert.equal(cleaned.includes("gsk_abcdefghijklmnopqrstu"), false);
  assert.equal(cleaned.includes("hunter2hunter2"), false);
  assert.equal(cleaned.includes("user:pass@cluster"), false);
  assert.equal(cleaned.includes("A".repeat(400)), false);
  assert.ok(cleaned.includes("[redacted]"));
});

test("chat payload normalizer strips image data and bulky code bodies before GitHub save", () => {
  const message = normalizeChatMessage({
    id: "msg_1",
    role: "user",
    text: "screenshot dekho",
    at: "2026-12-17T10:00:00.000Z",
    attachments: [
      {
        id: "att_1",
        kind: "image",
        name: "shot.png",
        mime: "image/png",
        width: 10,
        height: 20,
        bytes: 68,
        dataUrl: `data:image/png;base64,${PNG_1X1}`,
        description: "A screenshot",
      },
    ],
    traces: [{ id: "t1", tool: "read_file", argsSummary: "lib/x.ts", status: "ok", ms: 4, resultSummary: "ok" }],
    proposals: [
      {
        id: "prop_1",
        chatId: "chat_test_abc123",
        tool: "code_change",
        args: { path: "lib/x.ts", newContent: "X".repeat(50_000), reason: "fix" },
        title: "Code change · lib/x.ts",
        summary: "Replace lib/x.ts",
        risk: "medium",
        status: "pending",
        createdAt: "2026-12-17T10:00:00.000Z",
        updatedAt: "2026-12-17T10:00:00.000Z",
        expiresAt: "2026-12-17T10:30:00.000Z",
        preview: { kind: "diff", data: { path: "lib/x.ts", diff: "D".repeat(30_000), source: "snapshot" } },
      },
    ],
  });
  assert.ok(message);
  assert.equal(message!.attachments?.length, 1);
  assert.equal("dataUrl" in (message!.attachments![0] as object), false);
  assert.equal(message!.attachments![0].description, "A screenshot");
  assert.equal("newContent" in (message!.proposals![0].args as object), false);
  const diff = (message!.proposals![0].preview?.data as { diff: string }).diff;
  assert.equal(diff.length, 16_000);

  const chat = normalizeChatForSave({
    id: "chat_test_abc123",
    title: "Poster fix",
    createdAt: "2026-12-17T09:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
    pinned: true,
    summary: "older turns",
    summaryCoveredCount: 1,
    messages: [message],
  });
  assert.ok(chat);
  assert.equal(chat!.id, "chat_test_abc123");
  assert.equal(chat!.pinned, true);
  assert.equal(chat!.summaryCoveredCount, 1);
  assert.equal(chat!.messages.length, 1);
  assert.equal(normalizeChatForSave({ id: "../bad", messages: [] }), null);
  assert.equal(normalizeChatMessage({ role: "tool", text: "x" }), null);
});

test("assistant sources normalize safe http URLs, dedupe, clean markup and dates", () => {
  const sources = normalizeAssistantSources([
    {
      title: "  <b>Hello</b>   world ",
      url: "https://www.Example.com/path?q=1#frag",
      snippet: "A <i>snippet</i>",
      source: "Brave Search",
      date: "2026-12-17T10:00:00.000Z",
      kind: "search",
    },
    {
      title: "Duplicate",
      url: "https://www.example.com/path?q=1#other",
    },
    { title: "Script", url: "javascript:alert(1)" },
    { title: "FTP", url: "ftp://example.com/file" },
    { title: "Broken", url: "not a url" },
    {
      title: "",
      url: "https://sub.example.org/a",
      date: "not-a-date",
    },
  ]);
  assert.equal(sources.length, 2);
  assert.deepEqual(sources[0], {
    title: "Hello world",
    url: "https://www.example.com/path?q=1",
    domain: "example.com",
    snippet: "A snippet",
    source: "Brave Search",
    date: "2026-12-17T10:00:00.000Z",
    kind: "search",
  });
  assert.equal(sources[1].url, "https://sub.example.org/a");
  assert.equal(sources[1].domain, "sub.example.org");
  assert.equal(sources[1].title, "sub.example.org");
  assert.equal("date" in sources[1], false);
  assert.equal("kind" in sources[1], false);

  const many: Array<Record<string, string>> = Array.from({ length: 25 }, (_, index) => ({
    title: `Page ${index}`,
    url: `https://example.com/${index}`,
  }));
  assert.equal(normalizeAssistantSources(many, 2).length, 2);
  assert.equal(normalizeAssistantSources(many).length, MAX_ASSISTANT_SOURCES);
  assert.deepEqual(normalizeAssistantSources("nope"), []);
});

test("web_search and fetch_page tool data become assistant sources", () => {
  const search = extractSourcesFromToolData("web_search", {
    provider: "Brave Search",
    query: "tott",
    results: [
      {
        title: "Result A",
        url: "https://a.example/page",
        snippet: "Snip A",
        date: "2026-12-16T10:00:00.000Z",
      },
      {
        title: "Result B",
        url: "https://b.example/",
        publishedDate: "2026-12-15",
      },
      { title: "Blocked", url: "data:text/html,hello" },
    ],
  });
  assert.equal(search.length, 2);
  assert.equal(search[0].kind, "search");
  assert.equal(search[0].source, "Brave Search");
  assert.equal(search[0].date, "2026-12-16T10:00:00.000Z");
  assert.equal(search[1].date, "2026-12-15T00:00:00.000Z");
  assert.equal(search[1].domain, "b.example");

  const page = extractSourcesFromToolData("fetch_page", {
    url: "http://final.example/start",
    finalUrl: "https://Final.Example/article#section",
    title: "<b>Final</b> Title",
    text: "<p>Body text</p>",
  });
  assert.equal(page.length, 1);
  assert.equal(page[0].url, "https://final.example/article");
  assert.equal(page[0].domain, "final.example");
  assert.equal(page[0].title, "Final Title");
  assert.equal(page[0].snippet, "Body text");
  assert.equal(page[0].kind, "page");
  assert.equal(page[0].source, "fetch_page");

  assert.deepEqual(extractSourcesFromToolData("fetch_page", { url: "ftp://x" }), []);
  assert.deepEqual(extractSourcesFromToolData("read_file", { results: [] }), []);
  assert.deepEqual(extractSourcesFromToolData("web_search", null), []);
});

test("mergeAssistantSources preserves order, dedupes URLs and enforces a cap", () => {
  const first = normalizeAssistantSources([
    { title: "One", url: "https://one.example/a" },
    { title: "Two", url: "https://two.example/b" },
  ]);
  const incoming = normalizeAssistantSources([
    { title: "Two again", url: "https://two.example/b" },
    { title: "Three", url: "https://three.example/c" },
  ]);
  const merged = mergeAssistantSources(first, incoming);
  assert.deepEqual(
    merged.map((source) => source.title),
    ["One", "Two", "Three"],
  );
  assert.equal(mergeAssistantSources(first, incoming, 2).length, 2);
  assert.deepEqual(mergeAssistantSources([], incoming, 1).map((source) => source.title), ["Two again"]);
});

test("chat payloads keep normalized sources and project names", () => {
  const message = normalizeChatMessage({
    id: "msg_src_1",
    role: "assistant",
    text: "Answer with citation [1].",
    at: "2026-12-17T10:00:00.000Z",
    sources: [
      {
        title: "Good source",
        url: "https://www.example.com/read#top",
        snippet: "Useful snippet",
        source: "Brave",
        date: "2026-12-16T00:00:00.000Z",
        kind: "search",
      },
      { title: "Bad source", url: "javascript:alert(1)" },
    ],
  });
  assert.ok(message);
  assert.equal(message!.sources?.length, 1);
  assert.deepEqual(message!.sources?.[0], {
    title: "Good source",
    url: "https://www.example.com/read",
    domain: "example.com",
    snippet: "Useful snippet",
    source: "Brave",
    date: "2026-12-16T00:00:00.000Z",
    kind: "search",
  });

  const saved = normalizeChatForSave({
    id: "chat_test_abc123",
    title: "Research",
    project: "  ToTT \t Site  ",
    createdAt: "2026-12-17T09:00:00.000Z",
    updatedAt: "2026-12-17T10:00:00.000Z",
    messages: [message],
  });
  assert.ok(saved);
  assert.equal(saved!.project, "ToTT Site");
  assert.equal(saved!.messages[0].sources?.length, 1);

  assert.equal(normalizeProjectName("  "), undefined);
  assert.equal(normalizeProjectName("A".repeat(80))?.length, 40);
  assert.equal("project" in normalizeChatForSave({ id: "chat_test_abc123", messages: [] })!, false);
});
