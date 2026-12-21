// Pure ranking helpers for /api/search. Kept out of the route so the scoring
// rules are unit-testable (node --test) without Next's server runtime.

export type MatchField = "title" | "director" | "stars" | "genre" | "tag";

export type RankField = { value: unknown; field: MatchField };

const FIELD_WEIGHT: Record<MatchField, number> = {
  title: 1,
  director: 0.82,
  stars: 0.82,
  genre: 0.7,
  tag: 0.65,
};

/** Lowercase, strip punctuation/diacritics, collapse whitespace. */
export function normalize(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Score one haystack against the query.
 * Order matters: exact > prefix > word boundary > contains > all tokens > half tokens.
 */
export function scoreHaystack(
  haystackNorm: string,
  queryNorm: string,
  queryTokens: string[],
): number {
  if (!haystackNorm || !queryNorm) return 0;
  if (haystackNorm === queryNorm) return 100;
  if (haystackNorm.startsWith(queryNorm)) return 85;
  if (haystackNorm.includes(` ${queryNorm}`)) return 75;
  if (haystackNorm.includes(queryNorm)) return 60;

  if (queryTokens.length > 1 && queryTokens.every((token) => haystackNorm.includes(token))) {
    return 55;
  }
  const hits = queryTokens.filter((token) => haystackNorm.includes(token)).length;
  if (hits > 0 && hits >= Math.ceil(queryTokens.length / 2)) return 35;
  return 0;
}

/** Best weighted match across a record's fields; 0 means "no match". */
export function pickBest(
  queryNorm: string,
  queryTokens: string[],
  fields: RankField[],
): { score: number; matchedOn: MatchField } {
  let best = 0;
  let matchedOn: MatchField = "title";
  for (const entry of fields) {
    const raw = Array.isArray(entry.value) ? entry.value.join(" , ") : entry.value;
    const weighted = scoreHaystack(normalize(raw), queryNorm, queryTokens) * FIELD_WEIGHT[entry.field];
    if (weighted > best) {
      best = weighted;
      matchedOn = entry.field;
    }
  }
  return { score: Math.round(best * 100) / 100, matchedOn };
}

/** Split a normalized query into tokens. */
export function tokenize(queryNorm: string): string[] {
  return queryNorm.split(" ").filter(Boolean);
}
