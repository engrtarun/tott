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
      "dd-news",
      "regional-live",
      "other-live",
      "regional-offline",
    ],
  );

  // Feed integration: live top channels first, then offline top channels, then
  // other live channels, then remaining offline channels.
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
      ["aaj-tak", "abp-news", "dd-news", "regional-live", "regional-offline"],
    );
    assert.equal(feed.channels[0].isLive, true);
    assert.match(feed.channels[0].thumbnail ?? "", /\/maxresdefault\.jpg/);
    assert.equal(feed.channels[2].isLive, false);
    assert.equal(feed.channels[3].isLive, true);
  } finally {
    setActiveCatalog(previousCatalog);
  }

  const realFeed = await getLiveFeed(0);
  const firstNonTop = realFeed.channels.findIndex((channel) => !isTopLiveChannel(channel.id));
  assert.ok(
    firstNonTop >= TOP_LIVE_CHANNEL_IDS.length,
    "all top-tier channels should appear before any non-top channel",
  );
  assert.ok(
    realFeed.channels.slice(0, TOP_LIVE_CHANNEL_IDS.length).every((channel) =>
      isTopLiveChannel(channel.id),
    ),
  );
});

test("live UI uses 16:9 HQ thumbnails, priority order and no top-bar YouTube redirect", () => {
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
  assert.match(news, /visible\.slice\(0, RAIL_CARD_LIMIT\)/);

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
