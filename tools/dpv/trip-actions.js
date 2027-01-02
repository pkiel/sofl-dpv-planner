// Everything that changes the dive being planned. Each action updates `trip` and announces it.
import { controls } from "./controls.js";
import { optimizeOrder } from "./core/route.js";
import { customSite, SITES } from "./core/sites.js";
import { refreshForecast } from "./forecast.js";
import { emit } from "../../shared/lib/events.js";
import { distanceFt, latLon, nearest, pointKey } from "../../shared/lib/geo.js";
import { centerOn, fitPoints } from "./map/map.js";
import { places } from "./places.js";
import { placeName } from "./services/geocode.js";
import { depthAt, habitatAt, habitatsAlong } from "./services/gis.js";
import { hasRoute, isBoatDrop, isStop, nameOf, trip } from "./trip.js";
import { routeOptions } from "./trip-route.js";
import { flash, switchTab } from "./ui/shell.js";

const KEEP_STOPS_WITHIN_FT = 3 * 5280;
const SAME_SPOT_FT = 100;
const IS_KNOWN_BEACH_FT = 500;
const NEAR_BEACH_FT = 5280;
const SAME_SITE_FT = 700;
const BOAT_DROP = "Boat drop";

const setName = (p, name) => {
  if (name) trip.names[pointKey(p)] = name;
  else delete trip.names[pointKey(p)];
};
/** A boat drops you just up-current (east) of the first stop. */
const upCurrentOf = ([lat, lon]) => [lat, lon + 0.002];

/** Call after changing the entry, the stops or their names. */
function routeChanged() {
  syncSiteToEntry(); // first, so panels use the entry's own name
  emit("route");
  loadDetails();
}

let fitTimer;
/** Zooms to the entry and every stop. Debounced so several quick adds end in one smooth zoom. */
export function fitRoute() {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => hasRoute() && fitPoints(trip.points), 60);
}

// ---------- Entry ----------
/** Starts the dive at a site. Nearby stops are kept and only the entry moves, unless keepRoute leaves both alone. */
export function selectSite(site, { keepRoute = false } = {}) {
  trip.site = site;
  if (!keepRoute) {
    const entry = latLon(site);
    const stops = trip.points.slice(1);
    const keepStops = !isBoatDrop() && stops.every(p => distanceFt(p, entry) < KEEP_STOPS_WITHIN_FT);
    trip.points = keepStops ? [entry, ...stops] : [entry];
    routeChanged();
    fitRoute();
  }
  if (!hasRoute()) centerOn(latLon(site));
  emit("site");
  refreshForecast();
}

/** Moves the start to a point, with an optional name. */
export function setStart(p, name) {
  trip.points[0] = p;
  if (name) setName(p, name);
  routeChanged();
  fitRoute();
}

/** Switches between a beach entry and a boat drop. */
export function setStartMode(mode) {
  trip.start = mode;
  controls.returnMode = isBoatDrop() ? "none" : "retrace";
  const [start, firstStop] = trip.points;
  if (isBoatDrop() && firstStop && !nameOf(start)?.startsWith("Boat")) {
    trip.points[0] = upCurrentOf(firstStop);
    setName(trip.points[0], BOAT_DROP);
  } else if (!isBoatDrop() && trip.site && nameOf(start) === BOAT_DROP) {
    setName(start, null);
    trip.points[0] = latLon(trip.site);
  }
  routeChanged();
  fitRoute();
}

/** Starts at the closest beach, or right here when none is within a mile. */
export function startFrom(p) {
  const beach = nearest(p, SITES);
  const isClose = beach.distanceFt < NEAR_BEACH_FT;
  selectSite(isClose ? beach.item : customSite(...p));
  flash(isClose ? `Nearest entry: ${beach.item.name}` : "Using your current location as the entry.");
}

/**
 * Conditions, tides and the saved plan follow the actual entry point. A moved entry becomes a custom
 * spot right there: tides, buoy and county come from the nearest known beach, but the name and forecast
 * location are its own.
 */
function syncSiteToEntry() {
  const [entry] = trip.points;
  if (!entry) return;
  const { site } = trip;
  const name = nameOf(entry);
  if (site && distanceFt(entry, latLon(site)) < SAME_SPOT_FT) {
    if (site.id === "custom" && name) renameSite(name);
    return;
  }
  const { tideStation, tideName, buoy, county } = nearest(entry, SITES).item;
  const custom = {
    ...customSite(...entry),
    ...{ tideStation, tideName, buoy, county },
    name: name || (isBoatDrop() ? BOAT_DROP : "Custom entry"),
    notes: `Custom entry at ${entry.map(v => v.toFixed(4)).join(", ")}.`
  };
  if (!name) nameAfterPlace(entry);
  selectSite(custom, { keepRoute: true });
}

function renameSite(name) {
  if (trip.site.name === name) return;
  trip.site.name = name;
  emit("site-name");
}

