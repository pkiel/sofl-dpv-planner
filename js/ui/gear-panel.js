// Gear tab: rig, scooter and gas numbers, and what the dive needs against what you carry.
import {
  CYLINDERS,
  cylinderById,
  DEFAULT_PLAN,
  FT_PER_MIN_PER_KNOT,
  gaugeReading,
  groundSpeeds,
  manualShape,
  requirements,
  TEXT_KEYS
} from "../core/planner.js";
import { hourAtEntry } from "../forecast.js";
import { $, html, nothing, render } from "../lib/dom.js";
import { emit, on } from "../lib/events.js";
import { fmt, gasName, yards } from "../lib/format.js";
import { hasRoute, isBoatDrop } from "../trip.js";
import { drawnShape, maxDepthFt } from "../trip-route.js";

const MPH_PER_KNOT = 1.1508;
const form = $("#plan-form");
const isPreset = p => {
  const c = cylinderById(p.cylId);
  return c && sameCylinder(c, p);
};
const sameCylinder = (c, p) => Math.abs(c.cuft - p.cylCuft) < 0.5 && c.psi === +p.cylRatedPsi;

// ---------- Form ----------
/** The numbers in the form right now, in the shape of DEFAULT_PLAN. */
export function planInputs() {
  const read = key => (TEXT_KEYS.includes(key) ? form[key].value : parseFloat(form[key].value) || 0);
  return Object.fromEntries(Object.keys(DEFAULT_PLAN).map(key => [key, read(key)]));
}

/** Fills the form; anything missing gets its default. */
export function setPlanInputs(inputs) {
  const values = { ...DEFAULT_PLAN, ...inputs };
  // Plans saved before the cylinder list, or a preset with edited numbers: match by size, else custom.
  if (!isPreset(values)) values.cylId = CYLINDERS.find(c => sameCylinder(c, values))?.id || "custom";
  offerGas(values.o2Pct);
  for (const key of Object.keys(DEFAULT_PLAN)) form[key].value = values[key];
  syncForm();
  emit("inputs");
}

/** Adds a mix that isn't in the list, so a saved plan can still show it. */
function offerGas(o2Pct) {
  const known = [...form.o2Pct.options].some(option => +option.value === +o2Pct);
  if (o2Pct && !known) form.o2Pct.add(new Option(gasName(o2Pct), o2Pct));
}

/** Shows the fields for the rig and reserve method (see the CSS), and locks a preset cylinder's size. */
function syncForm() {
  const ccr = form.rig.value === "ccr";
  form.dataset.rig = form.rig.value;
  form.dataset.reserve = form.reserveMode.value;
  form.dataset.stages = form.stageCount.value;
  form.cylCuft.readOnly = form.cylRatedPsi.readOnly = form.cylId.value !== "custom";
  $("#lbl-gas").textContent = ccr ? "Bailout gas" : "Gas";
  $("#lbl-cyl").textContent = ccr ? "Bailout cylinder" : "Cylinder";
  $("#title-gas").textContent = ccr ? "Bailout" : "Gas";
  $("#title-reserve").textContent = ccr ? "Bailout plan" : "Reserve";
  $("#lbl-tow").textContent = ccr ? "Ride home (ft/min)" : "Tow speed (ft/min)";
}

function fillFromCylinder({ target }) {
  const cylinder = cylinderById(target.value);
  if (!cylinder) return;
  if (target === form.stageCylId) form.stageStartPsi.value = cylinder.psi;
  if (target === form.cylId) {
    form.cylCuft.value = cylinder.cuft;
    form.cylRatedPsi.value = form.startPsi.value = cylinder.psi;
  }
}

function useForecastCurrent() {
  const { currentKn } = hourAtEntry();
  if (currentKn == null) return;
  form.currentKn.value = currentKn.toFixed(1);
  emit("inputs");
}

export function initGearPanel() {
  const options = cylinders => cylinders.map(c => html`<option value=${c.id}>${c.name}</option>`);
  const singles = CYLINDERS.filter(c => !c.doubles);
  const doubles = CYLINDERS.filter(c => c.doubles);
  render(
    html`
      <optgroup label="Single">${options(singles)}</optgroup>
      <optgroup label="Doubles">${options(doubles)}</optgroup>
      <option value="custom">Custom…</option>`,
    form.cylId
  );
  render(options(singles), form.stageCylId);

  form.oninput = e => {
    fillFromCylinder(e);
    syncForm();
    emit("inputs");
  };
  $("#btn-use-current").onclick = useForecastCurrent;
  on("route inputs details forecast", update);
  setPlanInputs(DEFAULT_PLAN);
}

