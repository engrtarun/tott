import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { LIVE_CHANNELS } from "../lib/live-channels.ts";
import { LIVE_SEED } from "../lib/live-seed.ts";
import {
  TOP_LIVE_CHANNEL_IDS,
  compareTopLivePriority,
  isTopLiveChannel,
  sortLiveChannels,
  topLiveChannelRank,
} from "../lib/live-priority.ts";
import {
  isUsableLiveThumbnailSize,
  liveThumbnailFallback,
  liveThumbnailUrl,
  liveThumbnailVideoId,
  youtubeThumbnailUrl,
} from "../lib/live-thumbnails.ts";
import {
  getLiveFeed,
  parseLivePlayerResponse,
  setActiveCatalog,
} from "../lib/live-resolver.ts";
import { mergeFreshLiveChannel, selectRailItems } from "../lib/live-feed.ts";

test("live thumbnails request maxresdefault from video IDs with hqdefault fallback", () => {
  assert.equal(liveThumbnailVideoId("YOV2BW--TQw"), "YOV2BW--TQw");
  assert.equal(
    liveThumbnailVideoId("https://www.youtube.com/watch?v=YOV2BW--TQw&t=12s"),
    "YOV2BW--TQw",
  );
  assert.equal(liveThumbnailVideoId("https://youtu.be/YOV2BW--TQw"), "YOV2BW--TQw");
  assert.equal(
    liveThumbnailVideoId("https://i.ytimg.com/vi/YOV2BW--TQw/hqdefault.jpg?v=6b2e"),
    "YOV2BW--TQw",
  );
  assert.equal(liveThumbnailVideoId("https://example.com/thumb.jpg"), null);

  assert.equal(
    liveThumbnailUrl(
      "YOV2BW--TQw",
      "https://i.ytimg.com/vi/YOV2BW--TQw/hqdefault.jpg?v=6b2e3de8",
    ),
    "https://i.ytimg.com/vi/YOV2BW--TQw/maxresdefault.jpg?v=6b2e3de8",
  );
  assert.equal(
    liveThumbnailUrl(null, "https://i.ytimg.com/vi/YOV2BW--TQw/sddefault.jpg"),
    "https://i.ytimg.com/vi/YOV2BW--TQw/maxresdefault.jpg",
  );
  assert.equal(
    liveThumbnailUrl(null, "https://example.com/thumb.jpg"),
    "https://example.com/thumb.jpg",
  );

  assert.equal(
    liveThumbnailFallback(
      undefined,
      "https://i.ytimg.com/vi/YOV2BW--TQw/maxresdefault.jpg?v=abc",
    ),
    "https://i.ytimg.com/vi/YOV2BW--TQw/hqdefault.jpg?v=abc",
  );
  assert.equal(
    liveThumbnailFallback(null, "https://example.com/thumb.jpg"),
    "https://example.com/thumb.jpg",
  );
  assert.equal(
    youtubeThumbnailUrl("YOV2BW--TQw"),
    "https://i.ytimg.com/vi/YOV2BW--TQw/maxresdefault.jpg",
  );
});

test("live thumbnail size guard rejects YouTube 120x90 placeholders", () => {
  assert.equal(isUsableLiveThumbnailSize(120, 90), false);
  assert.equal(isUsableLiveThumbnailSize(320, 180), true);
  assert.equal(isUsableLiveThumbnailSize(480, 360), true);
  assert.equal(isUsableLiveThumbnailSize(1280, 720), true);
  assert.equal(isUsableLiveThumbnailSize(0, 0), false);
  assert.equal(isUsableLiveThumbnailSize(Number.NaN, 180), false);
});

test("homepage rail keeps every live channel and falls back when none are live", () => {
  const items = [
    { id: "top-live", isLive: true },
    { id: "other-live", isLive: true },
    { id: "offline-1", isLive: false },
    { id: "offline-2", isLive: false },
  ];
  assert.deepEqual(
    selectRailItems(items).map((item) => item.id),
    ["top-live", "other-live"],
  );
  const allOffline = items.filter((item) => !item.isLive);
  assert.deepEqual(
    selectRailItems(allOffline).map((item) => item.id),
    ["offline-1", "offline-2"],
  );

  const existing = [
    { channelId: "a", videoId: "old" },
    { channelId: "b", videoId: "keep" },
  ];
  const merged = mergeFreshLiveChannel(existing, {
    channelId: "a",
    videoId: "new",
  });
  assert.deepEqual(merged, [
    { channelId: "a", videoId: "new" },
    { channelId: "b", videoId: "keep" },
  ]);
  assert.equal(
    mergeFreshLiveChannel(existing, { channelId: "missing", videoId: "x" }),
    existing,
  );
});

