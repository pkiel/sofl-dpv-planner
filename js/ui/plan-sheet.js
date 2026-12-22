// The printable plan sheet: one page a buddy can read, print or save as PDF.
// Built only from a saved plan, so it works for your own plans, shared plans and share links.
import {
  cylinderById,
  DEFAULT_PLAN,
  gaugeReading,
  manualShape,
  maxOperatingDepth,
  requirements
} from "../core/planner.js";
import { buildLegs, routeShape } from "../core/route.js";
import { html, nothing } from "../lib/dom.js";
import { compass, fmt, gasName, heading, timeOfDay, yards } from "../lib/format.js";
import { pointKey } from "../lib/geo.js";
import { routeSketch } from "./route-sketch.js";

const CURRENT_MODES = {
  against_out: "into it on the way out",
  with_out: "with it on the way out",
  cross: "across the route",
  none: "none"
};
const RETURN_MODES = { retrace: "retrace the route", direct: "straight back to the start", none: "one way" };

export function planSheet(plan, { url = "" } = {}) {
  const dive = readPlan(plan);
  return html`
    <article class="sheet">
      ${header(plan, dive)}
      <div class="sheet-kpis">${keyNumbers(plan, dive).map(([label, value]) => html`<div><span>${label}</span><b>${value}</b></div>`)}</div>
      ${dive.legs ? routeSection(dive) : nothing}
      <div class="sheet-cols">
        <section><h2>Gas and battery</h2>${facts(gasFacts(dive))}</section>
        <section><h2>Diver</h2>${facts(diverFacts(dive.diver))}${gasTable(dive.diver)}</section>
      </div>
      ${forecastSection(plan.conditions || {})}
      <section class="sheet-notes"><h2>Notes</h2><div class="lines"><i></i><i></i><i></i></div></section>
      <footer class="small muted">
        For planning only. Check conditions on site and dive within your training.${url ? ` · ${url}` : ""}
      </footer>
    </article>`;
}

/** Everything the sheet shows, worked out from the saved plan. */
function readPlan(plan) {
  const { route = {}, diver = {}, ...saved } = plan.inputs || {};
  const inputs = { ...DEFAULT_PLAN, ...saved };
  const { points = [], names = {}, stops = [], returnMode = "retrace" } = route;
  const speedFtMin = route.speedFtMin || 100;
  const drift = route.start === "boat"; // plain min gas for a direct ascent, no tow home
  const depths = stops.map(s => s.depth).filter(d => d != null);
  const depthFt = depths.length ? Math.max(...depths) : inputs.depthFt;
  const legs = points.length > 1 ? buildLegs(points, { speedFtMin, returnMode }) : null;
  const shape = legs ? routeShape(points, legs, { speedFtMin, depthFt, drift }) : manualShape({ ...inputs, drift });
  const nameOf = p => p && names[pointKey(p)];
  return {
    ...{ inputs, diver, points, stops, returnMode, speedFtMin, drift, depthFt, legs, shape, nameOf },
    needs: requirements(inputs, shape),
    startName: nameOf(points[0]) || (drift ? "Boat drop" : "Entry")
  };
}

// ---------- Header and key numbers ----------
function header(plan, { points, startName, drift }) {
  const { site } = plan;
  // Older saved plans stored only the dropdown beach.
  const entry = points[0] || (site?.lat != null ? [site.lat, site.lon] : null);
  const place = startName === "Entry" ? site?.name : startName;
  const near = site?.area && site.area !== startName ? ` near ${site.area}` : "";
  return html`
    <header class="sheet-head">
      <div>
        <div class="sheet-kicker">DPV dive plan</div>
        <h1>${plan.name}</h1>
        <div class="muted">${place}${near}${plan.dive_date ? ` · ${longDate(plan.dive_date, plan.dive_time)}` : ""}</div>
      </div>
      <div class="sheet-by muted small">
        ${plan.owner_name ? html`Planned by ${plan.owner_name}<br>` : nothing}
        ${drift ? "Boat drop" : "Beach entry"}
        ${entry ? html`<br>${fmt(entry[0], 4)}, ${fmt(entry[1], 4)}` : nothing}
      </div>
    </header>`;
}