// ---------- Results ----------
/**
 * The dive the Gear tab sizes for: the drawn route if there is one, else Distance out at scooter speed.
 * A boat drop is a drift dive: you can surface anywhere, so it gets plain min gas for a direct ascent.
 */
export function plannedDive() {
  const inputs = planInputs();
  const shape = hasRoute() ? drawnShape(inputs.depthFt) : manualShape({ ...inputs, drift: isBoatDrop() });
  return { inputs, ...requirements(inputs, shape) };
}

const minutes = min => (isFinite(min) ? `${fmt(min)} min` : "not possible");
const cuft = volume => `${fmt(volume)} cu ft`;

function update() {
  const dive = plannedDive();
  const { inputs: p, gas, pool, ccr } = dive;
  const knots = p.dpvSpeedFtMin / FT_PER_MIN_PER_KNOT;
  $("#speed-hint").textContent =
    `${p.dpvSpeedFtMin} ft/min is about ${fmt(knots, 1)} kn or ${fmt(knots * MPH_PER_KNOT, 1)} mph.`;
  $("#reserve-sub").textContent = { bailout: "rebreather bailout", minGas: "min gas", fixed: "" }[gas.reserve.kind];
  $("#reserve-hint").textContent = reserveText(dive);
  $("#stage-hint").textContent = pool.stages
    ? `${pool.stages}x ${pool.stageName} add ${cuft(pool.stage)} to your ${cuft(pool.back)} ${ccr ? "bailout" : "back gas"}. ` +
      `Gas is pooled; gauge readings assume you breathe the stage${pool.stages > 1 ? "s" : ""} first.`
    : "";
  render(results(dive), $("#plan-results"));
}

/** How the reserve was worked out, in words. */
function reserveText({ inputs: p, shape, gas: { reserve }, ccr }) {
  if (reserve.kind === "fixed") return `Fixed ${fmt(p.reservePsi)} psi reserve.`;
  const depth = `${Math.round(shape.depthFt)} ft`;
  const solve = `${fmt(p.problemMin)} min`;
  const sac = `${fmt(p.stressSacCuftMin, 2)} cu ft/min`;
  if (shape.drift) {
    return ccr
      ? `Boat drift dive: bail out at ${depth}, ${solve} to sort it out, then ascend straight to the surface. One diver at ${sac}.`
      : `Min gas for a boat drift dive: ${solve} solving the problem at ${depth}, then a direct ascent to the surface ` +
          `(${fmt(reserve.ascentMin, 1)} min). Two divers on your gas at ${sac} each. No tow to shore, so distance doesn't change it.`;
  }
  const rideDepth = `${fmt(reserve.rideDepthFt)} ft (${fmt(reserve.rideDepthFt / 33 + 1, 1)} ATA)`;
  const ride = `${fmt(p.towSpeedFtMin)} ft/min (${minutes(reserve.homeMin)} with the current)`;
  return ccr
    ? `Bail out at ${depth} at the farthest point, ${solve} to sort it out, climb to ${rideDepth}, ride to shore at ${ride}. One diver at ${sac}.`
    : `Min gas, sized for the farthest point from shore: ${solve} solving the problem at ${depth}, climb to ${rideDepth}, ` +
        `then your buddy's scooter tows you to shore there at ${ride}. Two divers on your gas at ${sac} each.`;
}

/** Where the dive's distance, depth and time come from, in words. */
function sourceText({ inputs: p, shape }) {
  const depth = `${Math.round(shape.depthFt)} ft`;
  const time = `${fmt(shape.totalMin)} min`;
  if (shape.source === "route") {
    const max = `max ${depth}${maxDepthFt() == null ? " (Max depth field)" : ""}`;
    const scooting = `${time} of scooting at ${fmt(shape.speedFtMin)} ft/min.`;
    return shape.drift
      ? `Your route from the boat drop: ${max}, ${scooting} Drift dive, so you can ascend anywhere.`
      : `Your route: farthest point ${yards(shape.outFt)} yd out, ${max}, ${scooting}`;
  }
  const out = `No route drawn: ${fmt(p.plannedOutYd)} yd`;
  const speed = `at ${fmt(p.dpvSpeedFtMin)} ft/min`;
  return shape.drift
    ? `${out} of scooting from the boat drop at ${depth}, ${speed} (${time}). Draw a route to use it instead.`
    : `${out} out and back at ${depth}, ${speed} (${time} of scooting). Draw a route to use it instead.`;
}