test("resolver upgrades live state thumbnails to maxresdefault", () => {
  const html = `<script>var ytInitialPlayerResponse = ${JSON.stringify({
    playabilityStatus: { status: "OK", playableInEmbed: true },
    videoDetails: {
      videoId: "YOV2BW--TQw",
      title: "Aaj Tak LIVE",
      isLive: true,
      thumbnail: {
        thumbnails: [
          { url: "https://i.ytimg.com/vi/YOV2BW--TQw/hqdefault.jpg?v=6b2e3de8" },
        ],
      },
    },
  })};</script>`;
  const state = parseLivePlayerResponse(html);
  assert.equal(
    state?.thumbnail,
    "https://i.ytimg.com/vi/YOV2BW--TQw/maxresdefault.jpg?v=6b2e3de8",
  );
});

test("top-tier Hindi news channels lead the live feed ordering", async () => {
  for (const id of TOP_LIVE_CHANNEL_IDS) {
    assert.ok(
      LIVE_CHANNELS.some((channel) => channel.id === id),
      `top list id ${id} must exist in the catalog`,
    );
  }
  assert.equal(new Set(TOP_LIVE_CHANNEL_IDS).size, TOP_LIVE_CHANNEL_IDS.length);
  assert.equal(topLiveChannelRank("aaj-tak"), 0);
  assert.equal(topLiveChannelRank("not-a-channel"), -1);
  assert.equal(isTopLiveChannel("dd-news"), true);
  assert.equal(isTopLiveChannel("regional-channel"), false);
  assert.equal(compareTopLivePriority("aaj-tak", "regional-channel"), -1);
  assert.equal(compareTopLivePriority("regional-channel", "aaj-tak"), 1);
  assert.equal(compareTopLivePriority("aaj-tak", "abp-news"), -1);

  const sorted = sortLiveChannels([
    { id: "regional-live", isLive: true },
    { id: "dd-news", isLive: false },
    { id: "regional-offline", isLive: false },
    { id: "aaj-tak", isLive: true },
    { id: "other-live", isLive: true },
    { id: "abp-news", isLive: true },
  ]);
  assert.deepEqual(
    sorted.map((channel) => channel.id),
    [
      "aaj-tak",
      "abp-news",
      "regional-live",
      "other-live",
      "dd-news",
      "regional-offline",
    ],
  );

  // Feed integration: every live channel first (top-tier live sorted by rank,
  // then other live), then top-tier offline channels, then remaining offline.
  const seededChannelId = Object.keys(LIVE_SEED.states)[0];
  const makeChannel = (id: string, live: boolean) => ({
    id,
    name: `Test ${id}`,
    handle: `@${id}`,
    channelId: live ? seededChannelId : `UCoffline${id.replace(/-/g, "").padEnd(22, "0").slice(0, 22)}`,
    region: "National",
    category: "national" as const,
    accent: "#000000",
  });
  const previousCatalog = LIVE_CHANNELS;
  setActiveCatalog([
    makeChannel("regional-live", true),
    makeChannel("dd-news", false),
    makeChannel("regional-offline", false),
    makeChannel("aaj-tak", true),
    makeChannel("abp-news", true),
  ]);
  try {
    const feed = await getLiveFeed(0);
    assert.deepEqual(
      feed.channels.map((channel) => channel.id),
      ["aaj-tak", "abp-news", "regional-live", "dd-news", "regional-offline"],
    );
    assert.equal(feed.channels[0].isLive, true);
    assert.match(feed.channels[0].thumbnail ?? "", /\/maxresdefault\.jpg/);
    assert.equal(feed.channels[2].isLive, true);
    assert.equal(feed.channels[3].isLive, false);
  } finally {
    setActiveCatalog(previousCatalog);
  }

  const realFeed = await getLiveFeed(0);
  const firstOffline = realFeed.channels.findIndex((channel) => !channel.isLive);
  assert.ok(firstOffline > 0, "the refreshed seed should contain live channels");
  assert.equal(firstOffline, realFeed.liveCount);
  assert.ok(
    realFeed.channels.slice(firstOffline).every((channel) => !channel.isLive),
    "every live channel should appear before any offline channel",
  );
  // Within the live group, top-tier channels are sorted by TOP list rank and
  // lead every non-top live channel.
  const liveTop = realFeed.channels
    .slice(0, firstOffline)
    .filter((channel) => isTopLiveChannel(channel.id));
  assert.deepEqual(
    liveTop.map((channel) => channel.id),
    TOP_LIVE_CHANNEL_IDS.filter((id) => liveTop.some((c) => c.id === id)),
  );
  const lastLiveTop = realFeed.channels.findLastIndex((channel) =>
    isTopLiveChannel(channel.id),
  );
  const firstLiveNonTop = realFeed.channels.findIndex(
    (channel) => channel.isLive && !isTopLiveChannel(channel.id),
  );
  if (firstLiveNonTop >= 0) {
    assert.ok(
      lastLiveTop < firstLiveNonTop,
      "all live top-tier channels should lead non-top live channels",
    );
  }
});

