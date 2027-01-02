// Parking near a beach entry, and entries near parking.
// The SE Florida coast is saved in data/ (OpenStreetMap plus city GIS data), because the public
// Overpass servers are often busy. Elsewhere they are asked live.
import { distanceFt, facesOcean, isOnLand, latLon, nearestOnLines } from "../../../shared/lib/geo.js";
import { getJSON } from "../../../shared/lib/http.js";

const FT_PER_M = 3.28084;
const M_PER_DEGREE = 111000;
const MAX_LOTS = 6;

// ---------- Saved data ----------
const COVERAGE = { minLat: 25.4, maxLat: 27.2, minLon: -80.2, maxLon: -79.95 };
const isCovered = (lat, lon) =>
  lat > COVERAGE.minLat && lat < COVERAGE.maxLat && lon > COVERAGE.minLon && lon < COVERAGE.maxLon;

/** Smallest box around a line, so shorelines can be filtered without walking every point. */
function boundsOf(line) {
  const lats = line.map(p => p[0]);
  const lons = line.map(p => p[1]);
  return { south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lons), east: Math.max(...lons) };
}

let savedData;
function loadSaved() {
  const read = file => getJSON(new URL(`../data/${file}`, import.meta.url)).catch(() => null);
  savedData ??= Promise.all([read("parking.json"), read("parking_city.json")]).then(
    ([osm, city]) =>
      osm && {
        lots: [...(city?.lots || []), ...osm.lots].map(([lat, lon, name, fee, capacity, source, group]) => ({
          lat,
          lon,
          name,
          fee,
          capacity,
          source,
          group
        })),
        coast: osm.coast.map(line => ({ line, bounds: boundsOf(line) }))
      }
  );
  return savedData;
}

/** Saved lots and shorelines within radiusM of a point, or null outside the saved stretch of coast. */
async function savedNear(lat, lon, radiusM) {
  const data = isCovered(lat, lon) && (await loadSaved());
  if (!data) return null;
  const reach = (radiusM / M_PER_DEGREE) * 1.3; // degrees, with room for longitude being shorter
  return {
    lots: data.lots.filter(
      lot =>
        Math.abs(lot.lat - lat) < reach &&
        Math.abs(lot.lon - lon) < reach &&
        distanceFt([lat, lon], latLon(lot)) <= radiusM * FT_PER_M
    ),
    coast: data.coast
      .filter(
        ({ bounds: b }) =>
          b.south < lat + reach && b.north > lat - reach && b.west < lon + reach && b.east > lon - reach
      )
      .map(({ line }) => line)
  };
}

// ---------- OpenStreetMap, live ----------
const OVERPASS_SERVERS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
];
const OVERPASS_TIMEOUT_MS = 12000;
const NOT_PUBLIC = ["private", "no", "customers", "permit"];
const answers = new Map();

