import assert from "node:assert/strict";
import test from "node:test";
import {
  YouTubeScrapeBlockedError,
  describeYouTubeApiFailure,
  isYouTubeScrapeBlockedStatus,
  looksLikeYouTubeBlock,
  noteYouTubeApiFailure,
  noteYouTubeScrapeBlocked,
  youtubeApiCoolingDown,
  youtubeScrapeCoolingDown,
} from "../lib/youtube-meta.ts";
import { parseYouTubeSearchHtml } from "../lib/youtube-search.ts";
import {
  parseInnerTubePlayerPayload,
  parseInnerTubeSearchPayload,
} from "../lib/youtube-innertube.ts";

test("looksLikeYouTubeBlock detects sign-in/bot interstitials including escaped JSON", () => {
  assert.equal(
    looksLikeYouTubeBlock("<h1>Sign in to confirm you’re not a bot</h1>"),
    true,
  );
  assert.equal(
    looksLikeYouTubeBlock('{"reason":"Sign in to confirm you\\u2019re not a bot"}'),
    true,
  );
  assert.equal(
    looksLikeYouTubeBlock("Sign in to confirm <b>you&#39;re</b> not a bot"),
    true,
  );
  assert.equal(
    looksLikeYouTubeBlock("https://www.google.com/sorry/index?continue=x"),
    true,
  );
  assert.equal(
    looksLikeYouTubeBlock(
      'ytInitialPlayerResponse = {"playabilityStatus":{"status":"OK"}}',
    ),
    false,
  );
});

test("parseYouTubeSearchHtml extracts scraped search results and decodes entities", () => {
  const initialData = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      videoRenderer: {
                        videoId: "abcdefghijk",
                        title: {
                          runs: [{ text: "Jannat 2008 " }, { text: "Full Movie HD" }],
                        },
                        ownerText: { runs: [{ text: "Goldmines &amp; Co" }] },
                        publishedTimeText: { simpleText: "8 years ago" },
                        lengthText: { simpleText: "2:20:03" },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: "bad",
                        title: { simpleText: "Bad id" },
                      },
                    },
                    {
                      videoRenderer: {
                        videoId: "AbCdEfGhIjK",
                        title: { simpleText: "Murder 2 Full Movie" },
                        longBylineText: { runs: [{ text: "Shemaroo" }] },
                        publishedTimeText: { simpleText: "5 years ago" },
                        lengthText: { simpleText: "2:10:00" },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };
  const html = `<script>var ytInitialData = ${JSON.stringify(initialData)};</script>`;
  const parsed = parseYouTubeSearchHtml(html);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], {
    videoId: "abcdefghijk",
    title: "Jannat 2008 Full Movie HD",
    channel: "Goldmines & Co",
    published: "8 years ago",
    length: "2:20:03",
  });
  assert.equal(parsed[1].title, "Murder 2 Full Movie");
  assert.equal(parsed[1].channel, "Shemaroo");
  assert.equal(parsed[1].length, "2:10:00");
  assert.deepEqual(parseYouTubeSearchHtml("<html>no data</html>"), []);
  assert.deepEqual(parseYouTubeSearchHtml("var ytInitialData = {not json};"), []);
});

test("describeYouTubeApiFailure reports status and quota reason", async () => {
  const quota = await describeYouTubeApiFailure(
    new Response(
      JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } }),
      { status: 403 },
    ),
  );
  assert.equal(quota, "HTTP 403 (quotaExceeded)");
  const busy = await describeYouTubeApiFailure(
    new Response("<html>rate limited</html>", { status: 429 }),
  );
  assert.equal(busy, "HTTP 429");
  assert.equal(isYouTubeScrapeBlockedStatus(403), true);
  assert.equal(isYouTubeScrapeBlockedStatus(429), true);
  assert.equal(isYouTubeScrapeBlockedStatus(500), false);
  assert.equal(isYouTubeScrapeBlockedStatus(200), false);
});

