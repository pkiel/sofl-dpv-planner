// The cylinders in the Gear tab: what each one is for, its gas, size and fill.
import {
  CYLINDERS,
  cylinderById,
  isStandardMix,
  maxOperatingDepth,
  minOperatingDepth,
  mixId,
  newTank,
  NITROX,
  parseMix,
  switchDepthFt,
  tankCuft,
  TRIMIX,
  useLabel
} from "../../../shared/core/tanks.js";
import { $, html, live, nothing, render } from "../../../shared/lib/dom.js";
import { emit, on } from "../../../shared/lib/events.js";
import { fmt, gasName } from "../../../shared/lib/format.js";

const USES = ["back", "stage", "deco"];
const list = $("#tank-list");
let isCcr = () => false;
let rows = []; // tanks, plus `mixText` while the gas is typed in instead of picked

export function initTankList(readIsCcr) {
  isCcr = readIsCcr;
  $("#btn-add-stage").onclick = () => add(newTank("stage", "al80", rows.find(t => t.use === "back") || NITROX[0]));
  $("#btn-add-deco").onclick = () => add(newTank("deco", "al40", parseMix("50")));
  on("inputs", draw);
}

export const readTanks = () => rows.map(({ mixText, ...tank }) => tank);

export function setTanks(tanks) {
  rows = tanks.map(tank => ({ ...tank, mixText: isStandardMix(tank) ? null : mixId(tank) }));
}

function add(tank) {
  setRows([...rows, { ...tank, mixText: isStandardMix(tank) ? null : mixId(tank) }]);
}

function setRows(next) {
  rows = next;
  emit("inputs");
}

// ---------- Edits ----------
// Typing and picking bubble up to the form, which announces the change; buttons announce their own.
const edit = (tank, changes) => Object.assign(tank, changes);

function pickCylinder(tank, cylId) {
  const c = cylinderById(cylId);
  edit(tank, c ? { cylId, cuft: c.cuft, ratedPsi: c.psi, startPsi: c.psi } : { cylId });
}

function toggleCustomMix(tank) {
  if (tank.mixText == null) edit(tank, { mixText: mixId(tank) });
  else edit(tank, { mixText: null, ...(isStandardMix(tank) ? {} : NITROX[0]) });
  emit("inputs");
}

// ---------- View ----------
const option = (value, label, selected) =>
  html`<option value=${value} .selected=${live(value === selected)}>${label}</option>`;

function numberField(label, tank, key) {
  const read = ({ target }) => target.validity.badInput || edit(tank, { [key]: parseFloat(target.value) || 0 });
  return html`
    <div class="field">
      <label>${label}</label>
      <input type="number" min="0" step="any" aria-label=${label} .value=${String(tank[key] || "")} @input=${read}>
    </div>`;
}

function gasField(tank) {
  const custom = tank.mixText != null;
  const mixes = group => group.map(m => option(mixId(m), gasName(m.o2, m.he), mixId(tank)));
  const type = e => edit(tank, { mixText: e.target.value, ...parseMix(e.target.value) });
  return html`
    <div class="field">
      <div class="label-row">
        <label>Gas</label>
        <button type="button" class="link-btn" aria-pressed=${custom} @click=${() => toggleCustomMix(tank)}>${custom ? "Pick from list" : "Custom"}</button>
      </div>
      ${
        custom
          ? html`<input class=${parseMix(tank.mixText) ? "" : "invalid"} aria-label="Custom gas" placeholder="32 or 18/45" autocomplete="off" .value=${live(tank.mixText)} @input=${type}>`
          : html`
            <select aria-label="Gas" @input=${e => edit(tank, parseMix(e.target.value))}>
              <optgroup label="Nitrox">${mixes(NITROX)}</optgroup>
              <optgroup label="Trimix">${mixes(TRIMIX)}</optgroup>
            </select>`
      }
    </div>`;
}

function tankHint(tank) {
  const name = gasName(tank.o2, tank.he);
  if (tank.mixText != null && !parseMix(tank.mixText))
    return html`<span class="depth-warn">Enter O2 % for nitrox (32) or O2/He for trimix (18/45). Still using ${name}.</span>`;
  const shallowest = Math.ceil(minOperatingDepth(tank.o2));
  const depth =
    tank.use === "deco"
      ? `switch at ${switchDepthFt(tank.o2)} ft (1.6 ppO2)`
      : `MOD ${Math.floor(maxOperatingDepth(tank.o2))} ft (1.4 ppO2)`;
  const lean = shallowest && `too lean to breathe above ${shallowest} ft`;
  return [name, `${fmt(tankCuft(tank))} cu ft`, depth, lean].filter(Boolean).join(" · ");
}

function tankCard(tank, i) {
  const cylinders = doubles =>
    CYLINDERS.filter(c => !!c.doubles === doubles).map(c => option(c.id, c.name, tank.cylId));
  return html`
    <div class="tank">
      ${
        rows.length > 1
          ? html`<button type="button" class="icon-x" aria-label="Remove cylinder" @click=${() => setRows(rows.filter((_, k) => k !== i))}>×</button>`
          : nothing
      }
      <div class="row">
        <div class="field">
          <label>Use</label>
          <select aria-label="Use" @input=${e => edit(tank, { use: e.target.value })}>${USES.map(use => option(use, useLabel(use, isCcr()), tank.use))}</select>
        </div>
        <div class="field">
          <label>Cylinder</label>
          <select aria-label="Cylinder" @input=${e => pickCylinder(tank, e.target.value)}>
            <optgroup label="Single">${cylinders(false)}</optgroup>
            <optgroup label="Doubles">${cylinders(true)}</optgroup>
            ${option("custom", "Custom…", tank.cylId)}
          </select>
        </div>
        ${gasField(tank)}
        ${numberField("Start psi", tank, "startPsi")}
        ${tank.cylId === "custom" ? [numberField("Capacity (cu ft)", tank, "cuft"), numberField("Rated psi", tank, "ratedPsi")] : nothing}
      </div>
      <p class="hint">${tankHint(tank)}</p>
    </div>`;
}

const draw = () => render(rows.map(tankCard), list);
