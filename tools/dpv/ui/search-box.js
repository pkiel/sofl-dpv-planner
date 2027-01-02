// Search over beaches, wrecks, reefs, corals and typed coordinates: the box on the map and "Add a stop" in the Route tab.
import { formatPoint, parseCoordinates } from "../core/coordinates.js";
import { buildIndex, otherNames, searchIndex } from "../core/search.js";
import { SITES } from "../core/sites.js";
import { $, html, render, show } from "../../../shared/lib/dom.js";
import { on } from "../../../shared/lib/events.js";
import { fmt } from "../../../shared/lib/format.js";
import { latLon } from "../../../shared/lib/geo.js";
import { clearPin, pinPoint } from "../map/map-clicks.js";
import { openMarker } from "../map/map.js";
import { markerFor } from "../map/place-markers.js";
import { placeKind, places } from "../places.js";
import { addStop, selectSite } from "../trip-actions.js";
import { setSheet } from "./bottom-sheet.js";

let index = [];

function indexPlaces() {
  const beaches = SITES.map(site => ({
    name: site.name,
    kind: "Beach entry",
    p: latLon(site),
    show: () => selectSite(site)
  }));
  const reefs = places.reefs
    .filter(place => place.name !== "Wreck" || place.depthFt)
    .map(place => ({
      name: place.name,
      kind: placeKind(place) + (place.depthFt ? ` · ${fmt(place.depthFt)} ft` : ""),
      p: latLon(place),
      show: () => openMarker(markerFor(place)),
      aliases: otherNames(place),
      text: `${place.description} ${place.material}`
    }));
  const corals = places.coralSpots.flatMap(spot =>
    [...spot.monitoring.map(m => m.name), ...spot.treatments.map(t => t.site)].map(name => ({
      name,
      kind: "Corals",
      p: latLon(spot),
      show: () => openMarker(markerFor(spot))
    }))
  );
  index = buildIndex([...beaches, ...reefs, ...corals]);
}

/** What to list for the typed text: the point itself if it is coordinates, otherwise places by name. */
function search(text) {
  const p = parseCoordinates(text);
  if (!p) return searchIndex(index, text);
  return [{ name: formatPoint(p), kind: "Coordinates", p, show: () => pinPoint(p) }];
}

export function initSearch() {
  on("places", indexPlaces);
  indexPlaces();
  wireSearchBox($("#search"), $("#search-results"), item => {
    setSheet("peek");
    item.show();
  });
  $("#search").addEventListener("input", e => e.target.value || clearPin());
  const stopSearch = $("#stop-search");
  wireSearchBox(stopSearch, $("#stop-results"), item => {
    stopSearch.value = "";
    addStop(item.p, item.name);
  });
}

function wireSearchBox(input, list, onPick) {
  let results = [];
  let highlighted = 0;

  const update = () => {
    const option = (item, i) => html`
      <button class=${i === highlighted ? "on" : ""} @mousedown=${e => pick(e, item)}>
        <span>${item.name}</span><span class="k">${item.kind}</span>
      </button>`;
    render(results.map(option), list);
    show(list, results.length > 0);
  };
  const highlight = i => {
    highlighted = Math.max(0, Math.min(results.length - 1, i));
    update();
    $("button.on", list)?.scrollIntoView({ block: "nearest" });
  };
  const close = () => show(list, false);
  const pick = (e, item) => {
    e.preventDefault();
    if (!item) return;
    input.value = item.name;
    close();
    input.blur();
    onPick(item);
  };
  const keys = {
    ArrowDown: () => highlight(highlighted + 1),
    ArrowUp: () => highlight(highlighted - 1),
    Enter: e => pick(e, results[highlighted]),
    Escape: close
  };

  input.oninput = () => {
    results = search(input.value);
    highlight(0);
  };
  input.onkeydown = e => {
    if (!keys[e.key]) return;
    if (e.key !== "Escape") e.preventDefault();
    keys[e.key](e);
  };
  input.onblur = () => setTimeout(close, 150); // after a click on a result has landed
  input.onfocus = () => show(list, results.length > 0);
}
