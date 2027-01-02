// Bühlmann ZH-L16 decompression with gradient factors, for open circuit, CCR and CCR bailout.
//
// A JavaScript port of the planning engine in Abysner (https://github.com/NeoTech-Software/Abysner),
// Copyright Neotech, licensed AGPL-3.0. This file is a derivative work under the same license (see LICENSE).
// Ported from Abysner's domain module: Buhlmann, DecompressionPlanner, DecoGrid, DivePlanner, DiveSegment and
// OxygenToxicityCalculator. test/deco-engine.test.js runs Abysner's own reference dives against it.
//
// Pressures are in bar and times in whole minutes. A gas is { o2, he } in fractions, plus an optional switchAmb:
// the ambient pressure it is switched to at, instead of its ppO2 limit. setpoint is null on open circuit.

// ---------- Physics ----------
const ATM_SEA_LEVEL = 1.01325;
const GRAVITY = 9.80665;
const R_GAS = 8.3144598;
const M_AIR = 0.0289644;
const T_ATM = 273.15 + 15;
const METERS_PER_FOOT = 0.3048;
const WATER_VAPOUR = 10 ** (10.196213020132939 - 1730.63 / (37 + 273.15 - 39.72399999999999)) / 100000;

/** Water density in kg/m3. */
export const SALINITY = { fresh: 1000, en13319: 1020, salt: 1030 };

const TOLERANCE = 1e-6;
const gt = (a, b) => a > b + TOLERANCE;
const ge = (a, b) => a >= b - TOLERANCE;
const lt = (a, b) => a < b - TOLERANCE;
const le = (a, b) => a <= b + TOLERANCE;
const eq = (a, b) => Math.abs(a - b) < TOLERANCE;
const ceilTolerant = v => Math.ceil(v - TOLERANCE);
const denoise = v => Math.round(v * 1e6) / 1e6;

const altitudeToPressure = meters => ATM_SEA_LEVEL * Math.exp(-meters / ((R_GAS * T_ATM) / (GRAVITY * M_AIR)));

// ---------- Gas ----------
const MOD_TOLERANCE = 0.05;
const MIN_PPO2 = 0.16;

export const sameGas = (a, b) => a === b || (!!a && !!b && a.o2 === b.o2 && a.he === b.he);

/** The richest gas breathable at this pressure, preferring ones within the narcotic limit. */
function bestGas(gases, amb, maxPpO2, maxEndAmb) {
  const limit = g => g.switchAmb ?? maxPpO2 / g.o2;
  const rank = g => [amb * (1 - g.he) <= maxEndAmb ? 1 : 0, g.o2, g.he];
  const better = (a, b) => {
    const [x, y] = [rank(a), rank(b)];
    const i = x.findIndex((v, k) => v !== y[k]);
    return i >= 0 && x[i] > y[i];
  };
  const usable = gases.filter(g => amb <= limit(g) + MOD_TOLERANCE);
  return usable.reduce((best, g) => (!best || better(g, best) ? g : best), null);
}

function fallbackGas(gases, amb) {
  const breathable = gases.filter(g => g.o2 * amb >= MIN_PPO2);
  if (breathable.length) return breathable.reduce((a, b) => (b.o2 < a.o2 ? b : a));
  return gases.length ? gases.reduce((a, b) => (b.o2 > a.o2 ? b : a)) : null;
}

function bestGasOrFallback(gases, current, amb, maxPpO2, maxEndAmb) {
  const best = bestGas(gases, amb, maxPpO2, maxEndAmb);
  if (best) return best;
  const fallback = fallbackGas(gases, amb);
  if (!fallback) return current;
  return !current || fallback.o2 < current.o2 ? fallback : current;
}

// ---------- Tissues ----------
// [N2 half-time, N2 a, N2 b, He half-time, He a, He b]
const ZH_L16C = [
  [5, 1.1696, 0.5578, 1.88, 1.6189, 0.477],
  [8, 1, 0.6514, 3.02, 1.383, 0.5747],
  [12.5, 0.8618, 0.7222, 4.72, 1.1919, 0.6527],
  [18.5, 0.7562, 0.7825, 6.99, 1.0458, 0.7223],
  [27, 0.62, 0.8126, 10.21, 0.922, 0.7582],
  [38.3, 0.5043, 0.8434, 14.48, 0.8205, 0.7957],
  [54.3, 0.441, 0.8693, 20.53, 0.7305, 0.8279],
  [77, 0.4, 0.891, 29.11, 0.6502, 0.8553],
  [109, 0.375, 0.9092, 41.2, 0.595, 0.8757],
  [146, 0.35, 0.9222, 55.19, 0.5545, 0.8903],
  [187, 0.3295, 0.9319, 70.69, 0.5333, 0.8997],
  [239, 0.3065, 0.9403, 90.34, 0.5189, 0.9073],
  [305, 0.2835, 0.9477, 115.29, 0.5181, 0.9122],
  [390, 0.261, 0.9544, 147.42, 0.5176, 0.9171],
  [498, 0.248, 0.9602, 188.24, 0.5172, 0.9217],
  [635, 0.2327, 0.9653, 240.03, 0.5119, 0.9267]
];

