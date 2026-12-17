import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_RATE_LIMIT_COOLDOWN_MS,
  MAX_RATE_LIMIT_COOLDOWN_MS,
  clearModelCooldowns,
  cooldownMsFor,
  formatProviderError,
  markModelCooldown,
  modelCooldownRemainingMs,
  parseRetryAfterSeconds,
  parseRetryHintSeconds,
} from "../lib/admin-assistant/rate-limit.ts";

test("retry-after parses seconds and HTTP dates", () => {
  assert.equal(parseRetryAfterSeconds("33.63"), 33.63);
  assert.equal(parseRetryAfterSeconds(" 2 "), 2);
  assert.equal(parseRetryAfterSeconds(""), null);
  assert.equal(parseRetryAfterSeconds("soon"), null);
  const future = new Date(Date.now() + 5000).toUTCString();
  const seconds = parseRetryAfterSeconds(future);
  assert.ok(seconds !== null && seconds >= 3 && seconds <= 6);
});

test("retry body hints parse Groq's 'try again in 33.63s'", () => {
  assert.equal(
    parseRetryHintSeconds("Rate limit reached. Please try again in 33.63s. Upgrade to Dev Tier."),
    33.63,
  );
  assert.equal(parseRetryHintSeconds("Please try again in 450ms"), 0.45);
  assert.equal(parseRetryHintSeconds("try again in 1m2.4s"), 62.4);
  assert.equal(parseRetryHintSeconds("no hint here"), null);
});

test("cooldown precedence: header beats body hint, bounded to sane limits", () => {
  const message = "Please try again in 45s";
  assert.equal(cooldownMsFor(429, "2", message), 2000);
  assert.equal(cooldownMsFor(429, null, message), 45_000);
  assert.equal(cooldownMsFor(429, null, "no hint"), DEFAULT_RATE_LIMIT_COOLDOWN_MS);
  assert.equal(cooldownMsFor(429, "99999", message), MAX_RATE_LIMIT_COOLDOWN_MS);
  assert.equal(cooldownMsFor(401, "2", message), 0);
});

test("formatProviderError gives a compact retry hint for 429 and keeps auth errors", () => {
  const text = formatProviderError(
    429,
    "Rate limit reached for model 'qwen/qwen3.8-27b' on tokens per minute. Please try again in 33.63s. Upgrade.",
    33_630,
  );
  assert.ok(text.startsWith("429: rate limit — retry in ~34s"));
  assert.ok(text.length < 300);
  assert.equal(formatProviderError(401, "Invalid API Key"), "401: Invalid API Key");
});

test("model cooldown registry skips hot models and expires cleanly", () => {
  clearModelCooldowns();
  const now = 1_000_000;
  assert.equal(modelCooldownRemainingMs("groq", "openai/gpt-oss-120b", now), 0);
  const applied = markModelCooldown("groq", "openai/gpt-120b", 30_000, now);
  assert.equal(applied, 30_000);
  assert.equal(modelCooldownRemainingMs("groq", "openai/gpt-120b", now + 10_000), 20_000);
  assert.equal(modelCooldownRemainingMs("groq", "openai/gpt-oss-120b", now + 10_000), 0);
  assert.equal(modelCooldownRemainingMs("groq", "openai/gpt-120b", now + 30_001), 0);
  assert.equal(modelCooldownRemainingMs("groq", "openai/gpt-120b", now + 30_002), 0);
  clearModelCooldowns();
});