const card = (label, value, note, ok) => html`
  <div class=${ok ? "" : "short"}>
    <div class="muted small">${label}</div><div class="big">${value}</div><div class="small muted">${note}</div>
  </div>`;
const row = (label, value) => html`<tr><td>${label}</td><td>${value}</td></tr>`;

function results(dive) {
  const { ccr, warnings } = dive;
  return html`
    <h2>What this dive needs</h2>
    <p class="small muted">${sourceText(dive)}</p>
    <div class="results-grid">${cards(dive)}</div>
    <table><tbody>${tableRows(dive)}</tbody></table>
    ${warnings.map(w => html`<div class="warn ${w.level}">${w.text}</div>`)}
    ${warnings.length ? nothing : html`<div class="ok-note">You carry enough ${ccr ? "bailout" : "gas"} and battery for this dive.</div>`}`;
}

function cards({ inputs: p, shape, battery, gas, pool, ccr }) {
  const cylinder = cylinderById(p.cylId)?.name || `${fmt(p.cylCuft, 1)} cu ft`;
  const stages = `${pool.stages}x ${pool.stageName}`;
  const carried = `you carry ${cuft(gas.haveCuft)}${pool.stages ? ` (${cylinder} + ${stages})` : ` in your ${cylinder}`}`;
  const gauge = volume => gaugeReading(p, volume);
  const remaining = volume => (volume > 0 ? cuft(volume) : "Out of gas");
  const reserveAtEnd = `min gas is ${cuft(gas.endReserve)} (${gauge(gas.endReserve)})`;

  const needed = ccr
    ? card("Bailout needed", cuft(gas.needCuft), `${carried}, ${gasName(p.o2Pct)}`, gas.ok)
    : card("Gas needed", cuft(gas.needCuft), carried, gas.ok);
  const batteryNeeded = card(
    "Battery needed",
    `${fmt(battery.needMin)} min`,
    `of ${fmt(battery.usableMin)} min usable (${fmt(battery.burnMin)} min burn, ${fmt(p.batteryReservePct)}% reserve)`,
    battery.ok
  );
  if (ccr) return [needed, batteryNeeded];

  const endOk = gas.endCuft >= gas.endReserve;
  if (shape.drift && gas.reserve.kind !== "fixed") {
    const note = gas.endCuft > 0 ? `${gauge(gas.endCuft)}; ${reserveAtEnd}` : "before the planned end";
    return [needed, batteryNeeded, card("At the end of the dive", remaining(gas.endCuft), note, endOk)];
  }
  const minGasThere = `min gas there is ${cuft(gas.reserve.cuft)} (${gauge(gas.reserve.cuft)})`;
  return [
    needed,
    batteryNeeded,
    card(
      "At the farthest point",
      remaining(gas.atFarCuft),
      gas.atFarCuft > 0 ? `${gauge(gas.atFarCuft)}; ${minGasThere}` : minGasThere,
      gas.atFarCuft >= gas.reserve.cuft
    ),
    card(
      "Back at the exit",
      remaining(gas.endCuft),
      gas.endCuft > 0 ? gauge(gas.endCuft) : "before you get back",
      endOk
    )
  ];
}

function tableRows({ inputs: p, shape, gas, ccr }) {
  const depth = `${Math.round(shape.depthFt)} ft`;
  const volume = v => `${cuft(v)} (${gaugeReading(p, v)})`;
  const reserveName = ccr ? "Bailout" : "Min gas";
  const drift = shape.drift && gas.reserve.kind !== "fixed";
  const toFar = drift ? "" : `, ${cuft(gas.toFarCuft)} to the farthest point`;
  const use = ccr
    ? nothing
    : row(`Gas use at ${depth}`, `${fmt(gas.usePerMin, 2)} cu ft/min${toFar}, ${cuft(gas.diveCuft)} for the dive`);
  if (drift) {
    return [
      use,
      row(`${reserveName} (direct ascent from ${depth})`, `${volume(gas.reserve.cuft)}, the same anywhere on the dive`)
    ];
  }
  const kickSpeed = groundSpeeds(p.swimSpeedFtMin, p.currentKn, p.currentMode).back;
  const kickMin = kickSpeed > 0 ? shape.outFt / kickSpeed : Infinity;
  return [
    use,
    row(`${reserveName} for the farthest point`, volume(gas.reserve.cuft)),
    ccr ? nothing : row("Reserve back at the exit", volume(gas.endReserve)),
    row(
      "Kick home alone from the farthest point",
      isFinite(kickMin) ? `${fmt(kickMin)} min` : "not possible against the current"
    )
  ];
}
