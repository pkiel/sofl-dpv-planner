// The route on the map: draggable pins, the line between them and the straight way back.
import { controls } from "../controls.js";
import { textElement } from "../../../shared/lib/dom.js";
import { on } from "../../../shared/lib/events.js";
import { hasRoute, pinLabel, stopLabel, trip } from "../trip.js";
import { movePoint, removeStop } from "../trip-actions.js";
import { L, map } from "./map.js";

const LINE_COLOR = "#22d3ee";

export function initRouteLayer() {
  const layer = L.layerGroup().addTo(map);
  on("route", () => {
    layer.clearLayers();
    trip.points.forEach((p, i) => pin(p, i).addTo(layer));
    if (!hasRoute()) return;
    L.polyline(trip.points, { color: LINE_COLOR, weight: 4 }).addTo(layer);
    if (controls.returnMode === "direct") {
      const wayBack = [trip.points.at(-1), trip.points[0]];
      L.polyline(wayBack, { color: LINE_COLOR, weight: 3, dashArray: "6 8" }).addTo(layer);
    }
  });
}

function pin(p, i) {
  const icon = L.divIcon({
    className: i ? "wp" : "wp start",
    html: `<span>${pinLabel(i)}</span>`,
    iconSize: [26, 26]
  });
  const marker = L.marker(p, { draggable: true, zIndexOffset: 1000, icon })
    .bindTooltip(textElement(stopLabel(i)), { direction: "top", offset: [0, -12] })
    .on("dragend", () => {
      const { lat, lng } = marker.getLatLng();
      movePoint(i, [lat, lng]);
    });
  if (i > 0) marker.on("contextmenu", () => removeStop(i));
  return marker;
}
