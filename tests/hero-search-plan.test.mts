import assert from "node:assert/strict";
import test from "node:test";
import { heroSearchTurn } from "../lib/hero-search-plan.ts";

const ids = Array.from({ length: 15 }, (_, index) => `title-${index}`);

test("heroSearchTurn handles empty lists, zero budget and full coverage", () => {
  assert.deepEqual(heroSearchTurn({ ids: [], cycle: 3, budget: 8 }), []);
  assert.deepEqual(heroSearchTurn({ ids, cycle: 3, budget: 0 }), []);
  assert.deepEqual(heroSearchTurn({ ids, cycle: 3, budget: -2 }), []);
  assert.deepEqual(heroSearchTurn({ ids, cycle: 3, budget: 99 }), ids);
  assert.deepEqual(heroSearchTurn({ ids: ["a"], cycle: 0, budget: 1 }), ["a"]);
});

test("heroSearchTurn rotates the search window over 48h cycles", () => {
  const budget = 8;
  const seen = new Set<string>();
  const first = heroSearchTurn({ ids, cycle: 0, budget });
  assert.deepEqual(first, ids.slice(0, 8));
  for (const id of first) seen.add(id);

  const second = heroSearchTurn({ ids, cycle: 1, budget });
  assert.equal(second.length, budget);
  assert.equal(new Set(second).size, budget);
  assert.deepEqual(second, [
    ...ids.slice(8),
    ids[0],
  ]);
  for (const id of second) seen.add(id);

  // Across two 48h cycles every open slide gets a search turn.
  assert.equal(seen.size, ids.length);
});

test("heroSearchTurn is deterministic per cycle and wraps cleanly", () => {
  const a = heroSearchTurn({ ids, cycle: 42, budget: 8 });
  const b = heroSearchTurn({ ids, cycle: 42, budget: 8 });
  assert.deepEqual(a, b);
  assert.equal(a.length, 8);
  assert.equal(new Set(a).size, 8);
  for (const id of a) assert.ok(ids.includes(id));
  // Fractional cycles are floored, not treated as NaN.
  assert.deepEqual(heroSearchTurn({ ids, cycle: 1.9, budget: 3 }), heroSearchTurn({ ids, cycle: 1, budget: 3 }));
});
