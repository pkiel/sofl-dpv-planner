// The cylinders and gas mixes a diver carries. Pure data and functions, no DOM.
// A tank is { use, o2, he, cylId, cuft, ratedPsi, startPsi }, with use "back", "stage" or "deco".
// On a rebreather the "back" tanks are the bailout.
const MAX_PPO2 = 1.4;
const DECO_PPO2 = 1.6;
const MIN_PPO2 = 0.18;

export const maxOperatingDepth = (o2Pct, ppo2 = MAX_PPO2) => (ppo2 / (o2Pct / 100) - 1) * 33;
/** Depth a deco gas is picked up at: its MOD at 1.6 ppO2, to the 10 ft stop (EAN50 at 70 ft, oxygen at 20 ft). */
export const switchDepthFt = o2Pct => Math.floor((maxOperatingDepth(o2Pct, DECO_PPO2) + 0.5) / 10) * 10;
/** Shallowest depth a lean mix can be breathed at. 0 means it is fine at the surface. */
export const minOperatingDepth = o2Pct => Math.max(0, maxOperatingDepth(o2Pct, MIN_PPO2));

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
const DOUBLES = SINGLES.map(c => ({
  id: `d-${c.id}`,
  name: `2x ${c.name}`,
  cuft: c.cuft * 2,
  psi: c.psi,
  doubles: true
}));
export const CYLINDERS = [...SINGLES, ...DOUBLES];
export const cylinderById = id => CYLINDERS.find(c => c.id === id) || null;
export const cylinderName = tank => cylinderById(tank.cylId)?.name || `${Math.round(tank.cuft * 10) / 10} cu ft`;

// ---------- Mixes ----------
const mix = (o2, he = 0) => ({ o2, he });
export const NITROX = [mix(21), mix(32), mix(36), mix(50), mix(100)];
export const TRIMIX = [mix(21, 35), mix(18, 45), mix(15, 55), mix(10, 70)];
export const mixId = ({ o2, he }) => (he ? `${o2}/${he}` : `${o2}`);
export const isStandardMix = tank => [...NITROX, ...TRIMIX].some(m => mixId(m) === mixId(tank));

/** Reads "32" as nitrox and "18/45" as trimix. Returns null for anything that can't be a gas. */
export function parseMix(text) {
  const match = /^\s*(\d+(?:\.\d+)?)\s*%?\s*(?:\/\s*(\d+(?:\.\d+)?)\s*%?\s*)?$/.exec(text);
  if (!match) return null;
  const [o2, he] = [+match[1], +(match[2] || 0)];
  return o2 >= 5 && o2 + he <= 100 ? { o2, he } : null;
}

// ---------- Tanks ----------
export function newTank(use, cylId, gas) {
  const { cuft, psi } = cylinderById(cylId);
  return { use, o2: gas.o2, he: gas.he || 0, cylId, cuft, ratedPsi: psi, startPsi: psi };
}
export const tankCuft = t => (t.ratedPsi > 0 ? (t.startPsi * t.cuft) / t.ratedPsi : 0);
/** What a tank is for, as shown in the Gear tab and on plan sheets. */
export const useLabel = (use, ccr) => ({ back: ccr ? "Bailout" : "Back gas", stage: "Stage", deco: "Deco" })[use];

/** The deco tank breathed first on the way up, with the depth of the switch, or null. */
export function firstDecoSwitch(tanks) {
  const [tank] = tanks.filter(t => t.use === "deco").sort((a, b) => a.o2 - b.o2);
  return tank ? { tank, depthFt: switchDepthFt(tank.o2) } : null;
}

// ---------- Plans saved before the tank list ----------
const OLD_DEFAULTS = {
  ...{ cylId: "al80", cylCuft: 77.4, cylRatedPsi: 3000, startPsi: 3000, o2Pct: 21 },
  ...{ stageCount: 0, stageCylId: "al80", stageStartPsi: 3000 }
};

/**
 * Tanks for a plan that stored one cylinder, a stage count and a separate list of gases
 * ({ name, o2, he, cyl, role }) that was only printed.
 */
export function tanksFromOldPlan(inputs = {}, gases = []) {
  const old = { ...OLD_DEFAULTS, ...inputs };
  const sameSize = c => c && Math.abs(c.cuft - old.cylCuft) < 0.5 && c.psi === +old.cylRatedPsi;
  const preset = [cylinderById(old.cylId), ...CYLINDERS].find(sameSize);

  // Phones couldn't change a gas's use from "Back gas", so go by the mix: 50% and up is deco.
  const isDeco = g => g.role === "Deco" || (g.role !== "Stage" && g.o2 >= 50 && old.o2Pct < 50);
  const deco = gases.filter(isDeco);
  const stages = gases.filter(g => g.role === "Stage");
  // The old gas dropdown had no trimix, so a trimix back gas could only be in the list.
  const trimix = gases.find(g => g.he > 0 && !deco.includes(g) && !stages.includes(g));

  const back = {
    use: "back",
    o2: trimix ? trimix.o2 : +old.o2Pct,
    he: trimix ? trimix.he : 0,
    cylId: preset?.id || "custom",
    cuft: +old.cylCuft,
    ratedPsi: +old.cylRatedPsi,
    startPsi: +old.startPsi
  };
  const listed = (g, use, fallback) => {
    const name = String(g.cyl || "").toLowerCase();
    return newTank(use, CYLINDERS.find(c => c.name.toLowerCase() === name)?.id || fallback, g);
  };
  const counted = Array.from({ length: Math.round(old.stageCount) || 0 }, (_, i) => ({
    ...newTank("stage", cylinderById(old.stageCylId) ? old.stageCylId : "al80", stages[i] || back),
    startPsi: +old.stageStartPsi
  }));
  return [
    back,
    ...counted,
    ...stages.slice(counted.length).map(g => listed(g, "stage", "al80")),
    ...deco.map(g => listed(g, "deco", "al40"))
  ];
}
