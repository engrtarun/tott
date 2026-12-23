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
    "christmas",
    "hollywood",
    "apna-haryana",
    "bold-animated-movies",
    "bollywood-classics",
    "korean",
    "next-on-tott",
    "latest",
  ]);
});

test("Bollywood Classics sits directly after Bold Animated Movies", () => {
  const ids = defaultSectionOrder();
  assert.equal(ids.indexOf("bollywood-classics"), ids.indexOf("bold-animated-movies") + 1);
});

test("an admin-saved order wins over the registry order", () => {
  const saved = ["korean", "latest", "hollywood"];
  assert.deepEqual(resolveSectionOrder(saved), [
    "korean",
    "christmas",
    "apna-haryana",
    "bold-animated-movies",
    "bollywood-classics",
    "next-on-tott",
    "latest",
    "hollywood",
  ]);
});

test("sections removed from the registry are dropped from a saved order", () => {
  // A saved order that still lists the deleted Maddock/YRF rails.
  const order = resolveSectionOrder(["mhcu", "korean", "yrf-spy", "latest"]);
  assert.deepEqual(order, [
    "korean",
    "christmas",
    "hollywood",
    "apna-haryana",
    "bold-animated-movies",
    "bollywood-classics",
    "next-on-tott",
    "latest",
  ]);
});

test("a section added after the save joins above the Latest strip", () => {
  // Saved before the Christmas strip and the Hollywood/Haryanvi rails existed.
  const order = resolveSectionOrder(["korean", "latest"]);
  assert.deepEqual(order, [
    "korean",
    "christmas",
    "hollywood",
    "apna-haryana",
    "bold-animated-movies",
    "bollywood-classics",
    "next-on-tott",
    "latest",
  ]);
});

test("a saved order without 'latest' still ends with the Latest strip", () => {
  const order = resolveSectionOrder(["korean", "hollywood"]);
  assert.deepEqual(order, [
    "korean",
    "hollywood",
    "christmas",
    "apna-haryana",
    "bold-animated-movies",
    "bollywood-classics",
    "next-on-tott",
    "latest",
  ]);
});

test("duplicates collapse to the first occurrence", () => {
  assert.deepEqual(resolveSectionOrder(["latest", "korean", "latest"]), [
    "christmas",
    "hollywood",
    "apna-haryana",
    "bold-animated-movies",
    "bollywood-classics",
    "next-on-tott",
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
  assert.deepEqual(sectionTags(), [
    "Christmas",
    "Hollywood",
    "Haryanvi",
    "Bold Animated",
    "Bollywood Classics",
    "Korean",
  ]);
  assert.ok(!sectionTags().includes("latest"), "latest has no tag");
});
