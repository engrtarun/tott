import assert from "node:assert/strict";
import test from "node:test";
import { LIVE_CHANNELS } from "../lib/live-channels.ts";
import { parseJsonAssignment, parseLivePlayerResponse } from "../lib/live-resolver.ts";
import { isHindiNewsTitle } from "../lib/live-discovery.ts";

test("Hindi live catalog has 50 distinct Hindi news channels", () => {
  assert.equal(LIVE_CHANNELS.length, 50);
  assert.equal(new Set(LIVE_CHANNELS.map((c) => c.id)).size, 50);
  assert.equal(new Set(LIVE_CHANNELS.map((c) => c.channelId)).size, 50);
  for (const channel of LIVE_CHANNELS) {
    assert.match(channel.channelId, /^UC[A-Za-z0-9_-]{22}$/);
    assert.match(channel.handle, /^@/);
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
