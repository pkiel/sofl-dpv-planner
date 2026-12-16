// Parking near a beach entry from OpenStreetMap (Overpass API), plus Google Maps links.
import { distanceFt } from "./geo.js";

// Public Overpass servers; try the next one if a server is busy.
const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
];
export async function overpass(query) {
  let lastErr;
  for (const url of OVERPASS) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 12000);
      const res = await fetch(url, { method: "POST", body: new URLSearchParams({ data: query }), signal: ctl.signal });
      clearTimeout(t);
      if (res.ok) return await res.json();
      lastErr = new Error(`parking lookup returned ${res.status}`);
    } catch (e) { lastErr = e; }
  }
  throw new Error(`OpenStreetMap parking lookup failed (${lastErr?.message || "no response"})`);
}

export async function findParking(lat, lon, radiusM = 900) {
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
