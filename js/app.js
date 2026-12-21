import { SITES, customSite } from "./sites.js";
import { fetchTides, fetchWeather, fetchMarine, fetchAlerts, tideAt, compass, rateConditions } from "./data.js";
import { reserveAt, requirements, manualShape, gasPool, gaugeReading, DEFAULT_PLAN, TEXT_KEYS, CYLINDERS, cylinderById, FT_PER_MIN_PER_KNOT } from "./planner.js";
import * as store from "./store.js";
import { drawSeafloor, DIVER_SVG, playExit } from "./login-scene.js";
import { makeBaseLayers, makeReefLayer, makeContourLayer, loadArtificialReefs, loadCoralData, loadInterventionSites, commonCoralName, habitatAt, habitatsAlong, depthAt, distToSegmentFt } from "./layers.js";
import { buildLegs, compassWord, DEFAULT_VARIATION_W, optimizeOrder, detourOptions } from "./route.js";
import { distanceFt } from "./geo.js";
import { canParkAt, findParking, directionsUrl, streetViewUrl, streetViewEmbed } from "./parking.js";
import { INTERESTS, parseRequest, suggestDives } from "./suggest.js";
import { suggestEntries } from "./entry.js";
import { GOOGLE_MAPS_EMBED_KEY } from "./config.js";
import { loadWeek, diveWindows, windowSummary, dayLabel, hourLabel, DEFAULT_PREFS } from "./forecast.js";
import { sheetHTML } from "./plansheet.js";
import { wireProfile, setProfile, getProfile, DEFAULT_KEYS } from "./profile.js";
import { createExplorer } from "./explore.js";
import { initMobile, setSheet, mapPadding, centerOn } from "./mobile.js";

// Read the auth redirect type before Supabase consumes the URL hash.
let hashType = new URLSearchParams(location.hash.slice(1)).get("type");
const urlParams = new URLSearchParams(location.search);
const inviteParam = urlParams.get("invite");
const shareParam = new URLSearchParams(location.search).get("share");

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const show = (el, on = true) => el.classList.toggle("hidden", !on);
// The map opens on the whole region, Stuart and Jupiter down to Key Largo.
const SOFLA_BOUNDS = [[25.1, -80.55], [27.25, -79.85]];
const fmt = (v, d = 0) => (v == null || !isFinite(v) ? "–" : Number(v).toFixed(d));
const ftToYd = ft => ft / 3;

const state = { site: null, data: {}, map: null, marker: null, appStarted: false, lastPlan: null, openPlan: null, userName: "" };

// ---------------- Auth views ----------------
function authPane(name) {
  for (const p of ["signin", "signup", "forgot", "setpw", "redeem"]) show($(`#auth-${p}`), p === name);
  $("#auth-msg").textContent = "";
  $("#auth-msg").className = "msg";
}
function authMsg(text, ok = false) { $("#auth-msg").textContent = text; $("#auth-msg").className = ok ? "msg ok" : "msg"; }

let sceneDrawn = false;
function showAuth(pane) {
  document.body.classList.add("auth-mode");
  show($("#app-view"), false); show($("#user-box"), false);
  const scene = $("#auth-view");
  scene.classList.remove("launch", "fade-out");
  show(scene, true);
  if (!sceneDrawn) {
    sceneDrawn = true;
    $("#diver").innerHTML = DIVER_SVG;
    const canvas = $("#seafloor");
    drawSeafloor(canvas);
    let t; addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => drawSeafloor(canvas), 200); });
  }
  authPane(pane);
}
async function enterApp(user) {
  try {
    if (!(await store.isMember())) {
      showAuth("redeem");
      $("#redeem-email").textContent = user.email;
      if (inviteParam) $("#form-redeem [name=invite]").value = inviteParam;
      return;
    }
  } catch (err) { showAuth("signin"); return authMsg(err.message); }
  showApp(user);
}

async function showApp(user) {
  const scene = $("#auth-view");
  if (!scene.classList.contains("hidden")) await playExit(scene);
  document.body.classList.remove("auth-mode");
  show(scene, false); show($("#app-view"), true); show($("#user-box"), true);
  $("#user-email").textContent = user.user_metadata?.display_name || user.email;
  state.userName = user.demo ? "" : user.user_metadata?.display_name || user.user_metadata?.full_name || (user.email || "").split("@")[0];
  if (!state.appStarted) { state.appStarted = true; startApp(); }
}

function wireAuth() {
  $("#foot-forgot").onclick = e => { e.preventDefault(); authPane("forgot"); };
  $("#foot-invite").onclick = e => { e.preventDefault(); authPane("signup"); };
  $("#link-back").onclick = e => { e.preventDefault(); authPane("signin"); };
  $("#link-to-signin").onclick = e => { e.preventDefault(); authPane("signin"); };
  $("#btn-signout").onclick = async () => { await store.signOut(); if (store.demoMode) location.reload(); };

  $("#form-signin").onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await store.signIn(f.get("email"), f.get("password")); } catch (err) { authMsg(err.message); }
  };
  $("#form-signup").onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try {
      const res = await store.signUp(f.get("email"), f.get("password"), f.get("name"), f.get("invite").trim());
      if (!res.session) authMsg("Check your email to confirm your account, then sign in.", true);
    } catch (err) { authMsg(err.message); }
  };
  $("#form-forgot").onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await store.sendReset(f.get("email")); authMsg("If that email has an account, a reset link is on its way.", true); }
    catch (err) { authMsg(err.message); }
  };
  $("#form-setpw").onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try {
      await store.setPassword(f.get("password"));
      hashType = null;
      history.replaceState(null, "", location.pathname);
      enterApp(await store.currentUser());
    } catch (err) { authMsg(err.message); }
  };
  $$("[data-google]").forEach(b => b.onclick = async () => {
    const code = $("#form-signup [name=invite]").value.trim() || inviteParam || "";
    try { await store.signInWithGoogle(code); } catch (err) { authMsg(err.message); }
  });
  $("#link-redeem-signout").onclick = async e => { e.preventDefault(); await store.signOut(); };
  $("#form-redeem").onsubmit = async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try {
      await store.redeemInvite(f.get("invite"));
      history.replaceState(null, "", location.pathname);
      showApp(await store.currentUser());
    } catch (err) { authMsg(err.message); }
  };
  if (inviteParam) $("#form-signup [name=invite]").value = inviteParam;
}