/** Inert gas pressure after t minutes, with the inspired pressure starting at `inspired` and changing at `rate`. */
function schreiner(p0, inspired, t, halfTime, rate) {
  const k = Math.LN2 / halfTime;
  return inspired + rate * (t - 1 / k) - (inspired - p0 - rate / k) * Math.exp(-k * t);
}

class Tissue {
  constructor(params, atm) {
    this.params = params;
    this.atm = atm;
    this.n2 = (atm - WATER_VAPOUR) * 0.79;
    this.he = 0;
  }

  get total() {
    return this.n2 + this.he;
  }

  load(start, end, gas, t, setpoint) {
    const fn2 = 1 - (gas.o2 + gas.he);
    const rate = (end - start) / t;
    const step = (inspiredN2, rateN2, inspiredHe, rateHe, minutes) => {
      this.n2 = schreiner(this.n2, inspiredN2, minutes, this.params[0], rateN2);
      this.he = schreiner(this.he, inspiredHe, minutes, this.params[3], rateHe);
    };
    if (setpoint === null) {
      const inspired = start - WATER_VAPOUR;
      return step(inspired * fn2, rate * fn2, inspired * gas.he, rate * gas.he, t);
    }
    // On the loop, oxygen is held at the setpoint and the rest is the diluent's inert gas. Shallower than the
    // setpoint the loop is pure oxygen.
    const limit = setpoint + WATER_VAPOUR;
    const inert = 1 - gas.o2;
    const loop = (from, minutes) =>
      from < limit
        ? step(0, 0, 0, 0, minutes)
        : step(
            (fn2 * (from - limit)) / inert,
            (fn2 * rate) / inert,
            (gas.he * (from - limit)) / inert,
            (gas.he * rate) / inert,
            minutes
          );
    const pureOxygen = minutes => step(0, 0, 0, 0, minutes);
    if (start > limit && end < limit) {
      const before = ((start - limit) / (start - end)) * t;
      loop(start, before);
      pureOxygen(t - before);
    } else if (start < limit && end > limit) {
      const before = ((limit - start) / (end - start)) * t;
      pureOxygen(before);
      loop(limit, t - before);
    } else {
      loop(start, t);
    }
  }

  /** The mixed-gas a and b values for what is in the tissue now. */
  get ab() {
    const [, an, bn, , ah, bh] = this.params;
    return [(an * this.n2 + ah * this.he) / this.total, (bn * this.n2 + bh * this.he) / this.total];
  }

  ceiling(gf) {
    const [a, b] = this.ab;
    return Math.max((this.total - a * gf) / (gf / b + 1 - gf), this.atm);
  }

  /** The ceiling with the gradient factor going from gfLow at the deepest ceiling to gfHigh at the surface. */
  tolerated(surface, lowest, gfHigh, gfLow) {
    const [a, b] = this.ab;
    const atSurface = (surface / b + a - surface) * gfHigh + surface;
    const atLowest = (lowest / b + a - lowest) * gfLow + lowest;
    if (atSurface >= atLowest) return 0;
    const slope =
      (lowest - surface + gfLow * ((lowest * (1 - b)) / b + a) - gfHigh * ((surface * (1 - b)) / b + a)) /
      (lowest - surface);
    const intercept = surface + gfHigh * ((surface * (1 - b)) / b + a) - slope * surface;
    return (this.total - intercept) / slope;
  }
}

class Buhlmann {
  constructor(atm, gfLow, gfHigh) {
    Object.assign(this, { atm, gfLow, gfHigh });
    this.lowestCeiling = 0;
    this.tissues = ZH_L16C.map(params => new Tissue(params, atm));
  }

  load(start, end, gas, t, setpoint) {
    for (const tissue of this.tissues) tissue.load(start, end, gas, t, setpoint);
  }

