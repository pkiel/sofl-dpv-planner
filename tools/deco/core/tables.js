// Pragmatic tables: a grid of depths and bottom times, each dive's stops condensed into a few rows with the same
// total time. Pure functions, no DOM. Patrick's rules, ported from his deco table builder.
import { ata } from "../../../shared/core/min-gas.js";
import { sameGas, STOP, SWITCH } from "./engine.js";
import { climbCuft, gasAt, gasSteps, minGasCuft, scheduleRows, startPlanning, stopMinutes } from "./plan.js";
import { gasLabel } from "./setup.js";

// The cards are always made of 10 ft stops with the last one at 20 ft.
const LAST_STOP = 20;
const STEP = 10;
const MAIN_BAND = [70, 30];
const BAND_SPACING = 50; // 120-80, 170-130, 220-180...

const sum = values => [...values].reduce((total, v) => total + v, 0);
const uniqueGases = gases => gases.filter((g, i) => g && gases.findIndex(other => sameGas(other, g)) === i);

/** Stop depths of the k-th band that are shallower than the bottom, deepest first. 0 is 70-30. */
function bandDepths(k, bottom) {
  const [top, last] = MAIN_BAND.map(depth => depth + k * BAND_SPACING);
  const depths = [];
  for (let depth = top; depth >= last; depth -= STEP) if (k === 0 || depth < bottom) depths.push(depth);
  return depths;
}

/**
 * Condenses stops (depth -> minutes) into rows [{ label, depths, each }], deepest first, `each` being the minutes at
 * every one of the depths. 70-30 is always there; a deeper band is used when more than deepLimit minutes are deeper
 * than the band below it. Minutes that don't divide evenly move to the next band up, and in the end to 20 ft.
 */
export function pragmaticRows(stops, bottom, deepLimit) {
  const between = (from, below) => sum([...stops].filter(([d]) => d >= from && d < below).map(([, min]) => min));
  const bands = [bandDepths(0, bottom)];
  for (;;) {
    const depths = bandDepths(bands.length, bottom);
    if (!depths.length || between(bands.at(-1)[0] + 1e-6, Infinity) <= deepLimit) break;
    bands.push(depths);
  }
  const rows = [];
  let carry = 0;
  for (let i = bands.length - 1; i >= 0; i--) {
    const depths = bands[i];
    const from = i > 0 ? depths.at(-1) : LAST_STOP + 1e-6;
    const total = between(from, bands[i + 1]?.at(-1) ?? Infinity) + carry;
    const label = depths.length > 1 ? `${depths[0]}-${depths.at(-1)}` : `${depths[0]}`;
    rows.push({ label, depths, each: Math.floor(total / depths.length) });
    carry = total % depths.length;
  }
  rows.push({ label: `${LAST_STOP}`, depths: [LAST_STOP], each: between(0, LAST_STOP + 1e-6) + carry });
  return rows;
}

/**
 * The gas at each depth of a band. A band is done on one gas, so stops just below a deco gas's switch count as that
 * gas too.
 */
function bandGases(steps, depths) {
  const gases = depths.map(depth => gasAt(steps, depth));
  const deco = gases.find(g => g && !sameGas(g, steps[0]?.gas));
  return gases.map(g => (deco && sameGas(g, steps[0].gas) ? deco : g));
}

/** The depth travel is already counted from in the stop times: the first stop, or a switch just before it. */
function firstCountedDepth(plan, bottom) {
  const stopDepths = new Set(plan.segments.filter(s => s.type === STOP).map(s => s.endDepth));
  const rows = scheduleRows(plan).filter(s => s.endDepth < bottom - 1e-6);
  const first = rows.findIndex(s => (s.type === STOP || s.type === SWITCH) && stopDepths.has(s.endDepth));
  if (first < 0) return 0;
  const before = rows[first - 1];
  return before?.type === SWITCH && !stopDepths.has(before.endDepth) ? before.endDepth : rows[first].endDepth;
}

/**
 * One depth's table: { depth, minGas, times, rows: [{ name, gas, kind, cells }] }. A cell is { text, mark }.
 * minGas is null when it isn't shown, or when it changes with bottom time and has its own row.
 */
