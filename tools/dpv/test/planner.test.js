import assert from "node:assert/strict";
import { test } from "node:test";
import { climbOut } from "../../../shared/core/min-gas.js";
import {
  ascent,
  completePlan,
  DEFAULT_PLAN,
  gaugeReading,
  manualShape,
  requirements,
  reserveAt
} from "../core/planner.js";
import { newTank, parseMix } from "../../../shared/core/tanks.js";

const near = (actual, expected, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not close to ${expected}`);
const plan = changes => ({ ...DEFAULT_PLAN, currentKn: 0, currentMode: "none", ...changes });
const planned = p => requirements(p, manualShape(p));

test("deco ascent is 30 ft/min to half the max depth, then 10 ft/min", () => {
  near(ascent(100, 0).min, 50 / 30 + 5);
  assert.deepEqual(ascent(30, 30), { min: 0, ataMin: 0 });
});

test("min gas is two divers: solve at depth, climb to the surface, and the tow to shore", () => {
  const p = plan({ depthFt: 66 });
  // 1.5 cu ft/min for both. Solve 1 min and climb 66 ft at 10 ft/min, all at 33 ft (2 ATA). Tow: 10 min at 2 ATA.
  const reserve = reserveAt(p, 1000);
  near(reserve.cuft, 1.5 * (7.6 * 2 + 10 * 2));
  near(reserve.rideCuft, 30);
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

const air80 = newTank("back", "al80", { o2: 21 });
const ean50 = newTank("deco", "al40", { o2: 50 });
const oxygen = newTank("deco", "al40", { o2: 100 });

test("stages are breathed before back gas", () => {
  const p = plan({ tanks: [air80, newTank("stage", "al80", { o2: 21 })] });
  assert.equal(gaugeReading(p, 154.8), "stage at 3000 psi, back gas full");
  assert.equal(gaugeReading(p, 38.7), "stage used, back gas at 1500 psi");
});

test("with EAN50, min gas stops at 70 ft and each diver rides home on their own deco gas", () => {
  const p = plan({ depthFt: 132, tanks: [air80, ean50] });
  // Two divers: 1 min to solve, 6.2 min climb and 1 min to switch, all at 101 ft.
  const { cuft, deco } = reserveAt(p, 1000);
  near(cuft, 1.5 * 8.2 * (101 / 33 + 1));
  assert.equal(deco.switchFt, 70);
  // One diver: 4 ft at 30 ft/min, 66 to 33 ft at 10 ft/min, then 10 min at 2 ATA.
  near(deco.needCuft, 0.75 * ((4 / 30) * (68 / 33 + 1) + 3.3 * 2.5 + 20));
  near(deco.haveCuft, 40);
});

test("with only oxygen, min gas goes to 20 ft and the ride home is there", () => {
  const p = plan({ depthFt: 66, tanks: [air80, oxygen] });
  const reserve = reserveAt(p, 1000);
  assert.equal(reserve.deco.switchFt, 20);
  assert.equal(reserve.rideDepthFt, 20);
  near(reserve.cuft, 1.5 * climbOut(66, 20, 2).ataMin);
});

test("190 ft with EAN50 is 14 min at an average of 130 ft", () => {
  const tanks = [newTank("back", "d-al40", { o2: 18, he: 45 }), ean50];
  const p = plan({ rig: "ccr", depthFt: 190, tanks });
  const { cuft, climb } = reserveAt(p, 0);
  assert.deepEqual([climb.min, climb.avgFt], [14, 130]);
  near(cuft, 14 * (130 / 33 + 1) * 0.75);
  assert.equal(gaugeReading(p, cuft), "1950 psi");
});

test("the deepest deco gas sets the switch, and bailout follows it too", () => {
  const p = plan({ depthFt: 132, tanks: [air80, oxygen, ean50] });
  assert.equal(reserveAt(p, 0).deco.switchFt, 70);
  near(reserveAt({ ...p, rig: "ccr" }, 0).cuft, reserveAt(p, 0).cuft / 2);
});

test("deco gas isn't counted as gas for the dive, and a short deco bottle is flagged", () => {
  const { gas, warnings } = planned(plan({ depthFt: 60, plannedOutYd: 2000, tanks: [air80, ean50] }));
  near(gas.haveCuft, 77.4);
  assert.ok(warnings.some(w => w.text.startsWith("Deco gas:")));
});

test("custom mixes: O2 % for nitrox, O2/He for trimix", () => {
  assert.deepEqual(parseMix("32"), { o2: 32, he: 0 });
  assert.deepEqual(parseMix(" 18 / 45 "), { o2: 18, he: 45 });
  for (const bad of ["", "18/", "60/60", "0", "abc"]) assert.equal(parseMix(bad), null);
});

test("plans saved before the tank list keep their cylinders, stages and deco gases", () => {
  const old = { cylId: "d-lp85", cylCuft: 170, cylRatedPsi: 2640, startPsi: 2400, o2Pct: 32, stageCount: 1 };
  const gases = [
    { name: "Air", o2: 21, he: 0, cyl: "AL80", role: "Back gas" },
    { name: "EAN50", o2: 50, he: 0, cyl: "al40", role: "Back gas" } // phones couldn't pick Deco
  ];
  assert.deepEqual(
    completePlan(old, gases).tanks.map(t => [t.use, t.o2, t.cylId, t.startPsi]),
    [
      ["back", 32, "d-lp85", 2400],
      ["stage", 32, "al80", 3000],
      ["deco", 50, "al40", 3000]
    ]
  );
});