// ---------------- App ----------------
function localDateStr(d = new Date()) {
  const z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

const route = { points: [], names: {}, markers: [], line: null, drawing: false, legsInfo: null, details: {}, things: [], start: "beach", manual: false, focusKey: "" };
const pkey = p => p.map(v => v.toFixed(5)).join(",");
const wpName = p => route.names[pkey(p)];
let reefsLayer, wreckLayer, parkingLayer, coralLayer, explorer;
const COLORS = { wreck: "#6b7280", reef: "#dc2626", coral: "#16a34a", site: "#0e7490" };
const isWreck = r => r.noaa || /vessel/i.test(r.type);

function startApp() {
  const sel = $("#site-select");
  sel.innerHTML = `<option value="" disabled selected>Choose an entry…</option>` + SITES.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("") + `<option value="custom" disabled>Custom spot (from map)</option>`;
  sel.onchange = () => selectSite(SITES.find(s => s.id === sel.value));

  const today = new Date();
  const max = new Date(); max.setDate(today.getDate() + 7);
  Object.assign($("#dive-date"), { value: localDateStr(today), min: localDateStr(today), max: localDateStr(max) });

  $$(".tab[data-tab]").forEach(b => b.onclick = () => switchTab(b.dataset.tab));

  // Map and layers
  const bases = makeBaseLayers();
  state.map = L.map("map", { layers: [bases.Satellite], zoomControl: false }).setView([26.2, -80.1], 8);
  L.control.zoom({ position: "bottomright" }).addTo(state.map);
  reefsLayer = makeReefLayer().addTo(state.map);
  const contours = makeContourLayer();
  wreckLayer = L.layerGroup().addTo(state.map);
  parkingLayer = L.layerGroup().addTo(state.map);
  coralLayer = L.layerGroup().addTo(state.map);
  const layersCtl = L.control.layers(bases, {
    "Reef habitat (FWC Unified Reef Map)": reefsLayer,
    "Depth contours (NOAA charts)": contours,
    "Wrecks & artificial reefs": wreckLayer,
    "Corals": coralLayer,
    "Parking (OpenStreetMap)": parkingLayer
  }, { collapsed: true, position: "topright" }).addTo(state.map);
  // On touch screens Leaflet's hover open/close fires on the same tap and shuts the menu at once.
  // There, tapping the button opens it and tapping the map closes it.
  if (matchMedia("(hover: none)").matches) {
    L.DomEvent.off(layersCtl.getContainer(), { mouseenter: layersCtl._expandSafely, mouseleave: layersCtl.collapse }, layersCtl);
  }
  L.control.scale({ imperial: true, metric: false }).addTo(state.map);

  SITES.forEach(s => L.circleMarker([s.lat, s.lon], { radius: 7, color: "#fff", weight: 2, fillColor: COLORS.site, fillOpacity: 1 })
    .addTo(state.map).bindTooltip(s.name).on("click", e => { L.DomEvent.stop(e); sel.value = s.id; selectSite(s); }));
  state.map.on("click", onMapClick);
  explorer = createExplorer({
    map: state.map, panel: $("#measure-panel"), button: $("#btn-explore"),
    places: () => (state.reefs || []).concat(SITES),
    speedFtMin: () => Number($("#route-speed").value) || 100
  });
  $("#btn-explore").onclick = () => {
    if (route.drawing) setDrawing(false);
    explorer.toggle();
    if (explorer.active) setSheet("peek"); // on phones, get the panel out of the way of the map
  };
  initMobile({ panel: $("#panel"), handle: $("#sheet-handle"), zone: $("#app-view"), map: state.map });
  // Open on the whole region. A fractional zoom fits it snugly; the first zoom after that snaps back to whole steps.
  state.map.options.zoomSnap = 0.25;
  const pad = mapPadding(); // phones: keep it clear of the bottom sheet; desktop: of the toolbar and legend
  state.map.fitBounds(SOFLA_BOUNDS, { animate: false, ...(pad.paddingTopLeft ? pad : { paddingTopLeft: [10, 80], paddingBottomRight: [10, 50] }) });
  state.map.options.zoomSnap = 1;
  loadWrecks();
  loadCoral();

  // Route toolbar
  $("#btn-draw").onclick = () => setDrawing(!route.drawing);
  $("#btn-undo").onclick = () => { if (route.points.length > 1) { route.points.pop(); redrawRoute(); } };
  $("#btn-clear").onclick = () => { route.points = route.points.slice(0, 1); route.manual = false; redrawRoute(); };
  $("#btn-optimize").onclick = () => { route.manual = false; optimizeRoute(); redrawRoute(); fitRoute(); };
  $$("[data-start]").forEach(b => b.onclick = () => setStartMode(b.dataset.start));
  $("#btn-locate").onclick = useMyLocation;
  $("#return-mode").onchange = redrawRoute;
  $("#route-speed").oninput = renderRoute;

  $("#btn-refresh").onclick = loadConditions;
  $("#dive-time").onchange = () => { renderConditions(); renderRoute(); };
  $("#dive-date").onchange = () => { loadConditions(); renderWeek(); };
  wireAlerts();

  // Gas & battery planner
  const form = $("#plan-form");
  fillCylinders();
  setPlanInputs(DEFAULT_PLAN);
  form.cylId.onchange = () => {
    const c = cylinderById(form.cylId.value);
    if (c) { form.cylCuft.value = c.cuft; form.cylRatedPsi.value = c.psi; form.startPsi.value = c.psi; }
    syncGearForm();
    renderPlan(); renderRoute();
  };
  form.stageCylId.onchange = () => {
    const c = cylinderById(form.stageCylId.value);
    if (c) form.stageStartPsi.value = c.psi;
    syncGearForm(); renderPlan(); renderRoute();
  };
  form.rig.onchange = form.reserveMode.onchange = form.stageCount.onchange = syncGearForm;
  wireProfile();
  loadDefaults();
  $("#btn-save-defaults").onclick = saveDefaults;
  $("#btn-save-new").onclick = () => saveCurrentPlan(true);
  form.oninput = () => { renderPlan(); renderRoute(); };
  $("#btn-use-current").onclick = () => {
    const m = hourAt("marine");
    if (!m) return;
    form.currentKn.value = m.currentKn.toFixed(1);
    renderPlan();
  };
  $("#btn-save-plan").onclick = () => saveCurrentPlan();
  $("#btn-print").onclick = () => state.site ? showSheet({ ...currentPlanRecord(), owner_name: state.userName }) : flash("Choose an entry or add a stop first.");

  // Suggestions
  $("#interest-boxes").innerHTML = Object.entries(INTERESTS)
    .map(([k, v]) => `<label class="chip"><input type="checkbox" value="${k}"> ${esc(v)}</label>`).join("");
  $("#suggest-text").oninput = e => applyParsed(parseRequest(e.target.value));
  $("#suggest-form").onsubmit = e => { e.preventDefault(); runSuggest(); };

  wireSearchBox($("#search"), $("#search-results"), it => { setSheet("peek"); it.go(); });
  wireSearchBox($("#stop-search"), $("#stop-results"), it => { if (it.p) addToRoute(it.p, it.name); $("#stop-search").value = ""; });
  buildSearchIndex();
  // No entry is picked at start: the map opens on all of South Florida and the diver picks a beach,
  // a stop or "Start here" wherever they are.
  openDeepLink() || showNoSite();
  renderPlan();
  refreshPlans();
}

function switchTab(name) {
  $$(".tab[data-tab]").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  for (const t of ["route", "conditions", "planner", "suggest", "plans"]) show($(`#tab-${t}`), t === name);
  if (name === "plans") refreshPlans();
}

function selectSite(site, { keepRoute = false } = {}) {
  state.site = site;
  $("#route-site").textContent = `from ${site.name}`;
  if (!keepRoute) {
    // Keep the stops when switching to a nearby beach; just move the entry.
    const stops = route.points.slice(1);
    const keep = route.start === "beach" && stops.length && stops.every(p => distanceFt(p, [site.lat, site.lon]) < 3 * 5280);
    route.points = keep ? [[site.lat, site.lon], ...stops] : [[site.lat, site.lon]];
    redrawRoute();
    if (keep) fitRoute();
  }
  if (route.points.length < 2) centerOn([site.lat, site.lon], Math.max(state.map.getZoom(), 15));
  $("#site-notes").textContent = site.notes;
  $("#site-links").innerHTML =
    `<a target="_blank" rel="noopener" href="https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${site.tideStation}">NOAA tide station</a> · ` +
    `<a target="_blank" rel="noopener" href="https://www.ndbc.noaa.gov/station_page.php?station=${site.buoy}">Live buoy ${site.buoy.toUpperCase()}</a> · ` +
    `<a target="_blank" rel="noopener" href="https://forecast.weather.gov/MapClick.php?lat=${site.lat}&lon=${site.lon}">NWS forecast</a>`;
  loadConditions();
  loadWeekStrip();
}

// Before any entry is chosen: the whole region on the map, and prompts instead of conditions.
function showNoSite() {
  $("#route-site").textContent = "";
  $("#site-notes").textContent = "Tap a beach on the map or pick one above. You can also add a stop first and use a suggested entry.";
  $("#site-links").innerHTML = "";
  $("#week-site").textContent = "";
  $("#week").innerHTML = `<span class="muted small">Choose an entry to see the 7-day forecast.</span>`;
  $("#week-detail").textContent = "";
  $("#rating").innerHTML = `<span class="muted">Choose an entry to see conditions.</span>`;
  renderRoute();
}

const nearestSite = p => SITES.reduce((b, s) => { const d = distanceFt(p, [s.lat, s.lon]); return !b || d < b.d ? { s, d } : b; }, null);

// ---------- Map clicks ----------
async function onMapClick(e) {
  const p = [e.latlng.lat, e.latlng.lng];
  if (explorer?.active) return explorer.click(e);
  if (route.drawing) { route.points.push(p); redrawRoute(); return; }
  const pop = L.popup().setLatLng(e.latlng).setContent(`<div class="small">Looking up depth and reef type…</div>`).openOn(state.map);
  const [depth, hab] = await Promise.all([depthAt(...p), habitatAt(...p).catch(() => null)]);
  const div = document.createElement("div");
  div.className = "small";
  div.innerHTML = `<strong>${depth != null ? `About ${Math.round(depth)} ft deep` : "Depth unavailable"}</strong>${depth != null ? `<br><span class="muted">From NOAA chart soundings nearby</span>` : ""}<br>
    ${hab ? `${esc(hab.cls)}${hab.detail && hab.detail !== hab.cls ? ` (${esc(hab.detail)})` : ""}${hab.zone ? `<br><span class="muted">${esc(hab.zone)}</span>` : ""}` : `<span class="muted">No reef map data here</span>`}
    <br><button class="btn small" style="margin-top:.4rem" data-add>➕ Add to route</button>
    <button class="btn small ghost" style="margin-top:.4rem" data-entry>Start here</button>
    ${route.start === "beach" ? `<button class="btn small ghost" style="margin-top:.4rem" data-park disabled>Checking for parking…</button>` : ""}`;
  div.querySelector("[data-add]").onclick = () => { state.map.closePopup(); addToRoute(p, hab?.cls ? `${hab.cls}` : null); };
  div.querySelector("[data-entry]").onclick = () => { state.map.closePopup(); setStart(p, route.start === "boat" ? "Boat drop" : "Custom entry"); };
  // Only offer "Park here" next to a road, lot or park (never in the water).
  const parkBtn = div.querySelector("[data-park]");
  if (parkBtn) canParkAt(...p).then(ok => {
    if (!ok) return parkBtn.remove();
    parkBtn.disabled = false;
    parkBtn.textContent = "Park here";
    parkBtn.onclick = () => { state.map.closePopup(); addCustomParking(p); };
  });
  pop.setContent(div);
}

function setDrawing(on) {
  if (on && explorer?.active) explorer.toggle(false);
  route.drawing = on;
  $("#btn-draw").textContent = on ? "Done" : "Draw";
  $("#btn-draw").classList.toggle("active", on);
  $("#map").classList.toggle("drawing", on);
  $("#draw-hint").textContent = on ? "Tap the map to add waypoints." : "";
  if (on) setSheet("peek");
}

// ---------- Wrecks & artificial reefs ----------
async function loadWrecks() {
  const [fwc, noaa] = await Promise.allSettled([
    loadArtificialReefs(),
    fetch("data/wrecks.json").then(r => r.json()).then(j => j.wrecks.map(w => ({
      name: w.name, lat: w.lat, lon: w.lon, depthFt: w.depthFt, type: "Vessel", noaa: true,
      material: w.category || (w.source === "NOAA AWOIS" ? "Historic wreck" : "Shown on NOAA nautical charts"),
      description: [w.yearSunk && `Sunk ${w.yearSunk}`, w.notes].filter(Boolean).join(". "), source: w.source
    })))
  ]);
  if (fwc.status === "rejected") console.warn("Artificial reefs failed", fwc.reason);
  state.reefs = [...(fwc.value || []), ...(noaa.value || [])];
  wreckLayer.clearLayers();
  for (const r of state.reefs) {
    const wreck = isWreck(r);
    r.marker = L.circleMarker([r.lat, r.lon], {
      radius: wreck ? 6 : 4.5, weight: 1.5, color: "#fff",
      fillColor: wreck ? COLORS.wreck : COLORS.reef, fillOpacity: .95
    }).bindPopup(() => popupWithAdd(`<div class="pop-title">${esc(r.name)}</div><div class="pop-sub">${isWreck(r) ? "Wreck" : "Artificial reef"} · ${esc(r.material || r.type)}</div>
      ${r.depthFt ? `Depth ${fmt(r.depthFt)} ft` : "Depth: tap the map nearby for bathymetry"}${r.reliefFt ? `, relief ${fmt(r.reliefFt)} ft` : ""}<br>
      <span class="muted">${esc((r.description || "").slice(0, 280))}${r.deployed ? ` · deployed ${esc(r.deployed)}` : ""}<br>Source: ${esc(r.source || "FWC artificial reefs")}</span>`,
      [r.lat, r.lon], r.name)).addTo(wreckLayer);
  }
  renderRoute();
  buildSearchIndex();
}

// Popup body with an "Add to route" button.
function popupWithAdd(html, p, name) {
  const div = document.createElement("div");
  div.className = "small";
  div.innerHTML = html + `<div style="margin-top:.45rem"><button class="btn small">➕ Add to route</button></div>`;
  div.querySelector("button").onclick = () => { state.map.closePopup(); addToRoute(p, name); };
  return div;
}

function addToRoute(p, name) {
  let firstSite = null;
  if (!route.points.length && route.start === "beach") {
    // A known beach picked before any entry is the entry itself.
    const n = nearestSite(p);
    if (n.d < 500) { $("#site-select").value = n.s.id; selectSite(n.s); switchTab("route"); return; }
  }
  if (!route.points.length) {
    if (route.start === "boat") {
      route.points = [[p[0], p[1] + 0.002]];
      route.names[pkey(route.points[0])] = "Boat drop";
    } else {
      // No entry yet: start from the closest known beach, then switch to the best suggested entry.
      if (!state.site) firstSite = nearestSite(p).s;
      const s = state.site || firstSite;
      route.points = [[s.lat, s.lon]];
      route.autoEntry = true;
    }
  }
  if (route.points.some(q => pkey(q) === pkey(p))) return;
  route.points.push(p);
  if (name) route.names[pkey(p)] = name;
  if (firstSite) { $("#site-select").value = firstSite.id; selectSite(firstSite, { keepRoute: true }); }
  redrawRoute();
  fitRoute();
  switchTab("route");
  flash(`Added ${name || "a stop"} as stop ${route.points.length - 1}. Drag stops to reorder, or use Best order.`);
}

function optimizeRoute() {
  if (route.points.length < 3) return;
  const [entry, ...rest] = route.points;
  const order = optimizeOrder(entry, rest.map(p => ({ p })), routeOptions());
  route.points = [entry, ...order.map(o => o.p)];
}

function flash(text) {
  const el = $("#flash");
  el.textContent = text; el.classList.add("show");
  clearTimeout(flash.t); flash.t = setTimeout(() => el.classList.remove("show"), 3500);
}

function useMyLocation() {
  if (!navigator.geolocation) return flash("This browser can't share your location.");
  navigator.geolocation.getCurrentPosition(pos => {
    const p = [pos.coords.latitude, pos.coords.longitude];
    let best = null;
    for (const s of SITES) {
      const d = distanceFt(p, [s.lat, s.lon]);
      if (!best || d < best.d) best = { s, d };
    }
    if (best && best.d < 5280) { $("#site-select").value = best.s.id; selectSite(best.s); flash(`Nearest entry: ${best.s.name}`); }
    else { $("#site-select").value = "custom"; selectSite(customSite(...p)); flash("Using your current location as the entry."); }
  }, () => flash("Couldn't get your location."), { enableHighAccuracy: true, timeout: 10000 });
}

// ---------- Corals (one layer: staghorn/elkhorn sightings, monitoring sites, disease treatment sites) ----------
async function loadCoral() {
  const [coral, treat] = await Promise.allSettled([loadCoralData(), loadInterventionSites()]);
  state.coral = coral.value || { monitoring: [], acropora: [] };
  state.intervention = treat.value || [];
  if (coral.status === "rejected") console.warn("Coral data failed", coral.reason);
  if (treat.status === "rejected") console.warn("Intervention data failed", treat.reason);
  buildCoralClusters();
  renderRoute();
  buildSearchIndex();
}

// Group nearby coral records (about 200 m cells) so the map shows one "Corals" pin per spot.
function buildCoralClusters() {
  const cells = new Map(), cell = 0.002;
  const add = (lat, lon, kind, rec) => {
    const k = `${Math.round(lat / cell)},${Math.round(lon / cell)}`;
    if (!cells.has(k)) cells.set(k, { pts: [], acro: [], treat: [], mon: [] });
    const c = cells.get(k); c.pts.push([lat, lon]); c[kind].push(rec);
  };
  for (const a of state.coral.acropora) add(a.lat, a.lon, "acro", a);
  for (const t of state.intervention) add(t.lat, t.lon, "treat", t);
  for (const m of state.coral.monitoring) add(m.lat, m.lon, "mon", m);
  state.coralClusters = [...cells.values()].map(c => {
    const lat = c.pts.reduce((s, p) => s + p[0], 0) / c.pts.length, lon = c.pts.reduce((s, p) => s + p[1], 0) / c.pts.length;
    const name = c.mon[0]?.name || c.treat[0]?.site || (c.acro.length ? "Staghorn & elkhorn" : "Corals");
    return { ...c, lat, lon, name, count: c.acro.length + c.treat.length + c.mon.length };
  });
  coralLayer.clearLayers();
  for (const c of state.coralClusters) {
    c.marker = L.circleMarker([c.lat, c.lon], { radius: 4.5, weight: 1.5, color: "#fff", fillColor: COLORS.coral, fillOpacity: .95 })
      .bindTooltip(c.name, { direction: "top" }).bindPopup(() => popupWithAdd(coralPopupHtml(c), [c.lat, c.lon], c.name), { maxWidth: 320 }).addTo(coralLayer);
  }
}

function coralPopupHtml(c) {
  const parts = [`<div class="pop-title">${esc(c.name)}</div><div class="pop-sub">Corals · ${c.count} record${c.count > 1 ? "s" : ""} here</div>`];
  if (c.mon.length) parts.push(`<div class="pop-group"><strong>Long-term monitoring</strong><ul class="pop-list">` +
    c.mon.map(m => `<li>${esc(m.name)}${m.depthFt ? `, ${m.depthFt} ft` : ""}, surveyed since ${esc(m.since)} (SECREMP)</li>`).join("") +
    `</ul><span class="muted">Avoid the permanent pins and transect markers.</span></div>`);
  if (c.treat.length) {
    const species = [...new Set(c.treat.flatMap(t => t.species))].slice(0, 4).map(sp => commonCoralName(sp).split(" (")[0]);
    parts.push(`<div class="pop-group"><strong>Disease treatment</strong><ul class="pop-list">` +
      c.treat.map(t => `<li>${esc(t.site)}: ${t.treatments} treatment${t.treatments > 1 ? "s" : ""}, ${esc(t.years)} (${esc(t.source)})</li>`).join("") +
      `</ul>${species.length ? `<span class="muted">Large colonies such as ${esc(species.join(", "))}. Look for numbered tags.</span>` : ""}</div>`);
  }
  if (c.acro.length) {
    const sp = [...new Set(c.acro.flatMap(a => a.species.split(", ")))];
    const years = c.acro.map(a => parseInt(a.year)).filter(Boolean);
    const sources = [...new Set(c.acro.map(a => a.source))].slice(0, 3);
    const notes = c.acro.map(a => a.notes).filter(Boolean).slice(0, 2);
    parts.push(`<div class="pop-group"><strong>${c.acro.length} staghorn/elkhorn record${c.acro.length > 1 ? "s" : ""}</strong><br>
      ${esc(sp.join(", "))}${years.length ? `<br><span class="muted">${Math.min(...years)}${Math.max(...years) !== Math.min(...years) ? `–${Math.max(...years)}` : ""} · ${esc(sources.join("; "))}</span>` : `<br><span class="muted">${esc(sources.join("; "))}</span>`}
      ${notes.map(n => `<br><em class="muted">"${esc(n)}"</em>`).join("")}
      <br><span class="muted">Threatened species: look, don't touch.</span></div>`);
  }
  return parts.join("");
}

// ---------- Search ----------
function buildSearchIndex() {
  const items = [];
  for (const s of SITES) items.push({ name: s.name, kind: "Beach entry", p: [s.lat, s.lon], go: () => { $("#site-select").value = s.id; selectSite(s); } });
  for (const r of state.reefs || []) {
    if (r.name === "Wreck" && !r.depthFt) continue;
    const kind = isWreck(r) ? "Wreck" : "Artificial reef";
    items.push({
      name: r.name, kind: `${kind}${r.depthFt ? ` · ${fmt(r.depthFt)} ft` : ""}`, p: [r.lat, r.lon], go: () => openMarker(r.marker, [r.lat, r.lon]),
      aka: otherNames(r), text: [r.description, r.material].filter(Boolean).join(" ")
    });
  }
  for (const c of state.coralClusters || []) {
    for (const nm of [...c.mon.map(m => m.name), ...c.treat.map(t => t.site)]) items.push({ name: nm, kind: "Corals", p: [c.lat, c.lon], go: () => openMarker(c.marker, [c.lat, c.lon]) });
  }
  state.searchItems = items;
}

// Ship names a reef or wreck went by before it was renamed for a sponsor, e.g. FWC's
// "Cleve Jones, Sr." is described as `232' Steel Freighter, the "Jupiter Star"`.
const normName = t => (t || "").toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
function otherNames(r) {
  const d = r.description || "", key = t => normName(t).replace(/ /g, "");
  const own = key(r.name), out = [];
  const add = nm => { const k = key(nm); if (k.length > 1 && !own.includes(k) && !out.some(o => key(o) === k)) out.push(nm); };
  for (const m of d.matchAll(/["\u201c]([^"\u201d]{2,60})["\u201d]/g)) {
    if (/\bnear\b[^.]{0,30}$/i.test(d.slice(0, m.index))) continue; // a neighbouring wreck, not this one
    add(m[1].trim().replace(/[.,;]$/, ""));
  }
  for (const m of d.matchAll(/\bAKA\s+([A-Z][\w'&-]*(?:\s+[A-Z][\w'&-]*)*)/g)) add(m[1]);
  return out;
}

function openMarker(marker, p) {
  state.map.flyTo(p, Math.max(state.map.getZoom(), 17), { duration: .8 });
  if (marker) state.map.once("moveend", () => {
    const layer = [wreckLayer, coralLayer].find(g => g.hasLayer(marker));
    if (layer && !state.map.hasLayer(layer)) layer.addTo(state.map);
    marker.openPopup();
  });
}

function wireSearchBox(input, box, onPick) {
  let results = [], on = 0;
  const norm = normName;
  const render = () => {
    box.innerHTML = results.map((r, i) => `<button class="${i === on ? "on" : ""}" data-i="${i}"><span>${esc(r.name)}</span><span class="k">${esc(r.kind)}</span></button>`).join("");
    show(box, results.length > 0);
    box.querySelectorAll("button").forEach(b => b.onmousedown = e => { e.preventDefault(); pick(+b.dataset.i); });
  };
  const pick = i => { const r = results[i]; if (!r) return; input.value = r.name; show(box, false); input.blur(); onPick(r); };
  input.oninput = () => {
    const q = norm(input.value.trim());
    if (q.length < 2) { results = []; render(); return; }
    const words = q.split(" ").filter(Boolean);
    const hit = t => words.every(w => t.includes(w));
    // Rank: current name, then a former/other ship name, then anything in the description.
    results = (state.searchItems || []).map(it => {
      const n = norm(it.name);
      if (hit(n)) return { it, n, rank: n.startsWith(q) ? 0 : 1 };
      const aka = (it.aka || []).find(a => hit(norm(a)));
      if (aka) return { it, n, rank: norm(aka).startsWith(q) ? 2 : 3, via: `the “${aka}”` };
      if (it.text && hit(norm(it.text))) return { it, n, rank: 4, via: "in description" };
      return null;
    }).filter(Boolean)
      .sort((a, b) => a.rank - b.rank || a.n.length - b.n.length)
      .slice(0, 8).map(x => x.via ? { ...x.it, kind: `${x.via} · ${x.it.kind}` } : x.it);
    on = 0; render();
  };
  input.onkeydown = e => {
    if (e.key === "ArrowDown") { on = Math.min(on + 1, results.length - 1); render(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { on = Math.max(on - 1, 0); render(); e.preventDefault(); }
    else if (e.key === "Enter") { pick(on); e.preventDefault(); }
    else if (e.key === "Escape") { show(box, false); }
  };
  input.onblur = () => setTimeout(() => show(box, false), 150);
  input.onfocus = () => { if (results.length) show(box, true); };
}

// ---------- Route ----------
const isStop = p => route.points.some(q => pkey(q) === pkey(p));

function startLabel() {
  return wpName(route.points[0]) || (route.start === "boat" ? "Boat drop" : state.site?.name || "Entry");
}

function redrawRoute() {
  syncSiteToEntry(); // first, so labels below use the entry's own name
  route.markers.forEach(m => m.remove());
  route.line?.remove(); route.backLine?.remove();
  route.markers = route.points.map((p, i) => {
    const m = L.marker(p, {
      draggable: true, zIndexOffset: 1000,
      icon: L.divIcon({ className: `wp${i === 0 ? " start" : ""}`, html: `<span>${i === 0 ? (route.start === "boat" ? "B" : "E") : i}</span>`, iconSize: [26, 26] })
    }).addTo(state.map);
    m.bindTooltip(i === 0 ? startLabel() : wpName(p) || `Stop ${i}`, { direction: "top", offset: [0, -12] });
    m.on("dragend", () => {
      const np = [m.getLatLng().lat, m.getLatLng().lng];
      // A moved point is no longer that wreck, reef or beach, so it loses the name (entries get a place name).
      delete route.names[pkey(route.points[i])];
      route.points[i] = np;
      redrawRoute();
    });
    if (i > 0) m.on("contextmenu", () => removeStop(i));
    return m;
  });
  if (route.points.length > 1) {
    route.line = L.polyline(route.points, { color: "#22d3ee", weight: 4 }).addTo(state.map);
    const mode = $("#return-mode").value;
    if (mode === "direct") route.backLine = L.polyline([route.points.at(-1), route.points[0]], { color: "#22d3ee", weight: 3, dashArray: "6 8" }).addTo(state.map);
  }
  renderStops();
  renderRoute();
  fetchRouteDetails();
  loadEntrySuggestions();
  refreshParking();
}

// Conditions, tides and the saved plan follow the actual entry point: when the entry is moved more
// than about a mile from the selected beach, switch to the nearest known beach or a custom spot.
// Name a custom entry after the place (beach, road, town) from OpenStreetMap's reverse geocoder.
const placeCache = new Map();
async function placeName(lat, lon) {
  const k = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  if (!placeCache.has(k)) placeCache.set(k, fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&addressdetails=1&lat=${lat}&lon=${lon}`)
    .then(r => r.ok ? r.json() : null).then(j => {
      const a = j?.address || {};
      const town = a.town || a.city || a.village || a.hamlet || a.municipality || a.suburb;
      const spot = (j?.name && j.name !== town ? j.name : "") || a.road || "";
      return [spot, town].filter(Boolean).join(", ") || null;
    }).catch(() => null));
  return placeCache.get(k);
}
async function nameEntryFromPlace(e) {
  const place = await placeName(...e);
  if (!place || route.points[0] !== e || wpName(e)) return; // moved again, or the diver typed a name
  route.names[pkey(e)] = route.start === "boat" ? `Boat drop off ${place.split(", ").at(-1)}` : place;
  state.site.name = route.names[pkey(e)];
  $("#site-select option[value=custom]").textContent = state.site.name;
  $("#route-site").textContent = `from ${state.site.name}`;
  if (!$("#plan-name").value) $("#plan-name").placeholder = `${state.site.name} ${$("#dive-date").value}`;
  renderStops(); renderRoute();
  route.markers[0]?.setTooltipContent(state.site.name);
}

function syncSiteToEntry() {
  const e = route.points[0];
  if (!e) return;
  if (state.site && distanceFt(e, [state.site.lat, state.site.lon]) < 100) {
    // Same spot; keep a custom entry's name in step with the stop list.
    if (state.site.id === "custom" && wpName(e) && state.site.name !== wpName(e)) {
      state.site.name = wpName(e);
      $("#site-select option[value=custom]").textContent = state.site.name;
      $("#route-site").textContent = `from ${state.site.name}`;
    }
    return;
  }
  // Any moved entry becomes a custom spot at exactly that point; tides, buoy and county come from
  // the nearest known beach, but the name and forecast location are the entry's own.
  let best = null;
  for (const s of SITES) { const d = distanceFt(e, [s.lat, s.lon]); if (!best || d < best.d) best = { s, d }; }
  const name = wpName(e) || (route.start === "boat" ? "Boat drop" : "Custom entry");
  if (!wpName(e)) nameEntryFromPlace(e);
  const site = { ...customSite(...e), name, notes: `Custom entry at ${e[0].toFixed(4)}, ${e[1].toFixed(4)}.` };
  if (best) Object.assign(site, { tideStation: best.s.tideStation, tideName: best.s.tideName, buoy: best.s.buoy, county: best.s.county, inlet: false });
  const opt = $("#site-select option[value=custom]");
  if (opt) opt.textContent = name;
  $("#site-select").value = "custom";
  selectSite(site, { keepRoute: true });
}

// Zoom to show the entry and every stop.
// Debounced so several quick adds end in one smooth zoom; stop() cancels any pan still running.
function fitRoute() {
  clearTimeout(fitRoute.t);
  fitRoute.t = setTimeout(() => {
    if (route.points.length < 2) return;
    state.map.stop();
    state.map.fitBounds(L.latLngBounds(route.points).pad(0.2), { maxZoom: 17, ...mapPadding() });
  }, 60);
}

function removeStop(i) {
  delete route.names[pkey(route.points[i])];
  route.points.splice(i, 1);
  redrawRoute();
}

function setStart(p, name) {
  if (!route.points.length) route.points = [p]; else route.points[0] = p;
  if (name) route.names[pkey(p)] = name;
  redrawRoute();
  fitRoute();
}

function setStartMode(mode) {
  route.start = mode;
  $$("[data-start]").forEach(b => b.classList.toggle("active", b.dataset.start === mode));
  $("#start-hint").textContent = mode === "boat"
    ? "Drag the B marker to where the boat drops you, or tap the map and choose Start here."
    : "Drag the E marker to move your entry, or pick a suggested entry below.";
  if (mode === "boat") {
    $("#return-mode").value = "none";
    // Start the boat drop just up-current of the first stop if the start is still on the beach.
    if (route.points.length > 1 && !route.names[pkey(route.points[0])]?.startsWith("Boat")) {
      const f = route.points[1];
      route.points[0] = [f[0], f[1] + 0.002];
      route.names[pkey(route.points[0])] = "Boat drop";
    }
  } else {
    $("#return-mode").value = "retrace";
    if (state.site && route.points.length && route.names[pkey(route.points[0])] === "Boat drop") {
      delete route.names[pkey(route.points[0])];
      route.points[0] = [state.site.lat, state.site.lon];
    }
  }
  show($("#getting-there"), mode === "beach");
  $("#route-site").textContent = mode === "boat" ? "by boat" : state.site ? `from ${state.site.name}` : "";
  redrawRoute();
  renderPlan(); // boat drops plan min gas for a direct ascent, beach entries for a tow home
  fitRoute();
}

// Google-Maps-style list of stops: drag to reorder, rename inline, delete.
function renderStops() {
  const el = $("#stops");
  if (!el) return;
  el.innerHTML = route.points.map((p, i) => `
    <li class="stop${i === 0 ? " first" : ""}" data-i="${i}" ${i > 0 ? `draggable="true"` : ""}>
      <span class="grip" title="${i > 0 ? "Drag to reorder" : ""}">${i > 0 ? "⋮⋮" : ""}</span>
      <span class="dot${i === 0 ? " start" : ""}">${i === 0 ? (route.start === "boat" ? "B" : "E") : i}</span>
      <input class="stop-name" value="${esc(i === 0 ? startLabel() : wpName(p) || `Stop ${i}`)}" aria-label="Stop name">
      ${i > 0 ? `<button class="x" title="Remove stop" aria-label="Remove stop">×</button>` : `<button class="x zoom" title="Zoom to route" aria-label="Zoom to route">⤢</button>`}
    </li>`).join("");
  let dragFrom = null;
  el.querySelectorAll("li").forEach(li => {
    const i = +li.dataset.i;
    li.querySelector(".stop-name").onchange = e => {
      const v = e.target.value.trim();
      if (v) route.names[pkey(route.points[i])] = v; else delete route.names[pkey(route.points[i])];
      redrawRoute();
    };
    li.querySelector(".x").onclick = () => i > 0 ? removeStop(i) : fitRoute();
    li.ondragstart = e => { if (i === 0) return e.preventDefault(); dragFrom = i; li.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); };
    li.ondragend = () => { li.classList.remove("dragging"); el.querySelectorAll(".over").forEach(x => x.classList.remove("over")); };
    li.ondragover = e => { if (dragFrom == null) return; e.preventDefault(); el.querySelectorAll(".over").forEach(x => x.classList.remove("over")); li.classList.add("over"); };
    li.ondrop = e => {
      e.preventDefault();
      if (dragFrom == null) return;
      const to = Math.max(1, i);
      const [moved] = route.points.splice(dragFrom, 1);
      route.points.splice(to, 0, moved);
      dragFrom = null;
      route.manual = true;
      redrawRoute();
    };
  });
  // Phones and tablets don't fire HTML drag events, so the grip also reorders with touch.
  el.querySelectorAll("li:not(.first) .grip").forEach(grip => {
    grip.onpointerdown = e => {
      if (e.pointerType === "mouse") return;
      e.preventDefault();
      const from = +grip.closest("li").dataset.i;
      let to = from;
      grip.closest("li").classList.add("dragging");
      grip.setPointerCapture(e.pointerId);
      grip.onpointermove = ev => {
        const li = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("#stops li");
        el.querySelectorAll(".over").forEach(x => x.classList.remove("over"));
        if (li) { to = Math.max(1, +li.dataset.i); li.classList.add("over"); }
      };
      grip.onpointerup = grip.onpointercancel = ev => {
        grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
        el.querySelectorAll(".over, .dragging").forEach(x => x.classList.remove("over", "dragging"));
        if (ev.type === "pointercancel" || to === from) return;
        const [moved] = route.points.splice(from, 1);
        route.points.splice(to, 0, moved);
        route.manual = true;
        redrawRoute();
      };
    };
  });
}

// Suggested beach entries for the first stop: real parking lots from OpenStreetMap, with the
// entry placed on the beach closest to each lot.
let entryTimer, entryKey = "";
function loadEntrySuggestions(force = false) {
  const el = $("#entry-suggest");
  if (!el) return;
  if (route.start !== "beach" || route.points.length < 2) { el.innerHTML = ""; entryKey = ""; return; }
  const target = route.points[1], key = pkey(target);
  if (key === entryKey && !force) return;
  entryKey = key;
  el.innerHTML = `<p class="muted small">Finding beach entries near parking…</p>`;
  clearTimeout(entryTimer);
  entryTimer = setTimeout(async () => {
    let list;
    try { list = await suggestEntries(target, { speedFtMin: parseFloat($("#route-speed").value) || 100 }); }
    catch (err) {
      if (entryKey !== key) return;
      el.innerHTML = `<p class="muted small">The OpenStreetMap parking service didn't answer. <button class="btn small ghost" data-retry>Try again</button></p>`;
      el.querySelector("[data-retry]").onclick = () => loadEntrySuggestions(true);
      return;
    }
    if (entryKey !== key) return;
    const auto = route.autoEntry;
    route.autoEntry = false;
    if (!list.length) { el.innerHTML = `<p class="muted small">No public parking near the beach within 2 miles of your first stop. Drag the E marker to set your entry.</p>`; return; }
    el.innerHTML = `<div class="sub-title">Suggested entries <span class="muted">closest beach to parking, for ${esc(wpName(target) || "stop 1")}</span></div><ul class="entries">` +
      list.map((o, i) => `<li><div><strong>Beach by ${esc(o.name)}</strong>${i === 0 ? ` <span class="pill best">Best</span>` : ""}<br>
        <span class="muted small">${fmt(o.walkFt / 3)} yd walk from parking · ${fmt(o.scootMin, 1)} min scoot (${fmt(o.scootFt / 3)} yd)${o.fee === "yes" ? " · paid" : o.fee === "no" ? " · free" : ""}</span></div>
        <button class="btn small ghost" data-entry="${i}">Use</button></li>`).join("") + `</ul>`;
    el.querySelectorAll("[data-entry]").forEach(b => b.onclick = () => useEntry(list[+b.dataset.entry]));
    if (auto) useEntry(list[0]); // the route started with no entry, so take the best one
  }, 500);
}

function useEntry(o) {
  parking.selected = pkey(o.p);       // pre-select this lot in Getting there
  parking.extra = { lat: o.p[0], lon: o.p[1], name: o.name, fee: o.fee, capacity: o.capacity };
  setStart(o.entry, `Beach by ${o.name}`);
  flash(`Entry moved to the beach by ${o.name}.`);
}

let detailsTimer;
function fetchRouteDetails() {
  clearTimeout(detailsTimer);
  detailsTimer = setTimeout(async () => {
    const pts = route.points.slice();
    await Promise.all(pts.map(async p => {
      const k = pkey(p);
      if (route.details[k]) return;
      // A wreck or survey site with a published depth beats an estimate from chart soundings.
      const known = (state.reefs || []).find(r => r.depthFt && pkey([r.lat, r.lon]) === k)
        || (state.coral?.monitoring || []).find(m => m.depthFt && distanceFt(p, [m.lat, m.lon]) < 700);
      const [depth, hab] = await Promise.all([known ? known.depthFt : depthAt(...p), habitatAt(...p).catch(() => null)]);
      route.details[k] = { depth, hab, known: !!known };
    }));
    route.habitats = pts.length > 1 ? await habitatsAlong(pts).catch(() => []) : [];
    renderRoute();
  }, 400);
}

function routeOptions() {
  const m = hourAt("marine");
  return {
    speedFtMin: parseFloat($("#route-speed").value) || 100,
    returnMode: $("#return-mode").value,
    currentKn: m?.currentKn ?? 0, currentDirTo: m?.currentDir ?? null
  };
}

function renderRoute() {
  if (!state.map) return;
  const legsEl = $("#route-legs"), sumEl = $("#route-summary"), thingsEl = $("#route-things");
  if (route.points.length < 2) {
    legsEl.innerHTML = ""; thingsEl.innerHTML = "";
    sumEl.innerHTML = `<p class="empty">Tap a wreck, coral or reef on the map and choose <strong>Add to route</strong>, type a name in <strong>Add a stop</strong>, or use <strong>Draw</strong> to place stops by hand.</p>`;
    applyFocus(null);
    route.legsInfo = null;
    renderPlan();
    return;
  }
  const opts = routeOptions();
  const r = buildLegs(route.points, opts);
  route.legsInfo = r;
  renderPlan(); // the Gear tab reads the route's needs
  const det = p => route.details[pkey(p)] || {};
  const depths = route.points.map(p => det(p).depth).filter(d => d != null);
  const maxDepth = depths.length ? Math.max(...depths) : null;
  const minOff = pt => Math.min(...r.legs.map(leg => distToSegmentFt([pt.lat, pt.lon], leg.from, leg.to)));

  const acroNear = (state.coral?.acropora || []).filter(a => minOff(a) <= 300);
  const monNear = (state.coral?.monitoring || []).filter(m => minOff(m) <= 500);
  const treatNear = (state.intervention || []).filter(t => minOff(t) <= 300);

  // What the route needs in gas, battery and bailout (same numbers as the Gear tab).
  const need = requirements(getPlanInputs(), diveShape());
  const warn = need.warnings.map(w => w.text);
  if (!isFinite(r.totalCurrentMin) && opts.currentKn) warn.push("Some legs point into a current your scoot speed can't beat.");
  const allKnown = route.points.every(q => det(q).known);

  sumEl.innerHTML = `
    <div class="results-grid">
      <div><div class="kpi-label">Total distance</div><div class="big">${fmt(r.totalFt / 3)} yd</div></div>
      <div><div class="kpi-label">Scoot time at ${opts.speedFtMin} ft/min</div><div class="big">${fmt(r.totalStillMin)} min</div>
        <div class="small muted">${opts.currentKn ? `${isFinite(r.totalCurrentMin) ? fmt(r.totalCurrentMin) + " min" : "not possible"} with ${fmt(opts.currentKn, 1)} kn current flowing ${compass(opts.currentDirTo)}` : ""}</div></div>
      <div><div class="kpi-label">Turn around</div><div class="big">${r.turnAt ? fmt(r.turnAt.stillMin) : "–"} min</div><div class="small muted">at stop ${route.points.length - 1}</div></div>
      <div><div class="kpi-label">Max depth</div><div class="big">${maxDepth != null ? fmt(maxDepth) + " ft" : "–"}</div><div class="small muted">${depths.length < route.points.length ? "loading or unavailable" : allKnown ? "published site depths" : "approx., NOAA chart soundings"}</div></div>
    </div>
    ${warn.map(w => `<div class="warn">${esc(w)}</div>`).join("")}`;

  const n = route.points.length - 1;
  const label = i => {
    if (i === 0 || r.path[i] === route.points[0]) return esc(startLabel());
    const wi = i <= n ? i : 2 * n - i, nm = wpName(r.path[i]);
    return `${wi}. ${nm ? esc(nm) : `Stop ${wi}`}`;
  };
  legsEl.innerHTML = r.legs.map((L_, i) => {
    const d = det(L_.to);
    const meta = [`${fmt(L_.distanceFt)} ft`, d.depth != null ? `${d.known ? "" : "~"}${fmt(d.depth)} ft deep` : null, d.hab?.cls].filter(Boolean).map(esc).join(" · ");
    return `<li class="${L_.returning ? "ret" : ""}">
      <div class="leg-head"><span class="leg-n">${i + 1}</span>
        <span class="leg-hdg">${String(Math.round(L_.bearingMag)).padStart(3, "0")}°<small>mag · ${compassWord(L_.bearingMag)}</small></span>
        <span class="leg-time">${fmt(L_.stillMin, 1)} min<small>at ${fmt(L_.startMin + L_.stillMin, 1)}</small></span></div>
      <div class="leg-to">to ${label(i + 1)}</div>
      <div class="leg-meta">${meta}</div></li>`;
  }).join("");

  // One "Along your route" list: things on or near the route, then short detours, each with Add.
  const pois = alongRoute(r);
  route.pois = pois;
  const habs = route.habitats || [];
  const notes = [
    acroNear.length && `<li><strong>${acroNear.length} staghorn/elkhorn coral sighting${acroNear.length > 1 ? "s" : ""}</strong> within 300 ft of your route. Look, don't touch; they're threatened species.</li>`,
    ...treatNear.slice(0, 3).map(t => `<li><strong>${esc(t.site)}</strong>: coral disease treatment site (${esc(t.years)}) on colonies such as ${esc(t.species.slice(0, 2).map(sp => commonCoralName(sp).split(" (")[0]).join(" and "))}. Look for numbered tags.</li>`),
    ...monNear.map(m => `<li><strong>${esc(m.name)}</strong>: long-term coral monitoring site. Avoid the pins and transect markers.</li>`),
    habs.length && `<li>Bottom types you'll cross: ${habs.map(esc).join(", ")}</li>`
  ].filter(Boolean);
  thingsEl.innerHTML = `<h2>Along your route</h2>` +
    (pois.length ? `<ul class="poi-list">` + pois.map((d, i) => `
      <li><span class="poi-dot ${d.cls}"></span>
        <div class="poi-main"><strong>${esc(d.name)}</strong><br><span class="muted small">${esc(d.kind)}${d.depthFt ? ` · ${fmt(d.depthFt)} ft` : ""} · ${d.off <= 60 ? "on your route" : d.off <= 300 ? `${fmt(d.off)} ft off route` : `adds about ${fmt(d.extraMin, 1)} min`}</span></div>
        <button class="btn small ghost" data-poi="${i}">Add</button></li>`).join("") + `</ul>` : "") +
    (notes.length ? `<ul class="things">${notes.join("")}</ul>` : "") +
    (!pois.length && !notes.length ? `<p class="muted small">Nothing mapped along this route yet.</p>` : "") +
    `<p class="muted small">Headings are magnetic (about ${DEFAULT_VARIATION_W}° W variation). Times assume a constant ${opts.speedFtMin} ft/min. Depths marked ~ are estimates from nearby NOAA chart soundings.</p>`;
  thingsEl.querySelectorAll("[data-poi]").forEach(b => b.onclick = () => {
    const d = route.pois[+b.dataset.poi];
    route.points.splice(d.index, 0, d.p);
    route.names[pkey(d.p)] = d.name;
    redrawRoute();
    fitRoute();
  });
  applyFocus(pois);
}

// Wrecks, reefs and corals on the route or worth a short detour, cheapest first.
function alongRoute(r) {
  const b = L.latLngBounds(route.points).pad(0.6);
  const cand = [];
  for (const x of state.reefs || []) {
    const wreck = isWreck(x);
    cand.push({ p: [x.lat, x.lon], name: x.name, kind: wreck ? "Wreck" : "Artificial reef", cls: wreck ? "wreck" : "reef", depthFt: x.depthFt, marker: x.marker });
  }
  for (const c of state.coralClusters || []) cand.push({ p: [c.lat, c.lon], name: c.name, kind: "Corals", cls: "coral", marker: c.marker });
  const inBox = cand.filter(x => b.contains(x.p) && !isStop(x.p));
  const opts = detourOptions(route.points, inBox, routeOptions(), 6);
  for (const d of opts) d.off = Math.min(...r.legs.map(leg => distToSegmentFt(d.p, leg.from, leg.to)));
  const rank = d => d.off <= 300 ? [0, d.off] : [1, d.extraMin];
  opts.sort((a, c) => rank(a)[0] - rank(c)[0] || rank(a)[1] - rank(c)[1]);
  route.nearby = opts; // all candidates, used for focus mode
  // One entry per kind+name so a cluster of unnamed wrecks or sightings doesn't flood the list.
  const seen = new Set(), list = [];
  for (const d of opts) { const k = d.kind + d.name; if (!seen.has(k)) { seen.add(k); list.push(d); } if (list.length >= 10) break; }
  return list;
}

// Focus mode: with a route built, stops and nearby things stand out and the rest fade back.
function applyFocus(pois) {
  const focused = !!pois && route.points.length > 1;
  const near = new Set((route.nearby || []).map(d => d.marker).filter(Boolean));
  const level = mk => !focused ? 1 : isStop([mk.getLatLng().lat, mk.getLatLng().lng]) ? 1 : near.has(mk) ? 0.75 : 0.4;
  const set = mk => { const o = level(mk); mk.setStyle({ opacity: o, fillOpacity: o * 0.95 }); };
  for (const x of state.reefs || []) if (x.marker) set(x.marker);
  for (const c of state.coralClusters || []) if (c.marker) set(c.marker);
  $("#map").classList.toggle("focus", focused);
  // Zoom to the whole route the first time it appears (not while stops are being dragged).
  const key = focused ? "on" : "";
  if (key && !route.focusKey) fitRoute();
  route.focusKey = key;
}

// ---------- Parking (around the current entry point) ----------
const parking = { key: "", lots: [], selected: null, extra: null, walk: null, custom: [] };

// A parking spot the diver knows about that OpenStreetMap doesn't have (e.g. metered street parking).
// Spots are shared with the whole crew; if the shared table isn't set up yet, the spot is kept
// with this plan only.
async function addCustomParking(p) {
  const name = prompt("Name this parking spot (the whole crew will see it)", "Metered street parking");
  if (name === null) return;
  const lot = { lat: p[0], lon: p[1], name: name.trim() || "Parking spot" };
  let shared = true;
  try { Object.assign(lot, await store.addSpot(lot), { crew: true }); }
  catch (err) { console.warn("Shared spot not saved", err); shared = false; lot.custom = true; parking.custom.push(lot); }
  parking.selected = pkey(p);
  parking.key = "";
  refreshParking();
  flash(shared ? `Added ${lot.name} for the whole crew.` : `Added ${lot.name} to this plan (shared spots aren't set up yet).`);
}

async function removeCrewSpot(lot) {
  if (!confirm(`Remove "${lot.name}" for everyone?`)) return;
  try { await store.deleteSpot(lot.id); } catch (err) { return flash(err.message); }
  if (parking.selected === pkey([lot.lat, lot.lon])) parking.selected = null;
  parking.key = "";
  refreshParking();
}

function refreshParking() {
  if (route.start !== "beach" || !route.points.length) { parkingLayer.clearLayers(); parking.walk?.remove(); return; }
  const entry = route.points[0], key = pkey(entry);
  if (key === parking.key) return drawWalk();
  parking.key = key;
  clearTimeout(refreshParking.t);
  refreshParking.t = setTimeout(() => loadParking(entry, key), 400);
}

async function loadParking(entry, key) {
  const el = $("#parking");
  el.innerHTML = `<p class="muted">Finding parking near your entry…</p>`;
  let lots;
  try { lots = await findParking(entry[0], entry[1]); }
  catch (err) {
    if (parking.key !== key) return;
    el.innerHTML = `<p class="msg">The OpenStreetMap parking service didn't answer. <button class="btn small ghost" data-retry>Try again</button></p>`;
    el.querySelector("[data-retry]").onclick = () => { parking.key = ""; refreshParking(); };
    return;
  }
  if (parking.key !== key) return;
  // Keep a lot chosen from Suggested entries even if it is just outside the search radius.
  if (parking.extra && !lots.some(l => pkey([l.lat, l.lon]) === parking.selected)) lots.unshift({ ...parking.extra, distanceFt: distanceFt(entry, [parking.extra.lat, parking.extra.lon]) });
  parking.extra = null;
  const crew = await store.listSpots(entry[0], entry[1]).catch(() => []);
  if (parking.key !== key) return;
  const near = l => distanceFt(entry, [l.lat, l.lon]) < 2 * 5280;
  const mine = [...crew.map(c => ({ ...c, crew: true })), ...parking.custom].filter(near)
    .map(c => ({ ...c, distanceFt: distanceFt(entry, [c.lat, c.lon]) })).sort((a, b) => a.distanceFt - b.distanceFt).slice(0, 4);
  lots = [...mine, ...lots];
  parking.lots = lots;
  if (!lots.some(l => pkey([l.lat, l.lon]) === parking.selected)) parking.selected = null;
  renderParking();
}

function renderParking() {
  const el = $("#parking"), entry = route.points[0], lots = parking.lots;
  parkingLayer.clearLayers();
  lots.forEach((p, i) => L.marker([p.lat, p.lon], {
    icon: L.divIcon({ className: `pk${pkey([p.lat, p.lon]) === parking.selected ? " sel" : ""}`, html: "P", iconSize: [22, 22] })
  }).bindTooltip(`${p.name} · ${fmt(distanceFt(entry, [p.lat, p.lon]) / 3)} yd to entry`).on("click", () => selectLot(i)).addTo(parkingLayer));
  el.innerHTML = (lots.length ? `<ul class="parking-list">` + lots.map((p, i) => {
    const sel = pkey([p.lat, p.lon]) === parking.selected;
    return `<li class="${sel ? "sel" : ""}"><div><strong>${esc(p.name)}</strong>${p.crew ? ` <span class="pill best">crew</span>` : p.custom ? ` <span class="pill">this plan</span>` : p.source ? ` <span class="pill" title="${esc(p.source)}">city data</span>` : ""}<br>
      <span class="muted small">${fmt(distanceFt(entry, [p.lat, p.lon]) / 3)} yd walk to entry${p.fee === "yes" ? " · paid" : p.fee === "no" ? " · free" : ""}${p.capacity ? ` · ${esc(p.capacity)} spaces` : ""}</span></div>
      <div class="actions">
        ${sel ? `<a class="btn small" target="_blank" rel="noopener" href="${directionsUrl(p.lat, p.lon)}">Directions ↗</a>` : `<button class="btn small" data-sel="${i}">Select</button>`}
        <button class="btn small ghost" data-sv="${i}">Street View</button>
        ${p.crew && p.mine ? `<button class="icon-x" data-rm="${i}" title="Remove this spot for everyone" aria-label="Remove spot">×</button>` : ""}
      </div></li>`;
  }).join("") + `</ul>` : `<p class="muted">No public parking mapped within half a mile of your entry.</p>`) +
    `<p class="muted small">Missing a spot, like metered street parking? Tap the map where you park and choose <strong>Park here</strong>. Your crew will see it too.</p>` +
    googleParkingPanel(entry);
  el.querySelectorAll("[data-rm]").forEach(b => b.onclick = () => removeCrewSpot(lots[+b.dataset.rm]));
  el.querySelectorAll("[data-sel]").forEach(b => b.onclick = () => selectLot(+b.dataset.sel));
  el.querySelectorAll("[data-sv]").forEach(b => b.onclick = () => showStreetView(lots[+b.dataset.sv]));
  drawWalk();
}

// Google's parking data may only be shown on a Google map, so it lives in its own small embedded
// map (Maps Embed API, free) next to our list. Without a key, a link opens it in Google Maps.
function googleParkingPanel(entry) {
  const [lat, lon] = entry.map(v => v.toFixed(5));
  if (!GOOGLE_MAPS_EMBED_KEY) return `<p class="small"><a target="_blank" rel="noopener" href="https://www.google.com/maps/search/parking/@${lat},${lon},17z">See parking near your entry on Google Maps ↗</a></p>`;
  return `<div class="sub-title">Parking on Google Maps <span class="muted">near your entry</span></div>
    <iframe class="sv gpark" loading="lazy" referrerpolicy="no-referrer-when-downgrade"
      src="https://www.google.com/maps/embed/v1/search?key=${encodeURIComponent(GOOGLE_MAPS_EMBED_KEY)}&q=parking&center=${lat},${lon}&zoom=17"></iframe>
    <p class="muted small">Found a spot there? Tap it on our map and choose <strong>Park here</strong> to add it for the crew.</p>`;
}

function selectLot(i) {
  const p = parking.lots[i];
  parking.selected = pkey([p.lat, p.lon]);
  renderParking();
  state.map.fitBounds(L.latLngBounds([[p.lat, p.lon], ...route.points]).pad(0.15), { maxZoom: 17, ...mapPadding() });
}

// Dotted walking line from the chosen lot to the entry, labelled in yards.
function drawWalk() {
  parking.walk?.remove(); parking.walk = null;
  const lot = parking.lots.find(l => pkey([l.lat, l.lon]) === parking.selected);
  if (!lot || route.start !== "beach" || !route.points.length) return;
  const a = [lot.lat, lot.lon], b = route.points[0];
  parking.walk = L.polyline([a, b], { color: "#fff", weight: 3, dashArray: "1 8", lineCap: "round" }).addTo(state.map)
    .bindTooltip(`${fmt(distanceFt(a, b) / 3)} yd walk`, { permanent: true, direction: "center", className: "walk-label" });
}

// Street View inside the app needs a free Google Maps Embed API key; without one it opens in a new tab.
function showStreetView(p) {
  if (!GOOGLE_MAPS_EMBED_KEY) { window.open(streetViewUrl(p.lat, p.lon), "_blank", "noopener"); return; }
  const box = $("#sv-panel");
  box.innerHTML = `<div class="sv-head"><strong>${esc(p.name)}</strong><button class="x" aria-label="Close Street View">×</button></div>
    <iframe class="sv" allowfullscreen referrerpolicy="no-referrer-when-downgrade" src="${streetViewEmbed(GOOGLE_MAPS_EMBED_KEY, p.lat, p.lon)}"></iframe>`;
  box.querySelector(".x").onclick = () => show(box, false);
  show(box, true);
}

// ---------- Suggestions ----------
function applyParsed(prefs) {
  $$("#interest-boxes input").forEach(b => { b.checked = prefs.interests.has(b.value); });
  if (prefs.maxDepthFt) $("#suggest-depth").value = prefs.maxDepthFt;
  if (prefs.maxScootMin) $("#suggest-time").value = prefs.maxScootMin;
  if (prefs.area) $("#suggest-area").value = prefs.area;
}

async function runSuggest() {
  const el = $("#suggest-results");
  const prefs = {
    interests: new Set($$("#interest-boxes input:checked").map(b => b.value)),
    maxDepthFt: +$("#suggest-depth").value, maxScootMin: +$("#suggest-time").value,
    area: $("#suggest-area").value
  };
  if (!state.reefs) { el.innerHTML = `<p class="muted">Loading the wreck list…</p>`; await loadWrecks(); }
  const ratings = { [state.site.id]: state.rating };
  if (!state.coral) await loadCoral();
  const list = suggestDives({ sites: SITES, reefs: state.reefs || [], coral: state.coral, prefs, speedFtMin: parseFloat($("#route-speed").value) || 100, ratings });
  if (!list.length) { el.innerHTML = `<p class="muted">Nothing matched. Try a deeper limit, a longer scoot time or fewer interests.</p>`; return; }
  el.innerHTML = `<h2>Suggested dives</h2>` + list.map((s, i) => `
    <div class="suggestion">
      <div><strong>${esc(s.title)}</strong> <span class="pill">${esc(s.reasons.join(", "))}</span><br>
      <span class="small muted">${esc(s.detail)}</span></div>
      <button class="btn small" data-plan="${i}">Plan this</button>
    </div>`).join("") + `<p class="muted small">Conditions are only checked for the site you have selected. Always check the Conditions tab for your pick.</p>`;
  el.querySelectorAll("[data-plan]").forEach(b => b.onclick = () => planSuggestion(list[+b.dataset.plan]));
}

function planSuggestion(s) {
  $("#site-select").value = s.site.id;
  selectSite(s.site);
  if (s.target) { route.points = [[s.site.lat, s.site.lon], [s.target.lat, s.target.lon]]; route.names[pkey([s.target.lat, s.target.lon])] = s.title; }
  $("#return-mode").value = "retrace";
  $("#plan-name").value = s.title;
  redrawRoute();
  fitRoute();
  switchTab("route");
}

// Links from alert emails: ?site=breakers&date=2026-12-20&time=09:00 opens that day's conditions; ?alerts opens the alert settings.
function openDeepLink() {
  const site = SITES.find(s => s.id === urlParams.get("site"));
  const date = urlParams.get("date"), time = urlParams.get("time");
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= $("#dive-date").min && date <= $("#dive-date").max) $("#dive-date").value = date;
  if (time && /^\d{2}:\d{2}$/.test(time)) $("#dive-time").value = time;
  if (urlParams.has("alerts")) setTimeout(openAlerts, 300);
  if (urlParams.has("site") || urlParams.has("plan") || urlParams.has("alerts")) history.replaceState(null, "", location.pathname);
  const planId = urlParams.get("plan");
  if (planId) {
    store.listPlans().then(plans => {
      const p = plans.find(x => x.id === planId);
      if (!p) return flash("That dive plan isn't in your saved plans any more.");
      openPlan(p);
      if (date && date >= $("#dive-date").min && date <= $("#dive-date").max) $("#dive-date").value = date;
      if (time && /^\d{2}:\d{2}$/.test(time)) $("#dive-time").value = time;
      loadConditions(); renderWeek();
      switchTab("conditions");
    }).catch(() => {});
    return false;
  }
  if (!site) return false;
  $("#site-select").value = site.id;
  selectSite(site);
  switchTab("conditions");
  return true;
}

