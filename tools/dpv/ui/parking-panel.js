// "Getting there": parking near the entry, the walk to the water, and Street View.
import { GOOGLE_MAPS_EMBED_KEY } from "../../../shared/config.js";
import { $, html, nothing, render, show, textElement } from "../../../shared/lib/dom.js";
import { on } from "../../../shared/lib/events.js";
import { yards } from "../../../shared/lib/format.js";
import { distanceFt, latLon, pointKey } from "../../../shared/lib/geo.js";
import { fitPoints, L, layers, map } from "../map/map.js";
import {
  directionsUrl,
  findParking,
  parkingEmbedUrl,
  parkingSearchUrl,
  streetViewEmbedUrl,
  streetViewUrl
} from "../services/parking.js";
import { addSpot, deleteSpot, listSpots } from "../../../shared/services/store.js";
import { isBoatDrop, trip } from "../trip.js";
import { flash } from "./shell.js";

const CREW_RADIUS_FT = 2 * 5280;
const MAX_CREW_SPOTS = 4;

const el = $("#parking");
const streetView = $("#sv-panel");
let entryKey = ""; // the entry the list on screen is for
let lots = [];
let suggestedLot = null; // the lot behind a suggested entry, kept even if it's outside the search radius
let walkLine = null;
let timer;

const keyOf = lot => pointKey(latLon(lot));
const isSelected = lot => keyOf(lot) === trip.parking.selected;
const walkFt = lot => distanceFt(trip.points[0], latLon(lot));
export const feeNote = ({ fee }) => ({ yes: " · paid", no: " · free" })[fee] || "";

export function initParkingPanel() {
  render(html`<p class="muted">Pick a site to find parking.</p>`, el);
  on("route", update);
}

function update() {
  show($("#getting-there"), !isBoatDrop());
  if (isBoatDrop() || !trip.points.length) {
    entryKey = "";
    layers.parking.clearLayers();
    walkLine?.remove();
    return;
  }
  const key = pointKey(trip.points[0]);
  if (key === entryKey) return drawWalk();
  entryKey = key;
  clearTimeout(timer);
  timer = setTimeout(load, 400, key);
}

/** Loads the list again, after a spot was added or removed. */
function reload() {
  entryKey = "";
  update();
}

async function load(key) {
  const entry = trip.points[0];
  render(html`<p class="muted">Finding parking near your entry…</p>`, el);
  let publicLots;
  try {
    publicLots = await findParking(...entry);
  } catch {
    if (entryKey !== key) return;
    return render(
      html`<p class="msg">The OpenStreetMap parking service didn't answer. <button class="btn small ghost" @click=${reload}>Try again</button></p>`,
      el
    );
  }
  const crew = await listSpots(...entry).catch(() => []);
  if (entryKey !== key) return;

  if (suggestedLot && isSelected(suggestedLot) && !publicLots.some(isSelected)) publicLots.unshift(suggestedLot);
  suggestedLot = null;
  const known = [...crew.map(spot => ({ ...spot, crew: true })), ...trip.parking.custom]
    .filter(spot => walkFt(spot) < CREW_RADIUS_FT)
    .sort((a, b) => walkFt(a) - walkFt(b))
    .slice(0, MAX_CREW_SPOTS);
  lots = [...known, ...publicLots];
  if (!lots.some(isSelected)) trip.parking.selected = null;
  renderList();
}

/** Pre-selects a lot, for when its entry is about to be used. */
export function chooseLot(lot) {
  trip.parking.selected = keyOf(lot);
  suggestedLot = lot;
}

function selectLot(lot) {
  trip.parking.selected = keyOf(lot);
  renderList();
  fitPoints([latLon(lot), ...trip.points], 0.15);
}

// ---------- List ----------
function renderList() {
  layers.parking.clearLayers();
  for (const lot of lots) {
    const icon = L.divIcon({ className: isSelected(lot) ? "pk sel" : "pk", html: "P", iconSize: [22, 22] });
    L.marker(latLon(lot), { icon })
      .bindTooltip(textElement(`${lot.name} · ${yards(walkFt(lot))} yd to entry`))
      .on("click", () => selectLot(lot))
      .addTo(layers.parking);
  }
  render(
    html`
      ${
        lots.length
          ? html`<ul class="parking-list">${lots.map(row)}</ul>`
          : html`<p class="muted">No public parking mapped within half a mile of your entry.</p>`
      }
      <p class="muted small">Missing a spot, like metered street parking? Tap the map where you park and choose <strong>Park here</strong>. Your crew will see it too.</p>
      ${googleParking(trip.points[0].map(v => v.toFixed(5)))}`,
    el
  );
  drawWalk();
}

