import assert from "node:assert/strict";
import test from "node:test";
import { fetchVideoMetas } from "../lib/youtube-meta.ts";

test("fetchVideoMetas strict mode throws on API failure instead of per-video fallback", async () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const originalKey = process.env.YOUTUBE_API_KEY;
  const calls: string[] = [];
  process.env.YOUTUBE_API_KEY = "test-key";
  console.warn = () => {};
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    return new Response(
      JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } }),
      { status: 403 },
    );
  }) as typeof fetch;
  try {
    await assert.rejects(
      () => fetchVideoMetas(["abcdefghijk"], { fallback: false }),
      /HTTP 403 \(quotaExceeded\)/,
    );
    assert.equal(calls.length, 1);
    assert.match(calls[0], /googleapis\.com\/youtube\/v3\/videos/);

    // Once the API is in cooldown, strict mode fails before any request and
    // never walks the InnerTube/watch-page fallback per id.
    await assert.rejects(
      () => fetchVideoMetas(["abcdefghijk"], { fallback: false }),
      /cooling down/,
    );
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
    if (originalKey === undefined) delete process.env.YOUTUBE_API_KEY;
    else process.env.YOUTUBE_API_KEY = originalKey;
  }
});
