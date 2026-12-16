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