/** Names an entry after the beach, road or town it is at. */
async function nameAfterPlace(entry) {
  const place = await placeName(...entry);
  if (!place || trip.points[0] !== entry || nameOf(entry)) return; // moved again, or the diver typed a name
  setName(entry, isBoatDrop() ? `Boat drop off ${place.split(", ").at(-1)}` : place);
  renameSite(nameOf(entry));
  emit("route");
}

// ---------- Stops ----------
/** Set when the planner picked the entry itself, so the best suggested entry may replace it. */
let entryIsPlaceholder = false;
export function takePlaceholderEntry() {
  const was = entryIsPlaceholder;
  entryIsPlaceholder = false;
  return was;
}

/** Adds a stop to the end of the route, choosing a start first if there is none. */
export function addStop(p, name) {
  const isFirst = !trip.points.length;
  const beach = nearest(p, SITES);
  if (isFirst && !isBoatDrop() && beach.distanceFt < IS_KNOWN_BEACH_FT) {
    // A known beach picked before any entry is the entry itself.
    selectSite(beach.item);
    return switchTab("route");
  }
  if (isFirst && isBoatDrop()) {
    trip.points = [upCurrentOf(p)];
    setName(trip.points[0], BOAT_DROP);
  } else if (isFirst) {
    trip.points = [latLon(trip.site || beach.item)];
    entryIsPlaceholder = true;
  }
  if (isStop(p)) return;

  trip.points.push(p);
  if (name) setName(p, name);
  if (isFirst && !trip.site && !isBoatDrop()) selectSite(beach.item, { keepRoute: true });
  routeChanged();
  fitRoute();
  switchTab("route");
  flash(`Added ${name || "a stop"} as stop ${trip.points.length - 1}. Drag stops to reorder, or use Best order.`);
}

/** Adds a point drawn on the map, without moving the view. */
export function drawStop(p) {
  trip.points.push(p);
  routeChanged();
}

export function insertStop(index, p, name) {
  trip.points.splice(index, 0, p);
  setName(p, name);
  routeChanged();
  fitRoute();
}

/** Moves a point on the map. It is no longer that wreck, reef or beach, so it loses the name. */
export function movePoint(i, p) {
  setName(trip.points[i], null);
  trip.points[i] = p;
  routeChanged();
}

export function reorderStop(from, to) {
  trip.points.splice(to, 0, ...trip.points.splice(from, 1));
  routeChanged();
}

export function renamePoint(i, name) {
  setName(trip.points[i], name);
  routeChanged();
}

export function removeStop(i) {
  setName(trip.points[i], null);
  trip.points.splice(i, 1);
  routeChanged();
}

export function undoStop() {
  if (!hasRoute()) return;
  trip.points.pop();
  routeChanged();
}

export function clearStops() {
  trip.points.length = Math.min(trip.points.length, 1);
  routeChanged();
}

export function useBestOrder() {
  const [entry, ...stops] = trip.points;
  if (stops.length > 1) trip.points = [entry, ...optimizeOrder(entry, stops, routeOptions())];
  routeChanged();
  fitRoute();
}

/** Starts a suggested dive: from a site to one target, or just the beach. */
export function planDive(site, target, name) {
  controls.returnMode = "retrace";
  if (target) trip.points = [];
  selectSite(site);
  if (target) insertStop(1, target, name);
}

/** Replaces the whole route, as when a saved plan is opened. */
export function replaceRoute({ points, names = {}, start = "beach", parking, returnMode, speedFtMin }) {
  Object.assign(trip, { points, names, start });
  trip.parking = { custom: parking?.custom || [], selected: parking?.selected || null };
  controls.returnMode = returnMode || "retrace";
  controls.speedFtMin = speedFtMin;
  routeChanged();
  fitRoute();
}

// ---------- Depth and bottom type ----------
let detailsTimer;
/** Looks up depth and bottom type at each point, and the bottom types in between. */
function loadDetails() {
  clearTimeout(detailsTimer);
  detailsTimer = setTimeout(async () => {
    const points = [...trip.points];
    const missing = points.filter(p => !trip.details[pointKey(p)]);
    const [bottomTypes] = await Promise.all([
      points.length > 1 ? habitatsAlong(points).catch(() => []) : [],
      ...missing.map(async p => {
        trip.details[pointKey(p)] = await lookUpPoint(p);
      })
    ]);
    trip.bottomTypes = bottomTypes;
    emit("details");
  }, 400);
}

async function lookUpPoint(p) {
  const published = publishedDepth(p);
  const [depth, habitat] = await Promise.all([published ?? depthAt(...p), habitatAt(...p).catch(() => null)]);
  return { depth, habitat, published: published != null };
}

/** A wreck or survey site's published depth, which beats an estimate from chart soundings. */
function publishedDepth(p) {
  const reef = places.reefs.find(r => r.depthFt && pointKey(latLon(r)) === pointKey(p));
  const survey = places.corals.monitoring.find(m => m.depthFt && distanceFt(p, latLon(m)) < SAME_SITE_FT);
  return (reef || survey)?.depthFt;
}
