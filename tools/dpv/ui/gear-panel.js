// Gear tab: rig, scooter and gas numbers, and what the dive needs against what you carry.
import {
  completePlan,
  DEFAULT_PLAN,
  FT_PER_MIN_PER_KNOT,
  gaugeReading,
  groundSpeeds,
  manualShape,
  requirements,
  TEXT_KEYS
} from "../core/planner.js";
import { cylinderName } from "../../../shared/core/tanks.js";
import { hourAtEntry } from "../forecast.js";
import { $, html, nothing, render } from "../../../shared/lib/dom.js";
import { emit, on } from "../../../shared/lib/events.js";
import { fmt, yards } from "../../../shared/lib/format.js";
import { hasRoute, isBoatDrop } from "../trip.js";
import { drawnShape, maxDepthFt } from "../trip-route.js";
import { initTankList, readTanks, setTanks } from "./tank-list.js";

const MPH_PER_KNOT = 1.1508;
const form = $("#plan-form");
let depthIsManual = false; // the diver typed a max depth, so it no longer follows the route

// ---------- Form ----------
/** The numbers in the form right now, in the shape of DEFAULT_PLAN. */
export function planInputs() {
  const read = key => (TEXT_KEYS.includes(key) ? form[key].value : parseFloat(form[key].value) || 0);
  const fields = Object.keys(DEFAULT_PLAN).filter(key => form[key]);
  const inputs = Object.fromEntries(fields.map(key => [key, read(key)]));
  return { ...inputs, depthFt: inputs.depthFt || deepestWaypointFt() || 0, depthIsManual, tanks: readTanks() };
}

/** Fills the form; anything missing gets its default. */
export function setPlanInputs(inputs) {
  const values = completePlan(inputs);
  for (const key of Object.keys(DEFAULT_PLAN)) if (form[key]) form[key].value = values[key];
  depthIsManual = !!values.depthIsManual;
  setTanks(values.tanks);
  syncForm();
  emit("inputs");
}

// ---------- Max depth ----------
/** Deepest waypoint of a drawn route, or null. An entry on its own isn't a dive yet. */
function deepestWaypointFt() {
  const depth = hasRoute() ? maxDepthFt() : null;
  return depth == null ? null : Math.round(depth);
}

/** Keeps Max depth on the deepest waypoint, unless the diver set their own or is typing one. */
function followRouteDepth() {
  const typing = document.activeElement === form.depthFt && form.depthFt.value === "";
  const deepest = deepestWaypointFt();
  if (!depthIsManual && !typing && deepest != null) form.depthFt.value = deepest;
}

function useRouteDepth() {
  depthIsManual = false;
  emit("inputs");
}

function depthHint(depthFt) {
  const deepest = deepestWaypointFt();
  if (deepest == null) return nothing;
  if (!depthIsManual) return "From your deepest waypoint. Type a depth to set your own.";
  const reset = html`<button type="button" class="link-btn" @click=${useRouteDepth}>Use ${deepest} ft</button>`;
  return deepest > depthFt
    ? html`<span class="depth-warn">Your deepest waypoint is ${deepest} ft, deeper than this.</span> ${reset}`
    : html`Set by you. Your deepest waypoint is ${deepest} ft. ${reset}`;
}

// ---------- Form behavior ----------
/** Shows the fields for the rig and reserve method (see the CSS). */
function syncForm() {
  const ccr = form.rig.value === "ccr";
  form.dataset.rig = form.rig.value;
  form.dataset.reserve = form.reserveMode.value;
  $("#title-gas").textContent = ccr ? "Bailout" : "Gas";
  $("#title-reserve").textContent = ccr ? "Bailout plan" : "Reserve";
  $("#lbl-tow").textContent = ccr ? "Ride home (ft/min)" : "Tow speed (ft/min)";
}

function useForecastCurrent() {
  const { currentKn } = hourAtEntry();
  if (currentKn == null) return;
  form.currentKn.value = currentKn.toFixed(1);
  emit("inputs");
}

