// Pins and popups for beaches, wrecks, artificial reefs and corals.
import { SITES } from "../core/sites.js";
import { html, nothing, render, textElement } from "../lib/dom.js";
import { on } from "../lib/events.js";
import { fmt, plural } from "../lib/format.js";
import { latLon } from "../lib/geo.js";
import { placeKind, places } from "../places.js";
import { commonCoralName } from "../services/gis.js";
import { hasRoute, isStop } from "../trip.js";
import { addStop, selectSite } from "../trip-actions.js";
import { coordinatesLine } from "../ui/coordinates.js";
import { L, layers, map } from "./map.js";

const COLORS = { wreck: "#6b7280", reef: "#dc2626", coral: "#16a34a", beach: "#0e7490" };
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
    for (const place of places.reefs) {
      if (markers.has(place)) continue;
      const style = place.wreck ? { radius: 6, fillColor: COLORS.wreck } : { radius: 4.5, fillColor: COLORS.reef };
      addMarker(place, layers.places, style, reefPopup);
    }
    for (const spot of places.coralSpots) {
      if (markers.has(spot)) continue;
      addMarker(spot, layers.corals, { radius: 4.5, fillColor: COLORS.coral }, coralPopup, {
        maxWidth: 320
      }).bindTooltip(textElement(spot.name), { direction: "top" });
    }
  });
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
    html`${body}${coordinatesLine(latLon(place))}<div class="pop-actions"><button class="btn small" @click=${add}>➕ Add to route</button></div>`,
    el
  );
  return el;
}

const title = (name, subtitle) => html`<div class="pop-title">${name}</div><div class="pop-sub">${subtitle}</div>`;

const reefPopup = place => html`
  ${title(place.name, `${placeKind(place)} · ${place.material || place.type}`)}
  ${place.depthFt ? `Depth ${fmt(place.depthFt)} ft` : "Depth: tap the map nearby for bathymetry"}${
    place.reliefFt ? `, relief ${fmt(place.reliefFt)} ft` : ""
  }<br>
  <span class="muted">${place.description.slice(0, MAX_DESCRIPTION)}${place.deployed ? ` · deployed ${place.deployed}` : ""}<br>
    Source: ${place.source || "FWC artificial reefs"}</span>`;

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