// ---------- Best days to dive (7-day windows) ----------
const weekCache = new Map(); // site key -> { at, week }
function windowPrefs() {
  const a = state.alerts;
  return a ? { minLevel: a.min_level, earliest: a.earliest_hour, latest: a.latest_hour, minHours: a.min_hours, days: a.dive_days } : DEFAULT_PREFS;
}
async function loadWeekStrip() {
  const site = state.site;
  if (!site) return;
  const key = `${site.id}:${site.lat.toFixed(3)},${site.lon.toFixed(3)}`;
  $("#week-site").textContent = `at ${site.name}`;
  let hit = weekCache.get(key);
  if (!hit || Date.now() - hit.at > 30 * 60e3) {
    $("#week").innerHTML = `<span class="muted small">Loading the 7-day forecast…</span>`;
    $("#week-detail").textContent = "";
    try { hit = { at: Date.now(), week: await loadWeek(site) }; weekCache.set(key, hit); }
    catch (err) { if (state.site === site) $("#week").innerHTML = `<div class="alert">Couldn't load the 7-day forecast (${esc(err.message)})</div>`; return; }
  }
  if (state.site !== site) return;
  state.week = hit.week;
  renderWeek();
}
function renderWeek() {
  if (!state.week || !state.site) return;
  const prefs = windowPrefs();
  const days = diveWindows(state.week, state.site, prefs);
  const sel = $("#dive-date").value;
  $("#week").innerHTML = days.map((d, i) => {
    const [wd, md] = dayLabel(d.date).split(", ");
    const t = d.window && d.score >= 0 && d.score < 2 ? hourLabel(d.window.start) : "";
    return `<button class="wday${d.date === sel ? " sel" : ""}${d.allowedDay ? "" : " off"}" data-i="${i}" title="${esc(d.level)}: ${esc(windowSummary(d, state.site))}">
      <span class="d">${esc(wd)}</span><span class="n">${esc(md.split(" ")[1])}</span><span class="dot ${d.level}"></span><span class="t">${t || "&nbsp;"}</span></button>`;
  }).join("");
  $$("#week .wday").forEach(b => b.onclick = () => pickWeekDay(days[+b.dataset.i]));
  const cur = days.find(d => d.date === sel);
  const good = days.filter(d => d.ok && d.allowedDay);
  let html = cur
    ? `<strong>${esc(dayLabel(cur.date))}: ${esc(cur.level)}.</strong> ${esc(windowSummary(cur, state.site))}.${cur.window && cur.score > 0 ? ` ${esc(cur.window.reasons.join("; "))}.` : ""}`
    : "";
  if (good.length && !(cur && cur.ok)) html += ` Best bet: <strong>${esc(dayLabel(good[0].date))}</strong>, ${esc(windowSummary(good[0], state.site))}.`;
  if (!good.length) html += ` <span class="muted">No ${prefs.minLevel === "Fair" ? "Good or Fair" : "Good"} window this week on your dive days.</span>`;
  if (state.week.errors?.length) html += ` <span class="muted">(Missing ${esc(state.week.errors.join(", "))})</span>`;
  $("#week-detail").innerHTML = html;
}
function pickWeekDay(d) {
  $("#dive-date").value = d.date;
  if (d.window) $("#dive-time").value = `${String(Math.floor(d.window.start)).padStart(2, "0")}:00`;
  loadConditions();
  renderWeek();
}

