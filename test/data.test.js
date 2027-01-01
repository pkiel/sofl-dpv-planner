import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const { reefs } = JSON.parse(readFileSync(new URL("../data/miami_dade_reefs.json", import.meta.url), "utf8"));

test("county reefs are named once and sit off Miami-Dade", () => {
  assert.equal(new Set(reefs.map(r => r.name)).size, reefs.length);
  for (const { name, lat, lon, type } of reefs) {
    assert.ok(lat > 25.2 && lat < 25.99 && lon > -80.25 && lon < -80.05, `${name}: ${lat}, ${lon}`);
    assert.ok(type, name);
  }
});
