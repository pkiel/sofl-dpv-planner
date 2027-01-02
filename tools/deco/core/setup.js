// What the diver enters on the Deco Planner: the form's values, their defaults, and turning them into numbers.
// Numbers stay as typed (text) in the form and are checked by readSetup().
import { parseMix } from "../../../shared/core/tanks.js";

/** Example gases for each rig. */
export const RIG_GASES = {
  oc: { bottomGas: "21/35", decoGases: ["50", "100"] },
  ccr: { bottomGas: "16/50", decoGases: ["21/35", "50", "100"] }
};

export const DEFAULT_SETUP = {
  rig: "oc", // "oc" or "ccr"
  dives: [{ surfaceMin: 60, ...RIG_GASES.oc, levels: [{ depth: 150, minutes: 30 }] }],
  gfLow: 50,
  gfHigh: 80,
  lowSetpoint: 0.7,
  highSetpoint: 1.3,
  highSetpointDepth: "", // empty = on reaching the bottom
  lowSetpointDepth: "", // empty = never
  diluentIsBailout: false,
  salinity: "en13319",
  altitude: 0,
  ascentRate: 33,
  descentRate: 66,
  decoStep: 10,
  lastStop: 20,
  maxEnd: 98,
  maxPpO2: 1.6,
  gasSwitchMin: 1,
  usualSwitches: true, // switch at USUAL_SWITCH_FT instead of the maxPpO2 depth
  sacBottom: 0.75,
  sacDeco: 0.5,
  tables: {
    ...{ depthFrom: 110, depthTo: 200, depthStep: 10, timeFrom: 15, timeTo: 60, timeStep: 5 },
    ...{ print: "both", orientation: "portrait", perPage: 5 },
    ...{ smallBottle: 40, largeBottle: 80, deepLimit: 5, fastRate: 30, slowRate: 10 }
  }
};

/** Settings merged over the defaults, so setups saved before a setting existed still open. */
export function completeSetup(saved = {}) {
  const setup = structuredClone({ ...DEFAULT_SETUP, ...saved });
  setup.tables = { ...DEFAULT_SETUP.tables, ...saved.tables };
  return setup;
}

/** What "my defaults" keeps: everything except the extra dives and levels. */
export function defaultsFrom(setup) {
  const [first] = setup.dives;
  return structuredClone({ ...setup, dives: [{ ...first, levels: first.levels.slice(0, 1) }] });
}

// ---------- Gas ----------
/** Depths (ft) gases are switched to in practice, used ahead of the ppO2 rule. */
const USUAL_SWITCH_FT = { 100: 20, 50: 70, "35/25": 120, 32: 120, "21/35": 190 };

/** "21/35", "50", "air" or "O2" as { o2, he } in percent, or null. */
export function readMix(text) {
  const name = String(text).trim().toLowerCase();
  if (name === "air") return { o2: 21, he: 0 };
  return parseMix(["o2", "oxygen"].includes(name) ? "100" : name);
}

/** Percents to the engine's gas. */
export const toGas = ({ o2, he }) => ({ o2: o2 / 100, he: he / 100 });

/** "16/50" for trimix, "50%" for nitrox and oxygen, from an engine gas. */
export const gasLabel = gas => {
  const [o2, he] = [gas.o2, gas.he].map(f => Math.round(f * 1000) / 10);
  return he > 0 ? `${o2}/${he}` : `${o2}%`;
};

export const usualSwitchFt = gas => USUAL_SWITCH_FT[gasLabel(gas).replace("%", "")] ?? null;

// ---------- Reading the form ----------
// [smallest, largest, name] of each number
const LIMITS = {
  gfLow: [5, 100, "GF low"],
  gfHigh: [5, 100, "GF high"],
  lowSetpoint: [0.2, 1.6, "Low setpoint"],
  highSetpoint: [0.4, 1.6, "High setpoint"],
  altitude: [0, 15000, "Altitude"],
  ascentRate: [3, 100, "Ascent rate"],
  descentRate: [5, 200, "Descent rate"],
  decoStep: [5, 30, "Stop spacing"],
  lastStop: [5, 40, "Last stop"],
  maxEnd: [30, 300, "Max END"],
  maxPpO2: [1, 1.7, "Deco gas ppO2"],
  gasSwitchMin: [0, 10, "Gas switch time"],
  sacBottom: [0.1, 5, "Bottom SAC"],
  sacDeco: [0.1, 5, "Deco SAC"]
};
const TABLE_LIMITS = {
  depthFrom: [30, 500, "From depth"],
  depthTo: [30, 500, "To depth"],
  depthStep: [1, 100, "Depth step"],
  timeFrom: [1, 600, "From time"],
  timeTo: [1, 600, "To time"],
  timeStep: [1, 120, "Time step"],
  perPage: [1, 8, "Depths per page"],
  smallBottle: [1, 500, "Small bottle"],
  largeBottle: [1, 500, "Large bottle"],
  deepLimit: [0, 100, "Deep stops limit"],
  fastRate: [1, 100, "Ascent to first stop"],
  slowRate: [1, 100, "Ascent from last stop"]
};
const MAX_COLUMNS = 14; // what fits across an A6 card
const MAX_DEPTHS = 40;

