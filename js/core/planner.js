// Gas, battery and bailout math. Pure functions, no DOM.
// Imperial units: feet, ft/min, minutes, psi, cubic feet, knots.
import {
  cylinderName,
  firstDecoSwitch,
  maxOperatingDepth,
  newTank,
  switchDepthFt,
  tankCuft,
  tanksFromOldPlan
} from "./tanks.js";
import { gasName } from "../lib/format.js";

export const FT_PER_MIN_PER_KNOT = 101.269;

const ata = depthFt => depthFt / 33 + 1;
const roundTo50 = psi => Math.max(0, Math.round(psi / 50) * 50);

// ---------- Plan inputs ----------
export const DEFAULT_PLAN = {
  rig: "oc", // "oc" open circuit, "ccr" rebreather (back gas is then the bailout)
  depthFt: 30,
  depthIsManual: false, // false = follows the deepest waypoint
  plannedOutYd: 500, // farthest point from shore when no route is drawn
  dpvSpeedFtMin: 175, // about 2 mph cruise
  burnTimeMin: 60, // run time at that speed
  batteryReservePct: 33, // thirds: 1/3 out, 1/3 back, 1/3 to tow a buddy
  currentKn: 0.5,
  currentMode: "against_out",
  swimSpeedFtMin: 50, // kicking speed if the scooter dies
  tanks: tanksFromOldPlan(), // everything carried, see tanks.js. Starts as one AL80 of air
  reserveMode: "gue", // min gas for a tow home ("gue" is the value saved in existing plans), or "fixed" = reservePsi
  reservePsi: 700,
  towSpeedFtMin: 100, // being towed by a buddy (also the CCR bailout return speed)
  stressSacCuftMin: 0.75, // per diver, while sorting out a problem
  problemMin: 1, // time at depth to sort out the problem before heading home
  sacCuftMin: 0.6,
  setpoint: 1.2, // CCR loop ppO2
  bailoutDepthFt: 33, // climb to 2 ATA for the tow / bailout ride home
  maxRuntimeMin: 0 // 0 = no limit
};
export const TEXT_KEYS = ["rig", "currentMode", "reserveMode"];

/** Saved inputs with defaults filled in. `gases` is the separate gas list older plans kept with the diver. */
export function completePlan(inputs = {}, gases) {
  const tanks = inputs.tanks?.length ? inputs.tanks : tanksFromOldPlan(inputs, gases);
  return { ...DEFAULT_PLAN, ...inputs, tanks };
}

/** Ground speeds (ft/min) out and back, given how the current lines up with the route. */
export function groundSpeeds(speed, currentKn, mode) {
  const current = currentKn * FT_PER_MIN_PER_KNOT;
  switch (mode) {
    case "against_out":
      return { out: speed - current, back: speed + current };
    case "with_out":
      return { out: speed + current, back: speed - current };
    case "cross": {
      const across = speed > current ? Math.sqrt(speed ** 2 - current ** 2) : 0;
      return { out: across, back: across };
    }
    default:
      return { out: speed, back: speed };
  }
}

// ---------- Gas carried ----------
const sum = values => values.reduce((total, v) => total + v, 0);

/**
 * Gas carried for the dive itself, in cu ft: back gas (or bailout) plus stages. Deco gas is counted
 * apart, because it can't be breathed at depth.
 */
export function gasPool(p) {
  const tanksFor = use => p.tanks.filter(t => t.use === use);
  const [backTanks, stageTanks] = [tanksFor("back"), tanksFor("stage")];
  const back = sum(backTanks.map(tankCuft));
  const stage = sum(stageTanks.map(tankCuft));
  return { backTanks, stageTanks, back, stage, total: back + stage, deco: sum(tanksFor("deco").map(tankCuft)) };
}

const cuftPerPsi = tanks => sum(tanks.map(t => t.cuft / t.ratedPsi));

/** What the gauges read with `cuft` left in total, breathing the stages first. */
export function gaugeReading(p, cuft) {
  const { backTanks, stageTanks, back } = gasPool(p);
  const psi = (volume, tanks) => `${roundTo50(volume / cuftPerPsi(tanks))} psi`;
  if (!isFinite(cuft) || !(backTanks.length || stageTanks.length)) return "– psi";
  if (!stageTanks.length) return psi(cuft, backTanks);
  const label = stageTanks.length > 1 ? "stages" : "stage";
  if (cuft < back) return `${label} used, back gas at ${psi(cuft, backTanks)}`;
  return `${label} at ${psi(cuft - back, stageTanks)}${backTanks.length ? ", back gas full" : ""}`;
}

// ---------- Reserve ----------
const CLIMB_FT_MIN = 10;
const GAS_SWITCH_MIN = 1;

/**
 * Min gas or bailout up to `toFt`, as consumption x average ATA x time: `extraMin` to solve the problem (and
 * switch gas) plus the climb at 10 ft/min, all at the average of the two depths.
 */