const row = lot => html`
  <li class=${isSelected(lot) ? "sel" : ""}>
    <div>
      <strong>${lot.name}</strong> ${sourceTag(lot)}<br>
      <span class="muted small">${yards(walkFt(lot))} yd walk to entry${feeNote(lot)}${lot.capacity ? ` · ${lot.capacity} spaces` : ""}</span>
    </div>
    <div class="actions">
      ${
        isSelected(lot)
          ? html`<a class="btn small" target="_blank" rel="noopener" href=${directionsUrl(lot)}>Directions ↗</a>`
          : html`<button class="btn small" @click=${() => selectLot(lot)}>Select</button>`
      }
      <button class="btn small ghost" @click=${() => openStreetView(lot)}>Street View</button>
      ${
        lot.crew && lot.mine
          ? html`<button class="icon-x" title="Remove this spot for everyone" aria-label="Remove spot" @click=${() => removeCrewSpot(lot)}>×</button>`
          : nothing
      }
    </div>
  </li>`;

function sourceTag(lot) {
  if (lot.crew) return html`<span class="pill best">crew</span>`;
  if (lot.custom) return html`<span class="pill">this plan</span>`;
  if (lot.source) return html`<span class="pill" title=${lot.source}>city data</span>`;
  return nothing;
}

/**
 * Google's parking data may only be shown on a Google map, so it gets its own small embedded map next
 * to our list. Without a key, a link opens it in Google Maps.
 */
function googleParking(entry) {
  if (!GOOGLE_MAPS_EMBED_KEY) {
    return html`<p class="small"><a target="_blank" rel="noopener" href=${parkingSearchUrl(entry)}>See parking near your entry on Google Maps ↗</a></p>`;
  }
  return html`
    <div class="sub-title">Parking on Google Maps <span class="muted">near your entry</span></div>
    <iframe class="sv gpark" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src=${parkingEmbedUrl(GOOGLE_MAPS_EMBED_KEY, entry)}></iframe>
    <p class="muted small">Found a spot there? Tap it on our map and choose <strong>Park here</strong> to add it for the crew.</p>`;
}

/** Dotted walking line from the chosen lot to the entry, labelled in yards. */
function drawWalk() {
  walkLine?.remove();
  const lot = lots.find(isSelected);
  if (!lot) return;
  walkLine = L.polyline([latLon(lot), trip.points[0]], { color: "#fff", weight: 3, dashArray: "1 8", lineCap: "round" })
    .addTo(map)
    .bindTooltip(`${yards(walkFt(lot))} yd walk`, { permanent: true, direction: "center", className: "walk-label" });
}

// ---------- Crew spots ----------
/**
 * Adds a spot OpenStreetMap doesn't have, e.g. metered street parking. It's shared with the whole crew;
 * if that fails, it's kept with this plan only.
 */
export async function addParkingSpot([lat, lon]) {
  const answer = prompt("Name this parking spot (the whole crew will see it)", "Metered street parking");
  if (answer === null) return;
  const spot = { lat, lon, name: answer.trim() || "Parking spot" };
  try {
    await addSpot(spot);
    flash(`Added ${spot.name} for the whole crew.`);
  } catch (err) {
    console.warn("Shared spot not saved", err);
    trip.parking.custom.push({ ...spot, custom: true });
    flash(`Added ${spot.name} to this plan (shared spots aren't set up yet).`);
  }
  trip.parking.selected = keyOf(spot);
  reload();
}

async function removeCrewSpot(lot) {
  if (!confirm(`Remove "${lot.name}" for everyone?`)) return;
  try {
    await deleteSpot(lot.id);
  } catch (err) {
    return flash(err.message);
  }
  if (isSelected(lot)) trip.parking.selected = null;
  reload();
}

// ---------- Street View ----------
/** Inside the page with a Google Maps Embed API key, otherwise in a new tab. */
function openStreetView(lot) {
  if (!GOOGLE_MAPS_EMBED_KEY) return window.open(streetViewUrl(lot), "_blank", "noopener");
  const close = () => {
    show(streetView, false);
    render(nothing, streetView);
  };
  render(
    html`
      <div class="sv-head"><strong>${lot.name}</strong><button class="x" aria-label="Close Street View" @click=${close}>×</button></div>
      <iframe class="sv" allowfullscreen referrerpolicy="no-referrer-when-downgrade" src=${streetViewEmbedUrl(GOOGLE_MAPS_EMBED_KEY, lot)}></iframe>`,
    streetView
  );
  show(streetView);
}
