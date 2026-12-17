// "My defaults": the diver's usual gear, scooter, gases and deco settings.
// Saved to the account (or this browser in demo mode) and loaded into the planner on sign-in.
import { CYLINDERS } from "./planner.js";
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Planner fields that count as personal defaults (current is per-dive, so it is left out).
export const DEFAULT_KEYS = ["depthFt", "o2Pct", "maxRuntimeMin", "dpvSpeedFtMin", "burnTimeMin", "batteryReservePct",
  "swimSpeedFtMin", "cylId", "cylCuft", "cylRatedPsi", "startPsi", "reservePsi", "sacCuftMin",
  "rig", "reserveMode", "towSpeedFtMin", "stressSacCuftMin", "problemMin", "setpoint", "bailoutDepthFt",
  "stageCount", "stageCylId", "stageStartPsi"];

const ROLES = ["Back gas", "Stage", "Deco", "Bailout"];
const blankGas = () => ({ name: "", o2: 21, he: 0, cyl: "AL80", role: "Back gas" });

export function emptyProfile() {
  return { scooter: "", gearNotes: "", gases: [{ name: "Air", o2: 21, he: 0, cyl: "AL80", role: "Back gas" }],
    deco: { gfLow: 50, gfHigh: 80, lastStopFt: 10, notes: "" }, buddy: "", emergency: "" };
}

let gases = [];

function gasRow(g, i) {
  return `<div class="gas-row" data-i="${i}">
    <input data-k="name" value="${esc(g.name)}" placeholder="EAN50" aria-label="Gas name">
    <input data-k="o2" type="number" min="5" max="100" step="1" value="${esc(g.o2)}" aria-label="O2 percent" title="O2 %">
    <input data-k="he" type="number" min="0" max="95" step="1" value="${esc(g.he)}" aria-label="Helium percent" title="He %">
    <input data-k="cyl" value="${esc(g.cyl)}" placeholder="AL40" aria-label="Cylinder" list="cyl-names">
    <select data-k="role" aria-label="Use">${ROLES.map(r => `<option ${r === g.role ? "selected" : ""}>${r}</option>`).join("")}</select>
    <button type="button" class="icon-x" data-del="${i}" aria-label="Remove gas">×</button>
  </div>`;
}

function renderGases() {
  $("#gas-list").innerHTML = `<datalist id="cyl-names">${CYLINDERS.map(c => `<option value="${c.name}">`).join("")}</datalist><div class="gas-row head"><span>Name</span><span>O2 %</span><span>He %</span><span>Cylinder</span><span>Use</span><span></span></div>`
    + gases.map(gasRow).join("");
  $("#gas-list").querySelectorAll("[data-del]").forEach(b => b.onclick = () => { gases.splice(+b.dataset.del, 1); renderGases(); });
}

function readGases() {
  return [...$("#gas-list").querySelectorAll(".gas-row[data-i]")].map(row => {
    const v = k => row.querySelector(`[data-k=${k}]`).value;
    return { name: v("name").trim(), o2: parseFloat(v("o2")) || 21, he: parseFloat(v("he")) || 0, cyl: v("cyl").trim(), role: v("role") };
  }).filter(g => g.name || g.o2 !== 21 || g.he);
}

export function wireProfile() {
  $("#btn-add-gas").onclick = () => { gases = readGases(); gases.push(blankGas()); renderGases(); };
  setProfile(emptyProfile());
}

export function setProfile(p) {
  const d = { ...emptyProfile(), ...(p || {}) };
  const f = $("#profile-form");
  f.scooter.value = d.scooter || "";
  f.gearNotes.value = d.gearNotes || "";
  f.buddy.value = d.buddy || "";
  f.emergency.value = d.emergency || "";
  f.gfLow.value = d.deco?.gfLow ?? "";
  f.gfHigh.value = d.deco?.gfHigh ?? "";
  f.lastStopFt.value = d.deco?.lastStopFt ?? 10;
  f.decoNotes.value = d.deco?.notes || "";
  gases = (d.gases || []).map(g => ({ ...blankGas(), ...g }));
  renderGases();
}

export function getProfile() {
  const f = $("#profile-form");
  const num = v => (v === "" ? null : parseFloat(v));
  return {
    scooter: f.scooter.value.trim(),
    gearNotes: f.gearNotes.value.trim(),
    buddy: f.buddy.value.trim(),
    emergency: f.emergency.value.trim(),
    gases: readGases(),
    deco: { gfLow: num(f.gfLow.value), gfHigh: num(f.gfHigh.value), lastStopFt: num(f.lastStopFt.value), notes: f.decoNotes.value.trim() }
  };
}
