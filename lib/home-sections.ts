// Homepage section registry.
//
// Pure module: no imports, so tests can load it directly. The homepage renders
// its sections in `resolveSectionOrder()` order and the admin panel reorders
// them; adding a new list here is enough to make it appear in both.
//
// To add a future list: append one entry with the movie tag that feeds it.
// Saved orders that predate the entry keep working — the new section joins
// the rail area automatically and the Latest Releases strip stays last
// (it is where the /page/N pagination starts).

export type HomeSectionDef = {
  /** Stable key used in the saved order. Never rename once shipped. */
  id: string;
  /** Heading shown on the homepage and in the admin order list. */
  label: string;
  /** Movie tag that feeds this rail. Absent = custom or non-movie section. */
  tag?: string;
  /**
   * Where a missing section joins an older saved order: directly after this
   * section id when present, otherwise just before `latest`. Once the admin
   * saves an order that includes the section, the saved position wins.
   */
  defaultAfter?: string;
};

export const HOME_SECTIONS: HomeSectionDef[] = [
  { id: "christmas", label: "Ho Ho Ho! Christmas", tag: "Christmas" },
  { id: "hollywood", label: "Popcorn Ready? Hollywood", tag: "Hollywood" },
  // Live news rail: custom-rendered from the live feed, default below
  // Popcorn Ready? Hollywood and reorderable from Admin like any other row.
  { id: "news-that-matters", label: "News That Matters", defaultAfter: "hollywood" },
  { id: "apna-haryana", label: "Apna Haryana", tag: "Haryanvi" },
  { id: "bold-animated-movies", label: "Bold Animated Movies", tag: "Bold Animated" },
  { id: "bollywood-classics", label: "Bollywood Classics", tag: "Bollywood Classics" },
  { id: "korean", label: "Popular Korean Movies", tag: "Korean" },
  // Next on ToTT is the queue-driven premiere strip (no tag): it hides itself
  // when the queue is empty and sits after the tag rails, just above Latest
  // Releases, so the hero and category rails lead the homepage. Admin
  // "Homepage Section Order" can move it like any other section.
  { id: "next-on-tott", label: "Next on ToTT" },
  { id: "latest", label: "Latest Releases on TOTT" },
];

/** Default order = registry order (Latest Releases is the terminal strip). */
export function defaultSectionOrder(): string[] {
  return HOME_SECTIONS.map((section) => section.id);
}

/**
 * Merge a saved order with the registry:
 * - ids saved earlier but no longer in the registry are dropped
 * - registry ids missing from the saved order join automatically: a section
 *   with `defaultAfter` is inserted directly after that anchor when present,
 *   otherwise just before `latest`, so the Latest Releases strip keeps ending
 *   the page (a section added after the save needs no migration)
 * - duplicates and non-string entries are ignored
 *
 * Accepts `unknown` because settings documents are user-editable JSON.
 */
export function resolveSectionOrder(saved: unknown): string[] {
  const defaults = defaultSectionOrder();
  const known = new Set(defaults);
  const order: string[] = [];

  if (Array.isArray(saved)) {
    for (const entry of saved) {
      if (typeof entry === "string" && known.has(entry) && !order.includes(entry)) {
        order.push(entry);
      }
    }
  }

  for (const id of defaults) {
    if (order.includes(id)) continue;
    const definition = HOME_SECTIONS.find((section) => section.id === id);
    const anchorAt = definition?.defaultAfter ? order.indexOf(definition.defaultAfter) : -1;
    if (anchorAt !== -1) {
      order.splice(anchorAt + 1, 0, id);
      continue;
    }
    const latestAt = order.indexOf("latest");
    if (id !== "latest" && latestAt !== -1) {
      order.splice(latestAt, 0, id);
    } else {
      order.push(id);
    }
  }

  return order;
}

/** All tags that own a dedicated rail — Latest Releases excludes these. */
export function sectionTags(): string[] {
  return HOME_SECTIONS.filter((section) => section.tag).map((section) => section.tag as string);
}
