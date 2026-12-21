// Explore mode: NOAA shaded-relief bathymetry plus a two-point measuring tool (distance and
// bearing), for scouting before building a route. It never changes the route itself.
import { makeBathyLayer, depthAt, depthProfile } from "./layers.js";
import { distanceFt, bearingTrue } from "./geo.js";
import { compassWord, DEFAULT_VARIATION_W } from "./route.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hdg = v => String(Math.round(v) % 360).padStart(3, "0") + "°";
const LABEL_ZOOM = 15, MAX_LABELS = 120;

const pinIcon = cls => L.divIcon({ className: "", html: `<div class="m-pin ${cls}"><i></i></div>`, iconSize: [22, 34], iconAnchor: [11, 34] });

/**
 * opts.map         Leaflet map
 * opts.panel       element for the readout card
 * opts.button      the toolbar button that toggles the mode
 * opts.places()    [{ name, lat, lon }] for labels and snapping (wrecks, reefs)
 * opts.speedFtMin() current scoot speed
 * opts.hide        layers to take off the map while exploring (restored after)
 */
export function createExplorer(opts) {
  const { map, panel, button } = opts;
  const bathy = makeBathyLayer();
  const labels = L.layerGroup();
  const ex = { active: false, a: null, b: null, nameA: null, nameB: null, pins: [], line: null, callout: null, hidden: [], seq: 0, hooked: new Set() };

  function toggle(on = !ex.active) {
    ex.active = on;
    button.classList.toggle("active", on);
    button.textContent = on ? "Done measuring" : "Measure";
    map.getContainer().classList.toggle("exploring", on);
    if (on) {
      ex.hidden = (opts.hide || []).filter(l => map.hasLayer(l));
      ex.hidden.forEach(l => map.removeLayer(l));
      bathy.addTo(map);
      labels.addTo(map);
      map.closePopup();
      map.on("moveend zoomend", drawLabels);
      map.on("popupopen", snapFromPopup);
      map.eachLayer(hookLayer);
      map.on("layeradd", onLayerAdd);
      document.addEventListener("keydown", onKey);
      drawLabels();
      render();
    } else {
      clear();
      map.removeLayer(bathy);
      map.removeLayer(labels);
      ex.hidden.forEach(l => l.addTo(map));
      map.off("moveend zoomend", drawLabels);
      map.off("popupopen", snapFromPopup);
      map.off("layeradd", onLayerAdd);
      ex.hooked.forEach(unhookLayer);
      ex.hooked.clear();
      document.removeEventListener("keydown", onKey);
      panel.classList.add("hidden");
    }
  }

  function onKey(e) {
    if (e.key === "Escape" && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) toggle(false);
  }

  // Map tap: first tap is point A, second is B, a third starts a new measurement.
  function click(e) { pick([e.latlng.lat, e.latlng.lng], nearestPlaceName(e.latlng)); }

  // Tapping a wreck, reef or other marker snaps the point to it instead of opening its popup.
  // Point markers with popups get their click swapped while exploring and restored after.
  function hookLayer(l) {
    if (ex.hooked.has(l) || !l.getPopup?.() || !l.getLatLng) return;
    l.off("click", l._openPopup, l);
    l._exploreClick = e => {
      L.DomEvent.stop(e);
      const ll = l.getLatLng();
      pick([ll.lat, ll.lng], nearestPlaceName(ll, 15) || "Marker");
    };
    l.on("click", l._exploreClick);
    ex.hooked.add(l);
  }
  function unhookLayer(l) {
    l.off("click", l._exploreClick);
    delete l._exploreClick;
    if (l.getPopup?.()) l.on("click", l._openPopup, l);
  }
  function onLayerAdd(e) { hookLayer(e.layer); }

  // Fallback for anything that still opens a popup.
  function snapFromPopup(e) {
    const src = e.popup._source;
    if (!src || !src.getLatLng) return;
    const ll = src.getLatLng();
    setTimeout(() => map.closePopup(e.popup), 0);
    pick([ll.lat, ll.lng], nearestPlaceName(ll, 15) || "Marker");
  }

  function nearestPlaceName(ll, maxPx = 12) {
    const pt = map.latLngToContainerPoint(ll);
    let best = null, bestD = maxPx;
    for (const p of opts.places()) {
      const d = pt.distanceTo(map.latLngToContainerPoint([p.lat, p.lon]));
      if (d <= bestD) { best = p; bestD = d; }
    }
    return best?.name || null;
  }

  function pick(p, name) {
    if (!ex.a || ex.b) { ex.a = p; ex.nameA = name; ex.b = null; ex.nameB = null; }
    else { ex.b = p; ex.nameB = name; }
    draw();
  }

  function clear() {
    ex.a = ex.b = ex.nameA = ex.nameB = null;
    draw();
  }

  function swap() {
    [ex.a, ex.b, ex.nameA, ex.nameB] = [ex.b, ex.a, ex.nameB, ex.nameA];
    draw();
  }

  function draw() {
    ex.pins.forEach(m => map.removeLayer(m));
    ex.pins = [];
    if (ex.line) { map.removeLayer(ex.line); ex.line = null; }
    [[ex.a, "a", "nameA"], [ex.b, "b", "nameB"]].forEach(([p, cls, key]) => {
      if (!p) return;
      const m = L.marker(p, { icon: pinIcon(cls), draggable: true, autoPan: true, zIndexOffset: 1000 }).addTo(map);
      m.on("drag", () => { const ll = m.getLatLng(); ex[cls] = [ll.lat, ll.lng]; updateLine(); });
      m.on("dragend", () => { ex[key] = nearestPlaceName(m.getLatLng()); render(); });
      ex.pins.push(m);
    });
    if (ex.a && ex.b) {
      ex.line = L.polyline([ex.a, ex.b], { color: "#0f172a", weight: 2.5, interactive: false }).addTo(map);
      ex.line.bindTooltip("", { permanent: true, direction: "top", className: "measure-callout", offset: [0, -36] });
    }
    updateLine();
    render();
  }

  // Cheap update while dragging: just the line and the callout.
  function updateLine() {
    if (!ex.line) return;
    ex.line.setLatLngs([ex.a, ex.b]);
    const d = distanceFt(ex.a, ex.b), mag = (bearingTrue(ex.a, ex.b) + DEFAULT_VARIATION_W) % 360;
    ex.line.setTooltipContent(`<span><b>${Math.round(d).toLocaleString()}<em>ft</em></b><small>Distance</small></span><span><b>${hdg(mag)}</b><small>Bearing</small></span>`);
    // Keep the callout at B, like a chart plotter.
    ex.line.openTooltip(ex.b);
  }

  // The readout card: distance, headings both ways, depths, scoot time and a depth profile.
  async function render() {
    if (!ex.active) return;
    panel.classList.remove("hidden");
    if (!ex.a || !ex.b) {
      panel.innerHTML = `<div class="mp-head"><strong>Measure</strong><span class="muted small">${ex.a ? "Tap a second point." : "Tap two points on the map, or tap wrecks to snap to them."}</span></div>`;
      return;
    }
    const seq = ++ex.seq;
    const a = ex.a, b = ex.b;
    const d = distanceFt(a, b), tru = bearingTrue(a, b);
    const mag = (tru + DEFAULT_VARIATION_W) % 360, back = (mag + 180) % 360;
    const speed = opts.speedFtMin() || 100;
    panel.innerHTML = `
      <div class="mp-head">
        <strong>${esc(ex.nameA || "A")} → ${esc(ex.nameB || "B")}</strong>
        <span class="mp-actions"><button class="tool" data-swap title="Swap A and B">Swap</button><button class="tool" data-clear>Clear</button></span>
      </div>
      <div class="mp-grid">
        <div><div class="kpi-label">Distance</div><div class="big">${Math.round(d).toLocaleString()} ft</div><div class="kpi-sub">${Math.round(d / 3).toLocaleString()} yd · ${(d / 6076.12).toFixed(2)} nm</div></div>
        <div><div class="kpi-label">Bearing A → B</div><div class="big">${hdg(mag)}</div><div class="kpi-sub">mag ${compassWord(mag)} · ${hdg(tru)} true</div></div>
        <div><div class="kpi-label">Back B → A</div><div class="big">${hdg(back)}</div><div class="kpi-sub">mag ${compassWord(back)}</div></div>
        <div><div class="kpi-label">Scoot time</div><div class="big">${(d / speed).toFixed(1)} min</div><div class="kpi-sub">at ${speed} ft/min, no current</div></div>
      </div>
      <div class="mp-profile"><span class="muted small">Loading depth profile…</span></div>`;
    panel.querySelector("[data-swap]").onclick = swap;
    panel.querySelector("[data-clear]").onclick = clear;

    const [prof, dA, dB] = await Promise.all([
      depthProfile(a, b).catch(() => []), depthAt(...a).catch(() => null), depthAt(...b).catch(() => null)
    ]);
    if (seq !== ex.seq) return;
    const box = panel.querySelector(".mp-profile");
    if (box) box.innerHTML = profileSvg(prof, d, dA, dB);
  }

  function drawLabels() {
    labels.clearLayers();
    if (!ex.active || map.getZoom() < LABEL_ZOOM) return;
    const bounds = map.getBounds().pad(0.1);
    let n = 0;
    for (const p of opts.places()) {
      if (!bounds.contains([p.lat, p.lon])) continue;
      if (++n > MAX_LABELS) break;
      L.tooltip({ permanent: true, direction: "right", offset: [6, 0], className: "bathy-label", interactive: false })
        .setLatLng([p.lat, p.lon]).setContent(esc(p.name)).addTo(labels);
    }
  }

  return { toggle, click, get active() { return ex.active; }, refresh: render };
}