/** Runs an Overpass query, trying the next public server when one is busy. */
async function overpass(query) {
  if (answers.has(query)) return answers.get(query);
  let lastError;
  for (const url of OVERPASS_SERVERS) {
    try {
      // A busy server can answer 200 with an XML error page, which fails to parse and moves on.
      const body = new URLSearchParams({ data: query });
      const { elements } = await getJSON(url, { method: "POST", body, timeoutMs: OVERPASS_TIMEOUT_MS });
      answers.set(query, elements);
      return elements;
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`OpenStreetMap parking lookup failed (${lastError.message})`);
}

/** Lots and shorelines around a point from Overpass, in the same shape as savedNear(). */
async function overpassNear(lat, lon, radiusM) {
  const around = `(around:${radiusM},${lat},${lon})`;
  const elements = await overpass(
    `[out:json][timeout:25];(way${around}[natural=coastline];nwr${around}[amenity=parking];);out geom tags;`
  );
  const isCoast = e => e.tags?.natural === "coastline";
  return {
    lots: elements.filter(e => !isCoast(e) && !NOT_PUBLIC.includes(e.tags?.access)).flatMap(e => toLot(e) || []),
    coast: elements.filter(e => isCoast(e) && e.geometry).map(e => e.geometry.map(latLon))
  };
}

function toLot({ lat, lon, bounds, tags = {} }) {
  if (lat == null && !bounds) return null;
  const onStreet = ["street_side", "lane"].includes(tags.parking);
  return {
    lat: lat ?? (bounds.minlat + bounds.maxlat) / 2,
    lon: lon ?? (bounds.minlon + bounds.maxlon) / 2,
    name: tags.name || (onStreet ? "Street parking" : "Parking"),
    fee: tags.fee,
    capacity: tags.capacity
  };
}

const parkingNear = async (...where) => (await savedNear(...where)) ?? (await overpassNear(...where));

// ---------- Lookups ----------
/** The closest public lots to an entry, each with its distanceFt. */
export async function findParking(lat, lon, radiusM = 900) {
  const { lots } = await parkingNear(lat, lon, radiusM);
  const streets = new Set();
  return lots
    .map(lot => ({ ...lot, distanceFt: distanceFt([lat, lon], latLon(lot)) }))
    .sort((a, b) => a.distanceFt - b.distanceFt)
    .filter(({ group }) => {
      // A metered street is stored block by block; list it once, at its nearest block.
      if (group && streets.has(group)) return false;
      streets.add(group);
      return true;
    })
    .slice(0, MAX_LOTS);
}

const ENTRY = {
  maxWalkFt: 2500, // about half a mile
  walkFtMin: 200, // walking on sand with gear
  walkPenalty: 1.5, // a minute of walking with tanks and a scooter feels like 1.5 minutes of scooting
  minSpacingFt: 500, // one suggestion per stretch of beach
  count: 3
};

/**
 * Beach entries for a dive target: each public lot's closest ocean shoreline, ranked by the walk
 * there plus the scoot out. Returns [{ lot, entry, walkFt, scootFt, scootMin }], best first.
 */
export async function suggestEntries(target, { speedFtMin, radiusM = 3000 }) {
  const { lots, coast } = await parkingNear(...target, radiusM);
  const options = lots.flatMap(lot => {
    const shore = nearestOnLines(latLon(lot), coast);
    if (!shore || shore.distanceFt > ENTRY.maxWalkFt || !facesOcean(shore.point, coast)) return [];
    const scootFt = distanceFt(shore.point, target);
    const scootMin = scootFt / speedFtMin;
    const cost = scootMin + (shore.distanceFt / ENTRY.walkFtMin) * ENTRY.walkPenalty;
    return { lot, entry: shore.point, walkFt: shore.distanceFt, scootFt, scootMin, cost };
  });
  const picked = [];
  for (const option of options.sort((a, b) => a.cost - b.cost)) {
    if (picked.every(p => distanceFt(p.entry, option.entry) >= ENTRY.minSpacingFt)) picked.push(option);
    if (picked.length === ENTRY.count) break;
  }
  return picked;
}

const PARK_HERE_PATIENCE_MS = 5000;
/** Can you park here? True next to a road, lot or park (within about 100 ft), and never in the water. */
export async function canParkAt(lat, lon) {
  const saved = await savedNear(lat, lon, 400);
  if (saved) {
    // Every saved shoreline, not only those nearby: far offshore there are none within reach.
    const coast = (await loadSaved()).coast.map(({ line }) => line);
    if (!isOnLand([lat, lon], coast)) return false;
    if (saved.lots.some(lot => distanceFt([lat, lon], latLon(lot)) <= 100)) return true;
  }
  const around = `(around:30,${lat},${lon})`;
  const lookup = overpass(
    `[out:json][timeout:10];(way${around}[highway][highway!~"^(footway|path|cycleway|steps|bridleway|track)$"];` +
      `nwr${around}[amenity=parking];nwr${around}[leisure=park];);out ids 1;` +
      `is_in(${lat},${lon})->.a;area.a[leisure=park];out ids 1;`
  ).then(elements => elements.length > 0);
  // The public servers can take 10-30 s; when they are slow or down, allow it anywhere on land we know about.
  const giveUp = new Promise(resolve => setTimeout(resolve, PARK_HERE_PATIENCE_MS, !!saved));
  return Promise.race([lookup.catch(() => !!saved), giveUp]);
}

// ---------- Google Maps links ----------
const EMBED = "https://www.google.com/maps/embed/v1";
export const directionsUrl = p => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`;
export const streetViewUrl = p => `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lat},${p.lon}`;
export const streetViewEmbedUrl = (key, p) =>
  `${EMBED}/streetview?key=${encodeURIComponent(key)}&location=${p.lat},${p.lon}&fov=80`;
export const parkingSearchUrl = ([lat, lon]) => `https://www.google.com/maps/search/parking/@${lat},${lon},17z`;
export const parkingEmbedUrl = (key, [lat, lon]) =>
  `${EMBED}/search?key=${encodeURIComponent(key)}&q=parking&center=${lat},${lon}&zoom=17`;
