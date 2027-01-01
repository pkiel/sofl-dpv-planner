import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { mergeCountyCatalog } from "../js/services/gis.js";

const { corrections, reefs } = JSON.parse(
  readFileSync(new URL("../data/miami_dade_reefs.json", import.meta.url), "utf8")
);

test("county reefs are named once and sit off Miami-Dade", () => {
  assert.equal(new Set(reefs.map(r => r.name)).size, reefs.length);
  for (const { name, lat, lon, type } of [...reefs, ...corrections.map(c => ({ ...c, type: "corrected" }))]) {
    assert.ok(lat > 25.2 && lat < 25.99 && lon > -80.25 && lon < -80.05, `${name}: ${lat}, ${lon}`);
    assert.ok(type, name);
  }
});

test("county corrections move only the matching state reefs", () => {
  const state = [
    { deployId: "A", name: "Moved", lat: 1, lon: 1, depthFt: 1 },
    { deployId: "B", name: "Kept", lat: 2, lon: 2, depthFt: 2 }
  ];
  const fix = { deployId: "A", lat: 3, lon: 3, depthFt: 30 };
  const [moved, kept, added] = mergeCountyCatalog(state, {
    source: "County",
    corrections: [fix],
    reefs: [{ name: "New" }]
  });
  assert.deepEqual([moved.name, moved.lat, moved.lon, moved.depthFt], ["Moved", 3, 3, 30]);
  assert.equal(kept, state[1]);
  assert.equal(added.source, "County");
});

test("hand-entered wrecks are in the built wreck list", () => {
  const read = file => JSON.parse(readFileSync(new URL(`../data/${file}`, import.meta.url), "utf8"));
  const { wrecks } = read("wrecks.json");
  for (const wreck of read("wrecks_extra.json")) {
    assert.deepEqual(
      wrecks.find(w => w.name === wreck.name),
      wreck
    );
  }
});