  /** The ceiling in bar. Also remembers the deepest one so far, which anchors the gradient factor slope. */
  ceiling() {
    for (const tissue of this.tissues) this.lowestCeiling = Math.max(this.lowestCeiling, tissue.ceiling(this.gfLow));
    const ceilings = this.tissues.map(t => t.tolerated(this.atm, this.lowestCeiling, this.gfHigh, this.gfLow));
    return Math.max(this.atm, ...ceilings);
  }

  snapshot() {
    return { lowestCeiling: this.lowestCeiling, gases: this.tissues.map(({ n2, he }) => ({ n2, he })) };
  }

  reset({ lowestCeiling, gases }) {
    this.lowestCeiling = lowestCeiling;
    this.tissues.forEach((tissue, i) => Object.assign(tissue, gases[i]));
  }
}

// ---------- Stop depths ----------
class DecoGrid {
  constructor(surface, step, lastStop) {
    Object.assign(this, { surface, step, lastStop });
  }

  /** The stop at or just below a ceiling. */
  snap(ceiling) {
    if (le(ceiling, this.surface)) return this.surface;
    const steps = ceilTolerant((ceiling - this.surface) / this.step);
    if (steps <= 0) return this.surface;
    const stop = this.surface + steps * this.step;
    return lt(stop, this.lastStop) ? this.lastStop : stop;
  }

  /** The next stop up. */
  next(from) {
    if (le(from, this.surface)) return this.surface;
    const steps = (from - this.surface) / this.step;
    const nearest = Math.round(steps);
    const next = eq(steps, nearest) ? nearest - 1 : Math.floor(steps);
    const stop = this.surface + next * this.step;
    return next <= 0 || lt(stop, this.lastStop) ? this.surface : stop;
  }

  isStop(amb) {
    const steps = (amb - this.surface) / this.step;
    return eq(steps, Math.round(steps));
  }
}

// ---------- Segments ----------
// A segment is { type, minutes, startP, endP, startDepth, endDepth, gas, setpoint, ceiling }. A depth change that
// crosses a setpoint switch also has setpointAtEnd.
export const DESCENT = "descent";
export const ASCENT = "ascent";
export const FLAT = "flat";
export const STOP = "stop";
export const SWITCH = "switch";

const isFlat = s => s.type !== DESCENT && s.type !== ASCENT;
const isStopOrSwitch = s => s.type === STOP || s.type === SWITCH;
const pressureRate = s => (s.minutes ? (s.endP - s.startP) / s.minutes : 0);

/**
 * Joins the one-minute segments into rows. With `foldTravel` a stop also includes the travel from the stop before
 * it and its gas switch, as in Abysner's basic deco table.
 */
export function compactSegments(segments, foldTravel = false) {
  const out = segments.map(s => ({ ...s }));
  const merge = (i, changes) => {
    out[i] = { ...out[i], minutes: out[i].minutes + out[i + 1].minutes, ceiling: out[i + 1].ceiling, ...changes };
    out.splice(i + 1, 1);
  };
  let i = 0;
  while (i < out.length - 1) {
    const [c, n] = [out[i], out[i + 1]];
    const joined = eq(c.endP, n.startP);
    const sameMode = c.setpoint === n.setpoint;
    const endSetpoint = n.setpointAtEnd ?? c.setpointAtEnd;
    const setpointAtEnd = endSetpoint === c.setpoint ? undefined : endSetpoint;
    if (isFlat(c) && c.type === n.type && joined && sameGas(c.gas, n.gas) && sameMode) {
      merge(i, { setpointAtEnd });
    } else if (
      !isFlat(c) &&
      eq(pressureRate(c), pressureRate(n)) &&
      joined &&
      sameGas(c.gas, n.gas) &&
      (sameMode || c.setpointAtEnd === n.setpoint)
    ) {
      merge(i, { endP: n.endP, endDepth: n.endDepth, setpointAtEnd });
    } else if (foldTravel && c.type === SWITCH && n.type === STOP && joined) {
      merge(i, {});
    } else if (foldTravel && c.type === ASCENT && isStopOrSwitch(n) && i > 0 && isStopOrSwitch(out[i - 1])) {
      merge(i, { ...n, minutes: c.minutes + n.minutes });
    } else {
      i++;
    }
  }
  return out;
}

// ---------- Ascent planning ----------
const MAX_STOP_MIN = 1000;

