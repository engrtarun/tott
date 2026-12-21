import assert from "node:assert/strict";
import test from "node:test";
import { heroArtworkTargets } from "../lib/hero-artwork-plan.ts";

const items = [
  { id: "has", poster: "/api/artwork/hero/has.jpg" },
  { id: "missing-1" },
  { id: "missing-2" },
  { id: "missing-3" },
  { id: "missing-4" },
];

test("heroArtworkTargets caps attempts, not successes", () => {
  assert.deepEqual(
    heroArtworkTargets(items, 1).map((item) => item.id),
    ["missing-1"],
  );
  assert.deepEqual(
    heroArtworkTargets(items, 3).map((item) => item.id),
    ["missing-1", "missing-2", "missing-3"],
  );
  assert.deepEqual(heroArtworkTargets(items, 99).map((item) => item.id), [
    "missing-1",
    "missing-2",
    "missing-3",
  ]);
});

test("heroArtworkTargets clamps zero, negatives, fractions and NaN", () => {
  assert.deepEqual(heroArtworkTargets(items, 0), []);
  assert.deepEqual(heroArtworkTargets(items, -2), []);
  assert.deepEqual(
    heroArtworkTargets(items, 1.9).map((item) => item.id),
    ["missing-1"],
  );
  assert.deepEqual(
    heroArtworkTargets(items, Number.NaN).map((item) => item.id),
    ["missing-1"],
  );
});