// ---------- Email alerts ----------
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
async function wireAlerts() {
  const f = $("#alerts-form");
  $("#alerts-sites").innerHTML = SITES.map(s => `<label class="chip"><input type="checkbox" name="site" value="${s.id}"> ${esc(s.name.replace(/ \(.*\)$/, ""))}</label>`).join("");
  $("#alerts-days").innerHTML = WEEKDAYS.map((d, i) => `<label class="chip"><input type="checkbox" name="day" value="${i}"> ${d.slice(0, 3)}</label>`).join("");
  const hours = Array.from({ length: 15 }, (_, i) => i + 5).map(h => `<option value="${h}">${hourLabel(h)}</option>`).join("");
  f.earliest_hour.innerHTML = f.latest_hour.innerHTML = hours;
  f.weekly_day.innerHTML = WEEKDAYS.map((d, i) => `<option value="${i}">${d}</option>`).join("");
  f.daily.onchange = () => { f.only_new.disabled = !f.daily.checked; };
  const pick = $("#alerts-plan-search");
  pick.oninput = pick.onchange = () => {
    const hit = (state.alertPlanChoices || []).find(c => c.label === pick.value);
    if (!hit) return;
    if (!state.alertPlanIds.includes(hit.id)) state.alertPlanIds.push(hit.id);
    pick.value = "";
    renderAlertPlans();
  };
  $("#btn-alerts").onclick = openAlerts;
  f.onsubmit = saveAlertsForm;
  try { state.alerts = await store.loadAlerts(); if (state.alerts) renderWeek(); } catch { /* table not set up yet; saving explains */ }
}
async function openAlerts() {
  const f = $("#alerts-form");
  const me = await store.currentUser();
  const a = state.alerts || {
    enabled: true, email: me?.demo ? "" : me?.email || "", sites: [state.site?.id].filter(id => SITES.some(s => s.id === id)),
    plan_ids: state.openPlan?.id ? [state.openPlan.id] : [],
    min_level: "Good", min_hours: 2, earliest_hour: 7, latest_hour: 16, dive_days: [0, 1, 2, 3, 4, 5, 6],
    daily: true, only_new: true, weekly: false, weekly_day: 4
  };
  state.alertPlanIds = [...(a.plan_ids || [])];
  state.alertPlanChoices = [];
  renderAlertPlans();
  store.listPlans().then(plans => {
    // Label each plan by name; add the entry and date only when two plans share a name.
    const count = {};
    plans.forEach(p => { count[p.name] = (count[p.name] || 0) + 1; });
    state.alertPlanChoices = plans.map(p => ({
      id: p.id, name: p.name,
      label: count[p.name] > 1 ? `${p.name} (${p.site?.name || "custom entry"}, ${p.dive_date})` : p.name
    }));
    $("#alerts-plan-list").innerHTML = state.alertPlanChoices.map(c => `<option value="${esc(c.label)}"></option>`).join("");
    renderAlertPlans();
  }).catch(() => {});
  f.enabled.checked = a.enabled; f.email.value = a.email || "";
  $$("#alerts-form [name=site]").forEach(c => c.checked = a.sites.includes(c.value));
  $$("#alerts-form [name=day]").forEach(c => c.checked = a.dive_days.includes(+c.value));
  for (const k of ["min_level", "min_hours", "earliest_hour", "latest_hour", "weekly_day"]) f[k].value = String(a[k]);
  f.daily.checked = a.daily; f.only_new.checked = a.only_new; f.only_new.disabled = !a.daily; f.weekly.checked = a.weekly;
  const msg = $("#alerts-msg");
  msg.textContent = store.demoMode ? "Demo mode: settings stay in this browser and no emails are sent." : "";
  msg.className = "msg note";
  $("#alerts-dialog").showModal();
}
function renderAlertPlans() {
  const ids = state.alertPlanIds || [];
  const byId = Object.fromEntries((state.alertPlanChoices || []).map(c => [c.id, c]));
  $("#alerts-plans").innerHTML = ids.map(id => {
    const c = byId[id];
    // A plan that was deleted (or not loaded yet) still shows, so it can be removed.
    const label = c ? c.label : (state.alertPlanChoices?.length ? "Deleted plan" : "Loading…");
    return `<span class="chip plan">${esc(label)}<button type="button" data-unplan="${esc(id)}" aria-label="Stop watching ${esc(label)}">×</button></span>`;
  }).join("");
  $$("#alerts-plans [data-unplan]").forEach(b => b.onclick = () => {
    state.alertPlanIds = state.alertPlanIds.filter(x => x !== b.dataset.unplan);
    renderAlertPlans();
  });
}
async function saveAlertsForm(e) {
  e.preventDefault();
  const f = e.target, msg = $("#alerts-msg");
  const a = {
    enabled: f.enabled.checked, email: f.email.value.trim(),
    sites: $$("#alerts-form [name=site]:checked").map(c => c.value),
    plan_ids: [...(state.alertPlanIds || [])],
    dive_days: $$("#alerts-form [name=day]:checked").map(c => +c.value),
    min_level: f.min_level.value, min_hours: +f.min_hours.value,
    earliest_hour: +f.earliest_hour.value, latest_hour: +f.latest_hour.value,
    daily: f.daily.checked, only_new: f.only_new.checked, weekly: f.weekly.checked, weekly_day: +f.weekly_day.value
  };
  const fail = t => { msg.textContent = t; msg.className = "msg err"; };
  if (a.enabled && !a.sites.length && !a.plan_ids.length) return fail("Pick at least one site or dive plan.");
  if (!a.dive_days.length) return fail("Pick at least one day you can dive.");
  if (a.latest_hour < a.earliest_hour) return fail("Latest entry is before the earliest.");
  if (a.enabled && !a.daily && !a.weekly) return fail("Pick nightly emails, a weekly outlook, or both.");
  try {
    await store.saveAlerts(a);
    state.alerts = a;
    renderWeek();
    msg.textContent = a.enabled ? "Saved. The nightly check runs just after midnight." : "Saved. Alerts are off.";
    msg.className = "msg ok";
  } catch (err) { fail(err.message); }
}

