// Still map pictures to print behind the plan sheet's route sketch. Each one is drawn on a canvas and
// handed back as a single JPEG, so it prints without tile seams and the PDF stays small.
import { arcgisImageUrl, HABITAT_COLORS, SERVICES } from "./gis.js";

const TILE_PX = 256;
const TIMEOUT_MS = 25000;
const PARENT_LEVELS = 5; // how far to zoom out where the sharpest imagery is missing
const EMPTY_WATER = "#dbe7ef";

// Layers draw in order. Without its `main` layer a picture would be misleading, so that one has to load.
const satellite = { tiles: SERVICES.satelliteTiles, maxZoom: 19 };
const PICTURES = {
  satellite: { layers: [{ ...satellite, main: true }], credit: "Imagery © Esri, Maxar, Earthstar Geographics" },
  // The same three sources as the Bathymetry basemap; js/map/map.js says what each one adds.
  bathymetry: {
    layers: [
      { service: SERVICES.demShade, main: true },
      { tiles: SERVICES.blueTopoTiles, maxZoom: 16, opacity: 0.8, blend: "multiply" },
      { service: SERVICES.surveyShade, params: { format: "png32" } }
    ],
    credit: "Bathymetry: NOAA NCEI, BlueTopo and NOS surveys"
  },
  reef: {
    layers: [
      satellite,
      { service: SERVICES.reefMap, params: { layers: `show:${SERVICES.reefHabitatLayer}` }, opacity: 0.75, main: true }
    ],
    credit: "Reef habitat: FWC Unified Florida Reef Tract Map. Imagery © Esri, Maxar, Earthstar Geographics",
    key: habitatKey
  }
};

/**
 * Draws a map of { north, south, east, west }. Resolves to { url, credit, key }, where key lists the
 * [label, color] pairs in view for maps that need one. Rejects when the map can't be loaded.
 */
export async function mapImage(id, bounds, { width, height }) {
  const { layers, credit, key } = PICTURES[id];
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = EMPTY_WATER;
  ctx.fillRect(0, 0, width, height);
  const pictures = await Promise.all(
    layers.map(layer =>
      loadLayer(layer, bounds, canvas).catch(err => {
        if (layer.main) throw err;
        console.warn("Map layer failed", err);
        return [];
      })
    )
  );
  pictures.forEach((pieces, i) => {
    ctx.globalAlpha = layers[i].opacity ?? 1;
    ctx.globalCompositeOperation = layers[i].blend || "source-over";
    for (const { image, from, to } of pieces) ctx.drawImage(image, ...from, ...to);
  });
  return {
    url: canvas.toDataURL("image/jpeg", 0.9),
    credit,
    key: key?.(pictures[layers.findIndex(layer => layer.main)])
  };
}

/** The bottom types whose colors show up in the reef map's own picture. */
function habitatKey([{ image }]) {
  const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, image.width, image.height);
  const seen = new Set();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 255) seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  }
  return Object.entries(HABITAT_COLORS).filter(([, color]) => seen.has(parseInt(color.slice(1), 16)));
}

/** The pieces that cover the canvas, as { image, from: [x, y, w, h], to: [x, y, w, h] }. */
async function loadLayer({ service, tiles, maxZoom, params }, bounds, { width, height }) {
  if (service) {
    const image = await loadImage(arcgisImageUrl(service, mercatorBox(bounds), [width, height], params));
    return [{ image, from: [0, 0, image.width, image.height], to: [0, 0, width, height] }];
  }
  const loaded = await Promise.all(
    tilesCovering(bounds, { width, height, maxZoom }).map(async ({ z, x, y, to }) => {
      const piece = await loadTile(tiles, z, x, y);
      return piece && { ...piece, to };
    })
  );
  const pieces = loaded.filter(Boolean);
  if (!pieces.length) throw new Error("No map tiles loaded");
  return pieces;
}

/** One tile, or the matching part of a coarser one where that zoom has no picture. */
async function loadTile(template, z, x, y) {
  for (let up = 0; up <= Math.min(PARENT_LEVELS, z); up++) {
    const parts = 2 ** up;
    const url = template
      .replace("{z}", z - up)
      .replace("{x}", Math.floor(x / parts))
      .replace("{y}", Math.floor(y / parts));
    const image = await loadImage(url).catch(() => null);
    if (!image) continue;
    const size = TILE_PX / parts;
    return { image, from: [(x % parts) * size, (y % parts) * size, size, size] };
  }
  return null;
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timer = setTimeout(() => fail("timed out"), TIMEOUT_MS);
    const fail = why => {
      clearTimeout(timer);
      image.onload = image.onerror = null;
      reject(new Error(`Map image ${why}: ${url}`));
    };
    image.crossOrigin = "anonymous"; // without this the canvas can't be saved
    image.onload = () => {
      clearTimeout(timer);
      resolve(image);
    };
    image.onerror = () => fail("failed");
    image.src = url;
  });
}

// ---------- Web Mercator ----------
const HALF_WORLD_M = 20037508.342789244;

/** A [lat, lon] as fractions of the world map, from its top left corner. */
function worldFraction(lat, lon) {
  const sin = Math.sin((lat * Math.PI) / 180);
  return [lon / 360 + 0.5, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
}

/** [west, south, east, north] in Web Mercator meters. */
function mercatorBox({ north, south, east, west }) {
  const [left, top] = worldFraction(north, west);
  const [right, bottom] = worldFraction(south, east);
  const meters = fraction => (2 * fraction - 1) * HALF_WORLD_M;
  return [meters(left), -meters(bottom), meters(right), -meters(top)];
}

/** Map tiles over the bounds at about one tile pixel per canvas pixel, with where each goes: to [x, y, w, h]. */
export function tilesCovering({ north, south, east, west }, { width, height, maxZoom }) {
  const [left, top] = worldFraction(north, west);
  const [right, bottom] = worldFraction(south, east);
  const z = Math.max(0, Math.min(maxZoom, Math.round(Math.log2(width / (right - left) / TILE_PX))));
  const count = 2 ** z;
  // Whole-pixel edges keep neighbors from leaving a hairline between them.
  const toX = column => Math.round(((column / count - left) / (right - left)) * width);
  const toY = row => Math.round(((row / count - top) / (bottom - top)) * height);
  const tiles = [];
  for (let y = Math.floor(top * count); y < bottom * count; y++) {
    for (let x = Math.floor(left * count); x < right * count; x++) {
      tiles.push({ z, x, y, to: [toX(x), toY(y), toX(x + 1) - toX(x), toY(y + 1) - toY(y)] });
    }
  }
  return tiles;
}