function longDate(date, time) {
  const when = new Date(`${date}T${time || "09:00"}`);
  const day = when.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  return time ? `${day} · ${timeOfDay(when)}` : day;
}

function keyNumbers({ results }, { inputs, legs, depthFt, drift, needs }) {
  const { gas, battery, ccr } = needs;
  const reserveName = drift && gas.reserve.kind !== "fixed" ? "Min gas" : "Min gas at farthest";
  return [
    ["Distance", `${yards(legs ? legs.totalFt : results?.distanceFt)} yd`],
    ["Scoot time", `${fmt(legs ? legs.totalStillMin : results?.scooterMin)} min`],
    ["Max depth", `${fmt(depthFt)} ft`],
    [ccr ? "Bailout need / carry" : "Gas need / carry", `${fmt(gas.needCuft)} / ${fmt(gas.haveCuft)} cu ft`],
    ccr
      ? ["Battery need", `${fmt(battery.needMin)} of ${fmt(battery.usableMin)} min`]
      : [reserveName, gaugeReading(inputs, gas.reserve.cuft)]
  ];
}

// ---------- Route ----------
function routeSection({ points, stops, legs, startName, nameOf, speedFtMin, returnMode }) {
  const legRow = (leg, i) => {
    const stop = points.indexOf(leg.to);
    const label = stop > 0 ? `${stop}. ${nameOf(leg.to) || `Stop ${stop}`}` : startName;
    const depth = stop > 0 ? stops[stop]?.depth : null;
    return html`
      <tr class=${leg.returning ? "ret" : ""}>
        <td>${i + 1}</td>
        <td><b>${heading(leg.bearingMag)}</b> ${compass(leg.bearingMag, 8)}</td>
        <td>${fmt(leg.distanceFt)} ft</td>
        <td>${fmt(leg.stillMin, 1)}</td>
        <td>${fmt(leg.startMin + leg.stillMin)}</td>
        <td>${label}${depth != null ? html` <span class="muted">${fmt(depth)} ft</span>` : nothing}</td>
      </tr>`;
  };
  return html`
    <section class="sheet-route">
      ${routeSketch(points, legs.path)}
      <table class="sheet-table legs">
        <thead><tr><th>Leg</th><th>Heading (mag)</th><th>Dist</th><th>Min</th><th>Clock</th><th>To</th></tr></thead>
        <tbody>${legs.legs.map(legRow)}</tbody>
      </table>
    </section>
    <p class="small muted">Scoot speed ${fmt(speedFtMin)} ft/min, no current. Return: ${RETURN_MODES[returnMode] || returnMode}. Headings are magnetic.</p>`;
}

// ---------- Facts ----------
/** A two-column table of [label, value] pairs, leaving out the empty ones. */
const facts = pairs => html`
  <table class="sheet-table kv">
    <tbody>${pairs.filter(([, value]) => value).map(([label, value]) => html`<tr><td>${label}</td><td>${value}</td></tr>`)}</tbody>
  </table>`;

