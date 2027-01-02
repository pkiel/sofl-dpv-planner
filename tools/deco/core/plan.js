// Plans the dives in a setup, and works out the gas they need. Pure functions, no DOM. Depths in feet, gas in cu ft.
import { ata, climbOut } from "../../../shared/core/min-gas.js";
import { compactSegments, DESCENT, DivePlanner, sameGas, segmentPpO2, STOP, SWITCH } from "./engine.js";
import { gasLabel, usualSwitchFt } from "./setup.js";

const PROBLEM_MIN = 1;
const SWITCH_MIN = 1;

/** A planner for the setup, and its dive's gases with their switch depths. */
export function startPlanning(setup) {
  const planner = new DivePlanner(setup.config);
  const withSwitch = gas => {
    const ft = setup.usualSwitches ? usualSwitchFt(gas) : null;
    return ft === null ? gas : { ...gas, switchAmb: planner.toAmbient(ft) + 1e-6 };
  };
  const engineDive = ({ bottomGas, decoGases, levels }, bailout = false) => ({
    ...{ levels, bailout, gas: bottomGas, ccr: setup.ccr },
    decoGases: [...(!setup.ccr || setup.diluentIsBailout ? [bottomGas] : []), ...decoGases.map(withSwitch)]
  });
  return { planner, engineDive };
}

/** Deepest stop a gas is switched to at. Oxygen-poor gases that are fine at any depth give Infinity. */
export function switchDepth(setup, gas) {
  const usual = setup.usualSwitches ? usualSwitchFt(gas) : null;
  if (usual !== null) return usual;
  const planner = new DivePlanner(setup.config);
  const { decoStep, maxPpO2 } = setup.config;
  const limit = planner.toDepth(maxPpO2 / gas.o2 + 0.05); // the engine's tolerance
  return Math.floor(limit / decoStep + 1e-9) * decoStep;
}

/**
 * Every dive in order, each starting with what the last one left in the tissues.
 * Returns [{ plan, bailout, needs }] with plan on the loop for CCR. bailout is null on open circuit.
 * A CCR bailout is at the end of the last level, and the dives after it assume it wasn't needed.
 */
export function planDives(setup) {
  const { planner, engineDive } = startPlanning(setup);
  return setup.dives.map((dive, i) => {
    try {
      planner.addSurfaceInterval(dive.surfaceMin);
      const needs = gasNeeds(setup, dive, levels => planner.previewDive(engineDive({ ...dive, levels }, setup.ccr)));
      const bailout = setup.ccr ? planner.previewDive(engineDive(dive, true)) : null;
      return { plan: planner.addDive(engineDive(dive)), bailout, needs };
    } catch (err) {
      throw new Error(setup.dives.length > 1 ? `Dive ${i + 1}: ${err.message}` : err.message, { cause: err });
    }
  });
}

// ---------- Schedules ----------
/** Gas breathed during a segment. A switch counts as time on the new gas. */
const withBreathed = segments =>
  segments.map((s, i) => ({ ...s, breathed: s.type === SWITCH ? (segments[i + 1]?.gas ?? s.gas) : s.gas }));

/** The plan as rows with running time. foldTravel puts the travel between stops into the stops. */
export function scheduleRows(plan, foldTravel = true) {
  let runtime = 0;
  return compactSegments(withBreathed(plan.segments), foldTravel).map(s => ({ ...s, runtime: (runtime += s.minutes) }));
}

/** Map of stop depth to minutes, each with the travel from the stop before it and any gas switch there. */
export function stopMinutes(plan) {
  const ascent = { segments: plan.segments.slice(plan.ascentFrom) };
  const stopDepths = new Set(ascent.segments.filter(s => s.type === STOP).map(s => s.endDepth));
  const minutes = new Map();
  for (const s of scheduleRows(ascent)) {
    if ((s.type === STOP || s.type === SWITCH) && stopDepths.has(s.endDepth))
      minutes.set(s.endDepth, (minutes.get(s.endDepth) || 0) + s.minutes);
  }
  return minutes;
}

const sum = values => [...values].reduce((total, v) => total + v, 0);
const runtimeOf = segments => sum(segments.map(s => s.minutes));

/** Run time, time to surface from the end of the last level, stop total and oxygen exposure. */
export function planTotals(plan) {
  const runtime = runtimeOf(plan.segments);
  const tts = runtimeOf(plan.segments.slice(plan.ascentFrom));
  return { runtime, tts, deco: sum(stopMinutes(plan).values()), cns: plan.cns, otu: plan.otu };
}

// ---------- Gas ----------
/** [{ depth, gas }] from the deepest: the open-circuit gas an ascent starts on, then each switch. */
export function gasSteps(plan, depth) {
  const steps = [];
  const ascent = plan.segments.slice(plan.ascentFrom);
  const first = plan.segments[plan.ascentFrom - 1];
  for (const s of first.setpoint === null ? [first, ...ascent] : ascent) {
    if (!sameGas(s.gas, steps.at(-1)?.gas)) steps.push({ depth: Math.min(s.startDepth, depth), gas: s.gas });
  }
  return steps;
}

/** The gas breathed at a depth on the way up. */
export const gasAt = (steps, depth) => steps.findLast(s => s.depth >= depth - 1e-6)?.gas ?? null;

