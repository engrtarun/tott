// Pure rotation for the hero trailer refresh's YouTube search budget.
//
// The scheduled refresh processes 18 slides but the Workers free plan allows
// only 50 subrequests per invocation. Searching for every slide in one run
// burned the budget (prefetch + search + candidate metadata + GitHub storage
// writes). Each run searches at most `budget` slides, rotating the window on
// every 48-hour cycle so all open slides are covered over time. No I/O here so
// `node --test` can import it directly.

export function heroSearchTurn(input: {
  ids: string[];
  /** 48-hour bucket (Math.floor(now / 48h)). */
  cycle: number;
  /** Max slides that may use a YouTube search this run. */
  budget: number;
}): string[] {
  const ids = input.ids.filter((id) => typeof id === "string" && id.length > 0);
  const budget = Math.floor(input.budget);
  if (ids.length === 0 || !Number.isFinite(budget) || budget <= 0) return [];
  if (budget >= ids.length) return [...ids];

  const cycle = Number.isFinite(input.cycle) ? Math.floor(input.cycle) : 0;
  const start = (((cycle * budget) % ids.length) + ids.length) % ids.length;
  const picked: string[] = [];
  for (let i = 0; i < budget; i += 1) {
    picked.push(ids[(start + i) % ids.length]);
  }
  return picked;
}
