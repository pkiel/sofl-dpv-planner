// Form fields for the Deco Planner. Each edits one key of an object and then calls `changed`.
import { html, live, nothing } from "../../../shared/lib/dom.js";

/** label, object, key, changed. What's typed is kept as text and checked when the dive is planned. */
export const numberField = (label, target, key, changed, { placeholder = "" } = {}) => html`
  <div class="field">
    <label>${label}</label>
    <input type="text" inputmode="decimal" autocomplete="off" aria-label=${label} placeholder=${placeholder}
      .value=${live(String(target[key] ?? ""))}
      @input=${e => {
        target[key] = e.target.value.replace(",", ".");
        changed();
      }}>
  </div>`;

/** options: { value: label } */
export const selectField = (label, target, key, options, changed) => html`
  <div class="field">
    <label>${label}</label>
    <select aria-label=${label} @change=${e => {
      target[key] = e.target.value;
      changed();
    }}>${Object.entries(options).map(([value, text]) => html`<option value=${value} .selected=${live(String(target[key]) === value)}>${text}</option>`)}</select>
  </div>`;

export const checkField = (label, target, key, changed) => html`
  <label class="deco-check">
    <input type="checkbox" .checked=${live(!!target[key])} @change=${e => {
      target[key] = e.target.checked;
      changed();
    }}>
    ${label}
  </label>`;

/** Two to three choices side by side. options: { value: label } */
export const choice = (current, options, pick) => html`
  <div class="seg">${Object.entries(options).map(
    ([value, label]) =>
      html`<button type="button" class="tab ${value === current ? "active" : ""}" aria-pressed=${value === current} @click=${() => pick(value)}>${label}</button>`
  )}</div>`;

export const removeButton = (label, remove, shown = true) =>
  shown
    ? html`<button type="button" class="icon-x" aria-label=${label} title=${label} @click=${remove}>×</button>`
    : nothing;
