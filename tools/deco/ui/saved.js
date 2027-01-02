// "My defaults" and saved plans for the Deco Planner, kept with the account's settings under `deco`.
import { html, live, nothing } from "../../../shared/lib/dom.js";
import { loadSettings, saveSettings } from "../../../shared/services/store.js";
import { completeSetup, defaultsFrom } from "../core/setup.js";

let saved = { defaults: null, plans: [] }; // plans: [{ name, setup }]
let loaded = false; // never save before loading: it would overwrite what's there
let name = "";
let message = { text: "", kind: "" };

/** Loads what's saved. Returns the diver's default setup, or null. */
export async function loadSaved() {
  try {
    saved = { ...saved, ...(await loadSettings())?.deco };
    loaded = true;
  } catch (err) {
    message = { text: `Your saved settings didn't load: ${err.message}`, kind: "" };
  }
  return saved.defaults && completeSetup(saved.defaults);
}

async function save(next, done, changed) {
  message = { text: "Saving…", kind: "muted" };
  changed();
  try {
    if (!loaded) await loadSaved();
    if (!loaded) return;
    const deco = next(saved);
    await saveSettings({ deco });
    saved = deco;
    message = { text: done, kind: "ok" };
  } catch (err) {
    message = { text: err.message, kind: "" };
  } finally {
    changed();
  }
}

/** open(setup) replaces what's in the form. */
export function savedSection(setup, open, changed) {
  const savePlan = e => {
    e.preventDefault();
    const title = name.trim();
    if (!title) return;
    const plan = { name: title, setup: structuredClone(setup) };
    const others = plans => plans.filter(p => p.name !== title);
    name = "";
    save(s => ({ ...s, plans: [plan, ...others(s.plans)] }), `Saved "${title}".`, changed);
  };
  const saveDefaults = () =>
    save(s => ({ ...s, defaults: defaultsFrom(setup) }), "Saved. The page opens with these from now on.", changed);
  const remove = plan => {
    if (!confirm(`Delete "${plan.name}"?`)) return;
    save(s => ({ ...s, plans: s.plans.filter(p => p.name !== plan.name) }), "Deleted.", changed);
  };
  return html`
    <div class="section">
      <div class="section-title">Saved</div>
      <form class="share-row" @submit=${savePlan}>
        <input aria-label="Plan name" placeholder="Name this plan" maxlength="80" autocomplete="off" .value=${live(name)} @input=${e => (name = e.target.value)}>
        <button class="btn ghost" type="submit">Save plan</button>
      </form>
      ${saved.plans.map(
        plan => html`
          <div class="plan-item">
            <span>${plan.name}</span>
            <span class="actions">
              <button type="button" class="btn ghost small" @click=${() => open(completeSetup(plan.setup))}>Open</button>
              <button type="button" class="btn ghost small" @click=${() => remove(plan)}>Delete</button>
            </span>
          </div>`
      )}
      <div class="actions-row">
        <button type="button" class="btn ghost" @click=${saveDefaults}>Save as my defaults</button>
      </div>
      ${message.text ? html`<p class="msg ${message.kind}">${message.text}</p>` : nothing}
    </div>`;
}
