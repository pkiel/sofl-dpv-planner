// The Deco Planner: a form on the left, the planned dives on the right, and the pragmatic tables in a dialog.
// Everything is redrawn from `setup` after each change.
import { $, html, render } from "../../shared/lib/dom.js";
import { planDives } from "./core/plan.js";
import { completeSetup, readSetup } from "./core/setup.js";
import { diveResult } from "./ui/results.js";
import { loadSaved, savedSection } from "./ui/saved.js";
import { setupForm } from "./ui/setup-form.js";
import { resetTables, tablesDialog } from "./ui/tables-dialog.js";

const SOURCE_URL = "https://github.com/pkiel/sofl-dpv-planner";
const CARD_PADDING = 34; // both sides, with the border
const page = $("#tool-deco");
const view = { mode: "loop", showTravel: false };
let setup = completeSetup();
let edited = false;

export async function start() {
  // The tool is opened from anywhere on the page, so its styles come with it.
  const styles = Object.assign(document.createElement("link"), {
    rel: "stylesheet",
    href: new URL("deco.css", import.meta.url).href
  });
  const ready = new Promise(resolve => (styles.onload = styles.onerror = resolve));
  document.head.append(styles);
  addEventListener("resize", draw);
  await ready;
  draw();
  const defaults = await loadSaved();
  if (defaults && !edited) setup = defaults;
  draw();
}

function changed() {
  edited = true;
  draw();
}

function open(saved) {
  setup = saved;
  changed();
  page.scrollTo({ top: 0 });
  scrollTo({ top: 0 });
}

function openTables() {
  resetTables();
  draw();
  $("#deco-tables").showModal();
}

function results() {
  let plan;
  let dives;
  try {
    plan = readSetup(setup);
    dives = planDives(plan);
  } catch (err) {
    return html`<p class="warn">${err.message}</p>`;
  }
  const width = Math.max(260, ($("#deco-results")?.clientWidth || 600) - CARD_PADDING);
  const options = { ccr: plan.ccr, view, width, changed: draw, count: dives.length };
  return dives.map((result, i) => diveResult(result, plan.dives[i], i, options));
}

function draw() {
  if (page.classList.contains("hidden")) return;
  render(
    html`
      <div class="deco-layout">
        <div class="deco-form plan-form">${setupForm(setup, changed)} ${savedSection(setup, open, draw)}</div>
        <div>
          <div id="deco-results">${results()}</div>
          <button type="button" class="btn block deco-generate" @click=${openTables}>Generate pragmatic tables</button>
          <p class="disclaimer">
            Not a validated decompression tool. Check every schedule against Abysner and another planner before diving it.
            Bühlmann ZH-L16C with gradient factors, ported from
            <a href="https://github.com/NeoTech-Software/Abysner" target="_blank" rel="noopener">Abysner</a> and shared under
            the same AGPL-3.0 license: <a href=${SOURCE_URL} target="_blank" rel="noopener">source code</a>.
          </p>
        </div>
      </div>
      ${tablesDialog(setup, draw)}`,
    page
  );
}