test("API and scrape circuit breakers cool down for a bounded window", () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const start = Date.now();
    noteYouTubeApiFailure("quotaExceeded", 30_000);
    noteYouTubeScrapeBlocked("HTTP 429", 30_000);
    assert.equal(youtubeApiCoolingDown(start + 1_000), true);
    assert.equal(youtubeScrapeCoolingDown(start + 1_000), true);
    assert.equal(youtubeApiCoolingDown(start + 31_000), false);
    assert.equal(youtubeScrapeCoolingDown(start + 31_000), false);
    assert.equal(new YouTubeScrapeBlockedError("blocked") instanceof Error, true);
  } finally {
    console.warn = originalWarn;
  }
});

test("parseInnerTubeSearchPayload extracts search results with durations", () => {
  const payload = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      videoRenderer: {
                        videoId: "AXqv3JqTw0o",
                        title: { runs: [{ text: "Dhoom 2 (2006) Full Movie" }] },
                        ownerText: { runs: [{ text: "Goldmines &amp; Co" }] },
                        publishedTimeText: { simpleText: "3 months ago" },
                        lengthText: { simpleText: "2:31:51" },
                      },
                    },
                    { videoRenderer: { videoId: "bad", title: { simpleText: "x" } } },
                    { videoRenderer: { videoId: "AXqv3JqTw0o", title: { simpleText: "duplicate" } } },
                  ],
                },
              },
            ],
          },
        },
      },
    },
  };
  const parsed = parseInnerTubeSearchPayload(payload);
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0], {
    videoId: "AXqv3JqTw0o",
    title: "Dhoom 2 (2006) Full Movie",
    channel: "Goldmines & Co",
    published: "3 months ago",
    length: "2:31:51",
  });
  assert.deepEqual(parseInnerTubeSearchPayload({}), []);
});

test("parseInnerTubePlayerPayload maps reload-artifact metadata and real errors", () => {
  const base = {
    playabilityStatus: {
      status: "UNPLAYABLE",
      reason: "The page needs to be reloaded.",
    },
    videoDetails: {
      videoId: "AXqv3JqTw0o",
      title: "Dhoom 2 Full Movie",
      author: "Mani Plex",
      lengthSeconds: "9111",
      shortDescription: "Watch the complete film.",
      defaultAudioLanguage: "hi",
      isLiveContent: false,
    },
    microformat: {
      playerMicroformatRenderer: {
        publishDate: "2026-08-26",
        liveBroadcastDetails: { isLiveNow: false },
      },
    },
  };
  const reload = parseInnerTubePlayerPayload(base, "AXqv3JqTw0o");
  assert.equal(reload.kind, "meta");
  assert.equal(reload.meta.playable, true);
  assert.equal(reload.meta.embeddable, undefined);
  assert.equal(reload.meta.title, "Dhoom 2 Full Movie");
  assert.equal(reload.meta.channel, "Mani Plex");
  assert.equal(reload.meta.durationSeconds, 9111);
  assert.equal(reload.meta.publishedAt, "2026-08-26");
  assert.equal(reload.meta.defaultAudioLanguage, "hi");
  assert.match(reload.meta.description ?? "", /complete film/);

  const ok = parseInnerTubePlayerPayload(
    {
      ...base,
      playabilityStatus: { status: "OK", playableInEmbed: true },
    },
    "AXqv3JqTw0o",
  );
  assert.equal(ok.kind, "meta");
  assert.equal(ok.meta.playable, true);
  assert.equal(ok.meta.embeddable, true);

  const noEmbed = parseInnerTubePlayerPayload(
    {
      ...base,
      playabilityStatus: { status: "OK", playableInEmbed: false },
    },
    "AXqv3JqTw0o",
  );
  assert.equal(noEmbed.kind, "meta");
  assert.equal(noEmbed.meta.embeddable, false);

  const removed = parseInnerTubePlayerPayload(
    {
      playabilityStatus: { status: "ERROR", reason: "This video is unavailable" },
    },
    "AAAAAAAAAAA",
  );
  assert.equal(removed.kind, "meta");
  assert.equal(removed.meta.playable, false);
  assert.equal(removed.meta.embeddable, false);
  assert.match(removed.meta.error ?? "", /unavailable/i);

  const blocked = parseInnerTubePlayerPayload(
    {
      playabilityStatus: {
        status: "LOGIN_REQUIRED",
        reason: "Sign in to confirm you’re not a bot",
      },
    },
    "AXqv3JqTw0o",
  );
  assert.equal(blocked.kind, "blocked");
});
