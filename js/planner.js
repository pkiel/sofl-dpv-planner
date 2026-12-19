// DPV dive planning math. Pure functions, no DOM, so they can be unit tested.
// Imperial units: feet, ft/min, minutes, psi, cubic feet, knots.
export const FT_PER_MIN_PER_KNOT = 101.269;

// Recreational no-decompression limits for air (minutes). Not used by planDive: deco is left to the diver.
const AIR_NDL = [[35, 205], [40, 140], [50, 80], [60, 55], [70, 40], [80, 30], [90, 25], [100, 20], [110, 16], [120, 13], [130, 10], [140, 8]];

export function airNDL(depthFt) {
  for (const [d, t] of AIR_NDL) if (depthFt <= d) return t;
  return 0;
}
export function equivalentAirDepth(depthFt, o2) {
  return Math.max(0, (depthFt + 33) * ((1 - o2) / 0.79) - 33);
}
export function maxOperatingDepth(o2, ppo2 = 1.4) {
  return (ppo2 / o2 - 1) * 33;
}

// Ground speeds out and back given how the current lines up with the route.
export function groundSpeeds(speed, current, mode) {
  switch (mode) {
    case "against_out": return { out: speed - current, back: speed + current };
    case "with_out": return { out: speed + current, back: speed - current };
    case "cross": {
      const s = speed > current ? Math.sqrt(speed * speed - current * current) : 0;
      return { out: s, back: s };
    }
    default: return { out: speed, back: speed };
  }
}

// Common US cylinders. Capacity is at the listed fill pressure, so psi per cu ft = psi / cuft.
// Doubles are two manifolded cylinders: twice the gas at the same pressure.
export const CYLINDERS = [
  { id: "al40", name: "AL40", cuft: 40, psi: 3000 },
  { id: "al80", name: "AL80", cuft: 77.4, psi: 3000 },
  { id: "lp85", name: "LP85", cuft: 85, psi: 2640 },
  { id: "lp95", name: "LP95", cuft: 95, psi: 2640 },
  { id: "lp104", name: "LP104", cuft: 104, psi: 2640 },
  { id: "lp108", name: "LP108", cuft: 108, psi: 2640 },
  { id: "hp100", name: "HP100", cuft: 100, psi: 3442 },
  { id: "hp120", name: "HP120", cuft: 120, psi: 3442 },
  { id: "d-al80", name: "2x AL80", cuft: 154.8, psi: 3000, doubles: true },
  { id: "d-lp85", name: "2x LP85", cuft: 170, psi: 2640, doubles: true },
  { id: "d-lp95", name: "2x LP95", cuft: 190, psi: 2640, doubles: true },
  { id: "d-lp104", name: "2x LP104", cuft: 208, psi: 2640, doubles: true },
  { id: "d-lp108", name: "2x LP108", cuft: 216, psi: 2640, doubles: true },
  { id: "d-hp100", name: "2x HP100", cuft: 200, psi: 3442, doubles: true },
  { id: "d-hp120", name: "2x HP120", cuft: 240, psi: 3442, doubles: true }
];
export const cylinderById = id => CYLINDERS.find(c => c.id === id) || null;
export function cylinderLabel(p) {
  const c = cylinderById(p.cylId);
  return c ? c.name : `${Math.round(p.cylCuft * 10) / 10} cu ft @ ${p.cylRatedPsi} psi`;
}

export const DEFAULT_PLAN = {
  rig: "oc",              // "oc" open circuit, "ccr" rebreather (cylinder and gas are then the bailout)
  depthFt: 30,
  plannedOutYd: 500,      // farthest point from shore when no route is drawn
  dpvSpeedFtMin: 175,     // about 2 mph cruise
  burnTimeMin: 60,        // run time at that speed
  batteryReservePct: 33,  // thirds: 1/3 out, 1/3 back, 1/3 to tow a buddy
  currentKn: 0.5,
  currentMode: "against_out",
  swimSpeedFtMin: 50,     // kicking speed if the scooter dies
  cylId: "al80",
  cylCuft: 77.4,
  cylRatedPsi: 3000,
  startPsi: 3000,
  reserveMode: "gue",     // "gue" minimum gas for a tow home, "fixed" = reservePsi
  reservePsi: 700,
  towSpeedFtMin: 100,     // being towed by a buddy (also the CCR bailout return speed)
  stressSacCuftMin: 0.75, // per diver, while sorting out a problem
  problemMin: 1,          // time at depth to sort out the problem before heading home
  sacCuftMin: 0.6,
  stageCount: 0,          // stage bottles carried to add volume on top of back gas
  stageCylId: "al80",
  stageStartPsi: 3000,
  o2Pct: 21,
  setpoint: 1.2,          // CCR loop ppO2
  bailoutDepthFt: 33,     // climb to 2 ATA for the tow / bailout ride home
  maxRuntimeMin: 0         // 0 = no limit
};
export const TEXT_KEYS = ["rig", "currentMode", "cylId", "reserveMode", "stageCylId"];

