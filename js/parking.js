// Parking near a beach entry from OpenStreetMap (Overpass API), plus Google Maps links.
import { distanceFt, facesOcean } from "./geo.js";

// Public Overpass servers; try the next one if a server is busy.
const OVERPASS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
];
const opCache = new Map();
export async function overpass(query) {
  if (opCache.has(query)) return opCache.get(query);
  const j = await overpassFetch(query);
  opCache.set(query, j);
  return j;
}
async function overpassFetch(query) {
  let lastErr;
  for (const url of OVERPASS) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 12000);
      const res = await fetch(url, { method: "POST", body: new URLSearchParams({ data: query }), signal: ctl.signal });
      clearTimeout(t);
      // A busy server can answer 200 with an XML error page, so only accept JSON.
      if (res.ok) { try { return JSON.parse(await res.text()); } catch { lastErr = new Error("server busy"); continue; } }
      lastErr = new Error(`parking lookup returned ${res.status}`);
    } catch (e) { lastErr = e; }
  }
  throw new Error(`OpenStreetMap parking lookup failed (${lastErr?.message || "no response"})`);
}

// Parking lots and ocean shoreline for the SE Florida coast, saved from OpenStreetMap by
// scripts/build_parking.py, so the planner doesn't depend on the busy public Overpass servers.
let localData;
export function loadLocalParking() {
  // OpenStreetMap lots plus official city data (data/parking_city.json, scripts/build_city_parking.py).
  const get = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
  localData ??= Promise.all([get("data/parking.json"), get("data/parking_city.json")]).then(([osm, city]) =>
    osm && { ...osm, lots: [...(city?.lots || []), ...osm.lots] });
  return localData;
}
const inCoverage = (lat, lon) => lat > 25.4 && lat < 27.2 && lon > -80.2 && lon < -79.95;

// Lots and coastline within radiusM of a point, from the saved data (null if not covered).
export async function localNear(lat, lon, radiusM) {
  const d = await loadLocalParking();
  if (!d || !inCoverage(lat, lon)) return null;
  const r = radiusM * 3.28084, p = [lat, lon];
  const box = radiusM / 111000 * 1.3;
  const lots = d.lots.filter(l => Math.abs(l[0] - lat) < box && Math.abs(l[1] - lon) < box && distanceFt(p, [l[0], l[1]]) <= r)
    .map(([la, lo, name, fee, capacity, source, group]) => ({ lat: la, lon: lo, name, fee, capacity, source, group }));
  // Match a shoreline by its bounding box, so long ways with sparse points aren't missed.
  d.coastBoxes ??= d.coast.map(line => line.reduce((b, q) => [Math.min(b[0], q[0]), Math.max(b[1], q[0]), Math.min(b[2], q[1]), Math.max(b[3], q[1])], [90, -90, 180, -180]));
  const coast = d.coast.filter((line, i) => { const b = d.coastBoxes[i]; return b[0] < lat + box && b[1] > lat - box && b[2] < lon + box && b[3] > lon - box; });
  return { lots, coast };
}

// Can you park here? True if a road, parking lot or park is within about 100 ft, and never in the ocean.
export async function canParkAt(lat, lon) {
  const local = await localNear(lat, lon, 400);
  if (local) {
    if (local.coast.length && facesOcean([lat, lon], local.coast, 0)) return false;   // in the ocean
    if (local.lots.some(l => distanceFt([lat, lon], [l.lat, l.lon]) <= 100)) return true;
  }
  const q = `[out:json][timeout:10];(way(around:30,${lat},${lon})[highway][highway!~"^(footway|path|cycleway|steps|bridleway|track)$"];` +
    `nwr(around:30,${lat},${lon})[amenity=parking];nwr(around:30,${lat},${lon})[leisure=park];);out ids 1;` +
    `is_in(${lat},${lon})->.a;area.a[leisure=park];out ids 1;`;
  // The public OpenStreetMap servers can take 10-30 s; after 5 s, allow it anywhere on land we know about.
  const slow = new Promise(res => setTimeout(() => res("slow"), 5000));
  try {
    const j = await Promise.race([overpass(q), slow]);
    return j === "slow" ? !!local : j.elements.length > 0;
  } catch { return !!local; }
}

export async function findParking(lat, lon, radiusM = 900) {
  const local = await localNear(lat, lon, radiusM);
  if (local) {
    const seen = new Set();
    return local.lots.map(p => ({ ...p, distanceFt: distanceFt([lat, lon], [p.lat, p.lon]) }))
      .sort((a, b) => a.distanceFt - b.distanceFt)
      .filter(p => !p.group || (!seen.has(p.group) && seen.add(p.group)))   // a metered street once, at its nearest block
      .slice(0, 6);
  }
  const q = `[out:json][timeout:20];nwr(around:${radiusM},${lat},${lon})[amenity=parking];out center tags 25;`;
  const j = await overpass(q);
  return j.elements
    .map(e => {
      const la = e.lat ?? e.center?.lat, lo = e.lon ?? e.center?.lon, t = e.tags || {};
      return {
        lat: la, lon: lo, name: t.name || (t.parking === "street_side" || t.parking === "lane" ? "Street parking" : "Parking"),
        fee: t.fee, access: t.access, capacity: t.capacity, surface: t.parking,
        distanceFt: distanceFt([lat, lon], [la, lo])
      };
    })
    .filter(p => p.lat && !/^(private|no|customers|permit)$/.test(p.access || ""))
    .sort((a, b) => a.distanceFt - b.distanceFt)
    .slice(0, 6);
}

export const directionsUrl = (lat, lon) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
export const streetViewUrl = (lat, lon) => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}`;
export const streetViewEmbed = (key, lat, lon) =>
  `https://www.google.com/maps/embed/v1/streetview?key=${encodeURIComponent(key)}&location=${lat},${lon}&fov=80`;
