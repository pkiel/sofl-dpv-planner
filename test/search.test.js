import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIndex, searchIndex } from "../js/core/search.js";

test("a wreck is listed from the first letters of its name", () => {
  const index = buildIndex([{ name: "Mystic Isle" }, { name: "Orion" }]);
  for (const typed of ["my", "mystic", "Mystic I"]) {
    assert.deepEqual(
      searchIndex(index, typed).map(r => r.name),
      ["Mystic Isle"]
    );
  }
});

test("every reef in a long numbered series is listed", () => {
  const index = buildIndex(Array.from({ length: 30 }, (_, i) => ({ name: `Eternal Reef #${i + 1}` })));
  assert.equal(searchIndex(index, "eternal").length, 30);
});
