// Pins and popups for beaches, wrecks, artificial reefs and corals.
import { KINDS } from "../core/place-kinds.js";
import { SITES } from "../core/sites.js";
import { html, nothing, render, textElement } from "../../../shared/lib/dom.js";
import { on } from "../../../shared/lib/events.js";
import { fmt, plural } from "../../../shared/lib/format.js";
import { latLon } from "../../../shared/lib/geo.js";
import { placeKind, places, removePlace } from "../places.js";
import { commonCoralName } from "../services/gis.js";
import { hasRoute, isStop } from "../trip.js";
import { addStop, selectSite } from "../trip-actions.js";
import { coordinatesLine } from "../ui/coordinates.js";
import { openPlaceDialog } from "../ui/place-dialog.js";
import { flash } from "../ui/shell.js";
import { L, layers, map } from "./map.js";

const COLORS = { wreck: "#6b7280", reef: "#dc2626", natural: "#d97706", coral: "#16a34a", beach: "#0e7490" };
const FADED = { nearby: 0.75, other: 0.4 };
const FILL_OPACITY = 0.95;
const MAX_DESCRIPTION = 280;

const markers = new Map(); // place or coral spot -> marker
export const markerFor = place => markers.get(place);

export function initPlaceMarkers() {
  for (const site of SITES) {
    L.circleMarker(latLon(site), { radius: 7, color: "#fff", weight: 2, fillColor: COLORS.beach, fillOpacity: 1 })
      .bindTooltip(site.name)
      .on("click", e => {
        L.DomEvent.stop(e);
        selectSite(site);
      })
      .addTo(map);
  }
  on("places", () => {
    dropRemovedPlaces();
    for (const place of places.reefs) {
      if (markers.has(place)) continue;
      const style = { radius: place.kind === "wreck" ? 6 : 4.5, fillColor: COLORS[KINDS[place.kind].color] };
      addMarker(place, layerFor(place), style, reefPopup);
    }
    for (const spot of places.coralSpots) {
      if (markers.has(spot)) continue;
      addMarker(spot, layers.corals, { radius: 4.5, fillColor: COLORS.coral }, coralPopup, {
        maxWidth: 320
      }).bindTooltip(textElement(spot.name), { direction: "top" });
    }
  });
}

const layerFor = place => (place.kind === "coral" ? layers.corals : layers.places);

/** Takes saved locations that were deleted or edited off the map. */
function dropRemovedPlaces() {
  const current = new Set(places.reefs);
  for (const [place, marker] of markers) {
    if (!place.saved || current.has(place)) continue;
    layerFor(place).removeLayer(marker);
    markers.delete(place);
  }
}

/** Opens a saved location's popup where the map is now, turning its layer back on if it was hidden. */
export function showPlace(place) {
  layerFor(place).addTo(map);
  markerFor(place).openPopup();
}

function addMarker(place, layer, style, popupBody, popupOptions) {
  const marker = L.circleMarker(latLon(place), { weight: 1.5, color: "#fff", fillOpacity: FILL_OPACITY, ...style })
    .bindPopup(() => popupContent(popupBody(place), place), popupOptions)
    .addTo(layer);
  markers.set(place, marker);
  return marker;
}

/**
 * Focus mode: with a route built, its stops and the places near it stand out and the rest fade back.
 * nearby: places close to the route.
 */
export function focusMarkers(nearby) {
  const near = new Set(nearby);
  for (const [place, marker] of markers) {
    const opacity = !hasRoute() || isStop(latLon(place)) ? 1 : near.has(place) ? FADED.nearby : FADED.other;
    if (marker.options.opacity !== opacity) marker.setStyle({ opacity, fillOpacity: opacity * FILL_OPACITY });
  }
  map.getContainer().classList.toggle("focus", hasRoute());
}

// ---------- Popups ----------
function popupContent(body, place) {
  const el = document.createElement("div");
  el.className = "small";
  const add = () => {
    map.closePopup();
    addStop(latLon(place), place.name);
  };
  render(
    html`${body}${coordinatesLine(latLon(place))}<div class="pop-actions"><button class="btn small" @click=${add}>➕ Add to route</button>${place.mine ? ownerButtons(place) : nothing}</div>`,
    el
  );
  return el;
}