class DecompressionPlanner {
  constructor(model, grid, limits) {
    // limits: maxPpO2, maxEndAmb, ascentRate (bar/min), gasSwitchMin, toDepth(bar)
    Object.assign(this, { model, grid }, limits);
    this.lookingAhead = false;
    this.runtime = 0;
    this.ambient = grid.surface;
    this.decoGases = [];
    this.segments = [];
  }

  addFlat(p, gas, t, setpoint, type = FLAT) {
    this.add(p, p, gas, t, type, setpoint);
  }

  addDepthChange(start, end, gas, t, setpoint, setpointSwitch) {
    this.add(start, end, gas, t, start < end ? DESCENT : ASCENT, setpoint, setpoint === null ? null : setpointSwitch);
  }

  /** Records minute by minute, so the deepest ceiling is never missed. Lookahead takes it in one go. */
  add(start, end, gas, t, type, setpoint, setpointSwitch) {
    if (t <= 0 || this.lookingAhead) return this.apply(start, end, gas, t, type, setpoint, setpointSwitch);
    const at = minute => (minute === 0 ? start : minute === t ? end : start - (start - end) * (minute / t));
    let mode = setpoint;
    for (let m = 0; m < t; m++) mode = this.apply(at(m), at(m + 1), gas, 1, type, mode, setpointSwitch);
  }

  apply(start, end, gas, t, type, setpoint, setpointSwitch) {
    const at = setpointSwitch?.ambient;
    const crosses = at !== undefined && start < at !== end < at;
    let setpointAtEnd;
    if (t > 0 && crosses) {
      const share = Math.abs(at - start) / Math.abs(end - start);
      if (share > 0) this.model.load(start, at, gas, share * t, setpoint);
      if (share < 1) this.model.load(at, end, gas, (1 - share) * t, setpointSwitch.setpoint);
      setpointAtEnd = setpointSwitch.setpoint;
    } else if (t > 0) {
      this.model.load(start, end, gas, t, setpoint);
    }
    const [startDepth, endDepth, ceiling] = [start, end, this.model.ceiling()].map(this.toDepth);
    this.segments.push({
      ...{ type, minutes: t, startP: start, endP: end, startDepth, endDepth, gas, setpoint, ceiling },
      setpointAtEnd
    });
    this.runtime += t;
    this.ambient = end;
    return setpointAtEnd ?? setpoint;
  }

  /** Runs fn on the tissues, then puts everything back. */
  lookahead(fn) {
    const { runtime, ambient, segments, lookingAhead } = this;
    const saved = { runtime, ambient, segments, lookingAhead };
    const tissues = this.model.snapshot();
    this.segments = [...segments];
    this.lookingAhead = true;
    try {
      return fn();
    } finally {
      this.model.reset(tissues);
      Object.assign(this, saved);
    }
  }

  betterGas(current, amb) {
    return bestGasOrFallback(this.decoGases, current, amb, this.maxPpO2, this.maxEndAmb);
  }

  stopForCeiling() {
    return this.grid.snap(this.model.ceiling());
  }

  /** Goes up to a stop, switching gas on the way. Returns the gas breathed there. */
  ascend(from, to, gas, setpoint, setpointSwitch) {
    const openCircuit = setpoint === null;
    let current = from;
    let mode = setpoint;
    const switchHere = () => {
      const better = this.betterGas(gas, current);
      if (!openCircuit || !better || sameGas(better, gas) || !this.grid.isStop(current)) return;
      this.addFlat(current, gas, this.gasSwitchMin, mode, SWITCH);
      gas = better;
    };
    while (gt(current, to)) {
      switchHere();
      let target = to;
      if (openCircuit) {
        for (let stop = this.grid.next(current); ge(stop, target); stop -= this.grid.step) {
          const better = this.betterGas(gas, stop);
          if (better && !sameGas(better, gas)) {
            target = stop;
            break;
          }
        }
      }
      const minutes = Math.max(1, ceilTolerant(Math.abs(current - target) / this.ascentRate));
      this.addDepthChange(current, target, gas, minutes, mode, setpointSwitch);
      if (setpointSwitch && current > setpointSwitch.ambient && le(target, setpointSwitch.ambient))
        mode = setpointSwitch.setpoint;
      current = target;
    }
    switchHere();
    return gas;
  }

