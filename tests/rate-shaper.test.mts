import assert from "node:assert/strict";
import test from "node:test";
import {
  RateShaper,
  ShaperBusyError,
  classifyFailure,
  type ShaperOptions,
} from "../lib/rate-shaper.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Small windows so the sliding-budget behaviour fits inside a test. */
function options(overrides: Partial<ShaperOptions> = {}): ShaperOptions {
  return {
    imagesPerHour: 10,
    rendersPerHour: 10,
    windowMs: 200,
    minGapMs: 20,
    jitterMs: 0,
    maxWaitMs: 5_000,
    quarantineMs: 150,
    rateLimitCooldownMs: 150,
    ...overrides,
  };
}

test("classifyFailure: hour count, plain 429, challenge pages, everything else", () => {
  assert.deepEqual(classifyFailure("QwenRateLimitError: Wait about 2 hour"), {
    kind: "rate-limit",
    hours: 2,
  });
  assert.equal(classifyFailure("bridge 502: Rate limited (status 429)").kind, "rate-limit");
  assert.equal(classifyFailure("QwenError: WAF blocked (status 403)").kind, "quarantine");
  assert.equal(
    classifyFailure("challenge at /_____tmd_____/punish").kind,
    "quarantine",
  );
  assert.equal(
    classifyFailure("risk control answered with a captcha").kind,
    "quarantine",
  );
  assert.equal(classifyFailure("something exploded").kind, "other");
});

test("two renders are at least minGapMs apart", async () => {
  const shaper = new RateShaper(options({ minGapMs: 100 }));
  const starts: number[] = [];
  await shaper.runRender(async () => {
    starts.push(Date.now());
    await sleep(10);
  });
  await shaper.runRender(async () => {
    starts.push(Date.now());
  });
  assert.ok(starts[1] - starts[0] >= 85, `gap was ${starts[1] - starts[0]}ms`);
});

test("render cap: third render waits for the window to slide, FIFO order kept", async () => {
  const shaper = new RateShaper(options({ rendersPerHour: 2, windowMs: 150 }));
  const order: number[] = [];
  const starts: number[] = [];

  const runs = [1, 2, 3].map((n) =>
    shaper.runRender(async () => {
      starts.push(Date.now());
      await sleep(5);
      order.push(n);
    }),
  );
  await Promise.all(runs);

  assert.deepEqual(order, [1, 2, 3], "queue must dispatch FIFO");
  assert.ok(
    starts[2] - starts[0] >= 135,
    `third render started ${starts[2] - starts[0]}ms after the first (window is 150ms)`,
  );
});

test("over-budget request fails loud with a retry time instead of hanging", async () => {
  const shaper = new RateShaper(
    options({ rendersPerHour: 1, windowMs: 5_000, maxWaitMs: 100 }),
  );
  const slow = shaper.runRender(() => sleep(40));

  await assert.rejects(
    shaper.runRender(async () => "never"),
    (error: unknown) => {
      assert.ok(error instanceof ShaperBusyError);
      assert.match(error.message, /renders\/hour cap/);
      assert.ok(error.retryAt > Date.now(), "retryAt must be in the future");
      return true;
    },
  );
  await slow;
});

test("a challenge page quarantines the queue, then it recovers", async () => {
  const shaper = new RateShaper(options({ quarantineMs: 120 }));

  await assert.rejects(
    shaper.runRender(async () => {
      throw new Error("QwenError: WAF blocked (status 403)");
    }),
    /WAF blocked/,
  );

  // Immediately after: loud rejection, no hammering.
  await assert.rejects(
    shaper.runRender(async () => "never"),
    (error: unknown) => {
      assert.ok(error instanceof ShaperBusyError);
      assert.match(error.message, /paused until/);
      return true;
    },
  );
  // Image reservations are blocked too.
  await assert.rejects(shaper.reserveImages(1), ShaperBusyError);

  const failure = shaper.status().lastFailure;
  assert.equal(failure?.kind, "quarantine");

  await sleep(150);
  const value = await shaper.runRender(async () => "ok");
  assert.equal(value, "ok");
});

test("429 with an hour count parks the shaper for that long", async () => {
  const shaper = new RateShaper(options());
  await assert.rejects(
    shaper.runRender(async () => {
      throw new Error("QwenRateLimitError: Wait about 1 hour");
    }),
    /Wait about 1 hour/,
  );

  const status = shaper.status();
  assert.ok(
    status.blockedUntil - Date.now() > 3_500_000,
    "a parsed 1-hour cooldown must not decay into the fallback",
  );
  await assert.rejects(shaper.runRender(async () => "never"), ShaperBusyError);
});

test("reserveImages holds slots, frees them on failure, waits on the cap", async () => {
  const shaper = new RateShaper(
    options({ imagesPerHour: 1, windowMs: 150, maxWaitMs: 1_000 }),
  );

  const release = await shaper.reserveImages(1);
  assert.equal(shaper.status().imagesInWindow, 1);

  // Failed job returns its slots immediately: a retry must not be punished.
  release(false);
  assert.equal(shaper.status().imagesInWindow, 0);
  const started = Date.now();
  const releaseAgain = await shaper.reserveImages(1);
  assert.ok(Date.now() - started < 100, "freed slots are reusable at once");

  // Second hold waits for the first to age out of the window.
  const waiting = shaper.reserveImages(1);
  const waited = await waiting.then(() => Date.now() - started);
  assert.ok(waited >= 100, `second hold returned after only ${waited}ms`);
  releaseAgain(true);
});

test("reserveImages fails loud when the wait would exceed maxWaitMs", async () => {
  const shaper = new RateShaper(
    options({ imagesPerHour: 1, windowMs: 5_000, maxWaitMs: 100 }),
  );
  const hold = await shaper.reserveImages(1);

  await assert.rejects(
    shaper.reserveImages(1),
    (error: unknown) => {
      assert.ok(error instanceof ShaperBusyError);
      assert.match(error.message, /images\/hour cap/);
      return true;
    },
  );
  hold(true);
});
