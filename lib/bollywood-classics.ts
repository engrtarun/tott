// Old classic Bollywood films that feed the "Bollywood Classics" homepage rail
// (rendered right after "Bold Animated Movies"). Pure module: no imports, so
// `node --test` can load it directly and the archive merge can tag rows in any
// storage tier.
//
// The archive merges MongoDB rows, published "Next on ToTT" queue rows and the
// static catalog, so matching by canonical title + original release year keeps
// existing titles in the rail even when they were published before the tag
// existed. Titles arriving later through "Next on ToTT" keep a
// "Bollywood Classics" tag written by the planner (whitelisted in
// lib/upcoming-schedule.ts RAIL_TAGS).

export const BOLLYWOOD_CLASSICS_TAG = "Bollywood Classics";

export type BollywoodClassic = {
  /** Canonical spelling shown on the site. */
  title: string;
  /** Original theatrical release year — disambiguates remakes. */
  year: number;
};

export const BOLLYWOOD_CLASSICS: readonly BollywoodClassic[] = [
  { title: "Chori Chori", year: 1956 },
  { title: "Pyaasa", year: 1957 },
  { title: "Chalti Ka Naam Gaadi", year: 1958 },
  { title: "Mughal-e-Azam", year: 1960 },
  { title: "Anand", year: 1971 },
  { title: "Sholay", year: 1975 },
  { title: "Hum Aapke Hain Koun..!", year: 1994 },
  { title: "Karan Arjun", year: 1995 },
  { title: "Hera Pheri", year: 2000 },
  { title: "Koi... Mil Gaya", year: 2003 },
  { title: "3 Idiots", year: 2009 },
];

/** Punctuation/case-insensitive key for matching catalog rows against the list. */
function classicTitleKey(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

const CLASSIC_KEYS = new Set(
  BOLLYWOOD_CLASSICS.map((entry) => `${classicTitleKey(entry.title)}|${entry.year}`),
);

export function isBollywoodClassic(movie: {
  title?: unknown;
  year?: unknown;
}): boolean {
  if (typeof movie.title !== "string" || !movie.title.trim()) return false;
  const year = typeof movie.year === "number" ? movie.year : Number(String(movie.year ?? "").trim());
  if (!Number.isInteger(year)) return false;
  return CLASSIC_KEYS.has(`${classicTitleKey(movie.title)}|${year}`);
}

/**
 * Add the "Bollywood Classics" rail tag to a movie row when it matches the
 * curated list. Existing tags are preserved and the input is never mutated.
 */
export function withBollywoodClassicsTag<
  T extends { title?: string; year?: string | number; tags?: string[] },
>(movie: T): T {
  if (!isBollywoodClassic(movie)) return movie;
  const tags = Array.isArray(movie.tags) ? movie.tags : [];
  if (tags.includes(BOLLYWOOD_CLASSICS_TAG)) return movie;
  return { ...movie, tags: [...tags, BOLLYWOOD_CLASSICS_TAG] };
}