function ownerButtons(place) {
  const edit = () => {
    map.closePopup();
    openPlaceDialog(place, showPlace);
  };
  const remove = async () => {
    if (!confirm(`Delete "${place.name}" for everyone?`)) return;
    try {
      await removePlace(place);
      flash(`Deleted ${place.name}.`);
    } catch (err) {
      flash(err.message);
    }
  };
  return html`
    <button class="btn small ghost" @click=${edit}>Edit</button>
    <button class="btn small ghost" @click=${remove}>Delete</button>`;
}

const title = (name, subtitle) => html`<div class="pop-title">${name}</div><div class="pop-sub">${subtitle}</div>`;

const reefPopup = place => html`
  ${title(place.name, `${[placeKind(place), place.material || place.type].filter(Boolean).join(" · ")}`)}
  ${place.depthFt ? `Depth ${fmt(place.depthFt)} ft` : "Depth: tap the map nearby for bathymetry"}${
    place.reliefFt ? `, relief ${fmt(place.reliefFt)} ft` : ""
  }<br>
  <span class="muted">${place.description.slice(0, MAX_DESCRIPTION)}${place.deployed ? ` · ${place.saved ? KINDS[place.kind].since.verb : "deployed"} ${place.deployed}` : ""}<br>
    Source: ${place.source || "FWC artificial reefs"}</span>
  ${place.details?.length ? moreDetails(place.details) : nothing}`;

const moreDetails = paragraphs => html`
  <details class="pop-group" @toggle=${keepPopupInView}>
    <summary>History and layout</summary>
    <div class="pop-scroll">${paragraphs.map(text => html`<p>${text}</p>`)}</div>
  </details>`;

const POPUP_MARGIN_PX = 12;
/** Popups grow upward when a section opens, so pan down if the title would end up under the toolbar. */
function keepPopupInView({ target }) {
  const popup = target.closest(".leaflet-popup").getBoundingClientRect();
  const hidden = document.querySelector(".map-tools").getBoundingClientRect().bottom + POPUP_MARGIN_PX - popup.top;
  if (hidden > 0) map.panBy([0, -hidden]);
}

const coralPopup = spot => html`
  ${title(spot.name, `Corals · ${plural(spot.count, "record")} here`)}
  ${spot.monitoring.length ? monitoringInfo(spot.monitoring) : nothing}
  ${spot.treatments.length ? treatmentInfo(spot.treatments) : nothing}
  ${spot.acropora.length ? acroporaInfo(spot.acropora) : nothing}`;

const unique = values => [...new Set(values)];

const monitoringInfo = sites => html`
  <div class="pop-group"><strong>Long-term monitoring</strong>
    <ul class="pop-list">${sites.map(
      s => html`<li>${s.name}${s.depthFt ? `, ${s.depthFt} ft` : ""}, surveyed since ${s.since} (SECREMP)</li>`
    )}</ul>
    <span class="muted">Avoid the permanent pins and transect markers.</span>
  </div>`;

function treatmentInfo(sites) {
  const species = unique(sites.flatMap(s => s.species))
    .slice(0, 4)
    .map(commonCoralName);
  return html`
    <div class="pop-group"><strong>Disease treatment</strong>
      <ul class="pop-list">${sites.map(
        s => html`<li>${s.site}: ${plural(s.treatments, "treatment")}, ${s.years} (${s.source})</li>`
      )}</ul>
      ${
        species.length
          ? html`<span class="muted">Large colonies such as ${species.join(", ")}. Look for numbered tags.</span>`
          : nothing
      }
    </div>`;
}

function acroporaInfo(sightings) {
  const species = unique(sightings.flatMap(s => s.species.split(", ")));
  const years = sightings.map(s => parseInt(s.year)).filter(Boolean);
  const [first, last] = [Math.min(...years), Math.max(...years)];
  const period = years.length ? `${first === last ? first : `${first}–${last}`} · ` : "";
  const sources = unique(sightings.map(s => s.source)).slice(0, 3);
  const notes = sightings
    .map(s => s.notes)
    .filter(Boolean)
    .slice(0, 2);
  return html`
    <div class="pop-group"><strong>${plural(sightings.length, "staghorn/elkhorn record")}</strong><br>
      ${species.join(", ")}<br>
      <span class="muted">${period}${sources.join("; ")}</span>
      ${notes.map(note => html`<br><em class="muted">"${note}"</em>`)}
      <br><span class="muted">Threatened species: look, don't touch.</span>
    </div>`;
}