  /** Whether the ceiling is out of the way by the time the diver gets to `target`. */
  clearsDuringAscent(from, target, gas, setpoint, setpointSwitch) {
    if (lt(target, this.grid.surface)) return false;
    const ceiling = this.lookahead(() => {
      this.ascend(from, Math.max(target, this.grid.surface), gas, setpoint, setpointSwitch);
      return this.stopForCeiling();
    });
    return le(ceiling, target);
  }

  firstStop(from, gas, setpoint) {
    let ceiling;
    let next = this.stopForCeiling();
    do {
      ceiling = next;
      next = this.lookahead(() => {
        if (le(ceiling, this.grid.surface)) return this.grid.surface;
        this.ascend(from, ceiling, gas, setpoint);
        return this.stopForCeiling();
      });
    } while (gt(ceiling, next));
    const shallower = this.grid.next(next);
    if (gt(next, this.grid.surface) && this.clearsDuringAscent(from, shallower, gas, setpoint)) return shallower;
    return next;
  }

  /** Ascends to `to` with every stop needed on the way. Each stop is at least a minute. */
  decompress(to, setpoint, setpointSwitch) {
    if (setpoint === null) setpointSwitch = null;
    const from = this.ambient;
    const last = this.segments.at(-1);
    let gas = last.gas;
    if (setpoint === null && last.setpoint !== null) {
      // Bailing out: a minute to get onto the best open-circuit gas.
      const bailout = this.betterGas(null, from);
      if (bailout) {
        gas = bailout;
        this.addFlat(from, gas, 1, setpoint, SWITCH);
      }
    }

    let ceiling = this.firstStop(from, gas, setpoint);
    if (setpoint === null) {
      const better = this.betterGas(gas, from);
      if (better && !sameGas(better, gas)) {
        this.addFlat(from, gas, this.gasSwitchMin, setpoint, SWITCH);
        gas = better;
      }
    }
    if (gt(ceiling, from)) ceiling = from;
    else gas = this.ascend(from, Math.max(ceiling, to), gas, setpoint, setpointSwitch);

    let mode = setpoint;
    const switchAt = setpointSwitch?.ambient;
    if (setpointSwitch && from > switchAt && le(Math.max(ceiling, to), switchAt)) mode = setpointSwitch.setpoint;

    while (gt(ceiling, this.grid.surface)) {
      const stop = ceiling;
      if (le(stop, to)) break;
      if (setpointSwitch && le(stop, switchAt)) mode = setpointSwitch.setpoint;
      const next = Math.max(this.grid.next(stop), to);
      let minutes = 0;
      do {
        this.addFlat(stop, gas, 1, mode, STOP);
        minutes++;
        ceiling = Math.max(this.stopForCeiling(), to, next);
        if (gt(ceiling, next) && this.clearsDuringAscent(stop, next, gas, mode, setpointSwitch)) ceiling = next;
        if (minutes > MAX_STOP_MIN) throw new Error("These gases can't clear the deco within the gradient factors.");
      } while (gt(ceiling, next));
      gas = this.ascend(stop, ceiling, gas, mode, setpointSwitch);
    }
  }
}

// ---------- Oxygen exposure ----------
const ppO2At = (s, amb) => (s.setpoint === null ? s.gas.o2 * amb : Math.min(Math.max(s.setpoint, s.gas.o2 * amb), amb));

/** ppO2 at the deepest point of a row. */
export const segmentPpO2 = s => ppO2At(s, Math.max(s.startP, s.endP));

function cnsPercent(segments) {
  let cns = 0;
  for (const s of segments) {
    const p = ppO2At(s, (s.startP + s.endP) / 2);
    if (p <= 0.5) continue;
    const exponent = p <= 1.5 ? -11.7853 + 1.93873 * p : -23.6349 + 9.80829 * p;
    cns += s.minutes * 60 * Math.exp(exponent) * 100;
  }
  return cns;
}

function otuUnits(segments) {
  let otu = 0;
  for (const s of segments) {
    let [a, b] = [ppO2At(s, s.startP), ppO2At(s, s.endP)];
    let minutes = s.minutes;
    if (a <= 0.5 && b <= 0.5) continue;
    if (a <= 0.5) {
      minutes *= (b - 0.5) / (b - a);
      a = 0.5;
    } else if (b <= 0.5) {
      minutes *= (a - 0.5) / (a - b);
      b = 0.5;
    }
    const mean = a + b - 1;
    otu += mean ** (5 / 6) * (1 - (5 * (b - a) ** 2) / 216 / (mean * mean)) * minutes;
  }
  return otu;
}

