// DPV dive planning math. Pure functions, no DOM, so they can be unit tested.
// Imperial units: feet, ft/min, minutes, psi, cubic feet, knots.
export const FT_PER_MIN_PER_KNOT = 101.269;

// Recreational no-decompression limits for air (minutes), conservative table values.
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

export const DEFAULT_PLAN = {
  depthFt: 30,
  dpvSpeedFtMin: 175,     // about 2 mph cruise
  burnTimeMin: 60,        // run time at that speed
  batteryReservePct: 33,  // thirds: 1/3 out, 1/3 back, 1/3 to tow a buddy
  currentKn: 0.5,
  currentMode: "against_out",
  swimSpeedFtMin: 50,     // kicking speed if the scooter dies
  cylCuft: 77.4,          // AL80
  cylRatedPsi: 3000,
  startPsi: 3000,
  reservePsi: 700,
  sacCuftMin: 0.6,
  o2Pct: 21,
  maxRuntimeMin: 0         // 0 = no limit
};

export function planDive(input) {
  const p = { ...DEFAULT_PLAN, ...input };
  const warnings = [];
  const o2 = p.o2Pct / 100;
  const ata = p.depthFt / 33 + 1;
  const psiPerCuft = p.cylRatedPsi / p.cylCuft;
  const psiPerMin = p.sacCuftMin * ata * psiPerCuft;

  // Ascent at 30 ft/min plus a 3 minute safety stop at 15 ft.
  const ascentMin = p.depthFt / 30;
  const stopMin = 3;
  const ascentPsi = p.sacCuftMin * ((ata + 1) / 2) * ascentMin * psiPerCuft
                  + p.sacCuftMin * (15 / 33 + 1) * stopMin * psiPerCuft;

  const gasBottomMin = Math.max(0, (p.startPsi - p.reservePsi - ascentPsi) / psiPerMin);
  const ead = o2 > 0.21 ? equivalentAirDepth(p.depthFt, o2) : p.depthFt;
  const ndl = airNDL(ead);
  const mod = maxOperatingDepth(o2);
  const runtimeCap = p.maxRuntimeMin > 0 ? Math.max(0, p.maxRuntimeMin - ascentMin - stopMin) : Infinity;
  const batteryUsableMin = p.burnTimeMin * (1 - p.batteryReservePct / 100);

  const limits = [
    ["battery", batteryUsableMin],
    ["gas", gasBottomMin],
    ["no-deco limit", ndl],
    ["max runtime", runtimeCap]
  ];
  const [limitedBy, scooterMin] = limits.reduce((a, b) => (b[1] < a[1] ? b : a));

  if (p.depthFt > mod) warnings.push({ level: "danger", text: `${p.depthFt} ft is deeper than the ${Math.floor(mod)} ft MOD for ${p.o2Pct}% O2 at 1.4 ppO2.` });
  if (ndl === 0) warnings.push({ level: "danger", text: "Depth is past recreational no-deco table limits." });

  const c = p.currentKn * FT_PER_MIN_PER_KNOT;
  const g = groundSpeeds(p.dpvSpeedFtMin, c, p.currentMode);
  let distanceFt = 0, turnMin = 0, feasible = true;
  if (g.out <= 0 || g.back <= 0) {
    feasible = false;
    warnings.push({ level: "danger", text: `A ${p.currentKn} kn current is as fast as or faster than the scooter (${(p.dpvSpeedFtMin / FT_PER_MIN_PER_KNOT).toFixed(1)} kn). You may not make it back.` });
  } else {
    distanceFt = scooterMin / (1 / g.out + 1 / g.back);
    turnMin = distanceFt / g.out;
  }

  const turnPsi = p.startPsi - psiPerMin * turnMin;
  const endPsi = p.startPsi - psiPerMin * scooterMin - ascentPsi;
  const batteryLeftPct = 100 * (1 - scooterMin / p.burnTimeMin);

  // Scooter failure at the turn point: kick home.
  const swim = groundSpeeds(p.swimSpeedFtMin, c, p.currentMode).back;
  let kickBackMin = Infinity, kickShorePsi = -Infinity, kickSafeDistanceFt = 0;
  if (swim > 0 && feasible) {
    // Furthest turn point you could still kick home from and surface with your reserve.
    kickSafeDistanceFt = Math.max(0, (p.startPsi - p.reservePsi - ascentPsi) / (psiPerMin * (1 / g.out + 1.5 / swim)));
    kickBackMin = distanceFt / swim;
    // Kicking hard against a current burns gas fast, so use 1.5x SAC.
    kickShorePsi = turnPsi - psiPerMin * 1.5 * kickBackMin - ascentPsi;
  }
  if (feasible) {
    if (!isFinite(kickBackMin)) warnings.push({ level: "danger", text: "If the scooter fails at the turn, you can't out-kick the current home. Plan a drift exit or turn sooner." });
    else if (kickShorePsi < 0) warnings.push({ level: "danger", text: `Kicking home from the turn point would take ${Math.round(kickBackMin)} min and more gas than you'd have. Turn sooner or rely on a buddy tow.` });
    else if (kickShorePsi < p.reservePsi) warnings.push({ level: "warn", text: `Kicking home from the turn would leave about ${Math.round(kickShorePsi)} psi, under your ${p.reservePsi} psi reserve.` });
  }
  if (p.currentMode === "with_out" && p.currentKn > 0) warnings.push({ level: "warn", text: "You plan to ride the current out and fight it back. Most DPV divers go into the current first." });

  return {
    feasible, limitedBy,
    scooterMin, turnMin, distanceFt,
    outSpeedFtMin: g.out, backSpeedFtMin: g.back,
    ata, psiPerMin, gasBottomMin, ascentPsi, turnPsi, endPsi,
    ndl, ead, mod, batteryUsableMin, batteryLeftPct,
    kickBackMin, kickShorePsi, kickSafeDistanceFt,
    totalRuntimeMin: scooterMin + ascentMin + stopMin,
    warnings
  };
}
