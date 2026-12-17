// Provider rate-limit helpers and an in-memory per-model cooldown registry.
//
// Groq's Free plan has a tight tokens-per-minute budget shared per model
// (e.g. gpt-oss-120b/qwen3.8-27b: 8K TPM, 10 RPM). A tool loop that fires
// several large requests in a row burns the whole minute instantly, and
// hammering the same model while it is rate limited only extends the outage.
// These helpers parse Groq's headers/error hints, summarise the failure for the
// UI, and let the provider chain cool down a model instead of retrying it.

export const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 20_000;
export const MAX_RATE_LIMIT_COOLDOWN_MS = 10 * 60_000;
const MIN_RATE_LIMIT_COOLDOWN_MS = 1_000;

/** `retry-after` is either decimal seconds or an HTTP date. */
export function parseRetryAfterSeconds(value: string | null | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
  }
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, (date - Date.now()) / 1000);
}

/** Extract the "Please try again in 33.63s" hint from provider error bodies. */
export function parseRetryHintSeconds(message: string): number | null {
  const match = message.match(/try again in\s+([\d.\s]*(?:ms|s|sec|secs|seconds?|m|min|mins|minutes?)[\d.\s a-z]*)/i);
  if (!match) return null;
  let seconds = 0;
  for (const part of match[1].matchAll(/(\d+(?:\.\d+)?)\s*(ms|s|sec|secs|seconds?|m|min|mins|minutes?)/gi)) {
    const value = Number(part[1]);
    if (!Number.isFinite(value)) continue;
    const unit = part[2].toLowerCase();
    if (unit === "ms") seconds += value / 1000;
    else if (unit.startsWith("m")) seconds += value * 60;
    else seconds += value;
  }
  return seconds > 0 ? seconds : null;
}

/** Cooldown duration for a 429 response, bounded to sane values. */
export function cooldownMsFor(
  status: number,
  retryAfterHeader: string | null | undefined,
  message: string,
): number {
  if (status !== 429) return 0;
  const headerSeconds = parseRetryAfterSeconds(retryAfterHeader);
  const hintSeconds = headerSeconds ?? parseRetryHintSeconds(message);
  const rawMs = hintSeconds !== null ? hintSeconds * 1000 : DEFAULT_RATE_LIMIT_COOLDOWN_MS;
  return Math.round(
    Math.min(MAX_RATE_LIMIT_COOLDOWN_MS, Math.max(MIN_RATE_LIMIT_COOLDOWN_MS, rawMs)),
  );
}

/** Short, actionable error string shown in the assistant error card. */
export function formatProviderError(status: number, detail: string, retryAfterMs?: number): string {
  const clean = detail.replace(/\s+/g, " ").trim();
  if (status === 429) {
    const seconds =
      retryAfterMs && retryAfterMs > 0
        ? Math.max(1, Math.ceil(retryAfterMs / 1000))
        : parseRetryHintSeconds(clean);
    const retry = seconds ? `retry in ~${seconds}s` : "retry shortly";
    const clipped = clean.length > 220 ? `${clean.slice(0, 217)}…` : clean;
    return `429: rate limit — ${retry}${clipped ? ` — ${clipped}` : ""}`;
  }
  return `${status}: ${clean}`;
}

const cooldownUntil = new Map<string, number>();

function keyFor(provider: string, model: string): string {
  return `${provider}:${model}`;
}

/** Remaining cooldown in ms for one provider+model (0 when ready). */
export function modelCooldownRemainingMs(
  provider: string,
  model: string,
  now = Date.now(),
): number {
  const until = cooldownUntil.get(keyFor(provider, model));
  if (until === undefined) return 0;
  const remaining = until - now;
  if (remaining <= 0) {
    cooldownUntil.delete(keyFor(provider, model));
    return 0;
  }
  return remaining;
}

/** Put one provider+model on cooldown; returns the bounded duration applied. */
export function markModelCooldown(
  provider: string,
  model: string,
  ms: number,
  now = Date.now(),
): number {
  const duration = Math.max(
    MIN_RATE_LIMIT_COOLDOWN_MS,
    Math.min(MAX_RATE_LIMIT_COOLDOWN_MS, Math.round(ms)),
  );
  cooldownUntil.set(keyFor(provider, model), now + duration);
  return duration;
}

/** Test/ops helper: forget every recorded cooldown. */
export function clearModelCooldowns(): void {
  cooldownUntil.clear();
}
