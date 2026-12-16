import { SITES, customSite } from "./sites.js";
import { fetchTides, fetchWeather, fetchMarine, fetchAlerts, tideAt, compass, rateConditions } from "./data.js";
import { planDive, DEFAULT_PLAN, FT_PER_MIN_PER_KNOT } from "./planner.js";
import * as store from "./store.js";
import { drawSeafloor, DIVER_SVG, playExit } from "./login-scene.js";
import { makeBaseLayers, makeReefLayer, makeBathyLayer, loadArtificialReefs, loadCoralData, loadInterventionSites, commonCoralName, habitatAt, habitatsAlong, depthAt, distToSegmentFt } from "./layers.js";
import { buildLegs, compassWord, DEFAULT_VARIATION_W, optimizeOrder, detourOptions } from "./route.js";
import { distanceFt } from "./geo.js";
import { findParking, directionsUrl, streetViewUrl, streetViewEmbed } from "./parking.js";
import { INTERESTS, parseRequest, suggestDives } from "./suggest.js";
import { GOOGLE_MAPS_EMBED_KEY } from "./config.js";

// Read the auth redirect type before Supabase consumes the URL hash.
let hashType = new URLSearchParams(location.hash.slice(1)).get("type");
const inviteParam = new URLSearchParams(location.search).get("invite");

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const show = (el, on = true) => el.classList.toggle("hidden", !on);
const fmt = (v, d = 0) => (v == null || !isFinite(v) ? "–" : Number(v).toFixed(d));
const ftToYd = ft => ft / 3;

const state = { site: SITES[0], data: {}, map: null, marker: null, appStarted: false, lastPlan: null };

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

const route = { points: [], names: {}, markers: [], line: null, drawing: false, legsInfo: null, details: {}, things: [] };
const pkey = p => p.map(v => v.toFixed(5)).join(",");
const wpName = p => route.names[pkey(p)];
let reefsLayer, wreckLayer, parkingLayer, coralLayer;

function startApp() {
  const sel = $("#site-select");
  sel.innerHTML = SITES.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("") + `<option value="custom" disabled>Custom spot (from map)</option>`;
  sel.onchange = () => selectSite(SITES.find(s => s.id === sel.value));

  const today = new Date();
  const max = new Date(); max.setDate(today.getDate() + 7);
  Object.assign($("#dive-date"), { value: localDateStr(today), min: localDateStr(today), max: localDateStr(max) });

  $$(".tab").forEach(b => b.onclick = () => switchTab(b.dataset.tab));

  // Map and layers
  const bases = makeBaseLayers();
  state.map = L.map("map", { layers: [bases.Satellite], zoomControl: false }).setView([26.5, -80.05], 10);
  L.control.zoom({ position: "bottomright" }).addTo(state.map);
  reefsLayer = makeReefLayer().addTo(state.map);
  const bathy = makeBathyLayer();
  wreckLayer = L.layerGroup().addTo(state.map);
  parkingLayer = L.layerGroup().addTo(state.map);
  coralLayer = L.layerGroup().addTo(state.map);
  L.control.layers(bases, {
    "Reef habitat (FWC Unified Reef Map)": reefsLayer,
    "Bathymetry (NOAA NCEI)": bathy,
    "Wrecks & artificial reefs (FWC)": wreckLayer,
    "Corals": coralLayer,
    "Parking (OpenStreetMap)": parkingLayer
  }, { collapsed: true, position: "topright" }).addTo(state.map);
  L.control.scale({ imperial: true, metric: false }).addTo(state.map);

  SITES.forEach(s => L.circleMarker([s.lat, s.lon], { radius: 7, color: "#fff", weight: 2, fillColor: "#0a6e8a", fillOpacity: 1 })
    .addTo(state.map).bindTooltip(s.name).on("click", e => { L.DomEvent.stop(e); sel.value = s.id; selectSite(s); }));
  state.map.on("click", onMapClick);
  loadWrecks();
  loadCoral();

  // Route toolbar
  $("#btn-draw").onclick = () => setDrawing(!route.drawing);
  $("#btn-undo").onclick = () => { if (route.points.length > 1) { route.points.pop(); redrawRoute(); } };
  $("#btn-clear").onclick = () => { route.points = route.points.slice(0, 1); redrawRoute(); };
  $("#btn-optimize").onclick = () => { optimizeRoute(); redrawRoute(); };
  $("#btn-locate").onclick = useMyLocation;
  $("#return-mode").onchange = redrawRoute;
  $("#route-speed").oninput = renderRoute;

  $("#btn-refresh").onclick = loadConditions;
  $("#dive-time").onchange = () => { renderConditions(); renderRoute(); };
  $("#dive-date").onchange = loadConditions;

  // Gas & battery planner
  const form = $("#plan-form");
  setPlanInputs(DEFAULT_PLAN);
  form.oninput = () => { renderPlan(); renderRoute(); };
  $("#btn-use-current").onclick = () => {
    const m = hourAt("marine");
    if (!m) return;
    form.currentKn.value = m.currentKn.toFixed(1);
    renderPlan();
  };
  $("#btn-save-plan").onclick = saveCurrentPlan;
  $("#btn-print").onclick = () => window.print();

  // Suggestions
  $("#interest-boxes").innerHTML = Object.entries(INTERESTS)
    .map(([k, v]) => `<label class="chip"><input type="checkbox" value="${k}"> ${esc(v)}</label>`).join("");
  $("#suggest-text").oninput = e => applyParsed(parseRequest(e.target.value));
  $("#suggest-form").onsubmit = e => { e.preventDefault(); runSuggest(); };

  wireSearch();
  buildSearchIndex();
  selectSite(SITES[0]);
  renderPlan();
  refreshPlans();
}