function gasFacts({ inputs: p, shape, depthFt, needs: { ccr, battery, gas, pool } }) {
  const cylinder = cylinderById(p.cylId)?.name || `${Math.round(p.cylCuft * 10) / 10} cu ft @ ${p.cylRatedPsi} psi`;
  const stages = pool.stages
    ? ` + ${pool.stages}x ${pool.stageName} at ${fmt(p.stageStartPsi)} psi (${fmt(pool.total)} cu ft total)`
    : "";
  const mod = p.o2Pct > 21 ? `, MOD ${fmt(maxOperatingDepth(p.o2Pct))} ft` : "";
  return [
    ["Rig", ccr ? `Rebreather, setpoint ${fmt(p.setpoint, 1)}` : "Open circuit"],
    [ccr ? "Bailout gas" : "Gas", gasName(p.o2Pct) + mod],
    [ccr ? "Bailout cylinder" : "Cylinder", `${cylinder}, start ${fmt(p.startPsi)} psi${stages}`],
    [ccr ? "Bailout needed" : "Reserve", reserveFact(p, shape, depthFt, gas)],
    ["SAC", !ccr && `${fmt(p.sacCuftMin, 2)} cu ft/min, stressed ${fmt(p.stressSacCuftMin, 2)}`],
    ["Gas use at depth", !ccr && `${fmt(gas.usePerMin, 2)} cu ft/min`],
    ["Battery", `needs ${fmt(battery.needMin)} of ${fmt(battery.usableMin)} usable min`],
    ["Scooter", `${fmt(p.dpvSpeedFtMin)} ft/min, ${fmt(p.burnTimeMin)} min burn, ${fmt(p.batteryReservePct)}% reserve`],
    ["Kick speed", `${fmt(p.swimSpeedFtMin)} ft/min`],
    ["Current", p.currentKn ? `${fmt(p.currentKn, 1)} kn, ${CURRENT_MODES[p.currentMode] || ""}` : "none planned"],
    ["Max runtime", p.maxRuntimeMin && `${fmt(p.maxRuntimeMin)} min`]
  ];
}

function reserveFact(p, shape, depthFt, { reserve, endReserve }) {
  if (reserve.kind === "fixed") return `${fmt(p.reservePsi)} psi`;
  const amount = `${fmt(reserve.cuft)} cu ft (${gaugeReading(p, reserve.cuft)})`;
  if (shape.drift) return `${amount}, min gas for a direct ascent from ${fmt(depthFt)} ft (boat drift dive)`;
  const out = `${yards(shape.outFt)} yd`;
  const rideDepth = `${fmt(p.bailoutDepthFt)} ft`;
  return reserve.kind === "bailout"
    ? `${amount} from ${out} out at ${fmt(depthFt)} ft, riding home at ${rideDepth}`
    : `${amount} at the farthest point (${out}, towed home at ${rideDepth}, ${fmt(p.towSpeedFtMin)} ft/min), ${gaugeReading(p, endReserve)} at the exit`;
}

function diverFacts({ scooter, gearNotes, buddy, emergency, deco = {} }) {
  const { gfLow, gfHigh, lastStopFt, notes } = deco;
  return [
    ["Scooter", scooter],
    ["Gear", gearNotes],
    ["Buddy", buddy],
    ["Emergency contact", emergency],
    ["Gradient factors", gfLow != null && gfHigh != null && `${fmt(gfLow)}/${fmt(gfHigh)}`],
    ["Last stop", lastStopFt != null && `${fmt(lastStopFt)} ft`],
    ["Deco notes", notes]
  ];
}

function gasTable({ gases = [] }) {
  const named = gases.filter(g => g.name || g.o2);
  if (!named.length) return nothing;
  const row = g => html`
    <tr><td>${g.name || gasName(g.o2)}</td><td>${fmt(g.o2)}/${fmt(g.he)}</td><td>${g.cyl}</td><td>${g.role}</td></tr>`;
  return html`
    <table class="sheet-table gases">
      <thead><tr><th>Gas</th><th>Mix</th><th>Cylinder</th><th>Use</th></tr></thead>
      <tbody>${named.map(row)}</tbody>
    </table>`;
}

function forecastSection({ windKn, windDir, waveFt, currentKn, waterF, rating }) {
  if ([windKn, waveFt, currentKn, waterF].every(v => v == null)) return nothing;
  const parts = [
    `Wind ${fmt(windKn)} kn${windDir != null ? ` from ${fmt(windDir)}°` : ""}`,
    `seas ${fmt(waveFt, 1)} ft`,
    `current ${fmt(currentKn, 1)} kn`,
    `water ${fmt(waterF)}°F`,
    rating && `rated ${rating}`
  ];
  return html`<section><h2>Forecast when planned</h2><p class="small">${parts.filter(Boolean).join(" · ")}</p></section>`;
}
