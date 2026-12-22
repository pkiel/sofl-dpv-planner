// Starts the planner: sign-in first, then every panel, then whatever the link asked for.
import { controls, initControls } from "./controls.js";
import { SITES } from "./core/sites.js";
import { emit } from "./lib/events.js";
import { initMap, refreshMapSize, showRegion } from "./map/map.js";
import { initMapClicks } from "./map/map-clicks.js";
import { initPlaceMarkers } from "./map/place-markers.js";
import { initRouteLayer } from "./map/route-layer.js";
import { loadPlaces } from "./places.js";
import { initStore } from "./services/store.js";
import { selectSite } from "./trip-actions.js";
import { initAlertsDialog, openAlerts } from "./ui/alerts-dialog.js";
import { signInThen } from "./ui/auth.js";
import { initBottomSheet } from "./ui/bottom-sheet.js";
import { initConditionsPanel } from "./ui/conditions-panel.js";
import { initEntrySuggestions } from "./ui/entry-suggestions.js";
import { initGearPanel } from "./ui/gear-panel.js";
import { initParkingPanel } from "./ui/parking-panel.js";
import { initProfile } from "./ui/profile.js";
import { initRouteCard } from "./ui/route-card.js";
import { initSavedPlans, openPlanById } from "./ui/saved-plans.js";
import { initSearch } from "./ui/search-box.js";
import { initSheetView, showSharedPlan } from "./ui/sheet-view.js";
import { initTabs, switchTab } from "./ui/shell.js";
import { initSitePicker } from "./ui/site-picker.js";
import { initStopsPanel } from "./ui/stops-panel.js";
import { initSuggestPanel } from "./ui/suggest-panel.js";
import { initToolbar } from "./ui/toolbar.js";

const params = new URLSearchParams(location.search);

/** The name printed on plan sheets. */
const plannerName = ({ demo, email = "", user_metadata: { display_name, full_name } = {} }) =>
  demo ? "" : display_name || full_name || email.split("@")[0];

function startPlanner(user) {
  initControls();
  initTabs();

  initMap();
  initBottomSheet(refreshMapSize);
  showRegion();
  initPlaceMarkers();
  initRouteLayer();
  initMapClicks();
  initToolbar();

  initSitePicker();
  initStopsPanel();
  initEntrySuggestions();
  initParkingPanel();
  initGearPanel();
  initRouteCard();
  initConditionsPanel();
  initSearch();
  initSuggestPanel();
  initSavedPlans(plannerName(user));
  initAlertsDialog();
  initProfile();

  loadPlaces();
  openDeepLink();
}

/**
 * Links in alert emails: ?site=breakers&date=2026-12-20&time=09:00 opens that day's conditions,
 * ?plan=<id> does the same for a saved plan, and ?alerts opens the alert settings.
 * Without one, no entry is picked: the map shows all of South Florida and the diver chooses.
 */
async function openDeepLink() {
  const site = SITES.find(s => s.id === params.get("site"));
  const planId = params.get("plan");
  if (params.has("alerts")) openAlerts();
  if (["site", "plan", "alerts"].some(name => params.has(name))) history.replaceState(null, "", location.pathname);

  if (planId && !(await openPlanById(planId).catch(() => false))) return;
  if (params.has("date")) controls.date = params.get("date");
  if (params.has("time")) controls.time = params.get("time");
  if (planId) emit("inputs");
  else if (site) selectSite(site);
  if (planId || site) switchTab("conditions");
}

initSheetView();
await initStore();
if (params.has("share")) showSharedPlan(params.get("share"));
else signInThen(startPlanner);