// ---------- Conditions ----------
async function loadConditions() {
  const site = state.site;
  if (!site) return;
  const { lat, lon, tideStation } = site;
  const date = $("#dive-date").value;
  $("#rating").innerHTML = `<span class="muted">Loading live data…</span>`;
  const [tides, weather, marine, alerts] = await Promise.allSettled([
    fetchTides(tideStation, date), fetchWeather(lat, lon, date), fetchMarine(lat, lon, date), fetchAlerts(lat, lon)
  ]);
  if (state.site !== site) return;
  state.data = {
    tides: tides.value, weather: weather.value, marine: marine.value, alerts: alerts.value,
    errors: [["NOAA tides", tides], ["wind forecast", weather], ["marine forecast", marine], ["NWS alerts", alerts]]
      .filter(([, r]) => r.status === "rejected").map(([src, r]) => `${src} (${r.reason.message})`)
  };
  renderConditions();
  renderRoute();
}

function selectedHourIndex() {
  const [h, m] = $("#dive-time").value.split(":").map(Number);
  return Math.min(23, h + (m >= 30 ? 1 : 0));
}
function hourAt(kind) { return state.data[kind]?.hours?.[selectedHourIndex()]; }
function diveDateTime() { return new Date(`${$("#dive-date").value}T${$("#dive-time").value}`); }
const timeStr = d => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function stat(k, v, s = "") { return `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`; }