// Small SVG depth profile along the line, A on the left.
function profileSvg(prof, distFt, dA, dB) {
  const pts = prof.filter(p => p.depthFt != null);
  const ends = `A ${dA != null ? `≈${Math.round(dA)} ft` : "depth n/a"} · B ${dB != null ? `≈${Math.round(dB)} ft` : "depth n/a"}`;
  if (pts.length < 2) return `<div class="muted small">${ends}. Depth profile unavailable right now.</div>`;
  const W = 320, H = 70, pad = 4;
  const max = Math.max(...pts.map(p => p.depthFt)), min = Math.min(...pts.map(p => p.depthFt));
  const lo = Math.max(0, min - 5), hi = max + 5;
  const x = t => pad + t * (W - 2 * pad), y = v => pad + (v - lo) / (hi - lo) * (H - 2 * pad);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.depthFt).toFixed(1)}`).join("");
  const area = `${line}L${x(pts.at(-1).t).toFixed(1)},${H}L${x(pts[0].t).toFixed(1)},${H}Z`;
  const deepest = pts.reduce((m, p) => (p.depthFt > m.depthFt ? p : m));
  return `<div class="mp-prof-head"><span class="kpi-label">Depth profile</span><span class="muted small">${ends} · deepest ≈${Math.round(deepest.depthFt)} ft at ${Math.round(deepest.t * distFt)} ft from A</span></div>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="mp-svg" role="img" aria-label="Depth profile from A to B">
      <path d="${area}" class="mp-floor"/><path d="${line}" class="mp-line"/>
      <path d="M${x(deepest.t).toFixed(1)},${y(deepest.depthFt).toFixed(1)}h0" class="mp-dot"/>
    </svg>
    <div class="mp-axis small muted"><span>A · ${Math.round(min)} ft shallowest</span><span>NOAA NCEI DEM, approximate</span><span>B</span></div>`;
}