/**
 * Min gas before rounding, for one diver: a minute to solve the problem, the climb at 10 ft/min to the next gas
 * (with a minute to switch) or the surface, at the average of the two depths. Same as the DPV planner.
 */
export function climbCuft(depth, steps, sac) {
  const next = steps[1]?.depth ?? 0;
  return sac * climbOut(depth, next, PROBLEM_MIN + (next > 0 ? SWITCH_MIN : 0)).ataMin;
}

/** Two divers share min gas on open circuit. A rebreather diver bails out alone. */
export const minGasCuft = (oneDiver, ccr) => Math.ceil(oneDiver - 1e-9) * (ccr ? 1 : 2);

/** Min gas and deco gas for leaving the bottom at the end of `plan`, with the stops as planned. */
function ascentNeeds(setup, plan, depth) {
  const steps = gasSteps(plan, depth);
  const backGas = steps[0].gas;
  let oneDiver = climbCuft(depth, steps, setup.sacBottom);
  for (const [stop, minutes] of stopMinutes(plan)) {
    if (sameGas(gasAt(steps, stop), backGas)) oneDiver += minutes * ata(stop) * setup.sacDeco;
  }
  const deco = new Map(steps.slice(1).map(({ gas }) => [gasKey(gas), { gas, cuft: 0 }]));
  for (const s of withBreathed(plan.segments.slice(plan.ascentFrom))) {
    const entry = deco.get(gasKey(s.breathed));
    if (entry) entry.cuft += s.minutes * ata((s.startDepth + s.endDepth) / 2) * setup.sacDeco;
  }
  return { backGas, minGas: minGasCuft(oneDiver, setup.ccr), deco };
}
const gasKey = gas => `${gas.o2}/${gas.he}`;

/**
 * Gas for a dive: { backGas, minGas, deco: [{ gas, cuft }], bottomCuft, problems }.
 * minGas: climbCuft() plus any deco stops on that gas. deco: every minute from the switch to that gas on, one diver.
 * bottomCuft: back gas breathed up to the end of the last level, or null on the loop.
 * With several levels, min gas and deco gas cover leaving from the end of any of them.
 */
function gasNeeds(setup, dive, previewTo) {
  const plans = dive.levels.map((_, i) => previewTo(dive.levels.slice(0, i + 1)));
  const exits = plans.map((plan, i) => ascentNeeds(setup, plan, dive.levels[i].depth));
  const last = exits.at(-1);
  const deco = new Map();
  for (const { deco: needed } of exits) {
    for (const [key, { gas, cuft }] of needed) deco.set(key, { gas, cuft: Math.max(cuft, deco.get(key)?.cuft ?? 0) });
  }
  const plan = plans.at(-1);
  const bottom = plan.segments.slice(0, plan.ascentFrom);
  return {
    backGas: last.backGas,
    problems: gasProblems(plans),
    minGas: Math.max(...exits.map(e => e.minGas)),
    deco: [...deco.values()].map(d => ({ ...d, cuft: Math.ceil(d.cuft - 1e-9) })).sort((a, b) => a.gas.o2 - b.gas.o2),
    bottomCuft: setup.ccr
      ? null
      : Math.ceil(sum(bottom.map(s => s.minutes * ata((s.startDepth + s.endDepth) / 2))) * setup.sacBottom - 1e-9)
  };
}

/** Depth and ceiling through the dive, minute by minute, for the chart. */
export function profilePoints(plan) {
  let minute = 0;
  const start = { minute, depth: 0, ceiling: 0, gas: plan.segments[0].gas, setpoint: plan.segments[0].setpoint };
  const points = withBreathed(plan.segments).map(s => ({
    ...{ minute: (minute += s.minutes), depth: s.endDepth, ceiling: s.ceiling, gas: s.breathed, setpoint: s.setpoint }
  }));
  return [start, ...points];
}

const MAX_BOTTOM_PPO2 = 1.45; // 1.4, with room for salt water
const MAX_ASCENT_PPO2 = 1.7; // 35/25 at 120 ft is 1.64
const MIN_PPO2 = 0.16;

/** What's wrong with breathing these gases at these depths, as sentences. The engine plans them regardless. */
export function gasProblems(plans) {
  const worst = new Map(); // gas name -> where it's furthest out of range
  for (const plan of plans) {
    withBreathed(plan.segments).forEach((s, i) => {
      if (s.setpoint !== null) return;
      const ppO2 = segmentPpO2({ ...s, gas: s.breathed });
      const rich = ppO2 > (i < plan.ascentFrom ? MAX_BOTTOM_PPO2 : MAX_ASCENT_PPO2);
      const lean = ppO2 < MIN_PPO2 && s.type !== DESCENT; // the form already says how shallow a lean gas is good for
      const gas = gasLabel(s.breathed);
      const depth = Math.max(s.startDepth, s.endDepth);
      if ((rich || lean) && !(worst.get(gas)?.depth >= depth)) worst.set(gas, { depth, ppO2, lean });
    });
  }
  return [...worst].map(([gas, { depth, ppO2, lean }]) => {
    const problem = lean ? "too lean to breathe" : "too rich to breathe safely";
    return `${gas} is ${ppO2.toFixed(2)} ppO2 at ${Math.round(depth)} ft, ${problem}.`;
  });
}