// Gas carried, in cu ft: back gas (or bailout) at its start pressure plus any stages at theirs.
export function gasPool(p) {
  const back = p.startPsi * p.cylCuft / p.cylRatedPsi;
  const sc = cylinderById(p.stageCylId) || cylinderById("al80");
  const n = Math.max(0, Math.round(p.stageCount || 0));
  const perStage = sc.cuft * (p.stageStartPsi || sc.psi) / sc.psi;
  return { back, perStage, n, stage: n * perStage, total: back + n * perStage, stageCuftPerPsi: sc.cuft / sc.psi, stageName: sc.name };
}
// With stages, the math runs on one pooled volume: "psi" becomes a share of the total gas,
// scaled so the start pressure still reads startPsi. Without stages nothing changes.
function pooled(p) {
  if (p._pooled || !(p.stageCount > 0)) return p;
  return { ...p, cylCuft: gasPool(p).total, cylRatedPsi: p.startPsi, _pooled: true };
}
// What the gauges read with `cuft` left in total, breathing the stages first.
export function gaugeReading(p, cuft) {
  const g = gasPool(p), r50 = v => Math.max(0, Math.round(v / 50) * 50);
  const backPsi = c => r50(c * p.cylRatedPsi / p.cylCuft);
  if (!g.n) return `${backPsi(cuft)} psi`;
  if (cuft >= g.back) return `stage${g.n > 1 ? "s" : ""} at ${r50((cuft - g.back) / g.n / g.stageCuftPerPsi)} psi, back gas full`;
  return `stage${g.n > 1 ? "s" : ""} used, back gas at ${backPsi(cuft)} psi`;
}

const ata = ft => ft / 33 + 1;

// Ascent: 30 ft/min up to half the max depth, then 10 ft/min (1 min per 10 ft) to `toFt`.
// Returns the minutes taken and the ATA-minutes breathed (multiply by SAC for cu ft).
export function ascent(fromFt, toFt, maxFt) {
  const mid = maxFt / 2;
  let min = 0, ataMin = 0;
  const seg = (a, b, rate) => { if (a <= b) return; const t = (a - b) / rate; min += t; ataMin += t * ata((a + b) / 2); };
  seg(fromFt, Math.max(toFt, mid), 30);
  seg(Math.min(fromFt, mid), toFt, 10);
  return { min, ataMin };
}

// The reserve you must carry to the farthest point from shore, for depth `p.depthFt`.
// Open circuit (min gas): after problemMin at max depth you climb to bailoutDepthFt (2 ATA)
// and your buddy's scooter tows you home there at towSpeedFtMin. Both divers breathe your gas at
// the stressed SAC. The slow climb to the surface happens on the way in to shore, so it isn't added.
// CCR (bailout): same profile on bailout, one diver at the stressed SAC.
// Boat drift dives (p.drift): you can surface anywhere, so min gas is the plain version: problemMin at
// max depth, then a direct ascent to the surface. Distance from the start doesn't matter (perFt = 0).
// Returns the fixed part (cu ft) and the cu ft added per foot of distance, plus helpers.
export function reserveModel(p, homeSpeedFtMin) {
  const D = p.depthFt, psiPerCuft = p.cylRatedPsi / p.cylCuft;
  if (p.rig !== "ccr" && p.reserveMode === "fixed") return { kind: "fixed", fixed: p.reservePsi / psiPerCuft, perFt: 0, psiPerCuft, ascentMin: ascent(D, 0, D).min };
  // Both cases: problem solving at max depth, climb to bailoutDepthFt (33 ft = 2 ATA),
  // ride home there at homeSpeedFtMin, then ascend from there.
  const divers = p.rig === "ccr" ? 1 : 2;
  const sac = divers * p.stressSacCuftMin;
  if (p.drift) {
    const up = ascent(D, 0, D);
    return { kind: p.rig === "ccr" ? "bailout" : "gue", drift: true, fixed: sac * (ata(D) * p.problemMin + up.ataMin), perFt: 0, psiPerCuft, scootDepthFt: 0, ascentMin: up.min };
  }
  const sd = Math.min(p.bailoutDepthFt, D);
  const up = ascent(D, sd, D);
  const fixed = sac * (ata(D) * p.problemMin + up.ataMin);
  const perFt = homeSpeedFtMin > 0 ? sac * ata(sd) / homeSpeedFtMin : Infinity;
  return { kind: p.rig === "ccr" ? "bailout" : "gue", fixed, perFt, psiPerCuft, scootDepthFt: sd, ascentMin: up.min };
}