export function initGearPanel() {
  initTankList(() => form.rig.value === "ccr");
  form.oninput = e => {
    if (e.target === form.depthFt) depthIsManual = form.depthFt.value !== "";
    syncForm();
    emit("inputs");
  };
  form.depthFt.onblur = () => form.depthFt.value === "" && emit("inputs");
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
  followRouteDepth();
  const dive = plannedDive();
  const { inputs: p, gas, pool, ccr } = dive;
  const knots = p.dpvSpeedFtMin / FT_PER_MIN_PER_KNOT;
  $("#speed-hint").textContent =
    `${p.dpvSpeedFtMin} ft/min is about ${fmt(knots, 1)} kn or ${fmt(knots * MPH_PER_KNOT, 1)} mph.`;
  $("#reserve-sub").textContent = { bailout: "rebreather bailout", minGas: "min gas", fixed: "" }[gas.reserve.kind];
  $("#reserve-hint").textContent = reserveText(dive);
  render(depthHint(p.depthFt), $("#depth-hint"));
  $("#gas-hint").textContent = pool.stageTanks.length
    ? `${cuft(pool.back)} ${ccr ? "bailout" : "back gas"} plus ${cuft(pool.stage)} in stages. ` +
      "Gauge readings assume you breathe the stages first."
    : "";
  render(results(dive), $("#plan-results"));
}

/** How the reserve was worked out, in words. */
function reserveText({ inputs: p, shape, gas: { reserve }, ccr }) {
  if (reserve.kind === "fixed") return `Fixed ${fmt(p.reservePsi)} psi reserve.`;
  const depth = `${Math.round(shape.depthFt)} ft`;
  const solve = `${fmt(p.problemMin)} min`;
  const sac = `${fmt(p.stressSacCuftMin, 2)} cu ft/min`;
  const { deco, climb } = reserve;
  const climbTime = `That's ${fmt(climb.min, 1)} min at an average of ${fmt(climb.avgFt)} ft (${fmt(climb.avgAta, 2)} ATA).`;
  if (deco) {
    const who = ccr ? "One diver" : "Two divers on your gas";
    const rest = shape.drift
      ? `From there you ascend on ${deco.gas}.`
      : `From there ${ccr ? "you're on" : "each diver is on their own"} ${deco.gas} for the ride home at ${fmt(reserve.rideDepthFt)} ft, ` +
        `${fmt(p.towSpeedFtMin)} ft/min (${minutes(reserve.homeMin)} with the current).`;
    return (
      `${ccr ? "Bailout" : "Min gas"} to your first deco gas: ${solve} solving the problem at ${depth}, 10 ft/min up to the ` +
      `${deco.gas} switch at ${deco.switchFt} ft, 1 min to switch. ${climbTime} ${who} at ${sac}${ccr ? "" : " each"}. ${rest}`
    );
  }
  if (shape.drift) {
    return ccr
      ? `Boat drift dive: bail out at ${depth}, ${solve} to sort it out, then 10 ft/min straight to the surface. ${climbTime} One diver at ${sac}.`
      : `Min gas for a boat drift dive: ${solve} solving the problem at ${depth}, then 10 ft/min straight to the surface. ` +
          `${climbTime} Two divers on your gas at ${sac} each. No tow to shore, so distance doesn't change it.`;
  }
  const ride =
    `${ccr ? "the ride home" : "your buddy's scooter towing you home"} at ${fmt(reserve.rideDepthFt)} ft, ` +
    `${fmt(p.towSpeedFtMin)} ft/min (${minutes(reserve.homeMin)} with the current)`;
  return (
    `${ccr ? "Bailout" : "Min gas"} at the farthest point from shore: ${solve} solving the problem at ${depth}, then 10 ft/min to the surface. ` +
    `${climbTime} On top of that, ${cuft(reserve.rideCuft)} for ${ride}. ${ccr ? "One diver" : "Two divers on your gas"} at ${sac}${ccr ? "" : " each"}.`
  );
}

