// Seafloor lookups from public GIS services (all free, no keys): depth, reef habitat, wrecks and corals.
import { distanceFt, latLon } from "../../../shared/lib/geo.js";
import { getJSON } from "../../../shared/lib/http.js";
import { cached } from "../../../shared/lib/storage.js";

const FWC = "https://gis.myfwc.com";
const NCEI = "https://gis.ngdc.noaa.gov/arcgis/rest/services";
const ENC = "https://gis.charttools.noaa.gov/arcgis/rest/services/encdirect"; // NOAA electronic nautical charts
const NOWCOAST = "https://nowcoast.noaa.gov/geoserver";

export const SERVICES = {
  satelliteTiles: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  // FWC Unified Florida Reef Tract Map (benthic habitat)
  reefMap: `${FWC}/hosting/rest/services/Projects_FWC/UnifiedReefMapProject_v2_2/MapServer`,
  reefHabitatLayer: 7,
  depthContours: `${ENC}/enc_approach/MapServer`,
  depthContourLayer: 108,
  // NOAA NCEI's coastal elevation mosaic, as shaded relief and as numbers
  demShade: `${NCEI}/DEM_mosaics/DEM_global_mosaic_hillshade/ImageServer`,
  demDepth: `${NCEI}/DEM_mosaics/DEM_all/ImageServer`,
  // High-resolution NOS hydrographic surveys (BAG). Shows individual wrecks; transparent where unsurveyed.
  surveyShade: `${NCEI}/bag_hillshades_subsets/ImageServer`,
  // NOAA BlueTopo: Coast Survey's merge of every survey and topobathy lidar it has, gridded at 2-16 m.
  // Fills the stretches where the NCEI model is smooth (mostly east of 80°W off Palm Beach).
  blueTopoTiles: `${NOWCOAST}/gwc/service/wmts/rest/bluetopo:hillshade/nbs_hillshade/EPSG:3857/EPSG:3857:{z}/{y}/{x}?format=image/png8`,
  blueTopoWms: `${NOWCOAST}/ows`
};

/** URL of a picture drawn by an ArcGIS MapServer or ImageServer. box is [west, south, east, north] in Web Mercator. */
export function arcgisImageUrl(service, box, size, params = {}) {
  const isImage = service.endsWith("ImageServer");
  const query = new URLSearchParams({
    bbox: box.join(),
    bboxSR: 3857,
    imageSR: 3857,
    size: size.join(),
    f: "image",
    transparent: "true",
    format: isImage ? "png" : "png32",
    ...params
  });
  return `${service}/${isImage ? "exportImage" : "export"}?${query}`;
}

const LAYERS = {
  habitat: `${SERVICES.reefMap}/${SERVICES.reefHabitatLayer}`,
  artificialReefs: `${FWC}/mapping/rest/services/Open_Data/Artificial_Reef_Locations_in_Florida/MapServer/12`,
  coralMonitoring: `${FWC}/hosting/rest/services/Open_Data/Coral_Reef_Evaluation_and_Monitoring_Project_Locations/MapServer/0`,
  acropora: `${FWC}/hosting/rest/services/Open_Data/Acropora_Presence_or_Absence_Locations/MapServer/1`,
  // Florida's response to stony coral tissue loss disease
  interventions: "https://services2.arcgis.com/z6TmTIyYXEYhuNM0/arcgis/rest/services/Intervention_Data/FeatureServer/0"
};

const FT_PER_M = 3.28084;
const DEPTH_TIMEOUT_MS = 3000;
const PROFILE_TIMEOUT_MS = 8000;

/** Rows from an ArcGIS layer query. Uses POST when asked, for shapes too long for a URL. */
async function queryLayer(layer, params, { post = false } = {}) {
  const query = new URLSearchParams({ returnGeometry: "false", f: "json", ...params });
  const json = await (post
    ? getJSON(`${layer}/query`, { method: "POST", body: query })
    : getJSON(`${layer}/query?${query}`));
  return json.features || [];
}
const queryRows = async (...args) => (await queryLayer(...args)).map(f => f.attributes);

