// Pagination for the Latest Releases archive: the homepage strip is page 1,
// /page/N continues it. Pure module: no imports, so tests can load it directly.

/** Movies per page — matches the 6-column desktop grid (4 rows). */
export const PAGE_SIZE = 24;

/** At least one page always exists, even for an empty catalog. */
export function totalPagesFor(count: number): number {
  return Math.max(1, Math.ceil(count / PAGE_SIZE));
}

/** 1-based page slice; pages past the end come back empty (routes guard first). */
export function slicePage<T>(items: T[], page: number): T[] {
  const start = (page - 1) * PAGE_SIZE;
  return items.slice(start, start + PAGE_SIZE);
}

/** Page 1 lives on the homepage; deeper pages are /page/N routes. */
export function pageHref(page: number): string {
  return page <= 1 ? "/" : `/page/${page}`;
}

export type PaginationItem =
  | { kind: "page"; page: number; href: string; current: boolean }
  | { kind: "gap" };

/**
 * Number row for the nav: first, the current page and its neighbours, last.
 * A single missing page is filled in (1, 3 -> 1, 2, 3); anything wider
 * collapses to one gap marker — the pattern the legacy reference pages used
 * (1 2 3 … 394).
 */
export function paginationItems(current: number, total: number): PaginationItem[] {
  // Small catalogs show every page — a gap row on a 6-page archive is noise.
  const pages = total <= 7
    ? Array.from({ length: total }, (_, index) => index + 1)
    : (() => {
        const shown = new Set<number>([1, total, current]);
        for (const delta of [-1, 1]) {
          const page = current + delta;
          if (page >= 1 && page <= total) shown.add(page);
        }
        return [...shown].sort((a, b) => a - b);
      })();

  const items: PaginationItem[] = [];
  let previous = 0;

  for (const page of pages) {
    const gap = page - previous;
    if (previous !== 0) {
      if (gap === 2) {
        const missed = previous + 1;
        items.push({ kind: "page", page: missed, href: pageHref(missed), current: false });
      } else if (gap > 2) {
        items.push({ kind: "gap" });
      }
    }
    items.push({ kind: "page", page, href: pageHref(page), current: page === current });
    previous = page;
  }

  return items;
}
