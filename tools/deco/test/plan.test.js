import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { layoutCards } from "../core/card.js";
import { pdfFile } from "../core/pdf.js";
import { planDives, planTotals, stopMinutes } from "../core/plan.js";
import { completeSetup, defaultsFrom, readSetup, readTables } from "../core/setup.js";
import { pragmaticRows, pragmaticTables } from "../core/tables.js";

const CCR = { rig: "ccr", bottomGas: "16/50", decoGases: ["21/35", "50", "100"] };
const OC = { rig: "oc", bottomGas: "15/55", decoGases: ["35/25", "50", "100"] };
const setupFor = ({ rig, ...gases }, levels, extra = {}) =>
  completeSetup({ rig, dives: [{ surfaceMin: 60, ...gases, levels }], ...extra });
const planOne = (gases, depth, minutes, extra) => planDives(readSetup(setupFor(gases, [{ depth, minutes }], extra)))[0];
const near = (actual, expected, tolerance) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`);

// Output of Patrick's Python table builder: [depth, time, min gas, then stops, run time, CNS and OTU of each plan]
const examples = JSON.parse(readFileSync(new URL("example-tables.json", import.meta.url), "utf8"));

for (const [name, gases, plansOf] of [
  ["ccr_110-200", CCR, d => [d.plan, d.bailout]],
  ["oc_1555", OC, d => [d.plan]]
]) {
  test(`schedules and card min gas match the Python tables: ${name}`, () => {
    const rows = examples[name];
    const plan = readSetup(setupFor(gases, [{ depth: 100, minutes: 20 }]));
    const range = { depthFrom: rows[0][0], depthTo: rows.at(-1)[0] };
    const options = readTables({ ...completeSetup().tables, ...range });
    const card = pragmaticTables(plan, options).at(-1);
    for (const [depth, minutes, minGas, ...expected] of rows) {
      plansOf(planOne(gases, depth, minutes)).forEach((p, i) => {
        const [stops, runtime, cns, otu] = expected.slice(i * 4, i * 4 + 4);
        const totals = planTotals(p);
        assert.equal([...stopMinutes(p)].map(stop => stop.join(":")).join(" "), stops, `${depth}/${minutes}`);
        assert.equal(totals.runtime, runtime);
        near(totals.cns, cns, 0.051);
        near(totals.otu, otu, 0.051);
      });
      const block = card.blocks.find(b => b.depth === depth);
      const shown = block.minGas ?? block.rows.at(-1).cells[block.times.indexOf(minutes)].text;
      assert.equal(Number(shown), minGas, `min gas ${depth}/${minutes}`);
    }
  });
}

test("stops are evened out into bands with the same total", () => {
  const rows = pragmaticRows(new Map([[160, 2], [150, 3], [140, 3], [130, 4], [100, 41], [50, 98], [20, 127]]), 280, 5); // prettier-ignore
  assert.deepEqual(
    rows.map(r => [r.label, r.each]),
    [["170-130", 2], ["120-80", 8], ["70-30", 20], ["20", 128]] // prettier-ignore
  );
});

test("min gas is the climb to the next gas plus any stops on back gas, for two divers on open circuit", () => {
  const { needs } = planOne({ rig: "oc", bottomGas: "21/35", decoGases: ["50"] }, 190, 20);
  const backStops = [...stopMinutes(planOne({ rig: "oc", bottomGas: "21/35", decoGases: ["50"] }, 190, 20).plan)]
    .filter(([depth]) => depth > 70)
    .reduce((sum, [depth, minutes]) => sum + minutes * (depth / 33 + 1) * 0.5, 0);
  assert.equal(needs.minGas, 2 * Math.ceil(14 * (130 / 33 + 1) * 0.75 + backStops));
});

test("with no deco gas, min gas goes to the surface", () => {
  const { needs } = planOne({ rig: "oc", bottomGas: "32", decoGases: [] }, 90, 20);
  assert.equal(needs.minGas, 2 * Math.ceil(10 * (45 / 33 + 1) * 0.75));
  assert.deepEqual(needs.deco, []);
});

test("min gas on a multi-level dive covers leaving the deepest level", () => {
  const deep = planOne(OC, 200, 20).needs.minGas;
  const [dive] = planDives(readSetup(setupFor(OC, [{ depth: 200, minutes: 20 }, { depth: 100, minutes: 15 }]))); // prettier-ignore
  assert.equal(dive.needs.minGas, deep);
});

test("says when no gas fits the depth", () => {
  const bailout = planOne({ ...CCR, decoGases: ["50"] }, 200, 20).needs.problems;
  assert.equal(bailout.length, 1);
  assert.match(bailout[0], /^50% is 3\.\d\d ppO2 at 200 ft/);
  assert.deepEqual(planOne(CCR, 180, 30).needs.problems, []);
  assert.deepEqual(planOne(OC, 250, 30).needs.problems, []);
});

test("a second dive needs more deco, and less after a longer interval", () => {
  const deco = surfaceMin => {
    const setup = setupFor(CCR, [{ depth: 150, minutes: 40 }]);
    setup.dives.push({ ...structuredClone(setup.dives[0]), surfaceMin });
    return planDives(readSetup(setup)).map(d => planTotals(d.plan).deco);
  };
  const [[first, soon], [, later]] = [deco(30), deco(240)];
  assert.ok(soon > later && later >= first, `${first} ${soon} ${later}`);
});

test("says what to fix in the form", () => {
  const read =
    (changes, levels = [{ depth: 100, minutes: 20 }]) =>
    () =>
      readSetup(setupFor(OC, levels, changes));
  assert.throws(read({ gfLow: "" }), /GF low must be/);
  assert.throws(read({ gfLow: 90 }), /GF low can't be higher/);
  assert.throws(read({}, [{ depth: "deep", minutes: 20 }]), /Depth must be/);
  assert.throws(() => planOne(OC, 250, 2), /isn't enough time to reach 250 ft/);
  assert.throws(() => readTables({ ...completeSetup().tables, timeStep: 1 }), /bigger step/);
});

test("defaults keep settings but not the extra dives, and old setups get new settings", () => {
  const setup = setupFor(CCR, [{ depth: 150, minutes: 30 }, { depth: 90, minutes: 10 }]); // prettier-ignore
  const defaults = defaultsFrom({ ...setup, gfLow: "40" });
  assert.equal(defaults.gfLow, "40");
  assert.equal(defaults.dives[0].levels.length, 1);
  assert.equal(completeSetup({ tables: { perPage: 3 } }).tables.depthStep, 10);
});

test("the PDF has every page and correct offsets", () => {
  const options = readTables(completeSetup().tables);
  const plan = readSetup(setupFor(CCR, [{ depth: 100, minutes: 20 }]));
  const pages = layoutCards(pragmaticTables(plan, options), options);
  assert.equal(pages.length, 4); // 10 depths, 5 a page, loop and bailout
  const hasKey = page => page.shapes.some(s => s.text === "deco gas fits in 40 cu ft");
  assert.deepEqual(pages.map(hasKey), [false, false, true, true]); // loop cards have no circles
  const file = pdfFile(pages, "cards");
  const start = Number(/startxref\n(\d+)/.exec(file)[1]);
  assert.ok(file.startsWith("xref", start));
  const offsets = [...file.slice(start).matchAll(/(\d{10}) 00000 n/g)].map(m => Number(m[1]));
  offsets.forEach((offset, i) => assert.ok(file.startsWith(`${i + 1} 0 obj`, offset)));
});
