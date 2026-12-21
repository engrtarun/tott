// Pure selection for hero artwork backfill.
//
// Every artwork attempt can make two outbound calls (Workers AI + Qwen bridge
// fallback), so the limit must cap ATTEMPTS, not successes. When the daily AI
// quota is exhausted every attempt fails; counting only successes made a
// refresh loop over all 18 missing-poster slides and blow the Workers
// 50-subrequest limit before it could save or record the run.

export function heroArtworkTargets<T extends { poster?: string }>(
  items: T[],
  configuredLimit: number,
): T[] {
  const limit = Number.isFinite(configuredLimit)
    ? Math.max(0, Math.min(3, Math.floor(configuredLimit)))
    : 1;
  if (limit <= 0) return [];
  return items.filter((item) => !item.poster).slice(0, limit);
}
