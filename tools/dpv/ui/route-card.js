// The dive card in the Route tab: totals, legs and what's worth seeing along the way.
import { controls } from "../controls.js";
import { requirements } from "../core/planner.js";
import { detourOptions, VARIATION_W } from "../core/route.js";
import { $, html, nothing, render } from "../../../shared/lib/dom.js";
import { on } from "../../../shared/lib/events.js";
import { compass, fmt, heading, plural, yards } from "../../../shared/lib/format.js";
import { distToSegmentFt, latLon } from "../../../shared/lib/geo.js";
import { L } from "../map/map.js";
import { focusMarkers } from "../map/place-markers.js";
import { KINDS } from "../core/place-kinds.js";
import { placeKind, places } from "../places.js";
import { commonCoralName } from "../services/gis.js";
import { detailsOf, hasRoute, isStop, stopLabel, trip } from "../trip.js";
import { insertStop } from "../trip-actions.js";
import { drawnShape, maxDepthFt, routeLegs, routeOptions } from "../trip-route.js";
import { planInputs } from "./gear-panel.js";

const NEAR_FT = { onRoute: 60, near: 300, monitoring: 500 };
const MAX_DETOUR_MIN = 6;
const MAX_LISTED = 10;

const summary = $("#route-summary");
const legList = $("#route-legs");
const alongRoute = $("#route-things");

export function initRouteCard() {
  on("route inputs details forecast places", update);
  update();
}

function update() {
  if (!hasRoute()) {
    render(
      html`<p class="empty">Tap a wreck, coral or reef on the map and choose <strong>Add to route</strong>, type a name in <strong>Add a stop</strong>, or use <strong>Draw</strong> to place stops by hand.</p>`,
      summary
    );
    render(nothing, legList);
    render(nothing, alongRoute);
    focusMarkers([]);
    return;
  }
  const route = routeLegs();
  const offRouteFt = p => Math.min(...route.legs.map(leg => distToSegmentFt(p, leg.from, leg.to)));
  const nearby = placesNearby(offRouteFt);
  render(totals(route), summary);
  render(
    route.legs.map((leg, i) => legRow(leg, i, route)),
    legList
  );
  render(thingsToSee(nearby, offRouteFt), alongRoute);
  focusMarkers(nearby.map(n => n.place));
}

// ---------- Totals ----------
const stat = (label, value, note = nothing) => html`
  <div><div class="kpi-label">${label}</div><div class="big">${value}</div>${note}</div>`;
const noteLine = text => html`<div class="small muted">${text}</div>`;

function totals(route) {
  const { speedFtMin, currentKn, currentDirTo } = routeOptions();
  const possible = isFinite(route.totalCurrentMin);
  const withCurrent =
    currentKn &&
    `${possible ? `${fmt(route.totalCurrentMin)} min` : "not possible"} with ${fmt(currentKn, 1)} kn current flowing ${compass(currentDirTo)}`;
  const inputs = planInputs();
  const warnings = requirements(inputs, drawnShape(inputs.depthFt)).warnings.map(w => w.text);
  if (!possible) warnings.push("Some legs point into a current your scoot speed can't beat.");
  const deepest = maxDepthFt();
  const depth = inputs.depthIsManual || deepest != null ? inputs.depthFt : null;
  return html`
    <div class="results-grid">
      ${stat("Total distance", `${yards(route.totalFt)} yd`)}
      ${stat(`Scoot time at ${speedFtMin} ft/min`, `${fmt(route.totalStillMin)} min`, noteLine(withCurrent || ""))}
      ${stat("Turn around", `${fmt(route.turnMin)} min`, noteLine(`at stop ${trip.points.length - 1}`))}
      ${stat("Max depth", depth == null ? "–" : `${fmt(depth)} ft`, noteLine(depthNote(inputs, deepest)))}
    </div>
    ${warnings.map(text => html`<div class="warn">${text}</div>`)}`;
}

function depthNote({ depthIsManual, depthFt }, deepest) {
  if (!depthIsManual) return depthSource();
  if (deepest > depthFt) return html`<span class="depth-warn">a waypoint is ${fmt(deepest)} ft</span>`;
  return "set in the Gear tab";
}

function depthSource() {
  const details = trip.points.map(detailsOf);
  if (details.some(d => d.depth == null)) return "loading or unavailable";
  return details.every(d => d.published) ? "published site depths" : "approx., NOAA chart soundings";
}

