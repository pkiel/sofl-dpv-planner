// Suggest beach entries for a dive target: public parking from OpenStreetMap, the walk from the
// lot to the nearest shoreline, and the scoot from that shoreline point to the first stop.
import { overpass } from "./parking.js";
import { distanceFt } from "./geo.js";
import { SITES } from "./sites.js";

const WALK_FT_MIN = 200;     // walking on sand with gear
const WALK_PENALTY = 1.5;    // a minute of walking with tanks and a scooter feels like 1.5 minutes of scooting

// Closest point on a polyline (list of [lat, lon]) to p, using a local flat projection.
function nearestOnLine(p, line) {
  const k = Math.cos(p[0] * Math.PI / 180);
  let best = null;
  for (let i = 0; i < line.length - 1; i++) {
    const A = line[i], B = line[i + 1];
    const ax = A[1] * k, ay = A[0], bx = B[1] * k, by = B[0], px = p[1] * k, py = p[0];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    const q = [ay + t * dy, (ax + t * dx) / k];
    const d = distanceFt(p, q);
    if (!best || d < best.d) best = { q, d };
  }
  return best;
}

// True if a line due east from p crosses no other shoreline, i.e. p is on the Atlantic side
// rather than the Intracoastal or a lagoon.
function facesOcean(p, coast) {
  const lat = p[0], x0 = p[1] + 0.0004;
  for (const line of coast) for (let i = 0; i < line.length - 1; i++) {
    const [a, b] = [line[i], line[i + 1]];
    if ((a[0] > lat) === (b[0] > lat)) continue;
    const x = a[1] + (lat - a[0]) / (b[0] - a[0]) * (b[1] - a[1]);
    if (x > x0) return false;
  }
  return true;
}

// Fallback when OpenStreetMap is unavailable: the planner's own list of known beach entries.
export function knownEntries(target, { speedFtMin = 100 } = {}) {
  return SITES.map(s => {
    const scootFt = distanceFt([s.lat, s.lon], target);
    return { p: [s.lat, s.lon], name: s.name, entry: [s.lat, s.lon], walkFt: 0, scootFt, walkMin: 0, scootMin: scootFt / speedFtMin, cost: scootFt / speedFtMin, known: true };
  }).filter(o => o.scootFt < 3 * 5280).sort((a, b) => a.cost - b.cost).slice(0, 3);
}

export async function suggestEntries(target, { speedFtMin = 100, radiusM = 3000 } = {}) {
  const [lat, lon] = target;
  const q = `[out:json][timeout:25];(way(around:${radiusM},${lat},${lon})[natural=coastline];nwr(around:${radiusM},${lat},${lon})[amenity=parking];);out geom tags;`;
  const j = await overpass(q);
  const coast = [], lots = [];
  for (const e of j.elements) {
    const t = e.tags || {};
    if (t.natural === "coastline" && e.geometry) coast.push(e.geometry.map(g => [g.lat, g.lon]));
    else if (t.amenity === "parking") {
      if (/^(private|no|customers|permit)$/.test(t.access || "")) continue;
      let c = null;
      if (e.type === "node") c = [e.lat, e.lon];
      else if (e.geometry?.length) c = [e.geometry.reduce((s, g) => s + g.lat, 0) / e.geometry.length, e.geometry.reduce((s, g) => s + g.lon, 0) / e.geometry.length];
      else if (e.bounds) c = [(e.bounds.minlat + e.bounds.maxlat) / 2, (e.bounds.minlon + e.bounds.maxlon) / 2];
      if (c) lots.push({ p: c, name: t.name || "Public parking", fee: t.fee, capacity: t.capacity });
    }
  }
  if (!coast.length || !lots.length) return [];
  const out = [];
  for (const lot of lots) {
    let shore = null;
    for (const line of coast) { const n = nearestOnLine(lot.p, line); if (n && (!shore || n.d < shore.d)) shore = n; }
    if (!shore || shore.d > 2500) continue; // more than about half a mile of walking
    if (!facesOcean(shore.q, coast)) continue;
    const scoot = distanceFt(shore.q, target);
    const walkMin = shore.d / WALK_FT_MIN, scootMin = scoot / speedFtMin;
    out.push({ ...lot, entry: shore.q, walkFt: shore.d, scootFt: scoot, walkMin, scootMin, cost: scootMin + walkMin * WALK_PENALTY });
  }
  // Keep the best lot per ~150 m stretch of beach.
  out.sort((a, b) => a.cost - b.cost);
  const picked = [];
  for (const o of out) if (!picked.some(p => distanceFt(p.entry, o.entry) < 500)) picked.push(o);
  return picked.slice(0, 3);
}
