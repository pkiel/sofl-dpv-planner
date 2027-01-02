// "My defaults": the diver's usual gear, scooter and deco settings. Saved to the account (or this
// browser in demo mode), loaded into the planner on sign-in and copied onto each saved plan.
import { controls } from "../controls.js";
import { completePlan, DEFAULT_PLAN } from "../core/planner.js";
import { $, setMessage } from "../../../shared/lib/dom.js";
import { loadSettings, saveSettings } from "../../../shared/services/store.js";
import { planInputs, setPlanInputs } from "./gear-panel.js";

// Everything in the Gear tab except what changes with each dive.
const PER_DIVE = ["depthIsManual", "plannedOutYd", "currentKn", "currentMode"];
const DEFAULT_KEYS = Object.keys(DEFAULT_PLAN).filter(key => !PER_DIVE.includes(key));

const EMPTY_PROFILE = {
  scooter: "",
  gearNotes: "",
  buddy: "",
  emergency: "",
  deco: { gfLow: 50, gfHigh: 80, lastStopFt: 10, notes: "" }
};

const form = $("#profile-form");
const message = $("#defaults-msg");
let planWasOpened = false;

export function initProfile() {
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
    deco: {
      gfLow: number("gfLow"),
      gfHigh: number("gfHigh"),
      lastStopFt: number("lastStopFt"),
      notes: text("decoNotes")
    }
  };
}

export function setProfile(profile) {
  const { deco, ...rest } = { ...EMPTY_PROFILE, ...profile };
  const values = {
    ...rest,
    gfLow: deco?.gfLow,
    gfHigh: deco?.gfHigh,
    lastStopFt: deco?.lastStopFt ?? EMPTY_PROFILE.deco.lastStopFt,
    decoNotes: deco?.notes
  };
  for (const [name, value] of Object.entries(values)) if (form[name]) form[name].value = value ?? "";
}

/** Uses the gear and diver saved with a plan, even if the defaults are still loading. */
export function useSavedGear(inputs, diver) {
  planWasOpened = true;
  setPlanInputs(completePlan(inputs, diver?.gases));
  if (diver) setProfile(diver);
}

// ---------- Defaults ----------
async function loadDefaults() {
  try {
    const settings = await loadSettings();
    if (!settings || planWasOpened) return;
    const { plan, routeSpeed, profile } = settings;
    if (profile) setProfile(profile);
    if (routeSpeed) controls.speedFtMin = routeSpeed;
    const usual = completePlan(plan || {}, profile?.gases);
    setPlanInputs({ ...planInputs(), ...Object.fromEntries(DEFAULT_KEYS.map(key => [key, usual[key]])) });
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
