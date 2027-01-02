// "What do you want to see?": dive ideas from a few words or the form.
import { controls } from "../controls.js";
import { SITES } from "../core/sites.js";
import { INTERESTS, parseRequest, suggestDives } from "../core/suggest.js";
import { forecast, rateEntry } from "../forecast.js";
import { $, $$, html, render } from "../../../shared/lib/dom.js";
import { latLon } from "../../../shared/lib/geo.js";
import { loadPlaces, places } from "../places.js";
import { trip } from "../trip.js";
import { planDive } from "../trip-actions.js";
import { switchTab } from "./shell.js";

const results = $("#suggest-results");
const interests = $("#interest-boxes");
const field = { depth: $("#suggest-depth"), time: $("#suggest-time"), area: $("#suggest-area") };

export function initSuggestPanel() {
  render(
    Object.entries(INTERESTS).map(
      ([id, label]) => html`<label class="chip"><input type="checkbox" value=${id}> ${label}</label>`
    ),
    interests
  );
  $("#suggest-text").oninput = e => fillForm(parseRequest(e.target.value));
  $("#suggest-form").onsubmit = e => {
    e.preventDefault();
    suggest();
  };
}

/** Sets the form to what the free text asked for; anything it didn't mention stays. */
function fillForm(request) {
  for (const box of $$("input", interests)) box.checked = request.interests.has(box.value);
  if (request.maxDepthFt) field.depth.value = request.maxDepthFt;
  if (request.maxScootMin) field.time.value = request.maxScootMin;
  if (request.area) field.area.value = request.area;
}

async function suggest() {
  if (!places.reefs.length) render(html`<p class="muted">Loading the wreck list…</p>`, results);
  await loadPlaces();
  const dives = suggestDives({
    sites: SITES,
    places: places.reefs,
    acropora: places.corals.acropora,
    prefs: {
      interests: new Set($$("input:checked", interests).map(box => box.value)),
      maxDepthFt: +field.depth.value,
      maxScootMin: +field.time.value,
      area: field.area.value
    },
    speedFtMin: controls.speedFtMin,
    ratings: trip.site && forecast ? { [trip.site.id]: rateEntry().level } : {}
  });
  render(
    dives.length
      ? html`
          <h2>Suggested dives</h2>
          ${dives.map(suggestion)}
          <p class="muted small">Conditions are only checked for the site you have selected. Always check the Conditions tab for your pick.</p>`
      : html`<p class="muted">Nothing matched. Try a deeper limit, a longer scoot time or fewer interests.</p>`,
    results
  );
}

function suggestion(dive) {
  const plan = () => {
    planDive(dive.site, dive.target && latLon(dive.target), dive.title);
    $("#plan-name").value = dive.title;
    switchTab("route");
  };
  return html`
    <div class="suggestion">
      <div>
        <strong>${dive.title}</strong> <span class="pill">${dive.reasons.join(", ")}</span><br>
        <span class="small muted">${dive.detail}</span>
      </div>
      <button class="btn small" @click=${plan}>Plan this</button>
    </div>`;
}
