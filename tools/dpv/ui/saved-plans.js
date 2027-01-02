// Saving the plan on screen, and the Saved tab: open, print, share and delete.
import { controls } from "../controls.js";
import { customSite, SITES } from "../core/sites.js";
import { forecast, hourAtEntry, rateEntry } from "../forecast.js";
import { $, html, nothing, render, setMessage, show } from "../../../shared/lib/dom.js";
import { fmt, yards } from "../../../shared/lib/format.js";
import { deletePlan, leaveSharedPlan, listPlans, savePlan } from "../../../shared/services/store.js";
import { detailsOf, hasRoute, nameOf, startLabel, trip } from "../trip.js";
import { replaceRoute, selectSite } from "../trip-actions.js";
import { routeLegs } from "../trip-route.js";
import { plannedDive } from "./gear-panel.js";
import { getProfile, useSavedGear } from "./profile.js";
import { openShare } from "./share-dialog.js";
import { showSheet } from "./sheet-view.js";
import { flash, onTabOpen, switchTab } from "./shell.js";

const NEEDS_ENTRY = "Choose an entry or add a stop first.";
const list = $("#plans-list");
const message = $("#save-msg");
let userName = "";

export function initSavedPlans(name) {
  userName = name;
  $("#btn-save-plan").onclick = () => save();
  $("#btn-save-new").onclick = () => save({ asNew: true });
  $("#btn-print").onclick = () => (trip.site ? print(currentPlan()) : flash(NEEDS_ENTRY));
  onTabOpen("plans", refreshList);
}

const print = plan => showSheet({ owner_name: userName, ...plan });

// ---------- Saving ----------
/** The plan on screen, in the shape it is saved in. */
function currentPlan() {
  const { site, points, names, start, parking } = trip;
  const [lat, lon] = points[0] ?? [site.lat, site.lon];
  const { inputs, shape, gas } = plannedDive();
  const weather = hourAtEntry();
  return {
    name: $("#plan-name").value.trim() || `${site.name} ${controls.date}`,
    // The entry actually used (dragged, suggested or boat drop), not just the beach picked in the dropdown.
    site: { id: site.id, name: startLabel(), lat, lon, area: site.id === "custom" ? null : site.name },
    dive_date: controls.date,
    dive_time: controls.time,
    inputs: {
      ...inputs,
      route: {
        ...{ points, names, start, parking },
        returnMode: controls.returnMode,
        speedFtMin: controls.speedFtMin,
        stops: points.map(p => ({ name: nameOf(p) || null, depth: detailsOf(p).depth ?? null }))
      },
      diver: getProfile()
    },
    results: hasRoute()
      ? routeResults()
      : { distanceFt: shape.outFt, scooterMin: shape.totalMin, gasNeedCuft: gas.needCuft },
    conditions: {
      windKn: weather.windKn,
      windDir: weather.windDir,
      waveFt: weather.waveFt,
      currentKn: weather.currentKn,
      waterF: weather.waterF,
      rating: forecast ? rateEntry().level : undefined
    }
  };
}

function routeResults() {
  const { totalFt, totalStillMin, turnMin } = routeLegs();
  return { distanceFt: totalFt, turnMin, scooterMin: totalStillMin, waypoints: trip.points.length - 1 };
}

/** Remembers which saved plan is being edited; someone else's plan is always saved as a new one. */
function setSavedAs(plan) {
  trip.savedAs = plan?.shared ? null : plan;
  $("#btn-save-plan").textContent = trip.savedAs ? "Save changes" : "Save plan";
  show($("#btn-save-new"), !!trip.savedAs);
}

async function save({ asNew = false } = {}) {
  if (!trip.site) return setMessage(message, NEEDS_ENTRY);
  const plan = currentPlan();
  const existingId = asNew ? null : trip.savedAs?.id;
  setMessage(message, "Saving…", "muted");
  try {
    setSavedAs({ ...plan, id: await savePlan(plan, existingId) });
    setMessage(message, existingId ? "Changes saved." : "Saved to your plans.", "ok");
  } catch (err) {
    setMessage(message, err.message);
  }
}

// ---------- Opening ----------
export function openPlan(plan) {
  const { route, diver, ...inputs } = plan.inputs || {};
  const { id, name, lat, lon } = plan.site;
  const beach = SITES.find(s => s.id === id);
  const spot = customSite(lat, lon);
  const site = beach || { ...spot, name: name || spot.name };
  const hasSavedRoute = route?.points?.length > 0;

  controls.date = plan.dive_date;
  controls.time = plan.dive_time || "09:00";
  $("#plan-name").value = plan.name;
  setSavedAs(plan);
  selectSite(site, { keepRoute: hasSavedRoute });
  if (hasSavedRoute) replaceRoute(route);
  useSavedGear(inputs, diver);
  switchTab("route");
  if (plan.shared) flash(`Opened ${plan.owner_name}'s plan. Saving makes your own copy.`);
}

/** Opens one of your plans by id, or says it is gone. Resolves to whether it opened. */
export async function openPlanById(id) {
  const plan = (await listPlans()).find(p => p.id === id);
  if (plan) openPlan(plan);
  else flash("That dive plan isn't in your saved plans any more.");
  return !!plan;
}

// ---------- The list ----------
async function refreshList() {
  try {
    const plans = await listPlans();
    const mine = plans.filter(p => !p.shared);
    const shared = plans.filter(p => p.shared);
    render(
      plans.length
        ? html`
            <div class="section-title">My plans</div>
            ${mine.length ? mine.map(planItem) : html`<p class="muted small">None yet.</p>`}
            ${shared.length ? html`<div class="section-title shared-title">Shared with me</div>${shared.map(planItem)}` : nothing}`
        : html`<p class="muted">No saved plans yet. Draw a route and save it from the Route tab.</p>`,
      list
    );
  } catch (err) {
    render(html`<p class="msg">${err.message}</p>`, list);
  }
}

function planItem(plan) {
  const { site, results } = plan;
  const button = (label, action, title = nothing) =>
    html`<button class="btn small ghost" title=${title} @click=${action}>${label}</button>`;
  const share = () => openShare(plan, { onPrint: () => print(plan), onChange: refreshList });
  const tag = plan.shared ? `from ${plan.owner_name}` : plan.share_token && "link on";
  return html`
    <div class="plan-item">
      <div>
        <strong>${plan.name}</strong> ${tag ? html`<span class="tag">${tag}</span>` : nothing}<br>
        <span class="small muted">${site?.name} · ${plan.dive_date} ${plan.dive_time} · ${yards(results?.distanceFt)} yd, ${fmt(results?.scooterMin)} min scooting</span>
      </div>
      <div class="actions">
        <button class="btn small" @click=${() => openPlan(plan)}>Open</button>
        ${button("PDF", () => print(plan), "Printable sheet, save as PDF")}
        ${plan.shared ? button("Remove", () => leave(plan), "Remove from your list") : [button("Share", share), button("Delete", () => remove(plan))]}
      </div>
    </div>`;
}

async function confirmThen(question, action) {
  if (!confirm(question)) return;
  try {
    await action();
  } catch (err) {
    alert(err.message);
  }
  refreshList();
}

const leave = plan => confirmThen("Remove this shared plan from your list?", () => leaveSharedPlan(plan.id));
const remove = plan =>
  confirmThen("Delete this plan? Buddies you shared it with lose it too.", async () => {
    await deletePlan(plan.id);
    if (trip.savedAs?.id === plan.id) setSavedAs(null);
  });
