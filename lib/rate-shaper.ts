/**
 * Rate shaper for the artwork pipeline.
 *
 * The Qwen web generator is free but not unlimited: the agreed budget is
 * 10 accepted images per hour (ARTWORK_PER_HOUR) and at most 20 upstream
 * renders per hour (MAX_RENDERS_PER_HOUR — a 9:16 poster burns two renders,
 * 16:9 -> 3:4 -> 9:16), with a single render in flight and ~90s + jitter
 * between renders so the session never looks like a burst.
 *
 * Three failure shapes matter and they are not equal:
 *
 *  - a 429 ("Wait about N hour") is a cooldown — parse N, pause that long;
 *  - a baxia/TMD challenge page (_____tmd_____, punish, captcha) means risk
 *    control is watching — quarantine for a longer fixed window instead of
 *    hammering the endpoint;
 *  - anything else is a normal failure: recorded loudly for the admin badge
 *    but it does not pause the queue.
 *
 * The shaper is in-memory on purpose: it shapes one Next.js process, which
 * is exactly where the admin panel and the bridge calls live.
 */

export type FailureKind = "rate-limit" | "quarantine" | "other";

export type ShaperOptions = {
  /** Accepted images per sliding window. */
  imagesPerHour: number;
  /** Upstream renders per sliding window. */
  rendersPerHour: number;
  /** Sliding window length (1 h in production, tiny in tests). */
  windowMs: number;
  /** Minimum quiet time between two renders. */
  minGapMs: number;
  /** Extra random quiet time added on top of minGapMs. */
  jitterMs: number;
  /** A queued request that would wait longer fails loud instead of hanging. */
  maxWaitMs: number;
  /** Pause after a baxia/TMD challenge page. */
  quarantineMs: number;
  /** Pause after a 429 that does not say how long to wait. */
  rateLimitCooldownMs: number;
};

export type ShaperStatus = {
  imageCap: number;
  renderCap: number;
  imagesInWindow: number;
  rendersInWindow: number;
  queued: number;
  running: boolean;
  /** When the next render may start (0 = no wait pending). */
  nextRenderAt: number;
  /** Non-zero while a cooldown or quarantine is active. */
  blockedUntil: number;
  blockReason: string;
  lastFailure: { message: string; at: number; kind: FailureKind } | null;
  /**
   * Measurement: how long recent upstream renders actually took and how many
   * failed. In-memory over the last renders, not windowed — the badge reads
   * it to answer "is this run healthy" at a glance.
   */
  renderStats: { lastMs: number; avgMs: number; samples: number; failures: number };
};

/** Thrown when the budget, the cooldown or the max wait says "not now". */
export class ShaperBusyError extends Error {
  readonly retryAt: number;

  constructor(message: string, retryAt: number) {
    super(message);
    this.name = "ShaperBusyError";
    this.retryAt = retryAt;
  }
}

type Waiter = {
  enqueuedAt: number;
  resolve: () => void;
  reject: (error: Error) => void;
};

/**
 * Classify an upstream failure from its message. The bridge folds every
 * Qwen error into one HTTP 502 with the original text, so the message is
 * the only signal available.
 */