const pointGeometry = (lat, lon) => ({ geometry: `${lon},${lat}`, geometryType: "esriGeometryPoint", inSR: "4326" });
const lineGeometry = points => ({
  geometry: JSON.stringify({ paths: [points.map(([lat, lon]) => [lon, lat])], spatialReference: { wkid: 4326 } }),
  geometryType: "esriGeometryPolyline"
});

// ---------- Depth ----------
/** Elevation in meters (negative below the surface) to depth in feet, or null when there is no reading. */
function elevationToDepthFt(value) {
  const meters = parseFloat(value);
  return isFinite(meters) ? Math.max(0, -meters * FT_PER_M) : null;
}

async function depthFromDem(lat, lon) {
  const query = new URLSearchParams({
    geometry: JSON.stringify({ x: lon, y: lat, spatialReference: { wkid: 4326 } }),
    geometryType: "esriGeometryPoint",
    returnGeometry: "false",
    returnCatalogItems: "false",
    f: "json"
  });
  const json = await getJSON(`${SERVICES.demDepth}/identify?${query}`, { timeoutMs: DEPTH_TIMEOUT_MS });
  return elevationToDepthFt(json.value);
}

async function depthFromBlueTopo(lat, lon) {
  const d = 0.0005;
  const query = new URLSearchParams({
    service: "WMS",
    version: "1.1.1",
    request: "GetFeatureInfo",
    layers: "bluetopo:bathymetry",
    query_layers: "bluetopo:bathymetry",
    styles: "",
    srs: "EPSG:4326",
    bbox: `${lon - d},${lat - d},${lon + d},${lat + d}`,
    width: "3",
    height: "3",
    x: "1",
    y: "1",
    info_format: "application/json"
  });
  const json = await getJSON(`${SERVICES.blueTopoWms}?${query}`, { timeoutMs: DEPTH_TIMEOUT_MS });
  return elevationToDepthFt(json.features?.[0]?.properties?.ELEVATION);
}

// Chart scales from most to least detailed: [service, soundings layer, search radius in meters].
// Soundings get sparse offshore, so the coarser charts search wider.
const SOUNDINGS = [
  ["enc_harbour", 76, 350],
  ["enc_approach", 80, 1000],
  ["enc_coastal", 61, 3000]
];
const SOUNDINGS_USED = 4;

