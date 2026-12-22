// What a tap on open water or land does: draw a stop, measure, or show depth and bottom type.
import { html, nothing, render } from "../lib/dom.js";
import { canParkAt } from "../services/parking.js";
import { depthAt, habitatAt } from "../services/gis.js";
import { isBoatDrop } from "../trip.js";
import { addStop, drawStop, setStart } from "../trip-actions.js";
import { isDrawing } from "../ui/toolbar.js";
import { addParkingSpot } from "../ui/parking-panel.js";
import { L, map } from "./map.js";
import { measure } from "./measure.js";

export function initMapClicks() {
  map.on("click", ({ latlng }) => {
    const p = [latlng.lat, latlng.lng];
    if (measure.active) measure.pickPoint(latlng);
    else if (isDrawing()) drawStop(p);
    else describePoint(p);
  });
}

async function describePoint(p) {
  const el = document.createElement("div");
  el.className = "small";
  render("Looking up depth and reef type…", el);
  const popup = L.popup().setLatLng(p).setContent(el).openOn(map);

  // Only offer "Park here" next to a road, lot or park (never in the water).
  const parking = isBoatDrop() ? Promise.resolve(false) : canParkAt(...p);
  const [depth, habitat] = await Promise.all([depthAt(...p), habitatAt(...p).catch(() => null)]);
  render(pointInfo({ p, depth, habitat, canPark: isBoatDrop() ? false : null }), el);
  popup.update();
  render(pointInfo({ p, depth, habitat, canPark: await parking }), el);
}

/** canPark: null while it's being checked. */
function pointInfo({ p, depth, habitat, canPark }) {
  const closeThen = action => () => {
    map.closePopup();
    action();
  };
  return html`
    ${
      depth == null
        ? html`<strong>Depth unavailable</strong>`
        : html`<strong>About ${Math.round(depth)} ft deep</strong><br><span class="muted">From NOAA chart soundings nearby</span>`
    }<br>
    ${habitat ? bottomInfo(habitat) : html`<span class="muted">No reef map data here</span>`}
    <div class="pop-actions">
      <button class="btn small" @click=${closeThen(() => addStop(p, habitat?.type))}>➕ Add to route</button>
      <button class="btn small ghost" @click=${closeThen(() => setStart(p, isBoatDrop() ? "Boat drop" : "Custom entry"))}>Start here</button>
      ${
        canPark === false
          ? nothing
          : html`<button class="btn small ghost" ?disabled=${!canPark} @click=${closeThen(() => addParkingSpot(p))}>${canPark ? "Park here" : "Checking for parking…"}</button>`
      }
    </div>`;
}

const bottomInfo = ({ type, detail, zone }) =>
  html`${type}${detail && detail !== type ? ` (${detail})` : ""}${zone ? html`<br><span class="muted">${zone}</span>` : nothing}`;