test("live UI uses 16:9 HQ thumbnails, full live rail, GSAP offline badge and no top-bar YouTube redirect", () => {
  const news = readFileSync(
    new URL("../components/live/LiveNews.tsx", import.meta.url),
    "utf8",
  );
  assert.match(news, /aspect-video/);
  assert.doesNotMatch(news, /aspect-\[4\/5\]/);
  assert.doesNotMatch(news, /cardThumbnail/);
  assert.doesNotMatch(news, /hqdefault\.jpg/);
  assert.match(news, /<LiveThumbnail/);
  assert.match(news, /sortLiveChannels/);
  // No fixed 20-card cap on the homepage rail; all live items are rendered.
  assert.doesNotMatch(news, /RAIL_CARD_LIMIT/);
  assert.doesNotMatch(news, /visible\.slice\(0,/);
  assert.match(news, /selectRailItems\(visible\)/);
  // Bigger 16:9 cards (5 columns at xl instead of 6, wider rail cards).
  assert.match(news, /xl:grid-cols-5/);
  assert.doesNotMatch(news, /xl:grid-cols-6/);
  assert.match(news, /w-\[172px\]/);
  // RECONNECT is replaced by the animated GSAP OFFLINE badge.
  assert.doesNotMatch(news, /RECONNECT/);
  assert.match(news, /<LiveOfflineBadge \/>/);
  // Failed thumbnails trigger a single-channel force refresh and merge.
  assert.match(news, /onUnavailable=/);
  assert.match(news, /\/api\/live\?channel=/);
  assert.match(news, /refresh=1/);
  assert.match(news, /mergeFreshLiveChannel/);

  const badge = readFileSync(
    new URL("../components/live/LiveOfflineBadge.tsx", import.meta.url),
    "utf8",
  );
  assert.match(badge, /from "@\/lib\/gsap"/);
  assert.match(badge, /gsap\.to\(/);
  assert.match(badge, /prefersReducedMotion/);
  assert.match(badge, />OFFLINE</);
  assert.match(badge, /ctx\.revert\(\)/);

  const thumbnail = readFileSync(
    new URL("../components/live/LiveThumbnail.tsx", import.meta.url),
    "utf8",
  );
  assert.match(thumbnail, /isUsableLiveThumbnailSize/);
  assert.match(thumbnail, /onUnavailable/);

  const rail = readFileSync(
    new URL("../components/live/LiveRecommendationRail.tsx", import.meta.url),
    "utf8",
  );
  assert.match(rail, /<LiveThumbnail/);
  assert.doesNotMatch(rail, /src=\{item\.thumbnail\}/);

  const player = readFileSync(
    new URL("../components/live/LivePlayer.tsx", import.meta.url),
    "utf8",
  );
  const topBarStart = player.indexOf("{/* Arc-style top bar. */}");
  const centerButtonStart = player.indexOf("{/* Center play button");
  assert.ok(topBarStart >= 0 && centerButtonStart > topBarStart);
  const topBar = player.slice(topBarStart, centerButtonStart);
  assert.doesNotMatch(topBar, /youtubeWatchUrl/);
  assert.doesNotMatch(topBar, /Open on YouTube/);
  assert.doesNotMatch(topBar, /ExternalLink/);
  assert.doesNotMatch(topBar, /youtube\.com/i);
  // Error overlays keep their explicit fallback link.
  assert.match(player, /YouTube <ExternalLink/);

  const resolver = readFileSync(
    new URL("../lib/live-resolver.ts", import.meta.url),
    "utf8",
  );
  assert.match(resolver, /liveThumbnailUrl/);
  assert.doesNotMatch(resolver, /hqdefault\.jpg/);
});