/** Inverse-distance weighted average of the closest charted soundings. */
async function depthFromCharts(lat, lon) {
  for (const [service, layer, radiusM] of SOUNDINGS) {
    const features = await queryLayer(`${ENC}/${service}/MapServer/${layer}`, {
      ...pointGeometry(lat, lon),
      outSR: "4326",
      distance: radiusM,
      units: "esriSRUnit_Meter",
      outFields: "Z",
      returnGeometry: "true"
    }).catch(() => []);
    const closest = features
      .filter(f => f.attributes.Z != null)
      .map(f => ({ meters: f.attributes.Z, distance: distanceFt([lat, lon], [f.geometry.y, f.geometry.x]) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, SOUNDINGS_USED);
    if (!closest.length) continue;
    let weights = 0;
    let sum = 0;
    for (const { meters, distance } of closest) {
      const weight = 1 / Math.max(distance, 20) ** 2;
      weights += weight;
      sum += weight * meters;
    }
    return Math.max(0, (sum / weights) * FT_PER_M);
  }
  return null;
}

const depths = new Map();
/** Depth in feet at a point, or null. Tries the sources from best to roughest. */
export function depthAt(lat, lon) {
  const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  if (!depths.has(key)) depths.set(key, lookUpDepth(lat, lon));
  return depths.get(key);
}
async function lookUpDepth(lat, lon) {
  for (const source of [depthFromDem, depthFromBlueTopo, depthFromCharts]) {
    const depth = await source(lat, lon).catch(() => null);
    if (depth != null) return depth;
  }
  return null;
}

/** Depths along a straight line, as [{ t, depthFt }] with t running from 0 at a to 1 at b. */
export async function depthProfile(a, b, sampleCount = 40) {
  const query = new URLSearchParams({
    ...lineGeometry([a, b]),
    sampleCount,
    returnFirstValueOnly: "true",
    outFields: "",
    f: "json"
  });
  const json = await getJSON(`${SERVICES.demDepth}/getSamples?${query}`, { timeoutMs: PROFILE_TIMEOUT_MS });
  const totalFt = distanceFt(a, b) || 1;
  return (json.samples || [])
    .map(({ location, value }) => ({
      t: Math.min(1, distanceFt(a, [location.y, location.x]) / totalFt),
      depthFt: elevationToDepthFt(value)
    }))
    .filter(sample => sample.depthFt != null)
    .sort((x, y) => x.t - y.t);
}

// ---------- Reef habitat ----------
/** Bottom type at a point as { type, detail, zone }, or null where nothing is mapped. */
export async function habitatAt(lat, lon) {
  const [row] = await queryRows(LAYERS.habitat, {
    ...pointGeometry(lat, lon),
    spatialRel: "esriSpatialRelIntersects",
    outFields: "FIRST_ClassLv1,FIRST_ClassLv2,FIRST_Zone_"
  });
  return row ? { type: row.FIRST_ClassLv1, detail: row.FIRST_ClassLv2, zone: row.FIRST_Zone_ } : null;
}

/** Bottom types crossed by a path of points. */
export async function habitatsAlong(points) {
  const rows = await queryRows(
    LAYERS.habitat,
    {
      ...lineGeometry(points),
      inSR: "4326",
      spatialRel: "esriSpatialRelIntersects",
      outFields: "FIRST_ClassLv1",
      returnDistinctValues: "true"
    },
    { post: true }
  );
  return rows.map(r => r.FIRST_ClassLv1).filter(type => type && !["Land", "Not Classified"].includes(type));
}

// FWC's own map colors.
export const HABITAT_COLORS = {
  "Individual or Aggregated Patch Reef": "#eb2100",
  "Aggregate Reef": "#db8256",
  Pavement: "#ad8a45",
  "Reef Rubble": "#ffb999",
  "Scattered Coral/Rock": "#ebb93d",
  Ridge: "#b5b500",
  "Seagrass (Continuous)": "#619900",
  "Seagrass (Discontinuous)": "#99cc33",
  "Unconsolidated Sediment": "#ffebd1",
  Artificial: "#9c9c9c",
  "Dredged/Excavated": "#686868"
};

// ---------- Artificial reefs and wrecks ----------
const loadArtificialReefs = () =>
  cached("dpv_artificial_reefs_v2", async () => {
    const rows = await queryRows(LAYERS.artificialReefs, {
      where: "Coast='Atlantic' AND County IN ('Martin','Palm Beach','Broward','Miami-Dade')",
      outFields: "OBJECTID,DeployID,Name,Description,Depth,Relief,MatCat,MatDescrip,DeployDate,County,Lat_DD,Long_DD",
      resultRecordCount: "2000"
    });
    return rows
      .filter(r => r.Lat_DD && r.Long_DD)
      .map(r => ({
        id: r.OBJECTID,
        deployId: r.DeployID,
        name: (r.Name || "Unnamed reef").trim(),
        description: r.Description || "",
        depthFt: r.Depth,
        reliefFt: r.Relief,
        type: r.MatCat || "",
        material: r.MatDescrip || "",
        deployed: r.DeployDate || "",
        county: r.County,
        lat: r.Lat_DD,
        lon: r.Long_DD
      }));
  });

/** Charted and historic wrecks saved by scripts/build_wrecks.py. */
async function loadChartedWrecks() {
  const { wrecks } = await getJSON(new URL("../data/wrecks.json", import.meta.url));
  return wrecks.map(({ name, lat, lon, depthFt, reliefFt, category, yearSunk, notes, details, source }) => ({
    name,
    lat,
    lon,
    depthFt,
    reliefFt,
    details,
    source,
    type: "Vessel",
    material: category || (source === "NOAA AWOIS" ? "Historic wreck" : "Shown on NOAA nautical charts"),
    description: [yearSunk && `Sunk ${yearSunk}`, notes].filter(Boolean).join(". ")
  }));
}

/** Miami-Dade County's own catalog: reefs FWC leaves out, and corrected positions for some it has. */
const loadCountyCatalog = () => getJSON(new URL("../data/miami_dade_reefs.json", import.meta.url));

/** FWC's reefs with the county's corrections applied, plus the county's extra reefs. */
export function mergeCountyCatalog(stateReefs, { source, corrections, reefs }) {
  const corrected = new Map(corrections.map(c => [c.deployId, c]));
  return [
    ...stateReefs.map(reef => {
      const fix = corrected.get(reef.deployId);
      if (!fix) return reef;
      const { lat, lon, depthFt } = fix;
      return { ...reef, lat, lon, depthFt, source: `FWC artificial reefs, position from ${source}` };
    }),
    ...reefs.map(reef => ({ ...reef, source, county: "Miami-Dade", material: "" }))
  ];
}

/** Resolves each loader, logging failures and using an empty list in their place. */
async function loadAll(loaders) {
  const results = await Promise.allSettled(loaders.map(load => load()));
  return results.map((r, i) => {
    if (r.status === "rejected") console.warn(`${loaders[i].name} failed`, r.reason);
    return r.value ?? [];
  });
}

/** Every known wreck and artificial reef; `kind` tells them apart. */
export async function loadReefs() {
  const [state, county, charted] = await loadAll([loadArtificialReefs, loadCountyCatalog, loadChartedWrecks]);
  const reefs = [...(county.reefs ? mergeCountyCatalog(state, county) : state), ...charted];
  return reefs.map(r => ({ ...r, kind: /vessel/i.test(r.type) ? "wreck" : "artificial" }));
}

// ---------- Corals ----------
const CORAL_AREA = { minLat: 25.4, maxLat: 27.3, minLon: -80.3 };
const withinCoralArea = (lat, lon) =>
  `${lat}>${CORAL_AREA.minLat} AND ${lat}<${CORAL_AREA.maxLat} AND ${lon}>${CORAL_AREA.minLon}`;

/** Long-term monitoring sites and staghorn/elkhorn sightings (FWC open data, includes NSU surveys). */
const loadSurveys = () =>
  cached("dpv_coral_v1", async () => {
    const [stations, sightings] = await Promise.all([
      queryRows(LAYERS.coralMonitoring, {
        where: "ProjectRegion='SECREMP'",
        outFields: "sitename,offshoreDepth,latDD,lonDD,First_Year_Surveyed,habitatid,stationid"
      }),
      queryRows(LAYERS.acropora, {
        where: `${withinCoralArea("Latitude", "Longitude")} AND (A__cervico='present' OR A__palmata='present')`,
        outFields: "Latitude,Longitude,A__cervico,A__palmata,Source,Year,Notes,Depth__m_",
        resultRecordCount: "3000"
      })
    ]);
    // Monitoring has one row per station; keep one point per site.
    const sites = new Map();
    for (const s of stations) {
      if (sites.has(s.sitename)) continue;
      sites.set(s.sitename, {
        name: s.sitename,
        lat: s.latDD,
        lon: s.lonDD,
        depthFt: s.offshoreDepth ? Math.round(s.offshoreDepth * FT_PER_M) : null,
        since: s.First_Year_Surveyed
      });
    }
    const acropora = sightings
      .filter(s => s.Latitude && s.Longitude)
      .map(s => ({
        lat: s.Latitude,
        lon: s.Longitude,
        species: [
          s.A__cervico === "present" && "Staghorn (A. cervicornis)",
          s.A__palmata === "present" && "Elkhorn (A. palmata)"
        ]
          .filter(Boolean)
          .join(", "),
        source: s.Source,
        year: s.Year,
        notes: s.Notes && s.Notes !== "-" ? s.Notes : ""
      }));
    return { monitoring: [...sites.values()], acropora };
  });

/** Coral disease treatment sites, with the species treated there from most to least common. */
const loadTreatments = () =>
  cached("dpv_intervention_v1", async () => {
    const where = withinCoralArea("Lat", "Long");
    const statistics = fields =>
      JSON.stringify(
        fields.map(([statisticType, onStatisticField, outStatisticFieldName]) => ({
          statisticType,
          onStatisticField,
          outStatisticFieldName
        }))
      );
    const [sites, species] = await Promise.all([
      queryRows(LAYERS.interventions, {
        where,
        groupByFieldsForStatistics: "SiteID,Data_Source_Name",
        outStatistics: statistics([
          ["count", "ObjectId", "n"],
          ["avg", "Lat", "lat"],
          ["avg", "Long", "lon"],
          ["min", "Year", "y0"],
          ["max", "Year", "y1"]
        ])
      }),
      queryRows(LAYERS.interventions, {
        where,
        groupByFieldsForStatistics: "SiteID,Species",
        outStatistics: statistics([["count", "ObjectId", "n"]])
      })
    ]);
    species.sort((a, b) => b.n - a.n);
    return sites
      .filter(s => s.lat && s.lon)
      .map(s => ({
        site: s.SiteID,
        source: s.Data_Source_Name,
        lat: s.lat,
        lon: s.lon,
        treatments: s.n,
        years: s.y0 === s.y1 ? `${s.y0}` : `${s.y0}–${s.y1}`,
        species: species.filter(sp => sp.SiteID === s.SiteID && sp.Species).map(sp => sp.Species)
      }));
  });

export async function loadCorals() {
  const [surveys, treatments] = await loadAll([loadSurveys, loadTreatments]);
  return { monitoring: surveys.monitoring || [], acropora: surveys.acropora || [], treatments };
}

const CORAL_CELL_DEG = 0.002; // about 200 m
/** Groups nearby coral records so the map shows one pin per spot. */
export function clusterCorals({ acropora, treatments, monitoring }) {
  const cells = new Map();
  for (const [kind, records] of Object.entries({ acropora, treatments, monitoring })) {
    for (const record of records) {
      const key = latLon(record)
        .map(v => Math.round(v / CORAL_CELL_DEG))
        .join();
      if (!cells.has(key)) cells.set(key, { acropora: [], treatments: [], monitoring: [] });
      cells.get(key)[kind].push(record);
    }
  }
  return [...cells.values()].map(cell => {
    const records = Object.values(cell).flat();
    const average = key => records.reduce((sum, r) => sum + r[key], 0) / records.length;
    return {
      ...cell,
      lat: average("lat"),
      lon: average("lon"),
      count: records.length,
      name: cell.monitoring[0]?.name || cell.treatments[0]?.site || "Staghorn & elkhorn"
    };
  });
}

const COMMON_NAMES = {
  "Montastraea cavernosa": "great star coral",
  "Orbicella faveolata": "mountainous star coral",
  "Orbicella annularis": "boulder star coral",
  "Orbicella franksi": "boulder star coral",
  "Colpophyllia natans": "boulder brain coral",
  "Pseudodiploria strigosa": "symmetrical brain coral",
  "Pseudodiploria clivosa": "knobby brain coral",
  "Diploria labyrinthiformis": "grooved brain coral",
  "Dendrogyra cylindrus": "pillar coral",
  "Meandrina meandrites": "maze coral",
  "Siderastrea siderea": "massive starlet coral",
  "Dichocoenia stokesii": "elliptical star coral",
  "Eusmilia fastigiata": "smooth flower coral",
  "Stephanocoenia intersepta": "blushing star coral",
  "Porites astreoides": "mustard hill coral",
  "Solenastrea bournoni": "smooth star coral",
  "Agaricia agaricites": "lettuce coral",
  "Mycetophyllia aliciae": "knobby cactus coral"
};
export const commonCoralName = species => COMMON_NAMES[species] || species;
