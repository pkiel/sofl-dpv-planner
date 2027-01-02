// Measure mode: distance, bearing and depth profile between two points, for scouting before building a
// route. It never changes the route or the map layers.
import { controls } from "../controls.js";
import { SITES } from "../core/sites.js";
import { toMagnetic } from "../core/route.js";
import { $, html, render, show } from "../../../shared/lib/dom.js";
import { compass, fmt, heading } from "../../../shared/lib/format.js";
import { bearingTrue, distanceFt, latLon } from "../../../shared/lib/geo.js";
import { places } from "../places.js";
import { depthAt, depthProfile } from "../services/gis.js";
import { L, map } from "./map.js";

const FT_PER_NAUTICAL_MILE = 6076.12;
const SNAP_PX = { tap: 12, marker: 15 };

const panel = $("#measure-panel");
const button = $("#btn-explore");

let active = false;
let points = []; // up to two of { at: [lat, lon], name }
let pins = [];
let line = null;
let lookup = 0; // id of the newest depth lookup, so late answers are ignored
const hooked = new Map(); // marker -> click handler used while measuring

export const measure = {
  get active() {
    return active;
  },
  toggle,
  /** First tap is point A, second is B, a third starts a new measurement. */
  pickPoint: latlng => pick(latlng, placeAt(latlng, SNAP_PX.tap))
};

function toggle(on = !active) {
  active = on;
  points = [];
  button.classList.toggle("active", on);
  button.textContent = on ? "Done measuring" : "Measure";
  map.getContainer().classList.toggle("exploring", on);
  show(panel, on);
  if (on) {
    map.closePopup();
    map.eachLayer(snapToMarker);
    map.on("layeradd", onLayerAdd);
    document.addEventListener("keydown", onKey);
  } else {
    map.off("layeradd", onLayerAdd);
    document.removeEventListener("keydown", onKey);
    for (const [marker, handler] of hooked) marker.off("click", handler).on("click", marker._openPopup, marker);
    hooked.clear();
  }
  draw();
}

function onKey(e) {
  if (e.key === "Escape" && !["INPUT", "SELECT", "TEXTAREA"].includes(e.target.tagName)) toggle(false);
}
const onLayerAdd = e => snapToMarker(e.layer);

/** While measuring, tapping a wreck, reef or coral picks it as a point instead of opening its popup. */
function snapToMarker(marker) {
  if (hooked.has(marker) || !marker.getLatLng || !marker.getPopup?.()) return;
  const handler = e => {
    L.DomEvent.stop(e);
    pick(marker.getLatLng(), placeAt(marker.getLatLng(), SNAP_PX.marker) || "Marker");
  };
  marker.off("click", marker._openPopup, marker).on("click", handler);
  hooked.set(marker, handler);
}

/** Name of the closest known place within a few pixels. */
function placeAt(latlng, maxPx) {
  const target = map.latLngToContainerPoint(latlng);
  let best = { px: maxPx };
  for (const place of [...places.reefs, ...SITES]) {
    const px = target.distanceTo(map.latLngToContainerPoint(latLon(place)));
    if (px <= best.px) best = { px, name: place.name };
  }
  return best.name;
}

function pick({ lat, lng }, name) {
  if (points.length === 2) points = [];
  points.push({ at: [lat, lng], name });
  draw();
}

function swap() {
  points.reverse();
  draw();
}
function clear() {
  points = [];
  draw();
}

// ---------- On the map ----------
function pinIcon(className) {
  const touch = matchMedia("(pointer: coarse)").matches;
  const [width, height] = touch ? [32, 44] : [22, 34];
  return L.divIcon({
    className: "",
    html: `<div class="m-pin ${touch ? "touch" : ""} ${className}"><i></i></div>`,
    iconSize: [width, height],
    iconAnchor: [width / 2, height]
  });
}

function draw() {
  for (const layer of [...pins, line]) layer?.remove();
  pins = points.map((point, i) => {
    const pin = L.marker(point.at, { icon: pinIcon("ab"[i]), draggable: true, autoPan: true, zIndexOffset: 1000 });
    pin.on("drag", () => {
      const { lat, lng } = pin.getLatLng();
      point.at = [lat, lng];
      updateLine();
    });
    pin.on("dragend", () => {
      point.name = placeAt(pin.getLatLng(), SNAP_PX.tap);
      renderPanel();
    });
    return pin.addTo(map);
  });
  line = null;
  if (points.length === 2) {
    line = L.polyline(
      points.map(p => p.at),
      { color: "#0f172a", weight: 2.5, interactive: false }
    )
      .bindTooltip("", { permanent: true, direction: "top", className: "measure-callout", offset: [0, -36] })
      .addTo(map);
    updateLine();
  }
  renderPanel();
}

