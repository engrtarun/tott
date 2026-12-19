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