/** Where the dive's distance, depth and time come from, in words. */
function sourceText({ inputs: p, shape }) {
  const depth = `${Math.round(shape.depthFt)} ft`;
  const time = `${fmt(shape.totalMin)} min`;
  if (shape.source === "route") {
    const max = `max ${depth}${depthIsManual || maxDepthFt() == null ? " (Max depth field)" : ""}`;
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
  const carried = `you carry ${cuft(gas.haveCuft)} (${[...pool.backTanks, ...pool.stageTanks].map(cylinderName).join(" + ") || "no back gas"})`;
  const gauge = volume => gaugeReading(p, volume);
  const remaining = volume => (volume > 0 ? cuft(volume) : "Out of gas");
  const reserveAtEnd = `min gas is ${cuft(gas.endReserve)} (${gauge(gas.endReserve)})`;

  const needed = ccr
    ? card("Bailout needed", cuft(gas.needCuft), `${carried}`, gas.ok)
    : card("Gas needed", cuft(gas.needCuft), carried, gas.ok);
  const batteryNeeded = card(
    "Battery needed",
    `${fmt(battery.needMin)} min`,
    `of ${fmt(battery.usableMin)} min usable (${fmt(battery.burnMin)} min burn, ${fmt(p.batteryReservePct)}% reserve)`,
    battery.ok
  );
  const { deco } = gas.reserve;
  const decoNeeded = deco
    ? [
        card(
          "Deco gas needed",
          cuft(deco.needCuft),
          `per diver from the ${deco.switchFt} ft switch, before any stops; you carry ${cuft(deco.haveCuft)} you can breathe there`,
          deco.ok
        )
      ]
    : [];
  if (ccr) return [needed, batteryNeeded, ...decoNeeded];

  const endOk = gas.endCuft >= gas.endReserve;
  if (shape.drift && gas.reserve.kind !== "fixed") {
    const note = gas.endCuft > 0 ? `${gauge(gas.endCuft)}; ${reserveAtEnd}` : "before the planned end";
    return [needed, batteryNeeded, card("At the end of the dive", remaining(gas.endCuft), note, endOk), ...decoNeeded];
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
    ),
    ...decoNeeded
  ];
}

function tableRows({ inputs: p, shape, gas, ccr }) {
  const depth = `${Math.round(shape.depthFt)} ft`;
  const volume = v => `${cuft(v)} (${gaugeReading(p, v)})`;
  const { deco } = gas.reserve;
  const reserveName = `${ccr ? "Bailout" : "Min gas"}${deco ? ` to ${deco.switchFt} ft (${deco.gas})` : ""}`;
  const drift = shape.drift && gas.reserve.kind !== "fixed";
  const toFar = drift ? "" : `, ${cuft(gas.toFarCuft)} to the farthest point`;
  const use = ccr
    ? nothing
    : row(`Gas use at ${depth}`, `${fmt(gas.usePerMin, 2)} cu ft/min${toFar}, ${cuft(gas.diveCuft)} for the dive`);
  if (drift) {
    return [
      use,
      row(
        deco ? reserveName : `${reserveName} (direct ascent from ${depth})`,
        `${volume(gas.reserve.cuft)}, the same anywhere on the dive`
      )
    ];
  }
  const kickSpeed = groundSpeeds(p.swimSpeedFtMin, p.currentKn, p.currentMode).back;
  const kickMin = kickSpeed > 0 ? shape.outFt / kickSpeed : Infinity;
  return [
    use,
    row(deco ? reserveName : `${reserveName} for the farthest point`, volume(gas.reserve.cuft)),
    gas.reserve.rideCuft > 0
      ? row(
          `Of that, the ${ccr ? "ride" : "tow"} home at ${fmt(gas.reserve.rideDepthFt)} ft`,
          `${cuft(gas.reserve.rideCuft)} (${minutes(gas.reserve.homeMin)})`
        )
      : nothing,
    ccr ? nothing : row("Reserve back at the exit", volume(gas.endReserve)),
    row(
      "Kick home alone from the farthest point",
      isFinite(kickMin) ? `${fmt(kickMin)} min` : "not possible against the current"
    )
  ];
}