function buildBlock(setup, options, depth, plans, withGas) {
  const { times, deepLimit, smallBottle, largeBottle, fastRate, slowRate } = options;
  const planned = plans.filter(Boolean);
  const steps = withGas && planned.length ? gasSteps(planned.at(-1), depth) : [];
  const backGas = steps[0]?.gas ?? null;
  const climb = backGas ? climbCuft(depth, steps, setup.sacBottom) : 0;

  const schedules = plans.map(plan => {
    const stops = plan ? stopMinutes(plan) : new Map();
    return stops.size ? pragmaticRows(stops, depth, deepLimit) : null;
  });
  const bands = [];
  for (const row of schedules.flatMap(rows => rows || [])) {
    if (!bands.some(b => b.label === row.label))
      bands.push({ label: row.label, gases: bandGases(steps, row.depths), ...row });
  }
  bands.sort((a, b) => b.depths[0] - a.depths[0]);
  const cells = Object.fromEntries([...bands.map(b => b.label), "Deco", "Run Time", "MG"].map(name => [name, []]));

  plans.forEach((plan, i) => {
    if (!plan) return Object.values(cells).forEach(row => row.push({ text: "–" }));
    const each = label => schedules[i]?.find(r => r.label === label)?.each ?? 0;
    const deco = sum(bands.map(b => each(b.label) * b.depths.length));

    let backStops = 0;
    const needs = []; // deco gases with their volume and the shallowest row they're used on
    for (const band of bands) {
      band.depths.forEach((stop, k) => {
        const gas = band.gases[k];
        const cuft = each(band.label) * ata(stop) * setup.sacDeco;
        if (!gas || !cuft) return;
        if (sameGas(gas, backGas)) return (backStops += cuft);
        let need = needs.find(n => sameGas(n.gas, gas));
        if (!need) needs.push((need = { gas, cuft: 0 }));
        need.cuft += cuft;
        need.label = band.label;
      });
    }
    const marked = test => needs.filter(n => test(Math.ceil(n.cuft - 1e-9))).map(n => n.label);
    const circles = marked(cuft => cuft <= smallBottle);
    const diamonds = marked(cuft => cuft > largeBottle);
    for (const { label } of bands) {
      const mark = diamonds.includes(label) ? "diamond" : circles.includes(label) ? "circle" : null;
      cells[label].push({ text: schedules[i] ? `${each(label)}` : "", mark });
    }

    const travel = deco ? (depth - firstCountedDepth(plan, depth)) / fastRate + LAST_STOP / slowRate : depth / fastRate;
    cells.Deco.push({ text: `${deco}` });
    cells["Run Time"].push({ text: `${Math.ceil(times[i] + deco + travel - 1e-9)}` });
    cells.MG.push({ text: `${minGasCuft(climb + backStops, setup.ccr)}` });
  });

  const rows = bands.map(({ label, gases }) => {
    const used = uniqueGases(gases);
    const last = used.at(-1);
    return {
      name: label,
      cells: cells[label],
      gas: used.map(gasLabel).join("/"),
      kind: last && !sameGas(last, backGas) ? gasKind(last) : null
    };
  });
  rows.push({ name: "Deco", cells: cells.Deco }, { name: "Run Time", cells: cells["Run Time"] });
  const amounts = new Set(cells.MG.map(c => c.text).filter(text => text !== "–"));
  if (backGas && amounts.size > 1) rows.push({ name: "MG", cells: cells.MG, gas: gasLabel(backGas) });
  return { depth, times, rows, minGas: backGas && amounts.size === 1 ? [...amounts][0] : null };
}

const gasKind = gas => (gas.o2 >= 0.995 ? "oxygen" : gas.he > 0 ? "trimix" : "nitrox");

/**
 * The tables for the setup's first dive gases: [{ header, footer, withGas, blocks }], one for open circuit, or the
 * loop and/or bailout for CCR. options comes from readTables().
 */
export function pragmaticTables(setup, options) {
  const { ccr, config, dives, diluentIsBailout } = setup;
  const cardSetup = { ...setup, config: { ...config, decoStep: STEP, lastStop: LAST_STOP } };
  const [dive] = dives;

  const grid = bailout =>
    options.depths.map(depth =>
      options.times.map(minutes => {
        const { planner, engineDive } = startPlanning(cardSetup);
        try {
          return planner.addDive(engineDive({ ...dive, levels: [{ depth, minutes }] }, bailout));
        } catch {
          return null; // not enough time to get down there
        }
      })
    );
  const table = (header, plans, withGas) => ({
    ...{ header, withGas, footer: `GF ${Math.round(config.gfLow * 100)}/${Math.round(config.gfHigh * 100)}` },
    blocks: options.depths.map((depth, i) => buildBlock(cardSetup, options, depth, plans[i], withGas))
  });
  const names = gases => gases.map(gasLabel).join("; ");

  if (!ccr) {
    return [table(`BG: ${gasLabel(dive.bottomGas)}   Deco: ${names(dive.decoGases) || "none"}`, grid(false), true)];
  }
  const loop = `Dil: ${gasLabel(dive.bottomGas)}  SP ${config.highSetpoint}`;
  const bailoutGases = [...(diluentIsBailout ? [dive.bottomGas] : []), ...dive.decoGases];
  return [
    options.print !== "bailout" && table(`CCR loop - ${loop}`, grid(false), false),
    options.print !== "loop" && table(`${loop}   Bailout: ${names(bailoutGases)}`, grid(true), true)
  ].filter(Boolean);
}
