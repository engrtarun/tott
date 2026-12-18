// Pure helpers for choosing Groq fallback models. Kept dependency-free so the
// rules can be unit-tested; lib/ai-providers.ts does the actual requests.

const NON_CHAT_MODEL = /whisper|tts|guard|embed|orpheus|playai|vision-preview/i;

/**
 * Models to try, in order, for a plain JSON text completion. The configured
 * model goes first (when it is still listed, or when the model list could not
 * be loaded). Then preferred chat models that Groq lists as available, then
 * any remaining listed chat models. Rate limits on Groq are per-model, so a
 * second model usually keeps the planner alive when the first hits its TPD.
 */
export function groqFallbackChain(
  configured: string,
  available: string[],
  limit = 5,
): string[] {
  const clean = (name: string) => name.trim();
  const listed = [...new Set(available.map(clean).filter((name) => name && !NON_CHAT_MODEL.test(name)))];
  const preferred = [
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "qwen/qwen3-32b",
    "moonshotai/kimi-k2-instruct",
  ];
  const first = clean(configured);
  const chain: string[] = [];
  const push = (name: string) => {
    if (name && !NON_CHAT_MODEL.test(name) && !chain.includes(name)) chain.push(name);
  };

  if (first && (listed.length === 0 || listed.includes(first))) push(first);
  if (listed.length === 0) {
    if (first) push(first);
    for (const name of preferred) push(name);
  } else {
    for (const name of preferred) {
      if (listed.includes(name)) push(name);
    }
    for (const name of listed) push(name);
  }
  return chain.slice(0, Math.max(1, limit));
}

/**
 * Whether a Groq error is specific to the model / quota and therefore worth
 * retrying on a different model. Bad credentials are never retried.
 */
export function isGroqModelRetryableError(error: string): boolean {
  if (/\b401\b|\b403\b|invalid api key|unauthorized|authentication/i.test(error)) {
    return false;
  }
  return (
    /\b429\b|rate[_ ]?limit|too many requests|tokens per (day|minute)|requests per (day|minute)|\bTPD\b|\bRPD\b|quota/i.test(
      error,
    ) ||
    /\b404\b|model[_ ]?(not[_ ]?found|decommissioned|unavailable)|does not exist|no longer available|unknown model|decommissioned/i.test(
      error,
    ) ||
    /returned no text|response was truncated|finish_reason=length|empty (?:response|completion)/i.test(
      error,
    )
  );
}