export function classifyFailure(message: string): {
  kind: FailureKind;
  /** Parsed "Wait about N hour" — present only for a literal hour count. */
  hours?: number;
} {
  const hours = /Wait about (\d+) hour/i.exec(message);
  if (hours) return { kind: "rate-limit", hours: Number(hours[1]) };
  if (/\b429\b|RateLimited|rate limit/i.test(message)) return { kind: "rate-limit" };
  if (/_____tmd_____|punish|baxia|WAF blocked|captcha|Access Verification|risk control/i.test(message)) {
    return { kind: "quarantine" };
  }
  return { kind: "other" };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class RateShaper {
  private readonly opts: ShaperOptions;
  private renderTimes: number[] = [];
  private imageHolds: { at: number; count: number }[] = [];
  private waiters: Waiter[] = [];
  private running = false;
  private lastRenderEndAt = 0;
  private gapTarget = 0;
  private blockedUntil = 0;
  private blockReason = "";
  private lastFailure: { message: string; at: number; kind: FailureKind } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private durations: number[] = [];
  private failures = 0;

  constructor(opts: ShaperOptions) {
    this.opts = opts;
  }

  status(): ShaperStatus {
    const now = Date.now();
    this.prune(now);
    return {
      imageCap: this.opts.imagesPerHour,
      renderCap: this.opts.rendersPerHour,
      imagesInWindow: this.usedImages(),
      rendersInWindow: this.renderTimes.length,
      queued: this.waiters.length,
      running: this.running,
      nextRenderAt: this.gapTarget > now ? this.gapTarget : 0,
      blockedUntil: this.blockedUntil,
      blockReason: this.blockReason,
      lastFailure: this.lastFailure,
      renderStats: this.currentRenderStats(),
    };
  }

  private currentRenderStats(): ShaperStatus["renderStats"] {
    const samples = this.durations.length;
    const total = this.durations.reduce((sum, ms) => sum + ms, 0);
    return {
      lastMs: samples > 0 ? this.durations[samples - 1] : 0,
      avgMs: samples > 0 ? Math.round(total / samples) : 0,
      samples,
      failures: this.failures,
    };
  }

  private recordDuration(ms: number): void {
    // Last 20 renders: enough to see a slowdown, small enough to ignore.
    this.durations.push(ms);
    if (this.durations.length > 20) this.durations.shift();
  }

  /**
   * Reserve `count` image slots for one artwork job. Waits (within
   * maxWaitMs) for the hourly budget to have room, then holds the slots so
   * concurrent requests cannot all pass the same pre-check. The returned
   * function decides the outcome: keep(true) on success, keep(false) on
   * failure so the slots go back to the budget.
   */
  async reserveImages(count: number): Promise<(keep: boolean) => void> {
    for (;;) {
      const now = Date.now();
      if (now < this.blockedUntil) {
        throw new ShaperBusyError(this.blockMessage(), this.blockedUntil);
      }
      this.prune(now);
      const used = this.usedImages();
      if (used + count <= this.opts.imagesPerHour) {
        const hold = { at: now, count };
        this.imageHolds.push(hold);
        return (keep: boolean) => {
          if (!keep) this.releaseHold(hold);
        };
      }
      // Free enough slots to fit this job: expire the oldest holds first.
      let need = used + count - this.opts.imagesPerHour;
      let wakeAt = now;
      for (const hold of this.imageHolds) {
        if (need <= 0) break;
        wakeAt = Math.max(wakeAt, hold.at + this.opts.windowMs);
        need -= hold.count;
      }
      const wait = wakeAt - now;
      if (wait > this.opts.maxWaitMs) {
        throw new ShaperBusyError(
          `Artwork budget full: ${this.opts.imagesPerHour} images/hour cap. ` +
            `Try again after ${new Date(wakeAt).toLocaleTimeString()}.`,
          wakeAt,
        );
      }
      await sleep(Math.max(wait, 5));
    }
  }

  /**
   * Run one upstream render through the shaper: FIFO queue, single flight,
   * min gap + jitter, hourly render budget, cooldown/quarantine checks.
   */
  async runRender<T>(fn: () => Promise<T>): Promise<T> {
    const now = Date.now();
    if (now < this.blockedUntil) {
      throw new ShaperBusyError(this.blockMessage(), this.blockedUntil);
    }

    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { enqueuedAt: Date.now(), resolve, reject };
      const earliest = this.estimateDispatch(this.waiters.length);
      if (earliest - waiter.enqueuedAt > this.opts.maxWaitMs) {
        reject(
          new ShaperBusyError(
            `Render budget full: ${this.opts.rendersPerHour} renders/hour cap. ` +
              `Try again after ${new Date(earliest).toLocaleTimeString()}.`,
            earliest,
          ),
        );
        return;
      }
      this.waiters.push(waiter);
      this.pump();
    });

    this.running = true;
    const started = Date.now();
    try {
      return await fn();
    } catch (error) {
      this.failures += 1;
      this.noteFailure(error as Error);
      throw error;
    } finally {
      this.recordDuration(Date.now() - started);
      this.running = false;
      this.lastRenderEndAt = Date.now();
      this.gapTarget =
        this.lastRenderEndAt +
        this.opts.minGapMs +
        (this.opts.jitterMs > 0 ? Math.floor(Math.random() * this.opts.jitterMs) : 0);
      this.pump();
    }
  }

  private usedImages(): number {
    return this.imageHolds.reduce((sum, hold) => sum + hold.count, 0);
  }

  private releaseHold(hold: { at: number; count: number }): void {
    this.imageHolds = this.imageHolds.filter((entry) => entry !== hold);
  }

  private prune(now: number): void {
    const cutoff = now - this.opts.windowMs;
    this.renderTimes = this.renderTimes.filter((at) => at > cutoff);
    this.imageHolds = this.imageHolds.filter((hold) => hold.at > cutoff);
  }

  private blockMessage(): string {
    const until = new Date(this.blockedUntil).toLocaleTimeString();
    return `Qwen rate control active (${this.blockReason}) — paused until ${until}.`;
  }

  private noteFailure(error: Error): void {
    const message = error.message || String(error);
    const { kind, hours } = classifyFailure(message);
    this.lastFailure = { message, at: Date.now(), kind };
    if (kind === "rate-limit") {
      const cooldownMs = hours ? hours * 3_600_000 : this.opts.rateLimitCooldownMs;
      this.blockedUntil = Math.max(this.blockedUntil, Date.now() + cooldownMs);
      this.blockReason = hours ? `429, wait ${hours}h` : "429";
    } else if (kind === "quarantine") {
      this.blockedUntil = Math.max(this.blockedUntil, Date.now() + this.opts.quarantineMs);
      this.blockReason = "risk-control challenge";
    }
  }

  /** Earliest time a waiter at queue position `index` could start. */
  private estimateDispatch(index: number): number {
    const now = Date.now();
    let earliest = Math.max(this.gapTarget, now);
    const room = this.opts.rendersPerHour - this.renderTimes.length;
    const position = index + 1;
    if (position > room) {
      const expireCount = position - room;
      const oldest = this.renderTimes[expireCount - 1];
      if (oldest !== undefined) earliest = Math.max(earliest, oldest + this.opts.windowMs);
    }
    return earliest;
  }

  private timerAt = 0;

  private schedule(at: number): void {
    const delay = Math.max(at - Date.now(), 1);
    // Re-arm only when the new wakeup is the earlier one; a stale later
    // timer would leave a ready waiter sleeping past its slot.
    if (this.timer && this.timerAt <= at) return;
    if (this.timer) clearTimeout(this.timer);
    this.timerAt = at;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pump();
    }, delay);
  }

  private pump(): void {
    if (this.running || this.waiters.length === 0) return;
    const now = Date.now();
    this.prune(now);

    if (now < this.blockedUntil) {
      // The block arrived while requests were queued: fail them loud with
      // the retry time instead of holding the connections open.
      const error = new ShaperBusyError(this.blockMessage(), this.blockedUntil);
      const pending = this.waiters.splice(0);
      for (const waiter of pending) waiter.reject(error);
      return;
    }

    if (this.renderTimes.length >= this.opts.rendersPerHour) {
      this.schedule(this.renderTimes[0] + this.opts.windowMs);
      return;
    }
    if (now < this.gapTarget) {
      this.schedule(this.gapTarget);
      return;
    }

    const head = this.waiters.shift();
    if (!head) return;
    this.running = true;
    // Bookkeeping happens before resolve(): the waiter's continuation runs in
    // a microtask, and a caller arriving before that must still see this
    // render in the window when it estimates its own slot.
    this.renderTimes.push(Date.now());
    head.resolve();
  }
}

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function shaperFromEnv(): RateShaper {
  return new RateShaper({
    imagesPerHour: envNumber("ARTWORK_PER_HOUR", 10),
    rendersPerHour: envNumber("MAX_RENDERS_PER_HOUR", 20),
    windowMs: envNumber("SHAPER_WINDOW_MS", 3_600_000),
    minGapMs: envNumber("RENDER_MIN_GAP_MS", 90_000),
    jitterMs: envNumber("RENDER_GAP_JITTER_MS", 15_000),
    maxWaitMs: envNumber("SHAPER_MAX_WAIT_MS", 240_000),
    quarantineMs: envNumber("SHAPER_QUARANTINE_MS", 30 * 60_000),
    rateLimitCooldownMs: envNumber("SHAPER_RATE_LIMIT_MS", 10 * 60_000),
  });
}

/** The process-wide shaper: one Next.js process, one budget. */
export const artworkShaper = shaperFromEnv();