function switchTab(name) {
  $$(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  for (const t of ["route", "conditions", "planner", "suggest", "plans"]) show($(`#tab-${t}`), t === name);
  if (name === "plans") refreshPlans();
}

function selectSite(site, { keepRoute = false } = {}) {
  state.site = site;
  $("#route-site").textContent = `from ${site.name}`;
  if (!keepRoute) { route.points = [[site.lat, site.lon]]; redrawRoute(); }
  state.map.setView([site.lat, site.lon], Math.max(state.map.getZoom(), 15));
  $("#site-notes").textContent = site.notes;
  $("#site-links").innerHTML =
    `<a target="_blank" rel="noopener" href="https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${site.tideStation}">NOAA tide station</a> · ` +
    `<a target="_blank" rel="noopener" href="https://www.ndbc.noaa.gov/station_page.php?station=${site.buoy}">Live buoy ${site.buoy.toUpperCase()}</a> · ` +
    `<a target="_blank" rel="noopener" href="https://forecast.weather.gov/MapClick.php?lat=${site.lat}&lon=${site.lon}">NWS forecast</a>`;
  loadConditions();
  loadParking(site);
}

// ---------- Map clicks ----------
async function onMapClick(e) {
  const p = [e.latlng.lat, e.latlng.lng];
  if (route.drawing) { route.points.push(p); redrawRoute(); return; }
  const pop = L.popup().setLatLng(e.latlng).setContent(`<div class="small">Looking up depth and reef type…</div>`).openOn(state.map);
  const [depth, hab] = await Promise.all([depthAt(...p), habitatAt(...p).catch(() => null)]);
  const div = document.createElement("div");
  div.className = "small";
  div.innerHTML = `<strong>${depth != null ? `${Math.round(depth)} ft deep` : "Depth unavailable"}</strong><br>
    ${hab ? `${esc(hab.cls)}${hab.detail && hab.detail !== hab.cls ? ` (${esc(hab.detail)})` : ""}${hab.zone ? `<br><span class="muted">${esc(hab.zone)}</span>` : ""}` : `<span class="muted">No reef map data here</span>`}
    <br><button class="btn small" style="margin-top:.4rem" data-add>➕ Add to route</button>
    <button class="btn small ghost" style="margin-top:.4rem" data-entry>Use as entry point</button>`;
  div.querySelector("[data-add]").onclick = () => { state.map.closePopup(); addToRoute(p, hab?.cls ? `${hab.cls}` : null); };
  div.querySelector("[data-entry]").onclick = () => {
    state.map.closePopup();
    $("#site-select").value = "custom";
    selectSite(customSite(...p));
  };
  pop.setContent(div);
}

function setDrawing(on) {
  route.drawing = on;
  $("#btn-draw").textContent = on ? "Done" : "Draw";
  $("#btn-draw").classList.toggle("active", on);
  $("#map").classList.toggle("drawing", on);
  $("#draw-hint").textContent = on ? "Tap the map to add waypoints." : "";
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
    const vessel = /vessel/i.test(r.type);
    r.marker = L.circleMarker([r.lat, r.lon], {
      radius: r.noaa ? 5 : vessel ? 6 : 4, weight: 1.5, color: "#fff",
      fillColor: r.noaa ? "#6b4f3a" : vessel ? "#d9480f" : "#f59f00", fillOpacity: .95
    }).bindPopup(() => popupWithAdd(`<div class="pop-title">${esc(r.name)}</div><div class="pop-sub">${esc(r.material || r.type)}</div>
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
  if (!route.points.length) route.points = [[state.site.lat, state.site.lon]];
  if (route.points.some(q => pkey(q) === pkey(p))) return;
  route.points.push(p);
  if (name) route.names[pkey(p)] = name;
  optimizeRoute();
  redrawRoute();
  switchTab("route");
  flash(`Added ${name || "waypoint"} and re-ordered the route for the shortest scoot.`);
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
    const size = c.count > 9 ? 26 : c.count > 1 ? 22 : 14;
    c.marker = L.marker([c.lat, c.lon], {
      icon: L.divIcon({ className: "coral-pin", html: c.count > 1 ? String(c.count) : "", iconSize: [size, size] }),
      title: c.name
    }).bindPopup(() => popupWithAdd(coralPopupHtml(c), [c.lat, c.lon], c.name), { maxWidth: 320 }).addTo(coralLayer);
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
  for (const s of SITES) items.push({ name: s.name, kind: "Beach entry", go: () => { $("#site-select").value = s.id; selectSite(s); } });
  for (const r of state.reefs || []) {
    if (r.name === "Wreck" && !r.depthFt) continue;
    const kind = /vessel/i.test(r.type) ? "Wreck" : "Artificial reef";
    items.push({ name: r.name, kind: `${kind}${r.depthFt ? ` · ${fmt(r.depthFt)} ft` : ""}`, go: () => openMarker(r.marker, [r.lat, r.lon]) });
  }
  for (const c of state.coralClusters || []) {
    for (const nm of [...c.mon.map(m => m.name), ...c.treat.map(t => t.site)]) items.push({ name: nm, kind: "Corals", go: () => openMarker(c.marker, [c.lat, c.lon]) });
  }
  state.searchItems = items;
}

function openMarker(marker, p) {
  state.map.flyTo(p, Math.max(state.map.getZoom(), 17), { duration: .8 });
  if (marker) state.map.once("moveend", () => {
    const layer = [wreckLayer, coralLayer].find(g => g.hasLayer(marker));
    if (layer && !state.map.hasLayer(layer)) layer.addTo(state.map);
    marker.openPopup();
  });
}

function wireSearch() {
  const input = $("#search"), box = $("#search-results");
  let results = [], on = 0;
  const norm = t => t.toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, "");
  const render = () => {
    box.innerHTML = results.map((r, i) => `<button class="${i === on ? "on" : ""}" data-i="${i}"><span>${esc(r.name)}</span><span class="k">${esc(r.kind)}</span></button>`).join("");
    show(box, results.length > 0);
    box.querySelectorAll("button").forEach(b => b.onmousedown = e => { e.preventDefault(); pick(+b.dataset.i); });
  };
  const pick = i => { const r = results[i]; if (!r) return; input.value = r.name; show(box, false); input.blur(); r.go(); };
  input.oninput = () => {
    const q = norm(input.value.trim());
    if (q.length < 2) { results = []; render(); return; }
    const words = q.split(" ").filter(Boolean);
    results = (state.searchItems || [])
      .map(it => ({ it, n: norm(it.name) }))
      .filter(x => words.every(w => x.n.includes(w)))
      .sort((a, b) => (b.n.startsWith(q) - a.n.startsWith(q)) || a.n.length - b.n.length)
      .slice(0, 8).map(x => x.it);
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
function redrawRoute() {
  route.markers.forEach(m => m.remove());
  route.line?.remove(); route.backLine?.remove();
  route.markers = route.points.map((p, i) => {
    const m = L.marker(p, {
      draggable: i > 0,
      icon: L.divIcon({ className: "wp", html: `<span>${i === 0 ? "E" : i}</span>`, iconSize: [26, 26] })
    }).addTo(state.map);
    if (wpName(p)) m.bindTooltip(wpName(p), { direction: "top", offset: [0, -12] });
    if (i > 0) {
      m.on("dragend", () => {
        const np = [m.getLatLng().lat, m.getLatLng().lng], old = pkey(route.points[i]);
        if (route.names[old]) { route.names[pkey(np)] = route.names[old]; delete route.names[old]; }
        route.points[i] = np; redrawRoute();
      });
      m.on("contextmenu", () => { route.points.splice(i, 1); redrawRoute(); });
    }
    return m;
  });
  if (route.points.length > 1) {
    route.line = L.polyline(route.points, { color: "#22d3ee", weight: 4 }).addTo(state.map);
    const mode = $("#return-mode").value;
    if (mode === "direct") route.backLine = L.polyline([route.points.at(-1), route.points[0]], { color: "#22d3ee", weight: 3, dashArray: "6 8" }).addTo(state.map);
  }
  renderRoute();
  fetchRouteDetails();
}

let detailsTimer;
function fetchRouteDetails() {
  clearTimeout(detailsTimer);
  detailsTimer = setTimeout(async () => {
    const pts = route.points.slice();
    const key = p => p.map(v => v.toFixed(5)).join(",");
    await Promise.all(pts.map(async p => {
      const k = key(p);
      if (route.details[k]) return;
      const [depth, hab] = await Promise.all([depthAt(...p), habitatAt(...p).catch(() => null)]);
      route.details[k] = { depth, hab };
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
    sumEl.innerHTML = `<p class="empty">Tap a wreck, coral or reef on the map and choose <strong>Add to route</strong>, search above the map, or use <strong>Draw</strong> to place waypoints by hand.</p>`;
    return;
  }
  const opts = routeOptions();
  const r = buildLegs(route.points, opts);
  route.legsInfo = r;
  const key = p => p.map(v => v.toFixed(5)).join(",");
  const det = p => route.details[key(p)] || {};
  const depths = route.points.map(p => det(p).depth).filter(d => d != null);
  const maxDepth = depths.length ? Math.max(...depths) : null;

  // Things to see near the route: wrecks/artificial reefs within 300 ft of any leg.
  const near = [];
  for (const reef of state.reefs || []) {
    let best = Infinity;
    for (const leg of r.legs) best = Math.min(best, distToSegmentFt([reef.lat, reef.lon], leg.from, leg.to));
    if (best <= 300) near.push({ reef, off: best });
  }
  near.sort((a, b) => a.off - b.off);
  route.things = near;
  const minOff = pt => Math.min(...r.legs.map(leg => distToSegmentFt([pt.lat, pt.lon], leg.from, leg.to)));
  const acroNear = (state.coral?.acropora || []).filter(a => minOff(a) <= 300);
  const monNear = (state.coral?.monitoring || []).filter(m => minOff(m) <= 500);
  const treatNear = (state.intervention || []).filter(t => minOff(t) <= 300);

  // Compare to battery and gas from the planner tab.
  const p = getPlanInputs();
  const batteryUsable = p.burnTimeMin * (1 - p.batteryReservePct / 100);
  const scootMin = isFinite(r.totalCurrentMin) && opts.currentKn ? r.totalCurrentMin : r.totalStillMin;
  const ata = (maxDepth ?? p.depthFt) / 33 + 1;
  const gasPsi = p.sacCuftMin * ata * (p.cylRatedPsi / p.cylCuft) * scootMin;
  const endPsi = p.startPsi - gasPsi;
  const warn = [];
  if (scootMin > batteryUsable) warn.push(`Route needs ${Math.round(scootMin)} min of scooting but you only have ${Math.round(batteryUsable)} min before your battery reserve.`);
  if (endPsi < p.reservePsi) warn.push(`At ${Math.round(maxDepth ?? p.depthFt)} ft this route would bring you back with about ${Math.round(endPsi)} psi, under your ${p.reservePsi} psi reserve.`);
  if (!isFinite(r.totalCurrentMin) && opts.currentKn) warn.push("Some legs point into a current your scoot speed can't beat.");

  sumEl.innerHTML = `
    <div class="results-grid">
      <div><div class="kpi-label">Total distance</div><div class="big">${fmt(r.totalFt / 3)} yd</div></div>
      <div><div class="kpi-label">Scoot time at ${opts.speedFtMin} ft/min</div><div class="big">${fmt(r.totalStillMin)} min</div>
        <div class="small muted">${opts.currentKn ? `${isFinite(r.totalCurrentMin) ? fmt(r.totalCurrentMin) + " min" : "not possible"} with ${fmt(opts.currentKn, 1)} kn current flowing ${compass(opts.currentDirTo)}` : ""}</div></div>
      <div><div class="kpi-label">Turn around</div><div class="big">${r.turnAt ? fmt(r.turnAt.stillMin) : "–"} min</div><div class="small muted">at waypoint ${route.points.length - 1}</div></div>
      <div><div class="kpi-label">Max depth</div><div class="big">${maxDepth != null ? fmt(maxDepth) + " ft" : "–"}</div><div class="small muted">${depths.length < route.points.length ? "loading or unavailable" : "NOAA NCEI bathymetry"}</div></div>
    </div>
    ${warn.map(w => `<div class="warn">${esc(w)}</div>`).join("")}`;

  const n = route.points.length - 1;
  const label = i => {
    if (i === 0 || r.path[i] === route.points[0]) return "Entry";
    const wi = i <= n ? i : 2 * n - i, nm = wpName(r.path[i]);
    return `WP ${wi}${nm ? ` <span class="muted">(${esc(nm)})</span>` : ""}`;
  };
  legsEl.innerHTML = r.legs.map((L_, i) => {
    const d = det(L_.to);
    const meta = [`${fmt(L_.distanceFt)} ft`, d.depth != null ? `${fmt(d.depth)} ft deep` : null, d.hab?.cls].filter(Boolean).map(esc).join(" · ");
    return `<li class="${L_.returning ? "ret" : ""}">
      <div class="leg-head"><span class="leg-n">${i + 1}</span>
        <span class="leg-hdg">${String(Math.round(L_.bearingMag)).padStart(3, "0")}°<small>mag · ${compassWord(L_.bearingMag)}</small></span>
        <span class="leg-time">${fmt(L_.stillMin, 1)} min<small>at ${fmt(L_.startMin + L_.stillMin, 1)}</small></span></div>
      <div class="leg-to">to ${label(i + 1)}</div>
      <div class="leg-meta">${meta}</div></li>`;
  }).join("");

  const habs = route.habitats || [];
  thingsEl.innerHTML = `<h2>Things to see</h2><ul class="things">` +
    (near.length ? near.slice(0, 8).map(x => `<li><strong>${esc(x.reef.name)}</strong>: ${esc(x.reef.material || x.reef.type)}${x.reef.depthFt ? `, ${fmt(x.reef.depthFt)} ft` : ""}, ${fmt(x.off)} ft off your route</li>`).join("") : "") +
    (acroNear.length ? `<li><strong>${acroNear.length} staghorn/elkhorn coral sighting${acroNear.length > 1 ? "s" : ""}</strong> recorded within 300 ft of your route. Look, don't touch; they're threatened species.</li>` : "") +
    treatNear.slice(0, 4).map(t => `<li><strong>${esc(t.site)}</strong>: coral disease treatment site, ${t.treatments} treatment${t.treatments > 1 ? "s" : ""} for stony coral tissue loss disease (${esc(t.years)}) on colonies such as ${esc(t.species.slice(0, 2).map(sp => commonCoralName(sp).split(" (")[0]).join(" and "))}. Look for the numbered tags.</li>`).join("") +
    monNear.map(m => `<li><strong>${esc(m.name)}</strong>: long-term coral monitoring site. Avoid the pins and transect markers.</li>`).join("") +
    (habs.length ? `<li>Bottom types you'll cross: ${habs.map(esc).join(", ")}</li>` : "") +
    (!near.length && !habs.length && !acroNear.length && !monNear.length && !treatNear.length ? `<li class="muted">Nothing mapped along this route yet.</li>` : "") +
    `</ul>` + detourHtml(r) + `<p class="muted small">Headings are magnetic (about ${DEFAULT_VARIATION_W}° W variation). Times assume a constant ${opts.speedFtMin} ft/min. Right-click (long-press) a waypoint to delete it.</p>`;
  wireDetours();
}

// Points of interest near the route that are worth a short detour.
function detourHtml(r) {
  const b = L.latLngBounds(route.points).pad(0.6);
  const inRoute = new Set(route.points.map(pkey));
  const pois = [];
  for (const x of state.reefs || []) pois.push({ p: [x.lat, x.lon], name: x.name, kind: x.noaa ? "Wreck" : /vessel/i.test(x.type) ? "Wreck" : "Artificial reef" });
  for (const c of state.coralClusters || []) pois.push({ p: [c.lat, c.lon], name: c.name, kind: "Corals" });
  const cand = pois.filter(x => b.contains(x.p) && !inRoute.has(pkey(x.p)));
  const opts = detourOptions(route.points, cand, routeOptions(), 6);
  // One suggestion per kind+name so a cluster of sightings doesn't flood the list.
  const seen = new Set(), list = [];
  for (const d of opts) { const k = d.kind + d.name; if (!seen.has(k)) { seen.add(k); list.push(d); } if (list.length >= 6) break; }
  route.detours = list;
  if (!list.length) return "";
  return `<h2>Worth a detour</h2><ul class="things">` + list.map((d, i) =>
    `<li><strong>${esc(d.name)}</strong> <span class="pill">${esc(d.kind)}</span> adds about ${fmt(d.extraMin, 1)} min
     <button class="btn small ghost" data-detour="${i}">Add</button></li>`).join("") + `</ul>`;
}

function wireDetours() {
  $$("[data-detour]").forEach(b => b.onclick = () => {
    const d = route.detours[+b.dataset.detour];
    route.points.splice(d.index, 0, d.p);
    route.names[pkey(d.p)] = d.name;
    redrawRoute();
  });
}

// ---------- Parking ----------
async function loadParking(site) {
  const el = $("#parking");
  parkingLayer.clearLayers();
  el.innerHTML = `<p class="muted">Finding parking near ${esc(site.name)}…</p>`;
  $("#streetview").innerHTML = "";
  try {
    const lots = await findParking(site.lat, site.lon);
    if (state.site !== site) return;
    lots.forEach((p, i) => L.marker([p.lat, p.lon], {
      icon: L.divIcon({ className: "pk", html: "P", iconSize: [22, 22] })
    }).bindTooltip(`${p.name} · ${Math.round(p.distanceFt / 3)} yd to entry`).on("click", () => showStreetView(p)).addTo(parkingLayer));
    el.innerHTML = (lots.length ? `<ul class="parking-list">` + lots.map((p, i) => `
      <li><div><strong>${esc(p.name)}</strong><br>
        <span class="muted small">${Math.round(p.distanceFt / 3)} yd walk to entry${p.fee === "yes" ? " · paid" : p.fee === "no" ? " · free" : ""}${p.capacity ? ` · ${esc(p.capacity)} spaces` : ""}</span></div>
        <div class="actions">
          <a class="btn small" target="_blank" rel="noopener" href="${directionsUrl(p.lat, p.lon)}">Directions</a>
          <button class="btn small ghost" data-sv="${i}">Street View</button>
        </div></li>`).join("") + `</ul>` : `<p class="muted">No public parking mapped within half a mile.</p>`) +
      `<p class="small"><a target="_blank" rel="noopener" href="${directionsUrl(site.lat, site.lon)}">Directions to the beach entry</a> · <a target="_blank" rel="noopener" href="${streetViewUrl(site.lat, site.lon)}">Street View at entry</a></p>`;
    el.querySelectorAll("[data-sv]").forEach(b => b.onclick = () => showStreetView(lots[+b.dataset.sv]));
    if (lots[0]) showStreetView(lots[0]);
  } catch (err) {
    if (state.site !== site) return;
    $("#streetview").innerHTML = "";
    el.innerHTML = `<p class="msg">Couldn't load parking: ${esc(err.message)}</p>
      <p class="small"><a target="_blank" rel="noopener" href="${directionsUrl(site.lat, site.lon)}">Directions to the beach entry</a></p>`;
  }
}

function showStreetView(p) {
  const el = $("#streetview");
  if (GOOGLE_MAPS_EMBED_KEY) {
    el.innerHTML = `<iframe class="sv" loading="lazy" allowfullscreen referrerpolicy="no-referrer-when-downgrade" src="${streetViewEmbed(GOOGLE_MAPS_EMBED_KEY, p.lat, p.lon)}"></iframe>`;
  } else {
    el.innerHTML = `<a class="btn ghost" target="_blank" rel="noopener" href="${streetViewUrl(p.lat, p.lon)}">Open Street View of ${esc(p.name)} ↗</a>`;
  }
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
  if (s.target) state.map.fitBounds(L.latLngBounds(route.points).pad(0.4));
  switchTab("route");

}

// ---------- Conditions ----------
async function loadConditions() {
  const site = state.site;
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
const NUM_FIELDS = Object.keys(DEFAULT_PLAN).filter(k => k !== "currentMode");
function getPlanInputs() {
  const f = $("#plan-form"), out = {};
  for (const k of NUM_FIELDS) out[k] = parseFloat(f[k].value) || 0;
  out.currentMode = f.currentMode.value;
  return out;
}
function setPlanInputs(p) {
  const f = $("#plan-form");
  for (const [k, v] of Object.entries({ ...DEFAULT_PLAN, ...p })) if (f[k]) f[k].value = v;
}

function renderPlan() {
  const p = getPlanInputs();
  const kn = p.dpvSpeedFtMin / FT_PER_MIN_PER_KNOT;
  $("#speed-hint").textContent = `${p.dpvSpeedFtMin} ft/min is about ${kn.toFixed(1)} kn or ${(kn * 1.1508).toFixed(1)} mph.`;
  const r = planDive(p);
  state.lastPlan = { inputs: p, results: r };
  const entry = diveDateTime();
  const at = min => isFinite(min) ? timeStr(new Date(entry.getTime() + min * 60000)) : "–";
  $("#plan-results").innerHTML = `
    <h2>Plan for ${esc(state.site.name)}</h2>
    <div class="results-grid">
      <div><div class="muted small">Turn point distance</div><div class="big">${fmt(ftToYd(r.distanceFt))} yd</div><div class="small muted">${fmt(r.distanceFt / 5280, 2)} mi from entry</div></div>
      <div><div class="muted small">Turn at</div><div class="big">${fmt(r.turnMin)} min</div><div class="small muted">${at(r.turnMin)}, or at ${fmt(Math.floor(r.turnPsi / 50) * 50)} psi</div></div>
      <div><div class="muted small">Scooter time</div><div class="big">${fmt(r.scooterMin)} min</div><div class="small muted">limited by ${r.limitedBy}</div></div>
      <div><div class="muted small">Surface with</div><div class="big">${fmt(r.endPsi)} psi</div><div class="small muted">out at ${at(r.totalRuntimeMin)}, ${fmt(r.batteryLeftPct)}% battery left</div></div>
    </div>
    <table>
      <tr><td>Ground speed out / back</td><td>${fmt(r.outSpeedFtMin)} / ${fmt(r.backSpeedFtMin)} ft/min</td></tr>
      <tr><td>Gas use at depth</td><td>${fmt(r.psiPerMin)} psi/min (${fmt(r.ata, 2)} ATA)</td></tr>
      <tr><td>No-deco limit${p.o2Pct > 21 ? ` (EAD ${fmt(r.ead)} ft)` : ""}</td><td>${fmt(r.ndl)} min</td></tr>
      <tr><td>Kick home from turn if DPV fails</td><td>${isFinite(r.kickBackMin) ? fmt(r.kickBackMin) + " min" : "not possible"}</td></tr>
      <tr><td>Furthest turn you could kick home from</td><td>${fmt(ftToYd(r.kickSafeDistanceFt))} yd</td></tr>
    </table>
    ${r.warnings.map(w => `<div class="warn ${w.level}">${esc(w.text)}</div>`).join("")}`;
}

// ---------------- Saved plans ----------------
async function saveCurrentPlan() {
  const msg = $("#save-msg");
  const name = $("#plan-name").value.trim() || `${state.site.name} ${$("#dive-date").value}`;
  const { inputs, results } = state.lastPlan;
  const w = hourAt("weather"), m = hourAt("marine");
  const r = route.legsInfo;
  try {
    await store.savePlan({
      name,
      site: { id: state.site.id, name: state.site.name, lat: state.site.lat, lon: state.site.lon },
      dive_date: $("#dive-date").value,
      dive_time: $("#dive-time").value,
      inputs: { ...inputs, route: { points: route.points, names: route.names, returnMode: $("#return-mode").value, speedFtMin: parseFloat($("#route-speed").value) || 100 } },
      results: r && route.points.length > 1
        ? { distanceFt: r.totalFt, turnMin: r.turnAt?.stillMin, scooterMin: r.totalStillMin, waypoints: route.points.length - 1 }
        : { distanceFt: results.distanceFt, turnMin: results.turnMin, scooterMin: results.scooterMin, endPsi: results.endPsi, limitedBy: results.limitedBy },
      conditions: { windKn: w?.windKn, windDir: w?.windDir, waveFt: m?.waveFt, currentKn: m?.currentKn, waterF: m?.waterF, rating: state.rating }
    });
    msg.className = "msg ok"; msg.textContent = "Saved.";
  } catch (err) { msg.className = "msg"; msg.textContent = err.message; }
}

async function refreshPlans() {
  const el = $("#plans-list");
  try {
    const plans = await store.listPlans();
    if (!plans.length) { el.innerHTML = `<p class="muted">No saved plans yet. Draw a route and save it from the Route tab.</p>`; return; }
    el.innerHTML = plans.map(p => `
      <div class="plan-item">
        <div><strong>${esc(p.name)}</strong><br>
          <span class="small muted">${esc(p.site?.name)} · ${esc(p.dive_date)} ${esc(p.dive_time)} · ${fmt(p.results?.distanceFt / 3)} yd, ${fmt(p.results?.scooterMin)} min scooting</span></div>
        <div class="actions">
          <button class="btn small" data-load="${esc(p.id)}">Open</button>
          <button class="btn small ghost" data-del="${esc(p.id)}">Delete</button>
        </div>
      </div>`).join("");
    el.querySelectorAll("[data-load]").forEach(b => b.onclick = () => openPlan(plans.find(p => String(p.id) === b.dataset.load)));
    el.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
      if (!confirm("Delete this plan?")) return;
      await store.deletePlan(b.dataset.del); refreshPlans();
    });
  } catch (err) { el.innerHTML = `<p class="msg">${esc(err.message)}</p>`; }
}

function openPlan(p) {
  const site = SITES.find(s => s.id === p.site?.id) || customSite(p.site.lat, p.site.lon);
  $("#site-select").value = site.id;
  const today = localDateStr();
  $("#dive-date").value = p.dive_date >= today ? p.dive_date : today;
  $("#dive-time").value = p.dive_time || "09:00";
  $("#plan-name").value = p.name;
  const { route: rt, ...inputs } = p.inputs || {};
  setPlanInputs(inputs);
  selectSite(site);
  if (rt?.points?.length) {
    route.points = rt.points;
    route.names = rt.names || {};
    $("#return-mode").value = rt.returnMode || "retrace";
    $("#route-speed").value = rt.speedFtMin || 100;
    redrawRoute();
    if (route.points.length > 1) state.map.fitBounds(L.latLngBounds(route.points).pad(0.3));
  }
  renderPlan();
  switchTab("route");
}

// ---------------- Boot ----------------
async function boot() {
  wireAuth();
  await store.initStore();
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
