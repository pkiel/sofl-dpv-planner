// "My defaults": the diver's usual gear, scooter, gases and deco settings. Saved to the account (or this
// browser in demo mode), loaded into the planner on sign-in and copied onto each saved plan.
import { controls } from "../controls.js";
import { CYLINDERS, DEFAULT_PLAN } from "../core/planner.js";
import { $, $$, html, live, render, setMessage } from "../lib/dom.js";
import { loadSettings, saveSettings } from "../services/store.js";
import { planInputs, setPlanInputs } from "./gear-panel.js";

// Everything in the Gear tab except what changes with each dive.
const PER_DIVE = ["plannedOutYd", "currentKn", "currentMode"];
const DEFAULT_KEYS = Object.keys(DEFAULT_PLAN).filter(key => !PER_DIVE.includes(key));

const ROLES = ["Back gas", "Stage", "Deco", "Bailout"];
const AIR = { name: "Air", o2: 21, he: 0, cyl: "AL80", role: "Back gas" };
const NEW_GAS = { ...AIR, name: "" };
const EMPTY_PROFILE = {
  scooter: "",
  gearNotes: "",
  buddy: "",
  emergency: "",
  gases: [AIR],
  deco: { gfLow: 50, gfHigh: 80, lastStopFt: 10, notes: "" }
};

const form = $("#profile-form");
const gasList = $("#gas-list");
const message = $("#defaults-msg");
let planWasOpened = false;

export function initProfile() {
  render(
    CYLINDERS.map(c => html`<option value=${c.name}></option>`),
    $("#cyl-names")
  );
  $("#btn-add-gas").onclick = () => renderGases([...readGases(), NEW_GAS]);
  $("#btn-save-defaults").onclick = saveDefaults;
  setProfile(EMPTY_PROFILE);
  loadDefaults();
}

// ---------- Profile ----------
export function getProfile() {
  const text = name => form[name].value.trim();
  const number = name => (form[name].value === "" ? null : parseFloat(form[name].value));
  return {
    scooter: text("scooter"),
    gearNotes: text("gearNotes"),
    buddy: text("buddy"),
    emergency: text("emergency"),
    gases: readGases().filter(g => g.name || g.o2 !== 21 || g.he),
    deco: {
      gfLow: number("gfLow"),
      gfHigh: number("gfHigh"),
      lastStopFt: number("lastStopFt"),
      notes: text("decoNotes")
    }
  };
}

export function setProfile(profile) {
  const { gases, deco, ...rest } = { ...EMPTY_PROFILE, ...profile };
  const values = {
    ...rest,
    gfLow: deco?.gfLow,
    gfHigh: deco?.gfHigh,
    lastStopFt: deco?.lastStopFt ?? EMPTY_PROFILE.deco.lastStopFt,
    decoNotes: deco?.notes
  };
  for (const [name, value] of Object.entries(values)) if (form[name]) form[name].value = value ?? "";
  renderGases(gases || []);
}

/** Uses the gear and diver saved with a plan, even if the defaults are still loading. */
export function useSavedGear(inputs, diver) {
  planWasOpened = true;
  setPlanInputs(inputs);
  if (diver) setProfile(diver);
}

// ---------- Gases ----------
function readGases() {
  return $$(".gas-row:not(.head)", gasList).map(row => {
    const read = key => $(`[data-k=${key}]`, row).value.trim();
    return {
      name: read("name"),
      o2: parseFloat(read("o2")) || 21,
      he: parseFloat(read("he")) || 0,
      cyl: read("cyl"),
      role: read("role")
    };
  });
}

function renderGases(gases) {
  const remove = i => renderGases(readGases().filter((_, k) => k !== i));
  const row = (gas, i) => {
    const g = { ...NEW_GAS, ...gas };
    return html`
      <div class="gas-row">
        <input data-k="name" placeholder="EAN50" aria-label="Gas name" .value=${live(g.name)}>
        <input data-k="o2" type="number" min="5" max="100" step="1" aria-label="O2 percent" title="O2 %" .value=${live(String(g.o2))}>
        <input data-k="he" type="number" min="0" max="95" step="1" aria-label="Helium percent" title="He %" .value=${live(String(g.he))}>
        <input data-k="cyl" placeholder="AL40" aria-label="Cylinder" list="cyl-names" .value=${live(g.cyl)}>
        <select data-k="role" aria-label="Use" .value=${live(g.role)}>${ROLES.map(r => html`<option ?selected=${r === g.role}>${r}</option>`)}</select>
        <button type="button" class="icon-x" aria-label="Remove gas" @click=${() => remove(i)}>×</button>
      </div>`;
  };
  render(
    html`
      <div class="gas-row head"><span>Name</span><span>O2 %</span><span>He %</span><span>Cylinder</span><span>Use</span></div>
      ${gases.map(row)}`,
    gasList
  );
}

// ---------- Defaults ----------
async function loadDefaults() {
  try {
    const settings = await loadSettings();
    if (!settings || planWasOpened) return;
    const { plan, routeSpeed, profile } = settings;
    if (profile) setProfile(profile);
    if (routeSpeed) controls.speedFtMin = routeSpeed;
    const known = DEFAULT_KEYS.filter(key => plan?.[key] != null);
    setPlanInputs({ ...planInputs(), ...Object.fromEntries(known.map(key => [key, plan[key]])) });
  } catch (err) {
    setMessage(message, err.message);
  }
}

async function saveDefaults() {
  const inputs = planInputs();
  setMessage(message, "Saving…", "muted");
  try {
    await saveSettings({
      plan: Object.fromEntries(DEFAULT_KEYS.map(key => [key, inputs[key]])),
      routeSpeed: controls.speedFtMin,
      profile: getProfile()
    });
    setMessage(message, "Saved. These load every time you sign in.", "ok");
  } catch (err) {
    setMessage(message, err.message);
  }
}
