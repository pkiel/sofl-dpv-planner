// Waypoint route math: legs, compass headings, scoot times and stop order. Pure functions.
import { bearingTrue, distanceFt } from "../../../shared/lib/geo.js";
import { FT_PER_MIN_PER_KNOT } from "./planner.js";

// South Florida's magnetic variation is about 7° West (2026), so magnetic = true + 7.
export const VARIATION_W = 7;
export const toMagnetic = trueDeg => (trueDeg + VARIATION_W) % 360;

const EXACT_ORDER_MAX_STOPS = 7;
const MIN_GAIN = 1e-9; // ignore floating point noise when comparing routes

function fullPath(points, returnMode) {
  if (returnMode === "retrace") return [...points, ...points.slice(0, -1).reverse()];
  if (returnMode === "direct") return [...points, points[0]];
  return points;
}

/** Speed over ground along a bearing with a current pushing, or 0 if the scooter can't hold the line. */
function groundSpeed(speedFtMin, bearing, { currentKn, currentDirTo }) {
  if (!currentKn || currentDirTo == null) return speedFtMin;
  const current = currentKn * FT_PER_MIN_PER_KNOT;
  const angle = ((currentDirTo - bearing) * Math.PI) / 180;
  const across = current * Math.sin(angle);
  if (Math.abs(across) >= speedFtMin) return 0;
  return Math.max(0, Math.sqrt(speedFtMin ** 2 - across ** 2) + current * Math.cos(angle));
}

/**
 * Legs and totals for a route from points[0] through every stop and back.
 *   opts.returnMode                 "retrace", "direct" or "none"
 *   opts.currentKn / currentDirTo   forecast current and the direction it flows toward
 */
export function buildLegs(points, opts = {}) {
  const { speedFtMin = 100, returnMode = "retrace", currentKn = 0, currentDirTo = null } = opts;
  const path = fullPath(points, returnMode);
  const legs = [];
  const totals = { totalFt: 0, totalStillMin: 0, totalCurrentMin: 0 };
  let turnMin = null;
  for (let i = 1; i < path.length; i++) {
    const [from, to] = [path[i - 1], path[i]];
    const legFt = distanceFt(from, to);
    const bearing = bearingTrue(from, to);
    const stillMin = legFt / speedFtMin;
    const ground = groundSpeed(speedFtMin, bearing, { currentKn, currentDirTo });
    legs.push({
      from,
      to,
      distanceFt: legFt,
      bearingMag: toMagnetic(bearing),
      stillMin,
      startMin: totals.totalStillMin,
      returning: i >= points.length
    });
    totals.totalFt += legFt;
    totals.totalStillMin += stillMin;
    totals.totalCurrentMin += ground > 0 ? legFt / ground : Infinity;
    if (i === points.length - 1) turnMin = totals.totalStillMin;
  }
  return { path, legs, turnMin, ...totals };
}

/**
 * The dive a drawn route describes, for requirements(): how far out it goes and how long it takes.
 * `legs` is the result of buildLegs(points).
 */
export function routeShape(points, legs, { speedFtMin, depthFt, drift, currentKn = 0 }) {
  let outFt = 0;
  let outMin = 0;
  let elapsedMin = 0;
  points.forEach((p, i) => {
    if (i) elapsedMin += distanceFt(points[i - 1], p) / speedFtMin;
    const fromStart = distanceFt(points[0], p);
    if (fromStart > outFt) [outFt, outMin] = [fromStart, elapsedMin];
  });
  const totalMin = currentKn ? legs.totalCurrentMin : legs.totalStillMin;
  return { source: "route", drift, depthFt, speedFtMin, outFt, outMin, totalMin };
}

// ---------- Stop order ----------
function routeCost(points, opts) {
  const { totalStillMin, totalCurrentMin } = buildLegs(points, opts);
  const min = opts.currentKn && opts.currentDirTo != null ? totalCurrentMin : totalStillMin;
  return isFinite(min) ? min : 1e9 + totalStillMin; // impossible routes still rank by length
}

function* permutations(items) {
  if (items.length <= 1) {
    yield items;
    return;
  }
  for (let i = 0; i < items.length; i++) {
    for (const rest of permutations(items.filter((_, k) => k !== i))) yield [items[i], ...rest];
  }
}

function nearestNeighborOrder(start, stops) {
  const left = [...stops];
  const order = [];
  let here = start;
  while (left.length) {
    const flatDistance = p => Math.hypot(p[0] - here[0], p[1] - here[1]);
    left.sort((a, b) => flatDistance(a) - flatDistance(b));
    here = left.shift();
    order.push(here);
  }
  return order;
}

/** Every order that reverses one stretch of the list (the 2-opt move). */
function* reversals(order) {
  for (let i = 0; i < order.length - 1; i++) {
    for (let k = i + 1; k < order.length; k++) {
      yield [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
    }
  }
}

/**
 * Best order to visit stops from the entry, by scoot time with the forecast current (so it naturally
 * heads up-current first). Exact for up to 7 stops, nearest neighbor plus 2-opt beyond.
 */
export function optimizeOrder(entry, stops, opts = {}) {
  const cost = order => routeCost([entry, ...order], opts);
  const pickCheaper = (best, candidate) => {
    const candidateCost = cost(candidate);
    return candidateCost < best.cost - MIN_GAIN ? { order: candidate, cost: candidateCost } : best;
  };
  const start = order => ({ order, cost: cost(order) });

  if (stops.length <= EXACT_ORDER_MAX_STOPS) {
    let best = start(stops);
    for (const order of permutations(stops)) best = pickCheaper(best, order);
    return best.order;
  }
  let best = start(nearestNeighborOrder(entry, stops));
  for (;;) {
    const before = best;
    for (const order of reversals(before.order)) best = pickCheaper(best, order);
    if (best === before) return best.order;
  }
}

/**
 * Places worth a small detour: the cheapest spot to slot each one into the route and the minutes it adds.
 * Returns the places with { extraMin, index } added, cheapest first.
 */
export function detourOptions(points, places, opts, maxExtraMin) {
  const base = routeCost(points, opts);
  const options = [];
  for (const place of places) {
    let best = { extraMin: Infinity };
    for (let index = 1; index <= points.length; index++) {
      const extraMin = routeCost([...points.slice(0, index), place.p, ...points.slice(index)], opts) - base;
      if (extraMin < best.extraMin) best = { extraMin, index };
    }
    if (best.extraMin <= maxExtraMin) options.push({ ...place, ...best, extraMin: Math.max(0, best.extraMin) });
  }
  return options.sort((a, b) => a.extraMin - b.extraMin);
}
