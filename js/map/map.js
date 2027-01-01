// The Leaflet map: basemaps, overlays and the helpers that move the view.
import * as L from "../vendor/leaflet.js";
import { SERVICES } from "../services/gis.js";
import { coveredBySheet } from "../ui/bottom-sheet.js";

// The map opens on the whole region, Stuart and Jupiter down to Key Largo.
const SOUTH_FLORIDA = [
  [25.1, -80.55],
  [27.25, -79.85]
];
const CLOSE_ZOOM = 17;

export let map = null;
export const layers = { places: L.layerGroup(), corals: L.layerGroup(), parking: L.layerGroup() };

/** Tiles drawn on request by an ArcGIS MapServer or ImageServer. */
const ArcGISTiles = L.TileLayer.extend({
  initialize(service, params, options) {
    const isImage = service.endsWith("ImageServer");
    this._endpoint = `${service}/${isImage ? "exportImage" : "export"}`;
    this._params = { format: isImage ? "png" : "png32", ...params };
    L.TileLayer.prototype.initialize.call(this, "", options);
  },
  getTileUrl(coords) {
    const bounds = this._tileCoordsToBounds(coords);
    const { x: west, y: south } = L.CRS.EPSG3857.project(bounds.getSouthWest());
    const { x: east, y: north } = L.CRS.EPSG3857.project(bounds.getNorthEast());
    const query = new URLSearchParams({
      bbox: [west, south, east, north].join(),
      bboxSR: 3857,
      imageSR: 3857,
      size: "256,256",
      f: "image",
      transparent: "true",
      ...this._params
    });
    return `${this._endpoint}?${query}`;
  }
});

function basemaps() {
  return {
    Streets: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "&copy; OpenStreetMap contributors"
    }),
    Satellite: L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 19, attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics" }
    ),
    Bathymetry: bathymetry()
  };
}

/**
 * Shaded-relief seafloor, three NOAA sources stacked:
 *  1. NCEI's coastal elevation mosaic everywhere (gives the depth colors).
 *  2. BlueTopo relief blended in (CSS multiply), which brings out reef ledges where the NCEI model is
 *     smooth. Capped at z16: past that its 2-16 m grid only shows tile seams.
 *  3. NOS survey hillshades on top where they exist (the sharpest; show wrecks in detail).
 */
function bathymetry() {
  const attribution = "Bathymetry: NOAA NCEI DEM mosaic, NOAA BlueTopo and NOS hydrographic surveys";
  return L.layerGroup([
    new ArcGISTiles(SERVICES.demShade, {}, { maxZoom: 19, attribution }),
    L.tileLayer(SERVICES.blueTopoTiles, {
      maxZoom: 19,
      maxNativeZoom: 16,
      minZoom: 9,
      opacity: 0.8,
      className: "bluetopo-relief"
    }),
    new ArcGISTiles(SERVICES.surveyShade, { format: "png32" }, { maxZoom: 19, minZoom: 12 })
  ]);
}

const reefHabitat = () =>
  new ArcGISTiles(
    SERVICES.reefMap,
    { layers: `show:${SERVICES.reefHabitatLayer}` },
    { opacity: 0.55, maxZoom: 19, attribution: "Reef habitat: FWC/FWRI Unified Florida Reef Tract Map" }
  );

// The service draws contours in black; CSS turns them white.
const depthContours = () =>
  new ArcGISTiles(
    SERVICES.depthContours,
    { layers: `show:${SERVICES.depthContourLayer}` },
    { opacity: 0.85, maxZoom: 19, minZoom: 11, className: "contours", attribution: "Depth contours: NOAA ENC" }
  );

export function initMap() {
  // Popups open clear of the search bar and toolbar above them.
  L.Popup.mergeOptions({ autoPanPaddingTopLeft: [10, coveredBySheet() ? SEARCH_BAR_PX : 64] });
  const bases = basemaps();
  const habitat = reefHabitat();
  map = L.map("map", {
    layers: [bases.Satellite, habitat, ...Object.values(layers)],
    zoomControl: false,
    preferCanvas: true // one canvas for the 1,500 or so place markers instead of an element each
  }).setView([26.2, -80.1], 8);

  L.control.zoom({ position: "bottomright" }).addTo(map);
  L.control.scale({ imperial: true, metric: false }).addTo(map);
  const picker = L.control
    .layers(bases, {
      "Reef habitat (FWC Unified Reef Map)": habitat,
      "Depth contours (NOAA charts)": depthContours(),
      "Wrecks & artificial reefs": layers.places,
      Corals: layers.corals,
      "Parking (OpenStreetMap)": layers.parking
    })
    .addTo(map);
  if (matchMedia("(hover: none)").matches) {
    // On touch screens Leaflet's hover open and close both fire on the same tap, which shuts the menu
    // at once. There, tapping the button opens it and tapping the map closes it.
    const hover = { mouseenter: picker._expandSafely, mouseleave: picker.collapse };
    L.DomEvent.off(picker.getContainer(), hover, picker);
  }
}

// ---------- Moving the view ----------
const SEARCH_BAR_PX = 110; // height the search bar and toolbar take at the top of a phone

/** Padding that keeps a fitted area clear of the phone's bottom sheet and search bar. */
function phonePadding() {
  const covered = coveredBySheet();
  return covered && { paddingTopLeft: [10, SEARCH_BAR_PX], paddingBottomRight: [10, covered + 10] };
}

/** Shows all of South Florida, clear of the toolbar and legend. */
export function showRegion() {
  // A fractional zoom fits the region snugly; the first zoom after that snaps back to whole steps.
  map.options.zoomSnap = 0.25;
  const padding = phonePadding() || { paddingTopLeft: [10, 80], paddingBottomRight: [10, 50] };
  map.fitBounds(SOUTH_FLORIDA, { animate: false, ...padding });
  map.options.zoomSnap = 1;
}

export function fitPoints(points, margin = 0.2) {
  map.stop(); // cancel any pan still running
  map.fitBounds(L.latLngBounds(points).pad(margin), { maxZoom: CLOSE_ZOOM, ...phonePadding() });
}

/** Centers a point in the part of the map that the phone's sheet and search bar don't cover. */
export function centerOn(point, minZoom = 15) {
  map.setView(point, Math.max(map.getZoom(), minZoom), { animate: false });
  const covered = coveredBySheet();
  if (covered) map.panBy([0, Math.round((covered - SEARCH_BAR_PX) / 2)], { animate: false });
}

/** Flies to a marker and opens its popup, turning its layer back on if it was hidden. */
export function openMarker(marker) {
  const layer = Object.values(layers).find(group => group.hasLayer(marker));
  map.flyTo(marker.getLatLng(), Math.max(map.getZoom(), CLOSE_ZOOM), { duration: 0.8 });
  map.once("moveend", () => {
    layer?.addTo(map);
    marker.openPopup();
  });
}

/** Tells Leaflet its container changed size. */
export const refreshMapSize = () => map?.invalidateSize({ pan: false });

export { L };