export function climbOut(maxDepthFt, toFt, extraMin) {
  const avgFt = (maxDepthFt + toFt) / 2;
  const min = extraMin + (maxDepthFt - toFt) / CLIMB_FT_MIN;
  return { min, avgFt, avgAta: ata(avgFt), ataMin: min * ata(avgFt) };
}

/**
 * The deco gas part of the way up. Ascent at 30 ft/min up to half the max depth, then 10 ft/min to `toFt`.
 * Returns the minutes taken and the ATA-minutes breathed (multiply by SAC for cu ft).
 */
export function ascent(maxDepthFt, toFt) {
  const slowBelow = maxDepthFt / 2;
  const segments = [
    [maxDepthFt, Math.max(toFt, slowBelow), 30],
    [Math.min(maxDepthFt, slowBelow), toFt, 10]
  ];
  let min = 0;
  let ataMin = 0;
  for (const [from, to, rate] of segments) {
    if (from <= to) continue;
    const t = (from - to) / rate;
    min += t;
    ataMin += t * ata((from + to) / 2);
  }
  return { min, ataMin };
}

/** A fixed psi reserve in cu ft. With stages, "psi" is a share of all the gas carried. */
function fixedReserveCuft(p) {
  const { backTanks, stageTanks, total } = gasPool(p);
  if (!stageTanks.length) return p.reservePsi * cuftPerPsi(backTanks);
  return (p.reservePsi * total) / (backTanks[0] || stageTanks[0]).startPsi;
}

/**
 * The gas you must still have at `distanceFt` from shore, for depth p.depthFt.
 *
 * Min gas (open circuit): after problemMin at max depth you climb to bailoutDepthFt (2 ATA) and your
 * buddy's scooter tows you home there at towSpeedFtMin. Both divers breathe your gas at the stressed
 * SAC. The slow climb to the surface happens on the way in to shore, so it isn't added.
 * Bailout (CCR): the same profile for one diver.
 * Time at depth and the climb are counted as in climbOut().
 * With a deco gas: back gas only has to reach the switch depth of the first deco gas, plus a minute to switch. From there each
 * diver is on their own deco gas, so `deco` is what one diver needs for the rest of the way home. The ride
 * is never deeper than the switch.
 * Boat drift dives (p.drift): you can surface anywhere, so it is problemMin at max depth, then a direct
 * ascent. Distance doesn't matter.
 */
export function reserveAt(p, distanceFt) {
  const ccr = p.rig === "ccr";
  const homeSpeed = groundSpeeds(p.towSpeedFtMin, p.currentKn, p.currentMode).back;
  const homeMin = homeSpeed > 0 ? distanceFt / homeSpeed : Infinity;
  if (!ccr && p.reserveMode === "fixed")
    return { kind: "fixed", cuft: fixedReserveCuft(p), homeMin: p.drift ? 0 : homeMin };

  const kind = ccr ? "bailout" : "minGas";
  const sac = (ccr ? 1 : 2) * p.stressSacCuftMin;
  const first = firstDecoSwitch(p.tanks);
  const switchFt = first && Math.min(first.depthFt, p.depthFt);
  const rideDepthFt = p.drift ? 0 : Math.min(p.bailoutDepthFt, p.depthFt, switchFt ?? Infinity);
  const climb = first
    ? climbOut(p.depthFt, switchFt, p.problemMin + GAS_SWITCH_MIN)
    : climbOut(p.depthFt, rideDepthFt, p.problemMin);
  // No way home against the current means no amount of gas is enough, even at the exit.
  const rideAtaMin = p.drift ? 0 : homeSpeed > 0 ? ata(rideDepthFt) * homeMin : Infinity;
  const reserve = { kind, rideDepthFt, climb, homeMin: p.drift ? 0 : homeMin };
  if (!first) return { ...reserve, cuft: sac * (climb.ataMin + rideAtaMin) };

  const aboveSwitch = ascent(p.depthFt, rideDepthFt).ataMin - ascent(p.depthFt, switchFt).ataMin;
  const usable = p.tanks.filter(t => t.use === "deco" && switchDepthFt(t.o2) >= rideDepthFt);
  const deco = {
    gas: gasName(first.tank.o2, first.tank.he),
    switchFt,
    needCuft: p.stressSacCuftMin * (aboveSwitch + rideAtaMin),
    haveCuft: sum(usable.map(tankCuft))
  };
  deco.ok = deco.needCuft <= deco.haveCuft;
  return { ...reserve, cuft: sac * climb.ataMin, deco };
}

// ---------- What a dive needs ----------
/**
 * The dive described by the Gear tab alone, when no route is drawn: out to plannedOutYd and back.
 * A boat drift dive (p.drift) is one way.
 */
