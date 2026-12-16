// Map layers and spatial lookups from public GIS services (all free, no keys).
//  - FWC Unified Florida Reef Tract Map (benthic habitat)
//  - FWC Artificial Reef Locations (wrecks and reef modules)
//  - NOAA NCEI bathymetry (the data behind NOAA's Bathymetric Data Viewer)
//  - Esri Ocean / Imagery basemaps, OpenStreetMap

export const SERVICES = {
  reefMap: "https://gis.myfwc.com/hosting/rest/services/Projects_FWC/UnifiedReefMapProject_v2_2/MapServer",
  reefHabitatLayer: 7, // Unified Reef Map Level 1 polygons
  artificialReefs: "https://gis.myfwc.com/mapping/rest/services/Open_Data/Artificial_Reef_Locations_in_Florida/MapServer/12",
  bathyShade: "https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_global_mosaic_hillshade/ImageServer",
  bathyDepth: "https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_all/ImageServer"
};

const R = 6378137; // web mercator sphere radius
function tileBBox3857(coords, size = 256) {
  const world = 2 * Math.PI * R, tiles = Math.pow(2, coords.z), span = world / tiles;
  const xmin = -world / 2 + coords.x * span, ymax = world / 2 - coords.y * span;
  return [xmin, ymax - span, xmin + span, ymax];
}

// Tile layer that asks an ArcGIS MapServer/ImageServer to draw each 256px tile.
let ArcGISExport;
function arcgis(base, params, options) {
  ArcGISExport ??= L.TileLayer.extend({
  initialize(base, params, options) {
    this._base = base; this._params = params;
    L.TileLayer.prototype.initialize.call(this, "", options);
  },
  getTileUrl(coords) {
    const bbox = tileBBox3857(coords).join(",");
    const isImage = this._base.endsWith("ImageServer");
    const q = new URLSearchParams({
      bbox, bboxSR: 3857, imageSR: 3857, size: "256,256", f: "image", transparent: "true",
      format: isImage ? "png" : "png32", ...this._params
    });
    return `${this._base}/${isImage ? "exportImage" : "export"}?${q}`;
  }
  });
  return new ArcGISExport(base, params, options);
}

export function makeBaseLayers() {
  const attrEsri = "Tiles &copy; Esri, GEBCO, NOAA, Garmin, HERE and others";
  return {
    "Streets": L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "&copy; OpenStreetMap contributors" }),
    "Satellite": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics" }),
    "Ocean": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16, attribution: attrEsri })
  };
}

export function makeReefLayer() {
  return arcgis(SERVICES.reefMap, { layers: `show:${SERVICES.reefHabitatLayer}` },
    { opacity: 0.55, maxZoom: 19, attribution: "Reef habitat: FWC/FWRI Unified Florida Reef Tract Map" });
}

export function makeBathyLayer() {
  return arcgis(SERVICES.bathyShade, {},
    { opacity: 0.6, maxZoom: 19, attribution: "Bathymetry: NOAA NCEI" });
}

async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
  const j = await res.json();
  if (j.error) throw new Error(j.error.message || "GIS service error");
  return j;
}

// ---------- Artificial reefs / wrecks ----------
const AR_CACHE = "dpv_artificial_reefs_v1";
export async function loadArtificialReefs() {
  try {
    const c = JSON.parse(localStorage.getItem(AR_CACHE) || "null");
    if (c && Date.now() - c.at < 7 * 864e5) return c.data;
  } catch {}
  const q = new URLSearchParams({
    where: "Coast='Atlantic' AND County IN ('Martin','Palm Beach','Broward','Miami-Dade')",
    outFields: "OBJECTID,Name,Description,Depth,Relief,MatCat,MatDescrip,DeployDate,County,Lat_DD,Long_DD",
    returnGeometry: "false", f: "json", resultRecordCount: "2000"
  });
  const j = await getJSON(`${SERVICES.artificialReefs}/query?${q}`);
  const data = j.features.map(f => f.attributes).filter(a => a.Lat_DD && a.Long_DD).map(a => ({
    id: a.OBJECTID, name: (a.Name || "Unnamed reef").trim(), description: a.Description || "",
    depthFt: a.Depth, reliefFt: a.Relief, type: a.MatCat || "", material: a.MatDescrip || "",
    deployed: a.DeployDate || "", county: a.County, lat: a.Lat_DD, lon: a.Long_DD
  }));
  try { localStorage.setItem(AR_CACHE, JSON.stringify({ at: Date.now(), data })); } catch {}
  return data;
}

