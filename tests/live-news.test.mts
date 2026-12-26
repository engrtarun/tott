import assert from "node:assert/strict";
import test from "node:test";
import { LIVE_CHANNELS } from "../lib/live-channels.ts";
import { LIVE_SEED } from "../lib/live-seed.ts";
import {
  getCachedLiveState,
  getLiveFeed,
  parseJsonAssignment,
  parseLivePlayerResponse,
  refreshLiveFeedBatch,
  resolveLiveChannel,
  setActiveCatalog,
} from "../lib/live-resolver.ts";
import { isHindiNewsTitle } from "../lib/live-discovery.ts";

test("Hindi live catalog has 200 distinct Hindi news channels across regions", () => {
  assert.equal(LIVE_CHANNELS.length, 200);
  assert.equal(new Set(LIVE_CHANNELS.map((c) => c.id)).size, 200);
  assert.equal(new Set(LIVE_CHANNELS.map((c) => c.channelId)).size, 200);
  assert.equal(new Set(LIVE_CHANNELS.map((c) => c.handle)).size, 200);
  for (const channel of LIVE_CHANNELS) {
    assert.match(channel.channelId, /^UC[A-Za-z0-9_-]{22}$/);
    assert.match(channel.handle, /^@/);
    assert.match(channel.id, /^[a-z0-9-]+$/);
    assert.ok(channel.name.trim().length > 0);
    assert.ok(channel.accent.startsWith("#"));
    assert.match(
      channel.logo ?? "",
      /^https:\/\/yt3\.(googleusercontent|ggpht)\.com\/[^=\s]+=s240-c-k-c0x00ffffff-no-rj$/,
      `${channel.id} should hotlink a 240px YouTube CDN logo`,
    );
    assert.doesNotMatch(channel.logo ?? "", /^(\/|data:|blob:)|\.(svg|png|jpe?g|webp)$/i);
  }
  assert.ok(
    new Set(LIVE_CHANNELS.map((c) => c.logo)).size >= 195,
    "remote logos are distinct per channel (only shared network marks may repeat)",
  );

  const byCategory = (category: string) =>
    LIVE_CHANNELS.filter((c) => c.category === category).length;
  assert.ok(byCategory("national") >= 40, "keeps a strong national lineup");
  assert.ok(byCategory("business") >= 6, "keeps Hindi business news");
  assert.ok(byCategory("regional") >= 120, "expands regional Hindi coverage");
  assert.equal(
    byCategory("national") + byCategory("business") + byCategory("regional"),
    LIVE_CHANNELS.length,
  );

  const regions = new Set(LIVE_CHANNELS.map((c) => c.region));
  for (const region of [
    "National",
    "UP / Uttarakhand",
    "Rajasthan",
    "Bihar / Jharkhand",
    "MP / Chhattisgarh",
    "Delhi NCR / Haryana",
    "Haryana",
    "Himachal Pradesh",
    "West Bengal",
  ]) {
    assert.ok(regions.has(region), `catalog covers ${region}`);
  }
});

test("live seed only contains channels from the active catalog", () => {
  const catalogIds = new Set(LIVE_CHANNELS.map((c) => c.channelId));
  const seeded = Object.keys(LIVE_SEED.states);
  assert.ok(seeded.length >= 50, "pinned channels stay seeded");
  for (const channelId of seeded) {
    assert.ok(catalogIds.has(channelId), `${channelId} should exist in LIVE_CHANNELS`);
  }
  for (const state of Object.values(LIVE_SEED.states)) {
    assert.match(state.videoId, /^[A-Za-z0-9_-]{11}$/);
    assert.equal(state.isLive, true);
  }
});

test("discovery keeps Hindi news and rejects other Indian languages", () => {
  assert.equal(isHindiNewsTitle("Aaj Tak", "@aajtak"), true);
  assert.equal(isHindiNewsTitle("राजस्थान समाचार लाइव", "@rajasthan"), true);
  assert.equal(isHindiNewsTitle("Sun News", "@SunNews"), false);
  assert.equal(isHindiNewsTitle("Zee 24 Taas", "@Zee24Taas"), false);
  assert.equal(isHindiNewsTitle("Asianet News Malayalam", "@asianet"), false);
});

test("parseJsonAssignment reads braces inside strings", () => {
  const html = 'var ytInitialPlayerResponse = {"a":"text } with brace","b":1};</script>';
  const parsed = parseJsonAssignment(html, "var ytInitialPlayerResponse = ") as Record<string, unknown>;
  assert.equal(parsed.a, "text } with brace");
  assert.equal(parsed.b, 1);
});