function renderConditions() {
  if (!state.site) return;
  const { tides, weather, marine, alerts, errors = [] } = state.data;
  const w = hourAt("weather"), m = hourAt("marine");

  // Rating
  const r = rateConditions({ windKn: w?.windKn, gustKn: w?.gustKn, windDir: w?.windDir, waveFt: m?.waveFt, currentKn: m?.currentKn, alerts });
  state.rating = r.level;
  $("#rating").innerHTML = `<div class="badge ${r.level}">${r.level}</div><div><strong>At ${esc($("#dive-time").value)} entry</strong><ul>${r.reasons.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>`;

  // Stats
  const tNow = tides ? tideAt(tides, diveDateTime()) : null;
  $("#stats").innerHTML = [
    stat("Wind", `${fmt(w?.windKn)} kn`, `from ${compass(w?.windDir)}, gusts ${fmt(w?.gustKn)}`),
    stat("Seas", `${fmt(m?.waveFt, 1)} ft`, `${fmt(m?.wavePeriod)} s from ${compass(m?.waveDir)}`),
    stat("Current", `${fmt(m?.currentKn, 1)} kn`, `flowing ${compass(m?.currentDir)} (model)`),
    stat("Water", `${fmt(m?.waterF)}°F`, `air ${fmt(w?.airF)}°F`),
    stat("Tide", tNow ? `${fmt(tNow.height, 1)} ft` : "–", tNow ? `${tNow.rising ? "rising" : "falling"}, ${tNow.next.type.toLowerCase()} at ${timeStr(tNow.next.time)}` : ""),
    stat("Daylight", weather?.sunrise ? timeStr(new Date(weather.sunrise)) : "–", weather?.sunset ? `sunset ${timeStr(new Date(weather.sunset))}` : "")
  ].join("");

  // Alerts and errors
  $("#alerts").innerHTML =
    (alerts || []).map(a => `<div class="alert"><strong>${esc(a.event)}</strong><br>${esc(a.headline)}</div>`).join("") +
    errors.map(e => `<div class="alert">Couldn't load ${esc(e)}</div>`).join("");

  // Tides
  $("#tide-station").textContent = `NOAA ${state.site.tideName} (${state.site.tideStation})`;
  const day = $("#dive-date").value;
  $("#tides").innerHTML = tides
    ? tides.filter(t => localDateStr(t.time) === day).map(t =>
        `<li class="${tNow && t === tNow.next ? "now" : ""}"><span>${t.type}</span><span>${timeStr(t.time)}</span><span>${fmt(t.height, 1)} ft</span></li>`).join("")
      + (state.site.inlet ? `<li class="small muted">Inlet site: slack at the dive site lags the ocean station.</li>` : "")
    : `<li class="muted">No tide data</li>`;

  // Hourly table, daylight hours
  const sel = selectedHourIndex();
  let rows = "";
  for (let i = 6; i <= 19; i++) {
    const wh = weather?.hours?.[i], mh = marine?.hours?.[i];
    if (!wh && !mh) continue;
    const label = new Date(2000, 0, 1, i).toLocaleTimeString([], { hour: "numeric" });
    rows += `<tr class="${i === sel ? "sel" : ""}"><td>${label}</td><td>${fmt(wh?.windKn)} ${compass(wh?.windDir)}</td><td>${fmt(wh?.gustKn)}</td><td>${fmt(mh?.waveFt, 1)}</td><td>${fmt(mh?.currentKn, 1)} ${compass(mh?.currentDir)}</td><td>${fmt(wh?.rainPct)}%</td></tr>`;
  }
  $("#hourly").innerHTML = `<thead><tr><th>Time</th><th>Wind kn</th><th>Gust</th><th>Seas ft</th><th>Current kn</th><th>Rain</th></tr></thead><tbody>${rows}</tbody>`;
}

