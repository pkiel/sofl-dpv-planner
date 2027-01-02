import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compactSegments, DivePlanner } from "../core/engine.js";

const METRIC = {
  ...{ units: "m", gfLow: 0.3, gfHigh: 0.7, ascentRate: 5, descentRate: 5, decoStep: 3, lastStop: 3, maxEnd: 30 },
  ...{ lowSetpoint: 0.7, highSetpoint: 1.2 }
};
const near = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`);
const runtime = plan => plan.segments.reduce((sum, s) => sum + s.minutes, 0);

// From Abysner's DivePlannerTest.kt
const reference = JSON.parse(readFileSync(new URL("abysner-reference.json", import.meta.url), "utf8"));
for (const { name, config, dive, cns, otu, rows } of reference) {
  test(`Abysner ${name}`, () => {
    const plan = new DivePlanner({ ...METRIC, ...config }).addDive(dive);
    const actual = compactSegments(plan.segments).map(
      s => `${s.type} ${s.startDepth}>${s.endDepth} ${s.minutes}min ${s.gas.o2}/${s.gas.he} ${s.setpoint ?? "oc"}`
    );
    assert.deepEqual(actual, rows);
    near(plan.cns, cns, 1e-3);
    near(plan.otu, otu, 1e-3);
  });
}

test("a repetitive dive starts with the gas left from the last one (Abysner SurfaceIntervalTest.kt)", () => {
  const planner = new DivePlanner({ ...METRIC, salinity: "fresh", gfLow: 0.85, gfHigh: 0.85 });
  const dive = { levels: [{ depth: 30, minutes: 30 }], gas: { o2: 0.21, he: 0 } };
  assert.equal(runtime(planner.addDive(dive)), 45);
  planner.addSurfaceInterval(30);
  assert.equal(runtime(planner.previewDive(dive)), 65);
  assert.equal(runtime(planner.addDive(dive)), 65, "a preview leaves nothing behind");
});