// Reserve needed at `distanceFt` from shore, in cu ft and psi (rounded up to 50 psi), plus time home.
export function reserveAt(p, distanceFt) {
  p = pooled(p);
  const c = p.currentKn * FT_PER_MIN_PER_KNOT;
  const home = groundSpeeds(p.towSpeedFtMin, c, p.currentMode).back;
  const m = reserveModel(p, home);
  const cuft = m.fixed + m.perFt * distanceFt;
  const psi = Math.ceil(cuft * m.psiPerCuft / 50) * 50;
  if (p.drift) return { ...m, cuft, psi, homeSpeedFtMin: 0, homeMin: 0 };
  return { ...m, cuft, psi, homeSpeedFtMin: home, homeMin: home > 0 ? distanceFt / home : Infinity };
}

export function planDive(input) {
  const p = pooled({ ...DEFAULT_PLAN, ...input });
  const ccr = p.rig === "ccr";
  const warnings = [];
  const o2 = p.o2Pct / 100;
  const ataD = ata(p.depthFt);
  const psiPerCuft = p.cylRatedPsi / p.cylCuft;
  // On a rebreather the loop is the breathing gas; the cylinder here is bailout and isn't breathed.
  const psiPerMin = ccr ? 0 : p.sacCuftMin * ataD * psiPerCuft;

  // Normal ascent at 30 ft/min plus a 3 minute safety stop at 15 ft.
  const ascentMin = p.depthFt / 30;
  const stopMin = 3;
  const ascentPsi = ccr ? 0 : p.sacCuftMin * ((ataD + 1) / 2) * ascentMin * psiPerCuft
                  + p.sacCuftMin * (15 / 33 + 1) * stopMin * psiPerCuft;

  const mod = maxOperatingDepth(o2);
  const runtimeCap = p.maxRuntimeMin > 0 ? Math.max(0, p.maxRuntimeMin - ascentMin - stopMin) : Infinity;
  const batteryUsableMin = p.burnTimeMin * (1 - p.batteryReservePct / 100);

  if (p.depthFt > mod) warnings.push({ level: "danger", text: `${p.depthFt} ft is deeper than the ${Math.floor(mod)} ft MOD for ${ccr ? "your bailout gas" : `${p.o2Pct}% O2`} at 1.4 ppO2.` });

  const c = p.currentKn * FT_PER_MIN_PER_KNOT;
  const g = groundSpeeds(p.dpvSpeedFtMin, c, p.currentMode);
  const r0 = reserveAt(p, 0);
  const perFtPsi = r0.perFt * psiPerCuft;
  let distanceFt = 0, feasible = true, limitedBy = "battery";
  if (g.out <= 0 || g.back <= 0) {
    feasible = false;
    warnings.push({ level: "danger", text: `A ${p.currentKn} kn current is as fast as or faster than the scooter (${(p.dpvSpeedFtMin / FT_PER_MIN_PER_KNOT).toFixed(1)} kn). You may not make it back.` });
  } else {
    const tf = 1 / g.out + 1 / g.back; // minutes per foot of turn distance, out and back
    // Each limit as the farthest turn point it allows.
    const limits = [
      ["battery", batteryUsableMin / tf],
      ["max runtime", runtimeCap / tf]
    ];
    if (ccr) {
      // Bailout in the cylinder has to cover a bailout from the turn point.
      limits.push(["bailout gas", isFinite(r0.perFt) ? Math.max(0, (p.startPsi / psiPerCuft - r0.fixed) / r0.perFt) : 0]);
    } else {
      // At the turn you must still hold the reserve for a tow home from there…
      limits.push([r0.kind === "gue" ? "gas (tow reserve)" : "gas reserve",
        isFinite(perFtPsi) ? Math.max(0, (p.startPsi - r0.fixed * psiPerCuft) / (psiPerMin / g.out + perFtPsi)) : 0]);
      // …and reach the exit with the reserve for an ascent there.
      limits.push(["gas", Math.max(0, (p.startPsi - r0.fixed * psiPerCuft - ascentPsi) / (psiPerMin * tf))]);
    }
    [limitedBy, distanceFt] = limits.reduce((a, b) => (b[1] < a[1] ? b : a));
    if (!isFinite(r0.perFt)) warnings.push({ level: "danger", text: `The current is faster than a ${p.towSpeedFtMin} ft/min ${ccr ? "bailout ride" : "tow"} home, so there is no safe turn point.` });
  }
  const scooterMin = feasible ? distanceFt * (1 / g.out + 1 / g.back) : 0;
  const turnMin = feasible ? distanceFt / g.out : 0;
  const reserve = reserveAt(p, distanceFt);

  const turnPsi = p.startPsi - psiPerMin * turnMin;
  const endPsi = p.startPsi - psiPerMin * scooterMin - ascentPsi;
  const batteryLeftPct = 100 * (1 - scooterMin / p.burnTimeMin);
  const gasBottomMin = ccr ? Infinity : Math.max(0, (p.startPsi - r0.fixed * psiPerCuft - ascentPsi) / psiPerMin);

  // Scooter failure at the turn point with no buddy tow: kick home.
  const swim = groundSpeeds(p.swimSpeedFtMin, c, p.currentMode).back;
  let kickBackMin = Infinity, kickShorePsi = -Infinity, kickSafeDistanceFt = 0;
  if (swim > 0 && feasible) {
    kickBackMin = distanceFt / swim;
    if (ccr) kickSafeDistanceFt = Infinity;
    else {
      // Kicking hard burns gas fast, so use 1.5x SAC. Keep the end-of-dive reserve.
      const kickPsiPerFt = psiPerMin * 1.5 / swim;
      kickSafeDistanceFt = Math.max(0, (p.startPsi - r0.fixed * psiPerCuft - ascentPsi) / (psiPerMin / g.out + kickPsiPerFt));
      kickShorePsi = turnPsi - kickPsiPerFt * distanceFt - ascentPsi;
    }
  }
  if (feasible && !ccr) {
    if (!isFinite(kickBackMin)) warnings.push({ level: "danger", text: "If the scooter fails at the turn and no buddy can tow, you can't out-kick the current home. Plan a drift exit or turn sooner." });
    else if (kickShorePsi < 0) warnings.push({ level: "warn", text: `Kicking home alone from the turn would take ${Math.round(kickBackMin)} min and more gas than you'd have. The plan relies on a buddy tow.` });
  }
  if (p.currentMode === "with_out" && p.currentKn > 0) warnings.push({ level: "warn", text: "You plan to ride the current out and fight it back. Most DPV divers go into the current first." });

  return {
    feasible, limitedBy, rig: p.rig,
    scooterMin, turnMin, distanceFt,
    outSpeedFtMin: g.out, backSpeedFtMin: g.back,
    ata: ataD, psiPerMin, gasBottomMin, ascentPsi, turnPsi, endPsi,
    psiPerCuft, totalCuft: p.startPsi / psiPerCuft,
    turnCuft: turnPsi / psiPerCuft, endCuft: endPsi / psiPerCuft, endReserveCuft: r0.fixed,
    reserve, endReservePsi: Math.ceil(r0.fixed * psiPerCuft / 50) * 50,
    mod, batteryUsableMin, batteryLeftPct,
    kickBackMin, kickShorePsi, kickSafeDistanceFt,
    totalRuntimeMin: scooterMin + ascentMin + stopMin,
    warnings
  };
}

