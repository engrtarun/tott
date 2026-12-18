import assert from "node:assert/strict";
import test from "node:test";
import { groqFallbackChain, isGroqModelRetryableError } from "../lib/groq-models.ts";

test("groq fallback chain starts with the configured model and skips non-chat models", () => {
  const chain = groqFallbackChain("openai/gpt-oss-120b", [
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
    "whisper-large-v3",
    "llama-3.3-70b-versatile",
    "playai-tts",
  ]);
  assert.deepEqual(chain.slice(0, 3), [
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
    "llama-3.3-70b-versatile",
  ]);
  assert.equal(chain.includes("whisper-large-v3"), false);
  assert.equal(chain.includes("playai-tts"), false);
});

test("groq fallback chain uses preferred models when the model list is unavailable", () => {
  const chain = groqFallbackChain("custom-model", []);
  assert.equal(chain[0], "custom-model");
  assert.ok(chain.includes("openai/gpt-oss-20b"));
  assert.ok(chain.length <= 5);
});

test("groq retryable errors cover quotas and missing models but not bad keys", () => {
  assert.equal(
    isGroqModelRetryableError(
      'Groq 429: {"error":{"message":"Rate limit reached ... tokens per day (TPD): Limit 200000 ..."}}',
    ),
    true,
  );
  assert.equal(isGroqModelRetryableError("Groq 404: model_not_found"), true);
  assert.equal(
    isGroqModelRetryableError("Groq returned no text (finish_reason=length)"),
    true,
  );
  assert.equal(
    isGroqModelRetryableError("Groq response was truncated (finish_reason=length)"),
    true,
  );
  assert.equal(isGroqModelRetryableError("Groq 401: Invalid API Key"), false);
  assert.equal(isGroqModelRetryableError("Groq 400: bad request"), false);
});
