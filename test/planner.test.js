import assert from "node:assert/strict";
import { test } from "node:test";
import { ascent, DEFAULT_PLAN, gaugeReading, manualShape, requirements, reserveAt } from "../js/core/planner.js";

const near = (actual, expected, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not close to ${expected}`);
const plan = changes => ({ ...DEFAULT_PLAN, currentKn: 0, currentMode: "none", ...changes });
const planned = p => requirements(p, manualShape(p));

test("ascent is 30 ft/min to half the max depth, then 10 ft/min", () => {
  near(ascent(100, 0).min, 50 / 30 + 5);
  assert.deepEqual(ascent(30, 30), { min: 0, ataMin: 0 });
});

test("min gas is two divers: solve at depth, climb to 33 ft, tow to shore", () => {
  const p = plan({ depthFt: 66 });
  // 1.5 cu ft/min for both. Solve: 1 min at 3 ATA. Climb 66 to 33 ft: 1.1 min at 2.5 ATA. Tow: 10 min at 2 ATA.
  const reserve = reserveAt(p, 1000);
  near(reserve.cuft, 1.5 * (3 + 1.1 * 2.5 + 10 * 2));
  assert.equal(reserve.kind, "minGas");
});

test("rebreather bailout is the same profile for one diver", () => {
  const p = plan({ depthFt: 66 });
  near(reserveAt({ ...p, rig: "ccr" }, 1000).cuft, reserveAt(p, 1000).cuft / 2);
});

test("a boat drift dive needs a direct ascent, whatever the distance", () => {
  const p = plan({ depthFt: 66, drift: true });
  assert.equal(reserveAt(p, 0).cuft, reserveAt(p, 5000).cuft);
});

test("battery and gas shortfalls are reported, not capped", () => {
  const { battery, gas, warnings } = planned(plan({ plannedOutYd: 3000 }));
  near(battery.needMin, 18000 / 175);
  assert.equal(battery.ok, false);
  assert.equal(gas.ok, false);
  assert.deepEqual(
    warnings.map(w => w.level),
    ["danger", "danger"]
  );
});

test("a current faster than the scooter is flagged", () => {
  const { warnings } = planned(plan({ currentKn: 3, currentMode: "against_out" }));
  assert.match(warnings[0].text, /may not make it back/);
});

test("stages are breathed before back gas", () => {
  const p = plan({ stageCount: 1 });
  assert.equal(gaugeReading(p, 154.8), "stage at 3000 psi, back gas full");
  assert.equal(gaugeReading(p, 38.7), "stage used, back gas at 1500 psi");
});
