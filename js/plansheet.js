// Printable plan sheet: one page a buddy can read, print or save as PDF.
// Built only from a saved-plan record, so it works for your own plans, shared plans and share links.
import { buildLegs, compassWord } from "./route.js";
import { requirements, manualShape, maxOperatingDepth, cylinderLabel, gasPool, gaugeReading, DEFAULT_PLAN } from "./planner.js";
import { distanceFt } from "./geo.js";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (v, d = 0) => (v == null || v === "" || !isFinite(v) ? "–" : Number(v).toFixed(d));
const pkey = p => p.map(v => v.toFixed(5)).join(",");
const MODES = { against_out: "into it on the way out", with_out: "with it on the way out", cross: "across the route", none: "none" };
const gasName = o2 => (+o2 === 21 ? "Air" : `EAN${o2}`);

function niceDate(d, t) {
  if (!d) return "";
  const dt = new Date(`${d}T${t || "09:00"}`);
  return dt.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" })
    + (t ? ` · ${dt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "");
}

// Simple north-up sketch of the route, scaled to fit, with a yard scale bar.
function sketch(points, path, labelOf) {
  if (!points || points.length < 2) return "";
  const W = 340, H = 230, pad = 26;
  const lat0 = points.reduce((a, p) => a + p[0], 0) / points.length;
  const k = Math.cos(lat0 * Math.PI / 180);
  const xy = p => [p[1] * k, -p[0]];
  const xs = points.map(p => xy(p)[0]), ys = points.map(p => xy(p)[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const s = Math.min((W - 2 * pad) / Math.max(x1 - x0, 1e-6), (H - 2 * pad) / Math.max(y1 - y0, 1e-6));
  const ox = (W - (x1 - x0) * s) / 2, oy = (H - (y1 - y0) * s) / 2;
  const P = p => { const [x, y] = xy(p); return [ox + (x - x0) * s, oy + (y - y0) * s]; };
  const line = path.map(p => P(p).map(v => v.toFixed(1)).join(",")).join(" ");
  // Scale bar: degrees of latitude -> feet is about 364,000 ft per degree.
  const ftPerPx = 364000 / s;
  const nice = [25, 50, 100, 200, 250, 500, 1000, 2000].find(yd => (yd * 3) / ftPerPx > 50) || 2000;
  const barPx = (nice * 3) / ftPerPx;
  const dots = points.map((p, i) => {
    const [x, y] = P(p);
    return `<g><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" class="${i ? "stop" : "entry"}"/>
      <text x="${x.toFixed(1)}" y="${(y + 3.5).toFixed(1)}">${i ? i : "E"}</text></g>`;
  }).join("");
  return `<svg class="sketch" viewBox="0 0 ${W} ${H}" role="img" aria-label="Route sketch">
    <rect width="${W}" height="${H}" rx="8"/>
    <polyline points="${line}"/>
    ${dots}
    <g class="north"><path d="M${W - 18} 30 l-6 12 h12z"/><text x="${W - 18}" y="24">N</text></g>
    <g class="scale"><line x1="12" y1="${H - 12}" x2="${(12 + barPx).toFixed(1)}" y2="${H - 12}"/><text x="${(12 + barPx / 2).toFixed(1)}" y="${H - 17}">${nice} yd</text></g>
  </svg>`;
}

export function sheetHTML(plan, { url = "" } = {}) {
  const inputs = { ...DEFAULT_PLAN, ...(plan.inputs || {}) };
  const rt = inputs.route || {};
  const diver = inputs.diver || {};
  const c = plan.conditions || {};
  const points = rt.points || [];
  const stops = rt.stops || [];
  const nameOf = p => rt.names?.[pkey(p)];
  const depthOf = i => stops[i]?.depth;
  const speed = rt.speedFtMin || 100;
  const r = points.length > 1 ? buildLegs(points, { speedFtMin: speed, returnMode: rt.returnMode || "retrace" }) : null;
  const n = points.length - 1;
  // Entry = first route point (older saved plans stored the dropdown beach in plan.site).
  const entry = points[0] || (plan.site?.lat != null ? [plan.site.lat, plan.site.lon] : null);
  const startName = (points[0] && nameOf(points[0])) || (rt.start === "boat" ? "Boat drop" : "Entry");
  const label = p => {
    const i = points.findIndex(q => q[0] === p[0] && q[1] === p[1]);
    if (i <= 0) return startName;
    return `${i}. ${nameOf(p) || `Stop ${i}`}`;
  };
  const depths = stops.map(s => s.depth).filter(d => d != null);
  const maxDepth = depths.length ? Math.max(...depths) : inputs.depthFt;
  const ccr = inputs.rig === "ccr";
  const pool = gasPool(inputs);
  // What the dive needs: farthest stop from the start, at the plan's max depth (no current on the sheet).
  // A boat drop is a drift dive: plain min gas for a direct ascent, no tow home.
  const drift = rt.start === "boat";
  let shape = manualShape({ ...inputs, drift });
  if (r) {
    let t = 0, best = { ft: -1, min: 0 };
    points.forEach((q, i) => { if (i) t += distanceFt(points[i - 1], q) / speed; const ft = distanceFt(points[0], q); if (ft > best.ft) best = { ft, min: t }; });
    shape = { source: "route", drift, outFt: best.ft, outMin: best.min, totalMin: r.totalStillMin, depthFt: maxDepth };
  }
  const need = requirements(inputs, shape), gas = need.gas, farRes = gas.reserve, farFt = shape.outFt;
  const mod = maxOperatingDepth(inputs.o2Pct / 100);

  const legs = r ? r.legs.map((L, i) => {
    const toIdx = points.findIndex(q => q[0] === L.to[0] && q[1] === L.to[1]);
    return `<tr class="${L.returning ? "ret" : ""}">
      <td>${i + 1}</td><td><b>${String(Math.round(L.bearingMag)).padStart(3, "0")}°</b> ${compassWord(L.bearingMag)}</td>
      <td>${fmt(L.distanceFt)} ft</td><td>${fmt(L.stillMin, 1)}</td><td>${fmt(L.startMin + L.stillMin)}</td>
      <td>${esc(label(L.to))}${toIdx > 0 && depthOf(toIdx) != null ? ` <span class="muted">${fmt(depthOf(toIdx))} ft</span>` : ""}</td></tr>`;
  }).join("") : "";

  const kpis = [
    ["Distance", r ? `${fmt(r.totalFt / 3)} yd` : `${fmt(plan.results?.distanceFt / 3)} yd`],
    ["Scoot time", r ? `${fmt(r.totalStillMin)} min` : `${fmt(plan.results?.scooterMin)} min`],
    ["Max depth", `${fmt(maxDepth)} ft`],
    [ccr ? "Bailout need / carry" : "Gas need / carry", `${fmt(gas.needCuft)} / ${fmt(gas.haveCuft)} cu ft`],
    ccr ? ["Battery need", `${fmt(need.battery.needMin)} of ${fmt(need.battery.usableMin)} min`] : [drift && farRes.kind !== "fixed" ? "Min gas" : "Min gas at farthest", esc(gaugeReading(inputs, farRes.cuft))]
  ];

  const gases = (diver.gases || []).filter(g => g.name || g.o2);
  const deco = diver.deco || {};
  const row = (k, v) => (v == null || v === "" || v === "–" ? "" : `<tr><td>${esc(k)}</td><td>${v}</td></tr>`);

  return `<article class="sheet">
    <header class="sheet-head">
      <div>
        <div class="sheet-kicker">DPV dive plan</div>
        <h1>${esc(plan.name)}</h1>
        <div class="muted">${esc(startName === "Entry" ? plan.site?.name : startName)}${plan.site?.area && plan.site.area !== startName ? ` near ${esc(plan.site.area)}` : ""}${plan.dive_date ? " · " + esc(niceDate(plan.dive_date, plan.dive_time)) : ""}</div>
      </div>
      <div class="sheet-by muted small">${plan.owner_name ? `Planned by ${esc(plan.owner_name)}<br>` : ""}${rt.start === "boat" ? "Boat drop" : "Beach entry"}${entry ? `<br>${fmt(entry[0], 4)}, ${fmt(entry[1], 4)}` : ""}</div>
    </header>

    <div class="sheet-kpis">${kpis.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("")}</div>

    ${r ? `<section class="sheet-route">
      ${sketch(points, r.path, label)}
      <table class="sheet-table legs">
        <thead><tr><th>Leg</th><th>Heading (mag)</th><th>Dist</th><th>Min</th><th>Clock</th><th>To</th></tr></thead>
        <tbody>${legs}</tbody>
      </table>
    </section>
    <p class="small muted">Scoot speed ${fmt(speed)} ft/min, no current. Return: ${esc({ retrace: "retrace the route", direct: "straight back to the start", none: "one way" }[rt.returnMode] || rt.returnMode || "retrace")}. Headings are magnetic.</p>` : ""}

    <div class="sheet-cols">
      <section>
        <h2>Gas and battery</h2>
        <table class="sheet-table kv">
          ${row("Rig", ccr ? `Rebreather, setpoint ${fmt(inputs.setpoint, 1)}` : "Open circuit")}
          ${row(ccr ? "Bailout gas" : "Gas", `${gasName(inputs.o2Pct)}${inputs.o2Pct > 21 ? `, MOD ${fmt(mod)} ft` : ""}`)}
          ${row(ccr ? "Bailout cylinder" : "Cylinder", `${esc(cylinderLabel(inputs))}, start ${fmt(inputs.startPsi)} psi${pool.n ? ` + ${pool.n}x ${esc(pool.stageName)} at ${fmt(inputs.stageStartPsi)} psi (${fmt(pool.total)} cu ft total)` : ""}`)}
          ${drift && farRes.kind !== "fixed"
            ? row(ccr ? "Bailout needed" : "Reserve", `${fmt(farRes.cuft)} cu ft (${esc(gaugeReading(inputs, farRes.cuft))}), min gas for a direct ascent from ${fmt(maxDepth)} ft (boat drift dive)`)
            : ccr
            ? row("Bailout needed", `${fmt(farRes.cuft)} cu ft (${esc(gaugeReading(inputs, farRes.cuft))}) from ${fmt(farFt / 3)} yd out at ${fmt(maxDepth)} ft, riding home at ${fmt(inputs.bailoutDepthFt)} ft`)
            : row("Reserve", farRes.kind === "gue"
              ? `${fmt(farRes.cuft)} cu ft (${esc(gaugeReading(inputs, farRes.cuft))}) at the farthest point (${fmt(farFt / 3)} yd, towed home at ${fmt(inputs.bailoutDepthFt)} ft, ${fmt(inputs.towSpeedFtMin)} ft/min), ${esc(gaugeReading(inputs, gas.endReserve))} at the exit`
              : `${fmt(inputs.reservePsi)} psi`)}
          ${ccr ? "" : row("SAC", `${fmt(inputs.sacCuftMin, 2)} cu ft/min, stressed ${fmt(inputs.stressSacCuftMin, 2)}`)}
          ${ccr ? "" : row("Gas use at depth", `${fmt(gas.usePerMin, 2)} cu ft/min`)}
          ${row("Battery", `needs ${fmt(need.battery.needMin)} of ${fmt(need.battery.usableMin)} usable min`)}
          ${row("Scooter", `${fmt(inputs.dpvSpeedFtMin)} ft/min, ${fmt(inputs.burnTimeMin)} min burn, ${fmt(inputs.batteryReservePct)}% reserve`)}
          ${row("Kick speed", `${fmt(inputs.swimSpeedFtMin)} ft/min`)}
          ${row("Current", inputs.currentKn ? `${fmt(inputs.currentKn, 1)} kn, ${esc(MODES[inputs.currentMode] || "")}` : "none planned")}
          ${row("Max runtime", inputs.maxRuntimeMin ? `${fmt(inputs.maxRuntimeMin)} min` : "")}
        </table>
      </section>
      <section>
        <h2>Diver</h2>
        <table class="sheet-table kv">
          ${row("Scooter", esc(diver.scooter))}
          ${row("Gear", esc(diver.gearNotes))}
          ${row("Buddy", esc(diver.buddy))}
          ${row("Emergency contact", esc(diver.emergency))}
          ${row("Gradient factors", deco.gfLow != null && deco.gfHigh != null ? `${fmt(deco.gfLow)}/${fmt(deco.gfHigh)}` : "")}
          ${row("Last stop", deco.lastStopFt != null ? `${fmt(deco.lastStopFt)} ft` : "")}
          ${row("Deco notes", esc(deco.notes))}
        </table>
        ${gases.length ? `<table class="sheet-table gases"><thead><tr><th>Gas</th><th>Mix</th><th>Cylinder</th><th>Use</th></tr></thead><tbody>
          ${gases.map(g => `<tr><td>${esc(g.name || gasName(g.o2))}</td><td>${fmt(g.o2)}/${fmt(g.he)}</td><td>${esc(g.cyl)}</td><td>${esc(g.role)}</td></tr>`).join("")}
        </tbody></table>` : ""}
      </section>
    </div>

    ${c && ["windKn", "waveFt", "currentKn", "waterF"].some(k => c[k] != null) ? `<section>
      <h2>Forecast when planned</h2>
      <p class="small">Wind ${fmt(c.windKn)} kn${c.windDir != null ? ` from ${fmt(c.windDir)}°` : ""} · seas ${fmt(c.waveFt, 1)} ft · current ${fmt(c.currentKn, 1)} kn · water ${fmt(c.waterF)}°F${c.rating ? ` · rated ${esc(c.rating)}` : ""}</p>
    </section>` : ""}

    <section class="sheet-notes"><h2>Notes</h2><div class="lines"><i></i><i></i><i></i></div></section>

    <footer class="small muted">For planning only. Check conditions on site and dive within your training.${url ? ` · ${esc(url)}` : ""}</footer>
  </article>`;
}
