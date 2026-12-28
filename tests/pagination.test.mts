import assert from "node:assert/strict";
import test from "node:test";
import {
  PAGE_SIZE,
  pageHref,
  paginationItems,
  slicePage,
  totalPagesFor,
} from "../lib/pagination.ts";

test("totalPagesFor counts pages of 24 and never returns zero", () => {
  assert.equal(totalPagesFor(0), 1);
  assert.equal(totalPagesFor(1), 1);
  assert.equal(totalPagesFor(PAGE_SIZE), 1);
  assert.equal(totalPagesFor(PAGE_SIZE + 1), 2);
  assert.equal(totalPagesFor(125), 6);
});

test("slicePage returns contiguous, non-overlapping pages", () => {
  const items = Array.from({ length: 125 }, (_, i) => i);
  assert.equal(slicePage(items, 1).length, 24);
  assert.equal(slicePage(items, 1)[0], 0);
  assert.equal(slicePage(items, 2)[0], 24);
  const last = slicePage(items, 6);
  assert.equal(last.length, 125 - 5 * PAGE_SIZE);
  assert.equal(slicePage(items, 7).length, 0);
});

test("pageHref: page 1 is the homepage, deeper pages are /page/N", () => {
  assert.equal(pageHref(1), "/");
  assert.equal(pageHref(2), "/page/2");
  assert.equal(pageHref(394), "/page/394");
});

test("small catalogs render every page with no gaps", () => {
  const items = paginationItems(2, 3);
  assert.deepEqual(
    items.map((item) => (item.kind === "gap" ? "…" : item.page)),
    [1, 2, 3],
  );
  assert.equal(items[1].kind === "page" && items[1].current, true);
});

test("the current page's neighbours are shown and the far tail gaps out", () => {
  const items = paginationItems(2, 394);
  assert.deepEqual(
    items.map((item) => (item.kind === "gap" ? "…" : item.page)),
    [1, 2, 3, "…", 394],
  );
});

test("the last page marks itself current and keeps its neighbour", () => {
  const items = paginationItems(394, 394);
  assert.deepEqual(
    items.map((item) => (item.kind === "gap" ? "…" : item.page)),
    [1, "…", 393, 394],
  );
  const current = items.find((item) => item.kind === "page" && item.current);
  assert.ok(current && current.kind === "page" && current.page === 394);
});

test("a single missing page is filled instead of gapped", () => {
  // 1, [2 missing], 3 -> fill 2; 5 -> 10 wide gap stays a gap.
  const items = paginationItems(4, 10);
  assert.deepEqual(
    items.map((item) => (item.kind === "gap" ? "…" : item.page)),
    [1, 2, 3, 4, 5, "…", 10],
  );
});

test("page 1 marks itself current", () => {
  const items = paginationItems(1, 6);
  assert.deepEqual(
    items.map((item) => (item.kind === "gap" ? "…" : item.page)),
    [1, 2, 3, 4, 5, 6],
  );
  const current = items.find((item) => item.kind === "page" && item.current);
  assert.ok(current && current.kind === "page" && current.page === 1);
});
