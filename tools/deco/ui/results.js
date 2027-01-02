// The right side of the Deco Planner: each dive's profile, schedule and gas.
import { html, nothing } from "../../../shared/lib/dom.js";
import { fmt } from "../../../shared/lib/format.js";
import { ASCENT, DESCENT, segmentPpO2, SWITCH } from "../core/engine.js";
import { planTotals, scheduleRows } from "../core/plan.js";
import { gasLabel } from "../core/setup.js";
import { choice } from "./fields.js";
import { profileChart } from "./profile-chart.js";

const stat = (label, value, sub = "") =>
  html`<div class="stat"><div class="k">${label}</div><div class="v">${value}</div><div class="s">${sub}</div></div>`;

const ICON = { [DESCENT]: "↓", [ASCENT]: "↑", [SWITCH]: "⇄" };

function schedule(plan, foldTravel) {
  const rows = scheduleRows(plan, foldTravel);
  const ppO2 = row => fmt(segmentPpO2({ ...row, gas: row.breathed }), 2);
  return html`
    <div class="table-wrap">
      <table class="deco-schedule">
        <thead><tr><th></th><th>Depth</th><th>Time</th><th>Run time</th><th>Gas</th><th>ppO2</th></tr></thead>
        <tbody>
          ${rows.map(
            row => html`
              <tr class="deco-${row.type}">
                <td aria-label=${row.type}>${ICON[row.type] ?? ""}</td>
                <td>${Math.round(row.endDepth)} ft</td>
                <td>${row.minutes}</td>
                <td>${row.runtime}</td>
                <td>${gasLabel(row.breathed)}${row.setpoint === null ? "" : html` <span class="muted">SP ${row.setpoint}</span>`}</td>
                <td>${ppO2(row)}</td>
              </tr>`
          )}
        </tbody>
      </table>
    </div>`;
}

function gasTable({ backGas, minGas, deco, bottomCuft }, ccr, levels) {
  const line = (gas, what, cuft) => html`<tr><td>${gas}</td><td>${what}</td><td>${cuft} cu ft</td></tr>`;
  const back = gasLabel(backGas);
  return html`
    <div class="section-title">${ccr ? "Bailout gas needed" : "Gas needed"}</div>
    <table class="deco-gas-table">
      <tbody>
        ${
          ccr
            ? line(back, "Deep bailout", minGas)
            : [
                line(back, "Bottom, one diver", bottomCuft),
                line(back, "Min gas, two divers", minGas),
                html`<tr class="sum"><td>${back}</td><td>Start the dive with at least</td><td>${bottomCuft + minGas} cu ft</td></tr>`
              ]
        }
        ${deco.map(({ gas, cuft }) => line(gasLabel(gas), ccr ? "Bailout deco" : "Deco, one diver", cuft))}
      </tbody>
    </table>
    ${levels > 1 ? html`<p class="hint deco-hint">Enough to leave from the end of any level.</p>` : nothing}`;
}

/** view: { mode: "loop" | "bailout", showTravel }, edited in place. */
export function diveResult(result, dive, i, { ccr, view, width, changed, count }) {
  const plan = ccr && view.mode === "bailout" ? result.bailout : result.plan;
  const { runtime, tts, deco, cns, otu } = planTotals(plan);
  const problems = result.needs.problems;
  const levels = dive.levels.map(l => `${l.depth} ft for ${l.minutes} min`).join(", then ");
  return html`
    <section class="deco-result">
      <h2>${count > 1 ? `Dive ${i + 1}: ` : ""}${levels}</h2>
      ${problems.map(text => html`<p class="warn danger">${text}</p>`)}
      ${
        ccr
          ? choice(view.mode, { loop: "On the loop", bailout: "Bailout" }, mode => {
              view.mode = mode;
              changed();
            })
          : nothing
      }
      <div class="stats">
        ${stat("Deco", `${deco} min`)} ${stat("Time to surface", `${tts} min`)} ${stat("Run time", `${runtime} min`)}
        ${stat("CNS", cns > 999 ? "over 999%" : `${fmt(cns)}%`, count > 1 ? "this dive" : "")} ${stat("OTU", fmt(otu), count > 1 ? "this dive" : "")}
      </div>
      ${profileChart(plan, width)}
      <label class="deco-check">
        <input type="checkbox" .checked=${view.showTravel} @change=${e => {
          view.showTravel = e.target.checked;
          changed();
        }}>
        Show travel between stops on its own line
      </label>
      ${schedule(plan, !view.showTravel)}
      ${gasTable(result.needs, ccr, dive.levels.length)}
    </section>`;
}