// ---- What a planned dive needs, compared with what you carry ----
// `shape` describes the dive: farthest point from shore (outFt), minutes to get there (outMin),
// total scooting minutes (totalMin) and max depth (depthFt). Nothing here limits the plan; it
// reports needs and shortfalls. shape.drift marks a boat drift dive: no ride back to shore, and the
// reserve is plain min gas for a direct ascent from max depth.
export function manualShape(input) {
  const p = { ...DEFAULT_PLAN, ...input };
  const c = p.currentKn * FT_PER_MIN_PER_KNOT;
  const g = groundSpeeds(p.dpvSpeedFtMin, c, p.currentMode);
  const outFt = p.plannedOutYd * 3;
  if (p.drift) {
    // Boat drift: Distance out is how far you scoot from the drop, one way. The current only helps or hurts the ride.
    const ok = g.out > 0;
    return { source: "manual", drift: true, outFt, depthFt: p.depthFt, outMin: ok ? outFt / g.out : Infinity, totalMin: ok ? outFt / g.out : Infinity };
  }
  const ok = g.out > 0 && g.back > 0;
  return { source: "manual", outFt, depthFt: p.depthFt,
    outMin: ok ? outFt / g.out : Infinity, totalMin: ok ? outFt / g.out + outFt / g.back : Infinity };
}

