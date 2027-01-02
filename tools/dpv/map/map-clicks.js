// What a tap on open water or land does: draw a stop, measure, or show depth, bottom type and
// coordinates. Coordinates typed in the search box get the same popup, on a pin.
import { html, nothing, render } from "../../../shared/lib/dom.js";
import { canParkAt } from "../services/parking.js";
import { depthAt, habitatAt } from "../services/gis.js";
import { isBoatDrop } from "../trip.js";
import { addStop, drawStop, setStart } from "../trip-actions.js";
import { coordinatesLine } from "../ui/coordinates.js";
import { isDrawing } from "../ui/toolbar.js";
import { addParkingSpot } from "../ui/parking-panel.js";
import { openPlaceDialog } from "../ui/place-dialog.js";
import { L, map, openMarker } from "./map.js";
import { measure } from "./measure.js";
import { showPlace } from "./place-markers.js";

const PIN_COLOR = "#7c3aed";

export function initMapClicks() {
  map.on("click", ({ latlng }) => {
    const p = [latlng.lat, latlng.lng];
    if (measure.active) measure.pickPoint(latlng);
    else if (isDrawing()) drawStop(p);
    else describePoint(p);
  });
}

function describePoint(p) {
  const el = pointElement();
  const popup = L.popup().setLatLng(p).setContent(el).openOn(map);
  fillPointInfo(p, el, popup);
}

let pin = null; // marks the coordinates last searched for
export function clearPin() {
  pin?.remove();
  pin = null;
}

/** Flies to searched coordinates, pins them and opens the same popup as a tap there. */
export function pinPoint(p) {
  clearPin();
  const el = pointElement();
  pin = L.circleMarker(p, { radius: 7, color: "#fff", weight: 2, fillColor: PIN_COLOR, fillOpacity: 1 })
    .bindPopup(el)
    .addTo(map);
  openMarker(pin);
  fillPointInfo(p, el, pin.getPopup());
}

function pointElement() {
  const el = document.createElement("div");
  el.className = "small";
  return el;
}

async function fillPointInfo(p, el, popup) {
  render(html`Looking up depth and reef type…${coordinatesLine(p)}`, el);
  popup.update();

  // Only offer "Park here" next to a road, lot or park (never in the water).
  const parking = isBoatDrop() ? Promise.resolve(false) : canParkAt(...p);
  const [depth, habitat] = await Promise.all([depthAt(...p), habitatAt(...p).catch(() => null)]);
  render(pointInfo({ p, depth, habitat, canPark: isBoatDrop() ? false : null }), el);
  popup.update();
  render(pointInfo({ p, depth, habitat, canPark: await parking }), el);
  popup.update();
}

/** Names this point and saves it for every member. The pin stays until it's saved. */
function saveLocation([lat, lon], depth, habitat) {
  map.closePopup();
  const isReef = /reef|ridge|coral/i.test(habitat?.type);
  const known = { lat, lon, kind: isReef ? "reef" : "", depthFt: depth && Math.round(depth) };
  openPlaceDialog(known, place => {
    clearPin();
    showPlace(place);
  });
}

/** canPark: null while it's being checked. */
function pointInfo({ p, depth, habitat, canPark }) {
  const closeThen = action => () => {
    map.closePopup();
    clearPin();
    action();
  };
  return html`
    ${
      depth == null
        ? html`<strong>Depth unavailable</strong>`
        : html`<strong>About ${Math.round(depth)} ft deep</strong><br><span class="muted">From NOAA chart soundings nearby</span>`
    }<br>
    ${habitat ? bottomInfo(habitat) : html`<span class="muted">No reef map data here</span>`}
    ${coordinatesLine(p)}
    <div class="pop-actions">
      <button class="btn small" @click=${closeThen(() => addStop(p, habitat?.type))}>➕ Add to route</button>
      <button class="btn small ghost" @click=${closeThen(() => setStart(p, isBoatDrop() ? "Boat drop" : "Custom entry"))}>Start here</button>
      <button class="btn small ghost" @click=${() => saveLocation(p, depth, habitat)}>Save location</button>
      ${
        canPark === false
          ? nothing
          : html`<button class="btn small ghost" ?disabled=${!canPark} @click=${closeThen(() => addParkingSpot(p))}>${canPark ? "Park here" : "Checking for parking…"}</button>`
      }
    </div>`;
}

const bottomInfo = ({ type, detail, zone }) =>
  html`${type}${detail && detail !== type ? ` (${detail})` : ""}${zone ? html`<br><span class="muted">${zone}</span>` : nothing}`;