// ---------- Legs ----------
function legRow(leg, i, { path }) {
  const { depth, published, habitat } = detailsOf(leg.to);
  const facts = [
    `${fmt(leg.distanceFt)} ft`,
    depth != null && `${published ? "" : "~"}${fmt(depth)} ft deep`,
    habitat?.type
  ];
  return html`
    <li class=${leg.returning ? "ret" : ""}>
      <div class="leg-head">
        <span class="leg-n">${i + 1}</span>
        <span class="leg-hdg">${heading(leg.bearingMag)}<small>mag · ${compass(leg.bearingMag, 8)}</small></span>
        <span class="leg-time">${fmt(leg.stillMin, 1)} min<small>at ${fmt(leg.startMin + leg.stillMin, 1)}</small></span>
      </div>
      <div class="leg-to">to ${numberedLabel(path[i + 1])}</div>
      <div class="leg-meta">${facts.filter(Boolean).join(" · ")}</div>
    </li>`;
}
function numberedLabel(p) {
  const i = trip.points.indexOf(p);
  return i === 0 ? stopLabel(0) : `${i}. ${stopLabel(i)}`;
}

// ---------- Along your route ----------
/** Wrecks, reefs and corals on the route or worth a short detour: closest first, then cheapest detour. */
function placesNearby(offRouteFt) {
  const area = L.latLngBounds(trip.points).pad(0.6);
  const candidates = [...places.reefs, ...places.coralSpots]
    .map(place => ({ place, p: latLon(place) }))
    .filter(({ p }) => area.contains(p) && !isStop(p));
  const cost = n => (n.offFt <= NEAR_FT.near ? n.offFt : 1e6 + n.extraMin);
  return detourOptions(trip.points, candidates, routeOptions(), MAX_DETOUR_MIN)
    .map(option => ({ ...option, offFt: offRouteFt(option.p) }))
    .sort((a, b) => cost(a) - cost(b));
}

function describe({ place }) {
  if (place.count) return { kind: "Corals", color: "coral" };
  return { kind: placeKind(place), color: KINDS[place.kind].color };
}

/** One entry per kind and name, so a cluster of unnamed wrecks doesn't flood the list. */
function withoutRepeats(nearby) {
  const byName = new Map();
  for (const n of nearby) {
    const key = describe(n).kind + n.place.name;
    if (!byName.has(key)) byName.set(key, n);
  }
  return [...byName.values()];
}

function thingsToSee(nearby, offRouteFt) {
  const listed = withoutRepeats(nearby).slice(0, MAX_LISTED);
  const notes = routeNotes(offRouteFt);
  return html`
    <h2>Along your route</h2>
    ${listed.length ? html`<ul class="poi-list">${listed.map(placeRow)}</ul>` : nothing}
    ${notes.length ? html`<ul class="things">${notes}</ul>` : nothing}
    ${listed.length || notes.length ? nothing : html`<p class="muted small">Nothing mapped along this route yet.</p>`}
    <p class="muted small">Headings are magnetic (about ${VARIATION_W}° W variation). Times assume a constant ${controls.speedFtMin} ft/min. Depths marked ~ are estimates from nearby NOAA chart soundings.</p>`;
}

function placeRow(option) {
  const { place, p, index, offFt, extraMin } = option;
  const { kind, color } = describe(option);
  const where =
    offFt <= NEAR_FT.onRoute
      ? "on your route"
      : offFt <= NEAR_FT.near
        ? `${fmt(offFt)} ft off route`
        : `adds about ${fmt(extraMin, 1)} min`;
  return html`
    <li>
      <span class="poi-dot ${color}"></span>
      <div class="poi-main">
        <strong>${place.name}</strong><br>
        <span class="muted small">${[kind, place.depthFt && `${fmt(place.depthFt)} ft`, where].filter(Boolean).join(" · ")}</span>
      </div>
      <button class="btn small ghost add-place" @click=${() => insertStop(index, p, place.name)}>Add</button>
    </li>`;
}

function routeNotes(offRouteFt) {
  const within = (items, ft) => items.filter(item => offRouteFt(latLon(item)) <= ft);
  const { acropora, treatments, monitoring } = places.corals;
  const sightings = within(acropora, NEAR_FT.near).length;
  const coralNames = species => species.slice(0, 2).map(commonCoralName).join(" and ");
  return [
    sightings
      ? html`<li><strong>${plural(sightings, "staghorn/elkhorn coral sighting")}</strong> within ${NEAR_FT.near} ft of your route. Look, don't touch; they're threatened species.</li>`
      : [],
    within(treatments, NEAR_FT.near)
      .slice(0, 3)
      .map(
        t =>
          html`<li><strong>${t.site}</strong>: coral disease treatment site (${t.years}) on colonies such as ${coralNames(t.species)}. Look for numbered tags.</li>`
      ),
    within(monitoring, NEAR_FT.monitoring).map(
      m =>
        html`<li><strong>${m.name}</strong>: long-term coral monitoring site. Avoid the pins and transect markers.</li>`
    ),
    trip.bottomTypes.length ? html`<li>Bottom types you'll cross: ${trip.bottomTypes.join(", ")}</li>` : []
  ].flat();
}