export function requirements(input, shape) {
  const p = { ...DEFAULT_PLAN, ...input, depthFt: Math.round(shape.depthFt), drift: !!shape.drift };
  const ccr = p.rig === "ccr";
  const ataD = ata(p.depthFt);
  const pool = gasPool(p);
  const warnings = [];
  const battery = { needMin: shape.totalMin, usableMin: p.burnTimeMin * (1 - p.batteryReservePct / 100), burnMin: p.burnTimeMin };
  battery.ok = battery.needMin <= battery.usableMin;
  if (!isFinite(shape.totalMin)) warnings.push({ level: "danger", text: "The current is as fast as or faster than your scooter on part of this dive. You may not make it back." });
  else if (!battery.ok) warnings.push({ level: battery.needMin > p.burnTimeMin ? "danger" : "warn", text: `Battery: the dive needs ${Math.round(battery.needMin)} min of scooting. You have ${Math.round(battery.usableMin)} min before your ${p.batteryReservePct}% reserve (${p.burnTimeMin} min burn).` });

  const resFar = reserveAt(p, shape.outFt), resEnd = reserveAt(p, 0);
  if (!isFinite(resFar.cuft)) warnings.push({ level: "danger", text: `The current is faster than a ${p.towSpeedFtMin} ft/min ${ccr ? "ride" : "tow"} home.` });
  const mod = maxOperatingDepth(p.o2Pct / 100);
  if (p.depthFt > mod) warnings.push({ level: "danger", text: `${p.depthFt} ft is deeper than the ${Math.floor(mod)} ft MOD for ${ccr ? "your bailout gas" : `${p.o2Pct}% O2`} at 1.4 ppO2.` });

  let gas;
  if (ccr) {
    gas = { needCuft: resFar.cuft, haveCuft: pool.total, reserve: resFar };
  } else {
    const use = p.sacCuftMin * ataD;                 // cu ft/min at max depth
    const toFar = use * shape.outMin, dive = use * shape.totalMin;
    const needCuft = Math.max(toFar + resFar.cuft, dive + resEnd.cuft);
    gas = { needCuft, haveCuft: pool.total, usePerMin: use, toFarCuft: toFar, diveCuft: dive,
      atFarCuft: pool.total - toFar, minGasFar: resFar.cuft, endCuft: pool.total - dive, endReserve: resEnd.cuft, reserve: resFar };
  }
  gas.shortCuft = Math.max(0, gas.needCuft - gas.haveCuft);
  gas.ok = gas.shortCuft === 0 && isFinite(gas.needCuft);
  gas.extraStages = gas.ok || !isFinite(gas.needCuft) ? 0 : Math.ceil(gas.shortCuft / pool.perStage);
  if (!gas.ok && isFinite(gas.needCuft)) warnings.push({ level: "danger", text: `${ccr ? "Bailout" : "Gas"}: this dive needs ${Math.round(gas.needCuft)} cu ft and you carry ${Math.round(gas.haveCuft)}. You're ${Math.round(gas.shortCuft)} cu ft short, about ${gas.extraStages} more ${pool.stageName} stage${gas.extraStages > 1 ? "s" : ""} at ${p.stageStartPsi} psi.` });
  return { ccr, shape, battery, gas, pool, warnings };
}
