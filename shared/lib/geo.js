// Geometry for dive-scale distances and headings. Points are [lat, lon].
const EARTH_RADIUS_FT = 20902231;
const FT_PER_DEGREE_LAT = 364000;
const toRad = deg => (deg * Math.PI) / 180;
const toDeg = rad => (rad * 180) / Math.PI;

/** [lat, lon] of anything with lat and lon properties. */
export const latLon = ({ lat, lon }) => [lat, lon];

/** Stable text key for a point (about 3 ft precision). */
export const pointKey = p => p.map(v => v.toFixed(5)).join(",");

export function distanceFt(a, b) {
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_FT * Math.asin(Math.sqrt(h));
}

export function bearingTrue(a, b) {
  const [lat1, lat2, dLon] = [toRad(a[0]), toRad(b[0]), toRad(b[1] - a[1])];
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** The item closest to point p, as { item, distanceFt }, or null for an empty list. */
export function nearest(p, items, pointOf = latLon) {
  let best = null;
  for (const item of items) {
    const d = distanceFt(p, pointOf(item));
    if (!best || d < best.distanceFt) best = { item, distanceFt: d };
  }
  return best;
}

/** Closest point to p on segment a-b, using a local flat projection (fine at dive scales). */
function closestOnSegment(p, a, b) {
  const k = Math.cos(toRad(p[0]));
  const dx = (b[1] - a[1]) * k;
  const dy = b[0] - a[0];
  const along = ((p[1] - a[1]) * k * dx + (p[0] - a[0]) * dy) / (dx * dx + dy * dy || 1);
  const t = Math.max(0, Math.min(1, along));
  return [a[0] + t * dy, a[1] + (t * dx) / k];
}

export function distToSegmentFt(p, a, b) {
  const c = closestOnSegment(p, a, b);
  return Math.hypot((p[1] - c[1]) * Math.cos(toRad(p[0])), p[0] - c[0]) * FT_PER_DEGREE_LAT;
}

/** Closest point to p on any of several polylines, as { point, distanceFt }, or null. */
export function nearestOnLines(p, lines) {
  let best = null;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const point = closestOnSegment(p, line[i - 1], line[i]);
      const d = distanceFt(p, point);
      if (!best || d < best.distanceFt) best = { point, distanceFt: d };
    }
  }
  return best;
}

/**
 * True if p is on the land side of the closest shoreline. OpenStreetMap draws coastlines with land on
 * the left, so this works for the ocean, bays and the Intracoastal alike.
 */
export function isOnLand(p, coast) {
  const k = Math.cos(toRad(p[0]));
  let closest = { distance: Infinity, left: 0 };
  for (const line of coast) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const c = closestOnSegment(p, a, b);
      const distance = Math.hypot((p[1] - c[1]) * k, p[0] - c[0]);
      if (distance > closest.distance + 1e-9) continue;
      const [dx, dy] = [(b[1] - a[1]) * k, b[0] - a[0]];
      const left = (dx * (p[0] - a[0]) - dy * (p[1] - a[1]) * k) / (Math.hypot(dx, dy) || 1);
      // At a corner two segments are equally close; the one p is more squarely beside has the right side.
      const isTie = distance > closest.distance - 1e-9;
      if (!isTie || Math.abs(left) > Math.abs(closest.left)) closest = { distance, left };
    }
  }
  return closest.left > 0;
}

/**
 * True if a line due east from p (shifted east by offsetDeg) crosses no shoreline, i.e. p is on
 * the Atlantic side of the beach rather than inland, on the Intracoastal or in a lagoon.
 */
export function facesOcean(p, coast, offsetDeg = 0.0004) {
  const lat = p[0];
  const startLon = p[1] + offsetDeg;
  return !coast.some(line =>
    line.some((b, i) => {
      if (i === 0) return false;
      const a = line[i - 1];
      if (a[0] > lat === b[0] > lat) return false;
      return a[1] + ((lat - a[0]) / (b[0] - a[0])) * (b[1] - a[1]) > startLon;
    })
  );
}
