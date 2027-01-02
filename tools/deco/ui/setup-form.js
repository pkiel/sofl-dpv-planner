// The left side of the Deco Planner: the dives with their gases, and the deco settings.
import { maxOperatingDepth, minOperatingDepth } from "../../../shared/core/tanks.js";
import { html, live, nothing } from "../../../shared/lib/dom.js";
import { switchDepth } from "../core/plan.js";
import { readMix, readSetup, RIG_GASES, toGas } from "../core/setup.js";
import { checkField, choice, numberField, removeButton, selectField } from "./fields.js";

const MIX_HELP = "Enter O2 % for nitrox (32) or O2/He for trimix (18/45).";

function gasHint(text, setup, isDeco) {
  const mix = readMix(text);
  if (!mix) return html`<span class="depth-warn">${MIX_HELP}</span>`;
  if (!isDeco) {
    const lean = Math.ceil(minOperatingDepth(mix.o2));
    return `MOD ${Math.floor(maxOperatingDepth(mix.o2))} ft at 1.4${lean ? ` · too lean above ${lean} ft` : ""}`;
  }
  try {
    return `switch at ${switchDepth(readSetup(setup), toGas(mix))} ft`;
  } catch {
    return nothing; // something else in the form needs fixing first
  }
}

const gasRow = (label, text, hint, set, remove) => html`
  <div class="deco-gas">
    <input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label=${label} placeholder="18/45"
      .value=${live(text)} @input=${e => set(e.target.value)}>
    <span class="muted small">${hint}</span>
    ${remove ?? nothing}
  </div>`;

function diveCard(dive, i, setup, changed) {
  const ccr = setup.rig === "ccr";
  const only = setup.dives.length === 1;
  const edit = change => () => {
    change();
    changed();
  };
  const addLevel = edit(() => dive.levels.push({ ...dive.levels.at(-1), minutes: 10 }));
  return html`
    <div class="section deco-dive">
      <div class="section-title">
        <span>${only ? "Dive" : `Dive ${i + 1}`}</span>
        ${removeButton(
          `Remove dive ${i + 1}`,
          edit(() => setup.dives.splice(i, 1)),
          !only
        )}
      </div>
      ${i ? html`<div class="row">${numberField("Surface interval (min)", dive, "surfaceMin", changed)}</div>` : nothing}
      ${dive.levels.map(
        (level, k) => html`
          <div class="deco-level">
            ${numberField(k ? `Level ${k + 1} depth (ft)` : "Depth (ft)", level, "depth", changed)}
            ${numberField(k ? "Time (min)" : "Bottom time (min)", level, "minutes", changed)}
            ${removeButton(
              `Remove level ${k + 1}`,
              edit(() => dive.levels.splice(k, 1)),
              dive.levels.length > 1
            )}
          </div>`
      )}
      <p class="hint deco-hint">${dive.levels.length > 1 ? "Each level's time includes getting there." : "Bottom time includes the descent."}</p>
      <button type="button" class="btn ghost small" @click=${addLevel}>Add a level</button>

      <div class="sub-label">${ccr ? "Diluent" : "Bottom gas"}</div>
      ${gasRow(ccr ? "Diluent" : "Bottom gas", dive.bottomGas, gasHint(dive.bottomGas, setup, false), text =>
        edit(() => (dive.bottomGas = text))()
      )}
      <div class="sub-label">${ccr ? "Bailout gases" : "Deco gases"}</div>
      ${dive.decoGases.map((text, k) =>
        gasRow(
          `${ccr ? "Bailout" : "Deco"} gas ${k + 1}`,
          text,
          gasHint(text, setup, true),
          value => edit(() => (dive.decoGases[k] = value))(),
          removeButton(
            "Remove gas",
            edit(() => dive.decoGases.splice(k, 1))
          )
        )
      )}
      <button type="button" class="btn ghost small" @click=${edit(() => dive.decoGases.push(ccr && !dive.decoGases.length ? "21/35" : "50"))}>Add a gas</button>
    </div>`;
}

const SALINITY = { en13319: "EN13319 (most computers)", salt: "Salt", fresh: "Fresh" };

const settings = (setup, changed) => {
  const field = (label, key, options) => numberField(label, setup, key, changed, options);
  const ccr = setup.rig === "ccr";
  return html`
    <div class="section">
      <div class="section-title">Deco settings</div>
      <div class="row">
        ${field("GF low", "gfLow")} ${field("GF high", "gfHigh")} ${field("Last stop (ft)", "lastStop")}
        ${ccr ? [field("Low setpoint", "lowSetpoint"), field("High setpoint", "highSetpoint")] : nothing}
      </div>
      <details>
        <summary>More settings</summary>
        <div class="row">
          ${ccr ? [field("High SP from (ft)", "highSetpointDepth", { placeholder: "bottom" }), field("Low SP above (ft)", "lowSetpointDepth", { placeholder: "never" })] : nothing}
          ${field("Ascent (ft/min)", "ascentRate")} ${field("Descent (ft/min)", "descentRate")}
          ${field("Stop spacing (ft)", "decoStep")} ${field("Gas switch (min)", "gasSwitchMin")}
          ${field("Bottom SAC (cu ft/min)", "sacBottom")} ${field("Deco SAC (cu ft/min)", "sacDeco")}
          ${field("Max END (ft)", "maxEnd")} ${field("Deco gas ppO2", "maxPpO2")} ${field("Altitude (ft)", "altitude")}
          ${selectField("Water", setup, "salinity", SALINITY, changed)}
        </div>
        ${checkField("Switch at the usual depths: oxygen 20, 50% 70, 35/25 and 32% 120, 21/35 190 ft. Other gases go by deco gas ppO2.", setup, "usualSwitches", changed)}
        ${ccr ? checkField("Diluent can also be breathed as bailout", setup, "diluentIsBailout", changed) : nothing}
      </details>
    </div>`;
};

/** Swaps the example gases when the rig changes, unless the diver has picked their own. */
function useRigGases(dive, from, to) {
  const { bottomGas, decoGases } = RIG_GASES[from];
  if (dive.bottomGas === bottomGas && dive.decoGases.join() === decoGases.join())
    Object.assign(dive, structuredClone(RIG_GASES[to]));
}

/** setup is edited in place; changed() runs after every edit. */
export function setupForm(setup, changed) {
  const pickRig = rig => {
    for (const dive of setup.dives) useRigGases(dive, setup.rig, rig);
    setup.rig = rig;
    changed();
  };
  const addDive = () => {
    setup.dives.push({ ...structuredClone(setup.dives.at(-1)), surfaceMin: 60 });
    changed();
  };
  return html`
    ${choice(setup.rig, { oc: "Open circuit", ccr: "CCR" }, pickRig)}
    ${setup.dives.map((dive, i) => diveCard(dive, i, setup, changed))}
    <button type="button" class="btn ghost block" @click=${addDive}>Add a repetitive dive</button>
    ${settings(setup, changed)}`;
}
