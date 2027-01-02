// Buttons over the map: draw, undo, clear, best order and Measure.
import { $ } from "../../../shared/lib/dom.js";
import { map } from "../map/map.js";
import { measure } from "../map/measure.js";
import { clearStops, undoStop, useBestOrder } from "../trip-actions.js";
import { setSheet } from "./bottom-sheet.js";

let drawing = false;
export const isDrawing = () => drawing;

function setDrawing(on) {
  if (on && measure.active) measure.toggle(false);
  drawing = on;
  $("#btn-draw").textContent = on ? "Done" : "Draw";
  $("#btn-draw").classList.toggle("active", on);
  map.getContainer().classList.toggle("drawing", on);
  $("#draw-hint").textContent = on ? "Tap the map to add waypoints." : "";
  if (on) setSheet("peek"); // on phones, get the panel out of the way of the map
}

export function initToolbar() {
  $("#btn-draw").onclick = () => setDrawing(!drawing);
  $("#btn-undo").onclick = undoStop;
  $("#btn-clear").onclick = clearStops;
  $("#btn-optimize").onclick = useBestOrder;
  $("#btn-explore").onclick = () => {
    if (drawing) setDrawing(false);
    measure.toggle();
    if (measure.active) setSheet("peek");
  };
}
