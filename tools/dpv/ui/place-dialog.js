// The Save location form: names a point on the map and saves it for every member. Also edits saved ones.
import { KINDS } from "../core/place-kinds.js";
import { formatPoint } from "../core/coordinates.js";
import { $, html, render, setMessage, show } from "../../../shared/lib/dom.js";
import { latLon } from "../../../shared/lib/geo.js";
import { savePlace } from "../places.js";
import { flash } from "./shell.js";

const dialog = $("#place-dialog");
const form = $("#place-form");
const message = $("#place-msg");

const text = field => form[field].value.trim();
const number = field => (text(field) === "" ? null : +text(field));

/**
 * place: { lat, lon } plus whatever is already known; with an id, that saved place is edited.
 * onSaved gets the place as it now is on the map.
 */
export function openPlaceDialog(place, onSaved) {
  render(
    html`<option value="" disabled>Choose one…</option>${Object.entries(KINDS).map(([kind, { label }]) => html`<option value=${kind}>${label}</option>`)}`,
    form.kind
  );
  form.reset();
  for (const field of ["kind", "name", "depthFt", "reliefFt", "material", "deployed", "description"]) {
    form[field].value = place[field] ?? "";
  }
  $("#place-title").textContent = place.id ? "Edit location" : "Save location";
  $("#place-coords").textContent = formatPoint(latLon(place));
  setMessage(message, "");
  form.kind.onchange = askAboutKind;
  askAboutKind();
  form.onsubmit = e => {
    e.preventDefault();
    save(place, onSaved);
  };
  dialog.showModal();
}

/** A wreck has a vessel type and a year it sank, corals have species, and so on. */
function askAboutKind() {
  const { material, since } = KINDS[form.kind.value] || KINDS.wreck;
  $("#place-material-label").textContent = material.label;
  form.material.placeholder = material.hint;
  show($("#place-since"), Boolean(since));
  if (since) $("#place-since-label").textContent = since.label;
}

async function save({ id, lat, lon }, onSaved) {
  const button = form.querySelector("[type=submit]");
  button.disabled = true;
  try {
    const saved = await savePlace({
      id,
      lat,
      lon,
      kind: form.kind.value,
      name: text("name"),
      depthFt: number("depthFt"),
      reliefFt: number("reliefFt"),
      material: text("material"),
      deployed: KINDS[form.kind.value].since ? text("deployed") : "",
      description: text("description")
    });
    dialog.close();
    flash(`Saved ${saved.name} for everyone.`);
    onSaved(saved);
  } catch (err) {
    setMessage(message, err.message);
  } finally {
    button.disabled = false;
  }
}