// ---------------- Planner ----------------
const NUM_FIELDS = Object.keys(DEFAULT_PLAN).filter(k => !TEXT_KEYS.includes(k));
function getPlanInputs() {
  const f = $("#plan-form"), out = {};
  for (const k of NUM_FIELDS) out[k] = parseFloat(f[k].value) || 0;
  for (const k of TEXT_KEYS) out[k] = f[k].value;
  return out;
}
function setPlanInputs(p) {
  const f = $("#plan-form");
  const v = { ...DEFAULT_PLAN, ...p };
  // Plans saved before the cylinder list (or a preset with edited numbers): match by size, else custom.
  const pre = cylinderById(v.cylId);
  if (!pre || Math.abs(pre.cuft - v.cylCuft) > 0.5 || pre.psi !== +v.cylRatedPsi) v.cylId = CYLINDERS.find(c => Math.abs(c.cuft - v.cylCuft) < 0.5 && c.psi === v.cylRatedPsi)?.id || "custom";
  for (const [k, val] of Object.entries(v)) if (f[k]) f[k].value = val;
  syncGearForm();
}
function fillCylinders() {
  const opt = c => `<option value="${c.id}">${c.name}</option>`;
  $("#cyl-select").innerHTML = `<optgroup label="Single">${CYLINDERS.filter(c => !c.doubles).map(opt).join("")}</optgroup>`
    + `<optgroup label="Doubles">${CYLINDERS.filter(c => c.doubles).map(opt).join("")}</optgroup>`
    + `<option value="custom">Custom…</option>`;
  $("#stage-cyl-select").innerHTML = CYLINDERS.filter(c => !c.doubles).map(opt).join("");
}
// Show the fields for the rig and reserve method, and lock size and pressure for a preset cylinder.
function syncGearForm() {
  const f = $("#plan-form"), ccr = f.rig.value === "ccr";
  f.dataset.rig = f.rig.value;
  f.dataset.reserve = f.reserveMode.value;
  f.dataset.stages = f.stageCount.value;
  const custom = f.cylId.value === "custom";
  f.cylCuft.readOnly = f.cylRatedPsi.readOnly = !custom;
  $("#lbl-gas").textContent = ccr ? "Bailout gas" : "Gas";
  $("#lbl-cyl").textContent = ccr ? "Bailout cylinder" : "Cylinder";
  $("#title-gas").textContent = ccr ? "Bailout" : "Gas";
  $("#title-reserve").textContent = ccr ? "Bailout plan" : "Reserve";
  $("#lbl-tow").textContent = ccr ? "Ride home (ft/min)" : "Tow speed (ft/min)";
}

// Farthest point of the drawn route from the start, its depth, and minutes to get there.
function routeFarthest() {
  if (route.points.length < 2) return null;
  const start = route.points[0];
  let best = null, t = 0;
  const speed = parseFloat($("#route-speed").value) || 100;
  route.points.forEach((q, i) => {
    if (i) t += distanceFt(route.points[i - 1], q) / speed;
    const ft = distanceFt(start, q);
    if (!best || ft > best.ft) best = { ft, min: t, depth: route.details[pkey(q)]?.depth ?? null, name: wpName(q) };
  });
  return best;
}

// The dive the Gear tab sizes for: the drawn route if there is one, else Distance out at scooter speed.
// A boat drop is a drift dive: you can surface anywhere, so it gets plain min gas (direct ascent).
function diveShape() {
  const drift = route.start === "boat";
  const p = { ...getPlanInputs(), drift };
  const r = route.legsInfo, far = routeFarthest();
  if (r && far && route.points.length > 1) {
    const opts = routeOptions();
    const depths = route.points.map(q => route.details[pkey(q)]?.depth).filter(d => d != null);
    return { source: "route", drift, outFt: far.ft, outMin: far.min, depthFt: depths.length ? Math.max(...depths) : p.depthFt,
      depthKnown: depths.length > 0, speedFtMin: opts.speedFtMin,
      totalMin: isFinite(r.totalCurrentMin) && opts.currentKn ? r.totalCurrentMin : opts.currentKn ? Infinity : r.totalStillMin };
  }
  return manualShape(p);
}

function renderPlan() {
  const p = getPlanInputs();
  const kn = p.dpvSpeedFtMin / FT_PER_MIN_PER_KNOT;
  $("#speed-hint").textContent = `${p.dpvSpeedFtMin} ft/min is about ${kn.toFixed(1)} kn or ${(kn * 1.1508).toFixed(1)} mph.`;
  const shape = diveShape();
  const need = requirements(p, shape);
  state.lastPlan = { inputs: p, results: need };
  const { gas, battery, pool } = need, ccr = need.ccr, res = gas.reserve;
  const D = Math.round(shape.depthFt);
  const cylName = cylinderById(p.cylId)?.name || `${fmt(p.cylCuft, 1)} cu ft`;
  const gasOf = o2 => (+o2 === 21 ? "Air" : `EAN${o2}`);
  const gauge = c => esc(gaugeReading(p, c));
  const hm = isFinite(res.homeMin) ? fmt(res.homeMin) + " min" : "not possible";
  const drift = !!shape.drift && res.kind !== "fixed";

  const scen = drift
    ? ccr
      ? `Boat drift dive: bail out at ${D} ft, ${fmt(p.problemMin)} min to sort it out, then ascend straight to the surface. One diver at ${fmt(p.stressSacCuftMin, 2)} cu ft/min.`
      : `Min gas for a boat drift dive: ${fmt(p.problemMin)} min solving the problem at ${D} ft, then a direct ascent to the surface (${fmt(res.ascentMin, 1)} min). Two divers on your gas at ${fmt(p.stressSacCuftMin, 2)} cu ft/min each. No tow to shore, so distance doesn't change it.`
    : ccr
    ? `Bail out at ${D} ft at the farthest point, ${fmt(p.problemMin)} min to sort it out, climb to ${fmt(res.scootDepthFt)} ft (${fmt(res.scootDepthFt / 33 + 1, 1)} ATA), ride to shore at ${fmt(p.towSpeedFtMin)} ft/min (${hm} with the current). One diver at ${fmt(p.stressSacCuftMin, 2)} cu ft/min.`
    : res.kind === "gue"
      ? `Min gas, sized for the farthest point from shore: ${fmt(p.problemMin)} min solving the problem at ${D} ft, climb to ${fmt(res.scootDepthFt)} ft (${fmt(res.scootDepthFt / 33 + 1, 1)} ATA), then your buddy's scooter tows you to shore there at ${fmt(p.towSpeedFtMin)} ft/min (${hm} with the current). Two divers on your gas at ${fmt(p.stressSacCuftMin, 2)} cu ft/min each.`
      : `Fixed ${fmt(p.reservePsi)} psi reserve.`;
  $("#reserve-sub").textContent = ccr ? "rebreather bailout" : res.kind === "gue" ? "min gas" : "";
  $("#reserve-hint").textContent = scen;
  $("#stage-hint").textContent = pool.n ? `${fmt(pool.n)}x ${pool.stageName} add ${fmt(pool.stage)} cu ft to your ${fmt(pool.back)} cu ft ${ccr ? "bailout" : "back gas"}. Gas is pooled; gauge readings assume you breathe the stage${pool.n > 1 ? "s" : ""} first.` : "";

  const src = drift
    ? shape.source === "route"
      ? `Your route from the boat drop: max ${D} ft${shape.depthKnown ? "" : " (Max depth field)"}, ${fmt(shape.totalMin)} min of scooting at ${fmt(shape.speedFtMin)} ft/min. Drift dive, so you can ascend anywhere.`
      : `No route drawn: ${fmt(p.plannedOutYd)} yd of scooting from the boat drop at ${D} ft, at ${fmt(p.dpvSpeedFtMin)} ft/min (${fmt(shape.totalMin)} min). Draw a route to use it instead.`
    : shape.source === "route"
    ? `Your route: farthest point ${fmt(shape.outFt / 3)} yd out, max ${D} ft${shape.depthKnown ? "" : " (Max depth field)"}, ${fmt(shape.totalMin)} min of scooting at ${fmt(shape.speedFtMin)} ft/min.`
    : `No route drawn: ${fmt(p.plannedOutYd)} yd out and back at ${D} ft, at ${fmt(p.dpvSpeedFtMin)} ft/min (${fmt(shape.totalMin)} min of scooting). Draw a route to use it instead.`;
  const card = (label, big, sub, ok) => `<div class="${ok === false ? "short" : ""}"><div class="muted small">${label}</div><div class="big">${big}</div><div class="small muted">${sub}</div></div>`;
  const carried = `${fmt(gas.haveCuft)} cu ft${pool.n ? ` (${esc(cylName)} + ${pool.n}x ${esc(pool.stageName)})` : ` in your ${esc(cylName)}`}`;
  const swim = groundSpeedsBack(p.swimSpeedFtMin, p);
  const kickMin = swim > 0 ? shape.outFt / swim : Infinity;

  $("#plan-results").innerHTML = `
    <h2>What this dive needs</h2>
    <p class="small muted">${esc(src)}</p>
    <div class="results-grid">
      ${ccr
        ? card("Bailout needed", `${fmt(gas.needCuft)} cu ft`, `you carry ${carried}, ${esc(gasOf(p.o2Pct))}`, gas.ok)
        : card("Gas needed", `${fmt(gas.needCuft)} cu ft`, `you carry ${carried}`, gas.ok)}
      ${card("Battery needed", `${fmt(battery.needMin)} min`, `of ${fmt(battery.usableMin)} min usable (${fmt(battery.burnMin)} min burn, ${fmt(p.batteryReservePct)}% reserve)`, battery.ok)}
      ${ccr || drift ? "" : card("At the farthest point", gas.atFarCuft > 0 ? `${fmt(gas.atFarCuft)} cu ft` : "Out of gas", `${gas.atFarCuft > 0 ? gauge(gas.atFarCuft) + "; " : ""}min gas there is ${fmt(gas.minGasFar)} cu ft (${gauge(gas.minGasFar)})`, gas.atFarCuft >= gas.minGasFar)}
      ${ccr ? "" : drift
        ? card("At the end of the dive", gas.endCuft > 0 ? `${fmt(gas.endCuft)} cu ft` : "Out of gas", gas.endCuft > 0 ? `${gauge(gas.endCuft)}; min gas is ${fmt(gas.endReserve)} cu ft (${gauge(gas.endReserve)})` : "before the planned end", gas.endCuft >= gas.endReserve)
        : card("Back at the exit", gas.endCuft > 0 ? `${fmt(gas.endCuft)} cu ft` : "Out of gas", gas.endCuft > 0 ? gauge(gas.endCuft) : "before you get back", gas.endCuft >= gas.endReserve)}
    </div>
    <table>
      ${ccr ? "" : `<tr><td>Gas use at ${D} ft</td><td>${fmt(gas.usePerMin, 2)} cu ft/min${drift ? "" : `, ${fmt(gas.toFarCuft)} cu ft to the farthest point`}, ${fmt(gas.diveCuft)} cu ft for the dive</td></tr>`}
      ${drift
        ? `<tr><td>${ccr ? "Bailout" : "Min gas"} (direct ascent from ${D} ft)</td><td>${fmt(res.cuft)} cu ft (${gauge(res.cuft)}), the same anywhere on the dive</td></tr>`
        : `<tr><td>${ccr ? "Bailout" : "Min gas"} for the farthest point</td><td>${fmt(res.cuft)} cu ft (${gauge(res.cuft)})</td></tr>
      ${ccr ? "" : `<tr><td>Reserve back at the exit</td><td>${fmt(gas.endReserve)} cu ft (${gauge(gas.endReserve)})</td></tr>`}
      <tr><td>Kick home alone from the farthest point</td><td>${isFinite(kickMin) ? fmt(kickMin) + " min" : "not possible against the current"}</td></tr>`}
    </table>
    ${need.warnings.map(w => `<div class="warn ${w.level}">${esc(w.text)}</div>`).join("")}
    ${!need.warnings.length ? `<div class="ok-note">You carry enough ${ccr ? "bailout" : "gas"} and battery for this dive.</div>` : ""}`;
}
function groundSpeedsBack(speed, p) {
  const c = p.currentKn * FT_PER_MIN_PER_KNOT;
  return { against_out: speed + c, with_out: speed - c, cross: speed > c ? Math.sqrt(speed * speed - c * c) : 0 }[p.currentMode] ?? speed;
}