// ---------- Reef habitat ----------
export async function habitatAt(lat, lon) {
  const q = new URLSearchParams({
    geometry: `${lon},${lat}`, geometryType: "esriGeometryPoint", inSR: "4326",
    spatialRel: "esriSpatialRelIntersects", outFields: "FIRST_ClassLv1,FIRST_ClassLv2,FIRST_Zone_",
    returnGeometry: "false", f: "json"
  });
  const j = await getJSON(`${SERVICES.reefMap}/${SERVICES.reefHabitatLayer}/query?${q}`);
  const a = j.features?.[0]?.attributes;
  if (!a) return null;
  return { cls: a.FIRST_ClassLv1, detail: a.FIRST_ClassLv2, zone: a.FIRST_Zone_ };
}

// Habitat types crossed by a path of [lat, lon] points.
export async function habitatsAlong(points) {
  const geometry = JSON.stringify({ paths: [points.map(([la, lo]) => [lo, la])], spatialReference: { wkid: 4326 } });
  const body = new URLSearchParams({
    geometry, geometryType: "esriGeometryPolyline", inSR: "4326", spatialRel: "esriSpatialRelIntersects",
    outFields: "FIRST_ClassLv1", returnDistinctValues: "true", returnGeometry: "false", f: "json"
  });
  const res = await fetch(`${SERVICES.reefMap}/${SERVICES.reefHabitatLayer}/query`, { method: "POST", body });
  const j = await res.json();
  return (j.features || []).map(f => f.attributes.FIRST_ClassLv1).filter(c => c && !/^(Land|Not Classified)$/.test(c));
}

// ---------- Depth ----------
// Returns depth in feet (positive down), or null if the bathymetry service has no value / is down.
export async function depthAt(lat, lon) {
  try {
    const q = new URLSearchParams({
      geometry: JSON.stringify({ x: lon, y: lat, spatialReference: { wkid: 4326 } }),
      geometryType: "esriGeometryPoint", returnGeometry: "false", returnCatalogItems: "false", f: "json"
    });
    const j = await getJSON(`${SERVICES.bathyDepth}/identify?${q}`);
    const v = parseFloat(j.value);
    if (!isFinite(v)) return null;
    return v < 0 ? -v * 3.28084 : 0; // meters (negative below sea level) to feet
  } catch { return null; }
}

export { distanceFt, bearingTrue, distToSegmentFt } from "./geo.js";

// ---------- Coral monitoring (FWC open data, includes NSU/NCRI survey data) ----------
const FWC_OPEN = "https://gis.myfwc.com/hosting/rest/services/Open_Data";
SERVICES.coralMonitoring = `${FWC_OPEN}/Coral_Reef_Evaluation_and_Monitoring_Project_Locations/MapServer/0`;
SERVICES.acropora = `${FWC_OPEN}/Acropora_Presence_or_Absence_Locations/MapServer/1`;
const CORAL_CACHE = "dpv_coral_v1";

export async function loadCoralData() {
  try {
    const c = JSON.parse(localStorage.getItem(CORAL_CACHE) || "null");
    if (c && Date.now() - c.at < 7 * 864e5) return c.data;
  } catch {}
  const box = "Latitude>25.4 AND Latitude<27.3 AND Longitude>-80.3";
  const [mon, acro] = await Promise.all([
    getJSON(`${SERVICES.coralMonitoring}/query?` + new URLSearchParams({
      where: "ProjectRegion='SECREMP'", outFields: "sitename,offshoreDepth,latDD,lonDD,First_Year_Surveyed,habitatid,stationid",
      returnGeometry: "false", f: "json"
    })),
    getJSON(`${SERVICES.acropora}/query?` + new URLSearchParams({
      where: `${box} AND (A__cervico='present' OR A__palmata='present')`,
      outFields: "Latitude,Longitude,A__cervico,A__palmata,Source,Year,Notes,Depth__m_",
      returnGeometry: "false", f: "json", resultRecordCount: "3000"
    }))
  ]);
  // Monitoring sites have one row per station; keep one point per site.
  const sites = new Map();
  for (const { attributes: a } of mon.features) {
    if (!sites.has(a.sitename)) sites.set(a.sitename, {
      name: a.sitename, lat: a.latDD, lon: a.lonDD, depthFt: a.offshoreDepth ? Math.round(a.offshoreDepth * 3.28084) : null,
      since: a.First_Year_Surveyed, habitat: a.habitatid
    });
  }
  const acropora = acro.features.map(({ attributes: a }) => ({
    lat: a.Latitude, lon: a.Longitude,
    species: [a.A__cervico === "present" && "Staghorn (A. cervicornis)", a.A__palmata === "present" && "Elkhorn (A. palmata)"].filter(Boolean).join(", "),
    source: a.Source, year: a.Year, notes: a.Notes && a.Notes !== "-" ? a.Notes : ""
  })).filter(a => a.lat && a.lon);
  const data = { monitoring: [...sites.values()], acropora };
  try { localStorage.setItem(CORAL_CACHE, JSON.stringify({ at: Date.now(), data })); } catch {}
  return data;
}

