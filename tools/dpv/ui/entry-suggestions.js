// Suggested beach entries for the first stop: the beach closest to real, public parking.
import { controls } from "../controls.js";
import { $, html, nothing, render } from "../../../shared/lib/dom.js";
import { on } from "../../../shared/lib/events.js";
import { fmt, yards } from "../../../shared/lib/format.js";
import { pointKey } from "../../../shared/lib/geo.js";
import { suggestEntries } from "../services/parking.js";
import { hasRoute, isBoatDrop, nameOf, trip } from "../trip.js";
import { setStart, takePlaceholderEntry } from "../trip-actions.js";
import { chooseLot, feeNote } from "./parking-panel.js";
import { flash } from "./shell.js";

const el = $("#entry-suggest");
let targetKey = ""; // the stop the list on screen is for
let timer;

export function initEntrySuggestions() {
  on("route", () => {
    const target = hasRoute() && !isBoatDrop() ? trip.points[1] : null;
    const key = target ? pointKey(target) : "";
    if (key === targetKey) return;
    targetKey = key;
    clearTimeout(timer);
    if (!target) return render(nothing, el);
    note("Finding beach entries near parking…");
    timer = setTimeout(load, 500, target, key);
  });
}

const note = text => render(html`<p class="muted small">${text}</p>`, el);

async function load(target, key) {
  let options;
  try {
    options = await suggestEntries(target, { speedFtMin: controls.speedFtMin });
  } catch {
    if (targetKey !== key) return;
    const retry = () => load(target, key);
    return note(
      html`The OpenStreetMap parking service didn't answer. <button class="btn small ghost" @click=${retry}>Try again</button>`
    );
  }
  if (targetKey !== key) return;
  const useBest = takePlaceholderEntry();
  if (!options.length) {
    return note(
      "No public parking near the beach within 2 miles of your first stop. Drag the E marker to set your entry."
    );
  }
  render(
    html`
      <div class="sub-title">Suggested entries <span class="muted">closest beach to parking, for ${nameOf(target) || "stop 1"}</span></div>
      <ul class="entries">${options.map(row)}</ul>`,
    el
  );
  if (useBest) use(options[0]);
}

const row = (option, i) => html`
  <li>
    <div>
      <strong>Beach by ${option.lot.name}</strong> ${i === 0 ? html`<span class="pill best">Best</span>` : nothing}<br>
      <span class="muted small">${yards(option.walkFt)} yd walk from parking · ${fmt(option.scootMin, 1)} min scoot (${yards(option.scootFt)} yd)${feeNote(option.lot)}</span>
    </div>
    <button class="btn small ghost" @click=${() => use(option)}>Use</button>
  </li>`;

function use({ lot, entry }) {
  chooseLot(lot);
  setStart(entry, `Beach by ${lot.name}`);
  flash(`Entry moved to the beach by ${lot.name}.`);
}