export function manualShape(p) {
  const speeds = groundSpeeds(p.dpvSpeedFtMin, p.currentKn, p.currentMode);
  const outFt = p.plannedOutYd * 3;
  const possible = speeds.out > 0 && (p.drift || speeds.back > 0);
  const outMin = possible ? outFt / speeds.out : Infinity;
  const backMin = p.drift ? 0 : possible ? outFt / speeds.back : Infinity;
  return { source: "manual", drift: !!p.drift, outFt, depthFt: p.depthFt, outMin, totalMin: outMin + backMin };
}

/**
 * What a dive needs compared with what you carry. Nothing here limits the plan; it reports needs
 * and shortfalls.
 *   shape.outFt     farthest point from the start, reached after shape.outMin
 *   shape.totalMin  scooting time for the whole dive
 *   shape.depthFt   max depth
 *   shape.drift     boat drift dive: no ride back to shore
 */
export function requirements(input, shape) {
  const p = { ...completePlan(input), depthFt: Math.round(shape.depthFt), drift: !!shape.drift };
  const ccr = p.rig === "ccr";
  const pool = gasPool(p);
  const reserve = reserveAt(p, shape.outFt);
  const battery = batteryNeeds(p, shape);
  const gas = ccr ? { needCuft: reserve.cuft } : openCircuitNeeds(p, shape, reserve, pool);
  Object.assign(gas, { haveCuft: pool.total, reserve, ok: gas.needCuft <= pool.total });
  return { ccr, shape, battery, gas, pool, warnings: planWarnings({ p, ccr, shape, battery, gas, pool }) };
}

function batteryNeeds(p, shape) {
  const usableMin = p.burnTimeMin * (1 - p.batteryReservePct / 100);
  return { needMin: shape.totalMin, usableMin, burnMin: p.burnTimeMin, ok: shape.totalMin <= usableMin };
}

/** Gas breathed at max depth, holding the reserve at both the farthest point and the exit. */
function openCircuitNeeds(p, shape, reserve, pool) {
  const usePerMin = p.sacCuftMin * ata(p.depthFt);
  const toFarCuft = usePerMin * shape.outMin;
  const diveCuft = usePerMin * shape.totalMin;
  const endReserve = reserveAt(p, 0).cuft;
  return {
    usePerMin,
    toFarCuft,
    diveCuft,
    endReserve,
    needCuft: Math.max(toFarCuft + reserve.cuft, diveCuft + endReserve),
    atFarCuft: pool.total - toFarCuft,
    endCuft: pool.total - diveCuft
  };
}

function planWarnings({ p, ccr, shape, battery, gas, pool }) {
  const warnings = [];
  const warn = (level, text) => warnings.push({ level, text });

  if (!isFinite(shape.totalMin)) {
    warn(
      "danger",
      "The current is as fast as or faster than your scooter on part of this dive. You may not make it back."
    );
  } else if (!battery.ok) {
    warn(
      battery.needMin > p.burnTimeMin ? "danger" : "warn",
      `Battery: the dive needs ${Math.round(battery.needMin)} min of scooting. You have ${Math.round(battery.usableMin)} min ` +
        `before your ${p.batteryReservePct}% reserve (${p.burnTimeMin} min burn).`
    );
  }
  if (gas.reserve.kind !== "fixed" && !isFinite(gas.reserve.homeMin)) {
    warn("danger", `The current is faster than a ${p.towSpeedFtMin} ft/min ${ccr ? "ride" : "tow"} home.`);
  }
  const bottomMixes = new Map([...pool.backTanks, ...pool.stageTanks].map(t => [gasName(t.o2, t.he), t.o2]));
  for (const [name, o2] of bottomMixes) {
    const mod = Math.floor(maxOperatingDepth(o2));
    if (p.depthFt > mod) warn("danger", `${p.depthFt} ft is deeper than the ${mod} ft MOD for ${name} at 1.4 ppO2.`);
  }
  if (!gas.ok && isFinite(gas.needCuft)) {
    const shortCuft = gas.needCuft - gas.haveCuft;
    const stage = pool.stageTanks[0] || newTank("stage", "al80", { o2: 21 });
    const stages = Math.ceil(shortCuft / tankCuft(stage));
    warn(
      "danger",
      `${ccr ? "Bailout" : "Gas"}: this dive needs ${Math.round(gas.needCuft)} cu ft and you carry ${Math.round(gas.haveCuft)}. ` +
        `You're ${Math.round(shortCuft)} cu ft short, about ${stages} more ${cylinderName(stage)} ` +
        `stage${stages > 1 ? "s" : ""} at ${stage.startPsi} psi.`
    );
  }
  const { deco } = gas.reserve;
  if (deco && !deco.ok && isFinite(deco.needCuft)) {
    warn(
      "danger",
      `Deco gas: getting home from the ${deco.switchFt} ft switch to ${deco.gas} takes ${Math.round(deco.needCuft)} cu ft per diver, ` +
        `before any deco stops. You carry ${Math.round(deco.haveCuft)} you can breathe there.`
    );
  }
  return warnings;
}
