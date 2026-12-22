// Gas, battery and bailout math. Pure functions, no DOM.
// Imperial units: feet, ft/min, minutes, psi, cubic feet, knots.
export const FT_PER_MIN_PER_KNOT = 101.269;
const MAX_PPO2 = 1.4;

const ata = depthFt => depthFt / 33 + 1;
const roundTo50 = psi => Math.max(0, Math.round(psi / 50) * 50);

export const maxOperatingDepth = (o2Pct, ppo2 = MAX_PPO2) => (ppo2 / (o2Pct / 100) - 1) * 33;

// ---------- Cylinders ----------
// Common US cylinders, capacity at the listed fill pressure.
const SINGLES = [
  { id: "al40", name: "AL40", cuft: 40, psi: 3000 },
  { id: "al80", name: "AL80", cuft: 77.4, psi: 3000 },
  { id: "lp85", name: "LP85", cuft: 85, psi: 2640 },
  { id: "lp95", name: "LP95", cuft: 95, psi: 2640 },
  { id: "lp104", name: "LP104", cuft: 104, psi: 2640 },
  { id: "lp108", name: "LP108", cuft: 108, psi: 2640 },
  { id: "hp100", name: "HP100", cuft: 100, psi: 3442 },
  { id: "hp120", name: "HP120", cuft: 120, psi: 3442 }
];
// Doubles are two manifolded cylinders: twice the gas at the same pressure.
const DOUBLES = SINGLES.filter(c => c.id !== "al40").map(c => ({
  id: `d-${c.id}`,
  name: `2x ${c.name}`,
  cuft: c.cuft * 2,
  psi: c.psi,
  doubles: true
}));
export const CYLINDERS = [...SINGLES, ...DOUBLES];
export const cylinderById = id => CYLINDERS.find(c => c.id === id) || null;

// ---------- Plan inputs ----------
export const DEFAULT_PLAN = {
  rig: "oc", // "oc" open circuit, "ccr" rebreather (cylinder and gas are then the bailout)
  depthFt: 30,
  plannedOutYd: 500, // farthest point from shore when no route is drawn
  dpvSpeedFtMin: 175, // about 2 mph cruise
  burnTimeMin: 60, // run time at that speed
  batteryReservePct: 33, // thirds: 1/3 out, 1/3 back, 1/3 to tow a buddy
  currentKn: 0.5,
  currentMode: "against_out",
  swimSpeedFtMin: 50, // kicking speed if the scooter dies
  cylId: "al80",
  cylCuft: 77.4,
  cylRatedPsi: 3000,
  startPsi: 3000,
  reserveMode: "gue", // min gas for a tow home ("gue" is the value saved in existing plans), or "fixed" = reservePsi
  reservePsi: 700,
  towSpeedFtMin: 100, // being towed by a buddy (also the CCR bailout return speed)
  stressSacCuftMin: 0.75, // per diver, while sorting out a problem
  problemMin: 1, // time at depth to sort out the problem before heading home
  sacCuftMin: 0.6,
  stageCount: 0, // stage bottles carried to add volume on top of back gas
  stageCylId: "al80",
  stageStartPsi: 3000,
  o2Pct: 21,
  setpoint: 1.2, // CCR loop ppO2
  bailoutDepthFt: 33, // climb to 2 ATA for the tow / bailout ride home
  maxRuntimeMin: 0 // 0 = no limit
};
export const TEXT_KEYS = ["rig", "currentMode", "cylId", "reserveMode", "stageCylId"];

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
/** Gas carried, in cu ft: back gas (or bailout) at its start pressure plus any stages at theirs. */
export function gasPool(p) {
  const back = (p.startPsi * p.cylCuft) / p.cylRatedPsi;
  const cylinder = cylinderById(p.stageCylId) || cylinderById("al80");
  const stages = Math.max(0, Math.round(p.stageCount || 0));
  const perStage = (cylinder.cuft * (p.stageStartPsi || cylinder.psi)) / cylinder.psi;
  const stage = stages * perStage;
  return {
    back,
    stage,
    stages,
    perStage,
    total: back + stage,
    stageCuftPerPsi: cylinder.cuft / cylinder.psi,
    stageName: cylinder.name
  };
}

/** What the gauges read with `cuft` left in total, breathing the stages first. */
export function gaugeReading(p, cuft) {
  if (!isFinite(cuft)) return "– psi";
  const pool = gasPool(p);
  const backPsi = roundTo50((cuft * p.cylRatedPsi) / p.cylCuft);
  if (!pool.stages) return `${backPsi} psi`;
  const label = pool.stages > 1 ? "stages" : "stage";
  if (cuft < pool.back) return `${label} used, back gas at ${backPsi} psi`;
  const stagePsi = roundTo50((cuft - pool.back) / pool.stages / pool.stageCuftPerPsi);
  return `${label} at ${stagePsi} psi, back gas full`;
}

// ---------- Reserve ----------
/**
 * Ascent at 30 ft/min up to half the max depth, then 10 ft/min to `toFt`.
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
  const cuftPerPsi = p.stageCount > 0 ? gasPool(p).total / p.startPsi : p.cylCuft / p.cylRatedPsi;
  return p.reservePsi * cuftPerPsi;
}

/**
 * The gas you must still have at `distanceFt` from shore, for depth p.depthFt.
 *
 * Min gas (open circuit): after problemMin at max depth you climb to bailoutDepthFt (2 ATA) and your
 * buddy's scooter tows you home there at towSpeedFtMin. Both divers breathe your gas at the stressed
 * SAC. The slow climb to the surface happens on the way in to shore, so it isn't added.
 * Bailout (CCR): the same profile for one diver.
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
  const rideDepthFt = p.drift ? 0 : Math.min(p.bailoutDepthFt, p.depthFt);
  const up = ascent(p.depthFt, rideDepthFt);
  const toRideDepth = sac * (ata(p.depthFt) * p.problemMin + up.ataMin);
  if (p.drift) return { kind, cuft: toRideDepth, ascentMin: up.min, homeMin: 0 };

  // No way home against the current means no amount of gas is enough, even at the exit.
  const ride = homeSpeed > 0 ? sac * ata(rideDepthFt) * homeMin : Infinity;
  return { kind, cuft: toRideDepth + ride, rideDepthFt, homeMin };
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
  const p = { ...DEFAULT_PLAN, ...input, depthFt: Math.round(shape.depthFt), drift: !!shape.drift };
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
  if (!isFinite(gas.reserve.cuft)) {
    warn("danger", `The current is faster than a ${p.towSpeedFtMin} ft/min ${ccr ? "ride" : "tow"} home.`);
  }
  const mod = maxOperatingDepth(p.o2Pct);
  if (p.depthFt > mod) {
    const mix = ccr ? "your bailout gas" : `${p.o2Pct}% O2`;
    warn("danger", `${p.depthFt} ft is deeper than the ${Math.floor(mod)} ft MOD for ${mix} at ${MAX_PPO2} ppO2.`);
  }
  if (!gas.ok && isFinite(gas.needCuft)) {
    const shortCuft = gas.needCuft - gas.haveCuft;
    const stages = Math.ceil(shortCuft / pool.perStage);
    warn(
      "danger",
      `${ccr ? "Bailout" : "Gas"}: this dive needs ${Math.round(gas.needCuft)} cu ft and you carry ${Math.round(gas.haveCuft)}. ` +
        `You're ${Math.round(shortCuft)} cu ft short, about ${stages} more ${pool.stageName} ` +
        `stage${stages > 1 ? "s" : ""} at ${p.stageStartPsi} psi.`
    );
  }
  return warnings;
}