// ---------- Dives ----------
/** Depths, rates and altitude are in `units`, "ft" or "m". */
export const DEFAULT_CONFIG = {
  units: "ft",
  gfLow: 0.5,
  gfHigh: 0.8,
  salinity: "en13319",
  altitude: 0,
  ascentRate: 33,
  descentRate: 66,
  decoStep: 10,
  lastStop: 20,
  maxEnd: 98,
  maxPpO2: 1.6, // for choosing deco and bailout gas
  gasSwitchMin: 1,
  lowSetpoint: 0.7, // on the descent
  highSetpoint: 1.3,
  highSetpointDepth: null, // where the descent goes to the high setpoint. null = on reaching the bottom
  lowSetpointDepth: null // where the ascent goes back to the low setpoint. null = never
};

/** Plans dives one after another. What's left in the tissues carries over to the next dive. */
export class DivePlanner {
  constructor(config) {
    const c = (this.config = { ...DEFAULT_CONFIG, ...config });
    const meters = c.units === "ft" ? METERS_PER_FOOT : 1;
    const density = SALINITY[c.salinity];
    this.surface = altitudeToPressure(c.altitude * meters);
    this.toBar = distance => (distance * meters * density * GRAVITY) / 1e5;
    this.toAmbient = depth => this.toBar(depth) + this.surface;
    this.toDepth = amb => denoise((((amb - this.surface) / (density * GRAVITY)) * 1e5) / meters);
    this.model = new Buhlmann(this.surface, c.gfLow, c.gfHigh);
  }

  addSurfaceInterval(minutes) {
    if (minutes > 0) this.model.load(this.surface, this.surface, { o2: 0.21, he: 0 }, minutes, null);
  }

  /** addDive() without leaving anything in the tissues. */
  previewDive(dive) {
    const tissues = this.model.snapshot();
    try {
      return this.addDive(dive);
    } finally {
      this.model.reset(tissues);
    }
  }

  /**
   * levels: [{ depth, minutes }], minutes including the travel to that depth.
   * gas: bottom gas, or the diluent with ccr. decoGases: every gas the ascent may use; on CCR only for a bailout.
   * bailout: leave the loop at the end of the last level.
   * Returns { segments, ascentFrom, cns, otu }, where segments[ascentFrom] starts the final ascent.
   */
  addDive({ levels, gas, decoGases = [], ccr = false, bailout = false }) {
    const c = this.config;
    const setpoint = ccr ? c.highSetpoint : null;
    const switchTo = (depth, value) =>
      ccr && depth != null ? { ambient: this.toAmbient(depth), setpoint: value } : null;
    const toHigh = switchTo(c.highSetpointDepth, c.highSetpoint);
    const toLow = switchTo(c.lowSetpointDepth, c.lowSetpoint);
    const planner = new DecompressionPlanner(
      this.model,
      new DecoGrid(this.surface, this.toBar(c.decoStep), this.toAmbient(c.lastStop)),
      {
        maxPpO2: c.maxPpO2,
        maxEndAmb: this.toAmbient(c.maxEnd),
        ascentRate: this.toBar(c.ascentRate),
        gasSwitchMin: c.gasSwitchMin,
        toDepth: this.toDepth
      }
    );

    let current = this.surface;
    for (const { depth, minutes } of levels) {
      const target = this.toAmbient(depth);
      const startedAt = planner.runtime;
      if (target > current) {
        const travel = Math.max(1, ceilTolerant((target - current) / this.toBar(c.descentRate)));
        if (travel > minutes) throw new Error(`${minutes} min isn't enough time to reach ${depth} ${c.units}.`);
        planner.addDepthChange(current, target, gas, travel, ccr ? c.lowSetpoint : null, toHigh);
      } else if (target < current) {
        planner.decoGases = [gas]; // deco gas is for the final ascent
        planner.decompress(target, setpoint, toLow);
      }
      const left = minutes - (planner.runtime - startedAt);
      if (left < 0) throw new Error(`${minutes} min isn't enough for the stops on the way up to ${depth} ${c.units}.`);
      if (left > 0) planner.addFlat(target, gas, left, setpoint);
      current = target;
    }
    const ascentFrom = planner.segments.length;
    planner.decoGases = decoGases;
    planner.decompress(this.surface, bailout ? null : setpoint, bailout ? null : toLow);
    const { segments } = planner;
    return { segments, ascentFrom, cns: cnsPercent(segments), otu: otuUnits(segments) };
  }
}
