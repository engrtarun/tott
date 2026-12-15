import assert from "node:assert/strict";
import test from "node:test";
import {
  HOME_SECTIONS,
  defaultSectionOrder,
  resolveSectionOrder,
  sectionTags,
} from "../lib/home-sections.ts";

test("registry ids are unique and 'latest' always exists", () => {
  const ids = HOME_SECTIONS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate section ids");
  assert.ok(ids.includes("latest"), "latest must be registered");
});

test("default order is the registry order, Latest Releases last", () => {
  assert.deepEqual(defaultSectionOrder(), [
    "hollywood",
    "apna-haryana",
    "korean",
    "latest",
  ]);
});

test("an admin-saved order wins over the registry order", () => {
  const saved = ["korean", "latest", "hollywood"];
  assert.deepEqual(resolveSectionOrder(saved), [
    "korean",
    "apna-haryana",
    "latest",
    "hollywood",
  ]);
});

test("sections removed from the registry are dropped from a saved order", () => {
  // A saved order that still lists the deleted Maddock/YRF rails.
  const order = resolveSectionOrder(["mhcu", "korean", "yrf-spy", "latest"]);
  assert.deepEqual(order, ["korean", "hollywood", "apna-haryana", "latest"]);
});

test("a section added after the save joins above the Latest strip", () => {
  // Saved before 'hollywood' and 'apna-haryana' existed in the registry.
  const order = resolveSectionOrder(["korean", "latest"]);
  assert.deepEqual(order, ["korean", "hollywood", "apna-haryana", "latest"]);
});

test("a saved order without 'latest' still ends with the Latest strip", () => {
  const order = resolveSectionOrder(["korean", "hollywood"]);
  assert.deepEqual(order, ["korean", "hollywood", "apna-haryana", "latest"]);
});

test("duplicates collapse to the first occurrence", () => {
  assert.deepEqual(resolveSectionOrder(["latest", "korean", "latest"]), [
    "hollywood",
    "apna-haryana",
    "latest",
    "korean",
  ]);
});

test("garbage input falls back to the default order", () => {
  assert.deepEqual(resolveSectionOrder(undefined), defaultSectionOrder());
  assert.deepEqual(resolveSectionOrder(null), defaultSectionOrder());
  assert.deepEqual(resolveSectionOrder("latest"), defaultSectionOrder());
  assert.deepEqual(resolveSectionOrder([42, null, { id: "latest" }]), defaultSectionOrder());
});

test("sectionTags lists only tag-backed sections", () => {
  assert.deepEqual(sectionTags(), ["Hollywood", "Haryanvi", "Korean"]);
  assert.ok(!sectionTags().includes("latest"), "latest has no tag");
});
