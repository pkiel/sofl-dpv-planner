// The coordinates line in map popups, with a Copy button.
import { formatPoint } from "../core/coordinates.js";
import { html } from "../../../shared/lib/dom.js";
import { flash } from "./shell.js";

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    flash(`Copied ${text}`);
  } catch {
    flash("Couldn't copy. Select the numbers and copy them instead.");
  }
}

export function coordinatesLine(p) {
  const text = formatPoint(p);
  return html`<div class="pop-coords"><span>${text}</span> <button class="link-btn" title="Copy coordinates" @click=${() => copy(text)}>Copy</button></div>`;
}
