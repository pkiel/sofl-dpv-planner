import { SITES, customSite } from "./sites.js";
import { fetchTides, fetchWeather, fetchMarine, fetchAlerts, tideAt, compass, rateConditions } from "./data.js";
import { planDive, DEFAULT_PLAN, FT_PER_MIN_PER_KNOT } from "./planner.js";
import * as store from "./store.js";
import { drawSeafloor, DIVER_SVG, playExit } from "./login-scene.js";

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

function startApp() {
  // Sites
  const sel = $("#site-select");
  sel.innerHTML = SITES.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("") + `<option value="custom" disabled>Custom spot (tap map)</option>`;
  sel.onchange = () => selectSite(SITES.find(s => s.id === sel.value));

  // Dates: today through a week out (forecast range)
  const today = new Date();
  const max = new Date(); max.setDate(today.getDate() + 7);
  Object.assign($("#dive-date"), { value: localDateStr(today), min: localDateStr(today), max: localDateStr(max) });

  // Tabs
  $$(".tab").forEach(b => b.onclick = () => switchTab(b.dataset.tab));

  // Map
  state.map = L.map("map").setView([26.5, -80.05], 9);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: "&copy; OpenStreetMap contributors" }).addTo(state.map);
  SITES.forEach(s => L.circleMarker([s.lat, s.lon], { radius: 6, color: "#0a6e8a", fillOpacity: .8 })
    .addTo(state.map).bindTooltip(s.name).on("click", () => { sel.value = s.id; selectSite(s); }));
  state.map.on("click", e => {
    const s = customSite(e.latlng.lat, e.latlng.lng);
    sel.value = "custom";
    selectSite(s);
  });

  $("#btn-refresh").onclick = loadConditions;
  $("#dive-time").onchange = () => { renderConditions(); };
  $("#dive-date").onchange = loadConditions;

  // Planner
  const form = $("#plan-form");
  setPlanInputs(DEFAULT_PLAN);
  form.oninput = renderPlan;
  $("#btn-use-current").onclick = () => {
    const m = hourAt("marine");
    if (!m) return alert("Load conditions first.");
    form.currentKn.value = m.currentKn.toFixed(1);
    renderPlan();
  };
  $("#btn-save-plan").onclick = saveCurrentPlan;

  selectSite(SITES[0]);
  renderPlan();
  refreshPlans();
}

function switchTab(name) {
  $$(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  for (const t of ["conditions", "planner", "plans"]) show($(`#tab-${t}`), t === name);
  if (name === "conditions") setTimeout(() => state.map.invalidateSize(), 0);
  if (name === "plans") refreshPlans();
}

function selectSite(site) {
  state.site = site;
  if (state.marker) state.marker.remove();
  state.marker = L.marker([site.lat, site.lon]).addTo(state.map);
  state.map.setView([site.lat, site.lon], Math.max(state.map.getZoom(), 12));
  $("#site-notes").textContent = site.notes;
  $("#site-links").innerHTML =
    `<a target="_blank" rel="noopener" href="https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${site.tideStation}">NOAA tide station</a> · ` +
    `<a target="_blank" rel="noopener" href="https://www.ndbc.noaa.gov/station_page.php?station=${site.buoy}">Live buoy ${site.buoy.toUpperCase()}</a> · ` +
    `<a target="_blank" rel="noopener" href="https://forecast.weather.gov/MapClick.php?lat=${site.lat}&lon=${site.lon}">NWS forecast</a>`;
  loadConditions();
}

async function loadConditions() {
  const { lat, lon, tideStation } = state.site;
  const date = $("#dive-date").value;
  $("#rating").innerHTML = `<span class="muted">Loading live data…</span>`;
  const [tides, weather, marine, alerts] = await Promise.allSettled([
    fetchTides(tideStation, date), fetchWeather(lat, lon, date), fetchMarine(lat, lon, date), fetchAlerts(lat, lon)
  ]);
  state.data = {
    tides: tides.value, weather: weather.value, marine: marine.value, alerts: alerts.value,
    errors: [["NOAA tides", tides], ["wind forecast", weather], ["marine forecast", marine], ["NWS alerts", alerts]]
      .filter(([, r]) => r.status === "rejected").map(([src, r]) => `${src} (${r.reason.message})`)
  };
  renderConditions();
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
  const r = rateConditions({ windKn: w?.windKn, gustKn: w?.gustKn, windDir: w?.windDir, waveFt: m?.waveFt, currentKn: m?.currentKn });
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

async function saveCurrentPlan() {
  const msg = $("#save-msg");
  const name = $("#plan-name").value.trim() || `${state.site.name} ${$("#dive-date").value}`;
  const { inputs, results } = state.lastPlan;
  const w = hourAt("weather"), m = hourAt("marine");
  try {
    await store.savePlan({
      name,
      site: { id: state.site.id, name: state.site.name, lat: state.site.lat, lon: state.site.lon },
      dive_date: $("#dive-date").value,
      dive_time: $("#dive-time").value,
      inputs,
      results: { distanceFt: results.distanceFt, turnMin: results.turnMin, scooterMin: results.scooterMin, endPsi: results.endPsi, limitedBy: results.limitedBy },
      conditions: { windKn: w?.windKn, windDir: w?.windDir, waveFt: m?.waveFt, currentKn: m?.currentKn, waterF: m?.waterF }
    });
    msg.className = "msg ok"; msg.textContent = "Saved.";
  } catch (err) { msg.className = "msg"; msg.textContent = err.message; }
}

async function refreshPlans() {
  const el = $("#plans-list");
  try {
    const plans = await store.listPlans();
    if (!plans.length) { el.innerHTML = `<p class="muted">No saved plans yet. Build one on the Dive plan tab.</p>`; return; }
    el.innerHTML = plans.map(p => `
      <div class="plan-item">
        <div><strong>${esc(p.name)}</strong><br>
          <span class="small muted">${esc(p.site?.name)} · ${esc(p.dive_date)} ${esc(p.dive_time)} · turn at ${fmt(ftToYd(p.results?.distanceFt))} yd / ${fmt(p.results?.turnMin)} min</span></div>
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
  setPlanInputs(p.inputs);
  selectSite(site);
  renderPlan();
  switchTab("planner");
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