function number(value, [min, max, name], whole = false) {
  const n = String(value).trim() === "" ? NaN : Number(value);
  if (!(n >= min && n <= max)) throw new Error(`${name} must be ${min} to ${max}.`);
  if (whole && !Number.isInteger(n)) throw new Error(`${name} must be a whole number.`);
  return n;
}
const optional = (value, limits) => (String(value ?? "").trim() === "" ? null : number(value, limits));
const gas = (text, name) => {
  const mix = readMix(text);
  if (!mix) throw new Error(`${name}: enter O2 % for nitrox (32) or O2/He for trimix (18/45).`);
  return toGas(mix);
};

function readDive(dive, i, ccr) {
  const bottomName = ccr ? "Diluent" : "Bottom gas";
  const bottomGas = gas(dive.bottomGas, bottomName);
  if (bottomGas.o2 >= 1) throw new Error(`${bottomName} can't be pure oxygen.`);
  const decoGases = dive.decoGases.map(text => gas(text, ccr ? "Bailout gas" : "Deco gas"));
  if (ccr && !decoGases.length) throw new Error("Add at least one bailout gas.");
  const levels = dive.levels.map(level => ({
    depth: number(level.depth, [10, 500, "Depth"]),
    minutes: number(level.minutes, [1, 600, "Time"], true)
  }));
  return {
    surfaceMin: i ? number(dive.surfaceMin, [0, 2880, "Surface interval"], true) : 0,
    bottomGas,
    decoGases,
    levels
  };
}

/**
 * The form as numbers: { ccr, dives, config, sacBottom, sacDeco, ... }, with config for the engine.
 * Throws an Error that says what to fix.
 */
export function readSetup(setup) {
  const ccr = setup.rig === "ccr";
  const unused = ccr ? [] : ["lowSetpoint", "highSetpoint"];
  const values = {};
  for (const [key, limits] of Object.entries(LIMITS)) {
    if (!unused.includes(key)) values[key] = number(setup[key], limits, key === "gasSwitchMin");
  }
  if (values.gfLow > values.gfHigh) throw new Error("GF low can't be higher than GF high.");
  if (values.lowSetpoint > values.highSetpoint) throw new Error("The low setpoint can't be higher than the high one.");
  const { gfLow, gfHigh, sacBottom, sacDeco, ...rest } = values;
  const config = { ...rest, gfLow: gfLow / 100, gfHigh: gfHigh / 100, salinity: setup.salinity };
  if (ccr) {
    config.highSetpointDepth = optional(setup.highSetpointDepth, [1, 500, "High setpoint depth"]);
    config.lowSetpointDepth = optional(setup.lowSetpointDepth, [1, 500, "Low setpoint depth"]);
  }
  return {
    ...{ ccr, config, sacBottom, sacDeco },
    diluentIsBailout: !!setup.diluentIsBailout,
    usualSwitches: !!setup.usualSwitches,
    dives: setup.dives.map((dive, i) => {
      try {
        return readDive(dive, i, ccr);
      } catch (err) {
        throw new Error(setup.dives.length > 1 ? `Dive ${i + 1}: ${err.message}` : err.message, { cause: err });
      }
    })
  };
}

const range = (from, to, step) =>
  Array.from({ length: Math.floor((to - from) / step + 1e-9) + 1 }, (_, i) => from + i * step);

/** The pragmatic table options as numbers, with the lists of depths and times. Throws like readSetup(). */
export function readTables(tables) {
  const whole = ["timeFrom", "timeTo", "timeStep", "perPage"];
  const t = { ...tables };
  for (const [key, limits] of Object.entries(TABLE_LIMITS)) t[key] = number(tables[key], limits, whole.includes(key));
  if (t.depthTo < t.depthFrom || t.timeTo < t.timeFrom) throw new Error("Each range must go from small to large.");
  const depths = range(t.depthFrom, t.depthTo, t.depthStep);
  const times = range(t.timeFrom, t.timeTo, t.timeStep);
  if (times.length > MAX_COLUMNS)
    throw new Error(`That's ${times.length} bottom times. Up to ${MAX_COLUMNS} fit on a card, so use a bigger step.`);
  if (depths.length > MAX_DEPTHS) throw new Error(`That's ${depths.length} depths. Use ${MAX_DEPTHS} or fewer.`);
  return { ...t, depths, times };
}
