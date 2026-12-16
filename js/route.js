// Waypoint route math: legs, compass headings and scoot times.
import { distanceFt, bearingTrue } from "./geo.js";
import { FT_PER_MIN_PER_KNOT } from "./planner.js";

// Magnetic variation in South Florida is about 7 degrees West (2026). Magnetic = true + west variation.
export const DEFAULT_VARIATION_W = 7;

export function fullPath(points, returnMode = "retrace") {
  if (points.length < 2) return points.slice();
  if (returnMode === "retrace") return points.concat(points.slice(0, -1).reverse());
  if (returnMode === "direct") return points.concat([points[0]]);
  return points.slice();
}

export function buildLegs(points, opts = {}) {
  const { speedFtMin = 100, variationW = DEFAULT_VARIATION_W, currentKn = 0, currentDirTo = null, returnMode = "retrace" } = opts;
  const path = fullPath(points, returnMode);
  const outCount = points.length - 1;
  const c = (currentKn || 0) * FT_PER_MIN_PER_KNOT;
  const legs = [];
  let tStill = 0, tCurrent = 0, dist = 0, turnAt = null;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const d = distanceFt(a, b);
    const brg = bearingTrue(a, b);
    const mag = (brg + variationW + 360) % 360;
    const still = d / speedFtMin;
    let ground = speedFtMin, feasible = true;
    if (c > 0 && currentDirTo != null) {
      const rel = (currentDirTo - brg) * Math.PI / 180;
      const along = c * Math.cos(rel), cross = c * Math.sin(rel);
      if (Math.abs(cross) >= speedFtMin) feasible = false;
      ground = feasible ? Math.sqrt(speedFtMin ** 2 - cross ** 2) + along : 0;
      if (ground <= 0) feasible = false;
    }
    const withCur = feasible ? d / ground : Infinity;
    legs.push({
      index: i, from: a, to: b, distanceFt: d, bearingTrue: brg, bearingMag: mag,
      stillMin: still, currentMin: withCur, startMin: tStill, returning: i >= outCount
    });
    tStill += still; tCurrent += withCur; dist += d;
    if (i === outCount - 1) turnAt = { stillMin: tStill, currentMin: tCurrent, distanceFt: dist };
  }
  return { path, legs, totalFt: dist, totalStillMin: tStill, totalCurrentMin: tCurrent, turnAt };
}

export function compassWord(deg) {
  const pts = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return pts[Math.round(deg / 45) % 8];
}

// ---------- Route optimisation ----------
function routeCost(points, opts) {
  const r = buildLegs(points, opts);
  const t = opts.currentKn && opts.currentDirTo != null ? r.totalCurrentMin : r.totalStillMin;
  return isFinite(t) ? t : 1e9 + r.totalStillMin;
}

function* permutations(arr) {
  if (arr.length <= 1) { yield arr.slice(); return; }
  for (let i = 0; i < arr.length; i++) {
    const rest = arr.slice(0, i).concat(arr.slice(i + 1));
    for (const p of permutations(rest)) yield [arr[i], ...p];
  }
}

// Best order to visit stops from the entry, using scoot time with the forecast current
// (so it naturally prefers heading up-current first). Exact for up to 7 stops, 2-opt beyond.
export function optimizeOrder(entry, stops, opts = {}) {
  if (stops.length < 2) return stops.slice();
  const cost = order => routeCost([entry, ...order.map(s => s.p)], opts);
  let best = stops.slice(), bestCost = cost(best);
  if (stops.length <= 7) {
    for (const perm of permutations(stops)) {
      const c = cost(perm);
      if (c < bestCost - 1e-9) { best = perm; bestCost = c; }
    }
    return best;
  }
  // Nearest neighbour then 2-opt.
  const left = stops.slice(); best = []; let cur = entry;
  while (left.length) {
    left.sort((a, b) => Math.hypot(a.p[0] - cur[0], a.p[1] - cur[1]) - Math.hypot(b.p[0] - cur[0], b.p[1] - cur[1]));
    const n = left.shift(); best.push(n); cur = n.p;
  }
  bestCost = cost(best);
  for (let improved = true; improved;) {
    improved = false;
    for (let i = 0; i < best.length - 1; i++) for (let k = i + 1; k < best.length; k++) {
      const cand = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
      const c = cost(cand);
      if (c < bestCost - 1e-9) { best = cand; bestCost = c; improved = true; }
    }
  }
  return best;
}

// Points of interest worth a small detour: the cheapest place to slot each one into the route,
// and how many extra minutes that adds. pois: [{ p:[lat,lon], name, kind }]
export function detourOptions(points, pois, opts = {}, maxExtraMin = 5) {
  if (points.length < 2) return [];
  const base = routeCost(points, opts);
  const out = [];
  for (const poi of pois) {
    let best = null;
    for (let i = 1; i <= points.length; i++) {
      const cand = points.slice(0, i).concat([poi.p], points.slice(i));
      const extra = routeCost(cand, opts) - base;
      if (!best || extra < best.extra) best = { extra, index: i };
    }
    if (best && best.extra <= maxExtraMin) out.push({ ...poi, extraMin: Math.max(0, best.extra), index: best.index });
  }
  return out.sort((a, b) => a.extraMin - b.extraMin);
}