test("parseLivePlayerResponse accepts only active embeddable live streams", () => {
  const make = (status: string, playableInEmbed: boolean, isLive: boolean) =>
    `<script>var ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: { status, playableInEmbed },
      videoDetails: {
        videoId: "YOV2BW--TQw",
        title: "Aaj Tak LIVE",
        isLive,
        thumbnail: { thumbnails: [{ url: "https://i.ytimg.com/vi/YOV2BW--TQw/hqdefault.jpg" }] },
      },
    })};</script>`;

  assert.equal(parseLivePlayerResponse(make("OK", true, true))?.videoId, "YOV2BW--TQw");
  assert.equal(parseLivePlayerResponse(make("OK", false, true)), null);
  assert.equal(parseLivePlayerResponse(make("OK", true, false)), null);
  assert.equal(parseLivePlayerResponse(make("ERROR", true, true)), null);
  assert.equal(parseLivePlayerResponse("<html>no player</html>"), null);
});

function liveHtml(videoId: string): string {
  return `<script>var ytInitialPlayerResponse = ${JSON.stringify({
    playabilityStatus: { status: "OK", playableInEmbed: true },
    videoDetails: {
      videoId,
      title: "Test LIVE",
      isLive: true,
      thumbnail: { thumbnails: [] },
    },
  })};</script>`;
}

function fakeChannel(id: string) {
  return {
    id,
    name: `Test ${id}`,
    handle: `@${id}`,
    channelId: `UC${id.padEnd(22, "0").slice(0, 22)}`,
    region: "National",
    category: "national" as const,
    accent: "#000000",
  };
}

test("resolveLiveChannel dedupes concurrent resolutions for the same channel", async () => {
  const originalFetch = globalThis.fetch;
  const channel = fakeChannel("dedupe");
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return new Response(liveHtml("abcDEF12345"), { status: 200 });
  }) as typeof fetch;
  try {
    const [first, second] = await Promise.all([
      resolveLiveChannel(channel, { force: true }),
      resolveLiveChannel(channel, { force: true }),
    ]);
    assert.equal(calls, 1);
    assert.equal(first?.videoId, "abcDEF12345");
    assert.equal(second?.videoId, "abcDEF12345");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resolveLiveChannel serves fresh cache hits and force bypasses them", async () => {
  const originalFetch = globalThis.fetch;
  const channel = fakeChannel("cache");
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(liveHtml("firstID1234"), { status: 200 });
  }) as typeof fetch;
  try {
    await resolveLiveChannel(channel);
    await resolveLiveChannel(channel);
    assert.equal(calls, 1);
    await resolveLiveChannel(channel, { force: true });
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("resolveLiveChannel falls back to handle URL when channel URL fails", async () => {
  const originalFetch = globalThis.fetch;
  const channel = fakeChannel("fallback");
  const urls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("/channel/")) return new Response("missing", { status: 404 });
    return new Response(liveHtml("handleID123"), { status: 200 });
  }) as typeof fetch;
  try {
    const state = await resolveLiveChannel(channel, { force: true });
    assert.equal(state?.videoId, "handleID123");
    assert.equal(urls.length, 2);
    assert.match(urls[0], /\/channel\/.+\/live$/);
    assert.match(urls[1], /youtube\.com\/[^/]+\/live$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("stale cache serves immediately and revalidates in background (SWR)", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  const channel = fakeChannel("swr");
  let calls = 0;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) return new Response(liveHtml("oldID123456"), { status: 200 });
    await gate;
    return new Response(liveHtml("newID123456"), { status: 200 });
  }) as typeof fetch;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const first = await resolveLiveChannel(channel, { force: true });
    assert.equal(first?.videoId, "oldID123456");

    now += 4 * 60 * 1000;
    const stale = await resolveLiveChannel(channel);
    assert.equal(stale?.videoId, "oldID123456");
    assert.equal(calls, 2, "background refresh started without blocking");

    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(getCachedLiveState(channel.channelId)?.videoId, "newID123456");
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
  }
});

test("getLiveFeed snapshots state without network; refreshLiveFeedBatch warms stale channels", async () => {
  const originalFetch = globalThis.fetch;
  const channel = fakeChannel("snapshot");
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(liveHtml("snapID12345"), { status: 200 });
  }) as typeof fetch;
  try {
    setActiveCatalog([channel]);
    const before = await getLiveFeed();
    assert.equal(calls, 0);
    assert.equal(before.channels.length, 1);
    assert.equal(before.channels[0].videoId, null);

    await refreshLiveFeedBatch(1);
    assert.equal(calls, 1);

    const after = await getLiveFeed();
    assert.equal(after.channels[0].videoId, "snapID12345");
    assert.equal(after.channels[0].isLive, true);
  } finally {
    setActiveCatalog(LIVE_CHANNELS);
    globalThis.fetch = originalFetch;
  }
});