// ---------------- Saved plans ----------------
// Everything about the plan on screen, in the shape it is saved in.
function currentPlanRecord() {
  const name = $("#plan-name").value.trim() || `${state.site.name} ${$("#dive-date").value}`;
  renderPlan(); // read the Gear tab as it is right now, not as of the last redraw
  const { inputs, results } = state.lastPlan;
  const w = hourAt("weather"), m = hourAt("marine");
  const r = route.legsInfo;
  const stops = route.points.map(p => ({ name: wpName(p) || null, depth: route.details[pkey(p)]?.depth ?? null }));
  return {
    name,
    // The entry actually used (dragged, suggested or boat drop), not just the beach picked in the dropdown.
    site: { id: state.site.id, name: startLabel(), lat: route.points[0]?.[0] ?? state.site.lat, lon: route.points[0]?.[1] ?? state.site.lon, area: state.site.id === "custom" ? null : state.site.name },
    dive_date: $("#dive-date").value,
    dive_time: $("#dive-time").value,
    inputs: {
      ...inputs,
      route: { points: route.points, names: route.names, start: route.start, parking: { custom: parking.custom, selected: parking.selected }, returnMode: $("#return-mode").value, speedFtMin: parseFloat($("#route-speed").value) || 100, stops },
      diver: getProfile()
    },
    results: r && route.points.length > 1
      ? { distanceFt: r.totalFt, turnMin: r.turnAt?.stillMin, scooterMin: r.totalStillMin, waypoints: route.points.length - 1 }
      : { distanceFt: results.shape.outFt, scooterMin: results.shape.totalMin, gasNeedCuft: results.gas.needCuft },
    conditions: { windKn: w?.windKn, windDir: w?.windDir, waveFt: m?.waveFt, currentKn: m?.currentKn, waterF: m?.waterF, rating: state.rating }
  };
}

function setOpenPlan(p) {
  state.openPlan = p && !p.shared ? p : null;
  $("#btn-save-plan").textContent = state.openPlan ? "Save changes" : "Save plan";
  show($("#btn-save-new"), !!state.openPlan);
}

async function saveCurrentPlan(asNew = false) {
  const msg = $("#save-msg");
  if (!state.site) { msg.className = "msg"; msg.textContent = "Choose an entry or add a stop first."; return; }
  const rec = currentPlanRecord();
  const id = asNew ? null : state.openPlan?.id;
  msg.className = "msg muted"; msg.textContent = "Saving…";
  try {
    const savedId = await store.savePlan(rec, id);
    setOpenPlan({ ...rec, id: savedId });
    msg.className = "msg ok"; msg.textContent = id ? "Changes saved." : "Saved to your plans.";
  } catch (err) { msg.className = "msg"; msg.textContent = err.message; }
}

async function refreshPlans() {
  const el = $("#plans-list");
  try {
    const plans = await store.listPlans();
    if (!plans.length) { el.innerHTML = `<p class="muted">No saved plans yet. Draw a route and save it from the Route tab.</p>`; return; }
    const mine = plans.filter(p => !p.shared), shared = plans.filter(p => p.shared);
    const item = p => `
      <div class="plan-item">
        <div><strong>${esc(p.name)}</strong>${p.shared ? ` <span class="tag">from ${esc(p.owner_name)}</span>` : p.share_token ? ` <span class="tag">link on</span>` : ""}<br>
          <span class="small muted">${esc(p.site?.name)} · ${esc(p.dive_date)} ${esc(p.dive_time)} · ${fmt(p.results?.distanceFt / 3)} yd, ${fmt(p.results?.scooterMin)} min scooting</span></div>
        <div class="actions">
          <button class="btn small" data-load="${esc(p.id)}">Open</button>
          <button class="btn small ghost" data-pdf="${esc(p.id)}" title="Printable sheet, save as PDF">PDF</button>
          ${p.shared
            ? `<button class="btn small ghost" data-leave="${esc(p.id)}" title="Remove from your list">Remove</button>`
            : `<button class="btn small ghost" data-share="${esc(p.id)}">Share</button>
               <button class="btn small ghost" data-del="${esc(p.id)}">Delete</button>`}
        </div>
      </div>`;
    el.innerHTML = `<div class="section-title">My plans</div>`
      + (mine.length ? mine.map(item).join("") : `<p class="muted small">None yet.</p>`)
      + (shared.length ? `<div class="section-title" style="margin-top:1.2rem">Shared with me</div>` + shared.map(item).join("") : "");
    const find = id => plans.find(p => String(p.id) === id);
    el.querySelectorAll("[data-load]").forEach(b => b.onclick = () => openPlan(find(b.dataset.load)));
    el.querySelectorAll("[data-pdf]").forEach(b => b.onclick = () => { const p = find(b.dataset.pdf); showSheet({ owner_name: state.userName, ...p }); });
    el.querySelectorAll("[data-share]").forEach(b => b.onclick = () => openShare(find(b.dataset.share)));
    el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      if (!confirm("Delete this plan? Buddies you shared it with lose it too.")) return;
      try { await store.deletePlan(b.dataset.del); } catch (err) { alert(err.message); }
      if (state.openPlan?.id === b.dataset.del) setOpenPlan(null);
      refreshPlans();
    });
    el.querySelectorAll("[data-leave]").forEach(b => b.onclick = async () => {
      if (!confirm("Remove this shared plan from your list?")) return;
      try { await store.leaveSharedPlan(b.dataset.leave); } catch (err) { alert(err.message); }
      refreshPlans();
    });
  } catch (err) { el.innerHTML = `<p class="msg">${esc(err.message)}</p>`; }
}

// ---------------- Sharing ----------------
const shareUrl = token => `${location.origin}${location.pathname}?share=${token}`;

async function openShare(p) {
  const dlg = $("#share-dialog");
  $("#share-name").textContent = p.name;
  $("#share-msg").textContent = "";
  $("#share-form").reset();
  $("#share-pdf").onclick = () => { dlg.close(); showSheet({ owner_name: state.userName, ...p }); };
  if (store.demoMode) {
    $("#share-msg").textContent = "Sharing needs accounts, which are off in demo mode. You can still save a PDF.";
    $("#share-form").classList.add("hidden"); $("#share-link").innerHTML = "";
    return dlg.showModal();
  }
  $("#share-form").classList.remove("hidden");

  const renderBuddies = async () => {
    const ul = $("#share-buddies");
    try {
      const list = await store.planBuddies(p.id);
      ul.innerHTML = list.map(b => `<li><span><strong>${esc(b.name)}</strong> <span class="muted small">${esc(b.email)}</span></span>
        <button class="btn small ghost" data-unshare="${esc(b.user_id)}">Stop sharing</button></li>`).join("");
      ul.querySelectorAll("[data-unshare]").forEach(btn => btn.onclick = async () => {
        await store.unshareWithBuddy(p.id, btn.dataset.unshare); renderBuddies();
      });
    } catch (err) { ul.innerHTML = `<li class="msg">${esc(err.message)}</li>`; }
  };
  const renderLink = () => {
    const box = $("#share-link");
    if (p.share_token) {
      box.innerHTML = `<input readonly value="${esc(shareUrl(p.share_token))}"><button class="btn small" id="link-copy">Copy</button><button class="btn small ghost" id="link-off">Turn off</button>`;
      box.querySelector("input").onclick = e => e.target.select();
      $("#link-copy").onclick = async () => { await navigator.clipboard?.writeText(shareUrl(p.share_token)); $("#link-copy").textContent = "Copied"; };
      $("#link-off").onclick = async () => { p.share_token = await store.setShareLink(p.id, false); renderLink(); refreshPlans(); };
    } else {
      box.innerHTML = `<button class="btn small ghost" id="link-on">Create link</button>`;
      $("#link-on").onclick = async () => {
        try { p.share_token = await store.setShareLink(p.id, true); renderLink(); refreshPlans(); }
        catch (err) { $("#share-msg").textContent = err.message; }
      };
    }
  };

  $("#share-form").onsubmit = async e => {
    e.preventDefault();
    const email = e.target.email.value, msg = $("#share-msg");
    try {
      const res = await store.shareWithBuddy(p.id, email);
      const text = {
        shared: [true, `Shared. It's in their Saved tab under "Shared with me".`],
        self: [false, "That's your own email."],
        no_account: [false, "No member has that email. Invite them first, or send them a link below."],
        not_yours: [false, "You can only share your own plans."]
      }[res] || [false, String(res)];
      msg.className = text[0] ? "msg ok" : "msg"; msg.textContent = text[1];
      if (res === "shared") { e.target.reset(); renderBuddies(); }
    } catch (err) { msg.className = "msg"; msg.textContent = err.message; }
  };
  renderBuddies(); renderLink();
  dlg.showModal();
}

// ---------------- Plan sheet (print / PDF) ----------------
function showSheet(plan, { shareView = false } = {}) {
  const url = plan.share_token ? shareUrl(plan.share_token) : "";
  $("#sheet-body").innerHTML = sheetHTML(plan, { url });
  show($("#sheet-close"), !shareView);
  show($("#sheet-open-app"), shareView);
  show($("#sheet-view"), true);
  document.body.classList.add("sheet-open");
  document.title = `${plan.name} · DPV plan`;
}
function hideSheet() {
  show($("#sheet-view"), false);
  document.body.classList.remove("sheet-open");
  document.title = "SoFlo DPV Dive Planner";
}
function wireSheet() {
  $("#sheet-close").onclick = hideSheet;
  $("#sheet-print").onclick = () => window.print();
}

async function showSharedLink(token) {
  show($("#auth-view"), false);
  try {
    const plan = await store.getSharedPlan(token);
    if (!plan) {
      $("#sheet-body").innerHTML = `<article class="sheet"><h1>This plan isn't shared anymore</h1><p class="muted">Ask the diver for a new link.</p></article>`;
      show($("#sheet-view"), true); show($("#sheet-close"), false); show($("#sheet-print"), false); show($("#sheet-open-app"), true);
      document.body.classList.add("sheet-open");
      return;
    }
    showSheet(plan, { shareView: true });
    // Signed-in members can keep their own copy.
    const user = store.demoMode ? null : await store.currentUser();
    if (user && await store.isMember().catch(() => false)) {
      const btn = $("#sheet-copy");
      show(btn, true);
      btn.onclick = async () => {
        const { id, owner_name, created_at, updated_at, ...rest } = plan;
        try { await store.savePlan(rest); btn.textContent = "Saved to your plans"; btn.disabled = true; }
        catch (err) { alert(err.message); }
      };
    }
  } catch (err) {
    $("#sheet-body").innerHTML = `<article class="sheet"><h1>Couldn't load this plan</h1><p class="msg">${esc(err.message)}</p></article>`;
    show($("#sheet-view"), true); show($("#sheet-print"), false);
  }
}

// ---------------- My defaults ----------------
function ensureGasOption(o2) {
  const sel = $("#plan-form").o2Pct;
  if (o2 && ![...sel.options].some(o => +o.value === +o2)) sel.add(new Option(+o2 === 21 ? "Air" : `EAN${o2}`, o2));
}
async function loadDefaults() {
  try {
    const s = await store.loadSettings();
    // A plan opened while the defaults were loading keeps its own gear.
    if (!s || state.planOpened) return;
    if (s.plan) {
      ensureGasOption(s.plan.o2Pct);
      const picked = Object.fromEntries(DEFAULT_KEYS.filter(k => s.plan[k] != null).map(k => [k, s.plan[k]]));
      setPlanInputs({ ...getPlanInputs(), ...picked });
    }
    if (s.routeSpeed) $("#route-speed").value = s.routeSpeed;
    if (s.profile) setProfile(s.profile);
    renderPlan(); renderRoute();
  } catch (err) {
    const m = $("#defaults-msg"); m.className = "msg"; m.textContent = err.message;
  }
}
async function saveDefaults() {
  const m = $("#defaults-msg");
  const inputs = getPlanInputs();
  const settings = {
    plan: Object.fromEntries(DEFAULT_KEYS.map(k => [k, inputs[k]])),
    routeSpeed: parseFloat($("#route-speed").value) || 100,
    profile: getProfile()
  };
  m.className = "msg muted"; m.textContent = "Saving…";
  try { await store.saveSettings(settings); m.className = "msg ok"; m.textContent = "Saved. These load every time you sign in."; }
  catch (err) { m.className = "msg"; m.textContent = err.message; }
}

function openPlan(p) {
  const site = SITES.find(s => s.id === p.site?.id) || customSite(p.site.lat, p.site.lon);
  $("#site-select").value = site.id;
  const today = localDateStr();
  $("#dive-date").value = p.dive_date >= today ? p.dive_date : today;
  $("#dive-time").value = p.dive_time || "09:00";
  $("#plan-name").value = p.name;
  setOpenPlan(p);
  if (p.shared) flash(`Opened ${p.owner_name}'s plan. Saving makes your own copy.`);
  const { route: rt, diver, ...inputs } = p.inputs || {};
  state.planOpened = true;
  ensureGasOption(inputs.o2Pct);
  setPlanInputs(inputs);
  if (diver) setProfile(diver);
  selectSite(site);
  if (rt?.points?.length) {
    route.points = rt.points;
    route.names = rt.names || {};
    route.start = rt.start || "beach";
    parking.custom = rt.parking?.custom || [];
    parking.selected = rt.parking?.selected || null;
    parking.key = "";
    $$("[data-start]").forEach(b => b.classList.toggle("active", b.dataset.start === route.start));
    show($("#getting-there"), route.start === "beach");
    $("#return-mode").value = rt.returnMode || "retrace";
    $("#route-speed").value = rt.speedFtMin || 100;
    redrawRoute();
    fitRoute();
  }
  renderPlan();
  switchTab("route");
}

// ---------------- Boot ----------------
async function boot() {
  wireAuth();
  wireSheet();
  await store.initStore();
  if (shareParam) return showSharedLink(shareParam);
  if (store.demoMode) {
    show($("#demo-banner"), true);
    show($("#btn-signout"), false);
    showApp(await store.currentUser());
    return;
  }
  store.onAuthChange(async (event, user) => {
    if (event === "PASSWORD_RECOVERY") return showAuth("setpw");
    if (event === "SIGNED_OUT") return showAuth("signin");
    if (user && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) {
      if (hashType === "invite" || hashType === "recovery") return showAuth("setpw");
      if (!state.appStarted) enterApp(user);
    }
  });
  const user = await store.currentUser();
  if (!user) showAuth(inviteParam ? "signup" : "signin");
}
boot();