// ---------- Coral disease intervention sites (Florida's SCTLD response, public ArcGIS layer) ----------
SERVICES.intervention = "https://services2.arcgis.com/z6TmTIyYXEYhuNM0/arcgis/rest/services/Intervention_Data/FeatureServer/0";
const INT_CACHE = "dpv_intervention_v1";
const SPECIES_COMMON = {
  "Montastraea cavernosa": "great star coral", "Orbicella faveolata": "mountainous star coral", "Orbicella annularis": "boulder star coral",
  "Orbicella franksi": "boulder star coral", "Colpophyllia natans": "boulder brain coral", "Pseudodiploria strigosa": "symmetrical brain coral",
  "Pseudodiploria clivosa": "knobby brain coral", "Diploria labyrinthiformis": "grooved brain coral", "Dendrogyra cylindrus": "pillar coral",
  "Meandrina meandrites": "maze coral", "Siderastrea siderea": "massive starlet coral", "Dichocoenia stokesii": "elliptical star coral",
  "Eusmilia fastigiata": "smooth flower coral", "Stephanocoenia intersepta": "blushing star coral", "Porites astreoides": "mustard hill coral",
  "Solenastrea bournoni": "smooth star coral", "Agaricia agaricites": "lettuce coral", "Mycetophyllia aliciae": "knobby cactus coral"
};
export const commonCoralName = s => SPECIES_COMMON[s] ? `${SPECIES_COMMON[s]} (${s})` : s;

export async function loadInterventionSites() {
  try {
    const c = JSON.parse(localStorage.getItem(INT_CACHE) || "null");
    if (c && Date.now() - c.at < 7 * 864e5) return c.data;
  } catch {}
  const where = "Lat>25.4 AND Lat<27.3 AND Long>-80.3";
  const stats = [
    ["count", "ObjectId", "n"], ["avg", "Lat", "lat"], ["avg", "Long", "lon"], ["min", "Year", "y0"], ["max", "Year", "y1"]
  ].map(([statisticType, onStatisticField, outStatisticFieldName]) => ({ statisticType, onStatisticField, outStatisticFieldName }));
  const [sites, species] = await Promise.all([
    getJSON(`${SERVICES.intervention}/query?` + new URLSearchParams({
      where, groupByFieldsForStatistics: "SiteID,Data_Source_Name", outStatistics: JSON.stringify(stats), f: "json"
    })),
    getJSON(`${SERVICES.intervention}/query?` + new URLSearchParams({
      where, groupByFieldsForStatistics: "SiteID,Species",
      outStatistics: JSON.stringify([{ statisticType: "count", onStatisticField: "ObjectId", outStatisticFieldName: "n" }]), f: "json"
    }))
  ]);
  const bySite = {};
  for (const { attributes: a } of species.features) (bySite[a.SiteID] ??= []).push([a.Species, a.n]);
  const data = sites.features.map(({ attributes: a }) => ({
    site: a.SiteID, source: a.Data_Source_Name, lat: a.lat, lon: a.lon, treatments: a.n,
    years: a.y0 === a.y1 ? `${a.y0}` : `${a.y0}–${a.y1}`,
    species: (bySite[a.SiteID] || []).sort((x, y) => y[1] - x[1]).map(x => x[0]).filter(Boolean)
  })).filter(s => s.lat && s.lon);
  try { localStorage.setItem(INT_CACHE, JSON.stringify({ at: Date.now(), data })); } catch {}
  return data;
}