/** Cheap update while dragging: just the line and its callout, which sits at B like on a chart plotter. */
function updateLine() {
  if (!line) return;
  const [a, b] = points.map(p => p.at);
  line.setLatLngs([a, b]);
  line.setTooltipContent(
    `<span><b>${feet(distanceFt(a, b))}<em>ft</em></b><small>Distance</small></span>` +
      `<span><b>${heading(toMagnetic(bearingTrue(a, b)))}</b><small>Bearing</small></span>`
  );
  line.openTooltip(b);
}

// ---------- The readout card ----------
const feet = ft => Math.round(ft).toLocaleString();
const stat = (label, value, note) => html`
  <div><div class="kpi-label">${label}</div><div class="big">${value}</div><div class="kpi-sub">${note}</div></div>`;

async function renderPanel() {
  if (!active) return;
  const id = ++lookup;
  if (points.length < 2) {
    const hint = points.length ? "Tap a second point." : "Tap two points on the map, or tap wrecks to snap to them.";
    render(html`<div class="mp-head"><strong>Measure</strong><span class="muted small">${hint}</span></div>`, panel);
    return;
  }
  const [a, b] = points.map(p => p.at);
  const names = points.map((p, i) => p.name || "AB"[i]);
  const distance = distanceFt(a, b);
  const card = profile => {
    const trueBearing = bearingTrue(a, b);
    const out = toMagnetic(trueBearing);
    const back = (out + 180) % 360;
    const speed = controls.speedFtMin;
    return html`
      <div class="mp-head">
        <strong>${names.join(" → ")}</strong>
        <span class="mp-actions">
          <button class="tool" title="Swap A and B" @click=${swap}>Swap</button>
          <button class="tool" @click=${clear}>Clear</button>
        </span>
      </div>
      <div class="mp-grid">
        ${stat("Distance", `${feet(distance)} ft`, `${feet(distance / 3)} yd · ${fmt(distance / FT_PER_NAUTICAL_MILE, 2)} nm`)}
        ${stat("Bearing A → B", heading(out), `mag ${compass(out, 8)} · ${heading(trueBearing)} true`)}
        ${stat("Back B → A", heading(back), `mag ${compass(back, 8)}`)}
        ${stat("Scoot time", `${fmt(distance / speed, 1)} min`, `at ${speed} ft/min, no current`)}
      </div>
      <div class="mp-profile">${profile}</div>`;
  };
  render(card(html`<span class="muted small">Loading depth profile…</span>`), panel);
  const [samples, ...endDepths] = await Promise.all([depthProfile(a, b).catch(() => []), depthAt(...a), depthAt(...b)]);
  if (id === lookup && active) render(card(depthChart(samples, distance, endDepths)), panel);
}

/** Small depth profile along the line, A on the left. samples: [{ t, depthFt }] */
function depthChart(samples, distance, endDepths) {
  const ends = endDepths.map((d, i) => `${"AB"[i]} ${d == null ? "depth n/a" : `≈${Math.round(d)} ft`}`).join(" · ");
  if (samples.length < 2) return html`<div class="muted small">${ends}. Depth profile unavailable right now.</div>`;

  const size = { width: 320, height: 70, pad: 4 };
  const depths = samples.map(s => s.depthFt);
  const [shallowest, deepest] = [Math.min(...depths), Math.max(...depths)];
  const [top, bottom] = [Math.max(0, shallowest - 5), deepest + 5];
  const x = t => (size.pad + t * (size.width - 2 * size.pad)).toFixed(1);
  const y = depth => (size.pad + ((depth - top) / (bottom - top)) * (size.height - 2 * size.pad)).toFixed(1);
  const floor = `M${samples.map(s => `${x(s.t)},${y(s.depthFt)}`).join("L")}`;
  const deepestAt = samples.find(s => s.depthFt === deepest).t;
  return html`
    <div class="mp-prof-head">
      <span class="kpi-label">Depth profile</span>
      <span class="muted small">${ends} · deepest ≈${Math.round(deepest)} ft at ${Math.round(deepestAt * distance)} ft from A</span>
    </div>
    <svg viewBox="0 0 ${size.width} ${size.height}" preserveAspectRatio="none" class="mp-svg" role="img" aria-label="Depth profile from A to B">
      <path d="${floor}L${x(samples.at(-1).t)},${size.height}L${x(samples[0].t)},${size.height}Z" class="mp-floor"/>
      <path d=${floor} class="mp-line"/>
      <path d="M${x(deepestAt)},${y(deepest)}h0" class="mp-dot"/>
    </svg>
    <div class="mp-axis small muted">
      <span>A · ${Math.round(shallowest)} ft shallowest</span><span>NOAA NCEI DEM, approximate</span><span>B</span>
    </div>`;
}
