// Email alert settings: which sites and plans to watch, what counts as good, and when to email.
import { DEFAULT_PREFS } from "../core/dive-windows.js";
import { SITES } from "../core/sites.js";
import { $, $$, html, render, setMessage } from "../../../shared/lib/dom.js";
import { emit } from "../../../shared/lib/events.js";
import { hourLabel } from "../../../shared/lib/time.js";
import { currentUser, demoMode, listPlans, loadAlerts, saveAlerts } from "../../../shared/services/store.js";
import { trip } from "../trip.js";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const ENTRY_HOURS = { first: 5, last: 19 };

const form = $("#alerts-form");
const message = $("#alerts-msg");
const planSearch = $("#alerts-plan-search");

let saved = null; // settings as stored, or null before the first save
let loading;
let watchedPlans = []; // ids
let planChoices = null; // [{ id, label }], or null while loading

/** The alert settings as dive window preferences, or the defaults without any. */
export const alertPrefs = () =>
  saved
    ? {
        minLevel: saved.min_level,
        earliest: saved.earliest_hour,
        latest: saved.latest_hour,
        minHours: saved.min_hours,
        days: saved.dive_days
      }
    : DEFAULT_PREFS;

export function initAlertsDialog() {
  const chip = (name, value, label) =>
    html`<label class="chip"><input type="checkbox" name=${name} value=${value}> ${label}</label>`;
  render(
    SITES.map(s => chip("site", s.id, s.name.replace(/ \(.*\)$/, ""))),
    $("#alerts-sites")
  );
  render(
    WEEKDAYS.map((day, i) => chip("day", i, day.slice(0, 3))),
    $("#alerts-days")
  );
  for (const select of [form.earliest_hour, form.latest_hour]) {
    for (let h = ENTRY_HOURS.first; h <= ENTRY_HOURS.last; h++) select.add(new Option(hourLabel(h), h));
  }
  WEEKDAYS.forEach((day, i) => form.weekly_day.add(new Option(day, i)));

  form.daily.onchange = () => {
    form.only_new.disabled = !form.daily.checked;
  };
  planSearch.oninput = planSearch.onchange = watchTypedPlan;
  form.onsubmit = save;
  $("#btn-alerts").onclick = openAlerts;

  loading = loadSaved();
}

async function loadSaved() {
  // Without the table (setup not finished) the defaults apply; saving explains what to do.
  saved = await loadAlerts().catch(() => null);
  if (saved) emit("alert-prefs");
}

async function firstSettings() {
  const user = await currentUser();
  return {
    enabled: true,
    email: user?.demo ? "" : user?.email || "",
    sites: SITES.some(s => s.id === trip.site?.id) ? [trip.site.id] : [],
    plan_ids: trip.savedAs ? [trip.savedAs.id] : [],
    min_level: "Good",
    min_hours: 2,
    earliest_hour: 7,
    latest_hour: 16,
    dive_days: [0, 1, 2, 3, 4, 5, 6],
    daily: true,
    only_new: true,
    weekly: false,
    weekly_day: 4
  };
}

export async function openAlerts() {
  await loading;
  const settings = saved || (await firstSettings());
  for (const name of ["enabled", "daily", "only_new", "weekly"]) form[name].checked = settings[name];
  for (const name of ["email", "min_level", "min_hours", "earliest_hour", "latest_hour", "weekly_day"]) {
    form[name].value = settings[name] ?? "";
  }
  for (const box of $$("[name=site]", form)) box.checked = settings.sites.includes(box.value);
  for (const box of $$("[name=day]", form)) box.checked = settings.dive_days.includes(+box.value);
  form.only_new.disabled = !settings.daily;
  setMessage(message, demoMode ? "Demo mode: settings stay in this browser and no emails are sent." : "", "note");

  watchedPlans = [...(settings.plan_ids || [])];
  planChoices = null;
  renderPlans();
  $("#alerts-dialog").showModal();
  planChoices = labelPlans(await listPlans().catch(() => []));
  renderPlans();
}

/** Labels plans by name, adding the entry and date only when two share one. */
function labelPlans(plans) {
  const repeated = name => plans.filter(p => p.name === name).length > 1;
  return plans.map(p => ({
    id: p.id,
    label: repeated(p.name) ? `${p.name} (${p.site?.name || "custom entry"}, ${p.dive_date})` : p.name
  }));
}

function watchTypedPlan() {
  const choice = planChoices?.find(c => c.label === planSearch.value);
  if (!choice) return;
  if (!watchedPlans.includes(choice.id)) watchedPlans.push(choice.id);
  planSearch.value = "";
  renderPlans();
}

function renderPlans() {
  render(
    (planChoices || []).map(c => html`<option value=${c.label}></option>`),
    $("#alerts-plan-list")
  );
  const chip = id => {
    // A plan that was deleted (or hasn't loaded yet) still shows, so it can be removed.
    const label = planChoices ? planChoices.find(c => c.id === id)?.label || "Deleted plan" : "Loading…";
    const remove = () => {
      watchedPlans = watchedPlans.filter(other => other !== id);
      renderPlans();
    };
    return html`<span class="chip plan">${label}<button type="button" aria-label="Stop watching ${label}" @click=${remove}>×</button></span>`;
  };
  render(watchedPlans.map(chip), $("#alerts-plans"));
}

function readForm() {
  const checked = name => $$(`[name=${name}]:checked`, form).map(box => box.value);
  return {
    enabled: form.enabled.checked,
    email: form.email.value.trim(),
    sites: checked("site"),
    plan_ids: [...watchedPlans],
    dive_days: checked("day").map(Number),
    min_level: form.min_level.value,
    min_hours: +form.min_hours.value,
    earliest_hour: +form.earliest_hour.value,
    latest_hour: +form.latest_hour.value,
    daily: form.daily.checked,
    only_new: form.only_new.checked,
    weekly: form.weekly.checked,
    weekly_day: +form.weekly_day.value
  };
}

function problemWith(settings) {
  if (settings.enabled && !settings.sites.length && !settings.plan_ids.length)
    return "Pick at least one site or dive plan.";
  if (!settings.dive_days.length) return "Pick at least one day you can dive.";
  if (settings.latest_hour < settings.earliest_hour) return "Latest entry is before the earliest.";
  if (settings.enabled && !settings.daily && !settings.weekly) return "Pick nightly emails, a weekly outlook, or both.";
  return null;
}

async function save(e) {
  e.preventDefault();
  const settings = readForm();
  const problem = problemWith(settings);
  if (problem) return setMessage(message, problem);
  try {
    await saveAlerts(settings);
    saved = settings;
    emit("alert-prefs");
    const done = settings.enabled ? "Saved. The nightly check runs just after midnight." : "Saved. Alerts are off.";
    setMessage(message, done, "ok");
  } catch (err) {
    setMessage(message, err.message);
  }
}
