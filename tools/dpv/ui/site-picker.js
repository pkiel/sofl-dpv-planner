// The Entry dropdown and everything that shows which site is selected.
import { SITES } from "../core/sites.js";
import { $, html, render } from "../../../shared/lib/dom.js";
import { on } from "../../../shared/lib/events.js";
import { isBoatDrop, trip } from "../trip.js";
import { selectSite, startFrom } from "../trip-actions.js";
import { flash } from "./shell.js";

export function initSitePicker() {
  const select = $("#site-select");
  select.onchange = () => selectSite(SITES.find(s => s.id === select.value));
  $("#btn-locate").onclick = useMyLocation;
  on("site site-name route", update);
  update();
}

function update() {
  const { site } = trip;
  const custom = site?.id === "custom";
  render(
    html`
      <option value="" disabled>Choose an entry…</option>
      ${SITES.map(s => html`<option value=${s.id}>${s.name}</option>`)}
      <option value="custom" disabled>${custom ? site.name : "Custom spot (from map)"}</option>`,
    $("#site-select")
  );
  $("#site-select").value = site?.id ?? "";
  $("#route-site").textContent = isBoatDrop() ? "by boat" : site ? `from ${site.name}` : "";
}

function useMyLocation() {
  if (!navigator.geolocation) return flash("This browser can't share your location.");
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => startFrom([coords.latitude, coords.longitude]),
    () => flash("Couldn't get your location."),
    { enableHighAccuracy: true, timeout: 10000 }
  );
}
