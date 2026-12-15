// Homepage section registry.
//
// Pure module: no imports, so tests can load it directly. The homepage renders
// its sections in `resolveSectionOrder()` order and the admin panel reorders
// them; adding a new list here is enough to make it appear in both.
//
// To add a future list: append one entry with the movie tag that feeds it.
// Saved orders that predate the entry keep working — the new section is
// appended at the end until the admin moves it.

export type HomeSectionDef = {
  /** Stable key used in the saved order. Never rename once shipped. */
  id: string;
  /** Heading shown on the homepage and in the admin order list. */
  label: string;
  /** Movie tag that feeds this rail. Absent = the Latest Releases grid. */
  tag?: string;
};

export const HOME_SECTIONS: HomeSectionDef[] = [
  { id: "latest", label: "Latest Releases on TOTT" },
  { id: "hollywood", label: "Popcorn Ready? Hollywood", tag: "Hollywood" },
  { id: "apna-haryana", label: "Apna Haryana", tag: "Haryanvi" },
  { id: "korean", label: "Popular Korean Movies", tag: "Korean" },
];

/** Default order = registry order (Latest first, as requested). */
export function defaultSectionOrder(): string[] {
  return HOME_SECTIONS.map((section) => section.id);
}

/**
 * Merge a saved order with the registry:
 * - ids saved earlier but no longer in the registry are dropped
 * - registry ids missing from the saved order are appended in registry order
 *   (a section added after the save appears without any migration)
 * - duplicates and non-string entries are ignored
 *
 * Accepts `unknown` because settings documents are user-editable JSON.
 */
export function resolveSectionOrder(saved: unknown): string[] {
  const known = new Set(defaultSectionOrder());
  const order: string[] = [];

  if (Array.isArray(saved)) {
    for (const entry of saved) {
      if (typeof entry === "string" && known.has(entry) && !order.includes(entry)) {
        order.push(entry);
      }
    }
  }

  for (const id of defaultSectionOrder()) {
    if (!order.includes(id)) order.push(id);
  }

  return order;
}

/** All tags that own a dedicated rail — Latest Releases excludes these. */
export function sectionTags(): string[] {
  return HOME_SECTIONS.filter((section) => section.tag).map((section) => section.tag as string);
}
