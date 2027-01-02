// Google-Maps-style list of stops: drag to reorder, rename inline, delete. Also the beach/boat switch.
import { $, $$, html, live, render } from "../../../shared/lib/dom.js";
import { on } from "../../../shared/lib/events.js";
import { isBoatDrop, pinLabel, stopLabel, trip } from "../trip.js";
import { fitRoute, removeStop, renamePoint, reorderStop, setStartMode } from "../trip-actions.js";
import { Sortable } from "../../../shared/vendor/sortable.js";

const list = $("#stops");

export function initStopsPanel() {
  for (const button of $$("[data-start]")) button.onclick = () => setStartMode(button.dataset.start);
  let nextNode;
  Sortable.create(list, {
    draggable: ".stop:not(.first)", // the start always stays first
    handle: ".grip, .dot",
    animation: 150,
    ghostClass: "dragging",
    onStart({ item }) {
      nextNode = item.nextSibling;
    },
    onEnd({ item, oldDraggableIndex: from, newDraggableIndex: to }) {
      // Put the row back first: lit redraws the list from the trip and needs the page as it left it.
      list.insertBefore(item, nextNode);
      if (from !== to) reorderStop(from + 1, to + 1);
    }
  });
  on("route", update);
}

function update() {
  for (const button of $$("[data-start]")) button.classList.toggle("active", button.dataset.start === trip.start);
  $("#start-hint").textContent = isBoatDrop()
    ? "Drag the B marker to where the boat drops you, or tap the map and choose Start here."
    : "Drag the E marker to move your entry, or pick a suggested entry below.";
  render(trip.points.map(row), list);
}

const row = (_, i) => html`
  <li class=${i ? "stop" : "stop first"}>
    <span class="grip" title=${i ? "Drag to reorder" : ""}>${i ? "⋮⋮" : ""}</span>
    <span class=${i ? "dot" : "dot start"}>${pinLabel(i)}</span>
    <input class="stop-name" aria-label="Stop name" .value=${live(stopLabel(i))} @change=${e => renamePoint(i, e.target.value.trim())}>
    ${
      i
        ? html`<button class="x" title="Remove stop" aria-label="Remove stop" @click=${() => removeStop(i)}>×</button>`
        : html`<button class="x zoom" title="Zoom to route" aria-label="Zoom to route" @click=${fitRoute}>⤢</button>`
    }
  </li>`;
